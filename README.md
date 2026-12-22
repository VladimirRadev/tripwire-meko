# Tripwire: fraud agents that remember the attacker

**Live demo:** https://tripwire.vladimirradev.workers.dev · **Built for** ContextCon "Remember Everything" (YugabyteDB Meko), Theme 03: fraud · MIT licence

A bank's fraud agents each watch one channel. The login agent sees failed logins. The support agent sees a caller who wants to change the phone number. The payments agent sees a new payee and a payout. Each signal on its own looks harmless, so an account takeover walks through all four. Tripwire gives the four agents **one shared memory in Meko**: a risk signal written by one agent is recalled by the next, and every confirmed attack becomes a pattern in a knowledge base, so the same ring is usually blocked at the first event on the next victim, the next day as well.

![Recorded run: baseline versus Meko](docs/img/top.png)

## Results (one recorded run against the real Meko cloud)

2 days × 1,000 synthetic bank events, 18 planted account takeovers from 4 fraud rings, 6 travellers per day that look like attackers. The baseline is the **same agents and the same rules with private memory**.

| | Private memory | Meko shared memory |
|---|---:|---:|
| Takeovers (money left the bank) | 4 | **0** |
| Money lost | 21,560 EUR | **0 EUR** |
| Attacks stopped before money left | 14 / 18 | **18 / 18** |
| Mean steps early (of 5 or 6) | 1.0 | **3.44 (day 1), 3.67 (day 2)** |
| False-positive blocks | 0 | 1 (cleared, see trace 4) |
| Step-ups shown to real customers | 0 | 7 |
| Events the agents had to act on | 181 | **131** |

Meko quality, measured in the same run:

- **Recall:** Meko returned 51 of 51 earlier signals on the account (36 of them from other channels) and 14 of 14 pattern indicators that an in-process shared memory receiving the same writes would return. A pattern promoted with `memory_promote` was searchable at the first poll every time (18 of 18).
- **Latency (p50 / p95):** `memory_search` 707 / 833 ms, `knowledgebase_search` 540 / 620 ms, `memory_add` 389 / 564 ms, `context_search` 1,106 / 1,355 ms, `conversation_add_message` 663 / 740 ms.
- **Calls:** 149 memory adds, 149 memory searches, 149 knowledge searches, 30 context searches, 131 trace messages in 94 case conversations, 18 promotions, 18 case-file artifacts, 30 token-usage records.
- **Tokens:** `context_search` reported 40,000 tokens saved over the 30 playbook lookups. The case writer used 9,118 input and 2,900 output tokens for 30 notes.

The full run, every decision and every Meko id, is in [`public/data/benchmark.json`](public/data/benchmark.json). How each number is counted: [docs/METHODOLOGY.md](docs/METHODOLOGY.md).

## How it works

```
 events ──► login agent ─┐                       ┌─► step-up / block / allow
            support agent├─► score own channel ──┤
            device agent │   + recall signals    │   case note (Llama 3.3 70B,
            payments ────┘   + match patterns    └─► Workers AI) + trace in Meko
                                  │   ▲
             Meko datapack        │   │  memory_add / memory_search
             "signals"  ◄─────────┘   │
             Meko datapack  ◄─────────┘  knowledgebase_search / context_search
             "patterns" = playbook document + promoted confirmed patterns
                         ▲
             analyst agent: on a confirmed attack, memory_add the pattern,
             memory_promote it, artifact_put the case file
```

1. Each channel agent scores its own event (`src/score.js`). Only events above the risk gate (0.3) touch memory; raw events are never stored.
2. The agent searches the **signals datapack** for this account (`memory_search`, filtered to the account's case conversation) and the **patterns datapack** for the event's IP, device, phone or IBAN (`knowledgebase_search`). Signals from other channels add +0.2 each; a confirmed pattern adds +0.6.
3. Deterministic thresholds decide: step-up at 0.6, block at 0.85, and a step-up becomes a block when support just changed the phone number. The model never decides.
4. For a step-up or block, `context_search` pulls the matching part of the bank's playbook and Llama 3.3 70B writes the reasoning and the plan.
5. Every gated decision is a message in a Meko conversation for that account case (`conversation_add_message` with input, output, reasoning, plan and the score breakdown), and the model's tokens go to `track_token_usage`.
6. When an analyst (60 minutes after a stop) or a chargeback (180 minutes after a payout) confirms an attack, the analyst agent reads the case's signals from Meko, writes the pattern, promotes it into the patterns knowledge base and stores the case file as an artifact. A cleared false positive writes nothing.

![Every takeover, step by step](docs/img/attacks.png)

## Judges' guide: each criterion and where to check it

| Criterion | Proof |
|---|---|
| **Use of Meko (30%)** | Conversations: one per account case, 94 in the run (`src/memory-meko.js` `caseOf`). Memory: signals via `memory_add`/`memory_search`. Learning: confirmed patterns via `memory_promote`. Knowledge: playbook document via `knowledgebase_upload_document`, patterns via `knowledgebase_search`, playbook in prompt via `context_search`. Artifacts: case files via `artifact_put`. Decision tracing: `conversation_add_message` with reasoning and plan, `track_token_usage`. Sharing: four agents (`tripwire-login`, `-support`, `-device`, `-payments`) plus `tripwire-analyst` share two datapacks. |
| **Best use of shared memory** | The agents build on each other's learning: [docs/TRACES.md](docs/TRACES.md) traces 1 to 3 show a signal or pattern written by one agent changing another agent's decision, with the Meko ids. |
| **Impact (25%)** | 21,560 EUR of takeovers prevented, all 18 attacks stopped, 2.4 to 2.7 steps earlier than the baseline (3.4 to 3.7 steps before the payout), at the cost of 1 false-positive block in 2,000 events. |
| **Technical execution (20%)** | 18 unit tests (`npm test`) and an offline dry run in GitHub Actions; a seeded generator, so every number reproduces (each benchmark run gets its own tag and trusts only its own patterns and signals, so a rerun on the same datapacks is not helped by an earlier run); Meko recall measured against an in-process reference (51/51, 14/14); the live demo is capped by a Durable Object at 5 runs a day, and each signed step is accepted once, so a replayed state cannot spend the free tier; the model proxy needs a token. |
| **Innovation (15%)** | Memory as a security control: the attacker's infrastructure is remembered across channels and across days, and a playbook rule (no SMS after a phone change) is applied because another agent's memory says the phone was changed. |
| **Presentation (10%)** | The live page shows the comparison, the per-victim timeline, the clickable traces and a live run; the video walks through the same. |

Also expected by Theme 03, and met: ~2,000 events with planted takeovers; only risk signals and confirmed patterns saved; a multi-agent system; caught-before-takeover, false-positive and steps-early numbers; at least 3 trace walkthroughs; a baseline comparison.

![Decision traces](docs/img/traces.png)

## Run it yourself

Requirements: Node 22 or newer. No npm dependencies.

```sh
git clone https://github.com/VladimirRadev/tripwire-meko && cd tripwire-meko
npm test                     # 18 tests, offline
node scripts/dry.mjs -v      # baseline versus shared memory, offline (in-process memory)
```

Against Meko (a free Meko Cloud account, no card):

```sh
export MEKO_API_KEY=mko_...           # Meko Cloud > Settings > API keys
node scripts/setup-meko.mjs           # creates the two datapacks, uploads docs/playbook.md, writes data/meko.json
```

Deploy the demo on Cloudflare Workers (free plan):

```sh
# put the datapack ids from data/meko.json into wrangler.jsonc vars SIGNALS_PACK and PATTERNS_PACK
npx wrangler secret put MEKO_API_KEY
npx wrangler secret put ADMIN_TOKEN   # any long random string
npx wrangler deploy
ADMIN_TOKEN=... WORKER_URL=https://<your-worker>.workers.dev node scripts/bench.mjs   # the recorded run, ~8 minutes
```

The benchmark spends about 150 searches of each kind from Meko's free allowance of 500; the live demo is capped at 5 runs a day (`LIVE_RUNS_PER_DAY`).

## Code map

| File | What it does |
|---|---|
| `src/sim.js` | Seeded synthetic bank: 4 fraud rings, benign noise, hard-negative travellers |
| `src/score.js` | Channel scores and the decision rules |
| `src/engine.js` | Detection loop, analyst and chargeback labels, outcome accounting |
| `src/memory-meko.js` | The Meko adapter: signals, patterns, playbook, traces, confirmations |
| `src/memory-local.js` | In-process memory: private (baseline) or shared (reference) |
| `src/mcp.js` | Minimal Meko MCP client over HTTP (JSON-RPC, SSE replies) |
| `src/writer.js` | Case writer: Llama 3.3 70B on Workers AI, template fallback |
| `src/worker.js` | Cloudflare Worker: page, live run, model proxy, daily cap |
| `scripts/bench.mjs` | The recorded run: baseline and Meko, recall, latency |

## Honest limits

- The data is synthetic. The rings, thresholds and delays are stated in [docs/METHODOLOGY.md](docs/METHODOLOGY.md); a real bank would tune them.
- In the baseline a confirmed label reaches only the agent of the channel that decided. That is the point being tested, and it is stated as an assumption.
- Meko's self-learning report marked 34 of the playbook searches as finding little, because the 2.5 KB playbook does not cover every event description; the decisions do not depend on it.
- Postgres inside the context (AMP) is not available on Meko's free plan, so it is not used.
