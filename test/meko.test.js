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

test('a note that was written twice counts once', async () => {
  const f = fakeMeko()
  const m = new MekoMemory({ call: f.call, signalsPack: 'S', patternsPack: 'P', runTag: 't', pollMs: 0 })
  const e = { id: 'e1', t: 1, account: 'a1', channel: 'login', type: 'login_fail_burst', fails: 20, ip: '9.9.9.9', ipType: 'hosting' }
  await m.addSignal('a1', e, 0.4)
  await m.addSignal('a1', e, 0.4) // the first answer was lost and the call was repeated
  assert.equal((await m.signals('a1')).length, 1)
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

test('a reply that Meko marks as retryable is asked again, any other error is not', async () => {
  const server = (replies) => {
    let n = 0
    const fetchFn = async (url, init) => {
      const body = JSON.parse(init.body)
      const text = body.method === 'tools/call' ? replies[Math.min(n++, replies.length - 1)] : '{}'
      return Response.json({ jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text }] } })
    }
    return { call: mekoClient({ apiKey: 'k', fetchFn, retryMs: 0 }), asked: () => n }
  }
  const reset = '{"error": "lookup_failed", "detail": "Connection reset by peer", "retryable": true}'
  const once = server([reset, '{"message_id": "m1"}'])
  assert.deepEqual(await once.call('conversation_add_message', {}), { message_id: 'm1' })
  assert.equal(once.asked(), 2)
  // Meko sometimes does not know a conversation yet that it created a moment ago; nothing was written then.
  const lag = server(['{"error": "not_found", "detail": "Conversation 5c not found"}', '{"message_id": "m2"}'])
  assert.deepEqual(await lag.call('conversation_add_message', {}), { message_id: 'm2' })
  const always = server([reset])
  await assert.rejects(always.call('conversation_add_message', {}), /lookup_failed/)
  assert.equal(always.asked(), 6)
  const final = server(['{"error": "forbidden"}'])
  await assert.rejects(final.call('memory_add', {}), /forbidden/)
  assert.equal(final.asked(), 1)
})

test('the right pattern is found when many older patterns of the same ring rank before it', async () => {
  const f = fakeMeko()
  const older = Array.from({ length: 12 }, (_, i) => ({ chunk_text: `CONFIRMED ATTACK PATTERN PAT-old-${i} IOCs: ip=9.9.9.9` }))
  const call = async (name, a) => {
    const data = await f.call(name, a)
    return name === 'knowledgebase_search' ? { results: [...older, ...data.results].slice(0, a.limit ?? 10) } : data
  }
  const m = new MekoMemory({ call, signalsPack: 'S', patternsPack: 'P', runTag: 't', pollMs: 0, pollTries: 2, ownPatternsOnly: true })
  const e = { id: 'e1', t: 1, account: 'a1', channel: 'login', type: 'login_fail_burst', fails: 20, ip: '9.9.9.9', ipType: 'hosting' }
  await m.addSignal('a1', e, 0.4)
  assert.equal((await m.confirm('a1', { reason: 'r' })).visibleAfterPolls, 0)
  assert.deepEqual(await m.patterns({ ...e, account: 'a2' }), [{ entity: 'ip=9.9.9.9', patternId: 'PAT-t-1' }])
})
