// Minimal MCP client for Meko Cloud's streamable-HTTP endpoint (JSON-RPC over POST, SSE replies).
// Meko's server is stateless, so one initialize per client is enough.

export const MEKO_MCP_URL = 'https://mcp.mekodata.ai/mcp'

export function mekoClient({ apiKey, url = MEKO_MCP_URL, fetchFn = fetch, onCall = () => {}, retryMs = 700 }) {
  let id = 0
  let session = null
  let ready = null

  async function rpc(method, params, notify = false) {
    const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${apiKey}` }
    if (session) headers['mcp-session-id'] = session
    const body = notify ? { jsonrpc: '2.0', method, params } : { jsonrpc: '2.0', id: ++id, method, params }
    const res = await fetchFn(url, { method: 'POST', headers, body: JSON.stringify(body) })
    session = res.headers.get('mcp-session-id') ?? session
    const text = await res.text()
    if (notify) return null
    if (!res.ok) throw new Error(`Meko ${method} HTTP ${res.status}: ${text.slice(0, 200)}`)
    const json = (res.headers.get('content-type') ?? '').includes('event-stream') ? parseSse(text) : JSON.parse(text)
    if (json.error) throw new Error(`Meko ${method}: ${json.error.message}`)
    return json.result
  }

  function init() {
    ready ??= rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'tripwire', version: '1.0.0' } })
      .then(() => rpc('notifications/initialized', {}, true))
    return ready
  }

  // Calls a Meko tool and returns its parsed JSON payload. Tool-level errors come back as text. Asked again (5 times)
  // are only errors that Meko marks as retryable, and a conversation that Meko does not know yet although it created
  // it a moment ago. If a note was written all the same, MekoMemory.signals() counts it once.
  return async function call(name, args) {
    await init()
    for (let left = 5; ; left--) {
      const started = Date.now()
      const result = await rpc('tools/call', { name, arguments: args })
      const text = result?.content?.[0]?.text ?? ''
      onCall(name, Date.now() - started)
      let data
      try { data = JSON.parse(text) } catch { throw new Error(`Meko ${name}: ${text.slice(0, 300)}`) }
      if (!result.isError && !(data && typeof data === 'object' && !Array.isArray(data) && data.error)) return data
      if (!(data?.retryable || data?.error === 'not_found') || !left) throw new Error(`Meko ${name}: ${text.slice(0, 300)}`)
      await new Promise((r) => setTimeout(r, retryMs * (6 - left)))
    }
  }
}

export function parseSse(text) {
  const data = text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).filter(Boolean)
  if (!data.length) throw new Error('empty SSE reply from Meko')
  return JSON.parse(data[data.length - 1])
}
