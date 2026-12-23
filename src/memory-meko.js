// Meko as the shared memory of the four channel agents.
//   signals datapack:  one conversation per account case. Risk signals are memories tagged with
//                      that conversation; every decision is a turn with reasoning + plan (the trace).
//   patterns datapack: fraud playbook in the knowledge base; confirmed attacker patterns are written
//                      by the analyst agent and promoted into collective knowledge.
// All state the adapter keeps between calls lives in `cache` (plain JSON), so a stateless Worker can
// carry it between requests.

import { describe, entities } from './sim.js'

const IOC_RE = /\b(ip|device|phone|iban)=([^\s,;|)]+)/g
export const PAT_RE = /\bPAT-[A-Za-z0-9-]+/
// Meko ranks the patterns that contain the asked fact first, but a ring that came often has many of them.
// With 5 results the right one was cut off in a real run (23 Dec 2026).
const PATTERN_LIMIT = 50
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export function parseIocs(text) {
  return [...String(text).matchAll(IOC_RE)].map((m) => `${m[1]}=${m[2].replace(/\.$/, '')}`)
}

export class MekoMemory {
  // ownPatternsOnly: the benchmark ignores patterns left by earlier runs, so its numbers reproduce on a reused datapack.
  constructor({ call, signalsPack, patternsPack, runTag, cache = {}, pollMs = 4000, pollTries = 8, ownPatternsOnly = false }) {
    Object.assign(this, { call, signalsPack, patternsPack, runTag, pollMs, pollTries, ownPatternsOnly })
    this.cache = cache
    this.cache.cases ??= {}
    this.cache.patterns ??= 0
  }

  async caseOf(account) {
    if (this.cache.cases[account]) return this.cache.cases[account]
    const conv = await this.call('conversation_create', {
      agent_id: 'tripwire-case', session_id: `${this.runTag}:${account}`, title: `Case ${account} (${this.runTag})`,
      datapack_id: this.signalsPack, metadata: JSON.stringify({ account, run: this.runTag }),
    })
    return (this.cache.cases[account] = conv.id)
  }

  async signals(account) {
    const conv = await this.caseOf(account)
    const res = await this.call('memory_search', { query: `${account} risk signals`, run_id: conv, conversation_id: conv, datapack_id: this.signalsPack, limit: 20 })
    const signals = (res.results ?? [])
      .map((r) => ({ ...(r.metadata ?? {}), memoryId: r.id, text: r.memory }))
      .filter((s) => s.account === account && s.kind === 'signal' && s.run === this.runTag)
    // A repeated memory_add can leave the same note twice; it must not raise the score twice.
    return signals.filter((s, i) => signals.findIndex((x) => x.eventId === s.eventId) === i)
  }

  async patterns(e) {
    const ents = entities(e)
    if (!ents.length) return []
    const conv = await this.caseOf(e.account)
    const res = await this.call('knowledgebase_search', { query: `confirmed attack pattern ${ents.join(' ')}`, conversation_id: conv, datapack_id: this.patternsPack, limit: PATTERN_LIMIT })
    const hits = []
    for (const r of res.results ?? []) {
      const iocs = new Set(parseIocs(r.chunk_text))
      const id = r.chunk_text.match(PAT_RE)?.[0]
      if (id?.startsWith('PAT-smoke')) continue // smoke-test patterns stay in the datapack (KB deletes 404); never trust them
      if (this.ownPatternsOnly && !new RegExp(`^PAT-${this.runTag}-\\d+$`).test(id ?? '')) continue
      if (id) for (const x of ents) if (iocs.has(x)) hits.push({ entity: x, patternId: id })
    }
    return hits
  }

  async addSignal(account, e, local) {
    const conv = await this.caseOf(account)
    const text = `${account} RISK SIGNAL from the ${e.channel} agent: ${describe(e)}. Local score ${local}. ${entities(e).join(' ')}`
    const meta = { kind: 'signal', run: this.runTag, account, channel: e.channel, t: e.t, eventId: e.id, request: e.request ?? null, entities: entities(e), local }
    await this.call('memory_add', { text, conversation_id: conv, agent_id: `tripwire-${e.channel}`, datapack_id: this.signalsPack, metadata: JSON.stringify(meta) })
  }

  async playbook(e, action) {
    const conv = await this.caseOf(e.account)
    const res = await this.call('context_search', { query: `${action} playbook: ${describe(e)} ${entities(e).join(' ')}`, conversation_id: conv, datapack_id: this.patternsPack, limit: 3 })
    const kb = (res.results?.knowledge_base ?? []).map((k) => k.chunk_text ?? k.text ?? '')
    const mem = (res.results?.memory ?? []).map((m) => m.memory ?? '')
    return { text: [...kb, ...mem].join('\n---\n').slice(0, 1500), tokenSavings: res.token_savings ?? null, matchQuality: res.match_quality ?? null }
  }

  async trace(account, d) {
    const conv = await this.caseOf(account)
    const evidence = (d.parts ?? []).map((p) => `${p.why} (+${p.add})`).join('; ')
    const msg = await this.call('conversation_add_message', {
      conversation_id: conv, agent_id: 'tripwire-case', datapack_id: this.signalsPack, seed: `${this.runTag}:${d.id}`,
      input: `[${d.channel} agent] ${d.desc}`,
      output: `${d.action.toUpperCase()} at risk ${d.risk}. Rule: ${d.rule}. Evidence: ${evidence}`,
      reasoning: d.reasoning ?? `Risk ${d.risk} from: ${evidence}.`,
      plan: d.plan ?? defaultPlan(d.action),
      metadata: JSON.stringify({ event: d.id, channel: d.channel, risk: d.risk, action: d.action, recalled: d.recalled, patternHits: d.patternHits }),
    })
    const messageId = msg.message_id ?? msg.id ?? null
    if (d.llm) {
      await this.call('track_token_usage', { conversation_id: conv, name: 'LLM Response', input_tokens: d.llm.input, output_tokens: d.llm.output, model: d.llm.model, message_id: messageId, datapack_id: this.signalsPack })
    }
    return { conversationId: conv, messageId }
  }

  // The analyst agent: reads the whole case from shared memory, writes the confirmed pattern,
  // promotes it into the collective knowledge base and files the case report as an artifact.
  async confirm(account, { reason, decisions = [] }) {
    const conv = await this.caseOf(account)
    const sigs = await this.signals(account)
    const iocs = [...new Set(sigs.flatMap((s) => s.entities ?? []))]
    if (!iocs.length) return null
    const id = `PAT-${this.runTag}-${++this.cache.patterns}`
    const channels = [...new Set(sigs.map((s) => s.channel))].join(', ')
    const text = `CONFIRMED ATTACK PATTERN ${id}: account takeover attempt on ${account}, seen by the ${channels} agents. ${reason}. IOCs: ${iocs.join(' ')}. Treat any of these IOCs on another account as attacker infrastructure.`
    const added = await this.call('memory_add', { text, conversation_id: conv, agent_id: 'tripwire-analyst', datapack_id: this.patternsPack, metadata: JSON.stringify({ kind: 'pattern', id, account, iocs }) })
    const memId = added.results?.[0]?.id
    if (memId) await this.call('memory_promote', { memory_ids: [memId], conversation_id: conv, agent_id: 'tripwire-analyst', datapack_id: this.patternsPack })
    const report = caseFile(account, id, reason, sigs, decisions)
    await this.call('artifact_put', { filename: `case-${this.runTag}-${account}.md`, content_base64: b64(report), content_type: 'text/markdown', conversation_id: conv, datapack_id: this.signalsPack, agent_id: 'tripwire-analyst' })
    // Promotion is indexed asynchronously; wait until the next search can see it.
    for (let i = 0; i < this.pollTries; i++) {
      const res = await this.call('knowledgebase_search', { query: `confirmed attack pattern ${iocs.slice(0, 3).join(' ')}`, conversation_id: conv, datapack_id: this.patternsPack, limit: PATTERN_LIMIT })
      if ((res.results ?? []).some((r) => r.chunk_text?.includes(id))) return { id, iocs, visibleAfterPolls: i }
      await sleep(this.pollMs)
    }
    return { id, iocs, visibleAfterPolls: null }
  }
}

export function defaultPlan(action) {
  return {
    allow: ['Record the risk signal in shared memory', 'Let the action proceed'],
    step_up: ['Hold the action', 'Ask the customer to confirm on the registered device', 'Record the outcome in the case'],
    block: ['Freeze outgoing payments on the account', 'Open a case for a fraud analyst', 'Contact the customer on the number on file before the change'],
  }[action]
}

function caseFile(account, id, reason, sigs, decisions) {
  const rows = decisions.map((d) => `| ${d.id} | ${d.channel} | ${d.desc} | ${d.risk} | ${d.action} |`).join('\n')
  return `# Case ${account}\n\nPattern: ${id}\nReason: ${reason}\n\n## Signals in shared memory\n${sigs.map((s) => `- ${s.text}`).join('\n')}\n\n## Decisions\n| event | agent | what happened | risk | action |\n|---|---|---|---|---|\n${rows}\n`
}

function b64(s) {
  const bytes = new TextEncoder().encode(s)
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin)
}
