import { ModelProviderError, unusable } from './errors.mts'
import type { ToolCall } from './tool-turn-types.mts'
import type { BilledModelResponse } from './types.mts'

/**
 * Sends one `generateContent` body and returns the parsed response; the caller owns auth and HTTP.
 * `maxRetries` is the request's own limit, where 0 disables retries. When unset, the function decides.
 */
export type GenerateGeminiContent = (
  model: string,
  body: unknown,
  options: { signal: AbortSignal | undefined; maxRetries: number | undefined },
) => Promise<unknown>

const BLOCKED_FINISH_REASONS = new Set([
  'SAFETY',
  'RECITATION',
  'BLOCKLIST',
  'PROHIBITED_CONTENT',
  'SPII',
])

export interface GeminiAnswer {
  billed: BilledModelResponse
  text: string
  toolCalls: ToolCall[]
  parts: unknown[]
}

/**
 * Reads a `generateContent` response. Every unusable answer that carries usage throws with the billed
 * response; one without readable usage throws as ambiguously billed, never as free.
 */
export function parseGeminiAnswer(
  model: string,
  response: unknown,
  serviceTier: string,
): GeminiAnswer {
  const { billed, hasOutputUsage } = parseBilledResponse(model, response, serviceTier)
  const parts = completedParts(response as Record<string, unknown>, billed)
  // A blocked response may omit zero counts, but a completed answer always has output.
  if (!hasOutputUsage) throw ambiguouslyBilled('Gemini omitted candidate usage.')

  const toolCalls: ToolCall[] = []
  let text = ''
  for (const [index, part] of parts.entries()) {
    if (!isObject(part)) throw unusable('invalid-response', 'Invalid Gemini part.', billed)
    if (part.thought === true) continue
    if (typeof part.text === 'string') text += part.text
    if (part.functionCall === undefined) continue
    const call = part.functionCall
    if (!isObject(call)) {
      throw unusable('invalid-response', 'Invalid Gemini function call.', billed)
    }
    // Gemini may omit the arguments of a function that takes none.
    const { name, args = {} } = call
    if (!isNonEmptyString(name) || !isObject(args)) {
      throw unusable('invalid-response', 'Invalid Gemini function call.', billed)
    }
    // Vertex can omit call ids, so make one for the transcript without changing the signed parts.
    const id = isNonEmptyString(call.id) ? call.id : `${billed.responseId}-${index}`
    toolCalls.push({ id, name, input: args })
  }
  if (!text && toolCalls.length === 0) {
    throw unusable('invalid-response', 'Gemini returned no answer.', billed)
  }
  return { billed, text, toolCalls, parts }
}

function parseBilledResponse(model: string, response: unknown, serviceTier: string) {
  if (
    !isObject(response) ||
    !isObject(response.usageMetadata) ||
    !isNonEmptyString(response.responseId)
  ) {
    throw ambiguouslyBilled('Gemini returned incomplete billing metadata.')
  }
  const {
    promptTokenCount,
    cachedContentTokenCount = 0,
    candidatesTokenCount = 0,
    thoughtsTokenCount = 0,
    toolUsePromptTokenCount = 0,
  } = response.usageMetadata
  if (
    !isCount(promptTokenCount) ||
    !isCount(cachedContentTokenCount) ||
    cachedContentTokenCount > promptTokenCount ||
    !isCount(candidatesTokenCount) ||
    !isCount(thoughtsTokenCount) ||
    !isCount(toolUsePromptTokenCount)
  ) {
    throw ambiguouslyBilled('Gemini returned invalid token usage.')
  }
  const billed: BilledModelResponse = {
    provider: 'gemini',
    transport: 'direct',
    serviceTier,
    model: isNonEmptyString(response.modelVersion) ? response.modelVersion : model,
    responseId: response.responseId,
    usage: {
      inputTokens: promptTokenCount + toolUsePromptTokenCount,
      cacheReadTokens: cachedContentTokenCount,
      cacheWrite5mTokens: 0,
      cacheWrite1hTokens: 0,
      outputTokens: candidatesTokenCount + thoughtsTokenCount,
      reasoningOutputTokens: thoughtsTokenCount,
    },
  }
  return { billed, hasOutputUsage: candidatesTokenCount > 0 }
}

function completedParts(response: Record<string, unknown>, billed: BilledModelResponse): unknown[] {
  if (isObject(response.promptFeedback) && response.promptFeedback.blockReason) {
    throw unusable('refusal', 'Gemini blocked the prompt.', billed)
  }
  const candidate: unknown = Array.isArray(response.candidates) ? response.candidates[0] : undefined
  if (!isObject(candidate) || typeof candidate.finishReason !== 'string') {
    throw unusable('invalid-response', 'Gemini returned no completed candidate.', billed)
  }
  if (candidate.finishReason === 'MAX_TOKENS') {
    throw unusable('output-truncated', 'Gemini reached the output limit.', billed)
  }
  if (BLOCKED_FINISH_REASONS.has(candidate.finishReason)) {
    throw unusable('refusal', 'Gemini blocked the response.', billed)
  }
  if (
    candidate.finishReason !== 'STOP' ||
    !isObject(candidate.content) ||
    !Array.isArray(candidate.content.parts)
  ) {
    throw unusable('invalid-response', 'Gemini returned an incomplete candidate.', billed)
  }
  return candidate.content.parts
}

function ambiguouslyBilled(message: string): ModelProviderError {
  return new ModelProviderError('invalid-response', message, {
    retryClass: 'permanent',
    ambiguousBilled: true,
  })
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value !== ''
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}
