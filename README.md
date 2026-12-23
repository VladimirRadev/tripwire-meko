# Tripwire: rob our bank, you will only get one try

**Play it:** https://tripwire.vladimirradev.workers.dev (nothing to install, no key) · **Built for** ContextCon "Remember Everything" (YugabyteDB Meko), Theme 03: fraud · MIT licence

You are the thief. Rosa has 5,366 EUR in her account, and you have four moves: guess the password, call support, add a phone, move the money. You get a few moves in, and then you are stopped. So you try Emil, with the same phone. You are blocked at the first move, because the bank remembers you.

![The first screen: four agents, four moves](docs/img/first.jpg)

The bank has four fraud agents, and each one sees one channel. They share **one memory in Meko**. The wall in the picture is that memory:

- A yellow note is a risk signal that one agent saves (`memory_add`) and every other agent can find (`memory_search`).
- When an analyst confirms the case, the notes become one pattern. Meko promotes it (`memory_promote`), and every agent finds it (`knowledgebase_search`). That pattern is the wanted poster.

![Customer one: the notes of two other agents turn the device agent's 0.45 into a block](docs/img/stopped.jpg)

![The poster: blocked at the first move](docs/img/poster.jpg)

The poster belongs to the visitor and has a link to share. The link contains only a code of the moves, for example `#abc123-gsp-s`. The page replays the robbery from that code, so a poster needs no server. Your browser keeps the code of your own robbery (that is how the bank knows you after a reload), and a cloud run stores the robbery in Meko.

## What is real and what is not

| | |
|---|---|
| **The game** | Runs in your browser without a limit. The scores, the rules, the agents and the Meko adapter are the same files as in the benchmark (`src/score.js`, `src/engine.js`, `src/memory-meko.js`). Only the server is replaced by a small stand-in (`src/meko-local.js`). |
| **"Run it against the real Meko cloud"** | Sends the visitor's own robbery to the real Meko cloud, event by event, and prints every call with its time and the conversation ids. Limited to 5 runs a day for all visitors together, because the searches of the free plan do not renew. After that the page shows a recorded run and says so. |
| **The numbers below** | Two recorded runs against the real Meko cloud, every decision and every id in `public/data/`. |
| **The bank** | Invented. The customers, the events and the thieves are synthetic. The visitor's phone number comes from a range that is reserved for films, the address from a range that is reserved for documentation, and the account number has check digits that cannot exist. |

## Results

2 days of 1,000 synthetic bank events each, with 18 planted robberies by 4 rings and 6 travellers a day who look like thieves. The same agents and the same rules run twice: each agent with a memory of its own, and all with one shared memory in Meko.

| | First run, private | First run, shared | Harder run, private | Harder run, shared |
|---|---:|---:|---:|---:|
| Customers robbed | 4 of 18 | **0 of 18** | 6 of 18 | **0 of 18** |
| Money lost | 21,560 EUR | **0 EUR** | 28,773 EUR | **0 EUR** |
| Steps before the payout at which the thief is stopped, day 1 / day 2 | 1.00 / 1.00 | **3.44 / 3.67** | 1.00 / 1.00 | **3.44 / 3.22** |
| Real customers blocked by mistake | 0 | **1** | 0 | **2** |
| Extra checks shown to real customers | 0 | **7** | 0 | **4** |
| Events the agents had to act on | 181 | **131** | 180 | **132** |

**The harder second day.** In the second run the rings that the bank already knows come back quietly on day 2: no failed logins, new addresses, and a new account for the money. They keep their device, and one ring keeps its phone number. They attack 6 customers. **At the first move, private memory stops 0 of 6 and shared memory stops 6 of 6.** Private memory stops 4 of them later and lets 2 through. A shared memory also makes more mistakes: it blocked 2 real customers in this run and 1 in the first one, private memory none.

**Which part does what.** In the private setup a confirmed case is told only to the agent that decided. If all four private agents hear about every confirmed case, but keep their notes to themselves, the returning thieves are stopped at the first move as well, 6 of 6. But 4 of 18 customers are still robbed in both runs (21,560 EUR and 19,227 EUR), because the first customer of a new ring is saved only by the shared notes. This row is computed offline with `node scripts/dry.mjs`; details in [docs/METHODOLOGY.md](docs/METHODOLOGY.md).

![The harder second day, customer by customer](docs/img/attacks.png)

Quality of Meko in the same runs:

- **Recall:** Meko returned 51 of 51 and 48 of 48 earlier notes, and 14 of 14 and 16 of 16 known facts, compared with an in-process memory that receives the same writes.
- **Latency, median / 95th percentile, second run:** `memory_search` 700 / 1,004 ms, `knowledgebase_search` 868 / 1,120 ms, `memory_add` 381 / 537 ms, `context_search` 1,105 / 1,253 ms, `conversation_add_message` 681 / 1,204 ms.
- **Calls in the second run:** 150 notes and patterns saved, 150 memory searches, 150 knowledge searches, 132 decisions recorded, 18 patterns promoted, 18 case files.
- **What we learned about Meko:** ask the knowledge search for enough results. We first asked for 5. When older patterns of the same ring filled these 5 places, the right one was cut off and a known thief got past the first move. Meko ranks every pattern that contains the asked fact first, so asking for 50 solved it (`PATTERN_LIMIT` in `src/memory-meko.js`).

Every number, except the offline row above, comes from [`public/data/benchmark.json`](public/data/benchmark.json) and [`public/data/benchmark-quiet.json`](public/data/benchmark-quiet.json). How each one is counted: [docs/METHODOLOGY.md](docs/METHODOLOGY.md). The page [`measured.html`](https://tripwire.vladimirradev.workers.dev/measured.html) shows every robbery and every decision.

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


## Judges' guide: each criterion and where to check it

| Criterion | Where to look |
|---|---|
| **Use of Meko (30%)** | Play once and scroll down: the receipt lists every call of your own robbery. Conversations: one per customer case. Memory: `memory_add`, `memory_search`. Learning: `memory_promote` turns a confirmed case into collective knowledge. Knowledge: the uploaded fraud playbook and the patterns, with `knowledgebase_search` and `context_search`. Artifacts: the case file, `artifact_put`. Decision tracing: `conversation_add_message` with score, rule, reasons and plan, and `track_token_usage`. Sharing: four channel agents and one analyst agent on two datapacks. All in [`src/memory-meko.js`](src/memory-meko.js). |
| **Best use of shared memory** | The stop of customer one: the device agent alone would allow the new phone (0.45), and the notes of two other agents make it a block (0.85). The stop of customer two: a pattern that another agent helped to write. Four walkthroughs with Meko ids: [docs/TRACES.md](docs/TRACES.md). |
| **Impact (25%)** | Money and customers in both recorded runs, against the same agents without sharing. The cost is shown too: 1 and 2 real customers blocked by mistake in 2,000 events each. |
| **Technical execution (20%)** | 49 tests (`npm test`). They play every possible order of clicks and check that no order takes the money, that customer two is always blocked, that the page and the benchmark take the same decisions, and that the code of the cloud run gives the browser's result for all 10 robberies. The cloud run is signed, each step is accepted once, and a daily and a total limit protect the free plan; the tests cover all three. |
| **Innovation (15%)** | The judge is the attacker. The memory is felt from the other side: it is the reason why the second try fails. |
| **Presentation (10%)** | One question and four buttons, on a phone, with a keyboard, and with reduced motion. |

## Run it yourself

Requirements: Node 22 or newer. No npm dependencies.

```sh
git clone https://github.com/VladimirRadev/tripwire-meko && cd tripwire-meko
npm test                     # 49 tests, offline
node scripts/dry.mjs -v      # private versus shared memory, offline (add -q for the harder second day)
npm run build && python3 -m http.server -d public 8000   # the game; the cloud button then shows a recorded run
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

One benchmark run spends about 150 of the 1,000 searches of each kind that Meko's free plan allows, and these do not renew. Set `JOURNAL=<file>`, so that a run that stops can go on without spending them twice. A visitor's cloud run spends 4 to 7 of each kind. `LIVE_RUNS_PER_DAY` allows 5 a day and `LIVE_RUNS_TOTAL` 60 in all; after that the page shows a recorded run.

## Code map

| File | What it does |
|---|---|
| `src/sim.js` | Seeded synthetic bank: 4 fraud rings, benign noise, hard-negative travellers |
| `src/game.js` | The thief game: clicks become events, the poster, the share code |
| `src/story.js` | The sentences of the game, every number read from the decision |
| `src/live.js` | A visitor's own robbery against the real Meko cloud |
| `src/meko-local.js` | The stand-in that answers the Meko calls in the browser |
| `src/score.js` | Channel scores and the decision rules |
| `src/engine.js` | Detection loop, analyst and chargeback labels, outcome accounting |
| `src/memory-meko.js` | The Meko adapter: signals, patterns, playbook, traces, confirmations |
| `src/memory-local.js` | In-process memory: private (baseline) or shared (reference) |
| `src/mcp.js` | Minimal Meko MCP client over HTTP (JSON-RPC, SSE replies) |
| `src/writer.js` | Case writer: Llama 3.3 70B on Workers AI, template fallback |
| `src/worker.js`, `src/api.js` | Cloudflare Worker: page, cloud run, model proxy, limits |
| `public/` | The page: `thief.js`, `thief.css`, `art.js` (the drawings), `measured.html` |
| `scripts/bench.mjs` | The recorded run: baseline and Meko, recall, latency |

## Path to production

1. Connect real event streams: each channel agent needs a feed from its own system and the `localScore` rules of that bank.
2. Give each agent its own Meko identity with write access to the signals datapack only. The analyst agent alone writes patterns.
3. Keep the analyst in the loop: a pattern is promoted only after a person confirms the case. A cleared case writes nothing.
4. Add an expiry for patterns: phone numbers and addresses get new owners.
5. Run beside the existing fraud system without blocking anybody, compare, and then switch on step-ups before blocks.

The first users would be the fraud teams of small banks and payment firms, where login, support and payments are watched by different tools.

## Honest limits

- The data is synthetic. The rings, thresholds and delays are stated in [docs/METHODOLOGY.md](docs/METHODOLOGY.md), and a real bank would tune them.
- A thief who changes the phone, the device, the address and the account gets past the poster, and the first move works again. The notes of the four agents still stop them a few moves later, as with customer one.
- In the run without sharing, a confirmed case reaches only the agent that decided. This assumption decides the "0 of 6" above; see "Which part does what".
- In the game the thief always talks the customer into reading out a code. So a step-up slows the thief down and only a block stops them.
- Postgres inside the context is not part of Meko's free cloud plan, so it is not used.
