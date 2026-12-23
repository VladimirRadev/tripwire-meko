import { test } from 'node:test'
import assert from 'node:assert/strict'
import { newHeist, play, reviewCase, CUSTOMERS } from '../src/game.js'
import { tell, riskParts, plain } from '../src/story.js'

async function told(first, second) {
  const h = newHeist('abc123'), out = []
  for (const m of first) out.push(tell(await play(h, m), CUSTOMERS[0]))
  await reviewCase(h)
  for (const m of second) out.push(tell(await play(h, m), CUSTOMERS[1], h.customers[0].decisions))
  return { h, last: out.at(-1).join(' '), stop: out[first.length - 1].join(' '), all: out.flat().join(' ') }
}

test('every path tells a complete story with the numbers of its decision', async () => {
  for (const [first, second] of [['gpm', 'g'], ['gpsm', 's'], ['gsp', 's'], ['sg', 'g'], ['sp', 'g']]) {
    const { h, all, stop, last } = await told(first, second)
    assert.doesNotMatch(all, /undefined|NaN|null/, first)
    const d = h.customers[0].decisions.at(-1)
    assert.ok(stop.includes(d.parts[0].add.toFixed(2)), `${first}: ${stop}`)
    assert.match(stop, /keeps 5,366 EUR/)
    assert.match(last, /on the wall/)
    assert.ok(last.includes(h.customers[1].decisions.at(-1).patternHits[0].entity.split('=')[1]))
  }
})

test('the block after a phone change says why no code is sent', async () => {
  assert.match((await told('sp', 'g')).stop, /the code would go to you/)
  assert.doesNotMatch((await told('gsp', 's')).stop, /the code would go to you/)
})

test('the risk bar separates own view, shared notes and the known pattern', async () => {
  const { h } = await told('gsp', 's')
  assert.deepEqual(riskParts(h.customers[0].decisions.at(-1)).map((p) => p.kind), ['own', 'shared'])
  assert.deepEqual(riskParts(h.customers[1].decisions.at(-1)).map((p) => p.kind), ['own', 'known'])
})

test('every call in a robbery has a plain sentence', async () => {
  const { h } = await told('gpsm', 'g')
  for (const c of h.calls) assert.ok(plain(c), c.name)
})

test('the last sentence names the agent that really saw the fact first', async () => {
  assert.match((await told('gsp', 's')).last, /The support agent saw it at 01:34/)
  assert.match((await told('gpm', 's')).last, /The support agent never saw it before\. The device agent did, at 01:34/)
})

test('the parts named in a stop add up to the score', async () => {
  assert.match((await told('gpm', 'g')).stop, /score this 0\.40\. Notes from the login and device agents add 0\.40, and its own earlier note adds 0\.05\. At 0\.85/)
  assert.match((await told('sg', 'g')).stop, /score this 0\.50\. A note from the support agent and its own earlier note bring it to 0\.75/)
  assert.match((await told('sp', 'g')).stop, /A note from the support agent brings it to 0\.65/)
})
