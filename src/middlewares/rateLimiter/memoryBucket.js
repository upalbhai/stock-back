const buckets = new Map();

function consumeMemoryToken(key, config) {
  const capacity = config.capacity;
  const refillRate = config.refillRate;
  const refillIntervalMs = config.refillIntervalMs;
  const now = Date.now();

  let bucket = buckets.get(key);
  if (!bucket) {
    bucket = { tokens: capacity, updatedAt: now };
  } else if (refillRate > 0 && refillIntervalMs > 0) {
    const elapsed = now - bucket.updatedAt;
    if (elapsed > 0) {
      bucket.tokens = Math.min(capacity, bucket.tokens + (elapsed / refillIntervalMs) * refillRate);
      bucket.updatedAt = now;
    }
  }

  if (bucket.tokens >= 1) {
    bucket.tokens -= 1;
    buckets.set(key, bucket);
    pruneBuckets();
    return {
      allowed: true,
      remaining: Math.floor(bucket.tokens),
      retryAfterMs: 0,
      limit: capacity,
    };
  }

  const deficit = 1 - bucket.tokens;
  const retryAfterMs = refillRate > 0
    ? Math.ceil((deficit / refillRate) * refillIntervalMs)
    : refillIntervalMs;
  buckets.set(key, bucket);
  pruneBuckets();
  return {
    allowed: false,
    remaining: 0,
    retryAfterMs,
    limit: capacity,
  };
}

function pruneBuckets() {
  if (buckets.size <= 10000) return;
  const extra = buckets.size - 9000;
  const keys = buckets.keys();
  for (let i = 0; i < extra; i += 1) {
    const next = keys.next();
    if (next.done) break;
    buckets.delete(next.value);
  }
}

export { consumeMemoryToken };
