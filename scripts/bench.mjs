// The measured benchmark: the same two days of events, first with private per-agent memory
// (baseline), then with Meko as shared memory. Writes public/data/benchmark.json for the demo page.
// A shadow in-process shared memory receives the same writes, so Meko's recall can be measured.
import { readFileSync, writeFileSync, mkdirSync, existsSync, appendFileSync } from 'node:fs'
import { generateDay } from '../src/sim.js'
import { runDay, summarize, newState } from '../src/engine.js'
import { LocalMemory } from '../src/memory-local.js'
import { MekoMemory } from '../src/memory-meko.js'
import { mekoClient } from '../src/mcp.js'
import { caseWriter, workerProxy } from '../src/writer.js'
import { mekoKey } from './key.mjs'

const cfg = JSON.parse(readFileSync(new URL('../data/meko.json', import.meta.url), 'utf8'))
const workerUrl = process.env.WORKER_URL ?? 'https://tripwire.vladimirradev.workers.dev'
const adminToken = process.env.ADMIN_TOKEN ?? JSON.parse(readFileSync(`${process.env.HOME}/.config/hackathons/tripwire.json`, 'utf8')).admin_token
const runTag = process.env.RUN_TAG ?? `bench${Date.now().toString(36)}`
// QUIET=1: on day 2 the known rings come back without failed logins, from new addresses and with new mule accounts.
const quiet = !!process.env.QUIET
let days = [1, 2].map((n) => generateDay({ day: n, quiet }))
if (process.env.SMOKE) {
  // Two victims of one ring only: checks the whole Meko path for a few dozen calls.
  const truth = days[0].truth.filter((t) => t.ring === 'ring-B').slice(0, 2)
  const keep = new Set(truth.map((t) => t.account))
  days = [{ ...days[0], truth, events: days[0].events.filter((e) => keep.has(e.account)) }]
}
const outFile = process.env.SMOKE ? 'smoke.json' : quiet ? 'benchmark-quiet.json' : 'benchmark.json'
const slim = ({ parts, ...d }) => ({ ...d, parts })

// Baseline: same agents, each with a private memory.
const baseline = { days: [] }
{
  const memory = new LocalMemory({ shared: false })
  for (const day of days) {
    const state = await runDay(day, { memory })
    baseline.days.push({ summary: summarize(state, day), decisions: state.decisions.filter((d) => d.gate || d.attack).map(slim) })
  }
}

// Meko run.
const latency = {}
// JOURNAL=<file> keeps every answer of Meko and of the model. If a run stops, the same command with the same
// RUN_TAG takes the answers it already has from the file and goes on from there, so no search is spent twice.
const past = process.env.JOURNAL && existsSync(process.env.JOURNAL) ? readFileSync(process.env.JOURNAL, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []
let at = 0
const journaled = (keyOf, fn) => async (...args) => {
  const key = keyOf(...args)
  let entry = past[at]
  if (entry && (entry.key !== key || entry.runTag !== runTag)) throw new Error(`the journal has ${entry.key} of run ${entry.runTag} where run ${runTag} asks ${key}`)
  if (entry) at++
  else {
    const from = Date.now()
    entry = { key, runTag, data: await fn(...args), ms: Date.now() - from }
    if (process.env.JOURNAL) appendFileSync(process.env.JOURNAL, JSON.stringify(entry) + '\n')
  }
  if (key !== 'llm') (latency[key] ??= []).push(entry.ms)
  return entry.data
}
const call = journaled((name) => name, mekoClient({ apiKey: mekoKey() }))
const meko = new MekoMemory({ call, signalsPack: cfg.signalsPack, patternsPack: cfg.patternsPack, runTag, ownPatternsOnly: true })
const shadow = new LocalMemory({ shared: true })
const recall = { signalsExpected: 0, signalsFound: 0, patternHitsExpected: 0, patternHitsFound: 0, patternHitsExtra: 0 }
const promotions = []
const memory = {
  async signals(account, e) {
    const [got, want] = await Promise.all([meko.signals(account, e), shadow.signals(account, e)])
    const ids = new Set(got.map((s) => s.eventId))
    recall.signalsExpected += want.length
    recall.signalsFound += want.filter((s) => ids.has(s.eventId)).length
    return got
  },
  async patterns(e) {
    const got = await meko.patterns(e)
    const want = await shadow.patterns(e)
    const g = new Set(got.map((h) => h.entity)), w = new Set(want.map((h) => h.entity))
    recall.patternHitsExpected += w.size
    recall.patternHitsFound += [...w].filter((x) => g.has(x)).length
    recall.patternHitsExtra += [...g].filter((x) => !w.has(x)).length
    return got
  },
  async addSignal(account, e, local) { await Promise.all([meko.addSignal(account, e, local), shadow.addSignal(account, e, local)]) },
  playbook: (e, action) => meko.playbook(e, action),
  trace: (account, d) => meko.trace(account, d),
  async confirm(account, info) {
    await shadow.confirm(account, info)
    const p = await meko.confirm(account, info)
    if (p) promotions.push(p)
    return p
  },
}
const writer = caseWriter(journaled(() => 'llm', workerProxy(`${workerUrl}/api/llm`, adminToken)))
const mekoRun = { days: [] }
const started = Date.now()
for (const day of days) {
  const state = await runDay(day, { memory, writer }, newState(), (d) => d.gate && process.stdout.write(`${d.id} ${d.channel} ${d.action} ${d.risk}\n`))
  mekoRun.days.push({ summary: summarize(state, day), decisions: state.decisions.filter((d) => d.gate || d.attack).map(slim) })
}
const wallSec = Math.round((Date.now() - started) / 1000)

const decisions = mekoRun.days.flatMap((d) => d.decisions)
const llm = decisions.filter((d) => d.llm)
const savings = decisions.map((d) => d.tokenSavings).filter(Boolean)
const conv = await call('conversation_create', { agent_id: 'tripwire-analyst', session_id: `${runTag}:report`, title: `Benchmark report ${runTag}`, datapack_id: cfg.patternsPack })
let selfLearning = null
try { selfLearning = await call('selflearning_status', { datapack_id: cfg.patternsPack, conversation_id: conv.id }) } catch (err) { selfLearning = { error: err.message } }

const pct = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] }
const report = {
  generatedAt: new Date().toISOString(),
  runTag,
  datapacks: { signals: cfg.signalsPack, patterns: cfg.patternsPack },
  model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  wallSec,
  resumedAfterCalls: past.length || undefined, // wallSec then covers only the last part
  baseline,
  meko: mekoRun,
  recall,
  promotions,
  llm: { calls: llm.length, inputTokens: llm.reduce((s, d) => s + d.llm.input, 0), outputTokens: llm.reduce((s, d) => s + d.llm.output, 0) },
  contextSearch: { calls: savings.length, totalTokensInScope: savings.reduce((s, x) => s + (x.total_tokens ?? 0), 0), tokensSaved: savings.reduce((s, x) => s + (x.tokens_saved ?? 0), 0) },
  mekoCalls: Object.fromEntries(Object.entries(latency).map(([k, v]) => [k, { count: v.length, p50ms: pct(v, 50), p95ms: pct(v, 95) }])),
  selfLearning,
}
mkdirSync(new URL('../public/data/', import.meta.url), { recursive: true })
writeFileSync(new URL(`../public/data/${outFile}`, import.meta.url), JSON.stringify(report, null, 1))
console.log(JSON.stringify({ baseline: baseline.days.map((d) => { const { perAttack, ...s } = d.summary; return s }), meko: mekoRun.days.map((d) => { const { perAttack, ...s } = d.summary; return s }), recall, llm: report.llm, contextSearch: report.contextSearch, mekoCalls: report.mekoCalls, wallSec }, null, 1))
