import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MOVES, thief, missing, newHeist, play, reviewCase, withoutSharedMemory, encode, decode, replay, heistDay } from '../src/game.js'
import { newState, step } from '../src/engine.js'
import { LocalMemory } from '../src/memory-local.js'
import { MekoMemory } from '../src/memory-meko.js'

// Every order of moves a visitor can click on one customer, until the bank stops them.
async function paths(seed, first = null, moves = '', out = []) {
  for (const m of Object.keys(MOVES)) {
    if (moves.includes(m) || missing(m, moves)) continue
    const h = await replay(seed, first ?? moves + m, first ? moves + m : '')
    const c = h.customers[first ? 1 : 0]
    assert.equal(c.gone, false, `money left after ${moves + m}`)
    if (c.stopped) out.push({ moves: moves + m, h })
    else await paths(seed, first, moves + m, out)
  }
  return out
}

test('whatever the thief clicks, customer one keeps the money and the bank stops them at move 2, 3 or 4', async () => {
  const all = await paths('abc123')
  assert.deepEqual(all.map((p) => p.moves).sort(), ['gpm', 'gpsm', 'gsp', 'sg', 'sp'])
})

test('customer two: every possible first move is blocked by the pattern from customer one', async () => {
  for (const seed of ['abc123', 'zz9999', '000000']) {
    for (const { moves } of await paths(seed)) {
      const second = await paths(seed, moves)
      assert.deepEqual(second.map((p) => p.moves).sort(), ['g', 's'], `after ${moves}`)
      for (const { h } of second) {
        const last = h.customers[1].decisions.at(-1)
        assert.equal(last.action, 'block')
        assert.ok(last.patternHits.length, 'the block names the remembered fact')
      }
    }
  }
})

test('the poster shows only facts the agents really saw, and always the phone and the device', async () => {
  const t = thief('abc123')
  const facts = async (moves) => (await replay('abc123', moves, 'g')).poster.facts
  assert.deepEqual(await facts('gpm'), { phone: t.phone, device: t.device, iban: t.iban, ip: t.ip })
  assert.deepEqual(await facts('sp'), { phone: t.phone, device: t.device, iban: null, ip: null })
})

test('the money needs a registered phone, a phone needs the password or the number', () => {
  assert.equal(missing('m', ''), 'phone')
  assert.equal(missing('m', 'gs'), 'phone')
  assert.equal(missing('p', ''), 'access')
  for (const [m, moves] of [['g', ''], ['s', ''], ['p', 'g'], ['p', 's'], ['m', 'gp']]) assert.equal(missing(m, moves), null)
})

test('the same clicks against private memory empty customer one', async () => {
  for (const { moves } of await paths('abc123')) {
    const r = await withoutSharedMemory('abc123', moves)
    assert.equal(r.first.gone, true, moves)
    assert.equal(r.first.eur, 5366)
    assert.equal(r.second.stoppedAt, 'm') // only the payments agent learned something: the account number
  }
})

test('the page and the engine on plain local memory take the same decisions', async () => {
  for (const { moves } of await paths('abc123')) {
    const { events, truth } = heistDay('abc123', moves, 's')
    const memory = new LocalMemory({ shared: true })
    const state = newState(), byAccount = Object.fromEntries(truth.map((t) => [t.account, t]))
    const plain = []
    for (const e of events) { const d = await step(state, e, byAccount, { memory }); if (d) plain.push([d.id, d.risk, d.action]) }
    const h = await replay('abc123', moves, 's')
    assert.deepEqual(h.customers.flatMap((c) => c.decisions).map((d) => [d.id, d.risk, d.action]), plain, moves)
  }
})

test('every call the page shows is the call the Meko adapter makes', async () => {
  const h = newHeist('abc123')
  assert.ok(h.memory instanceof MekoMemory)
  const a = await play(h, 'g')
  assert.deepEqual(a.calls.map((c) => c.name), ['conversation_create', 'memory_search', 'knowledgebase_search', 'memory_add', 'conversation_add_message', 'memory_search', 'knowledgebase_search', 'memory_add', 'conversation_add_message'])
  assert.equal(a.calls[5].found, 1) // the second login event recalls the first
  await play(h, 's')
  await play(h, 'p')
  const calls = await reviewCase(h)
  assert.deepEqual(calls.map((c) => c.name), ['memory_search', 'memory_add', 'memory_promote', 'artifact_put', 'knowledgebase_search'])
})

test('a share code replays to the same poster, and a made-up code is refused', async () => {
  const h = await replay('abc123', 'gsp', 's')
  assert.equal(encode(h), 'abc123-gsp-s')
  const again = await decode('abc123-gsp-s')
  assert.deepEqual(again.poster, h.poster)
  for (const bad of ['', 'abc123', 'abc123-mmm-s', 'abc123-gspm-s', 'abc123-m-s', 'abc123-gsp-ss', 'ABC-gsp-s', 'abc123-gs-s', 'abc123-gsp-p', '<img>-gsp-s', null]) assert.equal(await decode(bad), null, String(bad))
  assert.ok(await decode('abc123-gsp-')) // stopped once, has not tried customer two yet
  assert.equal(await decode('abc123-gs-'), null) // half a robbery is not a poster
})

test('a thief is synthetic: documentation address, reserved phone range, an account number that cannot exist', () => {
  for (const seed of ['abc123', 'zz9999']) {
    const t = thief(seed)
    assert.match(t.ip, /^203\.0\.113\.\d+$/)
    assert.match(t.phone, /^\+447700900\d{3}$/)
    assert.match(t.device, /^emu-[0-9a-f]{6}$/)
    assert.match(t.iban, /^LT00\d{16}$/) // IBAN check digits run from 02 to 98
  }
  assert.notDeepEqual(thief('abc123'), thief('abc124'))
})
