// A visitor's own robbery against the real Meko cloud, one event per request (src/worker.js).
// The carry is plain JSON, so a stateless Worker can hand it back to the page between two events.

import { step, newState } from './engine.js'
import { MekoMemory } from './memory-meko.js'
import { decode, heistDay, describeCall } from './game.js'

export async function liveCarry(code, runTag) {
  const h = await decode(code)
  return h?.customers[1].stopped ? { runTag, code, index: 0, state: newState(), cache: {} } : null
}

export async function liveEvent(carry, { call, signalsPack, patternsPack, writer, pollMs = 3000 }) {
  const { events, truth } = heistDay(...carry.code.split('-'))
  const e = events[carry.index++]
  if (!e) return { done: true }
  const calls = []
  const logged = async (name, args) => {
    const from = Date.now(), data = await call(name, args)
    calls.push({ ...describeCall(name, args, data, carry.runTag), ms: Date.now() - from })
    return data
  }
  // ownPatternsOnly: two visitors can draw the same phone number, and nobody should be blocked for another one's robbery.
  const memory = new MekoMemory({ call: logged, signalsPack, patternsPack, runTag: carry.runTag, cache: carry.cache, pollTries: 6, pollMs, ownPatternsOnly: true })
  const decision = await step(carry.state, e, Object.fromEntries(truth.map((t) => [t.account, t])), { memory, writer })
  return { decision, calls, left: events.length - carry.index }
}
