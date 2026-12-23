import { test } from 'node:test'
import assert from 'node:assert/strict'
import { liveCarry, liveEvent } from '../src/live.js'
import { localMeko } from '../src/meko-local.js'
import { replay } from '../src/game.js'

// The real cloud also returns patterns of other visitors and pieces of the playbook.
function busyMeko() {
  const call = localMeko()
  return async (name, a) => {
    const data = await call(name, a)
    if (name === 'knowledgebase_search') data.results.push({ chunk_text: 'Playbook: phone=... ' }, { chunk_text: `CONFIRMED ATTACK PATTERN PAT-live-other-1 ${a.query}` })
    // Meko also derives memories of its own from the decision messages of a conversation.
    if (name === 'memory_search') data.results.push({ id: 'x', memory: 'derived from a message', metadata: {} })
    if (name === 'context_search') return { results: { knowledge_base: [], memory: [] } }
    return data
  }
}
const writer = async () => ({ reasoning: 'r', plan: ['p'], usage: { input: 1, output: 1, model: 'm' } })

async function run(code) {
  const call = busyMeko(), out = []
  let carry = await liveCarry(code, 'live-20270110-1')
  for (;;) {
    const r = await liveEvent(carry, { call, signalsPack: 'S', patternsPack: 'P', writer, pollMs: 0 })
    if (r.done) return out
    out.push(r)
    carry = JSON.parse(JSON.stringify(carry)) // the state travels as JSON between requests
  }
}

test('the cloud run of a robbery takes the decisions the browser took', async () => {
  // all 10 robberies that the page can produce
  for (const code of ['gpm', 'gpsm', 'gsp', 'sg', 'sp'].flatMap((first) => ['g', 's'].map((second) => `abc123-${first}-${second}`))) {
    const [, first, second] = code.split('-')
    const browser = (await replay('abc123', first, second)).customers.flatMap((c) => c.decisions).map((d) => [d.id, d.risk, d.action])
    const cloud = (await run(code)).filter((r) => r.decision).map(({ decision: d }) => [d.id, d.risk, d.action])
    assert.deepEqual(cloud, browser, code)
  }
})

test('the call list counts only this visitor’s own pattern as a match', async () => {
  const kb = (await run('abc123-gsp-s')).flatMap((r) => r.calls).filter((c) => c.name === 'knowledgebase_search').map((c) => c.found)
  assert.deepEqual(kb, [0, 0, 0, 0, 1, 1]) // four looks before the stop, the analyst's check, customer two
})

test('the call list counts the notes of the agents, not what Meko derives from messages', async () => {
  const notes = (await run('abc123-gsp-s')).flatMap((r) => r.calls).filter((c) => c.name === 'memory_search').map((c) => c.found)
  assert.deepEqual(notes, [0, 1, 2, 3, 4, 0])
})

test('a live run starts only from a finished robbery', async () => {
  assert.equal(await liveCarry('abc123-gsp-', 'live-1'), null)
  assert.equal(await liveCarry('nonsense', 'live-1'), null)
  assert.equal(await liveCarry(undefined, 'live-1'), null)
})
