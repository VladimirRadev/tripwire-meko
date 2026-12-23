import { MOVES, CUSTOMERS, newHeist, play, reviewCase, missing, encode, decode, withoutSharedMemory } from './engine/game.js'
import { AGENT, NEEDS, NOTE, clock, eur, plain, riskParts, tell } from './engine/story.js'
import { agentSvg, mugshot } from './art.js'

const $ = (id) => document.getElementById(id)
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
const wait = (ms) => new Promise((r) => setTimeout(r, calm ? 0 : ms))
const CHANNEL = { g: 'login', s: 'support', p: 'device', m: 'payments' }
const COLOR = { own: 'var(--own)', shared: 'var(--shared)', known: 'var(--known)' }
const KEY = { own: 'own view', shared: 'shared notes', known: 'the poster' }
const newSeed = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => (b % 36).toString(36)).join('')
const store = { get: () => { try { return localStorage.getItem('thief') } catch { return null } }, set: (v) => { try { localStorage.setItem('thief', v) } catch { /* private window: the bank forgets on reload */ } } }

let h = newHeist(newSeed()), busy = false

// ---- the scene ----
$('windows').innerHTML = Object.entries(MOVES).map(([m, label]) => `<div class="window" data-agent="${CHANNEL[m]}">
  <div class="pane">${agentSvg(CHANNEL[m])}</div><div class="plate">${AGENT[CHANNEL[m]][0].toUpperCase()}${AGENT[CHANNEL[m]].slice(1)}</div>
  <button class="move" data-move="${m}">${label}</button></div>`).join('')

// Turns the eyes of the agents to a place on the page. Without a place they look at the visitor.
function look(target, only) {
  for (const w of document.querySelectorAll('.window')) {
    if (only && w.dataset.agent !== only) continue
    let x = 0, y = 0
    if (target) {
      const a = w.querySelector('.pane').getBoundingClientRect(), b = target.getBoundingClientRect()
      const dx = b.left + b.width / 2 - a.left - a.width / 2, dy = b.top + b.height / 2 - a.top - a.height / 2, n = Math.hypot(dx, dy) || 1
      x = (dx / n) * 4.2; y = (dy / n) * 5
    }
    w.style.setProperty('--lx', `${x.toFixed(1)}px`); w.style.setProperty('--ly', `${y.toFixed(1)}px`)
  }
}

function say([head, more], acts = []) {
  $('line').textContent = head
  $('more').textContent = more ?? ''
  $('acts').replaceChildren(...acts.map(([label, fn, second]) => {
    const b = document.createElement('button')
    b.className = second ? 'go second' : 'go'; b.textContent = label; b.onclick = () => fn(b)
    return b
  }))
}

function showRisk(d) {
  if (!d) return void ($('risk').innerHTML = '')
  const parts = riskParts(d), kinds = [...new Set(parts.map((p) => p.kind))]
  const sum = (k) => parts.filter((p) => p.kind === k).reduce((s, p) => s + p.add, 0)
  // The engine caps a score at 1.00, so the last part is cut there.
  let left = 1
  const cut = kinds.map((k) => { const w = Math.min(left, sum(k)); left -= w; return w })
  $('risk').innerHTML = `<div class="bar" role="img" aria-label="Score ${d.risk.toFixed(2)}">${kinds.map((k, i) => `<i style="--w:${cut[i]};--c:${COLOR[k]}"></i>`).join('')}</div>
    <div class="ticks"><span style="left:60%">0.60 code</span><span style="left:87%">0.85 block</span></div>
    <p class="keys">${kinds.map((k) => `<span class="key"><b style="--c:${COLOR[k]}"></b>+${sum(k).toFixed(2)} ${KEY[k]}</span>`).join('')}</p>`
}

function pin(d) {
  const li = document.createElement('li')
  li.style.setProperty('--tilt', `${[-1.6, 1.1, -0.6, 1.7, -1.2][$('notes').children.length % 5]}deg`)
  li.innerHTML = `<b>${clock(d.t)} ${AGENT[d.channel]}</b>${NOTE[d.type]}<span class="typed">memory_add</span>`
  $('notes').append(li)
  return li
}

const LABEL = { phone: 'Phone', device: 'Device', iban: 'Account', ip: 'Address' }
const ALIAS = { gpm: 'The Fast One', gpsm: 'The Completionist', gsp: 'The Patient Caller', sg: 'The Smooth Caller', sp: 'The Number Thief' }
function posterHtml(r) {
  const [one, two] = r.customers
  const last = two.decisions.at(-1), hits = last?.patternHits.map((x) => x.entity.split('=')[0]) ?? []
  return `<article class="poster" id="poster"><h2>Wanted</h2><p class="alias" style="margin:4px 0 0">${ALIAS[one.moves]}</p>${mugshot(r.thief.seed)}
    ${last ? `<div class="stamp">Blocked ${clock(last.t)}</div>` : ''}
    <dl>${Object.entries(r.poster.facts).map(([k, v]) => `<div class="${hits.includes(k) ? 'hit' : ''}"><dt>${LABEL[k]}</dt><dd class="${v ? '' : 'unseen'}">${esc(v ?? 'not seen yet')}</dd></div>`).join('')}</dl>
    <small>Stopped at move ${one.moves.length}, then at move ${two.moves.length}.</small></article>`
}

function hang(r, drop) {
  $('spot').innerHTML = posterHtml(r)
  $('bank').classList.add('hung')
  $('bank').classList.toggle('drop', drop && !calm)
  look($('poster').querySelector('dl'))
}

function buttons() {
  const c = h.customers[h.at], over = c.stopped || c.gone
  for (const b of document.querySelectorAll('.move')) {
    const m = b.dataset.move, last = over && c.moves.at(-1) === m
    b.disabled = over || c.moves.includes(m)
    b.classList.toggle('caught', last)
    b.classList.toggle('done', c.moves.includes(m) && !last)
  }
}

// ---- playing ----
$('windows').onclick = async (ev) => {
  const m = ev.target.closest('.move')?.dataset.move
  if (!m || busy) return
  const c = h.customers[h.at], lack = missing(m, c.moves)
  if (lack) { showRisk(null); look(null, CHANNEL[m]); return say(NEEDS[lack]) }
  busy = true
  const r = await play(h, m)
  $('bank').classList.add('playing')
  if (innerWidth <= 860) $('bank').scrollIntoView({ behavior: calm ? 'auto' : 'smooth' }) // the answer is above the buttons
  for (const d of r.decisions) {
    const note = pin(d)
    showRisk(d)
    look(note)
    await wait(520)
  }
  print(`${clock(r.decisions[0].t)}  ${MOVES[m]}`, r.calls)
  buttons()
  if (r.stopped) store.set(encode(h))
  const text = tell(r, c, h.at ? h.customers[0].decisions : [])
  if (r.stopped && h.at === 1) { end(text, true); return refocus() }
  say(text, r.stopped ? [['Pick another customer', second]] : [])
  refocus()
  busy = false
}

// A clicked move gets disabled and loses the keyboard focus: hand it to the next thing to press.
const refocus = () => (document.querySelector('#acts button') ?? document.querySelector('.move:not(:disabled)')).focus({ preventScroll: true })

async function second() {
  if (h.at === 0) print(`${clock(h.customers[0].decisions.at(-1).t + 60)}  An analyst confirms the case`, await reviewCase(h))
  busy = false
  $('notes').replaceChildren()
  $('bank').classList.remove('playing')
  $('sign1').textContent = `${clock(CUSTOMERS[1].start)}, the same morning.`
  $('sign2').textContent = `Try ${CUSTOMERS[1].name}.`
  $('sign3').textContent = 'Nobody here knows you. Or do they?'
  showRisk(null); look(null); buttons()
  say([`${CUSTOMERS[1].name} has ${eur(CUSTOMERS[1].eur)} in his account. What is your first move?`, 'You keep the same phone, the same laptop and the same account for the money.'])
  document.querySelector('.move').focus({ preventScroll: true })
}

function end(text, drop) {
  hang(h, drop)
  buttons()
  say(text, [['Share my poster', share], ['Run it against the real Meko cloud', cloud, true], ['Come back as a new thief', restart, true]])
  showRisk(h.customers[1].decisions.at(-1))
  without(h.customers[0].moves)
  busy = false
}

async function share(button) {
  const url = `${location.origin}${location.pathname}#${encode(h)}`
  const text = `I tried to rob a bank whose agents share one memory. With the first customer I was stopped at move ${h.customers[0].moves.length}, with the second at move ${h.customers[1].moves.length}.`
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) return await navigator.share({ text, url })
    await navigator.clipboard.writeText(`${text} ${url}`)
    button.textContent = 'Link copied'
  } catch (err) {
    if (err.name !== 'AbortError') prompt('Copy this link:', url)
  }
}

function restart() {
  store.set('')
  history.replaceState(null, '', location.pathname)
  location.reload()
}

// ---- the receipt ----
function print(title, calls) {
  $('none')?.remove()
  $('receipt').insertAdjacentHTML('beforeend', `<h3>${esc(title)}</h3><ol>${calls.map((c) => `<li><b>${esc(c.name)}</b>${c.ms ? `<i>${c.ms} ms</i>` : ''}<span>${esc(plain(c))}</span></li>`).join('')}</ol>`)
  $('receipt').scrollTop = $('receipt').scrollHeight
}

async function without(moves) {
  const r = await withoutSharedMemory(h.thief.seed, moves)
  $('lost').innerHTML = `<strong>${eur(r.first.eur)} gone</strong>The same four agents and the same rules, but each agent keeps its own notes. Every move passes, and Rosa is robbed. With Emil the thief gets as far as the money before the payments agent knows the account.`
}

function cloud() { $('live').scrollIntoView({ block: 'center' }); $('live').click() }

// ---- below the counter ----
$('how').innerHTML = `
<section class="till"><div><h2>Every step is a call to Meko</h2>
<p>The wall in the picture is a memory in <a href="https://mekodata.ai">Meko</a>. A yellow note is a risk signal that one agent saves. The poster is a confirmed pattern that every agent can search.</p>
<p>In your browser a small stand-in answers the calls, so you can play as often as you want. The agents, the scores and the Meko adapter are the same files that run against the cloud.</p>
<p><button class="go" id="live">Run it against the real Meko cloud</button></p><p id="livestat" aria-live="polite">Your own robbery goes to Meko again, one event at a time. The free plan allows a few of these runs a day for all visitors together.</p></div>
<div class="receipt" id="receipt" tabindex="0" aria-label="Meko calls of your robbery"><h3>MEKO CALLS OF YOUR ROBBERY</h3><p id="none">None yet. Make a move above.</p></div></section>
<section><h2>The same clicks without shared memory</h2><div class="pair"><div class="kept"><strong>0 EUR gone</strong>Four agents, one memory. Each agent reads the notes of the others before it decides.</div><div class="lost" id="lost"></div></div></section>
<section><h2>What each step uses</h2><table class="fn"><thead><tr><th>In the game</th><th>In Meko</th><th>What it does</th></tr></thead><tbody>
<tr><td>An agent looks at the notes</td><td><code>memory_search</code></td><td>Finds the risk signals that any agent saved about this customer.</td></tr>
<tr><td>An agent looks at the posters</td><td><code>knowledgebase_search</code></td><td>Looks for this phone, device, address or account in confirmed attacks.</td></tr>
<tr><td>An agent pins a note</td><td><code>memory_add</code></td><td>Saves the signal. Events with a score under 0.30 are never saved.</td></tr>
<tr><td>The receipt</td><td><code>conversation_add_message</code></td><td>Stores each decision with its score, its rule and its reasons.</td></tr>
<tr><td>The analyst hangs the poster</td><td><code>memory_add</code>, <code>memory_promote</code></td><td>Turns the case into one pattern in the shared knowledge base.</td></tr>
<tr><td>The case file</td><td><code>artifact_put</code></td><td>Keeps the report of the case.</td></tr>
<tr><td>Only on the real cloud</td><td><code>context_search</code>, <code>track_token_usage</code></td><td>Reads the fraud playbook for the case note that a model writes, and counts its tokens. The model never decides.</td></tr></tbody></table></section>
<section><h2>Does it work for more than one thief?</h2><p>We hid 18 robberies in 2,000 synthetic bank events and ran them against the real Meko cloud. With a memory of their own, the four agents lost 4 of 18 customers and 21,560 EUR. With one shared memory they lost none.</p>
<p>Then we made it harder. The known thieves came back without one failed login, from new addresses and with new accounts for the money. At their first move, private memory stopped 0 of 6 and shared memory stopped 6 of 6.</p>
<p>Two things are shared here, the posters and the notes, and each one does its own work. If the agents share only the posters, the returning thieves are stopped at the first move as well, but the first customer of every new ring is still robbed: 4 of 18. Only the notes save the first one.</p>
<p>It has a price: shared memory blocked 1 real customer by mistake in the first run and 2 in the second. <a href="measured.html">See every robbery and every decision.</a></p></section>
<section><h2>How to get past the poster</h2><p>Come back with a new phone, a new device, a new address and a new account. The memory knows only what it has seen, so your first move works again. The notes of the four agents still stop you a few moves later, as they did with Rosa.</p></section>
<footer>Everything here is invented: the bank, the customers and your phone number, which comes from a range that is reserved for films and examples. <a href="https://github.com/VladimirRadev/tripwire-meko">Code and method</a> (MIT). Built for ContextCon by YugabyteDB.</footer>`
const post = async (path, body) => {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const data = await r.json()
  if (data.error) throw Object.assign(new Error(data.error), { status: r.status })
  return data
}
function printStep({ decision: d, calls }) {
  print(`${clock(d.t)}  ${AGENT[d.channel]}: ${d.action.replace('_', '-')}, score ${d.risk.toFixed(2)}`, calls)
  $('receipt').insertAdjacentHTML('beforeend', `<p class="ids">conversation ${esc(d.trace?.conversationId)}<br>message ${esc(d.trace?.messageId)}</p>${d.reasoning ? `<p class="case"><b>${d.llm ? 'Case note by the model' : 'Case note'}:</b> ${esc(d.reasoning)}</p>` : ''}`)
  $('receipt').scrollTop = $('receipt').scrollHeight
}
const total = (steps) => { const calls = steps.flatMap((s) => s.calls); return `${calls.length} calls to the Meko cloud, ${(calls.reduce((s, c) => s + c.ms, 0) / 1000).toFixed(1)} seconds of waiting for answers.` }

$('live').onclick = async () => {
  const stat = (t) => { $('livestat').textContent = t }
  if (!h.customers[1].stopped) return stat('Rob the bank first. Then your own robbery can go to the real cloud.')
  $('live').disabled = true
  const mine = h.customers.flatMap((c) => c.decisions), steps = []
  try {
    let r = await post('api/live/start', { code: encode(h) })
    $('receipt').innerHTML = `<h3>REAL MEKO CLOUD, RUN ${esc(r.runTag)}</h3>`
    for (;;) {
      stat(`Event ${steps.length + 1} goes to the Meko cloud.`)
      r = await post('api/live/step', { carry: r.carry, sig: r.sig })
      if (r.done) break
      if (!r.decision) continue // the thief was already stopped
      steps.push(r)
      printStep(r)
    }
    const same = steps.length === mine.length && steps.every(({ decision: d }, i) => d.action === mine[i].action && d.risk === mine[i].risk)
    stat(`Done: ${total(steps)} ${same ? 'Every score and every decision is the same as in your browser.' : 'The cloud did not take the same decisions as your browser. The receipt shows what it found.'}`)
  } catch (err) {
    // No run left today, or the cloud does not answer: show a real run that was recorded earlier, and say so.
    const run = await fetch('data/cloud-run.json').then((r) => r.json()).catch(() => null)
    const why = err.status === 429 ? err.message : 'The cloud run does not answer now.'
    if (!run) return stat(why)
    $('receipt').innerHTML = `<h3>RECORDED RUN ${esc(run.runTag)}, ${esc(run.recordedAt.slice(0, 10))}</h3>`
    run.steps.forEach(printStep)
    stat(`${why} The receipt now shows a recorded run of another thief on the real cloud: ${total(run.steps)}`)
  } finally { $('live').disabled = false }
}

// Only a share code counts; "#how" is the link in the header.
const shareCode = () => (/^[a-z0-9]{6}-/.test(location.hash.slice(1)) ? location.hash.slice(1) : '')
addEventListener('hashchange', () => { if (shareCode()) location.reload() })

// ---- opening: a shared poster, a thief who comes back, or a new one ----
const mine = store.get(), code = shareCode(), linked = await decode(code)
const opened = linked?.customers[1].stopped ? linked : await decode(mine) // a link shows a finished robbery or nothing
if (opened) {
  const own = opened !== linked || code === mine
  if (own) h = opened
  buttons()
  print(own ? 'All calls so far' : 'All calls of the robbery on the poster', opened.calls)
  $('receipt').scrollTop = 0
  if (opened.customers[1].stopped) {
    hang(opened, false)
    if (own) {
      $('sign1').textContent = 'You again.'; $('sign2').textContent = 'We know you.'; $('sign3').textContent = 'The bank did not forget you.'
      const c = h.customers[1]
      end(tell({ move: c.moves.at(-1), decisions: c.decisions, stopped: true }, c, h.customers[0].decisions), false)
    } else {
      $('sign1').textContent = 'This thief came to our bank.'; $('sign2').textContent = 'Can you do better?'; $('sign3').textContent = 'You will only get one try.'
      say([`Rosa: stopped at move ${opened.customers[0].moves.length}. Emil: stopped at move ${opened.customers[1].moves.length}.`, 'The bank remembered what stands on the poster. Now it is your turn.'], [['Rob the bank yourself', () => { history.replaceState(null, '', location.pathname); location.reload() }]])
      for (const b of document.querySelectorAll('.move')) b.disabled = true
    }
  } else if (own) second()
}
without(h.customers[0].stopped ? h.customers[0].moves : 'gsp')
