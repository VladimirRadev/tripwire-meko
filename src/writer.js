// The case writer: an LLM explains each step-up or block from the evidence the agents recalled.
// It never changes the decision; the rules in score.js decide. If the model fails, a template
// explanation is used so the trace is never empty.

import { defaultPlan } from './memory-meko.js'

export const MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast'

const SYSTEM = 'You write decision notes for a bank fraud team. Use only the evidence given. Reply with JSON only: {"reasoning": "<1-3 plain sentences naming the concrete evidence and which agent saw it>", "plan": ["<2-4 short imperative actions>"]}'

export function prompt({ event, signals, patternHits, playbook }) {
  const sig = signals.length ? signals.map((s) => `- ${s.channel} agent: ${s.text ?? s.eventId}`).join('\n') : '- none'
  const pat = patternHits.length ? patternHits.map((h) => `- ${h.entity} is in ${h.patternId}`).join('\n') : '- none'
  const user = `Decision: ${event.action.toUpperCase()} (risk ${event.risk}; rule: ${event.rule})\nEvent seen by the ${event.channel} agent: ${event.desc}\nScore parts: ${(event.parts ?? []).map((p) => `${p.why} +${p.add}`).join('; ')}\nShared-memory signals on this account:\n${sig}\nConfirmed attacker patterns matched:\n${pat}\nPlaybook excerpt:\n${playbook ? playbook.slice(0, 900) : '- none'}`
  return [{ role: 'system', content: SYSTEM }, { role: 'user', content: user }]
}

export function parseNote(text) {
  const m = String(text ?? '').match(/\{[\s\S]*\}/)
  if (!m) return null
  try {
    const j = JSON.parse(m[0])
    const plan = Array.isArray(j.plan) ? j.plan.filter((x) => typeof x === 'string' && x.trim()).slice(0, 4) : []
    if (typeof j.reasoning !== 'string' || !j.reasoning.trim() || plan.length < 1) return null
    return { reasoning: j.reasoning.trim().slice(0, 600), plan: plan.map((p) => p.trim().slice(0, 160)) }
  } catch { return null }
}

// llm(messages) -> { text, usage: { input, output }, model }
export function caseWriter(llm) {
  return async (ctx) => {
    try {
      const out = await llm(prompt(ctx))
      const note = parseNote(out.text)
      if (note) return { ...note, usage: { ...out.usage, model: out.model } }
    } catch (err) {
      console.warn('case writer fell back to template:', err.message)
    }
    const e = ctx.event
    return { reasoning: `${e.action === 'block' ? 'Blocked' : 'Stepped up'} because ${(e.parts ?? []).map((p) => p.why).join('; ')}.`, plan: defaultPlan(e.action), usage: null }
  }
}

// Workers AI through the Worker's AI binding.
export function workersAi(ai, model = MODEL) {
  return async (messages) => {
    const r = await ai.run(model, { messages, max_tokens: 300, temperature: 0.2 })
    const text = typeof r.response === 'string' ? r.response : JSON.stringify(r.response)
    return { text, usage: { input: r.usage?.prompt_tokens ?? 0, output: r.usage?.completion_tokens ?? 0 }, model }
  }
}

// The same model reached through the deployed Worker (used by the Node benchmark runner).
export function workerProxy(url, token) {
  return async (messages) => {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ messages }) })
    if (!r.ok) throw new Error(`LLM proxy HTTP ${r.status}`)
    return r.json()
  }
}
