# Decision-trace walkthroughs

Four decisions from the recorded run (`public/data/benchmark.json`, run tag `bench`). Each one is a real message in a Meko conversation; the ids are given so it can be opened in Meko. One conversation holds every gated decision on one account, written by whichever channel agent made it. The same decisions can be clicked through on the page [How we measured](https://tripwire.vladimirradev.workers.dev/measured.html) under "Decision traces from Meko". For a trace of your own, play the thief and press "Run it against the real Meko cloud": the receipt shows the conversation and message ids of your robbery.

![Decision traces on the results page](img/traces.png)

## 1. A SIM swap caught at the support desk (day 1, `d1-e0360`)

- **Account** `d1-acct-0214`, the second victim of ring A (SIM swap). Meko conversation `c42384e96c7a246c47d61cbfbb7afff1`, message `a5d06cf8fc95af8fed27f0f43ca1be18`.
- **Minute 487, login agent.** 24 failed logins from the hosting IP 185.220.101.4. Local score 0.41: above the 0.3 gate, so it is saved as a risk signal (`memory_add` into the signals datapack), but below 0.6, so the login is allowed.
- **Minute 494, support agent.** A caller asks to change the phone number to +447700900123 and passes only part of the identity check. On its own the support agent scores this 0.4.
  - `memory_search` returns the login agent's signal `d1-e0355` from 7 minutes earlier: +0.2 for a signal from another channel.
  - `knowledgebase_search` on the patterns datapack finds `PAT-bench-1`, which the analyst agent promoted after ring A's first victim was stopped. Its indicators include the phone number +447700900123: +0.6.
  - Risk 1.0, so the phone change is **blocked** at step 2 of 6.
- **Case note** (Llama 3.3 70B on Workers AI, with the playbook from `context_search`): "Do not send a one-time code by SMS", which comes straight from the playbook's step-up section.
- **Baseline.** The support agent sees 0.4 and allows the change. The attacker now owns the phone number, no agent asks for a code, and the attack is stopped only at step 5, the new payee, by the payments agent.

## 2. Ring B's next victim stopped at the first event (day 1, `d1-e0399`)

- **Account** `d1-acct-0159`. Meko conversation `90ac4d9d9059a9e7a127811d762c533f`, message `49dac130ef2a9987eed30b4b6a6f4b87`.
- Earlier the same day, ring B's first victim `d1-acct-0111` was stopped only at its payout. 60 minutes later the analyst agent read that account's signals from Meko, wrote `PAT-bench-3` with the indicators `ip=91.92.240.17`, `iban=EE382200221020145685` and `device=emu-c41d07`, promoted it with `memory_promote`, and stored the case file with `artifact_put`.
- **Minute 553, login agent.** 30 failed logins on a new account from 91.92.240.17. Local score 0.45. `knowledgebase_search` matches `PAT-bench-3` on the IP: +0.6, risk 1.0, **blocked at step 1 of 5**.
- **Baseline.** The pattern was confirmed only to the payments agent, so the login agent knows nothing; the attack is stopped at step 4.

## 3. Day 2: the ring rotates its IP, the device gives it away (`d2-e0048`)

- **Account** `d2-acct-0082`. Meko conversation `c2fb6b981e614be88e3cdc772ca1ae69`, message `26b24b15aea3780e36a11fdf27259806`.
- Ring B comes back on day 2 from a new IP, 193.32.162.70, which no pattern knows.
- **Minute 43, login agent.** 19 failed logins from that IP: local score 0.38, saved as a signal, allowed.
- **Minute 78, login agent.** A successful login from the same IP on the new device `emu-c41d07`. Local score 0.5, +0.05 for the earlier login signal, and `knowledgebase_search` matches the device against `PAT-bench-3`, written **the day before**: risk 1.0, **blocked at step 2 of 5**.
- This is the memory surviving across days. The signals datapack and the patterns knowledge base persist in Meko between runs; nothing is held in process memory.

## 4. The honest false positive (day 1, `d1-e0737`)

- **Account** `d1-acct-0289`, a real customer. Meko conversation `8ba16aa617971b83ab8554a91a4637d9`, message `3ee8dafc4321bb8d237ea465f14769ac`.
- At minute 849 the customer changes their phone number at support with a partial identity check (signal `d1-e0589`). At minute 1061 they pay 4,711 EUR to a payee added 142 minutes earlier.
- The payments agent scores 0.4, recalls the support signal (+0.2): risk 0.6, a step-up. The playbook rule then applies: the phone number was just changed by support, so an SMS code cannot be trusted, and the step-up becomes a **block**.
- An analyst clears it 60 minutes later; a cleared false positive writes nothing to memory, so it cannot teach the agents a wrong pattern.
- This is the one false-positive block in 2,000 events. The baseline has none, because its payments agent never hears about the phone change; that same blindness is what lets the four baseline takeovers through.
