/**
 * Keeps the AI-agent docs honest: the two skill copies must match, every file the docs point to must exist,
 * and Antigravity rule files must have the front-matter Antigravity requires (otherwise it silently drops them).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import path from 'path'

const root = path.resolve(__dirname, '../..')
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n')

test('crypto-trader skill is identical for Claude Code and Antigravity', () => {
  assert.equal(read('.claude/skills/crypto-trader/SKILL.md'), read('.agents/skills/crypto-trader/SKILL.md'))
})

test('files referenced by the AI docs exist', () => {
  const docs = ['AI_RULES.md', 'AGENTS.md', 'CLAUDE.md', 'GEMINI.md', ...fs.readdirSync(path.join(root, 'docs')).map((f) => `docs/${f}`)]
  const missing: string[] = []
  for (const d of docs) {
    const text = read(d)
    const refs = new Set<string>()
    for (const m of text.matchAll(/`((?:docs|app|tests|scripts|worker|kronos-service|\.agents|\.claude)\/[A-Za-z0-9_./\-\[\]]+?\.(?:md|ts|tsx|js|mjs|py|json))`/g)) refs.add(m[1])
    for (const m of text.matchAll(/`((?:AI_RULES|AGENTS|CLAUDE|GEMINI|README|AUDIT-2026-11-12)\.md)`/g)) refs.add(m[1])
    for (const r of refs) {
      if (r.includes('<') || r.startsWith('kronos-service/results/')) continue // placeholders / git-ignored local results
      if (!fs.existsSync(path.join(root, r))) missing.push(`${d} → ${r}`)
    }
  }
  assert.deepEqual(missing, [])
})

test('Antigravity rule files have a valid trigger and stay under 24 KB', () => {
  const dir = path.join(root, '.agents/rules')
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.md'))) {
    const text = read(`.agents/rules/${f}`)
    assert.match(text, /^---\ntrigger: (always_on|model_decision|glob|manual)\n/, f)
    if (/trigger: glob/.test(text)) assert.match(text, /\nglobs?: /, f)
    assert.ok(Buffer.byteLength(text) < 24_000, `${f} too large`)
  }
  for (const f of ['AGENTS.md', 'GEMINI.md', 'AI_RULES.md']) assert.ok(Buffer.byteLength(read(f)) < 24_000, `${f} too large`)
})
