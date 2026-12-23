// The sentences of the thief game. Every number and name in them is read from the engine's decision.

export const AGENT = { login: 'login agent', support: 'support agent', device: 'device agent', payments: 'payments agent' }
export const eur = (n) => `${n.toLocaleString('en-US')} EUR`
export const clock = (t) => `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`
const score = (x) => x.toFixed(2)
const list = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}` : xs[0])

// Whose notes raised this score: the channels named by src/score.js combine().
const others = (d) => d.parts.flatMap((p) => p.why.match(/^signals from (.+) on this account$/)?.[1].split(', ') ?? [])

// own = what the agent sees itself, shared = notes in memory, known = the promoted pattern.
export function riskParts(d) {
  return (d.parts ?? []).map((p, i) => ({ add: p.add, kind: i === 0 ? 'own' : p.why.startsWith('matches') ? 'known' : 'shared' }))
}

const PASSED = {
  g: ['You are in the account.', 'Fifteen wrong passwords, then the right one.'],
  s: ['The phone number is yours now.', 'You miss some of the security questions, but support changes the number.'],
  p: ['Your phone is in the bank app.', 'The bank now takes it for the customer’s own phone.'],
}

export const NEEDS = {
  access: ['You need a way in first.', 'A new phone goes into the app only with the password or with the customer’s phone number.'],
  phone: ['You cannot reach the money yet.', 'The bank pays out only from a phone that is registered in the app. Add a phone first.'],
}

// before: the decisions on customer one, to say which agent saw the remembered fact first.
export function tell(result, customer, before = []) {
  const d = result.decisions.at(-1), who = AGENT[d.channel]
  if (!result.stopped) {
    const [head, how] = PASSED[result.move]
    const code = d.action === 'step_up' ? `That asks for a code by text message. You call ${customer.name}, say you are the bank, and ${customer.name} reads it to you.` : 'That is under 0.60, so it passes.'
    return [head, `${how} The ${who} scores it ${score(d.risk)}. ${code} The ${who} writes a note on the wall.`]
  }
  const hit = d.patternHits[0]?.entity
  if (hit) {
    const [kind, value] = hit.split('=')
    const how = {
      phone: `You called from ${value}. That number is on the wall.`,
      device: `The password was right, but you used the device ${value}. It is on the wall.`,
      ip: `You guessed from the address ${value}. It is on the wall.`,
      iban: `You sent the money to ${value}. That account is on the wall.`,
    }[kind]
    const seen = before.filter((b) => b.gate && b.entities.includes(hit))
    const first = seen.find((b) => b.channel === d.channel) ?? seen[0]
    const from = !first ? '' : first.channel === d.channel ? ` The ${who} saw it at ${clock(first.t)}, and now it knows whose it is.` : ` The ${who} never saw it before. The ${AGENT[first.channel]} did, at ${clock(first.t)}.`
    return ['Blocked at your first move.', how + from]
  }
  const names = others(d), own = score(d.parts[0].add), notes = score(d.parts.find((p) => p.why.startsWith('signals from')).add)
  const earlier = d.parts.find((p) => p.why.includes('earlier'))?.add
  const from = `${names.length > 1 ? 'Notes' : 'A note'} from the ${list(names)} agent${names.length > 1 ? 's' : ''}`
  const why = d.rule.includes('phone number was changed')
    ? `${from}${earlier ? ' and its own earlier note bring' : ' brings'} it to ${score(d.risk)}. Normally that means a code by text message. But the note says that the phone number was just changed, so the code would go to you.`
    : `${from} ${names.length > 1 ? 'add' : 'adds'} ${notes}${earlier ? `, and its own earlier note adds ${score(earlier)}` : ''}. At 0.85 the bank blocks.`
  const test = d.type === 'payout' ? `Your 1 EUR test went through. The ${eur(customer.eur)} did not. ` : ''
  return [`Stopped. ${customer.name} keeps ${eur(customer.eur)}.`, `${test}Alone, the ${who} would score this ${own}. ${why}`]
}

// What the agent saw, not what came of it: a note is written for a blocked move too.
export const NOTE = {
  login_fail_burst: '15 wrong passwords', login_success: 'Login from a new device', support_request: 'Caller wants a new phone number',
  device_bind: 'Wants to add a new phone', payee_add: 'New account, 1 EUR test', payout: 'Wants to send everything',
}

// One Meko call in plain words. `found` is the number of results that came back.
export function plain({ name, found }) {
  switch (name) {
    case 'conversation_create': return 'opens the case'
    case 'memory_search': return found ? `${found} note${found > 1 ? 's' : ''} on this customer` : 'no notes on this customer'
    case 'knowledgebase_search': return found ? 'a known attacker matches' : 'no known attacker matches'
    case 'memory_add': return 'saves what the agent saw'
    case 'memory_promote': return 'makes the pattern searchable for every agent'
    case 'artifact_put': return 'files the case report'
    case 'conversation_add_message': return 'records the decision and its reasons'
    case 'context_search': return 'reads the fraud playbook'
    case 'track_token_usage': return 'counts the model’s tokens'
    default: return ''
  }
}
