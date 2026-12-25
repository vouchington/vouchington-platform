# @vouchington/ai

Provider-neutral model-call primitives. Subpath-only (there is no root export). Prompts, models,
price tables, budgets, transports, persistence, and spend caps are all injected by the application.
This package ships functions, builders, parsers, validators, and typed errors. Its only retry loop is
`createOpenAICompatibleResponseWithRetries`. `@anthropic-ai/sdk` is a peer dependency (the app owns the
client). Tests use fakes and recorded-shape fixtures only; no live provider call runs in CI.

## `@vouchington/ai/providers`

- Types: `ModelUsage`, `GenerateJsonRequest`, `BilledModelResponse`, `ModelCallResult`, `ModelEffort`.
- `ModelProviderError` and `classifyAnthropicError(error)`: one transient/permanent classification
  with `retryAfterMs`, `ambiguousBilled`, and the `billedResponse` of a billed-but-unusable answer.
- `isModelProviderError(value)`: type guard that recognizes a `ModelProviderError` (and subclasses)
  from any installed copy of the package. Errors carry the `Symbol.for('@vouchington/ai/ModelProviderError')`
  brand, and `instanceof ModelProviderError` also checks it, so pnpm duplicating the package across
  optional-peer contexts no longer breaks billing or reservation-release handling.
- `OpenAIInputItem` is the `openai` SDK's `ResponseInputItem`, so `OpenAIToolTurnParams` (plus a
  `model`) is assignable to `client.responses.create` without casts, and an SDK create function is
  assignable to `CreateOpenAIToolTurnResponse`. Types are checked against `openai` 7.43 (the peer
  range is `^7.39.0`); the type import means `openai` types must be installed to use these types.
- `anthropicUsageToModelUsage`, `openAIUsageToModelUsage`: normalize usage (whole-prompt
  `inputTokens`, cache reads/writes, reasoning tokens).
- `calcCostMicrounits(prices, provider, model, tier, usage)`, `getReportedCostMicrounits`,
  `normalizeModelAlias`, `isPricedModel`: pricing over an injected `PriceTable`.
- `assertSupportedRequest(selection, request, { prices, rejectsSamplingParameters })`.
- `buildAnthropicJsonParams` / `parseAnthropicJsonMessage` / `callAnthropicJson(createMessage, ...)`
  and `buildOpenAIJsonParams` / `parseOpenAIJsonResponse` / `callOpenAIJson(createResponse, ...)`:
  one schema-validated JSON call through an injected client function. OpenRouter is the same
  Responses shape; the app maps the model name and picks the endpoint inside `createResponse`.
- `buildGeminiJsonRequest` / `parseGeminiJson` / `callGeminiJson(generateContent, ...)`: the same for
  Gemini `generateContent`. The injected function owns authentication, HTTP, and HTTP error
  classification, so it works for both Vertex AI and the Gemini API. Batch rows can use the builder and
  parser alone. Pass `serviceTier` to label the price tier, which the response does not report. The
  injected function receives the request's `maxRetries` with the abort signal, and must apply both.
- `effort` (`low` | `medium` | `high`) on `GenerateJsonRequest` and `ToolTurnRequest` is sent to
  Anthropic as `output_config.effort` (merged with `output_config.format` on the JSON path) and to
  Gemini as `thinkingConfig.thinkingLevel`; unset keeps the model's default. The OpenAI adapters do not send it. No adapter sends `thinking`, so a
  model that thinks by default keeps thinking, and its thinking counts against `maxOutputTokens`.
- `parseSchemaValidJson(text, { schema, parse })`.
- Tool turns: `buildAnthropicToolTurnParams` / `parseAnthropicToolTurn` / `callAnthropicToolTurn`,
  `buildOpenAIToolTurnParams` / `parseOpenAIToolTurn` / `callOpenAIToolTurn`, and
  `buildGeminiToolTurnRequest` / `parseGeminiToolTurn` / `callGeminiToolTurn` turn one provider-neutral
  transcript (`AgentTurnMessage[]`) into one turn. The agent loop, tool execution, and validation of
  tool input stay with the application. OpenAI and Gemini turns require a tool call
  (`tool_choice: required`, function calling mode `ANY`); a turn without one throws `invalid-response`
  with its billed response.
  Anthropic turns use `tool_choice: auto`, so a thinking model thinks before it calls a tool; a
  completed turn may then come back with no `toolCalls`, and the caller decides how to continue.
  Each turn's `providerItems` (OpenAI output items, Anthropic content blocks with their signed
  thinking blocks, or Gemini parts with their thought signatures) go back unchanged as the
  assistant message's `providerItems` on the next turn, to the same provider.
- `openAIBilledResponse` and `assertCompletedOpenAIResponse`: shared response bookkeeping.

## `@vouchington/ai/openai`

OpenAI/OpenRouter Responses errors, retries, and streams (`openai` is an optional peer).

- `OpenAIResponseNotCompletedError`, `OpenAIResponseStreamIterationError`, `validateCompletedResponse`,
  `computeOutputText`: a non-completed response keeps its usage for the ledger.
  `validateCompletedResponse` guarantees a string `id` (a completed response without one throws
  `OpenAIResponseNotCompletedError`), so its result is a valid `OpenAIResponseLike`.
- `isOpenAIResponseNotCompletedError(value)`, `isOpenAIResponseStreamIterationError(value)`: guards
  that recognize these errors from any installed copy of the package; both classes carry a
  `Symbol.for` brand that `instanceof` also checks, as `ModelProviderError` does.
- Predicates: `isOpenAIRateLimitError`, `isOpenAIServerError`, `isOpenAIFlexResourceUnavailableError`,
  `isOpenAIFlexCapacityFailedResponseError`, `isExplicitClientCancelError`,
  `isOpenAIMissingPreviousResponseError`, `isOpenAINotFoundError`,
  `shouldLatchUnknownBilledOpenAIAttempt`, `describeOpenAIUpstreamFailure`.
- `getOpenAIRetryAfterMs(error, fallbackMs)`: from `retry-after-ms`, else `Retry-After`.
- `createOpenAICompatibleResponseWithRetries(createResponse, params, options, { priorAttempts, beforeAttempt })`:
  creates a response through an injected function, and retries only an unbilled flex-capacity
  rejection. `beforeAttempt` is awaited before every physical request, and a rejection prevents that
  request, so a spend cap can be checked there. `createResponse` receives `maxRetries: 0` and must pass
  it to the SDK, or the SDK sends requests that `beforeAttempt` never saw.
- `streamOpenAIResponseEvents(stream, { onResponseId, signal })`: yields text deltas and returns the
  completed response. Pass the request's `signal`: the SDK ends an aborted stream without an error,
  which otherwise looks like a stream that the provider cut short
  (`OpenAIResponseStreamIterationError`).
- `getOpenAIFlexFallback(params, error)` returns the default-tier resend params and trigger, or null.
  Resending (and re-checking spend caps first) is the application's call; `toOpenRouterModel` maps names.

Moderation and Bedrock embedding helpers have no third-party dependency, so they live in
`@vouchington/utils`: `ai-moderation`, `bedrock-embeddings`, and `bedrock-embedding-batches`.

## `@vouchington/ai/usage`

- `getUsageCostMicrounits(input, prices)`: a provider-reported cost, else list price from an injected
  price table, else null (never silently zero). Ledger columns and status are the app's.
- `parseUtcIsoTime`: exact UTC report-window edges.

Ledger SQL, idempotency keys and response-id rules, spend-cap policy, the uncertainty latch, and
classifier-run workflows are product policy and stay in the application.

## `@vouchington/ai/structured-decisions`

- `validateRequest`, `buildDecisionTransportRequest` (URL, model, and routing injected), `decodeResult`
  / `decodeAnswer` (strict; model and provider identity checks injected), `parseBilledUsage`.
- OpenAI `/v1/decisions` dialect: `buildOpenAIDecisionRequest` (URL and model injected; at most 400
  questions, 10 score levels) and `decodeOpenAIResult` (strict; a refusal is a permanent
  `invalid-response`). `parseBilledUsage` reads its usage as well.
- `readProviderErrorDetail` / `parseProviderErrorDetail` / `describeProviderErrorDetail`: bounded,
  user-content-free error bodies.
- `classifyByStatus`, `classifyOpenRouterFailure`, `classifyOpenAIFailure`, `classifyProviderResponse`: retry classes.
- `StructuredDecisionError` and `isStructuredDecisionError(value)`: branded like
  `ModelProviderError`, so the guard and `instanceof` work across installed package copies.

## Example sequence (owned by the application)

```ts
validateRequest(request)
const dispatch = buildDecisionTransportRequest({ url, provider, apiKey, model }, request)
await beforeSpendCapCheck()
const response = await fetch(dispatch.url, {
  method: 'POST',
  headers: dispatch.headers,
  body: JSON.stringify(dispatch.body),
})
if (!response.ok) {
  const detail = await readProviderErrorDetail(response)
  throw new StructuredDecisionError('provider-error', 'failed', response.status, {
    failure: classifyProviderResponse(classifyOpenRouterFailure, response, detail),
  })
}
const raw = await response.json()
await recordUsage(parseBilledUsage(raw))
return decodeResult(raw, request, { fallbackProvider: dispatch.provider })
```
