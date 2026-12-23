import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateDay } from '../src/sim.js'
import { runDay, summarize } from '../src/engine.js'
import { LocalMemory } from '../src/memory-local.js'

async function twoDays(shared) {
  const memory = new LocalMemory({ shared })
  return [1, 2].map((n) => generateDay({ day: n })).reduce(async (acc, day) => [...(await acc), summarize(await runDay(day, { memory }), day)], [])
}

test('shared memory stops every planted takeover earlier than private memory', async () => {
  const [b1, b2] = await twoDays(false)
  const [s1, s2] = await twoDays(true)
  assert.equal(s1.takeovers + s2.takeovers, 0)
  assert.ok(b1.takeovers + b2.takeovers > 0)
  assert.ok(s1.meanStepsEarly > b1.meanStepsEarly + 1)
  assert.ok(s2.meanStepsEarly > b2.meanStepsEarly + 1)
})

test('sharing only the posters saves the later customers, sharing the notes too saves the first one', async () => {
  const run = async (memory, quiet) => {
    let takeovers = 0, firstMove = 0
    for (const day of [1, 2].map((n) => generateDay({ day: n, quiet }))) {
      const s = summarize(await runDay(day, { memory }), day)
      takeovers += s.takeovers
      if (day.day === 2) firstMove = s.perAttack.filter((a) => a.ring !== 'ring-D' && a.caughtStep === 1).length
    }
    return { takeovers, firstMove }
  }
  assert.deepEqual(await run(new LocalMemory({ shared: false }), true), { takeovers: 6, firstMove: 0 })
  assert.deepEqual(await run(new LocalMemory({ shared: false, sharedPatterns: true }), true), { takeovers: 4, firstMove: 6 })
  assert.deepEqual(await run(new LocalMemory({ shared: true }), true), { takeovers: 0, firstMove: 6 })
  assert.equal((await run(new LocalMemory({ shared: false, sharedPatterns: true }), false)).takeovers, 4)
})

test('a confirmed pattern lets a later victim of the same ring be blocked at step 1', async () => {
  const [s1] = await twoDays(true)
  const ringA = s1.perAttack.filter((a) => a.ring === 'ring-A')
  assert.equal(ringA.at(-1).caughtStep, 1)
})
