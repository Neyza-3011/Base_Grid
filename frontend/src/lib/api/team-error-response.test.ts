import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchTeamMembers, fetchInviteInfo } from "./team";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe("team API malformed error bodies", () => {
  it("uses the endpoint fallback when an error body is JSON null", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => null,
    } as unknown as Response);
    await expect(fetchTeamMembers()).rejects.toThrow("Impossibile caricare il team.");
  });

  it("uses the endpoint fallback when an error body is a primitive", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => "bad request",
    } as unknown as Response);
    await expect(fetchInviteInfo("invite-token")).rejects.toThrow("Invito non valido o scaduto.");
  });

  it("preserves a non-empty string detail from an object response", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 403,
      json: async () => ({ detail: "Accesso negato" }),
    } as unknown as Response);
    await expect(fetchTeamMembers()).rejects.toThrow("Accesso negato");
  });

  it("uses the endpoint fallback when parsing an error response rejects", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 502,
      json: async () => {
        throw new SyntaxError("upstream body was not JSON");
      },
    } as unknown as Response);

    await expect(fetchTeamMembers()).rejects.toThrow("Impossibile caricare il team.");
  });

  it("uses a safe fallback when a successful response body cannot be parsed", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError("unexpected upstream response");
      },
    } as unknown as Response);

    await expect(fetchTeamMembers()).rejects.toThrow("Risposta non valida dal server del team.");
  });
});
