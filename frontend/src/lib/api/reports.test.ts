import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  fetchReports,
  createReport,
  updateDraftReport,
  deleteReport,
  fetchReportPdfBlob,
  ReportsApiError,
  mapDtoToReport,
  formatReportDateTime,
} from "./reports";
import {
  getReports,
  addReport,
  removeReport,
  updateDraftReport as updateStoredDraftReport,
} from "../reportsStorage";

describe("Frontend Reports API Client (frontend/src/lib/api/reports.ts & reportsStorage.ts)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("formatReportDateTime & mapDtoToReport", () => {
    it("formats ISO date string into DD/MM/YYYY and HH:mm", () => {
      const res = formatReportDateTime("2026-09-26", "14:30");
      expect(res.date).toBe("26/09/2026");
      expect(res.time).toBe("14:30");
      expect(res.dateTimeFormatted).toBe("26/09/2026 14:30");
    });

    it.each([
      [undefined, "14:30"],
      ["2026-02-30", "14:30"],
      ["2026-09-26", undefined],
      ["2026-09-26", "25:00"],
    ])(
      "rejects malformed server report date/time instead of fabricating values (%s, %s)",
      (date, time) => {
        expect(() => formatReportDateTime(date, time)).toThrow(ReportsApiError);
        expect(() => formatReportDateTime(date, time)).toThrow(
          "Risposta non valida dal server dei rapportini.",
        );
      },
    );

    it("correctly maps server DTO to frontend view model", () => {
      const serverDto = {
        id: "rep-100",
        date: "2026-09-26",
        time: "15:00",
        work_hours: 4.5,
        travel_hours: 1.0,
        status: "submitted" as const,
        client: {
          name: "Acme SpA",
          address: "Via Roma 1",
          city: "Milano",
        },
        technician: {
          full_name: "Mario Rossi",
        },
        materials_used: [{ name: "Cavo", quantity: 5 }],
        notes: "Installazione completata",
        created_at: "2026-09-26T15:00:00.000Z",
      };

      const mapped = mapDtoToReport(serverDto);
      expect(mapped.id).toBe("rep-100");
      expect(mapped.date).toBe("26/09/2026");
      expect(mapped.time).toBe("15:00");
      expect(mapped.work_hours).toBe(4.5);
      expect(mapped.travel_hours).toBe(1.0);
      expect(mapped.client.name).toBe("Acme SpA");
      expect(mapped.technician.full_name).toBe("Mario Rossi");
      expect(mapped.materials_used).toEqual([{ name: "Cavo", quantity: 5 }]);
    });

    it.each([undefined, null, "pending", ""])(
      "rejects a missing or unsupported report status instead of promoting it to submitted (%s)",
      (status) => {
        const serverDto = {
          id: "rep-invalid-status",
          date: "2026-09-26",
          time: "15:00",
          work_hours: 2,
          travel_hours: 0,
          status,
          client: { name: "Cliente Test" },
          technician: { full_name: "Tecnico Test" },
          materials_used: [],
          created_at: "2026-09-26T15:00:00.000Z",
        };

        let thrown: unknown;
        try {
          mapDtoToReport(serverDto as unknown as Parameters<typeof mapDtoToReport>[0]);
        } catch (error) {
          thrown = error;
        }
        expect(thrown).toBeInstanceOf(ReportsApiError);
        expect(thrown).toMatchObject({
          status: 502,
          message: "Risposta non valida dal server dei rapportini.",
        });
      },
    );

    it.each([undefined, null, "", "not-a-timestamp"])(
      "rejects a missing or invalid created_at timestamp instead of fabricating the current time (%s)",
      (createdAt) => {
        const serverDto = {
          id: "rep-invalid-created-at",
          date: "2026-09-26",
          time: "15:00",
          work_hours: 2,
          travel_hours: 0,
          status: "submitted" as const,
          client: { name: "Cliente Test" },
          technician: { full_name: "Tecnico Test" },
          materials_used: [],
          created_at: createdAt,
        };

        expect(() =>
          mapDtoToReport(serverDto as unknown as Parameters<typeof mapDtoToReport>[0]),
        ).toThrow(ReportsApiError);
      },
    );

    it.each([
      { work_hours: undefined, travel_hours: 0 },
      { work_hours: "2", travel_hours: 0 },
      { work_hours: 2, travel_hours: undefined },
      { work_hours: 2, travel_hours: -1 },
    ])(
      "rejects malformed report hour totals instead of silently converting them to zero (%o)",
      (hours) => {
        const serverDto = {
          id: "rep-invalid-hours",
          date: "2026-09-26",
          time: "15:00",
          status: "submitted" as const,
          client: { name: "Cliente Test" },
          technician: { full_name: "Tecnico Test" },
          materials_used: [],
          created_at: "2026-09-26T15:00:00.000Z",
          ...hours,
        };

        expect(() =>
          mapDtoToReport(serverDto as unknown as Parameters<typeof mapDtoToReport>[0]),
        ).toThrow(ReportsApiError);
      },
    );

    it("preserves intervention_id when present in server DTO", () => {
      const serverDto = {
        id: "rep-101",
        date: "2026-09-26",
        time: "15:00",
        work_hours: 2,
        travel_hours: 0,
        status: "submitted" as const,
        intervention_id: "int-uuid-123",
        client: { name: "Acme SpA" },
        technician: { full_name: "Mario Rossi" },
        materials_used: [],
        created_at: "2026-09-26T15:00:00.000Z",
      };

      const mapped = mapDtoToReport(serverDto);
      expect(mapped.intervention_id).toBe("int-uuid-123");
    });

    it("handles server DTO without intervention_id correctly and leaves field undefined", () => {
      const serverDto = {
        id: "rep-102",
        date: "2026-09-26",
        time: "15:00",
        work_hours: 2,
        travel_hours: 0,
        status: "submitted" as const,
        client: { name: "Acme SpA" },
        technician: { full_name: "Mario Rossi" },
        materials_used: [],
        created_at: "2026-09-26T15:00:00.000Z",
      };

      const mapped = mapDtoToReport(serverDto);
      expect(mapped.intervention_id).toBeUndefined();
      expect(mapped.id).toBe("rep-102");
    });
  });

  describe("fetchReports & getReports (Server-Authoritative)", () => {
    it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])(
      "rejects an invalid report limit before making a request (%s)",
      async (limit) => {
        global.fetch = vi.fn();

        await expect(fetchReports(limit)).rejects.toMatchObject({
          name: "ReportsApiError",
          status: 400,
          message: "Parametro limit non valido: usare un intero tra 1 e 1000.",
        });
        expect(global.fetch).not.toHaveBeenCalled();
      },
    );

    it("fetches reports from /api/v1/reports and returns mapped array", async () => {
      const mockReportsDto = [
        {
          id: "rep-001",
          date: "2026-09-26",
          time: "10:00",
          work_hours: 3,
          travel_hours: 0.5,
          status: "approved",
          client: { name: "Cliente Alpha", address: "Via 1" },
          technician: { full_name: "Tecnico 1" },
          materials_used: [],
          created_at: "2026-09-26T10:00:00.000Z",
        },
      ];

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => mockReportsDto,
      });

      const result = await fetchReports();
      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining("/api/v1/reports?limit=1000"),
        expect.objectContaining({
          method: "GET",
          credentials: "include",
        }),
      );
      expect(result.length).toBe(1);
      expect(result[0].id).toBe("rep-001");
      expect(result[0].client.name).toBe("Cliente Alpha");
    });

    it("returns empty array when server returns empty array (no mock seeds fallback)", async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => [],
      });

      const result = await getReports();
      expect(result).toEqual([]);
    });

    it.each([null, { reports: [] }, "not-an-array"])(
      "throws instead of presenting a malformed success payload as an empty report list",
      async (payload) => {
        global.fetch = vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => payload,
        });

        await expect(fetchReports()).rejects.toMatchObject({
          name: "ReportsApiError",
          status: 502,
          message: "Risposta non valida dal server dei rapportini.",
        });
      },
    );

    it("throws ReportsApiError on 500 server error without returning mock data", async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        json: async () => ({ detail: "Database connection failed" }),
      });

      await expect(getReports()).rejects.toThrow("Errore interno del server.");
    });

    it("throws ReportsApiError on network failure", async () => {
      global.fetch = vi.fn().mockRejectedValue(new Error("Failed to fetch"));

      await expect(getReports()).rejects.toThrow(/Failed to fetch|Impossibile connettersi/);
    });
  });

  describe("createReport & addReport", () => {
    it("sends POST with snake_case payload and returns server-created report", async () => {
      const createdServerDto = {
        id: "rep-created-999",
        date: "2026-09-26",
        time: "14:00",
        work_hours: 5,
        travel_hours: 1,
        status: "submitted",
        client: { name: "Nuova Impresa Srl", address: "Corso Francia 10" },
        technician: { full_name: "Tecnico Server" },
        materials_used: [{ name: "Tubi", quantity: 3 }],
        notes: "Lavori eseguiti",
        created_at: "2026-09-26T14:00:00.000Z",
      };

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 201,
        json: async () => createdServerDto,
      });

      const result = await addReport({
        clientName: "Nuova Impresa Srl",
        clientAddress: "Corso Francia 10",
        hours: 5,
        travelHours: 1,
        date: "2026-09-26",
        time: "14:00",
        notes: "Lavori eseguiti",
        materials: [{ name: "Tubi", quantity: 3 }],
        status: "submitted",
      });

      expect(global.fetch).toHaveBeenCalledWith(
        "/api/v1/reports",
        expect.objectContaining({
          method: "POST",
          credentials: "include",
          body: JSON.stringify({
            client_name: "Nuova Impresa Srl",
            client_address: "Corso Francia 10",
            work_hours: 5,
            travel_hours: 1,
            date: "2026-09-26",
            time: "14:00",
            status: "submitted",
            notes: "Lavori eseguiti",
            materials_status: "used",
            materials_used: [{ name: "Tubi", quantity: 3 }],
          }),
        }),
      );

      expect(result.id).toBe("rep-created-999");
      expect(result.client.name).toBe("Nuova Impresa Srl");
    });

    it("rejects approved status during creation instead of silently downgrading it", async () => {
      global.fetch = vi.fn();
      await expect(
        addReport({
          clientName: "Cliente Test",
          hours: 2,
          status: "approved",
        }),
      ).rejects.toThrow(/Stato rapportino/i);
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it.each(["not-a-date", "31/02/2026", "2026-02-30"])(
      "rejects invalid supplied report date %s instead of silently using today",
      async (date) => {
        global.fetch = vi.fn();
        await expect(
          addReport({
            clientName: "Cliente Test",
            hours: 2,
            date,
            time: "10:00",
          }),
        ).rejects.toThrow(/Data rapportino/i);
        expect(global.fetch).not.toHaveBeenCalled();
      },
    );

    it.each(["25:00", "12:60", "not-a-time"])(
      "rejects invalid supplied report time %s instead of silently using the current time",
      async (time) => {
        global.fetch = vi.fn();
        await expect(
          addReport({
            clientName: "Cliente Test",
            hours: 2,
            date: "2026-09-26",
            time,
          }),
        ).rejects.toThrow(/Ora rapportino/i);
        expect(global.fetch).not.toHaveBeenCalled();
      },
    );

    it("sends explicit materials_status 'none' when confirmed zero materials used", async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 201,
        json: async () => ({
          id: "rep-no-materials",
          date: "2026-09-26",
          time: "10:00",
          work_hours: 2,
          travel_hours: 0,
          status: "submitted",
          client: { name: "Cliente Alpha" },
          technician: { full_name: "Tecnico" },
          materials_status: "none",
          materials_used: [],
          created_at: "2026-09-26T10:00:00.000Z",
        }),
      });

      const res = await addReport({
        clientName: "Cliente Alpha",
        hours: 2,
        date: "2026-09-26",
        time: "10:00",
        materialsStatus: "none",
        materials: [],
      });

      expect(global.fetch).toHaveBeenCalledWith(
        "/api/v1/reports",
        expect.objectContaining({
          body: expect.stringContaining('"materials_status":"none"'),
        }),
      );
      expect(res.materials_status).toBe("none");
    });

    it("sends explicit materials_status 'unverified' when verification has not been performed", async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 201,
        json: async () => ({
          id: "rep-unverified-materials",
          date: "2026-09-26",
          time: "10:00",
          work_hours: 2,
          travel_hours: 0,
          status: "submitted",
          client: { name: "Cliente Alpha" },
          technician: { full_name: "Tecnico" },
          materials_status: "unverified",
          materials_used: [],
          created_at: "2026-09-26T10:00:00.000Z",
        }),
      });

      const res = await addReport({
        clientName: "Cliente Alpha",
        hours: 2,
        date: "2026-09-26",
        time: "10:00",
        materialsStatus: "unverified",
        materials: [],
      });

      expect(global.fetch).toHaveBeenCalledWith(
        "/api/v1/reports",
        expect.objectContaining({
          body: expect.stringContaining('"materials_status":"unverified"'),
        }),
      );
      expect(res.materials_status).toBe("unverified");
    });

    it("throws ReportsApiError on 400 validation failure and propagates server message", async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 400,
        json: async () => ({ detail: "Nome cliente non valido o vuoto." }),
      });

      await expect(
        addReport({
          clientName: "",
          hours: 2,
        }),
      ).rejects.toThrow("Il nome del cliente è obbligatorio per il rapportino.");
    });

    it("sends intervention_id in backend payload when interventionId is specified in AddReportInput", async () => {
      let sentBody: { intervention_id?: string; [key: string]: unknown } | null = null;
      global.fetch = vi.fn().mockImplementation(async (_url: string, options?: RequestInit) => {
        sentBody = JSON.parse((options?.body as string) || "{}");
        return {
          ok: true,
          status: 201,
          json: async () => ({
            id: "rep-with-intervention",
            intervention_id: "int-uuid-888",
            date: "2026-09-26",
            time: "10:00",
            work_hours: 3,
            travel_hours: 0,
            status: "submitted",
            client: { name: "Cliente Intervento" },
            technician: { full_name: "Tecnico" },
            materials_used: [],
            created_at: "2026-09-26T10:00:00.000Z",
          }),
        };
      });

      const res = await addReport({
        clientName: "Cliente Intervento",
        interventionId: "int-uuid-888",
        hours: 3,
        date: "2026-09-26",
        time: "10:00",
      });

      expect((sentBody as unknown as { intervention_id?: string }).intervention_id).toBe(
        "int-uuid-888",
      );
      expect(res.intervention_id).toBe("int-uuid-888");
    });

    it("maintains legacy payload without intervention_id when interventionId is omitted", async () => {
      let sentBody: { intervention_id?: string; [key: string]: unknown } | null = null;
      global.fetch = vi.fn().mockImplementation(async (_url: string, options?: RequestInit) => {
        sentBody = JSON.parse((options?.body as string) || "{}");
        return {
          ok: true,
          status: 201,
          json: async () => ({
            id: "rep-legacy-777",
            date: "2026-09-26",
            time: "10:00",
            work_hours: 2,
            travel_hours: 0,
            status: "submitted",
            client: { name: "Cliente Legacy" },
            technician: { full_name: "Tecnico" },
            materials_used: [],
            created_at: "2026-09-26T10:00:00.000Z",
          }),
        };
      });

      const res = await addReport({
        clientName: "Cliente Legacy",
        hours: 2,
        date: "2026-09-26",
        time: "10:00",
      });

      expect("intervention_id" in ((sentBody || {}) as Record<string, unknown>)).toBe(false);
      expect(
        (sentBody as unknown as { intervention_id?: string })?.intervention_id,
      ).toBeUndefined();
      expect(res.intervention_id).toBeUndefined();
    });
  });

  describe("updateDraftReport", () => {
    it("sends a tenant-scoped draft PATCH without client-controlled ownership fields", async () => {
      const dto = {
        id: "rep-draft-12",
        date: "2026-09-26",
        time: "10:00",
        work_hours: 2,
        travel_hours: 0.5,
        status: "draft" as const,
        client: { name: "Cliente Bozza", address: "Via Roma 1" },
        technician: { full_name: "Tecnico Server" },
        materials_used: [{ name: "Cavo", quantity: 2 }],
        materials_status: "used" as const,
        notes: "Da completare",
        created_at: "2026-09-26T10:00:00.000Z",
      };
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => dto,
      });
      const payload = {
        client_name: "Cliente Bozza",
        client_address: "Via Roma 1",
        work_hours: 2,
        travel_hours: 0.5,
        date: "2026-09-26",
        time: "10:00",
        status: "draft" as const,
        notes: "Da completare",
        materials_status: "used" as const,
        materials_used: [{ name: "Cavo", quantity: 2 }],
      };

      const result = await updateDraftReport("rep-draft-12", payload);
      expect(result.id).toBe("rep-draft-12");
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/v1/reports/rep-draft-12",
        expect.objectContaining({
          method: "PATCH",
          credentials: "include",
          body: JSON.stringify(payload),
        }),
      );
      const [, options] = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [
        string,
        RequestInit,
      ];
      expect(JSON.parse(options.body as string)).not.toHaveProperty("company_id");
      expect(JSON.parse(options.body as string)).not.toHaveProperty("technician_id");
    });

    it("surfaces a server rejection when the report is no longer editable", async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 400,
        json: async () => ({ detail: "È possibile modificare soltanto un rapportino in bozza." }),
      });
      await expect(
        updateDraftReport("rep-submitted", {
          client_name: "Cliente",
          work_hours: 2,
          travel_hours: 0,
          date: "2026-09-26",
          time: "10:00",
          status: "draft",
          materials_status: "none",
          materials_used: [],
        }),
      ).rejects.toThrow("È possibile modificare soltanto un rapportino in bozza.");
    });
  });

  describe("reportsStorage.updateDraftReport date contract", () => {
    it("converts the UI-formatted DD/MM/YYYY date to the API YYYY-MM-DD contract", async () => {
      let sentBody: Record<string, unknown> | null = null;
      global.fetch = vi.fn().mockImplementation(async (_url: string, options?: RequestInit) => {
        sentBody = JSON.parse((options?.body as string) || "{}") as Record<string, unknown>;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            id: "rep-draft-date",
            date: "2026-09-26",
            time: "14:30",
            work_hours: 2,
            travel_hours: 0.5,
            status: "draft",
            client: { name: "Cliente Bozza", address: "Via Roma 1", city: "Roma" },
            technician: { full_name: "Tecnico Server" },
            materials_status: "none",
            materials_used: [],
            notes: "Bozza aggiornata",
            created_at: "2026-09-26T14:30:00.000Z",
          }),
        };
      });

      const result = await updateStoredDraftReport("rep-draft-date", {
        clientName: "Cliente Bozza",
        clientAddress: "Via Roma 1",
        clientCity: "Roma",
        hours: 2,
        travelHours: 0.5,
        status: "draft",
        notes: "Bozza aggiornata",
        materialsStatus: "none",
        materials: [],
        date: "26/09/2026",
        time: "14:30",
      });

      expect(result.id).toBe("rep-draft-date");
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/v1/reports/rep-draft-date",
        expect.objectContaining({ method: "PATCH", credentials: "include" }),
      );
      expect(sentBody).toMatchObject({
        date: "2026-09-26",
        time: "14:30",
        status: "draft",
        materials_status: "none",
        materials_used: [],
      });
      expect(sentBody).not.toHaveProperty("company_id");
      expect(sentBody).not.toHaveProperty("technician_id");
    });
  });

  describe("deleteReport & removeReport", () => {
    it("sends DELETE request to /api/v1/reports/:id and succeeds on 200", async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ message: "Rapportino eliminato con successo" }),
      });

      const res = await removeReport("rep-delete-01");
      expect(res).toBe(true);
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/v1/reports/rep-delete-01",
        expect.objectContaining({
          method: "DELETE",
          credentials: "include",
        }),
      );
    });

    it("throws ReportsApiError when DELETE fails with 404", async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
        json: async () => ({ detail: "Rapportino non trovato" }),
      });

      await expect(removeReport("rep-nonexistent")).rejects.toThrow("Rapportino non trovato.");
    });
  });

  describe("fetchReportPdfBlob", () => {
    it("fetches PDF blob successfully", async () => {
      const mockBlob = new Blob(["%PDF-1.4 mock content"], { type: "application/pdf" });
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        blob: async () => mockBlob,
      });

      const blob = await fetchReportPdfBlob("rep-001");
      expect(blob).toBe(mockBlob);
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/v1/reports/rep-001/pdf",
        expect.objectContaining({
          method: "GET",
          credentials: "include",
        }),
      );
    });
    it("passes the AbortSignal to the PDF request", async () => {
      const controller = new AbortController();
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        blob: async () => new Blob(["%PDF-1.4 mock content"], { type: "application/pdf" }),
      });

      await fetchReportPdfBlob("rep-abort-signal", controller.signal);

      expect(global.fetch).toHaveBeenCalledWith(
        "/api/v1/reports/rep-abort-signal/pdf",
        expect.objectContaining({ signal: controller.signal }),
      );
    });

    it("preserves AbortError when a PDF request is cancelled", async () => {
      const controller = new AbortController();
      global.fetch = vi.fn(
        (_input: RequestInfo | URL, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener(
              "abort",
              () => reject(new DOMException("The operation was aborted.", "AbortError")),
              { once: true },
            );
          }),
      );

      const request = fetchReportPdfBlob("rep-cancelled", controller.signal);
      controller.abort();

      await expect(request).rejects.toMatchObject({ name: "AbortError" });
    });

    it("rejects a successful HTML response instead of returning it as a PDF", async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        blob: async () => new Blob(["<!doctype html>error"], { type: "application/pdf" }),
      });

      await expect(fetchReportPdfBlob("rep-html")).rejects.toMatchObject({
        name: "ReportsApiError",
        status: 502,
        message: "La risposta del server non contiene un documento PDF valido.",
      });
    });

    it("rejects a successful response with a non-PDF content type", async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        blob: async () => new Blob(["%PDF-1.7 valid"], { type: "text/html" }),
      });

      await expect(fetchReportPdfBlob("rep-content-type")).rejects.toMatchObject({
        name: "ReportsApiError",
        status: 502,
      });
    });
  });
});

describe("fetchReportPdfBlob report ID encoding", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("encodes reserved characters in the PDF endpoint report ID", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      blob: async () => new Blob(["%PDF-1.7 valid"], { type: "application/pdf" }),
    });

    await fetchReportPdfBlob("report/with?reserved");

    expect(global.fetch).toHaveBeenCalledWith(
      "/api/v1/reports/report%2Fwith%3Freserved/pdf",
      expect.objectContaining({ method: "GET", credentials: "include" }),
    );
  });
});

describe("fetchReportPdfBlob minimum payload validation", () => {
  it("rejects a PDF signature without enough bytes to be a valid document", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      blob: async () => new Blob(["%PDF-"], { type: "application/pdf" }),
    } as Response);

    await expect(fetchReportPdfBlob("rep-short-pdf")).rejects.toMatchObject({
      name: "ReportsApiError",
      status: 502,
      message: "La risposta del server non contiene un documento PDF valido.",
    });
  });
});

describe("mapDtoToReport identity validation", () => {
  it.each([undefined, null, "", "   "])(
    "rejects a missing or blank report ID instead of exposing an unusable record (%s)",
    (id) => {
      const dto = {
        id,
        date: "2026-09-26",
        time: "15:00",
        work_hours: 2,
        travel_hours: 0,
        status: "submitted" as const,
        client: { name: "Cliente Test" },
        technician: { full_name: "Tecnico Test" },
        materials_used: [],
        created_at: "2026-09-26T15:00:00.000Z",
      };

      expect(() => mapDtoToReport(dto as unknown as Parameters<typeof mapDtoToReport>[0])).toThrow(
        ReportsApiError,
      );
    },
  );
});

describe("report materials DTO validation", () => {
  const validReport = {
    id: "rep-material-validation",
    date: "2026-09-26",
    time: "15:00",
    work_hours: 2,
    travel_hours: 0,
    status: "submitted" as const,
    client: { name: "Cliente Test" },
    technician: { full_name: "Tecnico Test" },
    materials_used: [],
    created_at: "2026-09-26T15:00:00.000Z",
  };

  it.each(["invalid", "", null])("rejects unsupported materials status (%s)", (materialsStatus) => {
    expect(() =>
      mapDtoToReport({
        ...validReport,
        materials_status: materialsStatus,
      } as unknown as Parameters<typeof mapDtoToReport>[0]),
    ).toThrow(ReportsApiError);
  });

  it.each([
    null,
    "not-an-array",
    [{ name: "", quantity: 1 }],
    [{ name: "Cavo", quantity: Number.NaN }],
    [{ name: "Cavo", quantity: -1 }],
  ])("rejects malformed materials instead of returning an empty list (%o)", (materials) => {
    expect(() =>
      mapDtoToReport({
        ...validReport,
        materials_used: materials,
      } as unknown as Parameters<typeof mapDtoToReport>[0]),
    ).toThrow(ReportsApiError);
  });
});

describe("report DTO required party validation", () => {
  const validDto = {
    id: "report-1",
    date: "2026-12-30",
    time: "10:30",
    work_hours: 1,
    travel_hours: 0,
    status: "draft" as const,
    client: { name: "Cliente Test" },
    technician: { full_name: "Tecnico Test" },
    materials_used: [],
    created_at: "2026-12-30T10:30:00.000Z",
  };

  it.each(["client", "technician"] as const)(
    "rejects a DTO with missing %s identity instead of fabricating a placeholder",
    (field) => {
      const malformed = { ...validDto, [field]: undefined };
      expect(() =>
        mapDtoToReport(malformed as unknown as Parameters<typeof mapDtoToReport>[0]),
      ).toThrow(ReportsApiError);
      expect(() =>
        mapDtoToReport(malformed as unknown as Parameters<typeof mapDtoToReport>[0]),
      ).toThrow("Risposta non valida dal server dei rapportini.");
    },
  );
});

describe("report optional DTO field validation", () => {
  const validDto = {
    id: "report-optional-fields",
    date: "2026-12-30",
    time: "10:30",
    work_hours: 1,
    travel_hours: 0,
    status: "draft" as const,
    client: { name: "Cliente Test" },
    technician: { full_name: "Tecnico Test" },
    materials_used: [],
    created_at: "2026-12-30T10:30:00.000Z",
  };

  it.each([
    { notes: 42 },
    { customer_id: "   " },
    { location_id: 7 },
    { intervention_id: null },
    { client: { name: "Cliente Test", address: 123 } },
    { client: { name: "Cliente Test", city: false } },
  ])("rejects malformed optional report fields (%o)", (fields) => {
    const malformed = { ...validDto, ...fields };
    expect(() =>
      mapDtoToReport(malformed as unknown as Parameters<typeof mapDtoToReport>[0]),
    ).toThrow(ReportsApiError);
  });
});

describe("fetchReports limit bounds", () => {
  it.each([0, -1, 1001, Number.MAX_SAFE_INTEGER + 1, 1.5])(
    "rejects an invalid or oversized limit %s before making a request",
    async (limit) => {
      globalThis.fetch = vi.fn();
      await expect(fetchReports(limit)).rejects.toMatchObject({
        name: "ReportsApiError",
        status: 400,
      });
      expect(globalThis.fetch).not.toHaveBeenCalled();
    },
  );

  it("allows the maximum supported report list limit", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [],
    } as Response);

    await expect(fetchReports(1000)).resolves.toEqual([]);
    expect(fetchSpy).toHaveBeenCalledWith("/api/v1/reports?limit=1000", expect.any(Object));
    fetchSpy.mockRestore();
  });
});

describe("reports API malformed successful JSON", () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("normalizes an unreadable successful response to a safe 502 API error", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: vi.fn().mockRejectedValue(new SyntaxError("internal parser detail")),
    } as unknown as Response);

    await expect(fetchReports()).rejects.toMatchObject({
      name: "ReportsApiError",
      status: 502,
      message: "Risposta non valida dal server dei rapportini.",
    });
  });
});
