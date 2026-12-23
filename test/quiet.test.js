import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateDay, RINGS } from '../src/sim.js'
import { runDay, summarize } from '../src/engine.js'
import { LocalMemory } from '../src/memory-local.js'

const quiet = generateDay({ day: 2, quiet: true })

test('on the quiet day the returning rings make no failed logins and use a new account for the money', () => {
  const back = quiet.events.filter((e) => ['ring-A', 'ring-B'].includes(e.attack?.ring))
  assert.ok(back.length > 0)
  assert.ok(!back.some((e) => e.type === 'login_fail_burst'))
  assert.ok(!back.some((e) => [RINGS.A.iban, RINGS.B.iban].includes(e.iban)))
  assert.ok(back.some((e) => e.device === RINGS.A.device) && back.some((e) => e.callerPhone === RINGS.A.phone))
  assert.equal(quiet.events.length, 1000)
  assert.equal(quiet.truth.length, 9)
  for (const t of quiet.truth) assert.equal(quiet.events.filter((e) => e.account === t.account).length, t.steps)
})

test('the normal days are not changed by the quiet option', () => {
  assert.deepEqual(generateDay({ day: 2, quiet: false }), generateDay({ day: 2 }))
})

test('shared memory still stops every robbery on the quiet day', async () => {
  const memory = new LocalMemory({ shared: true })
  await runDay(generateDay({ day: 1 }), { memory })
  assert.equal(summarize(await runDay(quiet, { memory }), quiet).takeovers, 0)
})
