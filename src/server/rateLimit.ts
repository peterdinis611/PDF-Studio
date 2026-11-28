import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { NextFunction, Request, Response } from "express";

type Bucket = { count: number; resetAt: number };

/** In-process cache; durable mirror under RATE_LIMIT_DIR (shared across workers on one host). */
const memory = new Map<string, Bucket>();

const STORE_DIR =
  process.env.RATE_LIMIT_DIR?.trim() || path.join(os.tmpdir(), "pdf-studio-rate-limit");

let storeReady = false;

function ensureStore(): void {
  if (storeReady) return;
  try {
    fs.mkdirSync(STORE_DIR, { recursive: true });
    storeReady = true;
  } catch {
    /* fall back to memory-only */
  }
}

function fileFor(key: string): string {
  const hash = createHash("sha256").update(key).digest("hex").slice(0, 40);
  return path.join(STORE_DIR, `${hash}.json`);
}

function readDurable(key: string): Bucket | null {
  ensureStore();
  if (!storeReady) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(fileFor(key), "utf8")) as Bucket;
    if (typeof raw.count === "number" && typeof raw.resetAt === "number") return raw;
  } catch {
    /* miss */
  }
  return null;
}

function writeDurable(key: string, bucket: Bucket): void {
  ensureStore();
  if (!storeReady) return;
  try {
    const tmp = `${fileFor(key)}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(bucket));
    fs.renameSync(tmp, fileFor(key));
  } catch {
    /* best-effort */
  }
}

export type RateLimitOptions = {
  /** Max requests per window. */
  limit: number;
  /** Window length in ms. */
  windowMs: number;
  /** Key suffix so routes don't share one bucket. */
  name: string;
};

function clientKey(req: Request, name: string): string {
  const sid = req.sessionId || "anon";
  const ip = req.ip || req.socket.remoteAddress || "unknown";
  return `${name}:${sid}:${ip}`;
}

function loadBucket(key: string, now: number, windowMs: number): Bucket {
  const mem = memory.get(key);
  const disk = readDurable(key);
  let best: Bucket | null = null;
  for (const candidate of [mem, disk]) {
    if (!candidate || now >= candidate.resetAt) continue;
    if (!best || candidate.count > best.count) best = candidate;
  }
  if (best) return best;
  return { count: 0, resetAt: now + windowMs };
}

/** Fixed-window rate limiter with durable file mirror (survives restart / multi-process on shared disk). */
export function rateLimit(opts: RateLimitOptions) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const key = clientKey(req, opts.name);
    const now = Date.now();
    const bucket = loadBucket(key, now, opts.windowMs);
    if (now >= bucket.resetAt) {
      bucket.count = 0;
      bucket.resetAt = now + opts.windowMs;
    }
    bucket.count += 1;
    memory.set(key, bucket);
    writeDurable(key, bucket);

    res.setHeader("X-RateLimit-Limit", String(opts.limit));
    res.setHeader("X-RateLimit-Remaining", String(Math.max(0, opts.limit - bucket.count)));
    if (bucket.count > opts.limit) {
      res.status(429).json({ error: "Too many requests. Try again shortly." });
      return;
    }
    next();
  };
}

/** Drop stale memory buckets; prune expired durable files occasionally. */
setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of memory) {
    if (now >= bucket.resetAt) memory.delete(key);
  }
  ensureStore();
  if (!storeReady) return;
  try {
    for (const name of fs.readdirSync(STORE_DIR)) {
      if (!name.endsWith(".json")) continue;
      const full = path.join(STORE_DIR, name);
      try {
        const raw = JSON.parse(fs.readFileSync(full, "utf8")) as Bucket;
        if (typeof raw.resetAt === "number" && now >= raw.resetAt) fs.unlinkSync(full);
      } catch {
        /* ignore */
      }
    }
  } catch {
    /* ignore */
  }
}, 60_000).unref?.();
