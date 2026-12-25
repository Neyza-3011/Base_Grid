import { describe, expect, it } from "vitest";
import { validateSignatureBase64 } from "./validation";

describe("signature Data URL input boundaries", () => {
  it.each([null, undefined, 42, {}])("rejects non-string input %s", (value) => {
    expect(validateSignatureBase64(value).valid).toBe(false);
    expect(validateSignatureBase64(value).status).toBe(400);
  });

  it("rejects payloads over the configured size limit before decoding", () => {
    const result = validateSignatureBase64("x".repeat(500001));
    expect(result.valid).toBe(false);
    expect(result.status).toBe(413);
  });

  it("rejects unsupported MIME types", () => {
    const result = validateSignatureBase64("data:image/svg+xml;base64,PHN2Zz4=");
    expect(result.valid).toBe(false);
    expect(result.status).toBe(400);
    expect(result.error).toContain("non consentito");
  });

  it("rejects an empty base64 payload", () => {
    const result = validateSignatureBase64("data:image/png;base64,");
    expect(result.valid).toBe(false);
    expect(result.status).toBe(400);
    expect(result.error).toContain("vuoto");
  });

  it("rejects malformed base64 characters", () => {
    const result = validateSignatureBase64("data:image/png;base64,%%%!");
    expect(result.valid).toBe(false);
    expect(result.status).toBe(400);
    expect(result.error).toContain("base64");
  });

  it("rejects binary content that does not match the declared MIME type", () => {
    const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString("base64");
    const result = validateSignatureBase64(`data:image/png;base64,${jpegBytes}`);
    expect(result.valid).toBe(false);
    expect(result.status).toBe(400);
    expect(result.error).toContain("image/png");
  });
});
