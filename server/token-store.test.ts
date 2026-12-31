import { describe, it, expect, vi } from "vitest";
import { RedisTokenStorageAdapter, DistributedStorageEngine } from "./token-store";

describe("Token Store — Safe Scoped Redis Reset", () => {
  it("reset() deletes ONLY token store keys (token:*, family:*:tokens, user:*:tokens) and leaves unrelated Redis keys intact", async () => {
    // Simulated Redis key-value storage
    const redisDb = new Map<string, string>([
      ["token:sha256-hash-token-1", "token-record-1"],
      ["token:sha256-hash-token-2", "token-record-2"],
      ["family:fam-abc-123:tokens", "family-set"],
      ["user:usr-456-def:tokens", "user-set"],
      // Unrelated keys belonging to other subsystems or external services
      ["unrelated:cache:reports", "cached-report-data"],
      ["ratelimit:rl:login:192.168.1.1", "ratelimit-counter"],
      ["session:external-app:999", "external-session"],
      ["other:tenant:config", "config-value"],
    ]);

    const flushdbSpy = vi.fn();

    // Mock Redis client simulating SCAN + DEL semantics
    const mockRedisClient = {
      status: "ready",
      eval: vi.fn(),
      flushdb: flushdbSpy,
      scan: vi.fn(async (cursor: string, matchKeyword: string, pattern: string, countKeyword: string, count: number) => {
        expect(matchKeyword).toBe("MATCH");
        expect(countKeyword).toBe("COUNT");
        expect(count).toBe(100);

        // Convert Redis glob pattern (e.g. "token:*", "family:*:tokens") to RegExp
        const regexStr = "^" + pattern.replace(/\*/g, ".*") + "$";
        const regex = new RegExp(regexStr);

        const matchingKeys: string[] = [];
        for (const key of redisDb.keys()) {
          if (regex.test(key)) {
            matchingKeys.push(key);
          }
        }

        // Return cursor "0" indicating full iteration completed for this pattern
        return ["0", matchingKeys];
      }),
      del: vi.fn(async (...keys: string[]) => {
        for (const k of keys) {
          redisDb.delete(k);
        }
        return keys.length;
      }),
    };

    const adapter = new RedisTokenStorageAdapter(mockRedisClient as any);

    // Execute reset
    await adapter.reset();

    // 1. Verify FLUSHDB was NEVER called
    expect(flushdbSpy).not.toHaveBeenCalled();

    // 2. Verify SCAN was called for exactly the three managed patterns
    expect(mockRedisClient.scan).toHaveBeenCalledWith("0", "MATCH", "token:*", "COUNT", 100);
    expect(mockRedisClient.scan).toHaveBeenCalledWith("0", "MATCH", "family:*:tokens", "COUNT", 100);
    expect(mockRedisClient.scan).toHaveBeenCalledWith("0", "MATCH", "user:*:tokens", "COUNT", 100);

    // 3. Verify token store keys were deleted
    expect(redisDb.has("token:sha256-hash-token-1")).toBe(false);
    expect(redisDb.has("token:sha256-hash-token-2")).toBe(false);
    expect(redisDb.has("family:fam-abc-123:tokens")).toBe(false);
    expect(redisDb.has("user:usr-456-def:tokens")).toBe(false);

    // 4. Verify ALL unrelated keys remain completely intact
    expect(redisDb.has("unrelated:cache:reports")).toBe(true);
    expect(redisDb.get("unrelated:cache:reports")).toBe("cached-report-data");

    expect(redisDb.has("ratelimit:rl:login:192.168.1.1")).toBe(true);
    expect(redisDb.get("ratelimit:rl:login:192.168.1.1")).toBe("ratelimit-counter");

    expect(redisDb.has("session:external-app:999")).toBe(true);
    expect(redisDb.get("session:external-app:999")).toBe("external-session");

    expect(redisDb.has("other:tenant:config")).toBe(true);
    expect(redisDb.get("other:tenant:config")).toBe("config-value");
  });

  it("handles multi-cursor SCAN pagination properly without dropping batches", async () => {
    const keysBatch1 = ["token:batch1-a", "token:batch1-b"];
    const keysBatch2 = ["token:batch2-c"];
    const deletedKeys: string[] = [];

    const mockRedisClient = {
      status: "ready",
      eval: vi.fn(),
      scan: vi.fn(async (cursor: string, _matchKeyword: string, pattern: string) => {
        if (pattern === "token:*") {
          if (cursor === "0") {
            return ["42", keysBatch1]; // return next cursor "42"
          }
          if (cursor === "42") {
            return ["0", keysBatch2]; // return final cursor "0"
          }
        }
        return ["0", []];
      }),
      del: vi.fn(async (...keys: string[]) => {
        deletedKeys.push(...keys);
        return keys.length;
      }),
    };

    const adapter = new RedisTokenStorageAdapter(mockRedisClient as any);
    await adapter.reset();

    expect(deletedKeys).toContain("token:batch1-a");
    expect(deletedKeys).toContain("token:batch1-b");
    expect(deletedKeys).toContain("token:batch2-c");
    expect(deletedKeys).toHaveLength(3);
  });

  it("DistributedStorageEngine.reset() cleans memory store cleanly", async () => {
    const engine = new DistributedStorageEngine();
    await engine.registerToken({
      tokenHash: "test-hash",
      jti: "test-jti",
      userId: "usr-1",
      familyId: "fam-1",
      expiresAt: Date.now() + 60000,
      createdAt: new Date().toISOString(),
      ttlSeconds: 60,
    });

    const recordBefore = await engine.getTokenRecord("test-hash");
    expect(recordBefore).not.toBeNull();

    await engine.reset();

    const recordAfter = await engine.getTokenRecord("test-hash");
    expect(recordAfter).toBeNull();
  });
});

describe("Redis refresh-token index expiry", () => {
  it("creates family/user index sets before applying their TTL", async () => {
    const mockRedisClient = {
      status: "ready",
      eval: vi.fn().mockResolvedValue("OK"),
    };
    const adapter = new RedisTokenStorageAdapter(mockRedisClient as any);

    await adapter.registerToken({
      tokenHash: "index-ttl-token",
      jti: "index-ttl-jti",
      userId: "index-ttl-user",
      familyId: "index-ttl-family",
      expiresAt: Date.now() + 60_000,
      createdAt: new Date().toISOString(),
      ttlSeconds: 60,
    });

    const script = mockRedisClient.eval.mock.calls[0][0] as string;
    const familySet = script.indexOf("redis.call('SADD', famKey, tokenHash)");
    const userSet = script.indexOf("redis.call('SADD', userKey, tokenHash)");
    const familyTtl = script.indexOf("redis.call('EXPIRE', famKey, ttl)");
    const userTtl = script.indexOf("redis.call('EXPIRE', userKey, ttl)");

    expect(familySet).toBeGreaterThanOrEqual(0);
    expect(userSet).toBeGreaterThanOrEqual(0);
    expect(familyTtl).toBeGreaterThan(familySet);
    expect(userTtl).toBeGreaterThan(userSet);
  });
});

describe("Refresh-token expiry boundary", () => {
  it("revokes every token in one family without affecting a different family", async () => {
    const engine = new DistributedStorageEngine();
    const expiresAt = Date.now() + 60_000;
    const token = (tokenHash: string, familyId: string, userId: string) => ({
      tokenHash,
      jti: tokenHash,
      userId,
      familyId,
      expiresAt,
      createdAt: new Date().toISOString(),
      ttlSeconds: 60,
    });

    await engine.registerToken(token("family-a-1", "family-a", "user-a"));
    await engine.registerToken(token("family-a-2", "family-a", "user-a"));
    await engine.registerToken(token("family-b-1", "family-b", "user-b"));
    await engine.revokeFamily({ familyId: "family-a", nowIso: new Date().toISOString() });

    expect((await engine.getTokenRecord("family-a-1"))?.status).toBe("revoked");
    expect((await engine.getTokenRecord("family-a-2"))?.status).toBe("revoked");
    expect((await engine.getTokenRecord("family-b-1"))?.status).toBe("active");
  });

  it("rejects a refresh token when now equals expiresAt", async () => {
    const engine = new DistributedStorageEngine();
    const expiresAt = 1_800_000_000_000;
    await engine.registerToken({
      tokenHash: "boundary-token",
      jti: "boundary-jti",
      userId: "boundary-user",
      familyId: "boundary-family",
      expiresAt,
      createdAt: new Date(expiresAt - 1000).toISOString(),
      ttlSeconds: 60,
    });

    const result = await engine.consumeToken({
      tokenHash: "boundary-token",
      nowMs: expiresAt,
      nowIso: new Date(expiresAt).toISOString(),
    });

    expect(result).toMatchObject({ success: false, reason: "expired" });
  });
});

describe("Redis token registration failure handling", () => {
  it("fails closed and surfaces a storage-unavailable error when Redis rejects token registration", async () => {
    const redisError = new Error("redis connection dropped");
    const client = { status: "ready", eval: vi.fn().mockRejectedValue(redisError) };
    const adapter = new RedisTokenStorageAdapter(client as any);

    await expect(adapter.registerToken({
      tokenHash: "failure-token-hash",
      jti: "failure-token-jti",
      userId: "failure-user-id",
      familyId: "failure-family-id",
      expiresAt: Date.now() + 60_000,
      createdAt: new Date().toISOString(),
      ttlSeconds: 60,
    })).rejects.toThrow(/Redis error while registering token: redis connection dropped/i);
    expect(client.eval).toHaveBeenCalledOnce();
  });
});

describe("Redis token revocation failure handling", () => {
  it("surfaces Redis revocation failure instead of reporting successful revocation", async () => {
    const redisError = new Error("redis connection dropped during revoke");
    const client = { status: "ready", eval: vi.fn(), exists: vi.fn().mockRejectedValue(redisError), hmset: vi.fn() };
    const adapter = new RedisTokenStorageAdapter(client as any);

    await expect(adapter.revokeToken({
      tokenHash: "revoke-failure-token-hash",
      nowIso: new Date().toISOString(),
    })).rejects.toThrow(/Redis error while revoking token: redis connection dropped during revoke/i);
    expect(client.exists).toHaveBeenCalledOnce();
    expect(client.hmset).not.toHaveBeenCalled();
  });

  it("does not throw when scoped reset cannot scan Redis keys", async () => {
    const mockRedisClient = {
      status: "ready",
      scan: vi.fn().mockRejectedValue(new Error("redis scan unavailable")),
      del: vi.fn(),
      eval: vi.fn(),
      flushdb: vi.fn(),
    };

    const adapter = new RedisTokenStorageAdapter(mockRedisClient as any);

    await expect(adapter.reset()).resolves.toBeUndefined();
    expect(mockRedisClient.del).not.toHaveBeenCalled();
    expect(mockRedisClient.flushdb).not.toHaveBeenCalled();
  });

  it("uses the scoped KEYS fallback without deleting unrelated Redis keys when SCAN is unavailable", async () => {
    const redisKeys = new Set([
      "token:refresh-hash",
      "family:family-123:tokens",
      "user:user-123:tokens",
      "ratelimit:login:ip",
      "family:family-123:metadata",
      "tokenized:unrelated",
    ]);
    const deleted: string[] = [];
    const mockRedisClient = {
      status: "ready",
      eval: vi.fn(),
      keys: vi.fn(async (pattern: string) => {
        const regex = new RegExp("^" + pattern.replace(/\\*/g, ".*") + "$");
        return [...redisKeys].filter((key) => regex.test(key));
      }),
      del: vi.fn(async (...keys: string[]) => {
        deleted.push(...keys);
        for (const key of keys) redisKeys.delete(key);
        return keys.length;
      }),
      flushdb: vi.fn(),
    };

    const adapter = new RedisTokenStorageAdapter(mockRedisClient as any);
    await adapter.reset();

    expect(mockRedisClient.keys.mock.calls.map(([pattern]) => pattern)).toEqual([
      "token:*",
      "family:*:tokens",
      "user:*:tokens",
    ]);
    expect(new Set(deleted)).toEqual(new Set([
      "token:refresh-hash",
      "family:family-123:tokens",
      "user:user-123:tokens",
    ]));
    expect([...redisKeys]).toEqual([
      "ratelimit:login:ip",
      "family:family-123:metadata",
      "tokenized:unrelated",
    ]);
    expect(mockRedisClient.flushdb).not.toHaveBeenCalled();
  });

});
