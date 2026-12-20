# Method and assumptions

This page says exactly how the numbers in the README are produced, so a judge can check them or change them.

## The synthetic bank (`src/sim.js`)

- Each day is 1,000 events over 24 hours for 320 accounts. The generator is seeded (`seed = 1000 + day`), so every run of the same day is identical.
- Four channels produce events: `login` (failed-login bursts, successful logins), `support` (phone, password and address changes), `device` (new device binds) and `payments` (new payees, payouts).
- **Attacks.** Four fraud rings with their own infrastructure (IP addresses, an emulator device id, a mule IBAN):
  - Ring A uses a SIM swap: support changes the victim's phone number, so a later SMS step-up reaches the attacker.
  - Rings B and D phish the one-time code, so any step-up is defeated.
  - Ring C is a plain account takeover; a step-up stops it.
  - Day 1: rings A, B and C, 3 victims each. Day 2: rings A and B come back with rotated IP addresses (their device and IBAN stay), and ring D appears, 3 victims each.
- A takeover has 5 or 6 steps: failed-login burst, (SIM swap only) phone change at support, login from a hosting IP on a new device in a new country, emulator device bind, new payee with a 1 EUR test transfer, payout of 2,000 to 9,000 EUR.
- **Hard negatives.** Six travellers per day log in from a hotel VPN on a new phone, add a payee and pay out. They look like an attack to any single channel.

## The agents (`src/score.js`, `src/engine.js`)

- Each channel agent scores only its own event (`localScore`, between 0 and 0.5).
- An event with a local score of at least **0.3** (the gate) is a risk signal. Only gated events search memory, are written to memory and get a trace. Events below the gate are allowed without any memory call.
- The risk of a gated event is its local score plus:
  - **+0.2** for each *other* channel with a signal on the same account in the last 48 hours;
  - **+0.05** for each earlier signal from the same channel (at most 2);
  - **+0.6** if one of the event's entities (IP, device, phone, IBAN) is in a confirmed attack pattern.
- Decisions: risk below 0.6 is allowed; 0.6 to 0.85 gets a step-up (confirm in the app); 0.85 or more is blocked. A step-up becomes a block when support changed the phone number on this account, because an SMS code can no longer be trusted (this rule is in the uploaded playbook).
- The rules are deterministic. The LLM never decides; it only writes the reasoning and the plan for step-ups and blocks.

## Labels: how the agents learn

- An analyst confirms a stopped attack **60 minutes** after the stop. The confirmation goes to the channel that stopped it.
- A completed takeover becomes a chargeback **180 minutes** after the payout. The confirmation goes to the payments agent.
- A false-positive block is cleared by the analyst; nothing is written to memory.
- A confirmation becomes a pattern with the attack's entities as indicators.

## Baseline versus shared memory

| | Baseline (private) | Tripwire (Meko) |
|---|---|---|
| Signals an agent can recall | only its own channel's | all four channels' (Meko `memory_search` over the signals datapack) |
| Confirmed patterns an agent can match | only those confirmed to its own channel | all (Meko `knowledgebase_search` over the patterns datapack after `memory_promote`) |
| Rules, thresholds, events | identical | identical |

Assumption to state openly: in the baseline the label reaches only the channel that decided (or payments for a chargeback). A real bank might broadcast labels by other means; Tripwire's point is that Meko makes that sharing automatic and traceable.

## What counts

- **Caught before takeover:** a block, or a step-up the attacker cannot pass, before the money leaves (a block at the payout itself counts, 0 steps early).
- **Steps early:** total steps of the attack minus the step where it was stopped (0 = stopped at the payout).
- **Money lost:** sum of completed attacker payouts.
- **False-positive blocks:** blocks of legitimate customers. **Customer step-ups:** step-ups shown to legitimate customers.
- **Meko recall:** in the benchmark a second, in-process shared memory receives the same writes. For every search we count how many of the signals and pattern indicators it would return were also returned by Meko.

## Reproduce

```sh
npm test                 # unit tests, offline
node scripts/dry.mjs -v  # baseline versus shared, offline, in-process memory
node scripts/setup-meko.mjs   # creates two datapacks and uploads docs/playbook.md (needs MEKO_API_KEY)
node scripts/bench.mjs   # real run against Meko (needs ADMIN_TOKEN of your deployed Worker for the case writer); writes public/data/benchmark.json
```
