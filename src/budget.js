// Accepts live step `index` of a run only once and only in order. Without this a client could replay a
// signed state forever and spend the Meko free tier. `storage` is a Durable Object storage (get/put).
export async function advanceStep(storage, runTag, index) {
  const key = `step:${runTag}`
  const next = (await storage.get(key)) ?? 0
  if (index !== next) return false
  await storage.put(key, next + 1)
  return true
}
