import type Anthropic from '@anthropic-ai/sdk'
import {
  anthropicBilledResponse,
  anthropicRequestOptions,
  assertAnthropicCompleted,
  type CreateAnthropicMessage,
} from './anthropic-json.mts'
import { classifyAnthropicError } from './errors.mts'
import type {
  AgentTurnMessage,
  ToolCall,
  ToolTurnRequest,
  ToolTurnResult,
} from './tool-turn-types.mts'

function toAnthropicMessage(message: AgentTurnMessage): Anthropic.MessageParam {
  if (message.role === 'user') return { role: 'user', content: message.text }
  if (message.role === 'tool') {
    return {
      role: 'user',
      content: message.results.map((result) => ({
        type: 'tool_result' as const,
        tool_use_id: result.callId,
        content: result.content,
        ...(result.isError ? { is_error: true } : {}),
      })),
    }
  }
  if (message.providerItems) {
    // Signed thinking blocks must come back unchanged, in order, or the API drops or rejects them.
    return {
      role: 'assistant',
      content: [...(message.providerItems as Anthropic.ContentBlockParam[])],
    }
  }
  return {
    role: 'assistant',
    content: [
      ...(message.text ? [{ type: 'text' as const, text: message.text }] : []),
      ...message.toolCalls.map((call) => ({
        type: 'tool_use' as const,
        id: call.id,
        name: call.name,
        input: call.input,
      })),
    ],
  }
}

/**
 * Builds Messages params for one tool turn. `tool_choice: auto` lets a thinking model think
 * before it calls a tool (a forced call skips thinking), so the model may answer without one.
 */
export function buildAnthropicToolTurnParams(
  model: string,
  request: ToolTurnRequest,
): Anthropic.MessageCreateParamsNonStreaming {
  return {
    model,
    max_tokens: request.maxOutputTokens,
    system: request.instructions,
    messages: request.messages.map(toAnthropicMessage),
    tools: request.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.inputSchema as Anthropic.Tool.InputSchema,
    })),
    tool_choice: { type: 'auto' },
    ...(request.effort ? { output_config: { effort: request.effort } } : {}),
    ...(request.safetyIdentifier ? { metadata: { user_id: request.safetyIdentifier } } : {}),
  }
}

/**
 * Reads a Messages turn. A refusal or a turn cut off at `max_tokens` (whose tool input may be
 * incomplete) is unusable but still billed, so the thrown error carries the billed response. A
 * completed turn without a tool call is a result with no `toolCalls`. `providerItems` holds the
 * content blocks as returned, thinking blocks included, to replay on the next turn.
 */
export function parseAnthropicToolTurn(message: Anthropic.Message): ToolTurnResult {
  const billed = anthropicBilledResponse(message)
  assertAnthropicCompleted(message, billed)
  const toolCalls: ToolCall[] = []
  let text = ''
  for (const block of message.content) {
    if (block.type === 'text') text += block.text
    if (block.type === 'tool_use') {
      toolCalls.push({ id: block.id, name: block.name, input: block.input })
    }
  }
  return { ...billed, output: { text, toolCalls, providerItems: message.content } }
}

/** One Messages turn through an injected client function; sequencing turns is the caller's. */
export async function callAnthropicToolTurn(
  createMessage: CreateAnthropicMessage,
  model: string,
  request: ToolTurnRequest,
  signal?: AbortSignal,
): Promise<ToolTurnResult> {
  let message: Anthropic.Message
  try {
    message = await createMessage(
      buildAnthropicToolTurnParams(model, request),
      anthropicRequestOptions(request.maxRetries, signal),
    )
  } catch (err) {
    throw classifyAnthropicError(err)
  }
  return parseAnthropicToolTurn(message)
}
