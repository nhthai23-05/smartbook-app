import "server-only";
import { createClient } from "redis";

type Bucket = { count: number; resetAt: number };
export type RateLimitResult = { allowed: boolean; remaining: number; retryAfter: number };

/** Longest wait for Redis before a request falls back to the in-process counter. */
const REDIS_TIMEOUT_MS = 500;

const buckets = new Map<string, Bucket>();

function prune(now: number) {
  if (buckets.size < 5_000) return;
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}

function memoryLimit(key: string, limit: number, windowMs: number): RateLimitResult {
  const now = Date.now();
  prune(now);

  const current = buckets.get(key);
  if (!current || current.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, remaining: limit - 1, retryAfter: 0 };
  }

  if (current.count >= limit) {
    return {
      allowed: false,
      remaining: 0,
      retryAfter: Math.max(1, Math.ceil((current.resetAt - now) / 1000)),
    };
  }

  current.count += 1;
  return { allowed: true, remaining: limit - current.count, retryAfter: 0 };
}

// KEYS[1] = counter key, ARGV[1] = window in ms. Fixed window: the first hit starts the clock.
const HIT = `
local count = redis.call('INCR', KEYS[1])
local ttl = redis.call('PTTL', KEYS[1])
if count == 1 or ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return {count, ttl}
`;

function makeClient(url: string) {
  return createClient({
    url,
    socket: { connectTimeout: 3000, reconnectStrategy: (retries) => Math.min(retries * 100, 1000) },
  });
}

type RedisClient = ReturnType<typeof makeClient>;

const shared = globalThis as typeof globalThis & { __smartbookRateLimitRedis?: Promise<RedisClient> };

function redisClient(url: string) {
  shared.__smartbookRateLimitRedis ??= (async () => {
    const client = makeClient(url);
    client.on("error", (error) => console.error("[rate-limit] redis connection:", error.message));
    await client.connect();
    return client;
  })().catch((error) => {
    shared.__smartbookRateLimitRedis = undefined;
    throw error;
  });
  return shared.__smartbookRateLimitRedis;
}

async function redisLimit(url: string, key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
  const client = await redisClient(url);
  const reply = (await client.eval(HIT, { keys: [`rl:${key}`], arguments: [String(windowMs)] })) as [number, number];
  const [count, ttl] = reply;
  if (count > limit) {
    return { allowed: false, remaining: 0, retryAfter: Math.max(1, Math.ceil(ttl / 1000)) };
  }
  return { allowed: true, remaining: limit - count, retryAfter: 0 };
}

/**
 * Counts a request against `key`. With REDIS_URL the counter is shared by every server instance;
 * without it (development, tests) or when Redis does not answer in time, the in-process counter is
 * used so a Redis outage never blocks sign-in or booking.
 */
export async function rateLimit(key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
  const url = process.env.REDIS_URL;
  if (!url) return memoryLimit(key, limit, windowMs);
  try {
    return await Promise.race([
      redisLimit(url, key, limit, windowMs),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("redis_timeout")), REDIS_TIMEOUT_MS)),
    ]);
  } catch (error) {
    console.error("[rate-limit] falling back to memory:", error instanceof Error ? error.message : error);
    return memoryLimit(key, limit, windowMs);
  }
}
