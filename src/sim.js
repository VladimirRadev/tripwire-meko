// Synthetic account-takeover event stream. Deterministic for a given seed.
// Four channels (login, support, device, payments), benign noise with hard
// negatives, and planted takeover campaigns run by attacker rings that reuse
// infrastructure (device fingerprint, caller phone, mule IBAN) across victims.

export function rng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// tactic: 'sim_swap' = support phone change first, so SMS step-up reaches the attacker;
// 'otp_phish' = real-time phishing kit relays the OTP, so step-up is defeated;
// 'plain' = stolen password only, a step-up stops it.
export const RINGS = {
  A: { id: 'ring-A', tactic: 'sim_swap', ips: ['185.220.101.4', '185.220.101.9'], ips2: ['45.134.26.11'], device: 'emu-7f3a91', phone: '+447700900123', iban: 'LT601010012345678901', iban2: 'LT601010098765432109' },
  B: { id: 'ring-B', tactic: 'otp_phish', ips: ['91.92.240.17', '91.92.240.33'], ips2: ['193.32.162.70'], device: 'emu-c41d07', phone: '+447700900456', iban: 'EE382200221020145685', iban2: 'EE382200221099887766' },
  C: { id: 'ring-C', tactic: 'plain', ips: ['5.188.62.140', '5.188.62.141'], ips2: ['5.188.62.199'], device: 'emu-0b9e55', phone: '+447700900789', iban: 'LV80BANK0000435195001' },
  D: { id: 'ring-D', tactic: 'otp_phish', ips: ['179.43.128.12'], ips2: ['179.43.128.12'], device: 'emu-55aa1c', phone: '+447700900321', iban: 'MT84MALT011000012345MTLCAST001S' },
}

// Day 1: rings A, B, C first seen. Day 2: A and B come back with rotated IPs, D is new.
export const DAY_PLAN = {
  1: [['A', 3, 'ips'], ['B', 3, 'ips'], ['C', 3, 'ips']],
  2: [['A', 3, 'ips2'], ['B', 3, 'ips2'], ['D', 3, 'ips']],
}

const HOSTING_POOL = ['104.28.42.7', '104.28.42.19', '172.98.71.30', '146.70.117.4', '89.187.162.2']
const pick = (r, xs) => xs[Math.floor(r() * xs.length)]
const int = (r, lo, hi) => lo + Math.floor(r() * (hi - lo + 1))
const ibanFor = (r) => 'DE' + String(int(r, 10, 99)) + Array.from({ length: 18 }, () => int(r, 0, 9)).join('')

// quiet: the ring already has the password, so there is no burst of failed logins, and it uses a new
// mule account, because the bank reported the old one. It keeps its device and its phone number.
function attackSteps(ring, ipKey, r, quiet) {
  const ip = pick(r, ring[ipKey])
  const steps = [{ channel: 'login', type: 'login_fail_burst', fails: int(r, 12, 30), ip, ipType: 'hosting' }]
  if (ring.tactic === 'sim_swap') steps.push({ channel: 'support', type: 'support_request', request: 'phone_change', callerPhone: ring.phone, kba: 'partial' })
  steps.push(
    { channel: 'login', type: 'login_success', ip, ipType: 'hosting', device: ring.device, newDevice: true, newGeo: true },
    { channel: 'device', type: 'device_bind', device: ring.device, emulator: true },
    { channel: 'payments', type: 'payee_add', iban: ring.iban, testAmount: 1 },
    { channel: 'payments', type: 'payout', iban: ring.iban, amount: int(r, 2000, 9000), payeeAgeMin: int(r, 10, 60) },
  )
  if (!quiet) return steps
  return steps.filter((s) => s.type !== 'login_fail_burst').map((s) => (s.iban ? { ...s, iban: ring.iban2 } : s))
}

function benignEvent(r, acct, profile) {
  const x = r()
  if (x < 0.42) {
    const travel = r() < 0.06, vpn = r() < 0.04, newDevice = r() < 0.05
    return { channel: 'login', type: 'login_success', ip: vpn ? pick(r, HOSTING_POOL) : profile.homeIp, ipType: vpn ? 'hosting' : 'residential', device: newDevice ? `ph-${int(r, 1000, 9999)}` : profile.device, newDevice, newGeo: travel }
  }
  if (x < 0.47) return { channel: 'login', type: 'login_fail_burst', fails: r() < 0.15 ? int(r, 10, 14) : int(r, 3, 8), ip: profile.homeIp, ipType: 'residential' }
  if (x < 0.55) {
    const request = pick(r, ['password_reset', 'password_reset', 'address_change', 'phone_change'])
    return { channel: 'support', type: 'support_request', request, callerPhone: profile.phone, kba: r() < 0.2 ? 'partial' : 'full' }
  }
  if (x < 0.62) return { channel: 'device', type: 'device_bind', device: `ph-${int(r, 1000, 9999)}`, emulator: r() < 0.01 }
  if (x < 0.70) return { channel: 'payments', type: 'payee_add', iban: ibanFor(r), testAmount: r() < 0.1 ? 1 : 0 }
  if (x < 0.73) return { channel: 'payments', type: 'payout', iban: ibanFor(r), amount: int(r, 200, 6000), payeeAgeMin: int(r, 30, 600) }
  return { channel: 'payments', type: 'payment', iban: profile.payee, amount: int(r, 5, 900) }
}

// Hard negative: a real customer abroad with a new phone on hotel VPN who adds a payee and pays it.
function travellerSteps(r, profile) {
  const ip = pick(r, HOSTING_POOL), device = `ph-${int(r, 1000, 9999)}`, iban = ibanFor(r)
  return [
    { channel: 'login', type: 'login_success', ip, ipType: 'hosting', device, newDevice: true, newGeo: true },
    { channel: 'device', type: 'device_bind', device, emulator: false },
    { channel: 'payments', type: 'payee_add', iban, testAmount: r() < 0.5 ? 1 : 0 },
    { channel: 'payments', type: 'payout', iban, amount: int(r, 800, 3000), payeeAgeMin: int(r, 15, 90) },
  ]
}

export function generateDay({ day = 1, seed = 1000 + day, accounts = 320, total = 1000, travellers = 6, quiet = false } = {}) {
  const r = rng(seed)
  const prefix = `d${day}`
  const profiles = Array.from({ length: accounts }, (_, i) => ({
    account: `${prefix}-acct-${String(i + 1).padStart(4, '0')}`,
    homeIp: `${int(r, 77, 95)}.${int(r, 0, 255)}.${int(r, 0, 255)}.${int(r, 1, 254)}`,
    device: `ph-${int(r, 1000, 9999)}`,
    phone: `+3598${int(r, 7, 9)}${int(r, 1000000, 9999999)}`,
    payee: ibanFor(r),
  }))
  const events = []
  const truth = [] // one row per planted attack (victim)
  const used = new Set()
  const freeProfile = () => { let p; do p = pick(r, profiles); while (used.has(p.account)); used.add(p.account); return p }

  for (const [ringKey, victims, ipKey] of DAY_PLAN[day] ?? DAY_PLAN[1]) {
    const ring = RINGS[ringKey]
    let start = int(r, 30, 200)
    for (let v = 0; v < victims; v++) {
      const p = freeProfile()
      const steps = attackSteps(ring, ipKey, r, quiet && !!ring.iban2 && day > 1)
      let t = start
      steps.forEach((s, i) => {
        if (i) t += int(r, 6, 40)
        events.push({ ...s, t, account: p.account, attack: { ring: ring.id, step: i + 1, steps: steps.length } })
      })
      truth.push({ account: p.account, ring: ring.id, tactic: ring.tactic, steps: steps.length, start })
      start += int(r, 300, 420) // next victim of the same ring comes after the first is resolved
    }
  }
  for (let i = 0; i < travellers; i++) {
    const p = freeProfile()
    let t = int(r, 60, 1300)
    for (const s of travellerSteps(r, p)) { events.push({ ...s, t, account: p.account }); t += int(r, 5, 45) }
  }
  while (events.length < total) {
    const p = pick(r, profiles)
    if (used.has(p.account)) continue
    events.push({ ...benignEvent(r, p.account, p), t: int(r, 0, 1439), account: p.account })
  }
  events.sort((a, b) => a.t - b.t || (a.attack?.step ?? 0) - (b.attack?.step ?? 0))
  events.forEach((e, i) => { e.id = `${prefix}-e${String(i + 1).padStart(4, '0')}` })
  return { day, events, truth }
}

// Text that names every concrete entity of an event: used as memory text and as search query.
export function entities(e) {
  return [e.ip && `ip=${e.ip}`, e.device && `device=${e.device}`, e.callerPhone && `phone=${e.callerPhone}`, e.iban && `iban=${e.iban}`].filter(Boolean)
}

export function describe(e) {
  switch (e.type) {
    case 'login_fail_burst': return `${e.fails} failed logins on ${e.account} from ${e.ip} (${e.ipType})`
    case 'login_success': return `login on ${e.account} from ${e.ip} (${e.ipType})${e.newDevice ? ` on NEW device ${e.device}` : ''}${e.newGeo ? ' from a new country' : ''}`
    case 'support_request': return `support call for ${e.account}: ${e.request.replace('_', ' ')} from ${e.callerPhone}, identity check ${e.kba}`
    case 'device_bind': return `device ${e.device} bound to ${e.account}${e.emulator ? ' (emulator)' : ''}`
    case 'payee_add': return `new payee ${e.iban} on ${e.account}${e.testAmount ? ` with a ${e.testAmount} EUR test transfer` : ''}`
    case 'payout': return `payout of ${e.amount} EUR from ${e.account} to ${e.iban} (payee ${e.payeeAgeMin} min old)`
    case 'payment': return `payment of ${e.amount} EUR from ${e.account} to known payee`
    default: return `${e.type} on ${e.account}`
  }
}
