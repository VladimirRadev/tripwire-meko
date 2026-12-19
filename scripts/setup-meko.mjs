// One-time setup: creates the two datapacks and uploads the fraud playbook to the patterns knowledge base.
// Writes the datapack ids to data/meko.json (ids are not secrets).
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { mekoClient } from '../src/mcp.js'
import { mekoKey } from './key.mjs'

const out = new URL('../data/meko.json', import.meta.url)
const call = mekoClient({ apiKey: mekoKey() })
const cfg = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : {}
const suffix = process.env.PACK_SUFFIX ?? 'vr'

const setup = await call('conversation_create', { agent_id: 'tripwire-setup', session_id: 'tripwire-setup', title: 'Tripwire setup' })
for (const [key, name, description] of [
  ['signalsPack', `tripwire-signals-${suffix}`, 'Raw risk signals from the login, support, device and payments agents, one conversation per account case, with every decision trace and case file.'],
  ['patternsPack', `tripwire-patterns-${suffix}`, 'Fraud playbook and confirmed attacker patterns (IPs, devices, caller phones, mule IBANs) promoted to collective knowledge.'],
]) {
  if (cfg[key]) continue
  const found = await call('datapack_list', { conversation_id: setup.id, query: name })
  const hit = (Array.isArray(found) ? found : found.datapacks ?? []).find((d) => d.datapack_name === name)
  cfg[key] = hit?.datapack_id ?? (await call('datapack_create', { name, description, conversation_id: setup.id })).datapack_id
  console.log(key, name, cfg[key])
}
writeFileSync(out, JSON.stringify(cfg, null, 2) + '\n')

if (!cfg.playbookKey) {
  const bytes = readFileSync(new URL('../docs/playbook.md', import.meta.url))
  const conv = await call('conversation_create', { agent_id: 'tripwire-analyst', session_id: 'tripwire-playbook', title: 'Playbook upload', datapack_id: cfg.patternsPack })
  const up = await call('knowledgebase_upload_document', {
    filename: 'tripwire-playbook.md', size: bytes.length, content_hash: createHash('sha256').update(bytes).digest('hex'),
    content_head_base64: bytes.subarray(0, 3072).toString('base64'), conversation_id: conv.id, datapack_id: cfg.patternsPack, agent_id: 'tripwire-analyst',
  })
  const form = new FormData()
  for (const [k, v] of Object.entries(up.fields)) form.append(k, v)
  form.append('file', new Blob([bytes], { type: 'text/markdown' }), 'tripwire-playbook.md')
  const res = await fetch(up.url, { method: 'POST', body: form })
  if (!res.ok) throw new Error(`upload HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`)
  cfg.playbookKey = up.key ?? up.fields.key
  writeFileSync(out, JSON.stringify(cfg, null, 2) + '\n')
  for (let i = 0; i < 20; i++) {
    const st = await call('knowledgebase_document_status', { document_key: cfg.playbookKey, conversation_id: conv.id, datapack_id: cfg.patternsPack })
    console.log('playbook status', JSON.stringify(st).slice(0, 200))
    if (/indexed|ready|complete|failed|error/i.test(st.state ?? st.status ?? '')) break
    await new Promise((r) => setTimeout(r, 10000))
  }
}
console.log(JSON.stringify(cfg))
