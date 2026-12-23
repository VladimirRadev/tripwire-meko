// In-process memory with the same interface as the Meko adapter.
// shared=false is the baseline: every channel agent has a private memory, and a confirmed case
// teaches only the agents that receive the label. shared=true mirrors what Meko provides; it is
// used by the tests and as a shadow to measure Meko's recall. sharedPatterns alone means: private notes, but
// every agent hears about every confirmed case (the "posters only" row of scripts/dry.mjs).

import { entities } from './sim.js'

export class LocalMemory {
  constructor({ shared, sharedPatterns = shared }) {
    this.shared = shared
    this.sharedPatterns = sharedPatterns
    this.byAccount = new Map()
    this.patternList = []
    this.calls = { signals: 0, patterns: 0, addSignal: 0, trace: 0, confirm: 0 }
  }

  async signals(account, e) {
    this.calls.signals++
    const all = this.byAccount.get(account) ?? []
    return this.shared ? all : all.filter((s) => s.channel === e.channel)
  }

  async patterns(e) {
    this.calls.patterns++
    const mine = (p) => this.sharedPatterns || p.owner === e.channel
    const hits = []
    for (const p of this.patternList.filter(mine)) for (const x of entities(e)) if (p.iocs.has(x)) hits.push({ entity: x, patternId: p.id })
    return hits
  }

  async addSignal(account, e, local) {
    this.calls.addSignal++
    const list = this.byAccount.get(account) ?? []
    list.push({ channel: e.channel, t: e.t, eventId: e.id, request: e.request, entities: entities(e), local })
    this.byAccount.set(account, list)
  }

  async trace() {
    this.calls.trace++
    return null
  }

  async confirm(account, { receivers }) {
    this.calls.confirm++
    const sigs = this.byAccount.get(account) ?? []
    let made = null
    for (const owner of this.sharedPatterns ? [null] : receivers) {
      const iocs = new Set(sigs.filter((s) => owner === null || s.channel === owner).flatMap((s) => s.entities))
      if (!iocs.size) continue
      made = { id: `PAT-${this.patternList.length + 1}`, owner, iocs, account }
      this.patternList.push(made)
    }
    return made
  }
}

