import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

const repoRegistrations = [
  '.mcp.json',
  '.claude/settings.json',
  '.claude/settings.local.json',
  '.codex/config.toml',
  '.cursor/mcp.json',
]

const trackedFiles = (...pathspecs: string[]) =>
  execFileSync('git', ['ls-files', '-z', '--', ...pathspecs], { encoding: 'utf8' })
    .split('\0')
    .filter(Boolean)

describe('Agent Blackboard host configuration', () => {
  it('tracks no repository-level MCP registration or host settings', () => {
    expect(trackedFiles(...repoRegistrations)).toEqual([])
    expect(trackedFiles('.claude', '.codex').toSorted()).toEqual([
      '.claude/README.md',
      '.codex/README.md',
    ])
  })

  it('ignores the removed host configuration paths', () => {
    const ignored = execFileSync(
      'git',
      ['check-ignore', '--no-index', '--', '.claude/settings.json', '.codex/config.toml'],
      { encoding: 'utf8' },
    )
    expect(ignored.split('\n').filter(Boolean)).toEqual([
      '.claude/settings.json',
      '.codex/config.toml',
    ])
  })

  it('declares no blackboard server, plugin, marketplace, or tool grant', () => {
    const files = trackedFiles(
      ':(glob)*',
      ':(glob).*',
      '.claude',
      '.codex',
      '.github',
      ':(exclude)test/agent-blackboard-config.test.mts',
    ).filter((path) => !path.endsWith('pnpm-lock.yaml'))
    expect(files).toContain('AGENTS.md')
    for (const path of files) {
      const contents = readFileSync(path, 'utf8')
      for (const pattern of [
        /agent-blackboard@/u,
        /enabledMcpjsonServers/u,
        /mcp__agent[-_]blackboard__/u,
        /mcp__vouchington[-_]tooling__/u,
        /plugin marketplace add/u,
        /\[plugins\./u,
        /"mcpServers"/u,
      ]) {
        expect({ path, match: pattern.test(contents) }).toEqual({ path, match: false })
      }
    }
  })

  it('names the journaling plugin and skills in the harness READMEs', () => {
    for (const path of ['.claude/README.md', '.codex/README.md']) {
      const instructions = readFileSync(path, 'utf8')
      expect(instructions).toMatch(/`agent-blackboard` plugin and the\s+`agent-journaling` skills/u)
      expect(instructions).not.toMatch(/`vouchington-tooling` MCP server/u)
    }
  })

  it('requires fail-closed, explicit session journaling in root instructions', () => {
    const instructions = readFileSync('AGENTS.md', 'utf8')
    expect(instructions).toMatch(/`agent-blackboard` plugin and the\s+`agent-journaling` skills/u)
    expect(instructions).not.toMatch(/`vouchington-tooling` MCP server/u)
    expect(instructions).not.toMatch(/`vouchington-workflow:blackboard`/u)
    expect(instructions).not.toMatch(/upstream `agent-blackboard` plugin/u)
    expect(instructions).toMatch(/Pass\s+your\s+session\s+id\s+explicitly/u)
    expect(instructions).toMatch(/generate\s+once\s+and\s+reuse\s+for\s+the\s+whole\s+session/u)
    expect(instructions).toMatch(
      /A\s+missing\s+id\s+is\s+never\s+a\s+reason\s+to\s+skip\s+an\s+entry/u,
    )
    expect(instructions).toMatch(/fail closed/iu)
  })
})
