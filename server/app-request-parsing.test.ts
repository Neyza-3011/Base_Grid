import { afterEach, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "./app";
import { config } from "./config";

const JWT_SECRET_FOR_TESTS = "test-cryptographic-jwt-secret-key-must-be-32-chars-long-secure!";

describe("API request body parsing contract", () => {
  const original = {
    runtimeMode: process.env.BASEGRID_RUNTIME_MODE,
    jwtSecret: process.env.JWT_SECRET,
    nodeEnv: config.NODE_ENV,
  };

  beforeEach(() => {
    process.env.BASEGRID_RUNTIME_MODE = "test";
    process.env.JWT_SECRET = JWT_SECRET_FOR_TESTS;
    config.NODE_ENV = "test";
  });

  afterEach(() => {
    if (original.runtimeMode === undefined) delete process.env.BASEGRID_RUNTIME_MODE;
    else process.env.BASEGRID_RUNTIME_MODE = original.runtimeMode;
    if (original.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = original.jwtSecret;
    config.NODE_ENV = original.nodeEnv;
  });

  it("returns a safe 400 response for malformed JSON", async () => {
    const response = await request(createApp())
      .post("/api/v1/auth/register")
      .set("Content-Type", "application/json")
      .send('{"email":');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ detail: "Corpo JSON non valido." });
    expect(JSON.stringify(response.body)).not.toMatch(/stack|SyntaxError|node_modules/i);
  });

  it("returns a safe 413 response when JSON exceeds the configured 1 MB limit", async () => {
    const oversizedBody = JSON.stringify({ payload: "x".repeat(1024 * 1024) });
    const response = await request(createApp())
      .post("/api/v1/auth/register")
      .set("Content-Type", "application/json")
      .send(oversizedBody);

    expect(response.status).toBe(413);
    expect(response.body).toEqual({ detail: "Payload troppo grande." });
    expect(JSON.stringify(response.body)).not.toMatch(/stack|SyntaxError|node_modules/i);
  });
  it("passes a JSON body below the 1 MB limit to route validation", async () => {
    const belowLimitBody = JSON.stringify({ payload: "x".repeat(1024 * 1024 - 256) });
    const response = await request(createApp())
      .post("/api/v1/auth/register")
      .set("Content-Type", "application/json")
      .send(belowLimitBody);

    expect(response.status).not.toBe(413);
    expect(response.body.detail).not.toBe("Payload troppo grande.");
  });

  it("rejects a registration request with an unsupported content type without leaking internals", async () => {
    const response = await request(createApp())
      .post("/api/v1/auth/register")
      .set("Content-Type", "text/plain")
      .send('{"email":"person@example.com","password":"not-a-real-password"}');

    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
    expect(JSON.stringify(response.body)).not.toMatch(/stack|SyntaxError|node_modules|SQLSTATE/i);
  });

});
