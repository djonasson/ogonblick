// One Claude call serves both the capture form and the save that follows it: asking again for the
// same text while the first answer is recent returns that answer. Answers contain dates resolved
// against the current time, so an entry is only reused for a short while; a failure is not kept.
function refineOnce(refine, { reuseMs = 2 * 60_000, max = 20, now = Date.now } = {}) {
  const cache = new Map();   // raw text -> { promise of the refined task, time asked }
  return (raw) => {
    const hit = cache.get(raw);
    if (hit && now() - hit.at < reuseMs) return hit.promise;
    if (cache.size >= max) cache.clear();
    const entry = { promise: refine(raw), at: now() };
    entry.promise.catch(() => { if (cache.get(raw) === entry) cache.delete(raw); });
    cache.set(raw, entry);
    return entry.promise;
  };
}

module.exports = { refineOnce };
