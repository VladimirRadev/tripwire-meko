// Pure scoring rules shared by every agent. Numbers are documented in docs/METHODOLOGY.md.

export const GATE = 0.3 // local score at which an event becomes a risk signal (and is worth a memory search)
export const STEP_UP = 0.6
export const BLOCK = 0.85
export const CROSS_CHANNEL = 0.2 // per other channel with a recent signal on the same account
export const SAME_CHANNEL = 0.05 // per earlier signal from the same channel (max 2)
export const PATTERN_HIT = 0.6 // an entity matches a confirmed attacker pattern
export const WINDOW_MIN = 48 * 60

const clamp = (x) => Math.max(0, Math.min(1, Math.round(x * 100) / 100))

// What one channel agent sees in its own event, with no memory at all.
export function localScore(e) {
  switch (e.type) {
    case 'login_fail_burst': return clamp(0.15 + (Math.min(e.fails, 30) / 30) * 0.2 + (e.ipType === 'hosting' ? 0.1 : 0))
    case 'login_success': return clamp((e.newDevice ? 0.2 : 0) + (e.ipType === 'hosting' ? 0.2 : 0) + (e.newGeo ? 0.1 : 0))
    case 'support_request': return clamp({ phone_change: 0.25, password_reset: 0.1, address_change: 0.05 }[e.request] + (e.kba === 'partial' ? 0.15 : 0))
    case 'device_bind': return clamp(0.15 + (e.emulator ? 0.3 : 0))
    case 'payee_add': return clamp(0.2 + (e.testAmount ? 0.15 : 0))
    case 'payout': return clamp((e.payeeAgeMin <= 24 * 60 ? 0.25 : 0) + (e.amount >= 2000 ? 0.15 : 0))
    default: return 0
  }
}

// signals: earlier risk signals on the same account [{channel, t, ...}]
// patternHits: [{entity, patternId}] entities of this account matching confirmed patterns
export function combine(e, local, signals, patternHits) {
  const recent = signals.filter((s) => e.t - s.t <= WINDOW_MIN && s.eventId !== e.id)
  const otherChannels = new Set(recent.filter((s) => s.channel !== e.channel).map((s) => s.channel))
  const same = Math.min(2, recent.filter((s) => s.channel === e.channel).length)
  const parts = [{ why: `${e.channel} agent sees: local score`, add: local }]
  if (otherChannels.size) parts.push({ why: `signals from ${[...otherChannels].join(', ')} on this account`, add: CROSS_CHANNEL * otherChannels.size })
  if (same) parts.push({ why: `${same} earlier ${e.channel} signal(s)`, add: SAME_CHANNEL * same })
  if (patternHits.length) parts.push({ why: `matches confirmed pattern ${[...new Set(patternHits.map((h) => h.patternId))].join(', ')} via ${[...new Set(patternHits.map((h) => h.entity))].join(', ')}`, add: PATTERN_HIT })
  return { risk: clamp(parts.reduce((a, p) => a + p.add, 0)), parts }
}

export function decide(e, risk, signals) {
  if (risk >= BLOCK) return { action: 'block', rule: `risk ${risk} >= ${BLOCK}` }
  if (risk >= STEP_UP) {
    // An SMS step-up is worthless if support just changed the phone number on this account.
    const phoneChanged = signals.some((s) => s.channel === 'support' && s.request === 'phone_change' && s.eventId !== e.id)
    if (phoneChanged) return { action: 'block', rule: `risk ${risk} >= ${STEP_UP} and the phone number was changed by support, so SMS step-up cannot be trusted` }
    return { action: 'step_up', rule: `${STEP_UP} <= risk ${risk} < ${BLOCK}` }
  }
  return { action: 'allow', rule: `risk ${risk} < ${STEP_UP}` }
}
