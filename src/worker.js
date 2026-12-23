// Cloudflare Worker: serves the page, runs a visitor's robbery one event per request against Meko,
// and proxies the case-writer model for the benchmark runner. The requests are handled in src/api.js.

import { DurableObject } from 'cloudflare:workers'
import { handle } from './api.js'
import { advanceStep, takeRun } from './budget.js'

export default { fetch: handle }

// One counter for all visitors: each cloud run spends real searches of the Meko free plan.
export class Budget extends DurableObject {
  take(day, perDay, total) {
    return takeRun(this.ctx.storage, day, perDay, total)
  }

  advance(runTag, index) {
    return advanceStep(this.ctx.storage, runTag, index)
  }
}
