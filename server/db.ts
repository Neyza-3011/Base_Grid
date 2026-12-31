import { randomUUID } from "crypto";
import { createCompanyTrial } from "./company-trial";
import { assertCompanyTrialVatIdentityImmutable } from "./company-trial-identity";
import {
  AuthTokenRecord,
  AuthTokenType,
  CompanyRecord,
  CreateTeamMemberWithInviteParams,
  InviteTokenRecord,
  ReportRecord,
  UserRecord,
  UserRole,
  CustomerRecord,
  LocationRecord,
  AssetRecord,
  AssetType,
  AssetStatus,
  InterventionRecord,
  InterventionPriority,
  InterventionStatus,
  AdminAuditEventRecord,
  CreateAdminAuditEventInput,
  CompanyLifecycleMutationResult,
  TenantDeletionImpact,
} from "./types";
import { hashPassword, normalizeEmail } from "./security";
import { tokenStore } from "./token-store";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "./errors";
import { config, ServerConfig } from "./config";
import { getRuntimeMode } from "./runtime-mode";
import { IDatabaseAdapter, TransactionClient, PostgresAdapter, DeleteReportWithRegressionResult, UpdateDraftReportResult } from "./db-postgres";

export { IDatabaseAdapter, TransactionClient, PostgresAdapter };
export class DatabaseStore implements IDatabaseAdapter {
  private users: Map<string, UserRecord> = new Map();
  private companies: Map<string, CompanyRecord> = new Map();
  private reports: Map<string, ReportRecord> = new Map();
  private authTokens: Map<string, AuthTokenRecord> = new Map();
  private inviteTokens: Map<string, InviteTokenRecord> = new Map();
  private customers: Map<string, CustomerRecord> = new Map();
  private locations: Map<string, LocationRecord> = new Map();
  private assets: Map<string, AssetRecord> = new Map();
  private interventions: Map<string, InterventionRecord> = new Map();
  private adminAuditEvents: Map<string, AdminAuditEventRecord> = new Map();
  public tokenStore = tokenStore;

  constructor() {
    const mode = getRuntimeMode();
    if (mode === "production") {
      throw new Error("CRITICAL SECURITY ERROR: DatabaseStore (in-memory) cannot be used in production. PostgreSQL adapter is required.");
    }
    this.seedInitialData();
  }

  public seedInitialData() {
    this.users.clear();
    this.companies.clear();
    this.reports.clear();
    this.authTokens.clear();
    this.inviteTokens.clear();
    this.customers.clear();
    this.locations.clear();
    this.assets.clear();
    this.interventions.clear();
    this.adminAuditEvents.clear();
    this.tokenStore.reset();

    const now = new Date().toISOString();

    const masterCompanyId = "comp-master-001";
    const masterCompany: CompanyRecord = {
      id: masterCompanyId,
      name: config.SUPERADMIN_COMPANY_NAME,
      vatNumber: "00000000000",
      address: "Admin Network",
      defaultHourlyRate: 0,
      reportFooterNotes: "",
      contactEmail: "",
      contactPhone: "",
      serviceArea: "",
      serviceCategories: [],
      locale: "it-IT",
      timeZone: "Europe/Rome",
      stripeSubscriptionStatus: "Master",
      maxUsers: 999,
      featurePdfExport: true,
      createdAt: now,
      updatedAt: now,
    };
    this.companies.set(masterCompanyId, masterCompany);

    const { hash: saHash, salt: saSalt } = hashPassword(config.SUPERADMIN_PASSWORD);
    const superAdminUser: UserRecord = {
      id: "usr-superadmin-001",
      email: normalizeEmail(config.SUPERADMIN_EMAIL),
      fullName: "System SuperAdmin",
      role: "superadmin",
      platformRole: "ceo",
      companyId: masterCompanyId,
      companyName: masterCompany.name,
      passwordHash: saHash,
      salt: saSalt,
      isActive: true,
      provider: "local",
      emailConfirmed: true,
      phoneNumber: "+39 02 1234567",
      createdAt: now,
      updatedAt: now,
      authVersion: 0,
    };
    this.users.set(superAdminUser.id, superAdminUser);

    const demoCompanyId = "comp-rossi-001";
    const demoCompany: CompanyRecord = {
      id: demoCompanyId,
      name: "Rossi Impianti Srl",
      vatNumber: "IT12345678901",
      address: "Via Milano 12, Milano",
      defaultHourlyRate: 50,
      reportFooterNotes: "Garanzia 24 mesi su tutti i lavori e materiali installati.",
      contactEmail: "info@rossi-impianti.example",
      contactPhone: "+39 02 1234567",
      serviceArea: "Milano e provincia",
      serviceCategories: ["installazione", "manutenzione", "verifiche-collaudi"],
      locale: "it-IT",
      timeZone: "Europe/Rome",
      stripeSubscriptionStatus: "Attivo (Piano Team Pro)",
      maxUsers: 10,
      featurePdfExport: true,
      createdAt: now,
      updatedAt: now,
    };
    this.companies.set(demoCompanyId, demoCompany);

    const { hash: admHash, salt: admSalt } = hashPassword("Password123!");
    const adminUser: UserRecord = {
      id: "usr-rossi-admin",
      email: normalizeEmail("admin@rossi.it"),
      fullName: "Marco Rossi",
      role: "admin",
      companyId: demoCompanyId,
      companyName: demoCompany.name,
      passwordHash: admHash,
      salt: admSalt,
      isActive: true,
      provider: "local",
      emailConfirmed: true,
      phoneNumber: "+39 333 1234567",
      createdAt: now,
      updatedAt: now,
      authVersion: 0,
    };
    this.users.set(adminUser.id, adminUser);

    const { hash: techHash, salt: techSalt } = hashPassword("Password123!");
    const techUser: UserRecord = {
      id: "usr-rossi-tech",
      email: normalizeEmail("tech@rossi.it"),
      fullName: "Luca Bianchi",
      role: "technician",
      companyId: demoCompanyId,
      companyName: demoCompany.name,
      passwordHash: techHash,
      salt: techSalt,
      isActive: true,
      provider: "local",
      emailConfirmed: true,
      phoneNumber: "+39 333 7654321",
      createdAt: now,
      updatedAt: now,
      authVersion: 0,
    };
    this.users.set(techUser.id, techUser);
  }


  public async incrementUserAuthVersion(userId: string): Promise<number | null> {
    const user = this.users.get(userId);
    if (!user) return null;
    user.authVersion = (user.authVersion || 0) + 1;
    user.updatedAt = new Date().toISOString();
    this.users.set(userId, user);
    return user.authVersion;
  }

  public async updatePasswordAndIncrementAuthVersion(
    userId: string,
    passwordHash: string,
    salt: string,
    profileUpdates?: Partial<Pick<UserRecord, "fullName" | "email" | "phoneNumber" | "emailConfirmed" | "avatarDataUrl">>,
  ): Promise<UserRecord | null> {
    const user = this.users.get(userId);
    if (!user) return null;

    user.passwordHash = passwordHash;
    user.salt = salt;
    user.authVersion = (user.authVersion || 0) + 1;
    user.updatedAt = new Date().toISOString();

    if (profileUpdates?.fullName !== undefined) user.fullName = profileUpdates.fullName;
    if (profileUpdates?.email !== undefined) user.email = profileUpdates.email;
    if (profileUpdates?.phoneNumber !== undefined) user.phoneNumber = profileUpdates.phoneNumber;
    if (profileUpdates?.emailConfirmed !== undefined) user.emailConfirmed = profileUpdates.emailConfirmed;
    if (profileUpdates?.avatarDataUrl !== undefined) user.avatarDataUrl = profileUpdates.avatarDataUrl;

    this.users.set(userId, user);
    return { ...user };
  }

  public async findUserById(id: string): Promise<UserRecord | null> {
    const user = this.users.get(id);
    return user || null;
  }

  private findUserByEmailSync(email: string): UserRecord | null {
    const normalized = normalizeEmail(email);
    for (const user of this.users.values()) {
      if (user.email === normalized && user.isDeleted !== true) return user;
    }
    return null;
  }

  public async findUserByEmail(email: string): Promise<UserRecord | null> {
    return this.findUserByEmailSync(email);
  }

  private revokeInviteTokensByEmailSync(companyId: string, email: string): void {
    const normalized = normalizeEmail(email);
    for (const [hash, token] of this.inviteTokens.entries()) {
      if (token.companyId === companyId && token.invitedEmail === normalized && !token.consumed && !token.revoked) {
        token.revoked = true;
        this.inviteTokens.set(hash, token);
      }
    }
  }

  public async createUser(params: any): Promise<{ user: UserRecord; company: CompanyRecord }> {
    const normalized = normalizeEmail(params.email);
    // Keep duplicate check and insertion in one synchronous turn. Awaiting the
    // async public lookup here lets concurrent registrations both pass the check.
    if (this.findUserByEmailSync(normalized)) {
      throw new Error("Email already registered");
    }

    const now = new Date().toISOString();
    const companyId = `comp-${randomUUID()}`;

    const newCompany: CompanyRecord = {
      id: companyId,
      name: params.companyName.trim() || "Azienda Senza Nome",
      vatNumber: "",
      address: "",
      defaultHourlyRate: 45,
      reportFooterNotes: "",
      contactEmail: "",
      contactPhone: "",
      serviceArea: "",
      serviceCategories: [],
      locale: "it-IT",
      timeZone: "Europe/Rome",
      stripeSubscriptionStatus: "Non configurato",
      maxUsers: 5,
      ...createCompanyTrial(now, normalized),
      featurePdfExport: true,
      createdAt: now,
      updatedAt: now,
    };
    this.companies.set(companyId, newCompany);

    const { hash, salt } = hashPassword(params.password);
    const userId = `usr-${randomUUID()}`;

    const newUser: UserRecord = {
      id: userId,
      email: normalized,
      fullName: params.fullName.trim(),
      role: params.role || "admin",
      companyId: companyId,
      companyName: newCompany.name,
      passwordHash: hash,
      salt: salt,
      isActive: true,
      provider: params.provider || "local",
      emailConfirmed: Boolean(params.emailConfirmed ?? false),
      phoneNumber: params.phoneNumber || "",
      createdAt: now,
      updatedAt: now,
      authVersion: 0,
    };
    this.users.set(userId, newUser);

    return { user: newUser, company: newCompany };
  }

  public async createGoogleUser(params: any): Promise<{ user: UserRecord; company: CompanyRecord }> {
    const normalized = normalizeEmail(params.email);
    // Do not yield between checking email uniqueness and inserting the user.
    const existing = this.findUserByEmailSync(normalized);
    if (existing) {
      if (existing.provider !== "google") {
        throw new Error("Account exists with non-Google provider");
      }
      const company = await this.findCompanyById(existing.companyId);
      return { user: existing, company: company! };
    }

    const now = new Date().toISOString();
    const companyId = `comp-${randomUUID()}`;
    const companyName = params.companyName || `${params.fullName} Team`;

    const newCompany: CompanyRecord = {
      id: companyId,
      name: companyName,
      vatNumber: "",
      address: "",
      defaultHourlyRate: 50,
      reportFooterNotes: "",
      contactEmail: "",
      contactPhone: "",
      serviceArea: "",
      serviceCategories: [],
      locale: "it-IT",
      timeZone: "Europe/Rome",
      stripeSubscriptionStatus: "Non configurato",
      maxUsers: 5,
      ...createCompanyTrial(now, normalized),
      featurePdfExport: true,
      createdAt: now,
      updatedAt: now,
    };
    this.companies.set(companyId, newCompany);

    const { hash, salt } = hashPassword(randomUUID());
    const userId = `usr-g-${randomUUID()}`;

    const newUser: UserRecord = {
      id: userId,
      email: normalized,
      fullName: params.fullName,
      role: "owner",
      companyId: companyId,
      companyName: newCompany.name,
      passwordHash: hash,
      salt: salt,
      isActive: true,
      provider: "google",
      emailConfirmed: true,
      phoneNumber: "",
      createdAt: now,
      updatedAt: now,
      authVersion: 0,
    };
    this.users.set(userId, newUser);

    return { user: newUser, company: newCompany };
  }

  public async updateUser(id: string, updates: Partial<UserRecord>): Promise<UserRecord | null> {
    const user = this.users.get(id);
    if (!user) return null;

    const updated: UserRecord = {
      ...user,
      ...updates,
      // Platform authority can only be set by trusted bootstrap/migration paths.
      platformRole: user.platformRole ?? null,
      updatedAt: new Date().toISOString(),
    };
    this.users.set(id, updated);
    return updated;
  }

  public async updateUserAndIncrementAuthVersion(
    id: string,
    updates: Partial<UserRecord>,
  ): Promise<UserRecord | null> {
    const user = this.users.get(id);
    if (!user) return null;

    // Match the PostgreSQL adapter: stale verification links must be invalidated
    // before the changed email can become the user's pending verification target.
    for (const token of this.authTokens.values()) {
      if (token.userId === id && token.type === "email_verification" && !token.consumed) {
        token.consumed = true;
        token.consumedAt = new Date().toISOString();
      }
    }

    const updated: UserRecord = {
      ...user,
      ...updates,
      // Platform authority can only be set by trusted bootstrap/migration paths.
      platformRole: user.platformRole ?? null,
      authVersion: (user.authVersion || 0) + 1,
      updatedAt: new Date().toISOString(),
    };
    this.users.set(id, updated);
    return { ...updated };
  }

  public async findCompanyById(id: string): Promise<CompanyRecord | null> {
    const company = this.companies.get(id);
    if (!company) return null;
    return { ...company, logoDataUrl: null };
  }

  public async findCompanyWithLogoById(id: string): Promise<CompanyRecord | null> {
    const company = this.companies.get(id);
    return company ? { ...company } : null;
  }

  public async updateCompany(id: string, updates: Partial<CompanyRecord>): Promise<CompanyRecord | null> {
    const company = this.companies.get(id);
    if (!company) return null;

    assertCompanyTrialVatIdentityImmutable(company, updates);

    if (updates.trialGrantKey) {
      for (const other of this.companies.values()) {
        if (other.id !== id && other.trialGrantKey === updates.trialGrantKey) {
          throw new ConflictError("Trial grant identity already exists");
        }
      }
    }

    const updated: CompanyRecord = {
      ...company,
      ...updates,
      updatedAt: new Date().toISOString(),
    };
    this.companies.set(id, updated);
    return updated;
  }


  public async updateCompanyWithAudit(
    id: string,
    updates: Partial<CompanyRecord>,
    audit: CreateAdminAuditEventInput,
  ): Promise<CompanyRecord | null> {
    const editableFields = [
      "name",
      "vatNumber",
      "trialGrantKey",
      "address",
      "defaultHourlyRate",
      "reportFooterNotes",
    ] as const;
    if (
      !id ||
      audit.targetType !== "company" ||
      audit.targetId !== id ||
      !audit.actorUserId ||
      !audit.action ||
      Object.keys(updates).some((key) => !editableFields.includes(key as typeof editableFields[number]))
    ) {
      throw new Error("ADMIN_AUDIT_INVALID_INPUT");
    }

    if (updates.trialGrantKey) {
      for (const other of this.companies.values()) {
        if (other.id !== id && other.trialGrantKey === updates.trialGrantKey) {
          throw new ConflictError("Trial grant identity already exists");
        }
      }
    }

    const current = this.companies.get(id);
    if (!current) return null;
    assertCompanyTrialVatIdentityImmutable(current, updates);
    const changedFields = editableFields.filter(
      (key) => updates[key] !== undefined && updates[key] !== current[key],
    );
    if (changedFields.length === 0) return { ...current, logoDataUrl: current.logoDataUrl ?? null };

    await this.createAdminAuditEvent({
      ...audit,
      metadata: { changedFields: changedFields.join(",") },
    });
    const updated: CompanyRecord = {
      ...current,
      ...Object.fromEntries(changedFields.map((key) => [key, updates[key]])),
      updatedAt: new Date().toISOString(),
    };
    this.companies.set(id, updated);
    return { ...updated };
  }

  public async setCompanyActiveWithAudit(
    companyId: string,
    isActive: boolean,
    audit: CreateAdminAuditEventInput,
  ): Promise<CompanyRecord | null> {
    if (
      !companyId ||
      audit.targetType !== "company" ||
      audit.targetId !== companyId ||
      !audit.actorUserId ||
      !audit.action
    ) {
      throw new Error("ADMIN_AUDIT_INVALID_INPUT");
    }
    const current = this.companies.get(companyId);
    if (!current) return null;
    if (current.deletionScheduledAt) {
      throw new ConflictError("L'azienda ha un'eliminazione programmata. Usa il flusso di ripristino.");
    }
    if ((current.isActive ?? true) === isActive) return current;

    await this.createAdminAuditEvent({
      ...audit,
      metadata: { ...(audit.metadata ?? {}), isActive },
    });
    const now = new Date().toISOString();
    for (const user of this.users.values()) {
      if (user.companyId === companyId) {
        this.users.set(user.id, {
          ...user,
          authVersion: (user.authVersion || 0) + 1,
          updatedAt: now,
        });
      }
    }
    const updated: CompanyRecord = { ...current, isActive, updatedAt: now };
    this.companies.set(companyId, updated);
    return updated;
  }

  public async scheduleCompanyDeletionWithAudit(
    companyId: string,
    audit: CreateAdminAuditEventInput,
  ): Promise<CompanyLifecycleMutationResult | null> {
    if (!companyId || audit.targetType !== "company" || audit.targetId !== companyId || !audit.actorUserId || audit.action !== "tenant.deletion.scheduled") {
      throw new Error("ADMIN_AUDIT_INVALID_INPUT");
    }
    const current = this.companies.get(companyId);
    if (!current) return null;
    if (current.deletionScheduledAt) return { company: { ...current }, changed: false };
    const now = new Date();
    const scheduledAt = now.toISOString();
    const purgeAfter = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();
    const previousUsers = Array.from(this.users.values())
      .filter((user) => user.companyId === companyId)
      .map((user) => ({ ...user }));
    const auditPromise = this.createAdminAuditEvent({
      ...audit,
      metadata: { recoveryWindowDays: 30, purgeAfter },
    });
    const updated: CompanyRecord = {
      ...current,
      isActive: false,
      deletionScheduledAt: scheduledAt,
      purgeAfter,
      deletionPreviousIsActive: current.isActive !== false,
      updatedAt: scheduledAt,
    };
    this.companies.set(companyId, updated);
    for (const user of this.users.values()) {
      if (user.companyId === companyId) {
        this.users.set(user.id, { ...user, authVersion: (user.authVersion || 0) + 1, updatedAt: scheduledAt });
      }
    }
    try {
      await auditPromise;
    } catch (error) {
      this.companies.set(companyId, current);
      for (const user of previousUsers) this.users.set(user.id, user);
      throw error;
    }
    return { company: { ...updated }, changed: true };
  }

  public async restoreCompanyDeletionWithAudit(
    companyId: string,
    audit: CreateAdminAuditEventInput,
  ): Promise<CompanyLifecycleMutationResult | null> {
    if (!companyId || audit.targetType !== "company" || audit.targetId !== companyId || !audit.actorUserId || audit.action !== "tenant.deletion.restored") {
      throw new Error("ADMIN_AUDIT_INVALID_INPUT");
    }
    const current = this.companies.get(companyId);
    if (!current) return null;
    if (!current.deletionScheduledAt || !current.purgeAfter) return { company: { ...current }, changed: false };
    if (new Date(current.purgeAfter).getTime() <= Date.now()) {
      throw new ConflictError("Il periodo di recupero di 30 giorni è scaduto; il ripristino non è più consentito.");
    }
    const now = new Date().toISOString();
    const restoredActive = current.deletionPreviousIsActive !== false;
    const previousUsers = Array.from(this.users.values())
      .filter((user) => user.companyId === companyId)
      .map((user) => ({ ...user }));
    const auditPromise = this.createAdminAuditEvent({
      ...audit,
      metadata: { restoredActive },
    });
    const updated: CompanyRecord = {
      ...current,
      isActive: restoredActive,
      deletionScheduledAt: null,
      purgeAfter: null,
      deletionPreviousIsActive: null,
      updatedAt: now,
    };
    this.companies.set(companyId, updated);
    for (const user of this.users.values()) {
      if (user.companyId === companyId) {
        this.users.set(user.id, { ...user, authVersion: (user.authVersion || 0) + 1, updatedAt: now });
      }
    }
    try {
      await auditPromise;
    } catch (error) {
      this.companies.set(companyId, current);
      for (const user of previousUsers) this.users.set(user.id, user);
      throw error;
    }
    return { company: { ...updated }, changed: true };
  }

  public async getTenantDeletionImpact(companyId: string): Promise<TenantDeletionImpact | null> {
    if (!this.companies.has(companyId)) return null;
    const users = Array.from(this.users.values()).filter((item) => item.companyId === companyId);
    return {
      users: users.length,
      customers: Array.from(this.customers.values()).filter((item) => item.companyId === companyId).length,
      locations: Array.from(this.locations.values()).filter((item) => item.companyId === companyId).length,
      assets: Array.from(this.assets.values()).filter((item) => item.companyId === companyId).length,
      interventions: Array.from(this.interventions.values()).filter((item) => item.companyId === companyId).length,
      reports: Array.from(this.reports.values()).filter((item) => item.companyId === companyId).length,
    };
  }

  public async permanentlyEraseCompanyWithAudit(
    companyId: string,
    confirmationCompanyId: string,
    audit: CreateAdminAuditEventInput,
  ): Promise<TenantDeletionImpact | null> {
    if (
      !companyId || confirmationCompanyId !== companyId ||
      audit.targetType !== "company" || audit.targetId !== companyId ||
      !audit.actorUserId || audit.action !== "tenant.purge.completed"
    ) {
      throw new ForbiddenError("Conferma o parametri di cancellazione non validi.");
    }
    const company = this.companies.get(companyId);
    if (!company) return null;
    if (!company.deletionScheduledAt || !company.purgeAfter) {
      throw new ConflictError("Prima di cancellare definitivamente devi pianificare l'eliminazione.");
    }
    if (new Date(company.purgeAfter).getTime() > Date.now()) {
      throw new ConflictError("La finestra di recupero di 30 giorni non è ancora scaduta.");
    }
    const companyUsers = Array.from(this.users.values()).filter((item) => item.companyId === companyId);
    if (companyUsers.some((item) => item.platformRole === "ceo" || item.role === "superadmin")) {
      throw new ForbiddenError("Non è consentito cancellare l'identità della piattaforma.");
    }
    if (!this.users.has(audit.actorUserId)) throw new Error("ADMIN_AUDIT_ACTOR_NOT_FOUND");

    const impact: TenantDeletionImpact = {
      users: companyUsers.length,
      customers: Array.from(this.customers.values()).filter((item) => item.companyId === companyId).length,
      locations: Array.from(this.locations.values()).filter((item) => item.companyId === companyId).length,
      assets: Array.from(this.assets.values()).filter((item) => item.companyId === companyId).length,
      interventions: Array.from(this.interventions.values()).filter((item) => item.companyId === companyId).length,
      reports: Array.from(this.reports.values()).filter((item) => item.companyId === companyId).length,
    };
    const metadata = { ...impact, backupCopies: "may_remain_until_provider_retention" };
    // These synchronous in-memory audit writes and map mutations occur before yielding,
    // keeping duplicate purge attempts from both passing the existence check.
    const startedAudit = this.createAdminAuditEvent({
      ...audit,
      action: "tenant.purge.started",
      metadata,
    });
    const completedAudit = this.createAdminAuditEvent({
      ...audit,
      action: "tenant.purge.completed",
      metadata,
    });
    const userIds = new Set(companyUsers.map((item) => item.id));
    for (const [id, report] of this.reports.entries()) if (report.companyId === companyId) this.reports.delete(id);
    for (const [id, item] of this.interventions.entries()) if (item.companyId === companyId) this.interventions.delete(id);
    for (const [id, item] of this.assets.entries()) if (item.companyId === companyId) this.assets.delete(id);
    for (const [id, item] of this.locations.entries()) if (item.companyId === companyId) this.locations.delete(id);
    for (const [id, item] of this.customers.entries()) if (item.companyId === companyId) this.customers.delete(id);
    for (const [id, item] of this.inviteTokens.entries()) if (item.companyId === companyId || userIds.has(item.invitedBy)) this.inviteTokens.delete(id);
    for (const [id, item] of this.authTokens.entries()) if (userIds.has(item.userId)) this.authTokens.delete(id);
    for (const [id, event] of this.adminAuditEvents.entries()) {
      if (event.actorUserId !== null && userIds.has(event.actorUserId)) this.adminAuditEvents.delete(id);
    }
    for (const userId of userIds) this.users.delete(userId);
    this.companies.delete(companyId);
    await Promise.all([startedAudit, completedAudit]);
    return impact;
  }

  public async getAllTenants(): Promise<CompanyRecord[]> {
    return Array.from(this.companies.values()).map((company) => ({
      ...company,
      logoDataUrl: null,
    }));
  }

  public async getReportsByCompany(companyId: string, limit: number = 100): Promise<ReportRecord[]> {
    const list: ReportRecord[] = [];
    for (const r of this.reports.values()) {
      if (r.companyId === companyId) {
        list.push(r);
      }
    }
    list.sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
    return list.slice(0, limit);
  }

  public async createReport(companyId: string, data: Partial<ReportRecord>): Promise<ReportRecord> {
    if (data.interventionId) {
      const intervention = this.interventions.get(data.interventionId);
      if (!intervention || intervention.companyId !== companyId) {
        throw new BadRequestError("Intervento non trovato o non accessibile.");
      }
      if (intervention.status === "fatturato") {
        throw new BadRequestError("Non è possibile creare un rapportino per un intervento già fatturato.");
      }
      if (
        (data.customerId != null && data.customerId !== intervention.customerId) ||
        (data.locationId != null && data.locationId !== intervention.locationId)
      ) {
        throw new ConflictError("L'intervento è cambiato durante la creazione del rapportino. Ricarica e riprova.");
      }
    }

    const now = new Date().toISOString();
    const id = data.id || `REP-${randomUUID()}`;

    const newReport: ReportRecord = {
      id,
      companyId,
      date: data.date || new Date().toLocaleDateString("it-IT"),
      time: data.time || new Date().toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" }),
      workHours: data.workHours || 0,
      travelHours: data.travelHours || 0,
      status: data.status || "submitted",
      customerId: data.customerId,
      locationId: data.locationId,
      interventionId: data.interventionId,
      client: {
        name: data.client?.name || "Cliente",
        address: data.client?.address || "",
        city: data.client?.city || "",
      },
      technician: {
        fullName: data.technician?.fullName || "Tecnico",
      },
      materialsStatus: data.materialsStatus || "unverified",
      materialsUsed: data.materialsUsed || [],
      notes: data.notes || "",
      signatureBase64: data.signatureBase64,
      createdAt: now,
    };

    this.reports.set(id, newReport);
    return newReport;
  }

  public async getReportByInterventionId(companyId: string, interventionId: string): Promise<ReportRecord | null> {
    for (const r of this.reports.values()) {
      if (r.companyId === companyId && r.interventionId === interventionId) {
        return r;
      }
    }
    return null;
  }

  public async getReportsByInterventionIdsAndCompany(interventionIds: string[], companyId: string): Promise<ReportRecord[]> {
    if (!companyId) throw new Error("DB_CONTRACT_ERROR: missing companyId in getReportsByInterventionIdsAndCompany");
    if (interventionIds.length === 0) return [];
    const ids = new Set(interventionIds);
    return Array.from(this.reports.values()).filter(
      (report) => report.companyId === companyId && Boolean(report.interventionId) && ids.has(report.interventionId!),
    );
  }

  public async getReportById(companyId: string, reportId: string): Promise<ReportRecord | null> {
    if (!companyId || !reportId) {
      throw new Error("DB_CONTRACT_ERROR: missing companyId/reportId in getReportById");
    }
    const report = this.reports.get(reportId);
    if (!report || report.companyId !== companyId) {
      return null;
    }
    return report;
  }

  /**
   * Updates only a tenant-owned draft. The synchronous status check and map write
   * prevent this in-memory adapter from overwriting a report already submitted.
   */
  public async updateDraftReport(
    companyId: string,
    reportId: string,
    updates: Partial<ReportRecord>,
  ): Promise<UpdateDraftReportResult> {
    if (!companyId || !reportId) {
      throw new Error("DB_CONTRACT_ERROR: missing companyId/reportId in updateDraftReport");
    }
    const current = this.reports.get(reportId);
    if (!current || current.companyId !== companyId) return { status: "not_found" };
    if (current.status !== "draft") return { status: "not_draft" };

    const updated: ReportRecord = {
      ...current,
      date: updates.date ?? current.date,
      time: updates.time ?? current.time,
      workHours: updates.workHours ?? current.workHours,
      travelHours: updates.travelHours ?? current.travelHours,
      client: updates.client ?? current.client,
      materialsStatus: updates.materialsStatus ?? current.materialsStatus,
      materialsUsed: updates.materialsUsed ?? current.materialsUsed,
      notes: updates.notes ?? current.notes,
      status: updates.status === "submitted" ? "submitted" : "draft",
      signatureBase64: updates.signatureBase64 ?? current.signatureBase64,
    };
    this.reports.set(reportId, updated);
    return { status: "updated", report: updated };
  }

  public async deleteReport(companyId: string, reportId: string): Promise<boolean> {
    if (!companyId || !reportId) {
      throw new Error("DB_CONTRACT_ERROR: missing companyId/reportId in deleteReport");
    }
    const report = this.reports.get(reportId);
    if (!report || report.companyId !== companyId) {
      return false;
    }
    return this.reports.delete(reportId);
  }

  public async deleteReportWithInterventionRegression(
    companyId: string,
    reportId: string,
    regressionNote: string,
    updatedBy: string,
  ): Promise<DeleteReportWithRegressionResult> {
    if (!companyId || !reportId) {
      throw new Error("DB_CONTRACT_ERROR: missing companyId/reportId in deleteReportWithInterventionRegression");
    }
    const report = this.reports.get(reportId);
    if (!report || report.companyId !== companyId) {
      return { status: "not_found" };
    }

    let regressedToInterventionId: string | undefined;
    let originalIntervention: InterventionRecord | undefined;

    if (report.interventionId) {
      const intervention = this.interventions.get(report.interventionId);
      if (intervention && intervention.companyId === companyId) {
        if (intervention.status === "fatturato") {
          return { status: "blocked_fatturato" };
        }
        if (intervention.status === "pronto_per_fatturazione") {
          originalIntervention = { ...intervention };
          const updatedIntervention: InterventionRecord = {
            ...intervention,
            status: "verificato",
            notes: intervention.notes
              ? `${intervention.notes}\n\n${regressionNote}`
              : regressionNote,
            updatedAt: new Date().toISOString(),
            updatedBy: updatedBy,
          };
          this.interventions.set(intervention.id, updatedIntervention);
          regressedToInterventionId = intervention.id;
        }
      }
    }

    try {
      const deleted = this.reports.delete(reportId);
      if (!deleted) {
        if (originalIntervention) {
          this.interventions.set(originalIntervention.id, originalIntervention);
        }
        return { status: "not_found" };
      }
    } catch (err) {
      if (originalIntervention) {
        this.interventions.set(originalIntervention.id, originalIntervention);
      }
      throw err;
    }

    return { status: "deleted", regressedToInterventionId };
  }


  public async createAdminAuditEvent(input: CreateAdminAuditEventInput): Promise<AdminAuditEventRecord> {
    if (!input.actorUserId || !input.action || !input.targetType || !input.targetId) {
      throw new Error("ADMIN_AUDIT_INVALID_INPUT");
    }
    const actor = await this.findUserById(input.actorUserId);
    if (!actor) throw new Error("ADMIN_AUDIT_ACTOR_NOT_FOUND");
    const latestCreatedAt = Array.from(this.adminAuditEvents.values()).reduce(
      (latest, event) => Math.max(latest, Date.parse(event.createdAt)),
      0,
    );
    // Preserve insertion order even when events are created within the same
    // millisecond or the system clock moves backwards.
    const createdAt = new Date(Math.max(Date.now(), latestCreatedAt + 1)).toISOString();
    const record: AdminAuditEventRecord = {
      id: `audit-${randomUUID()}`,
      actorUserId: input.actorUserId,
      action: input.action,
      targetType: input.targetType,
      targetId: input.targetId,
      metadata: input.metadata ?? {},
      createdAt,
    };
    this.adminAuditEvents.set(record.id, record);
    return record;
  }

  public async getAdminAuditEvents(limit = 100): Promise<AdminAuditEventRecord[]> {
    const boundedLimit = Number.isInteger(limit) ? Math.min(200, Math.max(1, limit)) : 100;
    return Array.from(this.adminAuditEvents.values())
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
      .slice(0, boundedLimit);
  }

  public async getGlobalStats(): Promise<any> {
    return {
      total_tenants: this.companies.size,
      total_users: Array.from(this.users.values()).filter((user) => user.isDeleted !== true).length,
      total_reports: this.reports.size,
      total_clients: this.customers.size,
      system_status: "Operational · 100% Zero-Trust Active (In-Memory)",
    };
  }

  public async withTransaction<T>(callback: (client: TransactionClient) => Promise<T>): Promise<T> {
    return callback(undefined as unknown as TransactionClient);
  }

  // --- Auth Tokens & Email Verification Operations ---
  public async createAuthToken(params: {
    userId: string;
    tokenHash: string;
    type: AuthTokenType;
    expiresAt: string;
  }): Promise<AuthTokenRecord> {
    const id = `tok-${randomUUID()}`;
    const now = new Date().toISOString();
    const tokenRecord: AuthTokenRecord = {
      id,
      userId: params.userId,
      tokenHash: params.tokenHash,
      type: params.type,
      consumed: false,
      expiresAt: params.expiresAt,
      createdAt: now,
    };
    this.authTokens.set(tokenRecord.tokenHash, tokenRecord);
    return tokenRecord;
  }

  public async findAuthTokenByHash(tokenHash: string, type: AuthTokenType): Promise<AuthTokenRecord | null> {
    const token = this.authTokens.get(tokenHash);
    if (!token || token.type !== type) return null;
    return token;
  }

  public async consumeAuthToken(tokenHash: string, type: AuthTokenType): Promise<boolean> {
    const token = this.authTokens.get(tokenHash);
    if (!token || token.type !== type || token.consumed || new Date(token.expiresAt).getTime() <= Date.now()) return false;
    token.consumed = true;
    token.consumedAt = new Date().toISOString();
    this.authTokens.set(tokenHash, token);
    return true;
  }

  public async verifyEmailWithToken(tokenHash: string): Promise<{ success: boolean; userId?: string; error?: string }> {
    const token = this.authTokens.get(tokenHash);
    if (!token || token.type !== "email_verification") {
      return { success: false, error: "invalid_token" };
    }
    if (token.consumed) {
      return { success: false, error: "already_used" };
    }
    const expiresAt = new Date(token.expiresAt).getTime();
    if (Date.now() >= expiresAt) {
      return { success: false, error: "expired_token" };
    }

    token.consumed = true;
    token.consumedAt = new Date().toISOString();
    this.authTokens.set(tokenHash, token);

    const user = this.users.get(token.userId);
    if (user) {
      user.emailConfirmed = true;
      user.updatedAt = new Date().toISOString();
      this.users.set(user.id, user);
    }

    return { success: true, userId: token.userId };
  }

  public async resetPasswordWithToken(
    tokenHash: string,
    newPasswordHash: string,
    newSalt: string,
  ): Promise<{ success: boolean; userId?: string; error?: string }> {
    const token = this.authTokens.get(tokenHash);
    if (!token || token.type !== "password_reset") {
      return { success: false, error: "invalid_token" };
    }
    if (token.consumed) {
      return { success: false, error: "already_used" };
    }
    const expiresAt = new Date(token.expiresAt).getTime();
    if (Date.now() >= expiresAt) {
      return { success: false, error: "expired_token" };
    }

    token.consumed = true;
    token.consumedAt = new Date().toISOString();
    this.authTokens.set(tokenHash, token);

    const user = this.users.get(token.userId);
    if (user) {
      user.passwordHash = newPasswordHash;
      user.salt = newSalt;
      user.authVersion = (user.authVersion || 0) + 1;
      user.updatedAt = new Date().toISOString();
      this.users.set(user.id, user);
    }

    return { success: true, userId: token.userId };
  }

  public async revokeActiveAuthTokens(userId: string, type: AuthTokenType): Promise<void> {
    for (const [hash, tok] of this.authTokens.entries()) {
      if (tok.userId === userId && tok.type === type && !tok.consumed) {
        tok.consumed = true;
        tok.consumedAt = new Date().toISOString();
        this.authTokens.set(hash, tok);
      }
    }
  }

  public async setUserBannedWithAudit(
    userId: string,
    companyId: string,
    isBanned: boolean,
    banReason: string | null,
    audit: CreateAdminAuditEventInput,
  ): Promise<UserRecord | null> {
    const target = this.users.get(userId);
    if (!target || target.companyId !== companyId || target.isDeleted === true) return null;
    if (target.platformRole === "ceo" || target.role === "superadmin") {
      throw new ForbiddenError("L'account CEO/piattaforma non può essere bannato o riattivato da questa operazione.");
    }
    if (isBanned && target.isActive && (target.role === "owner" || target.role === "admin")) {
      const otherAdmins = Array.from(this.users.values()).filter((user) =>
        user.companyId === companyId && user.id !== userId && user.isActive &&
        user.isBanned !== true && user.isDeleted !== true && (user.role === "owner" || user.role === "admin"),
      );
      if (otherAdmins.length === 0) {
        throw new ForbiddenError("Impossibile bannare l'ultimo amministratore attivo dell'azienda.");
      }
    }
    // Validate and persist the audit event before changing state so failures do not leave
    // an unaudited ban. The in-memory adapter performs these mutations synchronously.
    await this.createAdminAuditEvent({
      ...audit,
      targetType: "user",
      targetId: userId,
      metadata: { ...(audit.metadata ?? {}), companyId, isBanned, reasonProvided: Boolean(isBanned && banReason) },
    });
    const updated: UserRecord = {
      ...target,
      isBanned,
      banReason: isBanned ? banReason : null,
      authVersion: (target.authVersion || 0) + 1,
      updatedAt: new Date().toISOString(),
    };
    this.users.set(userId, updated);
    return { ...updated };
  }

  public async deleteUserAccountWithAudit(
    userId: string,
    companyId: string,
    audit: CreateAdminAuditEventInput,
  ): Promise<"deleted" | "not_found" | "protected" | "last_admin" | "referenced"> {
    const target = this.users.get(userId);
    if (!target || target.companyId !== companyId || target.isDeleted === true) return "not_found";
    if (target.platformRole === "ceo" || target.role === "superadmin" || userId === audit.actorUserId) {
      return "protected";
    }
    if (
      target.isActive &&
      target.isBanned !== true &&
      (target.role === "owner" || target.role === "admin")
    ) {
      const remainingAdmins = Array.from(this.users.values()).filter((candidate) =>
        candidate.id !== userId &&
        candidate.companyId === companyId &&
        candidate.isActive &&
        candidate.isBanned !== true &&
        candidate.isDeleted !== true &&
        (candidate.role === "owner" || candidate.role === "admin"),
      );
      if (remainingAdmins.length === 0) return "last_admin";
    }

    // Historical author/updater references are not silently rewritten or discarded.
    for (const intervention of this.interventions.values()) {
      if (intervention.createdBy === userId || intervention.updatedBy === userId) {
        return "referenced";
      }
    }

    await this.createAdminAuditEvent({
      ...audit,
      action: audit.action || "user.account.permanently_deleted",
      targetType: "user",
      targetId: userId,
      metadata: {
        ...(audit.metadata ?? {}),
        companyId,
        accountPermanentlyDeleted: true,
        operationalRecordsRetained: true,
      },
    });

    for (const [key, token] of this.authTokens.entries()) {
      if (token.userId === userId) this.authTokens.delete(key);
    }
    for (const [key, invite] of this.inviteTokens.entries()) {
      if (invite.invitedBy === userId) this.inviteTokens.delete(key);
    }
    for (const [id, intervention] of this.interventions.entries()) {
      if (intervention.technicianId === userId) {
        this.interventions.set(id, { ...intervention, technicianId: undefined });
      }
    }
    // Preserve audit events but anonymize the actor reference when the deleted user
    // previously performed an administrative action.
    for (const [id, event] of this.adminAuditEvents.entries()) {
      if (event.actorUserId === userId) {
        this.adminAuditEvents.set(id, { ...event, actorUserId: null });
      }
    }
    this.users.delete(userId);
    return "deleted";
  }

  // --- Team Management Operations ---

  public async getUsersByCompany(companyId: string): Promise<UserRecord[]> {
    const list: UserRecord[] = [];
    for (const u of this.users.values()) {
      if (u.companyId === companyId && u.role !== "superadmin" && u.isDeleted !== true) {
        list.push(u);
      }
    }
    return list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  public async getUserByIdAndCompany(userId: string, companyId: string): Promise<UserRecord | null> {
    const user = this.users.get(userId);
    if (!user || user.companyId !== companyId) return null;
    return { ...user };
  }

  public async getUsersByIdsAndCompany(userIds: string[], companyId: string): Promise<UserRecord[]> {
    if (!companyId) throw new Error("DB_CONTRACT_ERROR: missing companyId in getUsersByIdsAndCompany");
    const ids = new Set(userIds);
    return Array.from(ids, (id) => this.users.get(id))
      .filter((user): user is UserRecord => Boolean(user && user.companyId === companyId && user.isDeleted !== true))
      .map((user) => ({ ...user }));
  }

  public async createTeamMember(params: {
    companyId: string;
    companyName: string;
    email: string;
    fullName: string;
    role: UserRole;
    phoneNumber?: string;
    passwordHash: string;
    salt: string;
    provider?: "local" | "google";
    isActive: boolean;
    emailConfirmed: boolean;
  }): Promise<UserRecord> {
    const normalized = normalizeEmail(params.email);
    for (const u of this.users.values()) {
      if (u.email === normalized) {
        throw new Error("Email already registered");
      }
    }

    const now = new Date().toISOString();
    const userId = `usr-${randomUUID()}`;

    const newUser: UserRecord = {
      id: userId,
      email: normalized,
      fullName: params.fullName.trim(),
      role: params.role,
      companyId: params.companyId,
      companyName: params.companyName,
      passwordHash: params.passwordHash,
      salt: params.salt,
      isActive: params.isActive,
      provider: params.provider || "local",
      emailConfirmed: params.emailConfirmed,
      phoneNumber: params.phoneNumber || "",
      createdAt: now,
      updatedAt: now,
      authVersion: 0,
    };

    this.users.set(userId, newUser);
    return { ...newUser };
  }

  public async createTeamMemberWithInvite(params: CreateTeamMemberWithInviteParams): Promise<{ user: UserRecord; inviteToken: InviteTokenRecord }> {
    const normalized = normalizeEmail(params.email);
    for (const u of this.users.values()) {
      if (u.email === normalized) {
        throw new Error("Questa email è già registrata nel sistema.");
      }
    }

    const company = this.companies.get(params.companyId);
    if (!company) throw new NotFoundError("Azienda non trovata.");
    const rawMaxUsers = company.maxUsers as number | null | undefined;
    if (rawMaxUsers !== null && rawMaxUsers !== undefined) {
      const maxUsers = Number(rawMaxUsers);
      if (!Number.isSafeInteger(maxUsers) || maxUsers < 1) {
        throw new ConflictError("Il limite utenti dell'azienda non è configurato correttamente.");
      }
      const activeUsers = Array.from(this.users.values()).filter(
        (user) => user.companyId === params.companyId && user.isActive && user.role !== "superadmin",
      ).length;
      if (activeUsers >= maxUsers) {
        throw new ConflictError("Limite utenti raggiunto per questa azienda.");
      }
    }

    const now = new Date().toISOString();

    // Revoke previous pending invites synchronously so another create request
    // cannot pass the email check before this user is inserted.
    this.revokeInviteTokensByEmailSync(params.companyId, normalized);

    const userId = `usr-${randomUUID()}`;
    const newUser: UserRecord = {
      id: userId,
      email: normalized,
      fullName: params.fullName.trim(),
      role: params.role,
      companyId: params.companyId,
      companyName: params.companyName,
      passwordHash: params.passwordHash,
      salt: params.salt,
      isActive: true,
      provider: "local",
      emailConfirmed: false,
      phoneNumber: params.phoneNumber || "",
      createdAt: now,
      updatedAt: now,
      authVersion: 0,
    };

    const inviteTokenId = `inv-${randomUUID()}`;
    const newInvite: InviteTokenRecord = {
      id: inviteTokenId,
      companyId: params.companyId,
      invitedEmail: normalized,
      tokenHash: params.tokenHash,
      role: params.role,
      fullName: params.fullName.trim(),
      phoneNumber: params.phoneNumber,
      invitedBy: params.inviterId,
      consumed: false,
      revoked: false,
      expiresAt: params.expiresAt,
      createdAt: now,
    };

    this.users.set(userId, newUser);
    this.inviteTokens.set(newInvite.tokenHash, newInvite);

    return { user: { ...newUser }, inviteToken: { ...newInvite } };
  }

  public async updateTeamMember(
    userId: string,
    companyId: string,
    updates: Partial<Pick<UserRecord, "fullName" | "role" | "phoneNumber" | "isActive">>,
    options?: { incrementAuthVersion?: boolean; audit?: CreateAdminAuditEventInput },
  ): Promise<UserRecord | null> {
    const audit = options?.audit;
    if (audit && (
      !audit.actorUserId ||
      !audit.action ||
      audit.targetType !== "user" ||
      audit.targetId !== userId
    )) {
      throw new Error("ADMIN_AUDIT_INVALID_INPUT");
    }

    const user = this.users.get(userId);
    if (!user || user.companyId !== companyId) return null;

    if (updates.isActive === true && !user.isActive) {
      const company = this.companies.get(companyId);
      const rawMaxUsers = company?.maxUsers as number | null | undefined;
      if (rawMaxUsers !== null && rawMaxUsers !== undefined) {
        const maxUsers = Number(rawMaxUsers);
        if (!Number.isSafeInteger(maxUsers) || maxUsers < 1) {
          throw new ConflictError("Il limite utenti dell'azienda non è configurato correttamente.");
        }
        const activeUsers = Array.from(this.users.values()).filter(
          (candidate) => candidate.companyId === companyId && candidate.isActive && candidate.role !== "superadmin",
        ).length;
        if (activeUsers >= maxUsers) {
          throw new ConflictError("Limite utenti raggiunto per questa azienda.");
        }
      }
    }

    const guardAdminInvariant = updates.role !== undefined || updates.isActive !== undefined;
    if (guardAdminInvariant && user.isActive && (user.role === "owner" || user.role === "admin")) {
      const nextRole = updates.role ?? user.role;
      const nextIsActive = updates.isActive ?? user.isActive;
      const removesActiveAdmin =
        (nextRole !== "owner" && nextRole !== "admin") || !nextIsActive;

      if (removesActiveAdmin) {
        let otherActiveAdmins = 0;
        for (const candidate of this.users.values()) {
          if (
            candidate.companyId === companyId &&
            candidate.id !== userId &&
            (candidate.role === "owner" || candidate.role === "admin") &&
            candidate.isActive
          ) {
            otherActiveAdmins++;
          }
        }

        if (otherActiveAdmins === 0) {
          throw new ForbiddenError("Impossibile rimuovere l'ultimo amministratore attivo dell'azienda.");
        }
      }
    }

    if (audit) {
      await this.createAdminAuditEvent(audit);
    }

    const shouldIncrementAuthVersion = options?.incrementAuthVersion || updates.role !== undefined || updates.isActive !== undefined;
    const updatedUser: UserRecord = {
      ...user,
      ...updates,
      authVersion: shouldIncrementAuthVersion ? (user.authVersion || 0) + 1 : (user.authVersion || 0),
      updatedAt: new Date().toISOString(),
    };

    this.users.set(userId, updatedUser);
    return { ...updatedUser };
  }

  public async countAdminOwnersByCompany(companyId: string, excludeUserId?: string): Promise<number> {
    let count = 0;
    for (const u of this.users.values()) {
      if (
        u.companyId === companyId &&
        (u.role === "owner" || u.role === "admin") &&
        u.isActive &&
        u.isBanned !== true &&
        u.isDeleted !== true &&
        u.id !== excludeUserId
      ) {
        count++;
      }
    }
    return count;
  }

  // --- Invite Token Operations ---

  public async createInviteToken(params: {
    companyId: string;
    invitedEmail: string;
    tokenHash: string;
    role: UserRole;
    fullName: string;
    phoneNumber?: string;
    invitedBy: string;
    expiresAt: string;
  }): Promise<InviteTokenRecord> {
    const id = `inv-${randomUUID()}`;
    const now = new Date().toISOString();
    const tokenRecord: InviteTokenRecord = {
      id,
      companyId: params.companyId,
      invitedEmail: normalizeEmail(params.invitedEmail),
      tokenHash: params.tokenHash,
      role: params.role,
      fullName: params.fullName,
      phoneNumber: params.phoneNumber,
      invitedBy: params.invitedBy,
      consumed: false,
      revoked: false,
      expiresAt: params.expiresAt,
      createdAt: now,
    };
    this.inviteTokens.set(tokenRecord.tokenHash, tokenRecord);
    return { ...tokenRecord };
  }

  public async findInviteTokenByHash(tokenHash: string): Promise<InviteTokenRecord | null> {
    const token = this.inviteTokens.get(tokenHash);
    return token ? { ...token } : null;
  }

  public async consumeInviteToken(tokenHash: string): Promise<boolean> {
    const token = this.inviteTokens.get(tokenHash);
    if (!token || token.consumed || token.revoked) return false;
    const expiresAt = new Date(token.expiresAt).getTime();
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return false;
    token.consumed = true;
    token.consumedAt = new Date().toISOString();
    this.inviteTokens.set(tokenHash, token);
    return true;
  }

  public async revokeInviteTokensByEmail(companyId: string, email: string): Promise<void> {
    this.revokeInviteTokensByEmailSync(companyId, email);
  }

  public async getPendingInvitesByCompany(companyId: string): Promise<InviteTokenRecord[]> {
    const list: InviteTokenRecord[] = [];
    const now = Date.now();
    for (const tok of this.inviteTokens.values()) {
      if (
        tok.companyId === companyId &&
        !tok.consumed &&
        !tok.revoked &&
        new Date(tok.expiresAt).getTime() > now
      ) {
        list.push({ ...tok });
      }
    }
    return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async getInviteTokenInfo(tokenHash: string): Promise<{ invite: InviteTokenRecord; companyName: string } | null> {
    const invite = this.inviteTokens.get(tokenHash);
    if (!invite || invite.consumed || invite.revoked || new Date(invite.expiresAt).getTime() <= Date.now()) {
      return null;
    }
    const company = this.companies.get(invite.companyId);
    return {
      invite: { ...invite },
      companyName: company?.name || "Azienda",
    };
  }

  public async acceptInviteAndSetPassword(tokenHash: string, passwordHash: string, salt: string): Promise<UserRecord> {
    const invite = this.inviteTokens.get(tokenHash);
    if (!invite || invite.consumed || invite.revoked || new Date(invite.expiresAt).getTime() <= Date.now()) {
      throw new Error("Invito non valido, revocato o scaduto.");
    }

    const user = Array.from(this.users.values()).find(
      (u) => u.email === invite.invitedEmail && u.companyId === invite.companyId,
    );
    if (!user) {
      throw new Error("Utente collegato all'invito non trovato.");
    }

    // Atomically consume token
    invite.consumed = true;
    invite.consumedAt = new Date().toISOString();
    this.inviteTokens.set(tokenHash, invite);

    // Atomically update user
    user.passwordHash = passwordHash;
    user.salt = salt;
    user.emailConfirmed = true;
    user.authVersion = (user.authVersion || 0) + 1;
    user.updatedAt = new Date().toISOString();
    this.users.set(user.id, user);

    // Revoke any other pending invites for this email/company
    for (const [hash, tok] of this.inviteTokens.entries()) {
      if (
        tok.companyId === invite.companyId &&
        tok.invitedEmail === invite.invitedEmail &&
        tok.id !== invite.id &&
        !tok.consumed &&
        !tok.revoked
      ) {
        tok.revoked = true;
        this.inviteTokens.set(hash, tok);
      }
    }

    return { ...user };
  }

  // --- Customers & Locations ---

  public async getCustomersByCompany(companyId: string, search?: string, activeOnly?: boolean, limit: number = 100): Promise<CustomerRecord[]> {
    const list: CustomerRecord[] = [];
    const searchLower = search?.toLowerCase();
    
    for (const c of this.customers.values()) {
      if (c.companyId === companyId) {
        if (activeOnly && !c.isActive) continue;
        
        if (searchLower) {
          const match = c.displayName.toLowerCase().includes(searchLower) ||
                        c.legalName?.toLowerCase().includes(searchLower) ||
                        c.vatNumber?.toLowerCase().includes(searchLower) ||
                        c.email?.toLowerCase().includes(searchLower) ||
                        c.phoneNumber?.toLowerCase().includes(searchLower);
          if (!match) continue;
        }
        
        list.push(c);
      }
    }
    list.sort((a, b) => (a.displayName || "").localeCompare(b.displayName || ""));
    return list.slice(0, limit);
  }

  public async getCustomerByIdAndCompany(customerId: string, companyId: string): Promise<CustomerRecord | null> {
    const customer = this.customers.get(customerId);
    if (!customer || customer.companyId !== companyId) return null;
    return customer;
  }

  public async getCustomersByIdsAndCompany(customerIds: string[], companyId: string): Promise<CustomerRecord[]> {
    if (!companyId) throw new Error("DB_CONTRACT_ERROR: missing companyId in getCustomersByIdsAndCompany");
    const ids = new Set(customerIds);
    return Array.from(ids, (id) => this.customers.get(id))
      .filter((customer): customer is CustomerRecord => Boolean(customer && customer.companyId === companyId));
  }

  public async createCustomer(companyId: string, data: Partial<CustomerRecord>): Promise<CustomerRecord> {
    const now = new Date().toISOString();
    const id = data.id || `CUS-${randomUUID()}`;

    const newCustomer: CustomerRecord = {
      id,
      companyId,
      displayName: data.displayName || "Cliente",
      legalName: data.legalName,
      vatNumber: data.vatNumber,
      taxCode: data.taxCode,
      email: data.email,
      phoneNumber: data.phoneNumber,
      pec: data.pec,
      notes: data.notes,
      isActive: data.isActive ?? true,
      createdAt: now,
      updatedAt: now,
    };

    this.customers.set(id, newCustomer);
    return newCustomer;
  }

  public async updateCustomer(companyId: string, customerId: string, data: Partial<CustomerRecord>): Promise<CustomerRecord | null> {
    const customer = await this.getCustomerByIdAndCompany(customerId, companyId);
    if (!customer) return null;

    const updatedCustomer: CustomerRecord = {
      ...customer,
      ...data,
      legalName: data.legalName === null ? undefined : (data.legalName !== undefined ? data.legalName : customer.legalName),
      vatNumber: data.vatNumber === null ? undefined : (data.vatNumber !== undefined ? data.vatNumber : customer.vatNumber),
      taxCode: data.taxCode === null ? undefined : (data.taxCode !== undefined ? data.taxCode : customer.taxCode),
      email: data.email === null ? undefined : (data.email !== undefined ? data.email : customer.email),
      phoneNumber: data.phoneNumber === null ? undefined : (data.phoneNumber !== undefined ? data.phoneNumber : customer.phoneNumber),
      pec: data.pec === null ? undefined : (data.pec !== undefined ? data.pec : customer.pec),
      notes: data.notes === null ? undefined : (data.notes !== undefined ? data.notes : customer.notes),
      updatedAt: new Date().toISOString(),
    };

    this.customers.set(customerId, updatedCustomer);
    return updatedCustomer;
  }

  public async archiveCustomer(companyId: string, customerId: string): Promise<CustomerRecord | null> {
    const customer = await this.getCustomerByIdAndCompany(customerId, companyId);
    if (!customer) return null;

    const updatedCustomer: CustomerRecord = {
      ...customer,
      isActive: false,
      updatedAt: new Date().toISOString(),
    };

    this.customers.set(customerId, updatedCustomer);
    return updatedCustomer;
  }

  public async reactivateCustomer(companyId: string, customerId: string): Promise<CustomerRecord | null> {
    const customer = await this.getCustomerByIdAndCompany(customerId, companyId);
    if (!customer) return null;

    const updatedCustomer: CustomerRecord = {
      ...customer,
      isActive: true,
      updatedAt: new Date().toISOString(),
    };

    this.customers.set(customerId, updatedCustomer);
    return updatedCustomer;
  }

  public async getLocationsByCustomerAndCompany(customerId: string, companyId: string, search?: string, activeOnly?: boolean, limit: number = 100): Promise<LocationRecord[]> {
    const list: LocationRecord[] = [];
    const searchLower = search?.toLowerCase();

    for (const loc of this.locations.values()) {
      if (loc.companyId === companyId && loc.customerId === customerId) {
        if (activeOnly && !loc.isActive) continue;

        if (searchLower) {
          const match = loc.name.toLowerCase().includes(searchLower) ||
                        loc.address.toLowerCase().includes(searchLower) ||
                        loc.city.toLowerCase().includes(searchLower);
          if (!match) continue;
        }

        list.push(loc);
      }
    }
    list.sort((a, b) => (a.name || "").localeCompare(b.name || ""));
    return list.slice(0, limit);
  }

  public async getLocationByIdAndCompany(locationId: string, companyId: string): Promise<LocationRecord | null> {
    const location = this.locations.get(locationId);
    if (!location || location.companyId !== companyId) return null;
    return location;
  }

  public async getLocationsByIdsAndCompany(locationIds: string[], companyId: string): Promise<LocationRecord[]> {
    if (!companyId) throw new Error("DB_CONTRACT_ERROR: missing companyId in getLocationsByIdsAndCompany");
    const ids = new Set(locationIds);
    return Array.from(ids, (id) => this.locations.get(id))
      .filter((location): location is LocationRecord => Boolean(location && location.companyId === companyId));
  }

  public async createLocation(companyId: string, customerId: string, data: Partial<LocationRecord>): Promise<LocationRecord> {
    const now = new Date().toISOString();
    const id = data.id || `LOC-${randomUUID()}`;

    const newLocation: LocationRecord = {
      id,
      companyId,
      customerId,
      name: data.name || "Sede",
      address: data.address || "",
      city: data.city || "",
      province: data.province,
      postalCode: data.postalCode,
      notes: data.notes,
      isActive: data.isActive ?? true,
      createdAt: now,
      updatedAt: now,
    };

    this.locations.set(id, newLocation);
    return newLocation;
  }

  public async updateLocation(companyId: string, locationId: string, data: Partial<LocationRecord>): Promise<LocationRecord | null> {
    const location = await this.getLocationByIdAndCompany(locationId, companyId);
    if (!location) return null;

    const updatedLocation: LocationRecord = {
      ...location,
      ...data,
      province: data.province === null ? undefined : (data.province !== undefined ? data.province : location.province),
      postalCode: data.postalCode === null ? undefined : (data.postalCode !== undefined ? data.postalCode : location.postalCode),
      notes: data.notes === null ? undefined : (data.notes !== undefined ? data.notes : location.notes),
      updatedAt: new Date().toISOString(),
    };

    this.locations.set(locationId, updatedLocation);
    return updatedLocation;
  }

  public async archiveLocation(companyId: string, locationId: string): Promise<LocationRecord | null> {
    const location = await this.getLocationByIdAndCompany(locationId, companyId);
    if (!location) return null;

    const updatedLocation: LocationRecord = {
      ...location,
      isActive: false,
      updatedAt: new Date().toISOString(),
    };

    this.locations.set(locationId, updatedLocation);
    return updatedLocation;
  }

  public async reactivateLocation(companyId: string, locationId: string): Promise<LocationRecord | null> {
    const location = await this.getLocationByIdAndCompany(locationId, companyId);
    if (!location) return null;

    const updatedLocation: LocationRecord = {
      ...location,
      isActive: true,
      updatedAt: new Date().toISOString(),
    };

    this.locations.set(locationId, updatedLocation);
    return updatedLocation;
  }

  // --- Assets Operations ---

  public async getAssetsByCompany(
    companyId: string,
    filters?: {
      search?: string;
      customerId?: string;
      locationId?: string;
      assetType?: string;
      status?: string;
      activeOnly?: boolean;
      limit?: number;
    }
  ): Promise<AssetRecord[]> {
    const list: AssetRecord[] = [];
    for (const asset of this.assets.values()) {
      if (asset.companyId !== companyId) continue;

      if (filters?.customerId && asset.customerId !== filters.customerId) {
        continue;
      }
      if (filters?.locationId && asset.locationId !== filters.locationId) {
        continue;
      }
      if (filters?.assetType && asset.assetType !== filters.assetType) {
        continue;
      }
      if (filters?.status && asset.status !== filters.status) {
        continue;
      }
      if (filters?.activeOnly && !asset.isActive) {
        continue;
      }
      if (filters?.search) {
        const s = filters.search.toLowerCase();
        const matches =
          asset.name.toLowerCase().includes(s) ||
          (asset.manufacturer && asset.manufacturer.toLowerCase().includes(s)) ||
          (asset.model && asset.model.toLowerCase().includes(s)) ||
          (asset.serialNumber && asset.serialNumber.toLowerCase().includes(s)) ||
          (asset.notes && asset.notes.toLowerCase().includes(s));
        if (!matches) continue;
      }

      list.push(asset);
    }

    list.sort((a, b) => a.name.localeCompare(b.name));
    const limit = filters?.limit ? filters.limit : 200;
    return list.slice(0, limit);
  }

  public async getAssetByIdAndCompany(assetId: string, companyId: string): Promise<AssetRecord | null> {
    const asset = this.assets.get(assetId);
    if (!asset || asset.companyId !== companyId) return null;
    return asset;
  }

  public async getAssetsByIdsAndCompany(assetIds: string[], companyId: string): Promise<AssetRecord[]> {
    if (!companyId) throw new Error("DB_CONTRACT_ERROR: missing companyId in getAssetsByIdsAndCompany");
    const ids = new Set(assetIds);
    return Array.from(ids, (id) => this.assets.get(id))
      .filter((asset): asset is AssetRecord => Boolean(asset && asset.companyId === companyId));
  }

  public async createAsset(
    companyId: string,
    customerId: string,
    locationId: string,
    data: Partial<AssetRecord>
  ): Promise<AssetRecord> {
    // Verify that location exists and belongs to both customer and company
    const loc = this.locations.get(locationId);
    if (!loc || loc.companyId !== companyId || loc.customerId !== customerId) {
      throw new Error("Invalid location or customer: location does not belong to customer within company.");
    }

    const now = new Date().toISOString();
    const id = data.id || `AST-${randomUUID()}`;

    const newAsset: AssetRecord = {
      id,
      companyId,
      customerId,
      locationId,
      assetType: (data.assetType as AssetType) || "altro",
      name: data.name || "Impianto",
      manufacturer: data.manufacturer,
      model: data.model,
      serialNumber: data.serialNumber,
      installationDate: data.installationDate,
      warrantyEndDate: data.warrantyEndDate,
      status: (data.status as AssetStatus) || "operativo",
      notes: data.notes,
      isActive: data.isActive ?? true,
      createdAt: now,
      updatedAt: now,
    };

    this.assets.set(id, newAsset);
    return newAsset;
  }

  public async updateAsset(
    companyId: string,
    assetId: string,
    data: Partial<AssetRecord>
  ): Promise<AssetRecord | null> {
    const asset = await this.getAssetByIdAndCompany(assetId, companyId);
    if (!asset) return null;

    if (data.customerId !== undefined || data.locationId !== undefined) {
      const targetCustomer = data.customerId !== undefined ? data.customerId : asset.customerId;
      const targetLocation = data.locationId !== undefined ? data.locationId : asset.locationId;
      const loc = this.locations.get(targetLocation);
      if (!loc || loc.companyId !== companyId || loc.customerId !== targetCustomer) {
        throw new Error("Invalid location or customer: location does not belong to customer within company.");
      }
    }

    const updatedAsset: AssetRecord = {
      ...asset,
      ...data,
      manufacturer: data.manufacturer === null ? undefined : (data.manufacturer !== undefined ? data.manufacturer : asset.manufacturer),
      model: data.model === null ? undefined : (data.model !== undefined ? data.model : asset.model),
      serialNumber: data.serialNumber === null ? undefined : (data.serialNumber !== undefined ? data.serialNumber : asset.serialNumber),
      installationDate: data.installationDate === null ? undefined : (data.installationDate !== undefined ? data.installationDate : asset.installationDate),
      warrantyEndDate: data.warrantyEndDate === null ? undefined : (data.warrantyEndDate !== undefined ? data.warrantyEndDate : asset.warrantyEndDate),
      notes: data.notes === null ? undefined : (data.notes !== undefined ? data.notes : asset.notes),
      updatedAt: new Date().toISOString(),
    };

    this.assets.set(assetId, updatedAsset);
    return updatedAsset;
  }

  public async archiveAsset(companyId: string, assetId: string): Promise<AssetRecord | null> {
    const asset = await this.getAssetByIdAndCompany(assetId, companyId);
    if (!asset) return null;

    const updatedAsset: AssetRecord = {
      ...asset,
      isActive: false,
      updatedAt: new Date().toISOString(),
    };

    this.assets.set(assetId, updatedAsset);
    return updatedAsset;
  }

  public async reactivateAsset(companyId: string, assetId: string): Promise<AssetRecord | null> {
    const asset = await this.getAssetByIdAndCompany(assetId, companyId);
    if (!asset) return null;

    const updatedAsset: AssetRecord = {
      ...asset,
      isActive: true,
      updatedAt: new Date().toISOString(),
    };

    this.assets.set(assetId, updatedAsset);
    return updatedAsset;
  }

  // --- Interventions Operations (P1.4) ---

  public async getInterventionsByCompany(
    companyId: string,
    filters?: {
      search?: string;
      status?: string;
      priority?: string;
      technicianId?: string;
      customerId?: string;
      locationId?: string;
      assetId?: string;
      scheduledStartFrom?: string;
      scheduledStartTo?: string;
      limit?: number;
      cursor?: string;
    }
  ): Promise<{ items: InterventionRecord[]; nextCursor?: string; totalCount?: number }> {
    const boundedLimit = Math.min(Math.max(Number(filters?.limit) || 50, 1), 100);

    let list = Array.from(this.interventions.values()).filter((item) => item.companyId === companyId);

    if (filters?.status) {
      list = list.filter((item) => item.status === filters.status);
    }
    if (filters?.priority) {
      list = list.filter((item) => item.priority === filters.priority);
    }
    if (filters?.technicianId) {
      list = list.filter((item) => item.technicianId === filters.technicianId);
    }
    if (filters?.customerId) {
      list = list.filter((item) => item.customerId === filters.customerId);
    }
    if (filters?.locationId) {
      list = list.filter((item) => item.locationId === filters.locationId);
    }
    if (filters?.assetId) {
      list = list.filter((item) => item.assetId === filters.assetId);
    }
    if (filters?.scheduledStartFrom) {
      const fromDate = new Date(filters.scheduledStartFrom).getTime();
      list = list.filter((item) => item.scheduledStart && new Date(item.scheduledStart).getTime() >= fromDate);
    }
    if (filters?.scheduledStartTo) {
      const toDate = new Date(filters.scheduledStartTo).getTime();
      list = list.filter((item) => item.scheduledStart && new Date(item.scheduledStart).getTime() <= toDate);
    }
    if (filters?.search && filters.search.trim().length > 0) {
      const term = filters.search.trim().toLowerCase();
      list = list.filter(
        (item) =>
          item.description.toLowerCase().includes(term) ||
          (item.problem && item.problem.toLowerCase().includes(term)) ||
          (item.notes && item.notes.toLowerCase().includes(term))
      );
    }

    // Sort by createdAt DESC, id DESC
    list.sort((a, b) => {
      const dateA = new Date(a.createdAt).getTime();
      const dateB = new Date(b.createdAt).getTime();
      if (dateB !== dateA) return dateB - dateA;
      return b.id.localeCompare(a.id);
    });

    const totalCount = list.length;

    if (filters?.cursor) {
      try {
        const decoded = Buffer.from(filters.cursor, "base64").toString("utf-8");
        const [cursorDateStr, cursorId] = decoded.split("::");
        const cursorTime = new Date(cursorDateStr).getTime();
        const cursorIndex = list.findIndex((item) => {
          const itemTime = new Date(item.createdAt).getTime();
          if (itemTime < cursorTime) return true;
          if (itemTime === cursorTime && item.id.localeCompare(cursorId) < 0) return true;
          return false;
        });
        if (cursorIndex >= 0) {
          list = list.slice(cursorIndex);
        }
      } catch {
        // Ignore invalid cursor
      }
    }

    let nextCursor: string | undefined = undefined;
    if (list.length > boundedLimit) {
      const itemsToReturn = list.slice(0, boundedLimit);
      const lastItem = itemsToReturn[itemsToReturn.length - 1];
      if (lastItem) {
        nextCursor = Buffer.from(`${lastItem.createdAt}::${lastItem.id}`).toString("base64");
      }
      return {
        items: itemsToReturn,
        nextCursor,
        totalCount,
      };
    }

    return {
      items: list,
      nextCursor: undefined,
      totalCount,
    };
  }

  public async getInterventionByIdAndCompany(
    interventionId: string,
    companyId: string
  ): Promise<InterventionRecord | null> {
    if (!interventionId || !companyId) {
      throw new Error("DB_CONTRACT_ERROR: missing interventionId/companyId in getInterventionByIdAndCompany");
    }
    const item = this.interventions.get(interventionId);
    if (!item || item.companyId !== companyId) return null;
    return item;
  }

  public async createIntervention(
    companyId: string,
    data: Partial<InterventionRecord> & {
      customerId: string;
      locationId: string;
      description: string;
      createdBy: string;
      updatedBy: string;
    }
  ): Promise<InterventionRecord> {
    const id = data.id || randomUUID();
    const now = new Date().toISOString();

    const newRecord: InterventionRecord = {
      id,
      companyId,
      customerId: data.customerId,
      locationId: data.locationId,
      assetId: data.assetId || undefined,
      description: data.description,
      problem: data.problem || undefined,
      priority: data.priority || "media",
      status: data.status || "nuovo",
      scheduledStart: data.scheduledStart || undefined,
      scheduledEnd: data.scheduledEnd || undefined,
      technicianId: data.technicianId || undefined,
      estimatedHours: data.estimatedHours !== undefined && data.estimatedHours !== null ? Number(data.estimatedHours) : undefined,
      actualHours: data.actualHours !== undefined && data.actualHours !== null ? Number(data.actualHours) : undefined,
      notes: data.notes || undefined,
      createdBy: data.createdBy,
      updatedBy: data.updatedBy,
      createdAt: data.createdAt || now,
      updatedAt: data.updatedAt || now,
    };

    this.interventions.set(id, newRecord);
    return newRecord;
  }

  public async updateIntervention(
    companyId: string,
    interventionId: string,
    data: Partial<InterventionRecord> & { updatedBy: string },
    expectedStatus?: InterventionStatus,
  ): Promise<InterventionRecord | null> {
    if (!companyId || !interventionId || !data) {
      throw new Error("DB_CONTRACT_ERROR: missing companyId/interventionId/data in updateIntervention");
    }
    // Keep the expected-status check and map replacement synchronous: this is the
    // in-memory adapter compare-and-set boundary for concurrent transitions.
    const existing = this.interventions.get(interventionId);
    if (!existing || existing.companyId !== companyId) return null;
    if (expectedStatus !== undefined && existing.status !== expectedStatus) return null;

    const updatedRecord: InterventionRecord = {
      ...existing,
      ...data,
      assetId: data.assetId === null ? undefined : (data.assetId !== undefined ? data.assetId : existing.assetId),
      technicianId: data.technicianId === null ? undefined : (data.technicianId !== undefined ? data.technicianId : existing.technicianId),
      problem: data.problem === null ? undefined : (data.problem !== undefined ? data.problem : existing.problem),
      scheduledStart: data.scheduledStart === null ? undefined : (data.scheduledStart !== undefined ? data.scheduledStart : existing.scheduledStart),
      scheduledEnd: data.scheduledEnd === null ? undefined : (data.scheduledEnd !== undefined ? data.scheduledEnd : existing.scheduledEnd),
      estimatedHours: data.estimatedHours === null ? undefined : (data.estimatedHours !== undefined ? data.estimatedHours : existing.estimatedHours),
      actualHours: data.actualHours === null ? undefined : (data.actualHours !== undefined ? data.actualHours : existing.actualHours),
      notes: data.notes === null ? undefined : (data.notes !== undefined ? data.notes : existing.notes),
      updatedBy: data.updatedBy,
      updatedAt: new Date().toISOString(),
    };

    this.interventions.set(interventionId, updatedRecord);
    return updatedRecord;
  }

  private isExplicitlyDisabled = false;

  public setAvailability(isAvailable: boolean): void {
    this.isExplicitlyDisabled = !isAvailable;
  }

  public async ping(_timeoutMs = 2000): Promise<boolean> {
    return !this.isExplicitlyDisabled;
  }
}

/**
 * Database Provider Factory:
 * Strictly selects PostgresAdapter in production and DatabaseStore in development/test or AI Studio standalone without DATABASE_URL.
 */
export function createDatabaseAdapter(envConfig?: ServerConfig): IDatabaseAdapter {
  const isCustomConfig = Boolean(envConfig && envConfig !== config);
  const mode = isCustomConfig ? getRuntimeMode(envConfig as any) : getRuntimeMode();
  if (mode === "production") {
    const dbUrl = isCustomConfig ? (envConfig as any)?.DATABASE_URL : undefined;
    const ca = isCustomConfig ? (envConfig as any)?.DATABASE_SSL_CA : undefined;
    return new PostgresAdapter(dbUrl, { isProduction: true, ca });
  }
  if (mode === "ai-studio") {
    const dbUrl = (envConfig && envConfig?.DATABASE_URL) || process.env.DATABASE_URL;
    if (dbUrl) {
      return new PostgresAdapter(dbUrl);
    }
    return new DatabaseStore();
  }
  return new DatabaseStore();
}

export const db: IDatabaseAdapter = createDatabaseAdapter();
