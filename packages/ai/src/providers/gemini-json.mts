import { unusable } from './errors.mts'
import { parseGeminiAnswer, type GenerateGeminiContent } from './gemini-response.mts'
import type { GenerateJsonRequest, ModelCallResult, ModelEffort } from './types.mts'
import { parseSchemaValidJson } from './validate-output.mts'

export function geminiGenerationConfig(request: { maxOutputTokens: number; effort?: ModelEffort }) {
  return {
    maxOutputTokens: request.maxOutputTokens,
    ...(request.effort ? { thinkingConfig: { thinkingLevel: request.effort.toUpperCase() } } : {}),
  }
}

/** Builds a `generateContent` body for schema-constrained JSON. Batch rows take the same body. */
export function buildGeminiJsonRequest<T>(request: GenerateJsonRequest<T>) {
  return {
    systemInstruction: { parts: [{ text: request.instructions }] },
    contents: [{ role: 'user', parts: [{ text: request.input }] }],
    generationConfig: {
      ...geminiGenerationConfig(request),
      responseMimeType: 'application/json',
      responseJsonSchema: request.schema,
      temperature: request.temperature,
      topP: request.topP,
      topK: request.topK,
    },
  }
}

/** `serviceTier` is the caller's price tier: the response does not say how the call was billed. */
export function parseGeminiJson<T>(
  model: string,
  request: GenerateJsonRequest<T>,
  response: unknown,
  serviceTier = 'standard',
): ModelCallResult<T> {
  const { billed, text, toolCalls } = parseGeminiAnswer(model, response, serviceTier)
  if (toolCalls.length > 0) {
    throw unusable('invalid-response', 'Unexpected Gemini function call.', billed)
  }
  try {
    return { ...billed, output: parseSchemaValidJson(text, request) }
  } catch (err) {
    throw unusable('invalid-response', 'Gemini output failed validation.', billed, err)
  }
}

/** One JSON call through an injected client function, which classifies its own HTTP errors. */
export async function callGeminiJson<T>(
  generateContent: GenerateGeminiContent,
  model: string,
  request: GenerateJsonRequest<T>,
  options: { serviceTier?: string; signal?: AbortSignal } = {},
): Promise<ModelCallResult<T>> {
  const response = await generateContent(model, buildGeminiJsonRequest(request), {
    signal: options.signal,
    maxRetries: request.maxRetries,
  })
  return parseGeminiJson(model, request, response, options.serviceTier)
}
