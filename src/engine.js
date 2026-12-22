// The detection loop. Four channel agents (login, support, device, payments) each see only their
// own channel's events. A memory adapter decides what they share: nothing (baseline) or one
// Meko datapack of risk signals plus one datapack of confirmed attacker patterns.

import { localScore, combine, decide, GATE } from './score.js'
import { describe, entities } from './sim.js'

export const ANALYST_DELAY_MIN = 60 // analyst reviews a block or a stopped attempt
export const CHARGEBACK_DELAY_MIN = 180 // the bank learns about a completed takeover

export function newState() {
  return { stopped: {}, queue: [], decisions: [], outcomes: {}, fp: { blocks: [], stepUps: [] }, patterns: 0 }
}

// Did this step-up stop the attacker? Uses the hidden ground truth only to simulate the world.
function stepUpStops(e, tactic, phoneSwapped) {
  if (tactic === 'otp_phish') return false
  if (tactic === 'sim_swap' && phoneSwapped) return false
  return true
}

async function deliverLabels(state, upTo, deps) {
  state.queue.sort((a, b) => a.t - b.t)
  while (state.queue.length && state.queue[0].t <= upTo) {
    const label = state.queue.shift()
    if (label.kind === 'clear') continue // analyst cleared a false positive: no memory written
    const pattern = await deps.memory.confirm(label.account, { t: label.t, receivers: label.receivers, reason: label.reason, decisions: state.decisions.filter((d) => d.account === label.account) })
    if (pattern) state.patterns++
  }
}

export async function step(state, e, truthByAccount, deps) {
  await deliverLabels(state, e.t, deps)
  const truth = truthByAccount[e.account]
  if (state.stopped[e.account]) return null // attack already stopped: attacker gives up on this account

  const local = localScore(e)
  const d = { id: e.id, t: e.t, account: e.account, channel: e.channel, type: e.type, desc: describe(e), entities: entities(e), local, attack: e.attack ?? null }
  if (local < GATE) {
    Object.assign(d, { risk: local, action: 'allow', rule: `local ${local} < gate ${GATE}: not a risk signal`, gate: false })
  } else {
    d.gate = true
    const signals = await deps.memory.signals(e.account, e)
    const patternHits = await deps.memory.patterns(e)
    const { risk, parts } = combine(e, local, signals, patternHits)
    const { action, rule } = decide(e, risk, signals)
    Object.assign(d, { risk, parts, action, rule, recalled: signals.map((s) => s.eventId), patternHits })
    await deps.memory.addSignal(e.account, e, local)
    if (action !== 'allow' && deps.writer) {
      const kb = deps.memory.playbook ? await deps.memory.playbook(e, action) : null
      const note = await deps.writer({ event: d, signals, patternHits, playbook: kb?.text ?? '' })
      Object.assign(d, { reasoning: note.reasoning, plan: note.plan, llm: note.usage ?? null, tokenSavings: kb?.tokenSavings ?? null })
    }
    d.trace = await deps.memory.trace(e.account, d)
  }
  state.decisions.push(d)

  // World simulation: what the decision does to an attacker or a customer.
  if (truth) {
    const o = (state.outcomes[e.account] ??= { account: e.account, ring: truth.ring, tactic: truth.tactic, steps: truth.steps, caught: false, takeover: false })
    if (e.type === 'support_request' && e.request === 'phone_change' && d.action !== 'step_up' && d.action !== 'block') o.phoneSwapped = true
    const stops = d.action === 'block' || (d.action === 'step_up' && stepUpStops(e, truth.tactic, o.phoneSwapped))
    if (stops) {
      Object.assign(o, { caught: true, caughtStep: e.attack.step, stepsEarly: truth.steps - e.attack.step, by: d.action, channel: e.channel, eventId: e.id })
      state.stopped[e.account] = true
      state.queue.push({ t: e.t + ANALYST_DELAY_MIN, account: e.account, kind: 'confirm', receivers: [e.channel], reason: `analyst confirmed the ${d.action} by the ${e.channel} agent` })
    } else if (e.type === 'payout' && e.attack) {
      Object.assign(o, { takeover: true, payoutEur: e.amount })
      state.stopped[e.account] = true
      state.queue.push({ t: e.t + CHARGEBACK_DELAY_MIN, account: e.account, kind: 'confirm', receivers: ['payments'], reason: 'chargeback: the customer reported a payout they did not make' })
    }
  } else if (d.action === 'block') {
    state.fp.blocks.push(e.account)
    state.queue.push({ t: e.t + ANALYST_DELAY_MIN, account: e.account, kind: 'clear' })
  } else if (d.action === 'step_up') {
    state.fp.stepUps.push(e.account)
  }
  return d
}

export async function finish(state, deps) {
  await deliverLabels(state, Infinity, deps)
}

export async function runDay(day, deps, state = newState(), onDecision = () => {}) {
  const truthByAccount = Object.fromEntries(day.truth.map((t) => [t.account, t]))
  for (const e of day.events) {
    const d = await step(state, e, truthByAccount, deps)
    if (d) onDecision(d)
  }
  await finish(state, deps)
  return state
}

export function summarize(state, day) {
  const attacks = day.truth.map((t) => state.outcomes[t.account] ?? { account: t.account, ring: t.ring, tactic: t.tactic, steps: t.steps, caught: false, takeover: false })
  const caught = attacks.filter((a) => a.caught)
  const gate = state.decisions.filter((d) => d.gate)
  return {
    events: day.events.length,
    gateEvents: gate.length,
    attacks: attacks.length,
    caughtBeforeTakeover: caught.length,
    takeovers: attacks.filter((a) => a.takeover).length,
    meanStepsEarly: caught.length ? Math.round((caught.reduce((s, a) => s + a.stepsEarly, 0) / caught.length) * 100) / 100 : 0,
    eurLost: attacks.reduce((s, a) => s + (a.payoutEur ?? 0), 0),
    falsePositiveBlocks: new Set(state.fp.blocks).size,
    customerStepUps: new Set(state.fp.stepUps).size,
    patternsConfirmed: state.patterns,
    perAttack: attacks,
  }
}
