import * as crypto from "crypto";
import Redis, { RedisOptions } from "ioredis";
import { config } from "./config";
import { getRuntimeMode } from "./runtime-mode";

export class StoreUnavailableError extends Error {
  constructor(message = "Token storage is currently unavailable") {
    super(message);
    this.name = "StoreUnavailableError";
  }
}

export interface StoredRefreshToken {
  tokenHash: string; // SHA-256 hex digest of the raw refresh token
  jti: string;
  userId: string;
  familyId: string;
  status: "active" | "consumed" | "revoked";
  expiresAt: number; // UNIX epoch in ms
  createdAt: string; // ISO 8601
  consumedAt?: string;
  revokedAt?: string;
}

export type ConsumeResult =
  | { success: true; familyId: string; userId: string }
  | {
      success: false;
      reason: "not_found" | "already_used" | "revoked" | "expired";
      familyId?: string;
      userId?: string;
    };

export interface ITokenStorageAdapter {
  isAvailable(): boolean;
  setAvailability(isAvailable: boolean): void;
  ping(timeoutMs?: number): Promise<boolean>;
  registerToken(params: {
    tokenHash: string;
    jti: string;
    userId: string;
    familyId: string;
    expiresAt: number;
    createdAt: string;
    ttlSeconds: number;
  }): Promise<void>;
  consumeToken(params: {
    tokenHash: string;
    nowMs: number;
    nowIso: string;
  }): Promise<ConsumeResult>;
  rotateToken(params: {
    previousTokenHash: string;
    tokenHash: string;
    jti: string;
    userId: string;
    familyId: string;
    expiresAt: number;
    createdAt: string;
    ttlSeconds: number;
    nowMs: number;
    nowIso: string;
  }): Promise<ConsumeResult>;
  revokeFamily(params: { familyId: string; nowIso: string }): Promise<void>;
  revokeToken(params: { tokenHash: string; nowIso: string }): Promise<void>;
  revokeAllUserTokens(params: { userId: string; nowIso: string }): Promise<void>;
  getTokenRecord(tokenHash: string): Promise<StoredRefreshToken | null>;
  reset(): Promise<void>;
  close?(): Promise<void>;
}

/**
 * Distributed Redis Storage Adapter.
 * Leverages Redis atomic Lua scripts (EVAL) to enforce:
 * 1. Single-use token consumption without local in-memory locks.
 * 2. Cross-instance atomic replay attack detection.
 * 3. Automatic token family invalidation on replay attempts.
 * 4. Distributed key expiration and revocation.
 */
export class RedisTokenStorageAdapter implements ITokenStorageAdapter {
  private client: Redis;
  private isExplicitlyDisabled = false;

  private static CONSUME_LUA = `
    local tokenKey = KEYS[1]
    local nowMs = tonumber(ARGV[1])
    local nowIso = ARGV[2]

    local exists = redis.call('EXISTS', tokenKey)
    if exists == 0 then
      return {'not_found'}
    end

    local status = redis.call('HGET', tokenKey, 'status')
    local expiresAt = tonumber(redis.call('HGET', tokenKey, 'expiresAt'))
    local familyId = redis.call('HGET', tokenKey, 'familyId')
    local userId = redis.call('HGET', tokenKey, 'userId')

    if expiresAt and nowMs >= expiresAt then
      return {'expired', familyId or '', userId or ''}
    end

    if status == 'consumed' then
      if familyId and familyId ~= '' then
        local famKey = 'family:' .. familyId .. ':tokens'
        local tokens = redis.call('SMEMBERS', famKey)
        for _, th in ipairs(tokens) do
          local tKey = 'token:' .. th
          if redis.call('EXISTS', tKey) == 1 then
            redis.call('HSET', tKey, 'status', 'revoked', 'revokedAt', nowIso)
          end
        end
      end
      return {'already_used', familyId or '', userId or ''}
    end

    if status == 'revoked' then
      return {'revoked', familyId or '', userId or ''}
    end

    redis.call('HSET', tokenKey, 'status', 'consumed', 'consumedAt', nowIso)
    return {'success', familyId or '', userId or ''}
  `;

  private static ROTATE_LUA = `
    local oldKey = KEYS[1]
    local newKey = KEYS[2]
    local famKey = KEYS[3]
    local userKey = KEYS[4]
    local oldHash = ARGV[1]
    local nowMs = tonumber(ARGV[2])
    local nowIso = ARGV[3]
    local newHash = ARGV[4]
    local jti = ARGV[5]
    local userId = ARGV[6]
    local familyId = ARGV[7]
    local expiresAt = ARGV[8]
    local createdAt = ARGV[9]
    local ttl = tonumber(ARGV[10])

    if redis.call('EXISTS', oldKey) == 0 then
      return {'not_found'}
    end
    local status = redis.call('HGET', oldKey, 'status')
    local oldExpiry = tonumber(redis.call('HGET', oldKey, 'expiresAt'))
    local oldFamily = redis.call('HGET', oldKey, 'familyId')
    local oldUser = redis.call('HGET', oldKey, 'userId')
    if oldExpiry and nowMs >= oldExpiry then
      return {'expired', oldFamily or '', oldUser or ''}
    end
    if status == 'consumed' then
      if oldFamily and oldFamily ~= '' then
        local familyKey = 'family:' .. oldFamily .. ':tokens'
        local hashes = redis.call('SMEMBERS', familyKey)
        for _, hash in ipairs(hashes) do
          local key = 'token:' .. hash
          if redis.call('EXISTS', key) == 1 then
            redis.call('HSET', key, 'status', 'revoked', 'revokedAt', nowIso)
          end
        end
      end
      return {'already_used', oldFamily or '', oldUser or ''}
    end
    if status == 'revoked' then
      return {'revoked', oldFamily or '', oldUser or ''}
    end
    if oldFamily ~= familyId or oldUser ~= userId then
      return {'not_found'}
    end
    if redis.call('EXISTS', newKey) == 1 then
      return redis.error_reply('ROTATED_TOKEN_COLLISION')
    end

    redis.call('HSET', oldKey, 'status', 'consumed', 'consumedAt', nowIso)
    redis.call('HSET', newKey,
      'tokenHash', newHash,
      'jti', jti,
      'userId', userId,
      'familyId', familyId,
      'status', 'active',
      'expiresAt', expiresAt,
      'createdAt', createdAt
    )
    redis.call('SADD', famKey, newHash)
    redis.call('SADD', userKey, newHash)
    if ttl > 0 then
      redis.call('EXPIRE', newKey, ttl)
      redis.call('EXPIRE', famKey, ttl)
      redis.call('EXPIRE', userKey, ttl)
    end
    return {'success', familyId, userId}
  `;

  private static REGISTER_LUA = `
    local tokenKey = KEYS[1]
    local famKey = KEYS[2]
    local userKey = KEYS[3]
    local tokenHash = ARGV[1]
    local jti = ARGV[2]
    local userId = ARGV[3]
    local familyId = ARGV[4]
    local expiresAt = ARGV[5]
    local createdAt = ARGV[6]
    local ttl = tonumber(ARGV[7])

    redis.call('HMSET', tokenKey,
      'tokenHash', tokenHash,
      'jti', jti,
      'userId', userId,
      'familyId', familyId,
      'status', 'active',
      'expiresAt', expiresAt,
      'createdAt', createdAt
    )
    -- Create/update index sets before applying TTL: EXPIRE on a missing key is a no-op.
    redis.call('SADD', famKey, tokenHash)
    redis.call('SADD', userKey, tokenHash)
    if ttl > 0 then
      redis.call('EXPIRE', tokenKey, ttl)
      redis.call('EXPIRE', famKey, ttl)
      redis.call('EXPIRE', userKey, ttl)
    end
    return 'OK'
  `;

  private static REVOKE_FAMILY_LUA = `
    local famKey = KEYS[1]
    local nowIso = ARGV[1]
    local tokens = redis.call('SMEMBERS', famKey)
    for _, th in ipairs(tokens) do
      local tKey = 'token:' .. th
      if redis.call('EXISTS', tKey) == 1 then
        redis.call('HSET', tKey, 'status', 'revoked', 'revokedAt', nowIso)
      end
    end
    return 'OK'
  `;

  private static REVOKE_USER_LUA = `
    local userKey = KEYS[1]
    local nowIso = ARGV[1]
    local tokens = redis.call('SMEMBERS', userKey)
    for _, th in ipairs(tokens) do
      local tKey = 'token:' .. th
      if redis.call('EXISTS', tKey) == 1 then
        redis.call('HSET', tKey, 'status', 'revoked', 'revokedAt', nowIso)
      end
    end
    return 'OK'
  `;

  constructor(redisUrlOrOptions?: string | RedisOptions | Redis) {
    if (redisUrlOrOptions && typeof (redisUrlOrOptions as any).eval === "function") {
      this.client = redisUrlOrOptions as Redis;
    } else if (typeof redisUrlOrOptions === "string") {
      this.client = new Redis(redisUrlOrOptions, {
        lazyConnect: true,
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
      });
    } else if (redisUrlOrOptions) {
      this.client = new Redis({
        ...(redisUrlOrOptions as RedisOptions),
        lazyConnect: true,
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
      });
    } else {
      const url = process.env.REDIS_URL || config.REDIS_URL;
      if (url) {
        this.client = new Redis(url, {
          lazyConnect: true,
          maxRetriesPerRequest: 1,
          enableOfflineQueue: false,
        });
      } else {
        const mode = getRuntimeMode();
        if (mode === "production") {
          throw new Error("CRITICAL SECURITY ERROR: REDIS_URL is required in production for distributed token revocation.");
        }
        const host = config.REDIS_HOST;
        const port = config.REDIS_PORT;
        this.client = new Redis({
          host,
          port,
          lazyConnect: true,
          maxRetriesPerRequest: 1,
          enableOfflineQueue: false,
        });
      }
    }

    // Attach silent error listener to prevent uncaught exception process crashes
    this.client.on?.("error", (err: any) => {
      console.error("[RedisError] Unexpected error on Redis connection:", err?.message || err);
    });
  }

  public isAvailable(): boolean {
    if (this.isExplicitlyDisabled) return false;
    const status = this.client.status;
    return (
      status === "ready" ||
      status === "connect" ||
      status === "connecting" ||
      status === "wait" ||
      status === "reconnecting"
    );
  }

  public setAvailability(isAvailable: boolean): void {
    this.isExplicitlyDisabled = !isAvailable;
  }

  private async ensureReady(): Promise<void> {
    if (this.client.status === "ready") {
      return;
    }

    if (this.client.status === "wait") {
      await this.client.connect();
    }

    if ((this.client.status as string) === "ready") {
      return;
    }

    await new Promise<void>((resolve, reject) => {
      if (this.client.status === "ready") {
        resolve();
        return;
      }
      if (this.client.status === "end" || this.client.status === "close") {
        reject(new Error(`Redis connection is closed (status: ${this.client.status})`));
        return;
      }

      const onReady = () => {
        cleanup();
        resolve();
      };
      const onError = (err: any) => {
        cleanup();
        reject(err);
      };
      const onClose = () => {
        cleanup();
        reject(new Error(`Redis connection closed before becoming ready (status: ${this.client.status})`));
      };

      const cleanup = () => {
        this.client.removeListener?.("ready", onReady);
        this.client.removeListener?.("error", onError);
        this.client.removeListener?.("close", onClose);
        this.client.removeListener?.("end", onClose);
      };

      this.client.once?.("ready", onReady);
      this.client.once?.("error", onError);
      this.client.once?.("close", onClose);
      this.client.once?.("end", onClose);
    });
  }

  public async ping(timeoutMs = 2000): Promise<boolean> {
    if (this.isExplicitlyDisabled) return false;
    try {
      let timer: NodeJS.Timeout | null = null;
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Redis ping timed out")), timeoutMs);
      });

      const executePing = async (): Promise<boolean> => {
        await this.ensureReady();
        const res = await this.client.ping();
        return res === "PONG";
      };

      try {
        const res = await Promise.race([executePing(), timeoutPromise]);
        return res;
      } finally {
        if (timer) clearTimeout(timer);
      }
    } catch (err) {
      console.error("[RedisPingError]", {
        name: err instanceof Error ? err.name : typeof err,
        message: err instanceof Error ? err.message : String(err),
        code: (err as any)?.code,
      });
      return false;
    }
  }

  public async registerToken(params: {
    tokenHash: string;
    jti: string;
    userId: string;
    familyId: string;
    expiresAt: number;
    createdAt: string;
    ttlSeconds: number;
  }): Promise<void> {
    if (!this.isAvailable()) {
      throw new StoreUnavailableError();
    }
    try {
      const tokenKey = `token:${params.tokenHash}`;
      const famKey = `family:${params.familyId}:tokens`;
      const userKey = `user:${params.userId}:tokens`;

      await this.client.eval(
        RedisTokenStorageAdapter.REGISTER_LUA,
        3,
        tokenKey,
        famKey,
        userKey,
        params.tokenHash,
        params.jti,
        params.userId,
        params.familyId,
        params.expiresAt.toString(),
        params.createdAt,
        params.ttlSeconds.toString(),
      );
    } catch (err) {
      throw new StoreUnavailableError(
        `Redis error while registering token: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  public async rotateToken(params: {
    previousTokenHash: string;
    tokenHash: string;
    jti: string;
    userId: string;
    familyId: string;
    expiresAt: number;
    createdAt: string;
    ttlSeconds: number;
    nowMs: number;
    nowIso: string;
  }): Promise<ConsumeResult> {
    if (!this.isAvailable()) throw new StoreUnavailableError();
    try {
      const res = (await this.client.eval(
        RedisTokenStorageAdapter.ROTATE_LUA,
        4,
        `token:${params.previousTokenHash}`,
        `token:${params.tokenHash}`,
        `family:${params.familyId}:tokens`,
        `user:${params.userId}:tokens`,
        params.previousTokenHash,
        params.nowMs.toString(),
        params.nowIso,
        params.tokenHash,
        params.jti,
        params.userId,
        params.familyId,
        params.expiresAt.toString(),
        params.createdAt,
        params.ttlSeconds.toString(),
      )) as string[];
      const [status, familyId, userId] = res;
      if (status === "success") return { success: true, familyId, userId };
      return {
        success: false,
        reason: status as "not_found" | "already_used" | "revoked" | "expired",
        familyId: familyId || undefined,
        userId: userId || undefined,
      };
    } catch (err) {
      throw new StoreUnavailableError(
        `Redis error while rotating token: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  public async consumeToken(params: {
    tokenHash: string;
    nowMs: number;
    nowIso: string;
  }): Promise<ConsumeResult> {
    if (!this.isAvailable()) {
      throw new StoreUnavailableError();
    }
    try {
      const tokenKey = `token:${params.tokenHash}`;
      const res = (await this.client.eval(
        RedisTokenStorageAdapter.CONSUME_LUA,
        1,
        tokenKey,
        params.nowMs.toString(),
        params.nowIso,
      )) as string[];

      const [status, familyId, userId] = res;

      if (status === "success") {
        return { success: true, familyId, userId };
      }

      return {
        success: false,
        reason: status as "not_found" | "already_used" | "revoked" | "expired",
        familyId: familyId || undefined,
        userId: userId || undefined,
      };
    } catch (err) {
      throw new StoreUnavailableError(
        `Redis error while consuming token: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  public async revokeFamily(params: { familyId: string; nowIso: string }): Promise<void> {
    if (!this.isAvailable()) {
      throw new StoreUnavailableError();
    }
    try {
      const famKey = `family:${params.familyId}:tokens`;
      await this.client.eval(RedisTokenStorageAdapter.REVOKE_FAMILY_LUA, 1, famKey, params.nowIso);
    } catch (err) {
      throw new StoreUnavailableError(
        `Redis error while revoking family: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  public async revokeToken(params: { tokenHash: string; nowIso: string }): Promise<void> {
    if (!this.isAvailable()) {
      throw new StoreUnavailableError();
    }
    try {
      const tokenKey = `token:${params.tokenHash}`;
      const exists = await this.client.exists(tokenKey);
      if (exists) {
        await this.client.hmset(tokenKey, "status", "revoked", "revokedAt", params.nowIso);
      }
    } catch (err) {
      throw new StoreUnavailableError(
        `Redis error while revoking token: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  public async revokeAllUserTokens(params: { userId: string; nowIso: string }): Promise<void> {
    if (!this.isAvailable()) {
      throw new StoreUnavailableError();
    }
    try {
      const userKey = `user:${params.userId}:tokens`;
      await this.client.eval(RedisTokenStorageAdapter.REVOKE_USER_LUA, 1, userKey, params.nowIso);
    } catch (err) {
      throw new StoreUnavailableError(
        `Redis error while revoking user tokens: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  public async getTokenRecord(tokenHash: string): Promise<StoredRefreshToken | null> {
    if (!this.isAvailable()) {
      throw new StoreUnavailableError();
    }
    try {
      const tokenKey = `token:${tokenHash}`;
      const data = await this.client.hgetall(tokenKey);
      if (!data || !data.tokenHash) return null;

      return {
        tokenHash: data.tokenHash,
        jti: data.jti,
        userId: data.userId,
        familyId: data.familyId,
        status: data.status as "active" | "consumed" | "revoked",
        expiresAt: Number(data.expiresAt),
        createdAt: data.createdAt,
        consumedAt: data.consumedAt || undefined,
        revokedAt: data.revokedAt || undefined,
      };
    } catch (err) {
      throw new StoreUnavailableError(
        `Redis error while fetching token: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  public async reset(): Promise<void> {
    try {
      if (this.client.status === "ready" || this.client.status === "connect") {
        const patterns = ["token:*", "family:*:tokens", "user:*:tokens"];
        for (const pattern of patterns) {
          if (typeof this.client.scan === "function") {
            let cursor = "0";
            do {
              const res = (await this.client.scan(cursor, "MATCH", pattern, "COUNT", 100)) as [string, string[]];
              cursor = res[0];
              const keys = res[1];
              if (keys && keys.length > 0) {
                await this.client.del(...keys);
              }
            } while (cursor !== "0");
          } else if (typeof (this.client as any).keys === "function") {
            const keys = (await (this.client as any).keys(pattern)) as string[];
            if (keys && keys.length > 0) {
              await this.client.del(...keys);
            }
          }
        }
      }
    } catch (err) {
      console.warn("[RedisTokenStorageAdapter] reset warning:", err);
    }
  }

  public async close(): Promise<void> {
    try {
      if (this.client.status === "ready" || this.client.status === "connect") {
        await this.client.quit();
      } else {
        this.client.disconnect();
      }
    } catch {
      try {
        this.client.disconnect();
      } catch {}
    }
  }
}

/**
 * Distributed-Equivalent Storage Engine.
 * Implements the exact atomic Lua CAS transaction semantics and family lineage tracking.
 * Used for testing and environments where an external Redis daemon is not yet provisioned.
 */
export class DistributedStorageEngine implements ITokenStorageAdapter {
  private records: Map<string, StoredRefreshToken> = new Map();
  private familyTokens: Map<string, Set<string>> = new Map();
  private userTokens: Map<string, Set<string>> = new Map();
  private available = true;

  constructor() {
    const mode = getRuntimeMode();
    if (mode === "production") {
      throw new Error("CRITICAL SECURITY ERROR: DistributedStorageEngine (in-memory) cannot be used in production. Redis is required.");
    }
  }

  public isAvailable(): boolean {
    return this.available;
  }

  public setAvailability(isAvailable: boolean): void {
    this.available = isAvailable;
  }

  public async ping(_timeoutMs = 2000): Promise<boolean> {
    return this.available;
  }

  public async registerToken(params: {
    tokenHash: string;
    jti: string;
    userId: string;
    familyId: string;
    expiresAt: number;
    createdAt: string;
    ttlSeconds: number;
  }): Promise<void> {
    if (!this.available) {
      throw new StoreUnavailableError();
    }

    const record: StoredRefreshToken = {
      tokenHash: params.tokenHash,
      jti: params.jti,
      userId: params.userId,
      familyId: params.familyId,
      status: "active",
      expiresAt: params.expiresAt,
      createdAt: params.createdAt,
    };

    this.records.set(params.tokenHash, record);

    if (!this.familyTokens.has(params.familyId)) {
      this.familyTokens.set(params.familyId, new Set());
    }
    this.familyTokens.get(params.familyId)!.add(params.tokenHash);

    if (!this.userTokens.has(params.userId)) {
      this.userTokens.set(params.userId, new Set());
    }
    this.userTokens.get(params.userId)!.add(params.tokenHash);
  }

  public async rotateToken(params: {
    previousTokenHash: string;
    tokenHash: string;
    jti: string;
    userId: string;
    familyId: string;
    expiresAt: number;
    createdAt: string;
    ttlSeconds: number;
    nowMs: number;
    nowIso: string;
  }): Promise<ConsumeResult> {
    if (!this.available) throw new StoreUnavailableError();
    const previous = this.records.get(params.previousTokenHash);
    if (!previous) return { success: false, reason: "not_found" };
    if (params.nowMs >= previous.expiresAt) {
      return { success: false, reason: "expired", familyId: previous.familyId, userId: previous.userId };
    }
    if (previous.status === "consumed") {
      await this.revokeFamily({ familyId: previous.familyId, nowIso: params.nowIso });
      return { success: false, reason: "already_used", familyId: previous.familyId, userId: previous.userId };
    }
    if (previous.status === "revoked") {
      return { success: false, reason: "revoked", familyId: previous.familyId, userId: previous.userId };
    }
    if (previous.familyId !== params.familyId || previous.userId !== params.userId) {
      return { success: false, reason: "not_found" };
    }
    if (this.records.has(params.tokenHash)) throw new Error("Rotated token hash collision");
    previous.status = "consumed";
    previous.consumedAt = params.nowIso;
    this.records.set(params.previousTokenHash, previous);
    this.records.set(params.tokenHash, {
      tokenHash: params.tokenHash,
      jti: params.jti,
      userId: params.userId,
      familyId: params.familyId,
      status: "active",
      expiresAt: params.expiresAt,
      createdAt: params.createdAt,
    });
    if (!this.familyTokens.has(params.familyId)) this.familyTokens.set(params.familyId, new Set());
    this.familyTokens.get(params.familyId)!.add(params.tokenHash);
    if (!this.userTokens.has(params.userId)) this.userTokens.set(params.userId, new Set());
    this.userTokens.get(params.userId)!.add(params.tokenHash);
    return { success: true, familyId: params.familyId, userId: params.userId };
  }

  public async consumeToken(params: {
    tokenHash: string;
    nowMs: number;
    nowIso: string;
  }): Promise<ConsumeResult> {
    if (!this.available) {
      throw new StoreUnavailableError();
    }

    const record = this.records.get(params.tokenHash);
    if (!record) {
      return { success: false, reason: "not_found" };
    }

    if (params.nowMs >= record.expiresAt) {
      return {
        success: false,
        reason: "expired",
        familyId: record.familyId,
        userId: record.userId,
      };
    }

    // Atomic Replay Attack Detection
    if (record.status === "consumed") {
      await this.revokeFamily({ familyId: record.familyId, nowIso: params.nowIso });
      return {
        success: false,
        reason: "already_used",
        familyId: record.familyId,
        userId: record.userId,
      };
    }

    if (record.status === "revoked") {
      return {
        success: false,
        reason: "revoked",
        familyId: record.familyId,
        userId: record.userId,
      };
    }

    // Atomic CAS transition: active -> consumed
    record.status = "consumed";
    record.consumedAt = params.nowIso;
    this.records.set(params.tokenHash, record);

    return {
      success: true,
      familyId: record.familyId,
      userId: record.userId,
    };
  }

  public async revokeFamily(params: { familyId: string; nowIso: string }): Promise<void> {
    if (!this.available) {
      throw new StoreUnavailableError();
    }

    const tokenHashes = this.familyTokens.get(params.familyId);
    if (tokenHashes) {
      for (const th of tokenHashes) {
        const rec = this.records.get(th);
        if (rec && rec.status !== "revoked") {
          rec.status = "revoked";
          rec.revokedAt = params.nowIso;
        }
      }
    }
  }

  public async revokeToken(params: { tokenHash: string; nowIso: string }): Promise<void> {
    if (!this.available) {
      throw new StoreUnavailableError();
    }

    const rec = this.records.get(params.tokenHash);
    if (rec && rec.status !== "revoked") {
      rec.status = "revoked";
      rec.revokedAt = params.nowIso;
    }
  }

  public async revokeAllUserTokens(params: { userId: string; nowIso: string }): Promise<void> {
    if (!this.available) {
      throw new StoreUnavailableError();
    }

    const tokenHashes = this.userTokens.get(params.userId);
    if (tokenHashes) {
      for (const th of tokenHashes) {
        const rec = this.records.get(th);
        if (rec && rec.status !== "revoked") {
          rec.status = "revoked";
          rec.revokedAt = params.nowIso;
        }
      }
    }
  }

  public async getTokenRecord(tokenHash: string): Promise<StoredRefreshToken | null> {
    if (!this.available) {
      throw new StoreUnavailableError();
    }
    return this.records.get(tokenHash) || null;
  }

  public async reset(): Promise<void> {
    this.records.clear();
    this.familyTokens.clear();
    this.userTokens.clear();
    this.available = true;
  }
}

/**
 * Production-ready distributed token revocation & rotation storage engine.
 * Automatically selects RedisTokenStorageAdapter when REDIS_URL is configured,
 * falling back to the distributed-equivalent engine for isolated testing/local dev.
 */
export class RefreshTokenStore {
  private adapter: ITokenStorageAdapter;

  constructor(customAdapter?: ITokenStorageAdapter) {
    if (customAdapter) {
      this.adapter = customAdapter;
      return;
    }

    const mode = getRuntimeMode();
    const hasRedis = Boolean(process.env.REDIS_URL || (process.env.REDIS_HOST && process.env.REDIS_HOST !== "127.0.0.1"));
    if (mode === "test") {
      this.adapter = new DistributedStorageEngine();
    } else if (hasRedis) {
      this.adapter = new RedisTokenStorageAdapter();
    } else if (mode === "production") {
      throw new Error("CRITICAL SECURITY ERROR: REDIS_URL or REDIS_HOST must be provided in production for distributed token storage.");
    } else {
      // In ai-studio and development without Redis, fallback to DistributedStorageEngine in memory
      this.adapter = new DistributedStorageEngine();
    }
  }

  public setAdapter(adapter: ITokenStorageAdapter): void {
    this.adapter = adapter;
  }

  public getAdapter(): ITokenStorageAdapter {
    return this.adapter;
  }

  public static hashToken(token: string): string {
    return crypto.createHash("sha256").update(token).digest("hex");
  }

  public isAvailable(): boolean {
    return this.adapter.isAvailable();
  }

  public setAvailability(isAvailable: boolean): void {
    this.adapter.setAvailability(isAvailable);
  }

  public async ping(timeoutMs = 2000): Promise<boolean> {
    return this.adapter.ping(timeoutMs);
  }

  public async reset(): Promise<void> {
    await this.adapter.reset();
  }

  public async registerToken(params: {
    token: string;
    jti: string;
    userId: string;
    familyId: string;
    expiresInMs?: number;
  }): Promise<void> {
    const tokenHash = RefreshTokenStore.hashToken(params.token);
    const now = Date.now();
    const expiresInMs = params.expiresInMs ?? 7 * 24 * 60 * 60 * 1000;
    const expiresAt = now + expiresInMs;
    const ttlSeconds = Math.max(1, Math.ceil(expiresInMs / 1000));

    await this.adapter.registerToken({
      tokenHash,
      jti: params.jti,
      userId: params.userId,
      familyId: params.familyId,
      expiresAt,
      createdAt: new Date(now).toISOString(),
      ttlSeconds,
    });
  }

  public async rotateToken(params: {
    previousToken: string;
    token: string;
    jti: string;
    userId: string;
    familyId: string;
    expiresInMs?: number;
  }): Promise<ConsumeResult> {
    const now = Date.now();
    const expiresInMs = params.expiresInMs ?? 7 * 24 * 60 * 60 * 1000;
    return this.adapter.rotateToken({
      previousTokenHash: RefreshTokenStore.hashToken(params.previousToken),
      tokenHash: RefreshTokenStore.hashToken(params.token),
      jti: params.jti,
      userId: params.userId,
      familyId: params.familyId,
      expiresAt: now + expiresInMs,
      createdAt: new Date(now).toISOString(),
      ttlSeconds: Math.max(1, Math.ceil(expiresInMs / 1000)),
      nowMs: now,
      nowIso: new Date(now).toISOString(),
    });
  }

  public async consumeToken(rawToken: string): Promise<ConsumeResult> {
    const tokenHash = RefreshTokenStore.hashToken(rawToken);
    const now = Date.now();
    return this.adapter.consumeToken({
      tokenHash,
      nowMs: now,
      nowIso: new Date(now).toISOString(),
    });
  }

  public async revokeFamily(familyId: string): Promise<void> {
    await this.adapter.revokeFamily({
      familyId,
      nowIso: new Date().toISOString(),
    });
  }

  public async revokeToken(rawToken: string): Promise<void> {
    const tokenHash = RefreshTokenStore.hashToken(rawToken);
    await this.adapter.revokeToken({
      tokenHash,
      nowIso: new Date().toISOString(),
    });
  }

  public async revokeAllUserTokens(userId: string): Promise<void> {
    await this.adapter.revokeAllUserTokens({
      userId,
      nowIso: new Date().toISOString(),
    });
  }

  public async getTokenRecord(rawToken: string): Promise<StoredRefreshToken | null> {
    const tokenHash = RefreshTokenStore.hashToken(rawToken);
    return this.adapter.getTokenRecord(tokenHash);
  }
}

export const tokenStore = new RefreshTokenStore();
