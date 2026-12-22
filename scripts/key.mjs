// Reads the Meko API key from MEKO_API_KEY or from a local JSON file outside the repository.
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
export function mekoKey() {
  if (process.env.MEKO_API_KEY) return process.env.MEKO_API_KEY
  const file = process.env.MEKO_KEY_FILE ?? `${homedir()}/.config/hackathons/meko.json`
  return JSON.parse(readFileSync(file, 'utf8')).api_key
}
