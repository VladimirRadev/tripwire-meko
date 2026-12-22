import { test } from 'node:test'
import assert from 'node:assert/strict'
import { localScore, combine, decide } from '../src/score.js'

test('local scores separate attacker steps from ordinary activity', () => {
  assert.equal(localScore({ type: 'device_bind', emulator: true }), 0.45)
  assert.equal(localScore({ type: 'device_bind', emulator: false }), 0.15)
  assert.equal(localScore({ type: 'payment', amount: 50 }), 0)
})

test('signals from other channels and pattern hits add up', () => {
  const e = { id: 'e9', t: 100, channel: 'device' }
  const sigs = [{ channel: 'login', t: 10, eventId: 'e1' }, { channel: 'support', t: 20, eventId: 'e2' }, { channel: 'device', t: 30, eventId: 'e3' }]
  assert.equal(combine(e, 0.45, sigs, []).risk, 0.9)
  assert.equal(combine(e, 0.45, [], [{ entity: 'device=x', patternId: 'PAT-1' }]).risk, 1)
  assert.equal(combine(e, 0.45, [{ channel: 'login', t: 100 - 49 * 60, eventId: 'old' }], []).risk, 0.45)
})

test('a step-up becomes a block when support changed the phone number', () => {
  const e = { id: 'e5', channel: 'payments' }
  assert.equal(decide(e, 0.7, []).action, 'step_up')
  assert.equal(decide(e, 0.7, [{ channel: 'support', request: 'phone_change', eventId: 'e2' }]).action, 'block')
  assert.equal(decide(e, 0.5, []).action, 'allow')
})
