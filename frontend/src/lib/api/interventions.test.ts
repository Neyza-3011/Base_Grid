import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  getInterventions,
  getInterventionById,
  createIntervention,
  updateIntervention,
  transitionInterventionStatus,
  getInterventionScore,
  InterventionsApiError,
} from "./interventions";

describe("Frontend Interventions API Client (frontend/src/lib/api/interventions.ts)", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("fetches interventions with filters successfully", async () => {
    const mockResponse = {
      items: [
        {
          id: "int-001",
          customerId: "cust-001",
          locationId: "loc-001",
          description: "Manutenzione",
          priority: "alta",
          status: "nuovo",
          createdBy: "usr-001",
          updatedBy: "usr-001",
          createdAt: "2026-10-01T10:00:00.000Z",
          updatedAt: "2026-10-01T10:00:00.000Z",
          customerName: "Condominio Alpha",
          locationName: "Centrale Termica",
        },
      ],
      totalCount: 1,
    };

    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => mockResponse,
    });

    const result = await getInterventions({
      status: "nuovo",
      priority: "alta",
      search: "Manutenzione",
    });

    expect(globalThis.fetch).toHaveBeenCalledWith(
      expect.stringContaining(
        "/api/v1/interventions?search=Manutenzione&status=nuovo&priority=alta",
      ),
      expect.objectContaining({
        method: "GET",
        credentials: "include",
      }),
    );

    expect(result.items.length).toBe(1);
    expect(result.items[0].description).toBe("Manutenzione");
    expect(result.items[0].customerName).toBe("Condominio Alpha");
  });

  it("fetches a single intervention by ID", async () => {
    const mockIntervention = {
      id: "int-123",
      customerId: "cust-1",
      locationId: "loc-1",
      description: "Guasto quadro",
      priority: "urgente",
      status: "in_lavorazione",
      createdBy: "usr-1",
      updatedBy: "usr-1",
      createdAt: "2026-10-01T10:00:00.000Z",
      updatedAt: "2026-10-01T10:00:00.000Z",
    };

    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => mockIntervention,
    });

    const result = await getInterventionById("int-123");
    expect(globalThis.fetch).toHaveBeenCalledWith(
      "/api/v1/interventions/int-123",
      expect.objectContaining({ method: "GET" }),
    );
    expect(result.id).toBe("int-123");
    expect(result.priority).toBe("urgente");
  });

  it("creates a new intervention and passes CSRF token", async () => {
    const payload = {
      customerId: "cust-1",
      locationId: "loc-1",
      description: "Installazione contatore",
      priority: "media" as const,
    };

    const mockCreated = {
      id: "int-created",
      ...payload,
      status: "nuovo",
      createdBy: "usr-admin",
      updatedBy: "usr-admin",
      createdAt: "2026-10-01T10:00:00.000Z",
      updatedAt: "2026-10-01T10:00:00.000Z",
    };

    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 201,
      json: async () => mockCreated,
    });

    const result = await createIntervention(payload);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      "/api/v1/interventions",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify(payload),
      }),
    );
    expect(result.id).toBe("int-created");
    expect(result.status).toBe("nuovo");
  });

  it("triggers a status transition via API", async () => {
    const mockTransitioned = {
      id: "int-123",
      customerId: "cust-1",
      locationId: "loc-1",
      description: "Intervento",
      priority: "media",
      status: "assegnato",
      technicianId: "usr-tech-1",
      createdBy: "usr-1",
      updatedBy: "usr-1",
      createdAt: "2026-10-01T10:00:00.000Z",
      updatedAt: "2026-10-01T11:00:00.000Z",
    };

    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => mockTransitioned,
    });

    const result = await transitionInterventionStatus("int-123", {
      targetStatus: "assegnato",
      technicianId: "usr-tech-1",
    });

    expect(globalThis.fetch).toHaveBeenCalledWith(
      "/api/v1/interventions/int-123/transition",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          targetStatus: "assegnato",
          technicianId: "usr-tech-1",
        }),
      }),
    );
    expect(result.status).toBe("assegnato");
    expect(result.technicianId).toBe("usr-tech-1");
  });

  it("triggers a status transition via API without technicianId", async () => {
    const mockTransitioned = {
      id: "int-123",
      customerId: "cust-1",
      locationId: "loc-1",
      description: "Intervento",
      priority: "media",
      status: "in_viaggio",
      technicianId: "usr-tech-1",
      createdBy: "usr-1",
      updatedBy: "usr-1",
      createdAt: "2026-10-01T10:00:00.000Z",
      updatedAt: "2026-10-01T11:00:00.000Z",
    };

    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => mockTransitioned,
    });

    const result = await transitionInterventionStatus("int-123", {
      targetStatus: "in_viaggio",
    });

    expect(globalThis.fetch).toHaveBeenCalledWith(
      "/api/v1/interventions/int-123/transition",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          targetStatus: "in_viaggio",
        }),
      }),
    );
    expect(result.status).toBe("in_viaggio");
  });

  it("throws InterventionsApiError with server detail when API returns error", async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 400,
      json: async () => ({ detail: "La sede selezionata non appartiene al cliente indicato." }),
    });

    await expect(
      createIntervention({
        customerId: "cust-1",
        locationId: "loc-wrong",
        description: "Test err",
      }),
    ).rejects.toThrow("La sede selezionata non appartiene al cliente indicato.");
  });

  it("fetches Job Complete Score and billing readiness via getInterventionScore", async () => {
    const mockScoreResult = {
      score: 85,
      readyForBilling: false,
      missingMandatoryCount: 1,
      checks: [
        {
          id: "assignment",
          label: "Tecnico Assegnato",
          passed: true,
          weight: 15,
          isMandatory: true,
          details: "Assegnato a Tecnico Rossi",
        },
        {
          id: "signature",
          label: "Firma del Cliente",
          passed: false,
          weight: 20,
          isMandatory: true,
          missingDataReason: "Firma del cliente non presente nel rapportino.",
        },
      ],
    };

    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => mockScoreResult,
    });

    const { getInterventionScore } = await import("./interventions");
    const result = await getInterventionScore("int-score-test");

    expect(globalThis.fetch).toHaveBeenCalledWith(
      "/api/v1/interventions/int-score-test/score",
      expect.objectContaining({
        method: "GET",
        credentials: "include",
      }),
    );
    expect(result.score).toBe(85);
    expect(result.readyForBilling).toBe(false);
    expect(result.missingMandatoryCount).toBe(1);
    expect(result.checks.length).toBe(2);
    expect(result.checks[1].missingDataReason).toContain("Firma del cliente non presente");
  });

  it("encodes intervention IDs in path segments and hides internal details from 5xx errors", async () => {
    const unusualId = "id/with?reserved#characters";
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        id: unusualId,
        customerId: "cust-1",
        locationId: "loc-1",
        description: "Test intervention",
        priority: "media",
        status: "nuovo",
        createdBy: "usr-1",
        updatedBy: "usr-1",
        createdAt: "2026-10-01T10:00:00.000Z",
        updatedAt: "2026-10-01T10:00:00.000Z",
      }),
    } as Response);

    await getInterventionById(unusualId);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      "/api/v1/interventions/id%2Fwith%3Freserved%23characters",
      expect.objectContaining({ method: "GET" }),
    );

    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: async () => ({ detail: "postgres://internal-host/private-db" }),
    } as Response);

    await expect(getInterventions()).rejects.toMatchObject({
      name: "InterventionsApiError",
      status: 500,
      message: "Errore interno del server.",
    });
  });
});

describe("getInterventions query validation", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects invalid limits before making a request (%s)",
    async (limit) => {
      globalThis.fetch = vi.fn();
      await expect(getInterventions({ limit })).rejects.toMatchObject({
        name: "InterventionsApiError",
        status: 400,
        message: "Parametro limit non valido: usare un intero positivo.",
      });
      expect(globalThis.fetch).not.toHaveBeenCalled();
    },
  );

  it("omits a missing limit and caps valid limits at the server maximum", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ items: [], totalCount: 0 }),
    } as Response);

    await getInterventions({ limit: 500 });

    expect(globalThis.fetch).toHaveBeenCalledWith(
      "/api/v1/interventions?limit=100",
      expect.objectContaining({ method: "GET", credentials: "include" }),
    );
  });

  it("rejects overlong search and cursor filters before making a request", async () => {
    globalThis.fetch = vi.fn();

    await expect(getInterventions({ search: "x".repeat(256) })).rejects.toMatchObject({
      name: "InterventionsApiError",
      status: 400,
    });
    await expect(getInterventions({ cursor: "x".repeat(513) })).rejects.toMatchObject({
      name: "InterventionsApiError",
      status: 400,
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});

describe("getInterventionScore identifier encoding", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("encodes reserved characters in the intervention score path", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        score: 100,
        readyForBilling: true,
        checks: [],
        missingMandatoryCount: 0,
      }),
    } as Response);

    await getInterventionScore("intervention/with?reserved");

    expect(globalThis.fetch).toHaveBeenCalledWith(
      "/api/v1/interventions/intervention%2Fwith%3Freserved/score",
      expect.objectContaining({ method: "GET", credentials: "include" }),
    );
  });
});

describe("intervention API response identity validation", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it.each([undefined, null, "", "   "])(
    "rejects a missing or blank intervention ID in a successful list response (%s)",
    async (id) => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ items: [{ id }], totalCount: 1 }),
      } as Response);

      await expect(getInterventions()).rejects.toMatchObject({
        name: "InterventionsApiError",
        status: 502,
      });
    },
  );
});

describe("intervention API workflow enum validation", () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it.each([
    {
      id: "int-1",
      customerId: "cust-1",
      locationId: "loc-1",
      description: "Test intervention",
      priority: "media",
      status: "completed",
      createdBy: "usr-1",
      updatedBy: "usr-1",
      createdAt: "2026-10-01T10:00:00.000Z",
      updatedAt: "2026-10-01T10:00:00.000Z",
    },
    {
      id: "int-1",
      customerId: "cust-1",
      locationId: "loc-1",
      description: "Test intervention",
      priority: "critical",
      status: "nuovo",
      createdBy: "usr-1",
      updatedBy: "usr-1",
      createdAt: "2026-10-01T10:00:00.000Z",
      updatedAt: "2026-10-01T10:00:00.000Z",
    },
  ])("rejects unknown workflow enum values (%o)", async (item) => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ items: [item], totalCount: 1 }),
    } as Response);
    await expect(getInterventions()).rejects.toMatchObject({
      name: "InterventionsApiError",
      status: 502,
    });
  });
});

describe("intervention API successful response contract", () => {
  it("rejects an incomplete intervention list item", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ items: [{ id: "int-1" }], totalCount: 1 }),
    } as Response);

    await expect(getInterventions()).rejects.toMatchObject({
      name: "InterventionsApiError",
      status: 502,
      message: "Risposta non valida dal server degli interventi.",
    });
  });
});

describe("intervention score response validation", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it.each([
    { score: "100", readyForBilling: true, checks: [], missingMandatoryCount: 0 },
    { score: 101, readyForBilling: true, checks: [], missingMandatoryCount: 0 },
    { score: 50, readyForBilling: "yes", checks: [], missingMandatoryCount: 0 },
    {
      score: 50,
      readyForBilling: true,
      checks: [{ id: "check-1", label: "Documenti", passed: true, weight: 1, isMandatory: true }],
      missingMandatoryCount: -1,
    },
    {
      score: 50,
      readyForBilling: true,
      checks: [{ id: "check-1", label: "Documenti", passed: "yes", weight: 1, isMandatory: true }],
      missingMandatoryCount: 0,
    },
  ])("rejects malformed score DTOs (%o)", async (payload) => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => payload,
    } as Response);

    await expect(getInterventionScore("intervention-1")).rejects.toMatchObject({
      name: "InterventionsApiError",
      status: 502,
      message: "Risposta non valida del punteggio di completamento.",
    });
  });
});

describe("intervention list filter enum validation", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it.each([{ status: "completed" }, { priority: "critical" }])(
    "rejects unsupported status and priority filters before fetching (%o)",
    async (filters) => {
      globalThis.fetch = vi.fn();
      await expect(getInterventions(filters)).rejects.toMatchObject({
        name: "InterventionsApiError",
        status: 400,
      });
      expect(globalThis.fetch).not.toHaveBeenCalled();
    },
  );
});
