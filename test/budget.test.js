import { test } from 'node:test'
import assert from 'node:assert/strict'
import { advanceStep } from '../src/budget.js'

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
