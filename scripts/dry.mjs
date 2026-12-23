// Offline run with in-process memory: no network. Prints the summary for baseline and shared.
import { generateDay } from '../src/sim.js'
import { runDay, summarize, newState } from '../src/engine.js'
import { LocalMemory } from '../src/memory-local.js'
// -q: on day 2 the known rings come back quietly (see docs/METHODOLOGY.md).
const quiet = process.argv.includes('-q')
for (const shared of [false, true]) {
  const memory = new LocalMemory({ shared })
  for (const n of [1, 2]) {
    const day = generateDay({ day: n, quiet })
    const s = summarize(await runDay(day, { memory }), day)
    const { perAttack, ...rest } = s
    console.log(shared ? 'shared' : 'baseline', 'day', n, JSON.stringify(rest))
    if (process.argv.includes('-v')) for (const a of perAttack) console.log('   ', a.ring, a.tactic, a.caught ? `caught step ${a.caughtStep}/${a.steps} by ${a.by} (${a.channel})` : 'MISSED', a.takeover ? `takeover ${a.payoutEur} EUR` : '')
  }
  console.log('   calls', JSON.stringify(memory.calls))
}
