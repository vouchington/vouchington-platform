import type Anthropic from '@anthropic-ai/sdk'
import { describe, expect, it } from 'vitest'
import { buildAnthropicToolTurnParams, parseAnthropicToolTurn } from './anthropic-tool-turn.mts'
import type { AgentTurnMessage, ToolTurnRequest } from './tool-turn-types.mts'

// Messages API responses in their wire shape, as a thinking model returns them with the default
// `display: "omitted"`: thinking text is empty, and only the signature lets the API verify it.
const toolTurnResponse = JSON.parse(`{
  "id": "msg_01TurnOne",
  "type": "message",
  "role": "assistant",
  "model": "claude-haiku-5-5",
  "stop_reason": "tool_use",
  "stop_sequence": null,
  "content": [
    { "type": "thinking", "thinking": "", "signature": "EqQBCkYIBhgCKkA1sig" },
    { "type": "text", "text": "Checking the topics.", "citations": null },
    { "type": "redacted_thinking", "data": "EmwKAhgBEgy3redacted" },
    { "type": "tool_use", "id": "toolu_01A", "name": "submit_topics", "input": { "topics": ["rust"] } }
  ],
  "usage": { "input_tokens": 120, "output_tokens": 48, "service_tier": "standard" }
}`) as Anthropic.Message

const textOnlyResponse = JSON.parse(`{
  "id": "msg_01TurnTwo",
  "type": "message",
  "role": "assistant",
  "model": "claude-haiku-5-5",
  "stop_reason": "end_turn",
  "stop_sequence": null,
  "content": [
    { "type": "thinking", "thinking": "", "signature": "EqQBCkYIBhgCKkB2sig" },
    { "type": "text", "text": "These look like systems topics.", "citations": null }
  ],
  "usage": { "input_tokens": 180, "output_tokens": 30, "service_tier": "standard" }
}`) as Anthropic.Message

const request: ToolTurnRequest = {
  instructions: 'Tag the post.',
  maxOutputTokens: 1500,
  tools: [{ name: 'submit_topics', description: 'Submit topics', inputSchema: { type: 'object' } }],
  messages: [{ role: 'user', text: 'A post about borrow checking.' }],
}

describe('anthropic thinking round trip', () => {
  it('sends effort as output_config.effort and never sends thinking', () => {
    const params = buildAnthropicToolTurnParams('claude-haiku-5-5', { ...request, effort: 'high' })
    expect(params.output_config).toEqual({ effort: 'high' })
    expect(params.tool_choice).toEqual({ type: 'auto' })
    expect(params).not.toHaveProperty('thinking')
  })

  it('replays thinking blocks unchanged and in order on the next turn', () => {
    const turn = parseAnthropicToolTurn(structuredClone(toolTurnResponse))
    expect(turn.output.toolCalls).toEqual([
      { id: 'toolu_01A', name: 'submit_topics', input: { topics: ['rust'] } },
    ])
    const messages: AgentTurnMessage[] = [
      ...request.messages,
      { role: 'assistant', ...turn.output },
      { role: 'tool', results: [{ callId: 'toolu_01A', content: 'saved' }] },
    ]
    const params = buildAnthropicToolTurnParams('claude-haiku-5-5', { ...request, messages })
    expect(params.messages[1]).toEqual({ role: 'assistant', content: toolTurnResponse.content })
    expect(params.messages[2]?.content).toEqual([
      { type: 'tool_result', tool_use_id: 'toolu_01A', content: 'saved' },
    ])
  })

  it('returns a completed turn without a tool call as a usable result', () => {
    const turn = parseAnthropicToolTurn(structuredClone(textOnlyResponse))
    expect(turn.responseId).toBe('msg_01TurnTwo')
    expect(turn.output).toEqual({
      text: 'These look like systems topics.',
      toolCalls: [],
      providerItems: textOnlyResponse.content,
    })
    const params = buildAnthropicToolTurnParams('claude-haiku-5-5', {
      ...request,
      messages: [
        ...request.messages,
        { role: 'assistant', ...turn.output },
        { role: 'user', text: 'Call submit_topics now.' },
      ],
    })
    expect(params.messages[1]?.content).toEqual(textOnlyResponse.content)
  })
})
