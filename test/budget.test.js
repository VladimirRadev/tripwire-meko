import { test } from 'node:test'
import assert from 'node:assert/strict'
import { advanceStep, takeRun } from '../src/budget.js'

const memStorage = () => {
  const m = new Map()
  return { get: async (k) => m.get(k), put: async (k, v) => void m.set(k, v) }
}

test('each live step is accepted once and in order, so a signed state cannot be replayed', async () => {
  const s = memStorage()
  assert.equal(await advanceStep(s, 'live-1', 0), true)
  assert.equal(await advanceStep(s, 'live-1', 0), false) // replay of step 0
  assert.equal(await advanceStep(s, 'live-1', 2), false) // skipping ahead
  assert.equal(await advanceStep(s, 'live-1', 1), true)
  assert.equal(await advanceStep(s, 'live-2', 0), true) // runs are counted apart
})

test('cloud runs stop at the daily limit and at the total limit, because the Meko free plan does not renew', async () => {
  const s = memStorage()
  const day = (d) => takeRun(s, d, 2, 3)
  assert.deepEqual([await day('d1'), await day('d1'), await day('d1')], [1, 2, 0])
  assert.deepEqual([await day('d2'), await day('d2')], [1, 0]) // the third run of all days was the last one
})
