// The drawings: four agents whose eyes can move, and a sketch of the thief made from their seed.
import { rng } from './engine/sim.js'

const eyes = (x1, x2, y, r = 8) => [x1, x2].map((x) => `<ellipse cx="${x}" cy="${y}" rx="${r}" ry="${r + 1}" fill="#fffaf0"/>`).join('') +
  `<g class="pupil">${[x1, x2].map((x) => `<circle cx="${x}" cy="${y}" r="4" fill="#1c140d"/>`).join('')}</g>`

const AGENTS = {
  login: `<path d="M22 132c2-30 26-38 58-38s56 8 58 38z" fill="#2c4a66"/><path d="M62 96l18 24 18-24-6-8H68z" fill="#f5ebd3"/><path d="M80 112l-7 8 7 12 7-12z" fill="#c4261d"/>
    <path d="M52 44c0-22 12-32 28-32s28 10 28 32v18c0 20-13 34-28 34S52 82 52 62z" fill="#e6b48a"/><path d="M50 46c-2-26 12-38 30-38s32 12 30 38l-6-12H56z" fill="#5a3a20"/>
    ${eyes(68, 92, 57)}<g fill="none" stroke="#1c140d" stroke-width="2.5"><circle cx="68" cy="57" r="12"/><circle cx="92" cy="57" r="12"/><path d="M80 57h0"/></g>
    <path d="M42 41c18-13 58-13 76 0l3 8c-22-9-60-9-82 0z" fill="#2f7a55"/><path d="M71 81h18" stroke="#8a4b34" stroke-width="3" stroke-linecap="round"/>`,
  support: `<path d="M20 132c2-28 26-36 60-36s58 8 60 36z" fill="#b5533c"/><g fill="#2b1a12"><circle cx="50" cy="42" r="19"/><circle cx="110" cy="42" r="19"/><circle cx="62" cy="24" r="19"/><circle cx="98" cy="24" r="19"/><circle cx="80" cy="18" r="19"/><circle cx="46" cy="64" r="15"/><circle cx="114" cy="64" r="15"/></g>
    <path d="M52 52c0-18 12-26 28-26s28 8 28 26v10c0 22-12 36-28 36S52 84 52 62z" fill="#8d5a3b"/>${eyes(68, 92, 58)}
    <path d="M46 62C40 12 120 12 114 62" fill="none" stroke="#d9dfe2" stroke-width="6"/><rect x="39" y="54" width="14" height="25" rx="6" fill="#d9dfe2"/><rect x="107" y="54" width="14" height="25" rx="6" fill="#d9dfe2"/><path d="M46 78c2 14 14 17 25 14" fill="none" stroke="#d9dfe2" stroke-width="4"/><circle cx="72" cy="91" r="5" fill="#d9dfe2"/>
    <path d="M73 80c5 4 11 4 16 0" stroke="#4c2517" stroke-width="3" fill="none" stroke-linecap="round"/>`,
  device: `<path d="M16 132c2-30 26-38 64-38s62 8 64 38z" fill="#6c7f3c"/><path d="M60 94h40l-8 18H68z" fill="#f5ebd3"/>
    <path d="M46 42c0-22 14-32 34-32s34 10 34 32v28c0 16-14 28-34 28S46 86 46 70z" fill="#f0c7a0"/><path d="M46 46c-6 0-8 6-7 13s4 11 8 11zM114 46c6 0 8 6 7 13s-4 11-8 11z" fill="#dda97c"/>
    ${eyes(67, 94, 52)}<circle cx="94" cy="52" r="15" fill="none" stroke="#e0ae4c" stroke-width="4"/><path d="M108 59l18 34" stroke="#e0ae4c" stroke-width="3"/>
    <path d="M80 72c-8-7-24-3-28 9 10-3 20 0 28-3 8 3 18 0 28 3-4-12-20-16-28-9z" fill="#8b8f93"/><path d="M58 36c5-4 12-4 17-1M87 33c5-3 11-2 15 2" stroke="#8b8f93" stroke-width="4" fill="none" stroke-linecap="round"/>`,
  payments: `<path d="M22 132c2-28 26-37 58-37s56 9 58 37z" fill="#5b3a63"/><path d="M58 97c10 14 34 14 44 0l-4 24H62z" fill="#f5ebd3"/><circle cx="80" cy="15" r="14" fill="#c9742a"/>
    <path d="M48 56c-4-28 12-38 32-38s36 10 32 38c0 8 2 18 4 24H44c2-6 4-16 4-24z" fill="#c9742a"/><path d="M54 50c4-12 14-16 26-16s22 4 26 16v14c0 20-12 34-26 34S54 84 54 64z" fill="#f4d3b6"/>
    ${eyes(68, 92, 59)}<path d="M54 53l25 1-2 13c-6 4-18 3-20-3zM106 53l-25 1 2 13c6 4 18 3 20-3z" fill="none" stroke="#8f1d17" stroke-width="3.5" stroke-linejoin="round"/>
    <path d="M71 83c4-3 7-2 9 0 2-2 5-3 9 0-5 5-13 5-18 0z" fill="#b9322a"/>`,
}
export const agentSvg = (kind) => `<svg viewBox="0 0 160 130" aria-hidden="true">${AGENTS[kind]}</svg>`

const HATS = [
  '<path d="M44 52c0-28 14-38 35-38s35 10 35 38z" fill="#241c15"/><path d="M40 46h78v13H40z" fill="#4a3a2a"/>',
  '<path d="M52 44c2-24 8-32 27-32s25 8 27 32z" fill="#241c15"/><path d="M26 45c24 8 82 8 106 0-2 12-24 16-53 16s-51-4-53-16z" fill="#241c15"/><path d="M52 40c14 5 40 5 54 0" stroke="#c4261d" stroke-width="6" fill="none"/>',
  '<path d="M34 128c-6-70 6-116 45-116s51 46 45 116l-16-6c6-44 2-78-29-78s-35 34-29 78z" fill="#4a3a2a"/>',
  '<path d="M46 56c-6-22 2-36 14-36 2-10 18-12 24-5 14-4 34 12 28 41l-8-14c-18 4-38-2-46-2z" fill="#241c15"/>',
]
const EYES = [
  '<path d="M44 62c12-8 24-7 35-3 11-4 23-5 35 3 0 14-10 17-20 15-7-1-11-6-15-6s-8 5-15 6c-10 2-20-1-20-15z" fill="#241c15"/><circle cx="64" cy="66" r="4" fill="#efe0bd"/><circle cx="94" cy="66" r="4" fill="#efe0bd"/>',
  '<path d="M46 58h28v10c-2 9-24 9-28 0zM84 58h28v10c-4 9-26 9-28 0zM74 60h10" fill="#241c15" stroke="#241c15" stroke-width="3"/>',
  '<g stroke="#241c15" stroke-width="3.5" fill="none" stroke-linecap="round"><path d="M52 58l20 5M106 58l-20 5M56 69h14M88 69h14"/></g><circle cx="65" cy="69" r="3.5" fill="#241c15"/><circle cx="93" cy="69" r="3.5" fill="#241c15"/>',
]
const MOUTHS = [
  '<path d="M66 100c8 5 18 4 26-4" stroke="#241c15" stroke-width="3.5" fill="none" stroke-linecap="round"/>',
  '<path d="M79 90c-9-6-22-2-27 7 10-2 18 1 27-2 9 3 17 0 27 2-5-9-18-13-27-7z" fill="#241c15"/><path d="M71 105h16" stroke="#241c15" stroke-width="3" stroke-linecap="round"/>',
  '<path d="M68 101h22" stroke="#241c15" stroke-width="3.5" stroke-linecap="round"/><path d="M52 92c2 20 14 30 27 30s25-10 27-30" stroke="#241c15" stroke-width="6" stroke-dasharray="1.5 5" fill="none"/>',
]
export function mugshot(seed) {
  const r = rng([...seed].reduce((n, c) => n * 31 + c.charCodeAt(0), 7))
  const pick = (xs) => xs[Math.floor(r() * xs.length)]
  const lines = [18, 46, 74, 102].map((y, i) => `<path d="M0 ${y}h158" stroke="#b99f66" stroke-width="1.5"/><text x="4" y="${y - 3}" font-size="11" fill="#8a7342" font-family="Typed">${190 - i * 10}</text>`).join('')
  return `<svg viewBox="0 0 158 128" role="img" aria-label="Sketch of the thief">${lines}<path d="M20 128c4-18 24-24 59-24s55 6 59 24z" fill="#241c15"/><path d="M46 58c0-24 12-36 33-36s33 12 33 36v18c0 24-15 42-33 42S46 100 46 76z" fill="#efe0bd" stroke="#241c15" stroke-width="3.5"/><path d="M79 72c-3 8-6 12-1 14" stroke="#241c15" stroke-width="3" fill="none" stroke-linecap="round"/>${pick(EYES)}${pick(MOUTHS)}${pick(HATS)}</svg>`
}
