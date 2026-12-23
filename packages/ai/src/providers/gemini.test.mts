import { describe, expect, it, vi } from 'vitest'

import { buildGeminiJsonRequest, callGeminiJson, parseGeminiJson } from './gemini-json.mts'
import type { GenerateGeminiContent } from './gemini-response.mts'
import { buildGeminiToolTurnRequest, callGeminiToolTurn } from './gemini-tool-turn.mts'
import type { ToolTurnRequest } from './tool-turn-types.mts'
import type { GenerateJsonRequest } from './types.mts'

const MODEL = 'gemini-test'
const USAGE = {
  promptTokenCount: 50,
  cachedContentTokenCount: 20,
  toolUsePromptTokenCount: 5,
  candidatesTokenCount: 100,
  thoughtsTokenCount: 40,
}
const BILLED = {
  provider: 'gemini',
  transport: 'direct',
  serviceTier: 'standard',
  model: 'gemini-test-001',
  responseId: 'response',
  usage: {
    inputTokens: 55,
    cacheReadTokens: 20,
    cacheWrite5mTokens: 0,
    cacheWrite1hTokens: 0,
    outputTokens: 140,
    reasoningOutputTokens: 40,
  },
}

const respond = (candidate: unknown, overrides: Record<string, unknown> = {}) => ({
  responseId: 'response',
  modelVersion: 'gemini-test-001',
  usageMetadata: USAGE,
  candidates: [candidate],
  ...overrides,
})
const answer = (...parts: unknown[]) => ({ finishReason: 'STOP', content: { parts } })

const jsonRequest: GenerateJsonRequest<{ total: number }> = {
  instructions: 'Add the amounts.',
  input: '40 and 2',
  schemaName: 'sum',
  schema: { type: 'object', required: ['total'], properties: { total: { type: 'integer' } } },
  parse: (value) => value as { total: number },
  maxOutputTokens: 1024,
}
const toolRequest: ToolTurnRequest = {
  instructions: 'Use tools.',
  messages: [{ role: 'user', text: 'Divide 100 by 2.' }],
  tools: [{ name: 'divide', description: 'Divide.', inputSchema: { type: 'object' } }],
  maxOutputTokens: 512,
}

describe('Gemini JSON calls', () => {
  it('sends the schema and returns the validated answer with its usage', async () => {
    const generate = vi
      .fn<GenerateGeminiContent>()
      .mockResolvedValue(
        respond(answer({ text: 'adding', thought: true }, { text: '{"total":42}' })),
      )
    const { signal } = new AbortController()
    await expect(
      callGeminiJson(
        generate,
        MODEL,
        { ...jsonRequest, effort: 'low', temperature: 0, maxRetries: 0 },
        { serviceTier: 'batch', signal },
      ),
    ).resolves.toEqual({ ...BILLED, serviceTier: 'batch', output: { total: 42 } })
    expect(generate).toHaveBeenCalledExactlyOnceWith(
      MODEL,
      {
        systemInstruction: { parts: [{ text: 'Add the amounts.' }] },
        contents: [{ role: 'user', parts: [{ text: '40 and 2' }] }],
        generationConfig: {
          maxOutputTokens: 1024,
          thinkingConfig: { thinkingLevel: 'LOW' },
          responseMimeType: 'application/json',
          responseJsonSchema: jsonRequest.schema,
          temperature: 0,
        },
      },
      { signal, maxRetries: 0 },
    )
  })

  it('uses the standard tier and the requested model when the response names none', async () => {
    const response = respond(answer({ text: '{"total":1}' }), { modelVersion: undefined })
    await expect(callGeminiJson(async () => response, MODEL, jsonRequest)).resolves.toMatchObject({
      model: MODEL,
      serviceTier: 'standard',
    })
    expect(buildGeminiJsonRequest(jsonRequest).generationConfig).not.toHaveProperty(
      'thinkingConfig',
    )
  })

  it.each([
    ['a schema mismatch', answer({ text: '[]' }), 'invalid-response'],
    ['a function call', answer({ functionCall: { name: 'x', args: {} } }), 'invalid-response'],
    ['no text', answer(), 'invalid-response'],
    ['a malformed part', answer(null), 'invalid-response'],
    ['a malformed call', answer({ functionCall: { name: 'x', args: [] } }), 'invalid-response'],
    ['a call that is not an object', answer({ functionCall: 'x' }), 'invalid-response'],
    ['a missing candidate', undefined, 'invalid-response'],
    ['an unknown finish reason', { finishReason: 'OTHER' }, 'invalid-response'],
    ['a stop without content', { finishReason: 'STOP' }, 'invalid-response'],
    ['a stop without parts', { finishReason: 'STOP', content: {} }, 'invalid-response'],
    ['a truncated answer', { finishReason: 'MAX_TOKENS' }, 'output-truncated'],
    ['a safety block', { finishReason: 'SAFETY' }, 'refusal'],
  ])('keeps the billed usage for %s', (_name, candidate, code) => {
    expect(() => parseGeminiJson(MODEL, jsonRequest, respond(candidate))).toThrow(
      expect.objectContaining({ code, retryClass: 'permanent', billedResponse: BILLED }),
    )
  })

  it('keeps the billed usage when the response has no candidate list', () => {
    const response = respond(undefined, { candidates: undefined })
    expect(() => parseGeminiJson(MODEL, jsonRequest, response)).toThrow(
      expect.objectContaining({ code: 'invalid-response', billedResponse: BILLED }),
    )
  })

  it('bills a blocked prompt, which has no candidates or output counts', () => {
    const response = respond(undefined, {
      candidates: undefined,
      usageMetadata: { promptTokenCount: 50 },
      promptFeedback: { blockReason: 'SAFETY' },
    })
    expect(() => parseGeminiJson(MODEL, jsonRequest, response)).toThrow(
      expect.objectContaining({
        code: 'refusal',
        billedResponse: expect.objectContaining({
          usage: expect.objectContaining({ inputTokens: 50, outputTokens: 0 }),
        }),
      }),
    )
  })

  it.each([
    ['no body', null],
    ['no response ID', respond(answer({ text: '{}' }), { responseId: '' })],
    ['no usage', respond(answer({ text: '{}' }), { usageMetadata: undefined })],
    [
      'a negative count',
      respond(answer({ text: '{}' }), { usageMetadata: { promptTokenCount: -1 } }),
    ],
    [
      'an answer without output usage',
      respond(answer({ text: '{"total":1}' }), { usageMetadata: { promptTokenCount: 4 } }),
    ],
  ])('never reports %s as free', (_name, response) => {
    expect(() => parseGeminiJson(MODEL, jsonRequest, response)).toThrow(
      expect.objectContaining({
        code: 'invalid-response',
        retryClass: 'permanent',
        ambiguousBilled: true,
      }),
    )
  })
})

describe('Gemini tool turns', () => {
  const signed = {
    functionCall: { id: 'provider-id', name: 'divide', args: { numerator: 100, denominator: 2 } },
    thoughtSignature: 'signature',
  }

  it('replays signed parts unchanged and links the result by name and ID', async () => {
    const generate = vi.fn<GenerateGeminiContent>().mockResolvedValue(respond(answer(signed)))
    const { output, ...billed } = await callGeminiToolTurn(generate, MODEL, {
      ...toolRequest,
      maxRetries: 2,
    })
    expect(generate).toHaveBeenCalledExactlyOnceWith(MODEL, expect.anything(), { maxRetries: 2 })
    expect(billed).toEqual(BILLED)
    expect(output).toEqual({
      text: '',
      toolCalls: [{ id: 'provider-id', name: 'divide', input: signed.functionCall.args }],
      providerItems: [signed],
    })
    expect(
      buildGeminiToolTurnRequest({
        ...toolRequest,
        effort: 'high',
        messages: [
          ...toolRequest.messages,
          { role: 'assistant', ...output },
          { role: 'tool', results: [{ callId: 'provider-id', content: '50' }] },
        ],
      }),
    ).toEqual({
      systemInstruction: { parts: [{ text: 'Use tools.' }] },
      contents: [
        { role: 'user', parts: [{ text: 'Divide 100 by 2.' }] },
        { role: 'model', parts: [signed] },
        {
          role: 'user',
          parts: [
            {
              functionResponse: {
                id: 'provider-id',
                name: 'divide',
                response: { output: '50' },
              },
            },
          ],
        },
      ],
      generationConfig: { maxOutputTokens: 512, thinkingConfig: { thinkingLevel: 'HIGH' } },
      tools: [
        {
          functionDeclarations: [
            { name: 'divide', description: 'Divide.', parametersJsonSchema: { type: 'object' } },
          ],
        },
      ],
      toolConfig: { functionCallingConfig: { mode: 'ANY' } },
    })
  })

  it('makes an ID when Gemini sends none, and does not send it back', async () => {
    const part = { functionCall: { name: 'divide', args: {} } }
    const { output } = await callGeminiToolTurn(
      async () => respond(answer({ text: 'Dividing.' }, part)),
      MODEL,
      toolRequest,
    )
    expect(output.toolCalls).toEqual([{ id: 'response-1', name: 'divide', input: {} }])
    const { contents } = buildGeminiToolTurnRequest({
      ...toolRequest,
      messages: [
        { role: 'assistant', ...output, providerItems: [null, ...(output.providerItems ?? [])] },
        { role: 'tool', results: [{ callId: 'response-1', content: 'no', isError: true }] },
      ],
    })
    expect(contents[1]).toEqual({
      role: 'user',
      parts: [{ functionResponse: { name: 'divide', response: { error: 'no' } } }],
    })
  })

  it('rebuilds an assistant message that has no provider items', () => {
    const toolCalls = [{ id: 'a', name: 'divide', input: { numerator: 1 } }]
    const call = { functionCall: { name: 'divide', args: { numerator: 1 } } }
    const { contents } = buildGeminiToolTurnRequest({
      ...toolRequest,
      messages: [
        { role: 'assistant', text: 'Dividing.', toolCalls },
        { role: 'assistant', text: '', toolCalls },
      ],
    })
    expect(contents).toEqual([
      { role: 'model', parts: [{ text: 'Dividing.' }, call] },
      { role: 'model', parts: [call] },
    ])
  })

  it('accepts a call without arguments and replays it unchanged', async () => {
    const part = { functionCall: { name: 'finish' } }
    const { output } = await callGeminiToolTurn(
      async () => respond(answer(part)),
      MODEL,
      toolRequest,
    )
    expect(output).toEqual({
      text: '',
      toolCalls: [{ id: 'response-0', name: 'finish', input: {} }],
      providerItems: [part],
    })
  })

  it('rejects a turn that answers in text only, and keeps its billed usage', async () => {
    await expect(
      callGeminiToolTurn(async () => respond(answer({ text: 'Fifty.' })), MODEL, toolRequest),
    ).rejects.toMatchObject({
      code: 'invalid-response',
      retryClass: 'permanent',
      billedResponse: BILLED,
    })
  })

  it('sends results in call order, because calls without IDs are matched by order', async () => {
    const lookup = (key: string) => ({ functionCall: { name: 'lookup', args: { key } } })
    const { output } = await callGeminiToolTurn(
      async () => respond(answer(lookup('a'), lookup('b'))),
      MODEL,
      toolRequest,
    )
    const { contents } = buildGeminiToolTurnRequest({
      ...toolRequest,
      messages: [
        { role: 'assistant', ...output },
        {
          role: 'tool',
          results: [
            { callId: 'response-1', content: 'result b' },
            { callId: 'response-0', content: 'result a' },
          ],
        },
      ],
    })
    expect(contents[1]).toEqual({
      role: 'user',
      parts: [
        { functionResponse: { name: 'lookup', response: { output: 'result a' } } },
        { functionResponse: { name: 'lookup', response: { output: 'result b' } } },
      ],
    })
  })

  it('rejects a result that matches no earlier call', () => {
    expect(() =>
      buildGeminiToolTurnRequest({
        ...toolRequest,
        messages: [{ role: 'tool', results: [{ callId: 'missing', content: '' }] }],
      }),
    ).toThrow(expect.objectContaining({ code: 'invalid-request', retryClass: 'permanent' }))
  })
})
