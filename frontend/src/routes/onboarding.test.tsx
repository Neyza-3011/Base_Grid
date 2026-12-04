import { describe, expect, it, vi } from "vitest";
import { loadCompanySettings } from "./onboarding";

const validSettings = {
  name: "Elettro Rossi",
  vat_number: "IT12345678901",
  address: "Via Roma 10",
  contact_email: "info@rossi.example",
  contact_phone: "+39 061234567",
  service_area: "Roma",
  service_categories: ["installazione"],
  locale: "it-IT",
  time_zone: "Europe/Rome",
  setup_complete: false,
  default_hourly_rate: "85.5",
  report_footer_notes: "",
};

function response(body: unknown, ok = true): Response {
  return {
    ok,
    json: async () => body,
  } as Response;
}

describe("loadCompanySettings", () => {
  it("normalizes a valid settings response and converts the hourly rate to a number", async () => {
    const fetcher = vi.fn().mockResolvedValue(response(validSettings));

    const settings = await loadCompanySettings(fetcher as unknown as typeof fetch);

    expect(settings).toMatchObject({
      name: "Elettro Rossi",
      service_categories: ["installazione"],
      setup_complete: false,
      default_hourly_rate: 85.5,
    });
    expect(fetcher).toHaveBeenCalledWith("/api/v1/company/settings?include_logo=false", {
      credentials: "include",
      headers: { Accept: "application/json" },
    });
  });

  it("rejects malformed service categories instead of silently accepting them", async () => {
    const fetcher = vi.fn().mockResolvedValue(
      response({ ...validSettings, service_categories: ["installazione", 42] }),
    );

    await expect(loadCompanySettings(fetcher as unknown as typeof fetch)).rejects.toThrow(
      "Le categorie di servizio ricevute non sono valide.",
    );
  });

  it("rejects a missing or non-boolean setup completion flag", async () => {
    const fetcher = vi.fn().mockResolvedValue(
      response({ ...validSettings, setup_complete: "false" }),
    );

    await expect(loadCompanySettings(fetcher as unknown as typeof fetch)).rejects.toThrow(
      "Lo stato della configurazione aziendale ricevuto non è valido.",
    );
  });

  it.each([{}, "not-a-number", -1, 10001])(
    "rejects an invalid hourly rate (%s)",
    async (default_hourly_rate) => {
      const fetcher = vi.fn().mockResolvedValue(
        response({ ...validSettings, default_hourly_rate }),
      );

      await expect(loadCompanySettings(fetcher as unknown as typeof fetch)).rejects.toThrow(
        "La tariffa oraria predefinita ricevuta non è valida.",
      );
    },
  );

  it("distinguishes an HTTP failure from a valid empty settings object", async () => {
    const fetcher = vi.fn().mockResolvedValue(response({}, false));

    await expect(loadCompanySettings(fetcher as unknown as typeof fetch)).rejects.toThrow(
      "Impossibile leggere le impostazioni aziendali.",
    );
  });
});
