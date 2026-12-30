import { describe, expect, it, vi } from "vitest";
import { addReport, formatLocalDateISO, updateDraftReport } from "./reportsStorage";

describe("formatLocalDateISO", () => {
  it("formats the local calendar date without converting through UTC", () => {
    const date = new Date(2026, 10, 10, 0, 15, 0);
    expect(formatLocalDateISO(date)).toBe("2026-11-10");
  });

  it("pads month and day", () => {
    expect(formatLocalDateISO(new Date(2026, 0, 5, 12, 0, 0))).toBe("2026-01-05");
  });
});

describe("updateDraftReport date and time validation", () => {
  it.each(["31/02/2026", "2026-02-30", "1899-12-31", "2101-01-01"])(
    "rejects invalid or unsupported draft date %s before making an API request",
    async (date) => {
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      await expect(
        updateDraftReport("rep-draft", {
          clientName: "Cliente Test",
          hours: 2,
          date,
          time: "10:00",
        }),
      ).rejects.toThrow(/Data rapportino/i);
      expect(fetchSpy).not.toHaveBeenCalled();
      fetchSpy.mockRestore();
    },
  );

  it.each(["25:00", "12:60", "not-a-time"])(
    "rejects invalid draft time %s before making an API request",
    async (time) => {
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      await expect(
        updateDraftReport("rep-draft", {
          clientName: "Cliente Test",
          hours: 2,
          date: "2026-06-05",
          time,
        }),
      ).rejects.toThrow(/Ora rapportino/i);
      expect(fetchSpy).not.toHaveBeenCalled();
      fetchSpy.mockRestore();
    },
  );

  it("normalizes a valid draft date and single-digit hour before sending it", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        id: "rep-draft",
        date: "2026-06-05",
        time: "09:05",
        work_hours: 2,
        travel_hours: 0,
        status: "draft",
        client: { name: "Cliente Test" },
        technician: { full_name: "Tecnico Test" },
        materials_used: [],
        created_at: "2026-06-05T09:05:00.000Z",
      }),
    } as Response);

    await updateDraftReport("rep-draft", {
      clientName: "Cliente Test",
      hours: 2,
      date: "05/06/2026",
      time: "9:05",
    });

    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/v1/reports/rep-draft",
      expect.objectContaining({
        method: "PATCH",
        body: expect.stringContaining('"date":"2026-06-05"'),
      }),
    );
    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/v1/reports/rep-draft",
      expect.objectContaining({ body: expect.stringContaining('"time":"09:05"') }),
    );
    fetchSpy.mockRestore();
  });
});

describe("report work and travel hour validation", () => {
  it.each([Number.NaN, Number.POSITIVE_INFINITY, -0.1, 24.1])(
    "rejects invalid work hours %s before creating a report",
    async (hours) => {
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      await expect(addReport({ clientName: "Cliente Test", hours })).rejects.toThrow(
        /Ore di lavoro non valide/i,
      );
      expect(fetchSpy).not.toHaveBeenCalled();
      fetchSpy.mockRestore();
    },
  );

  it.each([Number.NaN, Number.NEGATIVE_INFINITY, -1, 24.01])(
    "rejects invalid travel hours %s before creating a report",
    async (travelHours) => {
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      await expect(
        addReport({ clientName: "Cliente Test", hours: 2, travelHours }),
      ).rejects.toThrow(/Ore di viaggio non valide/i);
      expect(fetchSpy).not.toHaveBeenCalled();
      fetchSpy.mockRestore();
    },
  );

  it("rejects invalid hours while updating a draft before making an API request", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    await expect(
      updateDraftReport("rep-draft", {
        clientName: "Cliente Test",
        hours: -1,
        travelHours: 2,
        date: "2026-06-05",
        time: "10:00",
      }),
    ).rejects.toThrow(/Ore di lavoro non valide/i);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe("addReport status validation", () => {
  it("rejects an approved status before making an API request", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    await expect(
      addReport({
        clientName: "Cliente Test",
        hours: 2,
        status: "approved" as unknown as Parameters<typeof addReport>[0]["status"],
      }),
    ).rejects.toThrow(/Stato rapportino non valido/i);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe("addReport required client and linked entity validation", () => {
  it.each(["", "   "])(
    "rejects a blank client name (%j) before calling the API",
    async (clientName) => {
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      await expect(addReport({ clientName, hours: 1 })).rejects.toThrow(
        "Il nome del cliente è obbligatorio per il rapportino.",
      );
      expect(fetchSpy).not.toHaveBeenCalled();
      fetchSpy.mockRestore();
    },
  );

  it.each([
    { customerId: " " },
    { locationId: "  " },
    { interventionId: "" },
  ])(
    "rejects a supplied blank linked entity identifier (%o)",
    async (fields) => {
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      await expect(
        addReport({ clientName: "Cliente Test", hours: 1, ...fields }),
      ).rejects.toThrow(/identificativo/i);
      expect(fetchSpy).not.toHaveBeenCalled();
      fetchSpy.mockRestore();
    },
  );

  it("includes valid customer and location IDs in the create request", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => ({
        id: "report-linked",
        date: "2026-12-30",
        time: "10:00",
        work_hours: 1,
        travel_hours: 0,
        status: "submitted",
        client: { name: "Cliente Test" },
        technician: { full_name: "Tecnico Test" },
        materials_used: [],
        created_at: "2026-12-30T10:00:00.000Z",
      }),
    } as Response);

    await addReport({
      clientName: "Cliente Test",
      customerId: " customer-1 ",
      locationId: " location-1 ",
      hours: 1,
    });

    const [, options] = fetchSpy.mock.calls[0];
    const payload = JSON.parse(String(options?.body));
    expect(payload.customer_id).toBe("customer-1");
    expect(payload.location_id).toBe("location-1");
    fetchSpy.mockRestore();
  });
});
