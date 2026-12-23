import { test } from 'node:test'
import assert from 'node:assert/strict'
import { handle } from '../src/api.js'
import { advanceStep, takeRun } from '../src/budget.js'
import { localMeko } from '../src/meko-local.js'

// The Worker's request handler with an in-memory budget, a stand-in for Meko behind fetch, and no network.
function setup({ meko = localMeko() } = {}) {
  const m = new Map(), storage = { get: async (k) => m.get(k), put: async (k, v) => void m.set(k, v) }
  const env = {
    ADMIN_TOKEN: 'secret-admin', MEKO_API_KEY: 'secret-meko', SIGNALS_PACK: 'S', PATTERNS_PACK: 'P', LIVE_RUNS_PER_DAY: '2', LIVE_RUNS_TOTAL: '9',
    AI: { run: async () => ({ response: '{"reasoning":"r","plan":["p"]}', usage: {} }) }, ASSETS: { fetch: async () => new Response('page') },
    BUDGET: { idFromName: () => 1, get: () => ({ take: (d, a, b) => takeRun(storage, d, a, b), advance: (t, i) => advanceStep(storage, t, i) }) },
  }
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body)
    if (body.method !== 'tools/call') return Response.json({ jsonrpc: '2.0', id: body.id, result: {} })
    const data = await meko(body.params.name, body.params.arguments)
    return Response.json({ jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: JSON.stringify(data) }] } })
  }
  const post = async (path, body, headers) => { const r = await handle(new Request(`https://x${path}`, { method: 'POST', body: JSON.stringify(body), headers }), env); return { status: r.status, ...(await r.json()) } }
  return { env, post }
}
const real = globalThis.fetch
test.afterEach(() => { globalThis.fetch = real })

test('a whole robbery runs through the two endpoints, and no secret comes back', async () => {
  const { post } = setup()
  let r = await post('/api/live/start', { code: 'abc123-gsp-s' })
  const seen = []
  while (!r.done) { seen.push(r.decision?.action); assert.equal(r.status, 200); assert.doesNotMatch(JSON.stringify(r), /secret-/); r = await post('/api/live/step', { carry: r.carry, sig: r.sig }) }
  assert.deepEqual(seen, [undefined, 'allow', 'allow', 'step_up', 'block', 'block'])
})

test('a changed state is refused, and an old one cannot be used again', async () => {
  const { post } = setup()
  const start = await post('/api/live/start', { code: 'abc123-gsp-s' })
  assert.equal((await post('/api/live/step', { carry: { ...start.carry, index: 3 }, sig: start.sig })).status, 400)
  assert.equal((await post('/api/live/step', { carry: start.carry, sig: start.sig })).status, 200)
  assert.equal((await post('/api/live/step', { carry: start.carry, sig: start.sig })).status, 409)
})

test('the daily limit holds, and a broken request does not use up a run', async () => {
  const { post } = setup()
  for (const body of [null, {}, { code: 'nonsense' }, { code: 'abc123-gsp-' }]) assert.equal((await post('/api/live/start', body)).status, 400)
  const tags = [(await post('/api/live/start', { code: 'abc123-gsp-s' })).runTag, (await post('/api/live/start', { code: 'abc123-gsp-s' })).runTag]
  assert.notEqual(tags[0], tags[1])
  assert.equal((await post('/api/live/start', { code: 'abc123-gsp-s' })).status, 429)
})

test('the model proxy needs the token, and an error of Meko is not shown to the visitor', async () => {
  const { post } = setup({ meko: async () => ({ error: 'forbidden', detail: 'internal detail of the server' }) })
  assert.equal((await post('/api/llm', { messages: [] })).status, 401)
  const start = await post('/api/live/start', { code: 'abc123-gsp-s' })
  const r = await post('/api/live/step', { carry: start.carry, sig: start.sig })
  assert.equal(r.status, 500)
  assert.doesNotMatch(JSON.stringify(r), /internal detail/)
})
