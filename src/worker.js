// Cloudflare Worker: serves the demo page, runs the live demo one event per request against Meko,
// and proxies the case-writer model for the benchmark runner.

import { DurableObject } from 'cloudflare:workers'
import { generateDay } from './sim.js'
import { step, newState } from './engine.js'
import { MekoMemory } from './memory-meko.js'
import { mekoClient } from './mcp.js'
import { caseWriter, workersAi } from './writer.js'
import { advanceStep } from './budget.js'

export const LIVE_DAY = 3
export const liveDay = () => generateDay({ day: LIVE_DAY, accounts: 24, total: 36, travellers: 1 })

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    try {
      if (url.pathname === '/api/health') return json({ ok: true, model: env.AI_MODEL })
      if (url.pathname === '/api/llm' && request.method === 'POST') return await llmProxy(request, env)
      if (url.pathname === '/api/live/start' && request.method === 'POST') return await liveStart(env)
      if (url.pathname === '/api/live/step' && request.method === 'POST') return await liveStep(request, env)
      if (url.pathname.startsWith('/api/')) return json({ error: 'not found' }, 404)
      return env.ASSETS.fetch(request)
    } catch (err) {
      return json({ error: err.message }, 500)
    }
  },
}

async function llmProxy(request, env) {
  if (!env.ADMIN_TOKEN || request.headers.get('authorization') !== `Bearer ${env.ADMIN_TOKEN}`) return json({ error: 'unauthorized' }, 401)
  const { messages } = await request.json()
  if (!Array.isArray(messages) || messages.length > 4 || JSON.stringify(messages).length > 12000) return json({ error: 'bad request' }, 400)
  return json(await workersAi(env.AI, env.AI_MODEL)(messages))
}

async function liveStart(env) {
  const budget = env.BUDGET.get(env.BUDGET.idFromName('global'))
  const today = new Date().toISOString().slice(0, 10)
  const n = await budget.take(today, Number(env.LIVE_RUNS_PER_DAY ?? 5))
  if (!n) return json({ error: `Today's live runs are used up (Meko free tier). The recorded run below shows the same agents.` }, 429)
  const runTag = `live-${today.replaceAll('-', '')}-${n}`
  const day = liveDay()
  const carry = { runTag, index: 0, state: newState(), cache: {} }
  return json({ runTag, events: day.events, truth: day.truth, carry, sig: await sign(carry, env) })
}

async function liveStep(request, env) {
  const { carry, sig } = await request.json()
  if (!carry || sig !== (await sign(carry, env))) return json({ error: 'bad state signature' }, 400)
  const today = new Date().toISOString().slice(0, 10).replaceAll('-', '')
  if (!carry.runTag.startsWith(`live-${today}-`)) return json({ error: 'this live run has expired' }, 409)
  const budget = env.BUDGET.get(env.BUDGET.idFromName('global'))
  if (!(await budget.advance(carry.runTag, carry.index))) return json({ error: 'this step was already run' }, 409)
  const day = liveDay()
  const e = day.events[carry.index]
  if (!e) return json({ done: true })
  const call = mekoClient({ apiKey: env.MEKO_API_KEY })
  const memory = new MekoMemory({ call, signalsPack: env.SIGNALS_PACK, patternsPack: env.PATTERNS_PACK, runTag: carry.runTag, cache: carry.cache, pollTries: 6, pollMs: 3000 })
  const truthByAccount = Object.fromEntries(day.truth.map((t) => [t.account, t]))
  const decision = await step(carry.state, e, truthByAccount, { memory, writer: caseWriter(workersAi(env.AI, env.AI_MODEL)) })
  carry.index++
  return json({ decision, outcomes: carry.state.outcomes, carry, sig: await sign(carry, env) })
}

async function sign(obj, env) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.ADMIN_TOKEN), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(JSON.stringify(obj)))
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

// Global daily cap on live runs: each run spends real Meko free-tier searches.
export class Budget extends DurableObject {
  async take(day, limit) {
    const used = (await this.ctx.storage.get(day)) ?? 0
    if (used >= limit) return 0
    await this.ctx.storage.put(day, used + 1)
    return used + 1
  }

  advance(runTag, index) {
    return advanceStep(this.ctx.storage, runTag, index)
  }
}
