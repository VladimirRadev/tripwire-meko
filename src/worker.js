// Cloudflare Worker: serves the page, runs a visitor's robbery one event per request against Meko,
// and proxies the case-writer model for the benchmark runner.

import { DurableObject } from 'cloudflare:workers'
import { liveCarry, liveEvent } from './live.js'
import { mekoClient } from './mcp.js'
import { caseWriter, workersAi } from './writer.js'
import { advanceStep } from './budget.js'

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    try {
      if (url.pathname === '/api/health') return json({ ok: true, model: env.AI_MODEL })
      if (url.pathname === '/api/llm' && request.method === 'POST') return await llmProxy(request, env)
      if (url.pathname === '/api/live/start' && request.method === 'POST') return await liveStart(request, env)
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

async function liveStart(request, env) {
  const today = new Date().toISOString().slice(0, 10)
  // Check the robbery first: a broken request must not use up one of today's runs.
  const { code } = (await request.json()) ?? {}
  const carry = await liveCarry(code, `live-${today.replaceAll('-', '')}-0`)
  if (!carry) return json({ error: 'Finish your robbery first.' }, 400)
  const n = await budget(env).take(today, Number(env.LIVE_RUNS_PER_DAY ?? 5))
  if (!n) return json({ error: "Today's cloud runs are used up. They start again at midnight UTC. The game in your browser has no limit." }, 429)
  carry.runTag = `live-${today.replaceAll('-', '')}-${n}`
  return json({ runTag: carry.runTag, carry, sig: await sign(carry, env) })
}

async function liveStep(request, env) {
  const { carry, sig } = await request.json()
  if (!carry || sig !== (await sign(carry, env))) return json({ error: 'bad state signature' }, 400)
  const today = new Date().toISOString().slice(0, 10).replaceAll('-', '')
  if (!carry.runTag.startsWith(`live-${today}-`)) return json({ error: 'this live run has expired' }, 409)
  if (!(await budget(env).advance(carry.runTag, carry.index))) return json({ error: 'this step was already run' }, 409)
  const result = await liveEvent(carry, { call: mekoClient({ apiKey: env.MEKO_API_KEY }), signalsPack: env.SIGNALS_PACK, patternsPack: env.PATTERNS_PACK, writer: caseWriter(workersAi(env.AI, env.AI_MODEL)) })
  return json({ ...result, carry, sig: await sign(carry, env) })
}

const budget = (env) => env.BUDGET.get(env.BUDGET.idFromName('global'))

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
