// A small stand-in for the Meko cloud, so the thief game runs in the browser without a limit. It answers
// the same tool calls the real server answers (src/mcp.js), with plain keyword matching instead of
// Meko's hybrid search. Used by the page and by the tests.

export function localMeko() {
  const mems = [], kb = []
  let n = 0
  return async function call(name, a) {
    switch (name) {
      case 'conversation_create': return { id: `conv-${a.session_id}` }
      case 'memory_add': {
        const id = `m${++n}`
        mems.push({ id, memory: a.text, metadata: JSON.parse(a.metadata), run: a.conversation_id, pack: a.datapack_id })
        return { results: [{ id, event: 'ADD' }] }
      }
      case 'memory_search': return { results: mems.filter((m) => m.pack === a.datapack_id && (!a.run_id || m.run === a.run_id)) }
      case 'memory_promote':
        for (const id of a.memory_ids) kb.push({ chunk_text: mems.splice(mems.findIndex((m) => m.id === id), 1)[0].memory })
        return { inserted_ids: a.memory_ids }
      case 'knowledgebase_search': {
        const words = a.query.split(/\s+/).filter((w) => w.includes('='))
        return { results: kb.filter((k) => words.some((w) => k.chunk_text.includes(w))) }
      }
      case 'conversation_add_message': return { message_id: `msg${++n}` }
      default: return { ok: true }
    }
  }
}
