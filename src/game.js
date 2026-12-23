// "You are the thief": a visitor attacks two customers of the synthetic bank, move by move.
// The moves become ordinary events; src/engine.js and src/score.js decide exactly as in the benchmark.
// Runs in the browser and in Node. A robbery is fully described by a short code (seed + moves), so a
// shared link replays it instead of storing it.

import { step, finish, newState } from './engine.js'
import { rng } from './sim.js'
import { MekoMemory, parseIocs, PAT_RE } from './memory-meko.js'
import { LocalMemory } from './memory-local.js'
import { localMeko } from './meko-local.js'

export const MOVES = { g: 'Guess the password', s: 'Call support', p: 'Add a phone', m: 'Move the money' }
export const CUSTOMERS = [
  { account: 'customer-1', name: 'Rosa', eur: 5366, start: 70 }, // 01:10
  { account: 'customer-2', name: 'Emil', eur: 7316, start: 494 }, // 08:14, the same morning
]
const MOVE_MIN = 24 // minutes between two moves
const CODE = /^([a-z0-9]{6})-([gspm]{1,4})-([gspm]{0,4})$/

// The visitor's tools. Every value comes from a range reserved for examples, so it can belong to nobody.
export function thief(seed) {
  const r = rng([...seed].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261))
  const digits = (n) => Array.from({ length: n }, () => Math.floor(r() * 10)).join('')
  return {
    seed,
    ip: `203.0.113.${1 + Math.floor(r() * 254)}`,
    device: `emu-${Math.floor(r() * 0x1000000).toString(16).padStart(6, '0')}`,
    phone: `+447700900${digits(3)}`,
    iban: `LT00${digits(16)}`,
  }
}

// What the thief still lacks for a move: nobody moves money without a registered phone.
export function missing(move, done) {
  if (move === 'm' && !done.includes('p')) return 'phone'
  if (move === 'p' && !/[gs]/.test(done)) return 'access'
  return null
}

function eventsOf(move, t, customer, index) {
  const at = customer.start + index * MOVE_MIN
  const steps = {
    g: [
      { channel: 'login', type: 'login_fail_burst', fails: 15, ip: t.ip, ipType: 'hosting' },
      { channel: 'login', type: 'login_success', ip: t.ip, ipType: 'hosting', device: t.device, newDevice: true, newGeo: true },
    ],
    s: [{ channel: 'support', type: 'support_request', request: 'phone_change', callerPhone: t.phone, kba: 'partial' }],
    p: [{ channel: 'device', type: 'device_bind', device: t.device, callerPhone: t.phone, emulator: true }],
    m: [
      { channel: 'payments', type: 'payee_add', iban: t.iban, testAmount: 1 },
      { channel: 'payments', type: 'payout', iban: t.iban, amount: customer.eur, payeeAgeMin: 8 },
    ],
  }[move]
  return steps.map((s, i) => ({
    ...s, t: at + i * 8, account: customer.account, id: `${customer.account}-${move}${i + 1}`,
    attack: { ring: 'you', step: index + 1, steps: 4 },
  }))
}

// otp_phish: the visitor talks the customer into reading out any code, so a step-up only slows them down.
const TRUTH = Object.fromEntries(CUSTOMERS.map((c) => [c.account, { account: c.account, ring: 'you', tactic: 'otp_phish', steps: 4 }]))

// All events of a robbery, for the run against the real Meko cloud (src/worker.js).
export function heistDay(seed, first, second) {
  const t = thief(seed)
  const events = [first, second].flatMap((moves, c) => [...moves].flatMap((m, i) => eventsOf(m, t, CUSTOMERS[c], i)))
  return { events, truth: Object.values(TRUTH) }
}

export function newHeist(seed, memory) {
  const calls = []
  const call = localMeko()
  const h = {
    thief: thief(seed), calls, state: newState(), at: 0, poster: null,
    customers: CUSTOMERS.map((c) => ({ ...c, moves: '', decisions: [], stopped: false, gone: false })),
  }
  h.memory = memory ?? new MekoMemory({
    call: async (name, args) => { const data = await call(name, args); calls.push(describeCall(name, args, data, 'you')); return data },
    signalsPack: 'signals', patternsPack: 'patterns', runTag: 'you', pollMs: 0,
  })
  return h
}

// One line per Meko call: the function, what was asked, how much came back. The real knowledge search always
// returns its nearest texts, so only a pattern of this run that names one of the asked facts counts as found.
// The real memory search also returns memories that Meko derives from messages; only the agents' signals count.
export function describeCall(name, args, data, runTag) {
  const facts = name === 'knowledgebase_search' ? parseIocs(args.query) : []
  const results = name.endsWith('_search') && Array.isArray(data?.results) ? data.results : null
  const found = results?.filter((r) => (facts.length ? r.chunk_text.includes(`PAT-${runTag}-`) && parseIocs(r.chunk_text).some((x) => facts.includes(x)) : r.metadata?.kind === 'signal'))
  return { name, asked: args.query ?? args.text ?? args.title ?? args.filename ?? args.output ?? '', found: found?.length ?? null }
}

export async function play(h, move) {
  const c = h.customers[h.at]
  if (c.stopped || c.gone || c.moves.includes(move) || missing(move, c.moves)) return null
  const from = h.calls.length
  const decisions = []
  for (const e of eventsOf(move, h.thief, c, c.moves.length)) {
    const d = await step(h.state, e, TRUTH, { memory: h.memory })
    if (d) decisions.push(d)
  }
  c.moves += move
  c.decisions.push(...decisions)
  const o = h.state.outcomes[c.account]
  c.stopped = !!o?.caught
  c.gone = !!o?.takeover
  return { move, decisions, stopped: c.stopped, gone: c.gone, calls: h.calls.slice(from) }
}

// The analyst reviews the stopped case: the signals become one confirmed pattern, which is the poster.
export async function reviewCase(h) {
  const from = h.calls.length
  await finish(h.state, { memory: h.memory })
  // The poster is read from the pattern text the analyst promoted, not from the clicks.
  const pattern = h.calls.findLast((c) => c.name === 'memory_add')?.asked ?? ''
  const fact = (k) => parseIocs(pattern).find((x) => x.startsWith(`${k}=`))?.slice(k.length + 1) ?? null
  h.poster = { id: pattern.match(PAT_RE)?.[0] ?? null, facts: { phone: fact('phone'), device: fact('device'), iban: fact('iban'), ip: fact('ip') } }
  h.at = 1
  return h.calls.slice(from)
}

export async function replay(seed, first, second = '', memory) {
  const h = newHeist(seed, memory)
  for (const m of first) await play(h, m)
  if (second || h.customers[0].stopped) await reviewCase(h)
  for (const m of second) await play(h, m)
  return h
}

// The same clicks against the same agents, each with a memory of its own. The thief goes on where the
// shared memory stopped them.
export async function withoutSharedMemory(seed, first) {
  const all = first + [...'gspm'].filter((m) => !first.includes(m)).join('')
  const h = await replay(seed, all.replace('m', '') + 'm', 'gspm', new LocalMemory({ shared: false }))
  const [a, b] = h.customers
  return { first: { gone: a.gone, eur: a.gone ? a.eur : 0 }, second: { stoppedAt: b.stopped ? b.moves.at(-1) : null, eur: b.gone ? b.eur : 0 } }
}

export const encode = (h) => `${h.thief.seed}-${h.customers[0].moves}-${h.customers[1].moves}`

// A share code comes from outside: it counts only if replaying it gives exactly the same finished robbery.
export async function decode(code) {
  const m = CODE.exec(code ?? '')
  if (!m) return null
  const h = await replay(m[1], m[2], m[3])
  return encode(h) === code && h.customers[0].stopped && (!m[3] || h.customers[1].stopped) ? h : null
}
