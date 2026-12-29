import { describe, it, expect, vi, beforeEach } from "vitest";
import { CompanyService } from "./company.service";
import { IDatabaseAdapter } from "../db";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import { CompanyRecord } from "../types";

describe("CompanyService Domain Logic & Role Enforcement", () => {
  let mockDb: IDatabaseAdapter;
  let companyService: CompanyService;
  let sampleCompany: CompanyRecord;

  beforeEach(() => {
    sampleCompany = {
      id: "comp-001",
      name: "Impianti Alpha Srl",
      vatNumber: "12345678901",
      address: "Via Roma 10, Milano",
      defaultHourlyRate: 50,
      reportFooterNotes: "Note test",
      stripeSubscriptionStatus: "active",
      maxUsers: 5,
      featurePdfExport: true,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };

    mockDb = {
      findCompanyById: vi.fn().mockImplementation(async (id: string) => {
        if (id === sampleCompany.id) return { ...sampleCompany, logoDataUrl: null };
        return null;
      }),
      findCompanyWithLogoById: vi.fn().mockImplementation(async (id: string) => {
        if (id === sampleCompany.id) return { ...sampleCompany };
        return null;
      }),
      updateCompany: vi.fn().mockImplementation(async (id: string, updates: any) => {
        if (id === sampleCompany.id) {
          sampleCompany = { ...sampleCompany, ...updates };
          return { ...sampleCompany };
        }
        return null;
      }),
    } as unknown as IDatabaseAdapter;

    companyService = new CompanyService(mockDb);
  });

  it("claims a trial grant by VAT once setup completes and prevents changing that identity", async () => {
    sampleCompany = {
      ...sampleCompany,
      address: "",
      stripeSubscriptionStatus: "Non configurato",
      trialStartedAt: "2026-12-12T10:00:00.000Z",
      trialEndsAt: "2026-12-26T10:00:00.000Z",
      trialGrantKey: "a".repeat(64),
      contactEmail: "office@example.test",
      contactPhone: "+39 061234567",
      serviceArea: "Roma e provincia",
      serviceCategories: ["installazione"],
      locale: "it-IT",
      timeZone: "Europe/Rome",
    };

    const claimed = await companyService.updateCompanySettings(
      "comp-001",
      { address: "Via Roma 10, Milano", vatNumber: "IT 123.456.78901" },
      "owner",
    );
    expect(claimed.trialGrantKey).toMatch(/^vat:[a-f0-9]{64}$/);

    await expect(
      companyService.updateCompanySettings("comp-001", { vatNumber: "10987654321" }, "owner"),
    ).rejects.toThrow(/non può essere rimossa o modificata/i);
  });

  it("returns a conflict when a concurrent VAT claim loses the atomic persistence race", async () => {
    const now = Date.now();
    sampleCompany = {
      ...sampleCompany,
      address: "",
      stripeSubscriptionStatus: "Non configurato",
      trialStartedAt: new Date(now - 1000).toISOString(),
      trialEndsAt: new Date(now + 14 * 24 * 60 * 60 * 1000).toISOString(),
      trialGrantKey: "a".repeat(64),
      contactEmail: "office@example.test",
      contactPhone: "+39 061234567",
      serviceArea: "Roma e provincia",
      serviceCategories: ["installazione"],
      locale: "it-IT",
      timeZone: "Europe/Rome",
    };
    vi.mocked(mockDb.updateCompany).mockResolvedValue(null);

    await expect(
      companyService.updateCompanySettings(
        "comp-001",
        { address: "Via Roma 10, Milano", vatNumber: "IT 123.456.78901" },
        "owner",
      ),
    ).rejects.toThrow(ConflictError);
  });

  it("retrieves company settings by ID", async () => {
    const res = await companyService.getCompanySettings("comp-001");
    expect(res.id).toBe("comp-001");
    expect(res.name).toBe("Impianti Alpha Srl");
  });

  it("throws NotFoundError if company does not exist", async () => {
    await expect(companyService.getCompanySettings("comp-999")).rejects.toThrow(NotFoundError);
  });

  it("uses the lightweight lookup when logo data is not requested", async () => {
    const result = await companyService.getCompanySettings("comp-001", false);
    expect(result.logoDataUrl).toBeNull();
    expect(mockDb.findCompanyById).toHaveBeenCalledWith("comp-001");
    expect(mockDb.findCompanyWithLogoById).not.toHaveBeenCalled();
  });

  it("validates and persists the operational company setup profile", async () => {
    const updated = await companyService.updateCompanySettings(
      "comp-001",
      {
        contactEmail: "  UFFICIO@EXAMPLE.TEST ",
        contactPhone: "+39 06 1234567",
        serviceArea: " Roma e provincia ",
        serviceCategories: ["installazione", "manutenzione"],
        locale: "it-IT",
        timeZone: "Europe/Rome",
      },
      "owner",
    );

    expect(updated).toMatchObject({
      contactEmail: "ufficio@example.test",
      contactPhone: "+39 06 1234567",
      serviceArea: "Roma e provincia",
      serviceCategories: ["installazione", "manutenzione"],
      locale: "it-IT",
      timeZone: "Europe/Rome",
    });
  });

  it("rejects unsupported company service categories without writing any profile fields", async () => {
    await expect(
      companyService.updateCompanySettings(
        "comp-001",
        {
          contactEmail: "ufficio@example.test",
          contactPhone: "+39 06 1234567",
          serviceArea: "Roma e provincia",
          serviceCategories: ["invented-service"],
        },
        "owner",
      ),
    ).rejects.toThrow(ValidationError);

    expect(mockDb.updateCompany).not.toHaveBeenCalled();
  });

  it("updates standard settings for admin role", async () => {
    const updated = await companyService.updateCompanySettings(
      "comp-001",
      { name: "Alpha Renovated Srl", defaultHourlyRate: 60 },
      "admin"
    );
    expect(updated.name).toBe("Alpha Renovated Srl");
    expect(updated.defaultHourlyRate).toBe(60);
  });

  it.each(["", "   "])("rejects empty company address %j to preserve setup access", async (address) => {
    await expect(
      companyService.updateCompanySettings("comp-001", { address }, "admin")
    ).rejects.toThrow(ValidationError);
    expect(sampleCompany.address).toBe("Via Roma 10, Milano");
    expect(mockDb.updateCompany).not.toHaveBeenCalled();
  });

  it("rejects invalid hourly rate", async () => {
    await expect(
      companyService.updateCompanySettings("comp-001", { defaultHourlyRate: -10 }, "admin")
    ).rejects.toThrow(ValidationError);
  });

  it("ignores maxUsers update if user is not superadmin", async () => {
    const updated = await companyService.updateCompanySettings(
      "comp-001",
      { maxUsers: 100 },
      "admin"
    );
    expect(updated.maxUsers).toBe(5); // unchanged
  });

  it("allows maxUsers update if user is superadmin", async () => {
    const updated = await companyService.updateCompanySettings(
      "comp-001",
      { maxUsers: 100 },
      "superadmin"
    );
    expect(updated.maxUsers).toBe(100);
  });
  it("assigns a known commercial plan and synchronizes the server-side seat cap", async () => {
    const updated = await companyService.updateCompanySettings(
      "comp-001",
      { subscriptionPlanId: "team" },
      "superadmin",
    );

    expect(updated.subscriptionPlanId).toBe("team");
    expect(updated.maxUsers).toBe(6);
    expect(updated.stripeSubscriptionStatus).toBe("active");
    expect(mockDb.updateCompany).toHaveBeenCalledWith(
      "comp-001",
      expect.objectContaining({ subscriptionPlanId: "team", maxUsers: 6 }),
    );
  });

  it("rejects a custom seat cap in the same update as a commercial plan assignment", async () => {
    await expect(
      companyService.updateCompanySettings("comp-001", { subscriptionPlanId: "starter", maxUsers: 99 }, "superadmin"),
    ).rejects.toThrow(/limite utenti è determinato dal piano commerciale/i);
    expect(mockDb.updateCompany).not.toHaveBeenCalled();
    expect(sampleCompany.maxUsers).toBe(5);
    expect(sampleCompany.subscriptionPlanId).toBeUndefined();
  });

  it("rejects commercial plan assignment by a tenant administrator", async () => {
    await expect(
      companyService.updateCompanySettings(
        "comp-001",
        { subscriptionPlanId: "business" },
        "admin",
      ),
    ).rejects.toThrow(/superadmin/i);

    expect(mockDb.updateCompany).not.toHaveBeenCalled();
  });

  it("rejects unknown commercial plan identifiers without persistence", async () => {
    await expect(
      companyService.updateCompanySettings(
        "comp-001",
        { subscriptionPlanId: "enterprise" as any },
        "superadmin",
      ),
    ).rejects.toThrow(ValidationError);

    expect(mockDb.updateCompany).not.toHaveBeenCalled();
  });

  it.each([0, -1, 1.5, 0.5, 2_147_483_648])(
    "rejects non-integer or unsafe maxUsers value %s for superadmin",
    async (maxUsers) => {
      await expect(
        companyService.updateCompanySettings("comp-001", { maxUsers }, "superadmin")
      ).rejects.toThrow(ValidationError);
    },
  );

  it("persists a valid PNG company logo for PDF branding", async () => {
    const logoDataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC";
    const updated = await companyService.updateCompanySettings(
      "comp-001",
      { logoDataUrl },
      "admin",
    );
    expect(updated.logoDataUrl).toBe(logoDataUrl);
  });

  it("does not expose an existing company logo to plans without branding entitlement", async () => {
    sampleCompany = {
      ...sampleCompany,
      subscriptionPlanId: "team",
      logoDataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC",
    };
    mockDb.findCompanyWithLogoById.mockResolvedValue(sampleCompany);

    const result = await companyService.getCompanySettings("comp-001");

    expect(result.logoDataUrl).toBeNull();
  });

  it("denies company branding for an assigned Team plan without persistence", async () => {
    sampleCompany = { ...sampleCompany, subscriptionPlanId: "team" };
    const logoDataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC";

    await expect(
      companyService.updateCompanySettings("comp-001", { logoDataUrl }, "admin"),
    ).rejects.toThrow(/logo aziendale.*business/i);

    expect(mockDb.updateCompany).not.toHaveBeenCalled();
  });

  it("rejects SVG or malformed company logo uploads", async () => {
    await expect(
      companyService.updateCompanySettings(
        "comp-001",
        { logoDataUrl: "data:image/svg+xml;base64,PHN2Zy8+" },
        "admin",
      ),
    ).rejects.toThrow(ValidationError);
  });

  it("rejects oversized JPEG logo dimensions before image decoding", async () => {
    const jpegHeader = Buffer.from([
      0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08,
      0x03, 0xe8, // height: 1000
      0x0b, 0xb8, // width: 3000
      0x01, 0x01, 0x11, 0x00,
    ]);
    const logoDataUrl = `data:image/jpeg;base64,${jpegHeader.toString("base64")}`;
    await expect(
      companyService.updateCompanySettings("comp-001", { logoDataUrl }, "admin"),
    ).rejects.toThrow("2048");
  });

  it("rejects oversized logo dimensions before image decoding", async () => {
    const pngHeader = Buffer.alloc(24);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(pngHeader, 0);
    pngHeader.writeUInt32BE(13, 8);
    pngHeader.write("IHDR", 12, "ascii");
    pngHeader.writeUInt32BE(4096, 16);
    pngHeader.writeUInt32BE(4096, 20);
    const logoDataUrl = `data:image/png;base64,${pngHeader.toString("base64")}`;
    await expect(
      companyService.updateCompanySettings("comp-001", { logoDataUrl }, "admin"),
    ).rejects.toThrow("2048");
  });

  describe("operational company profile validation rejects invalid input without writes", () => {
    it.each([
      ["malformed contact email", { contactEmail: "not-an-email" }],
      ["empty contact email", { contactEmail: "   " }],
      ["contact phone with letters", { contactPhone: "+39 ABC 1234567" }],
      ["contact phone with too few digits", { contactPhone: "12345" }],
      ["too-short service area", { serviceArea: " " }],
      ["empty service categories", { serviceCategories: [] }],
      ["duplicate service categories", { serviceCategories: ["installazione", "installazione"] }],
      ["unsupported locale", { locale: "en-US" }],
      ["unsupported time zone", { timeZone: "Mars/Olympus" }],
    ])("rejects %s", async (_caseName, input) => {
      await expect(
        companyService.updateCompanySettings("comp-001", input, "owner"),
      ).rejects.toThrow(ValidationError);

      expect(mockDb.updateCompany).not.toHaveBeenCalled();
    });
  });

});
