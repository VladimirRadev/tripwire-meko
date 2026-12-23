// The request handler of the Worker (src/worker.js), kept apart so that the tests can run it in Node.

import { liveCarry, liveEvent } from './live.js'
import { mekoClient } from './mcp.js'
import { caseWriter, workersAi } from './writer.js'

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

export async function handle(request, env) {
  const url = new URL(request.url)
  try {
    if (url.pathname === '/api/health') return json({ ok: true, model: env.AI_MODEL })
    if (url.pathname === '/api/llm' && request.method === 'POST') return await llmProxy(request, env)
    if (url.pathname === '/api/live/start' && request.method === 'POST') return await liveStart(request, env)
    if (url.pathname === '/api/live/step' && request.method === 'POST') return await liveStep(request, env)
    if (url.pathname.startsWith('/api/')) return json({ error: 'not found' }, 404)
    return env.ASSETS.fetch(request)
  } catch (err) {
    console.error(url.pathname, err.message)
    return json({ error: 'The server could not do this now.' }, 500)
  }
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
  const n = await budget(env).take(today, Number(env.LIVE_RUNS_PER_DAY ?? 5), Number(env.LIVE_RUNS_TOTAL ?? 60))
  if (!n) return json({ error: "No cloud run is free today. The game in your browser has no limit." }, 429)
  // the random end keeps two Workers on the same datapacks apart (a local one and the public one)
  carry.runTag = `live-${today.replaceAll('-', '')}-${n}-${crypto.randomUUID().slice(0, 4)}`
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
