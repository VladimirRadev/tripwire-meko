// Runs one robbery against the real Meko cloud through a Worker and keeps every answer, for visitors who come
// after the daily limit:  WORKER_URL=http://127.0.0.1:8787 node scripts/record-cloud-run.mjs k3f9av-gsp-s
import { writeFileSync } from 'node:fs'
const url = process.env.WORKER_URL, code = process.argv[2]
const post = async (path, body) => { const r = await (await fetch(url + path, { method: 'POST', body: JSON.stringify(body) })).json(); if (r.error) throw new Error(r.error); return r }
let r = await post('/api/live/start', { code })
const run = { runTag: r.runTag, code, recordedAt: new Date().toISOString(), steps: [] }
for (;;) {
  r = await post('/api/live/step', { carry: r.carry, sig: r.sig })
  if (r.done) break
  run.steps.push({ decision: r.decision, calls: r.calls })
}
writeFileSync(new URL('../public/data/cloud-run.json', import.meta.url), JSON.stringify(run, null, 1) + '\n')
console.log(run.runTag, run.steps.map((s) => s.decision?.action).join(' '), run.steps.reduce((n, s) => n + s.calls.length, 0), 'calls')
