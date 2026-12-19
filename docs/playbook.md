# Tripwire fraud playbook (synthetic bank)

This playbook is loaded into the knowledge base of the `tripwire-patterns` datapack. The case writer
reads the relevant section before it explains a step-up or a block.

## Account takeover: how it unfolds

An account takeover rarely happens in one step. A typical sequence is:

1. Credential stuffing: a burst of failed logins from hosting or proxy IP addresses.
2. Optional SIM swap: a support call asks to change the phone number and fails part of the identity check.
3. Login from a new device, often an emulator, from a new country.
4. Device binding of that new device.
5. A new payee (a mule account) with a 1 EUR test transfer.
6. A large payout to that payee within the hour.

Each step on its own looks like ordinary customer behaviour. The pattern only shows when the login,
support, device and payments agents share what they saw.

## Risk rules

- An event becomes a risk signal when its own channel score is 0.30 or more. Only risk signals are saved to memory.
- Each other channel with a risk signal on the same account in the last 48 hours adds 0.20.
- Each earlier signal from the same channel adds 0.05, at most twice.
- An IP address, device, caller phone or IBAN that appears in a confirmed attacker pattern adds 0.60.
- Risk 0.60 to 0.84: step-up. Risk 0.85 or more: block.

## Step-up playbook

- Hold the action and ask the customer to confirm in the app on the already registered device.
- Never send a one-time code by SMS if support changed the phone number on the account in the last 48 hours: the code would go to the attacker. Block instead.
- If the customer confirms, record the step-up as passed in the case.

## Block playbook

- Freeze outgoing payments and new payees on the account.
- Open a case for a fraud analyst with every signal and decision trace.
- Contact the customer on the phone number that was on file before any recent change.
- After the analyst confirms the attack, write the attacker infrastructure (IP addresses, device fingerprints, caller phone numbers, mule IBANs) as a confirmed pattern and promote it to collective knowledge.

## Mule account playbook

- A payee IBAN that appears in a confirmed pattern is a mule account. Block any payout to it on any account.
- Report the IBAN to the receiving bank.

## False positives

- Travellers on hotel VPNs with a new phone often look like an attacker at login.
- If an analyst clears a case, nothing is written to the patterns datapack, so a false positive never teaches the agents a wrong pattern.
