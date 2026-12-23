import { ModelProviderError, unusable } from './errors.mts'
import { geminiGenerationConfig } from './gemini-json.mts'
import { parseGeminiAnswer, type GenerateGeminiContent } from './gemini-response.mts'
import type { AgentTurnMessage, ToolTurnRequest, ToolTurnResult } from './tool-turn-types.mts'

type FunctionReference = { name: string; id?: string }
type SentCall = { position: number; reference: FunctionReference }

/** Builds a `generateContent` body for one tool turn. Mode `ANY` makes the model call a tool. */
export function buildGeminiToolTurnRequest(request: ToolTurnRequest) {
  return {
    systemInstruction: { parts: [{ text: request.instructions }] },
    contents: toGeminiContents(request.messages),
    generationConfig: geminiGenerationConfig(request),
    tools: [
      {
        functionDeclarations: request.tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          parametersJsonSchema: tool.inputSchema,
        })),
      },
    ],
    toolConfig: { functionCallingConfig: { mode: 'ANY' } },
  }
}

/**
 * `providerItems` holds the parts as returned, thought signatures included, to replay unchanged.
 * A turn without a tool call throws with the billed response.
 */
export function parseGeminiToolTurn(
  model: string,
  response: unknown,
  serviceTier = 'standard',
): ToolTurnResult {
  const { billed, text, toolCalls, parts } = parseGeminiAnswer(model, response, serviceTier)
  if (toolCalls.length === 0) {
    throw unusable('invalid-response', 'Gemini returned no tool call.', billed)
  }
  return { ...billed, output: { text, toolCalls, providerItems: parts } }
}

/** One tool turn through an injected client function; sequencing turns is the caller's. */
export async function callGeminiToolTurn(
  generateContent: GenerateGeminiContent,
  model: string,
  request: ToolTurnRequest,
  options: { serviceTier?: string; signal?: AbortSignal } = {},
): Promise<ToolTurnResult> {
  const response = await generateContent(model, buildGeminiToolTurnRequest(request), {
    signal: options.signal,
    maxRetries: request.maxRetries,
  })
  return parseGeminiToolTurn(model, response, options.serviceTier)
}

function toGeminiContents(messages: readonly AgentTurnMessage[]) {
  // Gemini matches a result to its call by id when it sent one. Without ids it matches calls to the
  // same function in order, so results go out in call order.
  const calls = new Map<string, SentCall>()
  return messages.map((message) => {
    if (message.role === 'user') return { role: 'user', parts: [{ text: message.text }] }
    if (message.role === 'assistant') {
      const sentIds = providerCallIds(message.providerItems ?? [])
      for (const { id, name } of message.toolCalls) {
        const reference = sentIds.has(id) ? { name, id } : { name }
        calls.set(id, { position: calls.size, reference })
      }
      return {
        role: 'model',
        parts: message.providerItems ?? [
          ...(message.text ? [{ text: message.text }] : []),
          ...message.toolCalls.map((call) => ({
            functionCall: { name: call.name, args: call.input },
          })),
        ],
      }
    }
    const answered = message.results.map((result) => {
      const call = calls.get(result.callId)
      if (!call) {
        throw new ModelProviderError('invalid-request', 'Unmatched Gemini function result.', {
          retryClass: 'permanent',
        })
      }
      const response = result.isError ? { error: result.content } : { output: result.content }
      const part = { functionResponse: { ...call.reference, response } }
      return { position: call.position, part }
    })
    answered.sort((left, right) => left.position - right.position)
    return { role: 'user', parts: answered.map(({ part }) => part) }
  })
}

function providerCallIds(items: readonly unknown[]): Set<unknown> {
  return new Set(
    items.map((item) => (item as { functionCall?: { id?: unknown } } | null)?.functionCall?.id),
  )
}
