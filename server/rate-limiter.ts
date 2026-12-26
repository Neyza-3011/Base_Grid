import { Request, Response, NextFunction } from "express";
import Redis from "ioredis";
import { config } from "./config";
import crypto from "crypto";
import { asyncHandler } from "./async-handler";
import { getRuntimeMode } from "./runtime-mode";

export interface RateLimiterConfig {
  points: number;
  duration: number; // in seconds
  keyPrefix?: string;
  errorMessage?: string;
  failClosed?: boolean; // Default to true for critical endpoints
}

export class RateLimiter {
  private redisClient: Redis | null = null;
  private localFallback = new Map<string, { count: number; expiresAt: number }>();
  private localFallbackOperations = 0;

  /** Remove expired development/test counters periodically to bound stale-key memory growth. */
  private pruneExpiredLocalFallback(now: number): void {
    this.localFallbackOperations += 1;
    if (this.localFallbackOperations % 100 !== 0) return;
    for (const [key, entry] of this.localFallback) {
      if (entry.expiresAt <= now) this.localFallback.delete(key);
    }
  }

  constructor(customRedisClient?: Redis | null) {
    if (customRedisClient !== undefined) {
      this.redisClient = customRedisClient;
      return;
    }
    if (config.REDIS_URL || config.REDIS_HOST !== "127.0.0.1") {
      const options = {
        lazyConnect: false,
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
      };
      if (config.REDIS_URL) {
        this.redisClient = new Redis(config.REDIS_URL, options);
      } else {
        this.redisClient = new Redis({
          host: config.REDIS_HOST,
          port: config.REDIS_PORT,
          ...options,
        });
      }
      this.redisClient.on?.("error", (err: any) => {
        console.error("[RedisRateLimiterError] Unexpected error on Redis connection:", err?.message || err);
      });
    } else {
      const mode = getRuntimeMode();
      if (mode === "production") {
        throw new Error("CRITICAL SECURITY ERROR: Distributed Rate Limiting requires REDIS_URL in production.");
      }
    }
  }

  private getClientIp(req: Request): string {
    return req.ip || req.socket.remoteAddress || "unknown";
  }

  public middleware(configOpts: RateLimiterConfig, keyGenerator?: (req: Request) => string) {
    const { points, duration, failClosed = true } = configOpts;

    return asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
      // Bypass rate limiting in test environment by default to avoid breaking existing test suites,
      // unless specifically testing the rate limiter (signaled by a custom header).
      const isTestEnv = getRuntimeMode() === "test";
      if (isTestEnv && req.headers["x-test-ratelimit"] !== "enable") {
        return next();
      }

      let key = keyGenerator ? keyGenerator(req) : this.getClientIp(req);
      if (configOpts.keyPrefix) {
        key = `${configOpts.keyPrefix}:${key}`;
      }
      key = `ratelimit:${key}`;

      try {
        if (this.redisClient && this.redisClient.status === "ready") {
          const luaScript = `
            local current = redis.call("INCR", KEYS[1])
            if current == 1 then
              redis.call("EXPIRE", KEYS[1], ARGV[1])
            end
            local ttl = redis.call("TTL", KEYS[1])
            -- Repair counters created without an expiry instead of leaving them
            -- permanently rate-limited after the current window should have elapsed.
            if ttl < 0 then
              redis.call("EXPIRE", KEYS[1], ARGV[1])
              ttl = tonumber(ARGV[1])
            end
            return {current, ttl}
          `;
          const result = (await this.redisClient.eval(luaScript, 1, key, duration)) as [number, number];
          const current = result[0];
          let ttl = result[1];
          if (ttl < 0) ttl = duration;

          res.setHeader("X-RateLimit-Limit", String(points));
          res.setHeader("X-RateLimit-Remaining", String(Math.max(0, points - current)));

          if (current > points) {
            res.setHeader("Retry-After", String(ttl));
            res.status(429).json({
              detail: configOpts.errorMessage || "Troppe richieste. Riprova più tardi.",
            });
            return;
          }
          return next();
        }

        // Redis is unavailable (not configured, null, or status !== 'ready')
        const mode = getRuntimeMode();
        if (mode === "production") {
          if (failClosed) {
            res.status(503).json({ detail: "Servizio temporaneamente non disponibile (RL-1)." });
            return;
          }
          // True fail-open: call next() without applying memory rate limit
          return next();
        }

        // Memory fallback exclusively for development and testing
        const now = Date.now();
        this.pruneExpiredLocalFallback(now);
        let entry = this.localFallback.get(key);
        if (!entry || entry.expiresAt <= now) {
          entry = { count: 0, expiresAt: now + duration * 1000 };
        }
        entry.count++;
        this.localFallback.set(key, entry);

        res.setHeader("X-RateLimit-Limit", String(points));
        res.setHeader("X-RateLimit-Remaining", String(Math.max(0, points - entry.count)));

        if (entry.count > points) {
          const ttl = Math.ceil((entry.expiresAt - now) / 1000);
          res.setHeader("Retry-After", String(ttl));
          res.status(429).json({
            detail: configOpts.errorMessage || "Troppe richieste. Riprova più tardi.",
          });
          return;
        }
        return next();
      } catch (err) {
        const mode = getRuntimeMode();
        if (mode === "production") {
          if (failClosed) {
            res.status(503).json({ detail: "Servizio temporaneamente non disponibile (RL-2)." });
            return;
          }
          return next();
        }
        if (failClosed) {
          res.status(503).json({ detail: "Servizio temporaneamente non disponibile (RL-2)." });
          return;
        }
        return next();
      }
    });
  }
  public async reset(): Promise<void> {
    this.localFallback.clear();
    if (this.redisClient && (this.redisClient.status === "ready" || this.redisClient.status === "connect")) {
      try {
        let cursor = "0";
        do {
          const res = (await this.redisClient.scan(cursor, "MATCH", "ratelimit:*", "COUNT", 100)) as [string, string[]];
          cursor = res[0];
          const keys = res[1];
          if (keys && keys.length > 0) {
            await this.redisClient.del(...keys);
          }
        } while (cursor !== "0");
      } catch {}
    }
  }

  public async ping(timeoutMs = 2000): Promise<boolean> {
    if (!this.redisClient) {
      return true;
    }
    try {
      let timer: NodeJS.Timeout | null = null;
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("RateLimiter Redis ping timed out")), timeoutMs);
      });

      const executePing = async (): Promise<boolean> => {
        if (this.redisClient!.status === "wait") {
          await this.redisClient!.connect().catch(() => {});
        }
        const res = await this.redisClient!.ping();
        return res === "PONG";
      };

      try {
        const res = await Promise.race([executePing(), timeoutPromise]);
        return res;
      } finally {
        if (timer) clearTimeout(timer);
      }
    } catch (err) {
      console.error("[RateLimiterRedisPingError]", {
        name: err instanceof Error ? err.name : typeof err,
        message: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  }

  public async getRedisClient(): Promise<Redis | null> {
    if (this.redisClient) {
      try {
        if (this.redisClient.status === "wait") {
          await this.redisClient.connect().catch(() => {});
        }
      } catch (err) {}
    }
    return this.redisClient;
  }

  public async close(): Promise<void> {
    if (this.redisClient) {
      try {
        if (this.redisClient.status === "ready" || this.redisClient.status === "connect") {
          await this.redisClient.quit().catch(() => {
            try {
              this.redisClient?.disconnect();
            } catch {}
          });
        } else {
          this.redisClient.disconnect();
        }
      } catch {
        try {
          this.redisClient.disconnect();
        } catch {}
      }
    }
  }
}

export const rateLimiter = new RateLimiter();

// Optional helper class for distributed testing in the same process
export class TestRateLimiter extends RateLimiter {}

export function getEmailHashKey(req: Request): string {
  const email = req.body?.email;
  if (!email || typeof email !== "string") {
    return rateLimiter["getClientIp"](req);
  }
  const normalized = email.toLowerCase().trim();
  // Hash email to avoid leaking PII in Redis keys
  return crypto.createHash("sha256").update(normalized).digest("hex");
}

export const loginLimiter = rateLimiter.middleware({
  points: 10,
  duration: 15 * 60, // 15 minutes
  keyPrefix: "rl:login",
  errorMessage: "Troppi tentativi di accesso. Riprova tra 15 minuti.",
});

export const loginAccountLimiter = rateLimiter.middleware({
  points: 10,
  duration: 15 * 60, // 15 minutes per account
  keyPrefix: "rl:login:acct",
  errorMessage: "Troppi tentativi di accesso per questo account. Riprova tra 15 minuti.",
}, getEmailHashKey);

export const registerLimiter = rateLimiter.middleware({
  points: 5,
  duration: 60 * 60, // 1 hour
  keyPrefix: "rl:register",
  errorMessage: "Troppe registrazioni da questo IP. Riprova più tardi.",
});

export const refreshLimiter = rateLimiter.middleware({
  points: 20,
  duration: 60, // 1 minute
  keyPrefix: "rl:refresh",
  errorMessage: "Troppi tentativi di refresh. Riprova tra un minuto.",
  failClosed: true, // MUST fail closed for security (refresh is sensitive and tokenStore is already fail-closed)
});

export const verifyEmailLimiter = rateLimiter.middleware({
  points: 10,
  duration: 15 * 60, // 10 attempts per 15 minutes per IP
  keyPrefix: "rl:verify-email",
  errorMessage: "Troppi tentativi di verifica email. Riprova più tardi.",
});

export const resendVerificationLimiter = rateLimiter.middleware({
  points: 3,
  duration: 60 * 60, // 3 resend requests per hour per IP
  keyPrefix: "rl:resend-verification",
  errorMessage: "Troppe richieste di reinvio email. Riprova più tardi.",
});

export const resendVerificationAccountLimiter = rateLimiter.middleware({
  points: 3,
  duration: 60 * 60, // 3 resend requests per hour per normalized account email
  keyPrefix: "rl:resend-verification:acct",
  errorMessage: "Troppe richieste di reinvio email per questo account. Riprova più tardi.",
}, getEmailHashKey);

export const forgotPasswordLimiter = rateLimiter.middleware({
  points: 3,
  duration: 60 * 60, // 1 hour
  keyPrefix: "rl:forgot-password",
  errorMessage: "Troppe richieste di reset password. Riprova più tardi.",
});

export const forgotPasswordAccountLimiter = rateLimiter.middleware({
  points: 3,
  duration: 60 * 60, // 3 password-reset requests per hour per normalized account email
  keyPrefix: "rl:forgot-password:acct",
  errorMessage: "Troppe richieste di reset password. Riprova più tardi.",
}, getEmailHashKey);

export const resetPasswordLimiter = rateLimiter.middleware({
  points: 5,
  duration: 60 * 60, // 1 hour
  keyPrefix: "rl:reset-password",
  errorMessage: "Troppi tentativi di reset. Riprova più tardi.",
});

export const googleAuthLimiter = rateLimiter.middleware({
  points: 10,
  duration: 15 * 60, // 15 minutes
  keyPrefix: "rl:google",
  errorMessage: "Troppi tentativi di accesso. Riprova tra 15 minuti.",
});

export const generalApiLimiter = rateLimiter.middleware({
  points: 1000,
  duration: 5 * 60, // 1000 requests per 5 minutes per IP
  keyPrefix: "rl:api",
  errorMessage: "Troppe richieste al sistema. Riprova più tardi.",
  failClosed: true, // API requests fail closed when distributed rate limiting is unavailable; health/readiness routes remain outside /api.
});
