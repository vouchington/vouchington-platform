import type { JsonSchema, ModelCallResult, ModelEffort } from './types.mts'

/** A function the model may call. The input schema is JSON Schema; arguments arrive parsed. */
export type ToolDefinition = {
  name: string
  description: string
  inputSchema: JsonSchema
}

/** One tool call the model made. `input` is the parsed arguments, not yet validated. */
export type ToolCall = {
  id: string
  name: string
  input: unknown
}

export type ToolResultBlock = {
  callId: string
  content: string
  isError?: boolean
}

/**
 * The provider-neutral conversation of a tool-using agent. Each adapter turns it into its own
 * message or item list, so the application keeps one transcript whichever provider serves it.
 */
export type AgentTurnMessage =
  | { role: 'user'; text: string }
  | {
      role: 'assistant'
      text: string
      toolCalls: readonly ToolCall[]
      /**
       * The provider's raw output items from `ToolTurnOutput.providerItems`. When present they are
       * replayed verbatim in place of `text` and `toolCalls`, so reasoning items (OpenAI), signed
       * thinking blocks (Anthropic), and thought signatures (Gemini) survive between tool turns.
       * Replay them only to the provider that produced them.
       */
      providerItems?: readonly unknown[]
    }
  | { role: 'tool'; results: readonly ToolResultBlock[] }

export type ToolTurnRequest = {
  instructions: string
  messages: readonly AgentTurnMessage[]
  tools: readonly ToolDefinition[]
  maxOutputTokens: number
  safetyIdentifier?: string
  promptCacheKey?: string
  flex?: boolean
  maxRetries?: number
  effort?: ModelEffort
}

/**
 * What one model turn produced: free text, and the tool calls it requires an answer to. Anthropic
 * turns use `tool_choice: auto`, so `toolCalls` may be empty: the model answered in text only, and
 * the caller decides whether to nudge it toward a tool. The OpenAI and Gemini adapters
 * require a call.
 */
export type ToolTurnOutput = {
  text: string
  toolCalls: readonly ToolCall[]
  /**
   * The provider's raw output items, to replay on the next turn as the assistant message's
   * `providerItems`: OpenAI output items (reasoning included), Anthropic content blocks (thinking
   * blocks and their signatures included), or Gemini parts (thought signatures included).
   */
  providerItems?: readonly unknown[]
}

export type ToolTurnResult = ModelCallResult<ToolTurnOutput>
