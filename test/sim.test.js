import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateDay, entities, describe } from '../src/sim.js'

test('a day is deterministic and has the planted attacks in order', () => {
  const a = generateDay({ day: 1 }), b = generateDay({ day: 1 })
  assert.deepEqual(a, b)
  assert.equal(a.events.length, 1000)
  assert.equal(a.truth.length, 9)
  for (const t of a.truth) {
    const steps = a.events.filter((e) => e.account === t.account).map((e) => e.attack?.step)
    assert.deepEqual(steps, Array.from({ length: t.steps }, (_, i) => i + 1), t.account)
  }
})

test('rings reuse device, phone and IBAN on day 2 but rotate IPs', () => {
  const ev = (d, ring) => generateDay({ day: d }).events.filter((e) => e.attack?.ring === ring)
  const ips = (xs) => new Set(xs.filter((e) => e.ip).map((e) => e.ip))
  const a1 = ev(1, 'ring-A'), a2 = ev(2, 'ring-A')
  assert.equal([...ips(a2)].some((ip) => ips(a1).has(ip)), false)
  assert.ok(a2.some((e) => e.iban === a1.find((x) => x.iban).iban))
})

test('entities and descriptions name the concrete values', () => {
  const e = { type: 'payee_add', account: 'x', iban: 'LT1', testAmount: 1 }
  assert.deepEqual(entities(e), ['iban=LT1'])
  assert.match(describe(e), /LT1 on x with a 1 EUR test transfer/)
})
