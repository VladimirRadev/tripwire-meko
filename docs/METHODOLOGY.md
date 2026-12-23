# Method and assumptions

This page says exactly how the numbers in the README are produced, so a judge can check them or change them.

![The results page](img/top.png)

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

## The quiet second day (`generateDay({ day: 2, quiet: true })`)

In a second recorded run the rings that the bank already knows (A and B) come back quietly on day 2:

- They already have the password, so there is no burst of failed logins. Their robbery has one step less.
- They use new addresses, as in the first run, and also a **new account for the money**, because the bank reported the old one.
- They keep their device, and ring A keeps its phone number.

Ring D is new on day 2, as in the first run, and it behaves as before. The seed is the same, but a shorter robbery uses fewer random numbers, so the victims, the amounts and about half of the other events differ from the normal day 2. Private and shared memory see exactly the same events within one run. The first run and the harder run are two different days and are not compared with each other.

The page counts how many of the 6 returning robberies are stopped **at the first move**, and how many customers are robbed over both days. This scenario was chosen because it is hard for private memory: the payments agent knows only the old account number. A thief who also changes the device and the phone would not be recognised by any pattern, in either setup.

## The thief game (`src/game.js`)

- A visitor's click becomes one or two ordinary events of one channel. `src/engine.js` and `src/score.js` decide exactly as in the benchmark; a test compares the page with the plain engine for every possible order of clicks.
- Two moves have a condition. A new phone can be added only with the password or the customer's phone number. Money moves only from a registered phone.
- The visitor's tactic is `otp_phish`, the tactic of rings B and D: the thief talks the customer into reading out the code. A step-up therefore never stops the visitor, and only a block does.
- Customer one is attacked from 01:10. The analyst confirms the case 60 minutes after the stop. Customer two is attacked at 08:14.
- The amounts, 5,366 EUR and 7,316 EUR, are the payouts of the first two victims in the recorded run without sharing. The names Rosa and Emil are invented.
- "The same clicks without shared memory" is computed in the browser with `LocalMemory({ shared: false })`: the visitor's clicks, then the moves that are left.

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

Assumption to state openly: in the baseline the label reaches only the channel that decided (or payments for a chargeback). A bank might tell all its agents about every confirmed case by other means. We computed that setup too, offline: private notes, but shared posters (`node scripts/dry.mjs`, add `-q` for the harder run).

| Customers robbed of 18 (money) | Private | Posters only | Notes and posters |
|---|---:|---:|---:|
| First run | 4 (21,560 EUR) | 4 (21,560 EUR) | 0 |
| Harder run | 6 (28,773 EUR) | 4 (19,227 EUR) | 0 |
| Harder run: returning robberies stopped at the first move | 0 of 6 | 6 of 6 | 6 of 6 |

So the posters stop the thieves who come back, and the notes save the first customer of every new ring. Meko provides both, and it makes the sharing traceable.

## What counts

- **Caught before takeover:** a block, or a step-up the attacker cannot pass, before the money leaves (a block at the payout itself counts, 0 steps early).
- **Steps early:** total steps of the attack minus the step where it was stopped (0 = stopped at the payout).
- **Money lost:** sum of completed attacker payouts.
- **False-positive blocks:** blocks of legitimate customers. **Customer step-ups:** step-ups shown to legitimate customers.
- **Meko recall:** in the benchmark a second, in-process shared memory receives the same writes. For every search we count how many of the signals and pattern indicators it would return were also returned by Meko.

## Reproduce

```sh
npm test                 # unit tests, offline
node scripts/dry.mjs -v  # baseline versus shared, offline, in-process memory (add -q for the quiet second day)
node scripts/setup-meko.mjs   # creates two datapacks and uploads docs/playbook.md (needs MEKO_API_KEY)
node scripts/bench.mjs   # real run against Meko (needs ADMIN_TOKEN of your deployed Worker for the case writer); writes public/data/benchmark.json
QUIET=1 node scripts/bench.mjs   # the run with the quiet second day; writes public/data/benchmark-quiet.json
```
