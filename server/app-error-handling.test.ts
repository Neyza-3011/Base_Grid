import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "./app";

const TEST_JWT_SECRET = "test-cryptographic-jwt-secret-key-must-be-32-chars-long-secure!";

describe("centralized HTTP error responses", () => {
  beforeEach(() => {
    process.env.JWT_SECRET = TEST_JWT_SECRET;
  });

  it("returns a safe client error for malformed JSON without leaking parser internals", async () => {
    const response = await request(createApp())
      .post("/api/v1/auth/login")
      .set("Content-Type", "application/json")
      .send('{"email":');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ detail: "Corpo JSON non valido." });
    expect(JSON.stringify(response.body)).not.toMatch(/SyntaxError|stack|node_modules|body-parser/i);
  });

  it("returns a stable JSON 404 for unknown API routes without stack details", async () => {
    const response = await request(createApp()).get("/api/v1/route-that-does-not-exist");

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ detail: "Endpoint API non trovato." });
    expect(JSON.stringify(response.body)).not.toMatch(/stack|node_modules|SELECT|postgres/i);
  });
  it("returns the same safe 404 contract for unknown PATCH routes", async () => {
    const response = await request(createApp())
      .patch("/api/v1/unknown-resource")
      .set("Cookie", "csrf_token=test-token")
      .set("x-csrf-token", "test-token")
      .send({});

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ detail: "Endpoint API non trovato." });
    expect(JSON.stringify(response.body)).not.toMatch(/stack|node_modules|SELECT|postgres/i);
  });

});
