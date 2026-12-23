// Accepts live step `index` of a run only once and only in order. Without this a client could replay a
// signed state forever and spend the Meko free tier. `storage` is a Durable Object storage (get/put).
export async function advanceStep(storage, runTag, index) {
  const key = `step:${runTag}`
  const next = (await storage.get(key)) ?? 0
  if (index !== next) return false
  await storage.put(key, next + 1)
  return true
}

// Takes one of today's cloud runs, or returns 0. The total limit is there because the searches of the Meko free
// plan do not renew.
export async function takeRun(storage, day, perDay, total) {
  const today = (await storage.get(day)) ?? 0
  const all = (await storage.get('total')) ?? 0
  if (today >= perDay || all >= total) return 0
  await storage.put(day, today + 1)
  await storage.put('total', all + 1)
  return today + 1
}
