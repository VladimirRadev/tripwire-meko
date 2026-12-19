import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseNote, caseWriter, prompt } from '../src/writer.js'

const event = { action: 'block', risk: 0.9, rule: 'r', channel: 'device', desc: 'device emu bound', parts: [{ why: 'signals from login', add: 0.2 }] }

test('a model reply is parsed into reasoning and plan', () => {
  assert.deepEqual(parseNote('Sure: {"reasoning":"Because.","plan":["Freeze","Call"]}'), { reasoning: 'Because.', plan: ['Freeze', 'Call'] })
  assert.equal(parseNote('no json'), null)
  assert.equal(parseNote('{"reasoning":"x","plan":[]}'), null)
})

test('the writer falls back to a template when the model fails', async () => {
  const w = caseWriter(async () => { throw new Error('quota') })
  const n = await w({ event, signals: [], patternHits: [], playbook: '' })
  assert.match(n.reasoning, /Blocked because signals from login/)
  assert.equal(n.usage, null)
})

test('the prompt carries the shared-memory evidence', () => {
  const [, user] = prompt({ event, signals: [{ channel: 'login', text: '20 failed logins' }], patternHits: [{ entity: 'ip=1', patternId: 'PAT-1' }], playbook: 'freeze' })
  assert.match(user.content, /login agent: 20 failed logins/)
  assert.match(user.content, /ip=1 is in PAT-1/)
})
