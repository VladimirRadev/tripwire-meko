import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MekoMemory, parseIocs } from '../src/memory-meko.js'
import { mekoClient, parseSse } from '../src/mcp.js'
import { generateDay } from '../src/sim.js'
import { runDay, summarize } from '../src/engine.js'

// A tiny stand-in for Meko Cloud: memories tagged by conversation, promoted memories become KB chunks.
function fakeMeko() {
  const log = [], mems = [], kb = []
  let n = 0
  const call = async (name, a) => {
    log.push([name, a])
    switch (name) {
      case 'conversation_create': return { id: `conv-${a.session_id}` }
      case 'memory_add': mems.push({ id: `m${++n}`, memory: a.text, metadata: JSON.parse(a.metadata), run: a.conversation_id, pack: a.datapack_id }); return { results: [{ id: `m${n}`, event: 'ADD' }] }
      case 'memory_search': return { results: mems.filter((m) => m.pack === a.datapack_id && (!a.run_id || m.run === a.run_id)) }
      case 'memory_promote': for (const id of a.memory_ids) { const i = mems.findIndex((m) => m.id === id); kb.push({ chunk_text: mems[i].memory }); mems.splice(i, 1) } return { inserted_ids: a.memory_ids }
      case 'knowledgebase_search': return { results: kb }
      case 'context_search': return { results: { knowledge_base: [{ chunk_text: 'Playbook: freeze payouts' }], memory: [] }, token_savings: { total_tokens: 1000, tokens_saved: 600 } }
      case 'conversation_add_message': return { message_id: `msg${++n}` }
      default: return { ok: true }
    }
  }
  return { call, log, kb }
}

test('IOCs are parsed from pattern text', () => {
  assert.deepEqual(parseIocs('IOCs: ip=1.2.3.4 device=emu-1. phone=+44'), ['ip=1.2.3.4', 'device=emu-1', 'phone=+44'])
})

test('signals are recalled per case conversation and patterns are promoted to knowledge', async () => {
  const f = fakeMeko()
  const m = new MekoMemory({ call: f.call, signalsPack: 'S', patternsPack: 'P', runTag: 't', pollMs: 0 })
  const e = { id: 'e1', t: 1, account: 'a1', channel: 'login', type: 'login_fail_burst', fails: 20, ip: '9.9.9.9', ipType: 'hosting' }
  await m.addSignal('a1', e, 0.4)
  const sigs = await m.signals('a1')
  assert.equal(sigs[0].channel, 'login')
  assert.deepEqual(f.log.find(([n]) => n === 'memory_search')[1].run_id, 'conv-t:a1')
  const p = await m.confirm('a1', { reason: 'analyst confirmed' })
  assert.equal(p.id, 'PAT-t-1')
  assert.equal(p.visibleAfterPolls, 0)
  assert.ok(f.log.some(([n]) => n === 'artifact_put'))
  assert.deepEqual(await m.patterns({ ...e, account: 'a2' }), [{ entity: 'ip=9.9.9.9', patternId: 'PAT-t-1' }])
})

test('the engine on the Meko adapter matches the in-process shared memory', async () => {
  const f = fakeMeko()
  const memory = new MekoMemory({ call: f.call, signalsPack: 'S', patternsPack: 'P', runTag: 'd1', pollMs: 0 })
  const day = generateDay({ day: 1 })
  const s = summarize(await runDay(day, { memory, writer: async () => ({ reasoning: 'r', plan: ['p'], usage: { input: 10, output: 5, model: 'm' } }) }), day)
  assert.equal(s.takeovers, 0)
  assert.equal(s.caughtBeforeTakeover, 9)
  assert.ok(f.log.some(([n, a]) => n === 'track_token_usage' && a.input_tokens === 10))
  const turn = f.log.find(([n]) => n === 'conversation_add_message')[1]
  assert.ok(turn.reasoning && turn.plan.length && turn.seed)
})

test('the MCP client initializes once and reads SSE replies', async () => {
  const calls = []
  const fetchFn = async (url, init) => {
    const body = JSON.parse(init.body)
    calls.push(body.method)
    const result = body.method === 'tools/call' ? { content: [{ type: 'text', text: '{"results":[]}' }] } : {}
    return new Response(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: body.id, result })}\n\n`, { headers: { 'content-type': 'text/event-stream' } })
  }
  const call = mekoClient({ apiKey: 'k', fetchFn })
  assert.deepEqual(await call('memory_search', {}), { results: [] })
  await call('memory_search', {})
  assert.deepEqual(calls, ['initialize', 'notifications/initialized', 'tools/call', 'tools/call'])
  assert.throws(() => parseSse('nothing'))
})

test('a tool error is raised, not returned', async () => {
  const fetchFn = async (url, init) => {
    const body = JSON.parse(init.body)
    const result = { content: [{ type: 'text', text: '{"error": "conversation_id_required"}' }] }
    return Response.json({ jsonrpc: '2.0', id: body.id, result })
  }
  await assert.rejects(mekoClient({ apiKey: 'k', fetchFn })('datapack_list', {}), /conversation_id_required/)
})

test('a benchmark run trusts only its own patterns and signals', async () => {
  const f = fakeMeko()
  f.kb.push({ chunk_text: 'CONFIRMED ATTACK PATTERN PAT-other-1 IOCs: ip=9.9.9.9' }, { chunk_text: 'CONFIRMED ATTACK PATTERN PAT-t-10-1 IOCs: ip=9.9.9.9' })
  const own = new MekoMemory({ call: f.call, signalsPack: 'S', patternsPack: 'P', runTag: 't', pollMs: 0, ownPatternsOnly: true })
  const e = { id: 'e1', t: 1, account: 'a1', channel: 'login', type: 'login_fail_burst', fails: 20, ip: '9.9.9.9', ipType: 'hosting' }
  assert.deepEqual(await own.patterns(e), [])
  const shared = new MekoMemory({ call: f.call, signalsPack: 'S', patternsPack: 'P', runTag: 't', pollMs: 0 })
  assert.equal((await shared.patterns(e)).length, 2)
  // a signal another run left on the same account name is not recalled
  await f.call('memory_add', { text: 'old', conversation_id: 'conv-t:a1', datapack_id: 'S', metadata: JSON.stringify({ kind: 'signal', account: 'a1', run: 'old' }) })
  await own.addSignal('a1', e, 0.4)
  assert.deepEqual((await own.signals('a1')).map((s) => s.run), ['t'])
})
