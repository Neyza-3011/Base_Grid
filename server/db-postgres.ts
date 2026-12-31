import { Pool, PoolClient } from "pg";
import { randomUUID } from "crypto";
import { createCompanyTrial } from "./company-trial";
import { createCompanyVatTrialGrantKey, assertCompanyTrialVatIdentityImmutable } from "./company-trial-identity";
import { config } from "./config";
import {
  AuthTokenRecord,
  AuthTokenType,
  CompanyRecord,
  CreateTeamMemberWithInviteParams,
  InviteInfoResponse,
  InviteTokenRecord,
  ReportRecord,
  ReportMaterialsStatus,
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
import { tokenStore } from "./token-store";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "./errors";
import { hashPassword } from "./security";
import { getRuntimeMode } from "./runtime-mode";
import { getPostgresConnectionOptions } from "./postgres-connection-options";
import { getSubscriptionPlan } from "./subscription-plans";

/**
 * Returns a low-risk diagnostic category for PostgreSQL ping failures.
 * Never logs connection strings, credentials, SQL, or raw provider messages.
 */
export function getPostgresPingFailureCategory(error: unknown): string {
  const candidate = error && typeof error === "object"
    ? error as { code?: unknown; message?: unknown }
    : {};
  const code = typeof candidate.code === "string" ? candidate.code.toUpperCase() : "";

  if (code === "ECONNREFUSED") return "connection refused by the database host";
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return "database hostname could not be resolved";
  if (code === "ETIMEDOUT" || code === "ESOCKETTIMEDOUT") return "network/database connection timed out";
  if (code === "ECONNRESET" || code === "EPIPE") return "database connection was reset";
  if (code === "ENETUNREACH" || code === "EHOSTUNREACH") return "database host is not reachable from this runtime";
  if (["CERT_HAS_EXPIRED", "DEPTH_ZERO_SELF_SIGNED_CERT", "SELF_SIGNED_CERT_IN_CHAIN", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "ERR_TLS_CERT_ALTNAME_INVALID"].includes(code)) {
    return "TLS certificate validation failed; verify the provider CA and DATABASE_SSL_CA";
  }
  if (code === "28P01") return "PostgreSQL rejected authentication credentials";
  if (code === "3D000") return "configured PostgreSQL database does not exist";
  if (code === "28000") return "PostgreSQL rejected the connection authorization";
  if (code === "53300") return "PostgreSQL connection limit reached";
  if (candidate.message === "Database ping timed out") return "ping deadline expired before the database responded";
  if (code && /^[A-Z0-9_]{1,32}$/.test(code)) return `database connection failed with error code ${code}`;
  return "database connection failed without a recognized error code";
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function mapUserRow(row: any): UserRecord {
  return {
    id: row.id,
    email: row.email,
    fullName: row.fullName,
    role: row.role as UserRole,
    platformRole: row.platformRole === "ceo" ? "ceo" : null,
    companyId: row.companyId,
    companyName: row.companyName,
    passwordHash: row.passwordHash,
    salt: row.salt,
    isActive: Boolean(row.isActive),
    isBanned: Boolean(row.isBanned),
    banReason: typeof row.banReason === "string" && row.banReason ? row.banReason : null,
    isDeleted: Boolean(row.isDeleted),
    provider: row.provider as "local" | "google",
    emailConfirmed: Boolean(row.emailConfirmed),
    phoneNumber: row.phoneNumber || "",
    avatarDataUrl: typeof row.avatarDataUrl === "string" && row.avatarDataUrl ? row.avatarDataUrl : null,
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt || ""),
    updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt || ""),
    authVersion: Number(row.authVersion) || 0,
  };
}

function mapCompanyRow(row: any): CompanyRecord {
  let serviceCategories = row.serviceCategories;
  if (typeof serviceCategories === "string") {
    try {
      serviceCategories = JSON.parse(serviceCategories);
    } catch {
      throw new Error("Invalid persisted company service categories JSON");
    }
  }
  if (serviceCategories === null || serviceCategories === undefined) {
    serviceCategories = [];
  }
  if (!Array.isArray(serviceCategories) || serviceCategories.some((item) => typeof item !== "string")) {
    throw new Error("Invalid persisted company service categories shape");
  }

  return {
    id: row.id,
    name: row.name,
    vatNumber: row.vatNumber || "",
    address: row.address || "",
    contactEmail: row.contactEmail || "",
    contactPhone: row.contactPhone || "",
    serviceArea: row.serviceArea || "",
    serviceCategories,
    locale: row.locale || "it-IT",
    timeZone: row.timeZone || "Europe/Rome",
    defaultHourlyRate: Number(row.defaultHourlyRate) || 0,
    reportFooterNotes: row.reportFooterNotes || "",
    stripeSubscriptionStatus: row.stripeSubscriptionStatus || "",
    subscriptionPlanId: row.subscriptionPlanId == null ? null : (() => {
      if (!getSubscriptionPlan(row.subscriptionPlanId)) {
        throw new Error("Invalid persisted company subscription plan");
      }
      return row.subscriptionPlanId;
    })(),
    maxUsers: Number(row.maxUsers) || 0,
    featurePdfExport: Boolean(row.featurePdfExport),
    logoDataUrl: typeof row.logoDataUrl === "string" && row.logoDataUrl ? row.logoDataUrl : null,
    isActive: row.isActive === undefined ? true : Boolean(row.isActive),
    deletionScheduledAt: row.deletionScheduledAt
      ? (row.deletionScheduledAt instanceof Date ? row.deletionScheduledAt.toISOString() : String(row.deletionScheduledAt))
      : null,
    purgeAfter: row.purgeAfter
      ? (row.purgeAfter instanceof Date ? row.purgeAfter.toISOString() : String(row.purgeAfter))
      : null,
    trialStartedAt: row.trialStartedAt
      ? (row.trialStartedAt instanceof Date ? row.trialStartedAt.toISOString() : String(row.trialStartedAt))
      : null,
    trialEndsAt: row.trialEndsAt
      ? (row.trialEndsAt instanceof Date ? row.trialEndsAt.toISOString() : String(row.trialEndsAt))
      : null,
    trialGrantKey: typeof row.trialGrantKey === "string" && row.trialGrantKey ? row.trialGrantKey : null,
    deletionPreviousIsActive: row.deletionPreviousIsActive === null || row.deletionPreviousIsActive === undefined
      ? null
      : Boolean(row.deletionPreviousIsActive),
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt || ""),
    updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt || ""),
  };
}

function mapReportRow(row: any): ReportRecord {
  let client = row.client;
  if (typeof client === "string") {
    try {
      client = JSON.parse(client);
    } catch {
      throw new Error("Invalid persisted report client JSON");
    }
  }
  if (!client || typeof client !== "object" || Array.isArray(client) || typeof client.name !== "string") {
    throw new Error("Invalid persisted report client shape");
  }

  let technician = row.technician;
  if (typeof technician === "string") {
    try {
      technician = JSON.parse(technician);
    } catch {
      throw new Error("Invalid persisted report technician JSON");
    }
  }
  if (!technician || typeof technician !== "object" || Array.isArray(technician) || typeof technician.fullName !== "string") {
    throw new Error("Invalid persisted report technician shape");
  }

  let materialsUsed = row.materialsUsed;
  if (typeof materialsUsed === "string") {
    try {
      materialsUsed = JSON.parse(materialsUsed);
    } catch {
      throw new Error("Invalid persisted report materials JSON");
    }
  }

  if (materialsUsed !== null && materialsUsed !== undefined && !Array.isArray(materialsUsed)) {
    throw new Error("Invalid persisted report materials shape");
  }

  const rawMaterialsStatus = row.materialsStatus;
  const materialsStatus: ReportMaterialsStatus =
    rawMaterialsStatus === "used" || rawMaterialsStatus === "none" || rawMaterialsStatus === "unverified"
      ? rawMaterialsStatus
      : "unverified";

  // A missing/invalid persisted status must not be silently promoted to
  // "submitted", which could make an incomplete report appear billing-ready.
  const reportStatus = row.status;
  if (reportStatus !== "draft" && reportStatus !== "submitted" && reportStatus !== "approved") {
    throw new Error("Invalid persisted report status");
  }

  const mapPersistedHours = (value: unknown, field: string): number => {
    if (value === null || value === undefined) return 0;
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed < 0) {
      throw new Error(`Invalid persisted report ${field}`);
    }
    return parsed;
  };

  return {
    id: row.id,
    companyId: row.companyId,
    customerId: row.customerId || undefined,
    locationId: row.locationId || undefined,
    interventionId: row.interventionId || undefined,
    date: row.date || "",
    time: row.time || "",
    workHours: mapPersistedHours(row.workHours, "workHours"),
    travelHours: mapPersistedHours(row.travelHours, "travelHours"),
    status: reportStatus,
    client: client || { name: "" },
    technician: technician || { fullName: "" },
    materialsStatus,
    materialsUsed: Array.isArray(materialsUsed) ? materialsUsed : [],
    notes: row.notes || "",
    signatureBase64: row.signatureBase64 || undefined,
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt || ""),
  };
}

function mapCustomerRow(row: any): CustomerRecord {
  return {
    id: row.id,
    companyId: row.companyId,
    displayName: row.displayName,
    legalName: row.legalName || undefined,
    vatNumber: row.vatNumber || undefined,
    taxCode: row.taxCode || undefined,
    email: row.email || undefined,
    phoneNumber: row.phoneNumber || undefined,
    pec: row.pec || undefined,
    notes: row.notes || undefined,
    isActive: Boolean(row.isActive),
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt || ""),
    updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt || ""),
  };
}

function mapLocationRow(row: any): LocationRecord {
  return {
    id: row.id,
    companyId: row.companyId,
    customerId: row.customerId,
    name: row.name,
    address: row.address,
    city: row.city,
    province: row.province || undefined,
    postalCode: row.postalCode || undefined,
    notes: row.notes || undefined,
    isActive: Boolean(row.isActive),
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt || ""),
    updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt || ""),
  };
}

function mapAssetRow(row: any): AssetRecord {
  return {
    id: row.id,
    companyId: row.companyId,
    customerId: row.customerId,
    locationId: row.locationId,
    assetType: row.assetType as AssetType,
    name: row.name,
    manufacturer: row.manufacturer || undefined,
    model: row.model || undefined,
    serialNumber: row.serialNumber || undefined,
    installationDate: row.installationDate || undefined,
    warrantyEndDate: row.warrantyEndDate || undefined,
    status: row.status as AssetStatus,
    notes: row.notes || undefined,
    isActive: Boolean(row.isActive),
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt || ""),
    updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt || ""),
  };
}

function mapInviteTokenRow(row: any): InviteTokenRecord {
  return {
    id: row.id,
    companyId: row.companyId,
    invitedEmail: row.invitedEmail,
    tokenHash: row.tokenHash,
    role: row.role as UserRole,
    fullName: row.fullName,
    phoneNumber: row.phoneNumber || undefined,
    invitedBy: row.invitedBy,
    consumed: Boolean(row.consumed),
    revoked: Boolean(row.revoked),
    expiresAt: row.expiresAt instanceof Date ? row.expiresAt.toISOString() : String(row.expiresAt || ""),
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt || ""),
    consumedAt: row.consumedAt ? (row.consumedAt instanceof Date ? row.consumedAt.toISOString() : String(row.consumedAt)) : undefined,
  };
}

function mapInterventionRow(row: any): InterventionRecord {
  const mapOptionalFiniteHours = (value: unknown, field: string): number | undefined => {
    if (value === null || value === undefined) return undefined;
    const numericValue = Number(value);
    if (!Number.isFinite(numericValue)) {
      throw new Error(`Invalid persisted intervention ${field}`);
    }
    return numericValue;
  };

  return {
    id: row.id,
    companyId: row.companyId,
    customerId: row.customerId,
    locationId: row.locationId,
    assetId: row.assetId || undefined,
    description: row.description,
    problem: row.problem || undefined,
    priority: row.priority as InterventionPriority,
    status: row.status as InterventionStatus,
    scheduledStart: row.scheduledStart instanceof Date ? row.scheduledStart.toISOString() : (row.scheduledStart ? String(row.scheduledStart) : undefined),
    scheduledEnd: row.scheduledEnd instanceof Date ? row.scheduledEnd.toISOString() : (row.scheduledEnd ? String(row.scheduledEnd) : undefined),
    technicianId: row.technicianId || undefined,
    estimatedHours: mapOptionalFiniteHours(row.estimatedHours, "estimatedHours"),
    actualHours: mapOptionalFiniteHours(row.actualHours, "actualHours"),
    notes: row.notes || undefined,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt || ""),
    updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt || ""),
  };
}

export type TransactionClient = PoolClient;

/**
 * Outcome of the atomic "delete report + intervention state regression" operation (P1.7).
 * - `deleted`: the report was removed inside the transaction; `regressedToInterventionId`
 *   is set when a linked `pronto_per_fatturazione` intervention was regressed to `verificato`.
 * - `not_found`: the report does not exist or belongs to another company.
 * - `blocked_fatturato`: the linked intervention is already `fatturato` (deletion forbidden).
 */
export type DeleteReportWithRegressionResult =
  | { status: "deleted"; regressedToInterventionId?: string }
  | { status: "not_found" }
  | { status: "blocked_fatturato" };

/**
 * Atomic "delete report + intervention state regression" operation (P1.7).
 *
 * This is the ONLY supported entry point for deleting a rapportino that may be
 * linked to an intervention. On PostgreSQL the whole flow (locked read of the
 * report, read of the linked intervention, state check, controlled regression,
 * deletion) runs inside a SINGLE transaction on the SAME connection: any failure
 * rolls back every statement. It replaces the old non-atomic sequence
 * (read outside the transaction → ordinary reads/writes → separate delete).
 *
 * Contract:
 * - `deleted`: the report was removed; `regressedToInterventionId` is set when a
 *   linked `pronto_per_fatturazione` intervention was regressed to `verificato`.
 * - `not_found`: the report does not exist OR belongs to another company
 *   (multi-tenant isolation; NEVER treated as a successful deletion).
 * - `blocked_fatturato`: the linked intervention is already `fatturato`
 *   (deletion forbidden; nothing is modified).
 */
export interface DeleteReportAtomicOperation {
  deleteReportWithInterventionRegression(
    companyId: string,
    reportId: string,
    regressionNote: string,
    updatedBy: string,
  ): Promise<DeleteReportWithRegressionResult>;
}

export type UpdateDraftReportResult =
  | { status: "updated"; report: ReportRecord }
  | { status: "not_found" }
  | { status: "not_draft" };

export interface IDatabaseAdapter extends DeleteReportAtomicOperation {
  findUserById(id: string): Promise<UserRecord | null>;
  findUserByEmail(email: string): Promise<UserRecord | null>;
  setUserBannedWithAudit(
    userId: string,
    companyId: string,
    isBanned: boolean,
    banReason: string | null,
    audit: CreateAdminAuditEventInput,
  ): Promise<UserRecord | null>;
  eraseUserIdentityWithAudit(
    userId: string,
    companyId: string,
    audit: CreateAdminAuditEventInput,
  ): Promise<UserRecord | null>;
  createUser(params: any): Promise<{ user: UserRecord; company: CompanyRecord }>;
  updateUser(id: string, updates: Partial<UserRecord>): Promise<UserRecord | null>;
  updateUserAndIncrementAuthVersion(id: string, updates: Partial<UserRecord>): Promise<UserRecord | null>;
  incrementUserAuthVersion(userId: string): Promise<number | null>;
  updatePasswordAndIncrementAuthVersion(
    userId: string,
    passwordHash: string,
    salt: string,
    profileUpdates?: Partial<Pick<UserRecord, "fullName" | "email" | "phoneNumber" | "emailConfirmed" | "avatarDataUrl">>,
  ): Promise<UserRecord | null>;
  createGoogleUser(params: any): Promise<{ user: UserRecord; company: CompanyRecord }>;
  findCompanyById(id: string): Promise<CompanyRecord | null>;
  findCompanyWithLogoById(id: string): Promise<CompanyRecord | null>;
  updateCompany(id: string, updates: Partial<CompanyRecord>): Promise<CompanyRecord | null>;
  updateCompanyWithAudit(
    id: string,
    updates: Partial<CompanyRecord>,
    audit: CreateAdminAuditEventInput,
  ): Promise<CompanyRecord | null>;
  setCompanyActiveWithAudit(
    companyId: string,
    isActive: boolean,
    audit: CreateAdminAuditEventInput,
  ): Promise<CompanyRecord | null>;
  scheduleCompanyDeletionWithAudit(
    companyId: string,
    audit: CreateAdminAuditEventInput,
  ): Promise<CompanyLifecycleMutationResult | null>;
  restoreCompanyDeletionWithAudit(
    companyId: string,
    audit: CreateAdminAuditEventInput,
  ): Promise<CompanyLifecycleMutationResult | null>;
  getTenantDeletionImpact(companyId: string): Promise<TenantDeletionImpact | null>;
  permanentlyEraseCompanyWithAudit(
    companyId: string,
    confirmationCompanyId: string,
    audit: CreateAdminAuditEventInput,
  ): Promise<TenantDeletionImpact | null>;
  getAllTenants(): Promise<CompanyRecord[]>;
  getReportsByCompany(companyId: string, limit?: number): Promise<ReportRecord[]>;
  createReport(companyId: string, data: Partial<ReportRecord>): Promise<ReportRecord>;
  // Ordinary public signatures restored after the PR #15 regression: the first
  // positional arguments are application data, never a transaction client.
  getReportById(companyId: string, reportId: string): Promise<ReportRecord | null>;
  updateDraftReport(companyId: string, reportId: string, updates: Partial<ReportRecord>): Promise<UpdateDraftReportResult>;
  deleteReport(companyId: string, reportId: string): Promise<boolean>;
  getReportByInterventionId(companyId: string, interventionId: string): Promise<ReportRecord | null>;
  getReportsByInterventionIdsAndCompany(interventionIds: string[], companyId: string): Promise<ReportRecord[]>;
  getGlobalStats(): Promise<any>;
  createAdminAuditEvent(input: CreateAdminAuditEventInput): Promise<AdminAuditEventRecord>;
  getAdminAuditEvents(limit?: number): Promise<AdminAuditEventRecord[]>;
  withTransaction<T>(callback: (client: TransactionClient) => Promise<T>): Promise<T>;
  createAuthToken(params: {
    userId: string;
    tokenHash: string;
    type: AuthTokenType;
    expiresAt: string;
  }): Promise<AuthTokenRecord>;
  findAuthTokenByHash(tokenHash: string, type: AuthTokenType): Promise<AuthTokenRecord | null>;
  consumeAuthToken(tokenHash: string, type: AuthTokenType): Promise<boolean>;
  verifyEmailWithToken(tokenHash: string): Promise<{ success: boolean; userId?: string; error?: string }>;
  resetPasswordWithToken(
    tokenHash: string,
    newPasswordHash: string,
    newSalt: string,
  ): Promise<{ success: boolean; userId?: string; error?: string }>;
  revokeActiveAuthTokens(userId: string, type: AuthTokenType): Promise<void>;
  ping(timeoutMs?: number): Promise<boolean>;
  initDatabase?(): Promise<void>;
  seedInitialData?(): void;
  close?(): Promise<void>;

  // --- Team Management Operations (tenant-scoped) ---
  getUsersByCompany(companyId: string): Promise<UserRecord[]>;
  getUserByIdAndCompany(userId: string, companyId: string): Promise<UserRecord | null>;
  getUsersByIdsAndCompany(userIds: string[], companyId: string): Promise<UserRecord[]>;
  createTeamMember(params: {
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
  }): Promise<UserRecord>;
  createTeamMemberWithInvite(params: CreateTeamMemberWithInviteParams): Promise<{ user: UserRecord; inviteToken: InviteTokenRecord }>;
  updateTeamMember(
    userId: string,
    companyId: string,
    updates: Partial<Pick<UserRecord, "fullName" | "role" | "phoneNumber" | "isActive">>,
    options?: { incrementAuthVersion?: boolean; audit?: CreateAdminAuditEventInput },
  ): Promise<UserRecord | null>;
  countAdminOwnersByCompany(companyId: string, excludeUserId?: string): Promise<number>;

  // --- Invite Token Operations ---
  createInviteToken(params: {
    companyId: string;
    invitedEmail: string;
    tokenHash: string;
    role: UserRole;
    fullName: string;
    phoneNumber?: string;
    invitedBy: string;
    expiresAt: string;
  }): Promise<InviteTokenRecord>;
  findInviteTokenByHash(tokenHash: string): Promise<InviteTokenRecord | null>;
  consumeInviteToken(tokenHash: string): Promise<boolean>;
  revokeInviteTokensByEmail(companyId: string, email: string): Promise<void>;
  getPendingInvitesByCompany(companyId: string): Promise<InviteTokenRecord[]>;
  getInviteTokenInfo(tokenHash: string): Promise<{ invite: InviteTokenRecord; companyName: string } | null>;
  acceptInviteAndSetPassword(tokenHash: string, passwordHash: string, salt: string): Promise<UserRecord>;

  // --- Customers Operations ---
  getCustomersByCompany(companyId: string, search?: string, activeOnly?: boolean, limit?: number): Promise<CustomerRecord[]>;
  getCustomerByIdAndCompany(customerId: string, companyId: string): Promise<CustomerRecord | null>;
  getCustomersByIdsAndCompany(customerIds: string[], companyId: string): Promise<CustomerRecord[]>;
  createCustomer(companyId: string, data: Partial<CustomerRecord>): Promise<CustomerRecord>;
  updateCustomer(companyId: string, customerId: string, data: Partial<CustomerRecord>): Promise<CustomerRecord | null>;
  archiveCustomer(companyId: string, customerId: string): Promise<CustomerRecord | null>;
  reactivateCustomer(companyId: string, customerId: string): Promise<CustomerRecord | null>;

  // --- Locations Operations ---
  getLocationsByCustomerAndCompany(customerId: string, companyId: string, search?: string, activeOnly?: boolean, limit?: number): Promise<LocationRecord[]>;
  getLocationByIdAndCompany(locationId: string, companyId: string): Promise<LocationRecord | null>;
  getLocationsByIdsAndCompany(locationIds: string[], companyId: string): Promise<LocationRecord[]>;
  createLocation(companyId: string, customerId: string, data: Partial<LocationRecord>): Promise<LocationRecord>;
  updateLocation(companyId: string, locationId: string, data: Partial<LocationRecord>): Promise<LocationRecord | null>;
  archiveLocation(companyId: string, locationId: string): Promise<LocationRecord | null>;
  reactivateLocation(companyId: string, locationId: string): Promise<LocationRecord | null>;

  // --- Assets Operations ---
  getAssetsByCompany(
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
  ): Promise<AssetRecord[]>;
  getAssetByIdAndCompany(assetId: string, companyId: string): Promise<AssetRecord | null>;
  getAssetsByIdsAndCompany(assetIds: string[], companyId: string): Promise<AssetRecord[]>;
  createAsset(companyId: string, customerId: string, locationId: string, data: Partial<AssetRecord>): Promise<AssetRecord>;
  updateAsset(companyId: string, assetId: string, data: Partial<AssetRecord>): Promise<AssetRecord | null>;
  archiveAsset(companyId: string, assetId: string): Promise<AssetRecord | null>;
  reactivateAsset(companyId: string, assetId: string): Promise<AssetRecord | null>;

  // --- Interventions Operations (P1.4) ---
  getInterventionsByCompany(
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
  ): Promise<{ items: InterventionRecord[]; nextCursor?: string; totalCount?: number }>;
  getInterventionByIdAndCompany(interventionId: string, companyId: string): Promise<InterventionRecord | null>;
  createIntervention(
    companyId: string,
    data: Partial<InterventionRecord> & {
      customerId: string;
      locationId: string;
      description: string;
      createdBy: string;
      updatedBy: string;
    }
  ): Promise<InterventionRecord>;
  updateIntervention(
    companyId: string,
    interventionId: string,
    data: Partial<InterventionRecord> & { updatedBy: string },
    expectedStatus?: InterventionStatus,
  ): Promise<InterventionRecord | null>;
}

export class PostgresAdapter implements IDatabaseAdapter {
  private pool: Pool;
  private isClosed = false;
  public tokenStore = tokenStore;

  constructor(
    customPoolOrUrl?: Pool | string,
    runtimeOptions?: { isProduction?: boolean; ca?: string },
  ) {
    if (customPoolOrUrl && typeof (customPoolOrUrl as any).query === "function") {
      this.pool = customPoolOrUrl as Pool;
      if (typeof (this.pool as any).on === "function") {
        this.pool.on("error", (err: any) => {
          console.error("[PostgresPoolError] Unexpected error on idle PostgreSQL client:", err?.message || err);
        });
      }
      return;
    }

    // A caller supplying explicit runtime options (the database factory) must not
    // have its production TLS policy inferred from unrelated process.env values.
    const isProd = runtimeOptions?.isProduction ?? (getRuntimeMode() === "production");
    const dbUrl = typeof customPoolOrUrl === "string"
      ? customPoolOrUrl
      : (isProd ? process.env.DATABASE_URL : (process.env.DATABASE_URL || config.DATABASE_URL));

    if (!dbUrl && isProd) {
      throw new Error("CRITICAL SECURITY ERROR: DATABASE_URL is missing in production.");
    }

    const connectionOptions = getPostgresConnectionOptions(
      dbUrl,
      isProd,
      runtimeOptions?.ca ?? config.DATABASE_SSL_CA,
    );

    const maxConnections = Number(process.env.PG_POOL_MAX) || 20;
    const connectionTimeoutMillis = Number(process.env.PG_CONNECTION_TIMEOUT_MS) || 5000;
    const idleTimeoutMillis = Number(process.env.PG_IDLE_TIMEOUT_MS) || 30000;

    this.pool = new Pool({
      ...connectionOptions,
      max: maxConnections,
      connectionTimeoutMillis,
      idleTimeoutMillis,
      keepAlive: true,
    });

    // Handle unexpected idle client connection pool errors without crashing the process
    this.pool.on("error", (err: any) => {
      console.error("[PostgresPoolError] Unexpected error on idle PostgreSQL client:", err?.message || err);
    });
  }

  public getPool(): Pool {
    return this.pool;
  }

  public async ping(timeoutMs = 2000): Promise<boolean> {
    let timer: NodeJS.Timeout | null = null;
    let timedOut = false;
    let acquiredClient: PoolClient | null = null;

    try {
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          reject(new Error("Database ping timed out"));
        }, timeoutMs);
      });

      const doPing = async () => {
        if (typeof this.pool.connect === "function") {
          const client = await this.pool.connect();
          acquiredClient = client;
          if (timedOut) {
            try {
              client.release(true);
            } catch { }
            return;
          }
          await client.query("SELECT 1");
        } else {
          await this.pool.query("SELECT 1");
        }
      };

      await Promise.race([doPing(), timeoutPromise]);
      return true;
    } catch (error) {
      console.error("[PostgresAdapter] PostgreSQL ping failed:", getPostgresPingFailureCategory(error));
      return false;
    } finally {
      if (timer) clearTimeout(timer);
      if (acquiredClient) {
        try {
          if (timedOut) {
            acquiredClient.release(true);
          } else {
            acquiredClient.release();
          }
        } catch { }
      }
    }
  }

  public async close(): Promise<void> {
    if (this.isClosed) return;
    this.isClosed = true;
    try {
      await this.pool.end();
    } catch (err) {
      console.error("[PostgresAdapter] Error closing connection pool:", err);
      throw err;
    }
  }

  /**
   * Initializes runtime bootstrap data (Master Company & SuperAdmin user).
   * Schema evolution is exclusively governed by the migration runner (runMigrations).
   */
  public async initDatabase(): Promise<void> {
    // Ensure master company exists in PostgreSQL
    const masterCompanyId = "comp-master-001";
    const masterCompanyName = config.SUPERADMIN_COMPANY_NAME || "BaseGrid Master Platform";
    const now = new Date().toISOString();

    await this.pool.query(
      `INSERT INTO companies (id, name, "vatNumber", address, "defaultHourlyRate", "reportFooterNotes", "stripeSubscriptionStatus", "maxUsers", "featurePdfExport", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (id) DO NOTHING`,
      [masterCompanyId, masterCompanyName, "00000000000", "Admin Network", 0, "", "Master", 999, true, now, now],
    );

    // Ensure SuperAdmin user exists in PostgreSQL if credentials configured
    if (config.SUPERADMIN_EMAIL && config.SUPERADMIN_PASSWORD) {
      const saEmail = normalizeEmail(config.SUPERADMIN_EMAIL);
      const masterUserId = "usr-superadmin-001";

      const usersRes = await this.pool.query(
        'SELECT id, email, role FROM users WHERE id = $1 OR email = $2',
        [masterUserId, saEmail],
      );

      if (usersRes.rows.length === 0) {
        // CASE A: No matching user exists by ID or email -> create SuperAdmin
        const { hash, salt } = hashPassword(config.SUPERADMIN_PASSWORD);
        try {
          await this.pool.query(
            `INSERT INTO users (id, email, "fullName", role, "companyId", "companyName", "passwordHash", salt, "isActive", provider, "emailConfirmed", "phoneNumber", "createdAt", "updatedAt", "platformRole")
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
            [
              masterUserId,
              saEmail,
              "System SuperAdmin",
              "superadmin",
              masterCompanyId,
              masterCompanyName,
              hash,
              salt,
              true,
              "local",
              true,
              "+39 02 1234567",
              now,
              now,
              "ceo",
            ],
          );
        } catch (insertErr: any) {
          // Concurrency protection: if another process concurrently inserted between SELECT and INSERT
          if (
            insertErr?.code === "23505" ||
            String(insertErr?.message || "").includes("duplicate key") ||
            String(insertErr?.message || "").includes("unique constraint")
          ) {
            const recheck = await this.pool.query(
              'SELECT id, email, role FROM users WHERE id = $1 OR email = $2',
              [masterUserId, saEmail],
            );
            if (
              recheck.rows.length === 1 &&
              recheck.rows[0].id === masterUserId &&
              recheck.rows[0].email === saEmail
            ) {
              await this.pool.query(
                `UPDATE users SET "passwordHash" = $1, salt = $2, "updatedAt" = $3, "platformRole" = 'ceo' WHERE id = $4`,
                [hash, salt, now, masterUserId],
              );
            } else {
              throw insertErr;
            }
          } else {
            throw insertErr;
          }
        }
      } else if (usersRes.rows.length === 1) {
        const existing = usersRes.rows[0];
        if (existing.id === masterUserId && existing.email === saEmail) {
          // CASE B: Matching user exists with expected identity -> safe update/reconciliation
          const { hash, salt } = hashPassword(config.SUPERADMIN_PASSWORD);
          await this.pool.query(
            `UPDATE users SET "passwordHash" = $1, salt = $2, "updatedAt" = $3, "platformRole" = 'ceo' WHERE id = $4`,
            [hash, salt, now, masterUserId],
          );
        } else if (existing.id !== masterUserId && existing.email === saEmail) {
          // CASE C: Same email exists with a different user ID -> fail controlled
          throw new Error(
            `CRITICAL BOOTSTRAP ERROR: SuperAdmin email (${saEmail}) is already assigned to a different user ID (${existing.id}).`,
          );
        } else if (existing.id === masterUserId && existing.email !== saEmail) {
          // CASE D: Same ID exists with a different email -> fail controlled
          throw new Error(
            `CRITICAL BOOTSTRAP ERROR: SuperAdmin ID (${masterUserId}) is already assigned to a different email address (${existing.email}).`,
          );
        }
      } else {
        // Multiple collision records
        throw new Error(
          `CRITICAL BOOTSTRAP ERROR: SuperAdmin ID (${masterUserId}) and email (${saEmail}) conflict with separate existing user accounts.`,
        );
      }
    }
  }

  public async withTransaction<T>(callback: (client: TransactionClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    let txStarted = false;
    try {
      await client.query("BEGIN");
      txStarted = true;
      const result = await callback(client);
      await client.query("COMMIT");
      return result;
    } catch (e) {
      if (txStarted) {
        try {
          await client.query("ROLLBACK");
        } catch (rollbackErr) {
          console.error("[PostgresTransaction] ROLLBACK failed:", rollbackErr);
        }
      }
      throw e;
    } finally {
      try {
        client.release();
      } catch (releaseErr) {
        console.error("[PostgresTransaction] client.release failed:", releaseErr);
      }
    }
  }

  // --- Users Operations ---

  public async incrementUserAuthVersion(userId: string): Promise<number | null> {
    try {
      const res = await this.pool.query(
        'UPDATE users SET "authVersion" = "authVersion" + 1, "updatedAt" = $1 WHERE id = $2 RETURNING "authVersion"',
        [new Date().toISOString(), userId]
      );
      if (res.rowCount === 0) return null;
      return res.rows[0].authVersion;
    } catch (err) {
      console.error("[PostgresAdapter] Error incrementing authVersion:", err);
      throw err;
    }
  }

  public async updatePasswordAndIncrementAuthVersion(
    userId: string,
    passwordHash: string,
    salt: string,
    profileUpdates?: Partial<Pick<UserRecord, "fullName" | "email" | "phoneNumber" | "emailConfirmed" | "avatarDataUrl">>,
  ): Promise<UserRecord | null> {
    try {
      const now = new Date().toISOString();
      const setClauses = [
        '"passwordHash" = $1',
        'salt = $2',
        '"authVersion" = "authVersion" + 1',
        '"updatedAt" = $3',
      ];
      const params: any[] = [passwordHash, salt, now];
      let paramIndex = 4;

      if (profileUpdates?.fullName !== undefined) {
        setClauses.push(`"fullName" = $${paramIndex}`);
        params.push(profileUpdates.fullName);
        paramIndex++;
      }
      if (profileUpdates?.email !== undefined) {
        setClauses.push(`email = $${paramIndex}`);
        params.push(profileUpdates.email);
        paramIndex++;
      }
      if (profileUpdates?.phoneNumber !== undefined) {
        setClauses.push(`"phoneNumber" = $${paramIndex}`);
        params.push(profileUpdates.phoneNumber);
        paramIndex++;
      }
      if (profileUpdates?.emailConfirmed !== undefined) {
        setClauses.push(`"emailConfirmed" = $${paramIndex}`);
        params.push(profileUpdates.emailConfirmed);
        paramIndex++;
      }
      if (profileUpdates?.avatarDataUrl !== undefined) {
        setClauses.push(`"avatarDataUrl" = $${paramIndex}`);
        params.push(profileUpdates.avatarDataUrl);
        paramIndex++;
      }

      params.push(userId);
      const sql = `UPDATE users SET ${setClauses.join(", ")} WHERE id = $${paramIndex} RETURNING *`;

      const res = await this.pool.query(sql, params);
      if (!res.rows[0]) return null;
      return mapUserRow(res.rows[0]);
    } catch (err) {
      console.error("[PostgresAdapter] Error updating password and incrementing authVersion:", err);
      throw err;
    }
  }

  public async findUserById(id: string): Promise<UserRecord | null> {
    const res = await this.pool.query("SELECT * FROM users WHERE id = $1 LIMIT 1", [id]);
    return res.rows[0] ? mapUserRow(res.rows[0]) : null;
  }

  public async findUserByEmail(email: string): Promise<UserRecord | null> {
    const res = await this.pool.query(
      'SELECT * FROM users WHERE email = $1 AND COALESCE("isDeleted", FALSE) = FALSE LIMIT 1',
      [normalizeEmail(email)],
    );
    return res.rows[0] ? mapUserRow(res.rows[0]) : null;
  }

  public async createUser(params: any): Promise<{ user: UserRecord; company: CompanyRecord }> {
    try {
      return await this.withTransaction(async (client) => {
        const normalized = normalizeEmail(params.email);
        const existing = await client.query("SELECT id FROM users WHERE email = $1 LIMIT 1", [
          normalized,
        ]);
        if (existing.rowCount && existing.rowCount > 0) {
          throw new Error("Email already registered");
        }

        const now = new Date().toISOString();
        const companyId = `comp-${randomUUID()}`;

        const newCompany: CompanyRecord = {
          id: companyId,
          name: (params.companyName || "Azienda Senza Nome").trim(),
          vatNumber: "",
          address: "",
          defaultHourlyRate: 45,
          reportFooterNotes: "Grazie per aver scelto i nostri servizi professionali.",
          stripeSubscriptionStatus: "Non configurato",
          maxUsers: 5,
          ...createCompanyTrial(now, normalized),
          featurePdfExport: true,
          createdAt: now,
          updatedAt: now,
        };

        await client.query(
          `INSERT INTO companies (id, name, "vatNumber", address, "defaultHourlyRate", "reportFooterNotes", "stripeSubscriptionStatus", "maxUsers", "featurePdfExport", "trialStartedAt", "trialEndsAt", "trialGrantKey", "createdAt", "updatedAt") 
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
          [
            newCompany.id,
            newCompany.name,
            newCompany.vatNumber,
            newCompany.address,
            newCompany.defaultHourlyRate,
            newCompany.reportFooterNotes,
            newCompany.stripeSubscriptionStatus,
            newCompany.maxUsers,
            newCompany.featurePdfExport,
            newCompany.trialStartedAt,
            newCompany.trialEndsAt,
            newCompany.trialGrantKey,
            newCompany.createdAt,
            newCompany.updatedAt,
          ],
        );

        const { hash, salt } = hashPassword(params.password || randomUUID());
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

        await client.query(
          `INSERT INTO users (id, email, "fullName", role, "companyId", "companyName", "passwordHash", salt, "isActive", provider, "emailConfirmed", "phoneNumber", "createdAt", "updatedAt")
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
          [
            newUser.id,
            newUser.email,
            newUser.fullName,
            newUser.role,
            newUser.companyId,
            newUser.companyName,
            newUser.passwordHash,
            newUser.salt,
            newUser.isActive,
            newUser.provider,
            newUser.emailConfirmed,
            newUser.phoneNumber,
            newUser.createdAt,
            newUser.updatedAt,
          ],
        );

        return { user: newUser, company: newCompany };
      });
    } catch (err: any) {
      if (err.code === "23505" || err.message?.includes("already registered") || err.detail?.includes("Key (email)")) {
        throw new Error("Email already registered");
      }
      throw err;
    }
  }

  public async createGoogleUser(
    params: any,
  ): Promise<{ user: UserRecord; company: CompanyRecord }> {
    try {
      return await this.withTransaction(async (client) => {
        const normalized = normalizeEmail(params.email);
        const existingRes = await client.query("SELECT * FROM users WHERE email = $1 LIMIT 1", [
          normalized,
        ]);

        if (existingRes.rowCount && existingRes.rowCount > 0) {
          const existing = mapUserRow(existingRes.rows[0]);
          if (existing.provider !== "google") {
            throw new Error("Account exists with non-Google provider");
          }
          const compRes = await client.query("SELECT * FROM companies WHERE id = $1 LIMIT 1", [
            existing.companyId,
          ]);
          return { user: existing, company: mapCompanyRow(compRes.rows[0]) };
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
          reportFooterNotes: "Servizi di manutenzione e installazione.",
          stripeSubscriptionStatus: "Non configurato",
          maxUsers: 5,
          ...createCompanyTrial(now, normalized),
          featurePdfExport: true,
          createdAt: now,
          updatedAt: now,
        };

        await client.query(
          `INSERT INTO companies (id, name, "vatNumber", address, "defaultHourlyRate", "reportFooterNotes", "stripeSubscriptionStatus", "maxUsers", "featurePdfExport", "trialStartedAt", "trialEndsAt", "trialGrantKey", "createdAt", "updatedAt") 
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
          [
            newCompany.id,
            newCompany.name,
            newCompany.vatNumber,
            newCompany.address,
            newCompany.defaultHourlyRate,
            newCompany.reportFooterNotes,
            newCompany.stripeSubscriptionStatus,
            newCompany.maxUsers,
            newCompany.featurePdfExport,
            newCompany.trialStartedAt,
            newCompany.trialEndsAt,
            newCompany.trialGrantKey,
            newCompany.createdAt,
            newCompany.updatedAt,
          ],
        );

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

        await client.query(
          `INSERT INTO users (id, email, "fullName", role, "companyId", "companyName", "passwordHash", salt, "isActive", provider, "emailConfirmed", "phoneNumber", "createdAt", "updatedAt")
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
          [
            newUser.id,
            newUser.email,
            newUser.fullName,
            newUser.role,
            newUser.companyId,
            newUser.companyName,
            newUser.passwordHash,
            newUser.salt,
            newUser.isActive,
            newUser.provider,
            newUser.emailConfirmed,
            newUser.phoneNumber,
            newUser.createdAt,
            newUser.updatedAt,
          ],
        );

        return { user: newUser, company: newCompany };
      });
    } catch (err: any) {
      if (err.code === "23505" || err.detail?.includes("Key (email)")) {
        const normalized = normalizeEmail(params.email);
        const existing = await this.findUserByEmail(normalized);
        if (existing) {
          // A concurrent Google sign-in may race with account creation. Never treat a
          // local-password account with the same email as a successful Google login.
          if (existing.provider !== "google") {
            throw new Error("Account exists with non-Google provider");
          }
          const company = await this.findCompanyById(existing.companyId);
          if (company) {
            return { user: existing, company };
          }
        }
      }
      throw err;
    }
  }

  public async updateUser(id: string, updates: Partial<UserRecord>): Promise<UserRecord | null> {
    // Apply only explicitly supplied fields. Read-modify-write of the full user row can
    // overwrite concurrent password, role, or activation changes with stale values.
    const columns: Array<[keyof UserRecord, string]> = [
      ["email", "email"],
      ["fullName", '"fullName"'],
      ["role", "role"],
      ["companyName", '"companyName"'],
      ["passwordHash", '"passwordHash"'],
      ["salt", "salt"],
      ["isActive", '"isActive"'],
      ["emailConfirmed", '"emailConfirmed"'],
      ["phoneNumber", '"phoneNumber"'],
      ["avatarDataUrl", '"avatarDataUrl"'],
    ];
    const setClauses: string[] = [];
    const params: unknown[] = [];
    for (const [field, column] of columns) {
      if (Object.prototype.hasOwnProperty.call(updates, field)) {
        params.push(updates[field]);
        setClauses.push(`${column} = $${params.length}`);
      }
    }

    params.push(new Date().toISOString());
    setClauses.push(`"updatedAt" = $${params.length}`);
    params.push(id);

    const res = await this.pool.query(
      `UPDATE users SET ${setClauses.join(", ")} WHERE id = $${params.length} RETURNING *`,
      params,
    );
    return res.rows[0] ? mapUserRow(res.rows[0]) : null;
  }

  /**
   * Atomically invalidates existing email-verification tokens and updates the email
   * while incrementing authVersion. Lock order matches verifyEmailWithToken
   * (auth_tokens before users), preventing stale tokens from confirming a new address.
   */
  async updateUserAndIncrementAuthVersion(id: string, updates: Partial<UserRecord>): Promise<UserRecord | null> {
    return this.withTransaction(async (client) => {
      const now = new Date().toISOString();

      // Revoke first: verifyEmailWithToken locks the token row before updating users.
      // Keeping the same lock order avoids a token/user deadlock and closes the race
      // where an old token could confirm the newly changed email.
      await client.query(
        `UPDATE auth_tokens
         SET consumed = true, "consumedAt" = $1
         WHERE "userId" = $2 AND type = 'email_verification' AND consumed = false`,
        [now, id],
      );

      const columns: Array<[keyof UserRecord, string]> = [
        ["email", "email"],
        ["fullName", '"fullName"'],
        ["role", "role"],
        ["companyName", '"companyName"'],
        ["passwordHash", '"passwordHash"'],
        ["salt", "salt"],
        ["isActive", '"isActive"'],
        ["emailConfirmed", '"emailConfirmed"'],
        ["phoneNumber", '"phoneNumber"'],
        ["avatarDataUrl", '"avatarDataUrl"'],
      ];
      const setClauses: string[] = [];
      const params: unknown[] = [];
      for (const [field, column] of columns) {
        if (Object.prototype.hasOwnProperty.call(updates, field)) {
          params.push(updates[field]);
          setClauses.push(`${column} = $${params.length}`);
        }
      }

      setClauses.push('"authVersion" = COALESCE("authVersion", 0) + 1');
      params.push(now);
      setClauses.push(`"updatedAt" = $${params.length}`);
      params.push(id);

      const res = await client.query(
        `UPDATE users SET ${setClauses.join(", ")} WHERE id = $${params.length} RETURNING *`,
        params,
      );
      return res.rows[0] ? mapUserRow(res.rows[0]) : null;
    });
  }

  // --- Company Operations ---
  public async findCompanyById(id: string): Promise<CompanyRecord | null> {
    const res = await this.pool.query(
      'SELECT id, name, "vatNumber", address, "defaultHourlyRate", "reportFooterNotes", "stripeSubscriptionStatus", "subscriptionPlanId", "maxUsers", "featurePdfExport", "isActive", "deletionScheduledAt", "purgeAfter", "deletionPreviousIsActive", "trialStartedAt", "trialEndsAt", "trialGrantKey", "createdAt", "updatedAt" FROM companies WHERE id = $1 LIMIT 1',
      [id],
    );
    return res.rows[0] ? mapCompanyRow(res.rows[0]) : null;
  }

  public async findCompanyWithLogoById(id: string): Promise<CompanyRecord | null> {
    const res = await this.pool.query("SELECT * FROM companies WHERE id = $1 LIMIT 1", [id]);
    return res.rows[0] ? mapCompanyRow(res.rows[0]) : null;
  }

  public async updateCompany(
    id: string,
    updates: Partial<CompanyRecord>,
  ): Promise<CompanyRecord | null> {
    // Patch only caller-supplied columns to avoid overwriting concurrent changes
    // to subscription, activation, branding, or company settings from a stale snapshot.
    const columns: Array<[keyof CompanyRecord, string]> = [
      ["name", "name"],
      ["vatNumber", '"vatNumber"'],
      ["address", "address"],
      ["contactEmail", '"contactEmail"'],
      ["contactPhone", '"contactPhone"'],
      ["serviceArea", '"serviceArea"'],
      ["serviceCategories", '"serviceCategories"'],
      ["locale", "locale"],
      ["timeZone", '"timeZone"'],
      ["defaultHourlyRate", '"defaultHourlyRate"'],
      ["reportFooterNotes", '"reportFooterNotes"'],
      ["stripeSubscriptionStatus", '"stripeSubscriptionStatus"'],
      ["subscriptionPlanId", '"subscriptionPlanId"'],
      ["maxUsers", '"maxUsers"'],
      ["featurePdfExport", '"featurePdfExport"'],
      ["isActive", '"isActive"'],
      ["logoDataUrl", '"logoDataUrl"'],
      ["trialGrantKey", '"trialGrantKey"'],
    ];
    const setClauses: string[] = [];
    const params: unknown[] = [];
    for (const [field, column] of columns) {
      if (Object.prototype.hasOwnProperty.call(updates, field)) {
        const value = field === "serviceCategories" ? JSON.stringify(updates[field]) : updates[field];
        params.push(value);
        setClauses.push(`${column} = $${params.length}`);
      }
    }

    params.push(new Date().toISOString());
    setClauses.push(`"updatedAt" = $${params.length}`);
    params.push(id);
    const whereClauses = [`id = $${params.length}`];

    // Compare-and-set the VAT claim in PostgreSQL so concurrent onboarding
    // requests cannot overwrite a VAT identity claimed by another request.
    if (Object.prototype.hasOwnProperty.call(updates, "trialGrantKey")) {
      params.push(updates.trialGrantKey);
      whereClauses.push(`(COALESCE("trialGrantKey", '') NOT LIKE 'vat:%' OR "trialGrantKey" = $${params.length})`);
    }
    if (Object.prototype.hasOwnProperty.call(updates, "vatNumber")) {
      let expectedVatGrantKey: string | null = null;
      try {
        expectedVatGrantKey = createCompanyVatTrialGrantKey(String(updates.vatNumber));
      } catch {
        // Invalid values are rejected by the service; this predicate still prevents
        // a direct adapter caller from changing or removing an already-claimed VAT.
      }
      params.push(expectedVatGrantKey);
      whereClauses.push(`(COALESCE("trialGrantKey", '') NOT LIKE 'vat:%' OR "trialGrantKey" = $${params.length})`);
    }

    const res = await this.pool.query(
      `UPDATE companies SET ${setClauses.join(", ")} WHERE ${whereClauses.join(" AND ")} RETURNING *`,
      params,
    );
    return res.rows[0] ? mapCompanyRow(res.rows[0]) : null;
  }


  /**
   * Atomically updates CEO-editable company profile fields and records only changed field names.
   * Submitted profile values are never copied into audit metadata.
   */
  public async updateCompanyWithAudit(
    id: string,
    updates: Partial<CompanyRecord>,
    audit: CreateAdminAuditEventInput,
  ): Promise<CompanyRecord | null> {
    const editableFields = [
      { key: "name", column: "name" },
      { key: "vatNumber", column: '"vatNumber"' },
      { key: "trialGrantKey", column: '"trialGrantKey"' },
      { key: "address", column: "address" },
      { key: "defaultHourlyRate", column: '"defaultHourlyRate"' },
      { key: "reportFooterNotes", column: '"reportFooterNotes"' },
      { key: "subscriptionPlanId", column: '"subscriptionPlanId"' },
      { key: "maxUsers", column: '"maxUsers"' },
    ] as const;
    const unsupportedFields = Object.keys(updates).filter(
      (key) => !editableFields.some((field) => field.key === key),
    );
    if (
      !id ||
      audit.targetType !== "company" ||
      audit.targetId !== id ||
      !audit.actorUserId ||
      !audit.action ||
      unsupportedFields.length > 0
    ) {
      throw new Error("ADMIN_AUDIT_INVALID_INPUT");
    }

    return this.withTransaction(async (client) => {
      const currentResult = await client.query(
        "SELECT * FROM companies WHERE id = $1 FOR UPDATE",
        [id],
      );
      if (!currentResult.rows[0]) return null;
      const current = mapCompanyRow(currentResult.rows[0]);
      assertCompanyTrialVatIdentityImmutable(current, updates);
      const changedFields = editableFields.filter(({ key }) =>
        updates[key] !== undefined && updates[key] !== current[key],
      );
      if (changedFields.length === 0) return current;

      const now = new Date().toISOString();
      const setClauses: string[] = [];
      const params: unknown[] = [];
      for (const field of changedFields) {
        params.push(updates[field.key]);
        setClauses.push(field.column + " = " + String.fromCharCode(36) + params.length);
      }
      params.push(now);
      setClauses.push('"updatedAt" = ' + String.fromCharCode(36) + params.length);
      params.push(id);

      const updateSql = "UPDATE companies SET " + setClauses.join(", ") +
        " WHERE id = " + String.fromCharCode(36) + params.length + " RETURNING *";
      const updatedResult = await client.query(updateSql, params);
      if (!updatedResult.rows[0]) return null;

      const changedFieldsValue = changedFields.map(({ key }) => key).join(",");
      await client.query(
        `INSERT INTO admin_audit_events (id, "actorUserId", action, "targetType", "targetId", metadata)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
        [
          `audit-${randomUUID()}`,
          audit.actorUserId,
          audit.action,
          audit.targetType,
          audit.targetId,
          JSON.stringify({ changedFields: changedFieldsValue }),
        ],
      );
      return mapCompanyRow(updatedResult.rows[0]);
    });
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

    return this.withTransaction(async (client) => {
      const currentResult = await client.query(
        'SELECT id, name, "vatNumber", address, "defaultHourlyRate", "reportFooterNotes", "stripeSubscriptionStatus", "subscriptionPlanId", "maxUsers", "featurePdfExport", "isActive", "deletionScheduledAt", "purgeAfter", "deletionPreviousIsActive", "trialStartedAt", "trialEndsAt", "trialGrantKey", "createdAt", "updatedAt" FROM companies WHERE id = $1 FOR UPDATE',
        [companyId],
      );
      if (!currentResult.rows[0]) return null;
      const current = mapCompanyRow(currentResult.rows[0]);
      if (current.deletionScheduledAt) {
        throw new ConflictError("L'azienda ha un'eliminazione programmata. Usa il flusso di ripristino.");
      }
      if (current.isActive === isActive) return current;

      const now = new Date().toISOString();
      const updatedResult = await client.query(
        'UPDATE companies SET "isActive" = $1, "updatedAt" = $2 WHERE id = $3 RETURNING id, name, "vatNumber", address, "defaultHourlyRate", "reportFooterNotes", "stripeSubscriptionStatus", "subscriptionPlanId", "maxUsers", "featurePdfExport", "isActive", "deletionScheduledAt", "purgeAfter", "deletionPreviousIsActive", "trialStartedAt", "trialEndsAt", "trialGrantKey", "createdAt", "updatedAt"',
        [isActive, now, companyId],
      );
      await client.query(
        'UPDATE users SET "authVersion" = "authVersion" + 1, "updatedAt" = $1 WHERE "companyId" = $2',
        [now, companyId],
      );

      const auditId = `audit-${randomUUID()}`;
      await client.query(
        `INSERT INTO admin_audit_events (id, "actorUserId", action, "targetType", "targetId", metadata)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
        [
          auditId,
          audit.actorUserId,
          audit.action,
          audit.targetType,
          audit.targetId,
          JSON.stringify({ ...(audit.metadata ?? {}), isActive }),
        ],
      );
      return mapCompanyRow(updatedResult.rows[0]);
    });
  }

  public async scheduleCompanyDeletionWithAudit(
    companyId: string,
    audit: CreateAdminAuditEventInput,
  ): Promise<CompanyLifecycleMutationResult | null> {
    if (!companyId || audit.targetType !== "company" || audit.targetId !== companyId || !audit.actorUserId || audit.action !== "tenant.deletion.scheduled") {
      throw new Error("ADMIN_AUDIT_INVALID_INPUT");
    }
    return this.withTransaction(async (client) => {
      const currentResult = await client.query("SELECT * FROM companies WHERE id = $1 FOR UPDATE", [companyId]);
      if (!currentResult.rows[0]) return null;
      const current = mapCompanyRow(currentResult.rows[0]);
      if (current.deletionScheduledAt) return { company: current, changed: false };
      const now = new Date();
      const scheduledAt = now.toISOString();
      const purgeAfter = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();
      const updatedResult = await client.query(
        'UPDATE companies SET "isActive" = false, "deletionScheduledAt" = $1, "purgeAfter" = $2, "deletionPreviousIsActive" = $3, "updatedAt" = $1 WHERE id = $4 RETURNING *',
        [scheduledAt, purgeAfter, current.isActive !== false, companyId],
      );
      await client.query(
        'UPDATE users SET "authVersion" = "authVersion" + 1, "updatedAt" = $1 WHERE "companyId" = $2',
        [scheduledAt, companyId],
      );
      await client.query(
        `INSERT INTO admin_audit_events (id, "actorUserId", action, "targetType", "targetId", metadata)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
        [
          `audit-${randomUUID()}`, audit.actorUserId, audit.action, audit.targetType, audit.targetId,
          JSON.stringify({ recoveryWindowDays: 30, purgeAfter }),
        ],
      );
      return { company: mapCompanyRow(updatedResult.rows[0]), changed: true };
    });
  }

  public async restoreCompanyDeletionWithAudit(
    companyId: string,
    audit: CreateAdminAuditEventInput,
  ): Promise<CompanyLifecycleMutationResult | null> {
    if (!companyId || audit.targetType !== "company" || audit.targetId !== companyId || !audit.actorUserId || audit.action !== "tenant.deletion.restored") {
      throw new Error("ADMIN_AUDIT_INVALID_INPUT");
    }
    return this.withTransaction(async (client) => {
      const currentResult = await client.query("SELECT * FROM companies WHERE id = $1 FOR UPDATE", [companyId]);
      if (!currentResult.rows[0]) return null;
      const current = mapCompanyRow(currentResult.rows[0]);
      if (!current.deletionScheduledAt || !current.purgeAfter) return { company: current, changed: false };
      if (new Date(current.purgeAfter).getTime() <= Date.now()) {
        throw new ConflictError("Il periodo di recupero di 30 giorni è scaduto; il ripristino non è più consentito.");
      }
      const now = new Date().toISOString();
      const restoredActive = current.deletionPreviousIsActive !== false;
      const updatedResult = await client.query(
        'UPDATE companies SET "isActive" = $1, "deletionScheduledAt" = NULL, "purgeAfter" = NULL, "deletionPreviousIsActive" = NULL, "updatedAt" = $2 WHERE id = $3 RETURNING *',
        [restoredActive, now, companyId],
      );
      await client.query(
        'UPDATE users SET "authVersion" = "authVersion" + 1, "updatedAt" = $1 WHERE "companyId" = $2',
        [now, companyId],
      );
      await client.query(
        `INSERT INTO admin_audit_events (id, "actorUserId", action, "targetType", "targetId", metadata)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
        [
          `audit-${randomUUID()}`, audit.actorUserId, audit.action, audit.targetType, audit.targetId,
          JSON.stringify({ restoredActive }),
        ],
      );
      return { company: mapCompanyRow(updatedResult.rows[0]), changed: true };
    });
  }

  public async getTenantDeletionImpact(companyId: string): Promise<TenantDeletionImpact | null> {
    const result = await this.pool.query(
      `SELECT c.id,
        (SELECT COUNT(*)::int FROM users u WHERE u."companyId" = c.id) AS users,
        (SELECT COUNT(*)::int FROM customers x WHERE x."companyId" = c.id) AS customers,
        (SELECT COUNT(*)::int FROM locations x WHERE x."companyId" = c.id) AS locations,
        (SELECT COUNT(*)::int FROM assets x WHERE x."companyId" = c.id) AS assets,
        (SELECT COUNT(*)::int FROM interventions x WHERE x."companyId" = c.id) AS interventions,
        (SELECT COUNT(*)::int FROM reports x WHERE x."companyId" = c.id) AS reports
       FROM companies c WHERE c.id = $1`,
      [companyId],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      users: Number(row.users),
      customers: Number(row.customers),
      locations: Number(row.locations),
      assets: Number(row.assets),
      interventions: Number(row.interventions),
      reports: Number(row.reports),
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
    return this.withTransaction(async (client) => {
      const companyResult = await client.query("SELECT * FROM companies WHERE id = $1 FOR UPDATE", [companyId]);
      if (!companyResult.rows[0]) return null;
      const company = mapCompanyRow(companyResult.rows[0]);
      if (!company.deletionScheduledAt || !company.purgeAfter) {
        throw new ConflictError("Prima di cancellare definitivamente devi pianificare l'eliminazione.");
      }
      if (new Date(company.purgeAfter).getTime() > Date.now()) {
        throw new ConflictError("La finestra di recupero di 30 giorni non è ancora scaduta.");
      }

      const platformIdentity = await client.query(
        'SELECT id FROM users WHERE "companyId" = $1 AND ("platformRole" = \'ceo\' OR role = \'superadmin\') LIMIT 1',
        [companyId],
      );
      if (platformIdentity.rows.length > 0) {
        throw new ForbiddenError("Non è consentito cancellare l'identità della piattaforma.");
      }

      const impactResult = await client.query(
        `SELECT
          (SELECT COUNT(*)::int FROM users WHERE "companyId" = $1) AS users,
          (SELECT COUNT(*)::int FROM customers WHERE "companyId" = $1) AS customers,
          (SELECT COUNT(*)::int FROM locations WHERE "companyId" = $1) AS locations,
          (SELECT COUNT(*)::int FROM assets WHERE "companyId" = $1) AS assets,
          (SELECT COUNT(*)::int FROM interventions WHERE "companyId" = $1) AS interventions,
          (SELECT COUNT(*)::int FROM reports WHERE "companyId" = $1) AS reports`,
        [companyId],
      );
      const row = impactResult.rows[0];
      const impact: TenantDeletionImpact = {
        users: Number(row.users),
        customers: Number(row.customers),
        locations: Number(row.locations),
        assets: Number(row.assets),
        interventions: Number(row.interventions),
        reports: Number(row.reports),
      };
      const userIdsResult = await client.query('SELECT id FROM users WHERE "companyId" = $1', [companyId]);
      const userIds = userIdsResult.rows.map((item: { id: string }) => item.id);
      const now = new Date().toISOString();
      const insertAudit = async (action: string, metadata: Record<string, string | number | boolean | null>) => {
        await client.query(
          `INSERT INTO admin_audit_events (id, "actorUserId", action, "targetType", "targetId", metadata)
           VALUES ($1, $2, $3, 'company', $4, $5::jsonb)`,
          [`audit-${randomUUID()}`, audit.actorUserId, action, companyId, JSON.stringify(metadata)],
        );
      };
      await insertAudit("tenant.purge.started", { ...impact, backupCopies: "may_remain_until_provider_retention" });

      // Deliberate dependency order. Do not rely on broad cascading deletes or disabled constraints.
      await client.query('DELETE FROM reports WHERE "companyId" = $1', [companyId]);
      await client.query('DELETE FROM interventions WHERE "companyId" = $1', [companyId]);
      await client.query('DELETE FROM assets WHERE "companyId" = $1', [companyId]);
      await client.query('DELETE FROM locations WHERE "companyId" = $1', [companyId]);
      await client.query('DELETE FROM customers WHERE "companyId" = $1', [companyId]);
      await client.query('DELETE FROM invite_tokens WHERE "companyId" = $1', [companyId]);
      await client.query('DELETE FROM auth_tokens WHERE "userId" = ANY($1::varchar[])', [userIds]);
      if (userIds.length > 0) {
        // Preserve CEO/platform audit history while removing actor rows that would block user deletion.
        await client.query('DELETE FROM admin_audit_events WHERE "actorUserId" = ANY($1::varchar[])', [userIds]);
      }
      await client.query('DELETE FROM users WHERE "companyId" = $1', [companyId]);
      await insertAudit("tenant.purge.completed", { ...impact, backupCopies: "may_remain_until_provider_retention" });
      await client.query("DELETE FROM companies WHERE id = $1", [companyId]);
      return impact;
    });
  }

  public async getAllTenants(): Promise<CompanyRecord[]> {
    const res = await this.pool.query(
      'SELECT id, name, "vatNumber", address, "defaultHourlyRate", "reportFooterNotes", "stripeSubscriptionStatus", "subscriptionPlanId", "maxUsers", "featurePdfExport", "isActive", "deletionScheduledAt", "purgeAfter", "deletionPreviousIsActive", "trialStartedAt", "trialEndsAt", "trialGrantKey", "createdAt", "updatedAt" FROM companies ORDER BY "createdAt" DESC',
    );
    return res.rows.map(mapCompanyRow);
  }

  // --- Reports Operations ---
  public async getReportsByCompany(
    companyId: string,
    limit: number = 100,
  ): Promise<ReportRecord[]> {
    const res = await this.pool.query('SELECT * FROM reports WHERE "companyId" = $1 ORDER BY "createdAt" DESC LIMIT $2', [
      companyId,
      limit,
    ]);
    return res.rows.map(mapReportRow);
  }

  public async createReport(companyId: string, data: Partial<ReportRecord>): Promise<ReportRecord> {
    const now = new Date().toISOString();
    const id = data.id || `REP-${randomUUID()}`;

    const newReport: ReportRecord = {
      id,
      companyId,
      date: data.date || new Date().toLocaleDateString("it-IT"),
      time:
        data.time || new Date().toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" }),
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

    const insertSql = `INSERT INTO reports (id, "companyId", "customerId", "locationId", "interventionId", date, time, "workHours", "travelHours", status, client, technician, "materialsStatus", "materialsUsed", notes, "signatureBase64", "createdAt")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`;
    const insertParams = [
      newReport.id,
      newReport.companyId,
      newReport.customerId || null,
      newReport.locationId || null,
      newReport.interventionId || null,
      newReport.date,
      newReport.time,
      newReport.workHours,
      newReport.travelHours,
      newReport.status,
      JSON.stringify(newReport.client),
      JSON.stringify(newReport.technician),
      newReport.materialsStatus,
      JSON.stringify(newReport.materialsUsed),
      newReport.notes,
      newReport.signatureBase64,
      newReport.createdAt,
    ];

    if (newReport.interventionId) {
      // Serialize report creation with invoicing. The lock and INSERT must share
      // one transaction so a stale service-level preflight cannot race the status change.
      return this.withTransaction(async (client) => {
        const interventionResult = await client.query(
          `SELECT status, "customerId", "locationId" FROM interventions WHERE id = $1 AND "companyId" = $2 FOR UPDATE`,
          [newReport.interventionId, companyId],
        );
        const lockedIntervention = interventionResult.rows[0];
        if (!lockedIntervention) {
          throw new NotFoundError("Intervento non trovato o non accessibile.");
        }
        if (lockedIntervention.status === "fatturato") {
          throw new BadRequestError("Non è possibile creare un rapportino per un intervento già fatturato.");
        }
        if (
          (newReport.customerId != null && newReport.customerId !== lockedIntervention.customerId) ||
          (newReport.locationId != null && newReport.locationId !== lockedIntervention.locationId)
        ) {
          throw new ConflictError("L'intervento è cambiato durante la creazione del rapportino. Ricarica e riprova.");
        }
        await client.query(insertSql, insertParams);
        return newReport;
      });
    }

    await this.pool.query(insertSql, insertParams);
    return newReport;
  }

  public async getReportByInterventionId(companyId: string, interventionId: string): Promise<ReportRecord | null> {
    const res = await this.pool.query(
      `SELECT * FROM reports WHERE "interventionId" = $1 AND "companyId" = $2 LIMIT 1`,
      [interventionId, companyId],
    );
    if (res.rows.length === 0) return null;
    return mapReportRow(res.rows[0]);
  }

  public async getReportsByInterventionIdsAndCompany(interventionIds: string[], companyId: string): Promise<ReportRecord[]> {
    if (!companyId) throw new Error("DB_CONTRACT_ERROR: missing companyId in getReportsByInterventionIdsAndCompany");
    if (interventionIds.length === 0) return [];
    const res = await this.pool.query(
      `SELECT * FROM reports WHERE "companyId" = $1 AND "interventionId" = ANY($2::varchar[])`,
      [companyId, [...new Set(interventionIds)]],
    );
    return res.rows.map(mapReportRow);
  }

  public async getReportById(
    companyId: string,
    reportId: string
  ): Promise<ReportRecord | null> {
    if (!companyId || !reportId) {
      throw new Error("DB_CONTRACT_ERROR: missing companyId/reportId in getReportById");
    }
    const res = await this.pool.query(
      `SELECT * FROM reports WHERE id = $1 AND "companyId" = $2 LIMIT 1`,
      [reportId, companyId],
    );
    if (res.rows.length === 0) return null;
    return mapReportRow(res.rows[0]);
  }

  /**
   * Atomically updates a report only while it is still a draft and belongs to the tenant.
   * The status predicate prevents a concurrent submission from being overwritten.
   */
  public async updateDraftReport(
    companyId: string,
    reportId: string,
    updates: Partial<ReportRecord>,
  ): Promise<UpdateDraftReportResult> {
    if (!companyId || !reportId) {
      throw new Error("DB_CONTRACT_ERROR: missing companyId/reportId in updateDraftReport");
    }
    const result = await this.pool.query(
      `UPDATE reports
       SET date = COALESCE($3, date),
           time = COALESCE($4, time),
           "workHours" = COALESCE($5, "workHours"),
           "travelHours" = COALESCE($6, "travelHours"),
           client = COALESCE($7, client),
           "materialsStatus" = COALESCE($8, "materialsStatus"),
           "materialsUsed" = COALESCE($9, "materialsUsed"),
           notes = COALESCE($10, notes),
           status = COALESCE($11, status),
           "signatureBase64" = COALESCE($12, "signatureBase64")
       WHERE id = $1 AND "companyId" = $2 AND status = 'draft'
       RETURNING *`,
      [
        reportId,
        companyId,
        updates.date ?? null,
        updates.time ?? null,
        updates.workHours ?? null,
        updates.travelHours ?? null,
        updates.client ? JSON.stringify(updates.client) : null,
        updates.materialsStatus ?? null,
        updates.materialsUsed ? JSON.stringify(updates.materialsUsed) : null,
        updates.notes !== undefined ? updates.notes : null,
        updates.status ?? null,
        updates.signatureBase64 ?? null,
      ],
    );
    if (result.rows.length > 0) {
      return { status: "updated", report: mapReportRow(result.rows[0]) };
    }

    const existing = await this.pool.query(
      'SELECT status FROM reports WHERE id = $1 AND "companyId" = $2 LIMIT 1',
      [reportId, companyId],
    );
    if (existing.rows.length === 0) return { status: "not_found" };
    return { status: "not_draft" };
  }

  public async deleteReport(
    companyId: string,
    reportId: string
  ): Promise<boolean> {
    if (!companyId || !reportId) {
      throw new Error("DB_CONTRACT_ERROR: missing companyId/reportId in deleteReport");
    }
    const res = await this.pool.query(
      'DELETE FROM reports WHERE id = $1 AND "companyId" = $2 RETURNING id',
      [reportId, companyId],
    );
    return (res.rowCount ?? 0) > 0;
  }

  /**
   * P1.7 — Atomic "delete report + intervention state regression" operation.
   *
   * Runs every statement (report read with row lock, intervention read, status check,
   * regression update, deletion) inside a SINGLE PostgreSQL transaction:
   * - if no `client` is given, it opens its own transaction from the pool;
   * - if a `client` is given, it runs on that caller-managed transaction.
   *
   * Rollback guarantees:
   * - a linked `fatturato` intervention blocks deletion (nothing is modified);
   * - if the DELETE fails, the regression UPDATE is rolled back by the same transaction;
   * - if the UPDATE fails, the DELETE never executes;
   * - tenant isolation is enforced on every query (`companyId` filter).
   */
  public async deleteReportWithInterventionRegression(
    companyId: string,
    reportId: string,
    regressionNote: string,
    updatedBy: string,
    externalClient?: TransactionClient
  ): Promise<DeleteReportWithRegressionResult> {
    if (externalClient) {
      return this.runDeleteReportWithRegression(externalClient, companyId, reportId, regressionNote, updatedBy);
    }
    return this.withTransaction((client) =>
      this.runDeleteReportWithRegression(client, companyId, reportId, regressionNote, updatedBy)
    );
  }

  private async runDeleteReportWithRegression(
    client: TransactionClient,
    companyId: string,
    reportId: string,
    regressionNote: string,
    updatedBy: string
  ): Promise<DeleteReportWithRegressionResult> {
    // 1. Lock + read the report inside the transaction (FOR UPDATE prevents races
    //    with concurrent billing transitions on the same report/intervention pair).
    const reportRes = await client.query(
      `SELECT * FROM reports WHERE id = $1 AND "companyId" = $2 LIMIT 1 FOR UPDATE`,
      [reportId, companyId],
    );
    if (!reportRes.rows[0]) return { status: "not_found" };
    const report = mapReportRow(reportRes.rows[0]);

    // 2. Linked intervention checks + controlled regression (all on the same client).
    let regressedToInterventionId: string | undefined;
    if (report.interventionId) {
      const interventionRes = await client.query(
        `SELECT * FROM interventions WHERE id = $1 AND "companyId" = $2 FOR UPDATE`,
        [report.interventionId, companyId],
      );
      const intervention = interventionRes.rows[0] ? mapInterventionRow(interventionRes.rows[0]) : null;
      if (intervention) {
        if (intervention.status === "fatturato") {
          return { status: "blocked_fatturato" };
        }
        if (intervention.status === "pronto_per_fatturazione") {
          const now = new Date().toISOString();
          const updatedNotes = intervention.notes
            ? `${intervention.notes}\n\n${regressionNote}`
            : regressionNote;
          const updateRes = await client.query(
            `UPDATE interventions
             SET "status" = 'verificato', "notes" = $3, "updatedAt" = $4, "updatedBy" = $5
             WHERE id = $1 AND "companyId" = $2 AND "status" = 'pronto_per_fatturazione'
             RETURNING id`,
            [intervention.id, companyId, updatedNotes, now, updatedBy],
          );
          if ((updateRes.rowCount ?? 0) === 0) {
            // The intervention changed concurrently: abort atomically.
            throw new Error("RETRY_REQUIRED: intervento modificato concorrentemente");
          }
          regressedToInterventionId = intervention.id;
        }
      }
    }

    // 3. Delete the report (tenant-scoped). If this throws, the UPDATE above is rolled back.
    const deleteRes = await client.query(
      'DELETE FROM reports WHERE id = $1 AND "companyId" = $2 RETURNING id',
      [reportId, companyId],
    );
    if ((deleteRes.rowCount ?? 0) === 0) {
      // Should not happen while holding the row lock, but stay defensive: nothing persists.
      throw new Error("RETRY_REQUIRED: rapportino non eliminabile");
    }

    return { status: "deleted", regressedToInterventionId };
  }


  public async createAdminAuditEvent(input: CreateAdminAuditEventInput): Promise<AdminAuditEventRecord> {
    const id = `audit-${randomUUID()}`;
    const metadata = input.metadata ?? {};
    const result = await this.pool.query(
      `INSERT INTO admin_audit_events (id, "actorUserId", action, "targetType", "targetId", metadata)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)
       RETURNING id, "actorUserId", action, "targetType", "targetId", metadata, "createdAt"`,
      [id, input.actorUserId, input.action, input.targetType, input.targetId, JSON.stringify(metadata)],
    );
    const row = result.rows[0];
    if (!row) throw new Error("ADMIN_AUDIT_INSERT_FAILED");
    return {
      id: row.id,
      actorUserId: row.actorUserId,
      action: row.action,
      targetType: row.targetType,
      targetId: row.targetId,
      metadata: row.metadata && typeof row.metadata === "object" ? row.metadata : {},
      createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
    };
  }

  public async getAdminAuditEvents(limit = 100): Promise<AdminAuditEventRecord[]> {
    const boundedLimit = Number.isInteger(limit) ? Math.min(200, Math.max(1, limit)) : 100;
    const result = await this.pool.query(
      `SELECT id, "actorUserId", action, "targetType", "targetId", metadata, "createdAt"
       FROM admin_audit_events
       ORDER BY "createdAt" DESC, id DESC
       LIMIT $1`,
      [boundedLimit],
    );
    return (result.rows || []).map((row: any) => ({
      id: row.id,
      actorUserId: row.actorUserId,
      action: row.action,
      targetType: row.targetType,
      targetId: row.targetId,
      metadata: row.metadata && typeof row.metadata === "object" ? row.metadata : {},
      createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
    }));
  }

  public async getGlobalStats(): Promise<any> {
    const tenants = await this.pool.query("SELECT COUNT(*) FROM companies");
    const users = await this.pool.query('SELECT COUNT(*) FROM users WHERE COALESCE("isDeleted", FALSE) = FALSE');
    const reports = await this.pool.query("SELECT COUNT(*) FROM reports");
    const customers = await this.pool.query("SELECT COUNT(*) FROM customers");

    return {
      total_tenants: parseInt(tenants.rows[0]?.count || "0", 10),
      total_users: parseInt(users.rows[0]?.count || "0", 10),
      total_reports: parseInt(reports.rows[0]?.count || "0", 10),
      total_clients: parseInt(customers.rows[0]?.count || "0", 10),
      system_status: "Operational · 100% Zero-Trust Active (PostgreSQL)",
    };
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

    await this.pool.query(
      `INSERT INTO auth_tokens (id, "userId", "tokenHash", type, consumed, "expiresAt", "createdAt")
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        tokenRecord.id,
        tokenRecord.userId,
        tokenRecord.tokenHash,
        tokenRecord.type,
        tokenRecord.consumed,
        tokenRecord.expiresAt,
        tokenRecord.createdAt,
      ],
    );
    return tokenRecord;
  }

  public async findAuthTokenByHash(tokenHash: string, type: AuthTokenType): Promise<AuthTokenRecord | null> {
    const res = await this.pool.query(
      `SELECT * FROM auth_tokens WHERE "tokenHash" = $1 AND type = $2 LIMIT 1`,
      [tokenHash, type],
    );
    if (!res.rows[0]) return null;
    const r = res.rows[0];
    return {
      id: r.id,
      userId: r.userId,
      tokenHash: r.tokenHash,
      type: r.type,
      consumed: Boolean(r.consumed),
      expiresAt: r.expiresAt instanceof Date ? r.expiresAt.toISOString() : String(r.expiresAt),
      createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : String(r.createdAt),
      consumedAt: r.consumedAt ? (r.consumedAt instanceof Date ? r.consumedAt.toISOString() : String(r.consumedAt)) : undefined,
    };
  }

  public async consumeAuthToken(tokenHash: string, type: AuthTokenType): Promise<boolean> {
    const now = new Date().toISOString();
    const res = await this.pool.query(
      `UPDATE auth_tokens SET consumed = true, "consumedAt" = $1
       WHERE "tokenHash" = $2 AND type = $3 AND consumed = false AND "expiresAt" > NOW()`,
      [now, tokenHash, type],
    );
    return Boolean(res.rowCount && res.rowCount > 0);
  }

  public async verifyEmailWithToken(tokenHash: string): Promise<{ success: boolean; userId?: string; error?: string }> {
    return this.withTransaction(async (client) => {
      const res = await client.query(
        `SELECT * FROM auth_tokens WHERE "tokenHash" = $1 AND type = 'email_verification' FOR UPDATE`,
        [tokenHash],
      );
      if (!res.rows[0]) {
        return { success: false, error: "invalid_token" };
      }
      const token = res.rows[0];
      if (token.consumed) {
        return { success: false, error: "already_used" };
      }
      const expiresAt = new Date(token.expiresAt).getTime();
      if (Date.now() >= expiresAt) {
        return { success: false, error: "expired_token" };
      }

      const now = new Date().toISOString();
      await client.query(
        `UPDATE auth_tokens SET consumed = true, "consumedAt" = $1 WHERE id = $2`,
        [now, token.id],
      );
      await client.query(
        `UPDATE users SET "emailConfirmed" = true, "updatedAt" = $1 WHERE id = $2`,
        [now, token.userId],
      );

      return { success: true, userId: token.userId };
    });
  }

  public async resetPasswordWithToken(
    tokenHash: string,
    newPasswordHash: string,
    newSalt: string,
  ): Promise<{ success: boolean; userId?: string; error?: string }> {
    return this.withTransaction(async (client) => {
      const res = await client.query(
        `SELECT * FROM auth_tokens WHERE "tokenHash" = $1 AND type = 'password_reset' FOR UPDATE`,
        [tokenHash],
      );
      if (!res.rows[0]) {
        return { success: false, error: "invalid_token" };
      }
      const token = res.rows[0];
      if (token.consumed) {
        return { success: false, error: "already_used" };
      }
      const expiresAt = new Date(token.expiresAt).getTime();
      if (Date.now() >= expiresAt) {
        return { success: false, error: "expired_token" };
      }

      const now = new Date().toISOString();
      await client.query(
        `UPDATE auth_tokens SET consumed = true, "consumedAt" = $1 WHERE id = $2`,
        [now, token.id],
      );
      await client.query(
        `UPDATE users SET "passwordHash" = $1, salt = $2, "authVersion" = "authVersion" + 1, "updatedAt" = $3 WHERE id = $4`,
        [newPasswordHash, newSalt, now, token.userId],
      );

      return { success: true, userId: token.userId };
    });
  }

  public async revokeActiveAuthTokens(userId: string, type: AuthTokenType): Promise<void> {
    const now = new Date().toISOString();
    await this.pool.query(
      `UPDATE auth_tokens SET consumed = true, "consumedAt" = $1
       WHERE "userId" = $2 AND type = $3 AND consumed = false`,
      [now, userId, type],
    );
  }

  public async setUserBannedWithAudit(
    userId: string,
    companyId: string,
    isBanned: boolean,
    banReason: string | null,
    audit: CreateAdminAuditEventInput,
  ): Promise<UserRecord | null> {
    if (!userId || !companyId || audit.targetType !== "user" || audit.targetId !== userId || !audit.actorUserId) {
      throw new Error("ADMIN_AUDIT_INVALID_INPUT");
    }
    return this.withTransaction(async (client) => {
      // Serialize account lifecycle changes for the tenant to protect the last active admin.
      const companyLock = await client.query("SELECT id FROM companies WHERE id = $1 FOR UPDATE", [companyId]);
      if (!companyLock.rows[0]) return null;
      const targetResult = await client.query(
        'SELECT * FROM users WHERE id = $1 AND "companyId" = $2 AND COALESCE("isDeleted", FALSE) = FALSE FOR UPDATE',
        [userId, companyId],
      );
      if (!targetResult.rows[0]) return null;
      const target = mapUserRow(targetResult.rows[0]);
      if (target.platformRole === "ceo" || target.role === "superadmin") {
        throw new ForbiddenError("L'account CEO/piattaforma non può essere bannato o riattivato da questa operazione.");
      }
      if (isBanned && target.isActive && (target.role === "owner" || target.role === "admin")) {
        const admins = await client.query(
          'SELECT COUNT(*)::int AS count FROM users WHERE "companyId" = $1 AND id <> $2 AND "isActive" = TRUE AND COALESCE("isDeleted", FALSE) = FALSE AND COALESCE("isBanned", FALSE) = FALSE AND role IN (\'owner\', \'admin\')',
          [companyId, userId],
        );
        if (Number(admins.rows[0]?.count || 0) === 0) {
          throw new ForbiddenError("Impossibile bannare l'ultimo amministratore attivo dell'azienda.");
        }
      }
      const now = new Date().toISOString();
      const updatedResult = await client.query(
        'UPDATE users SET "isBanned" = $1, "banReason" = $2, "authVersion" = COALESCE("authVersion", 0) + 1, "updatedAt" = $3 WHERE id = $4 AND "companyId" = $5 RETURNING *',
        [isBanned, isBanned ? banReason : null, now, userId, companyId],
      );
      await client.query(
        `INSERT INTO admin_audit_events (id, "actorUserId", action, "targetType", "targetId", metadata)
         VALUES ($1, $2, $3, 'user', $4, $5::jsonb)`,
        [
          `audit-${randomUUID()}`, audit.actorUserId, audit.action, userId,
          JSON.stringify({ companyId, isBanned, reasonProvided: Boolean(isBanned && banReason) }),
        ],
      );
      return updatedResult.rows[0] ? mapUserRow(updatedResult.rows[0]) : null;
    });
  }

  public async eraseUserIdentityWithAudit(
    userId: string,
    companyId: string,
    audit: CreateAdminAuditEventInput,
  ): Promise<UserRecord | null> {
    if (!userId || !companyId || audit.targetType !== "user" || audit.targetId !== userId || !audit.actorUserId) {
      throw new Error("ADMIN_AUDIT_INVALID_INPUT");
    }
    return this.withTransaction(async (client) => {
      const companyLock = await client.query("SELECT id FROM companies WHERE id = $1 FOR UPDATE", [companyId]);
      if (!companyLock.rows[0]) return null;
      const targetResult = await client.query(
        'SELECT * FROM users WHERE id = $1 AND "companyId" = $2 AND COALESCE("isDeleted", FALSE) = FALSE FOR UPDATE',
        [userId, companyId],
      );
      if (!targetResult.rows[0]) return null;
      const target = mapUserRow(targetResult.rows[0]);
      if (target.platformRole === "ceo" || target.role === "superadmin") {
        throw new ForbiddenError("L'account CEO/piattaforma non può essere eliminato.");
      }
      if (target.isActive && target.isBanned !== true && (target.role === "owner" || target.role === "admin")) {
        const admins = await client.query(
          'SELECT COUNT(*)::int AS count FROM users WHERE "companyId" = $1 AND id <> $2 AND "isActive" = TRUE AND COALESCE("isDeleted", FALSE) = FALSE AND COALESCE("isBanned", FALSE) = FALSE AND role IN (\'owner\', \'admin\')',
          [companyId, userId],
        );
        if (Number(admins.rows[0]?.count || 0) === 0) {
          throw new ForbiddenError("Impossibile eliminare l'ultimo amministratore attivo dell'azienda.");
        }
      }
      const now = new Date().toISOString();
      const tombstoneEmail = `deleted-${randomUUID()}@deleted.invalid`;
      // Keep a minimal tombstone so operational records and immutable audit events retain
      // their foreign-key identity. Credentials and direct profile identifiers are erased;
      // the original email becomes available for a fresh registration.
      const updatedResult = await client.query(
        'UPDATE users SET email = $1, "fullName" = $2, "passwordHash" = $3, salt = $4, "isActive" = FALSE, "isBanned" = FALSE, "banReason" = NULL, "isDeleted" = TRUE, "emailConfirmed" = FALSE, "phoneNumber" = NULL, "avatarDataUrl" = NULL, "authVersion" = COALESCE("authVersion", 0) + 1, "updatedAt" = $5 WHERE id = $6 AND "companyId" = $7 RETURNING *',
        [tombstoneEmail, "Account eliminato", `revoked-${randomUUID()}`, randomUUID(), now, userId, companyId],
      );
      await client.query('DELETE FROM auth_tokens WHERE "userId" = $1', [userId]);
      await client.query(
        'UPDATE invite_tokens SET revoked = TRUE WHERE "invitedBy" = $1 AND consumed = FALSE AND revoked = FALSE',
        [userId],
      );
      await client.query(
        `INSERT INTO admin_audit_events (id, "actorUserId", action, "targetType", "targetId", metadata)
         VALUES ($1, $2, $3, 'user', $4, $5::jsonb)`,
        [
          `audit-${randomUUID()}`, audit.actorUserId, audit.action, userId,
          JSON.stringify({ companyId, identityErased: true, operationalRecordsRetained: true }),
        ],
      );
      return updatedResult.rows[0] ? mapUserRow(updatedResult.rows[0]) : null;
    });
  }

  // --- Team Management Operations ---

  public async getUsersByCompany(companyId: string): Promise<UserRecord[]> {
    const res = await this.pool.query(
      `SELECT * FROM users WHERE "companyId" = $1 AND role != 'superadmin' AND COALESCE("isDeleted", FALSE) = FALSE ORDER BY "createdAt" ASC`,
      [companyId],
    );
    return res.rows.map(mapUserRow);
  }

  public async getUserByIdAndCompany(userId: string, companyId: string): Promise<UserRecord | null> {
    const res = await this.pool.query(
      `SELECT * FROM users WHERE id = $1 AND "companyId" = $2 LIMIT 1`,
      [userId, companyId],
    );
    return res.rows[0] ? mapUserRow(res.rows[0]) : null;
  }

  public async getUsersByIdsAndCompany(userIds: string[], companyId: string): Promise<UserRecord[]> {
    if (!companyId) throw new Error("DB_CONTRACT_ERROR: missing companyId in getUsersByIdsAndCompany");
    if (userIds.length === 0) return [];
    const res = await this.pool.query(
      `SELECT * FROM users WHERE "companyId" = $1 AND id = ANY($2::varchar[]) AND COALESCE("isDeleted", FALSE) = FALSE`,
      [companyId, [...new Set(userIds)]],
    );
    return res.rows.map(mapUserRow);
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
    const now = new Date().toISOString();
    const userId = `usr-${randomUUID()}`;
    const normalized = normalizeEmail(params.email);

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

    await this.pool.query(
      `INSERT INTO users (id, email, "fullName", role, "companyId", "companyName", "passwordHash", salt, "isActive", provider, "emailConfirmed", "phoneNumber", "createdAt", "updatedAt", "authVersion")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
      [
        newUser.id,
        newUser.email,
        newUser.fullName,
        newUser.role,
        newUser.companyId,
        newUser.companyName,
        newUser.passwordHash,
        newUser.salt,
        newUser.isActive,
        newUser.provider,
        newUser.emailConfirmed,
        newUser.phoneNumber,
        newUser.createdAt,
        newUser.updatedAt,
        newUser.authVersion,
      ],
    );

    return newUser;
  }

  public async createTeamMemberWithInvite(params: CreateTeamMemberWithInviteParams): Promise<{ user: UserRecord; inviteToken: InviteTokenRecord }> {
    return await this.withTransaction(async (client) => {
      const now = new Date().toISOString();
      const normalized = normalizeEmail(params.email);

      // Serialize seat allocation per tenant so concurrent invitations cannot exceed maxUsers.
      const companyResult = await client.query(
        'SELECT id, "maxUsers" FROM companies WHERE id = $1 FOR UPDATE',
        [params.companyId],
      );
      if (!companyResult.rows[0]) throw new NotFoundError("Azienda non trovata.");
      const rawMaxUsers = companyResult.rows[0].maxUsers;
      if (rawMaxUsers !== null && rawMaxUsers !== undefined) {
        const maxUsers = Number(rawMaxUsers);
        if (!Number.isSafeInteger(maxUsers) || maxUsers < 1) {
          throw new ConflictError("Il limite utenti dell'azienda non è configurato correttamente.");
        }
        const activeUsersResult = await client.query(
          'SELECT COUNT(*)::int AS count FROM users WHERE "companyId" = $1 AND "isActive" = true AND role <> \'superadmin\'',
          [params.companyId],
        );
        if (Number(activeUsersResult.rows[0]?.count ?? 0) >= maxUsers) {
          throw new ConflictError("Limite utenti raggiunto per questa azienda.");
        }
      }

      // Check if user already exists
      const existing = await client.query("SELECT id FROM users WHERE email = $1 LIMIT 1", [normalized]);
      if (existing.rowCount && existing.rowCount > 0) {
        throw new Error("Questa email è già registrata nel sistema.");
      }

      // Revoke any previous pending invites for this email in this company
      await client.query(
        `UPDATE invite_tokens SET revoked = true
         WHERE "companyId" = $1 AND "invitedEmail" = $2 AND consumed = false AND revoked = false`,
        [params.companyId, normalized],
      );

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

      await client.query(
        `INSERT INTO users (id, email, "fullName", role, "companyId", "companyName", "passwordHash", salt, "isActive", provider, "emailConfirmed", "phoneNumber", "createdAt", "updatedAt", "authVersion")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
        [
          newUser.id,
          newUser.email,
          newUser.fullName,
          newUser.role,
          newUser.companyId,
          newUser.companyName,
          newUser.passwordHash,
          newUser.salt,
          newUser.isActive,
          newUser.provider,
          newUser.emailConfirmed,
          newUser.phoneNumber,
          newUser.createdAt,
          newUser.updatedAt,
          newUser.authVersion,
        ],
      );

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

      await client.query(
        `INSERT INTO invite_tokens (id, "companyId", "invitedEmail", "tokenHash", role, "fullName", "phoneNumber", "invitedBy", consumed, revoked, "expiresAt", "createdAt")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          newInvite.id,
          newInvite.companyId,
          newInvite.invitedEmail,
          newInvite.tokenHash,
          newInvite.role,
          newInvite.fullName,
          newInvite.phoneNumber || null,
          newInvite.invitedBy,
          newInvite.consumed,
          newInvite.revoked,
          newInvite.expiresAt,
          newInvite.createdAt,
        ],
      );

      return { user: newUser, inviteToken: newInvite };
    });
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

    return this.withTransaction(async (client) => {
      const guardTenantMutation = updates.role !== undefined || updates.isActive !== undefined;
      let companyMaxUsers: unknown = null;
      if (guardTenantMutation) {
        // Serialize role, activation, and deactivation mutations per tenant.
        const companyResult = await client.query(
          'SELECT id, "maxUsers" FROM companies WHERE id = $1 FOR UPDATE',
          [companyId],
        );
        if (!companyResult.rows[0]) return null;
        companyMaxUsers = companyResult.rows[0].maxUsers;
      }

      const existingResult = await client.query(
        'SELECT * FROM users WHERE id = $1 AND "companyId" = $2 FOR UPDATE',
        [userId, companyId],
      );
      if (!existingResult.rows[0]) return null;
      const existing = mapUserRow(existingResult.rows[0]);

      if (updates.isActive === true && !existing.isActive && companyMaxUsers !== null && companyMaxUsers !== undefined) {
        const maxUsers = Number(companyMaxUsers);
        if (!Number.isSafeInteger(maxUsers) || maxUsers < 1) {
          throw new ConflictError("Il limite utenti dell'azienda non è configurato correttamente.");
        }
        const activeUsersResult = await client.query(
          'SELECT COUNT(*)::int AS count FROM users WHERE "companyId" = $1 AND "isActive" = true AND role <> \'superadmin\' AND id <> $2',
          [companyId, userId],
        );
        if (Number(activeUsersResult.rows[0]?.count ?? 0) >= maxUsers) {
          throw new ConflictError("Limite utenti raggiunto per questa azienda.");
        }
      }

      const nextRole = updates.role ?? existing.role;
      const nextIsActive = updates.isActive ?? existing.isActive;
      const removesActiveAdmin =
        existing.isActive &&
        (existing.role === "owner" || existing.role === "admin") &&
        ((nextRole !== "owner" && nextRole !== "admin") || !nextIsActive);

      if (removesActiveAdmin) {
        const countResult = await client.query(
          `SELECT COUNT(*)::int AS count
           FROM users
           WHERE "companyId" = $1
             AND role IN ('owner', 'admin')
             AND "isActive" = true
             AND id <> $2`,
          [companyId, userId],
        );
        if (Number(countResult.rows[0]?.count ?? 0) === 0) {
          throw new ForbiddenError("Impossibile rimuovere l'ultimo amministratore attivo dell'azienda.");
        }
      }

      const now = new Date().toISOString();
      const setClauses: string[] = ['"updatedAt" = $1'];
      const params: any[] = [now];
      let paramIndex = 2;

      if (updates.fullName !== undefined) {
        setClauses.push(`"fullName" = $${paramIndex}`);
        params.push(updates.fullName);
        paramIndex++;
      }
      if (updates.role !== undefined) {
        setClauses.push(`role = $${paramIndex}`);
        params.push(updates.role);
        paramIndex++;
      }
      if (updates.phoneNumber !== undefined) {
        setClauses.push(`"phoneNumber" = $${paramIndex}`);
        params.push(updates.phoneNumber);
        paramIndex++;
      }
      if (updates.isActive !== undefined) {
        setClauses.push(`"isActive" = $${paramIndex}`);
        params.push(updates.isActive);
        paramIndex++;
      }

      if (options?.incrementAuthVersion || updates.role !== undefined || updates.isActive !== undefined) {
        setClauses.push('"authVersion" = "authVersion" + 1');
      }

      params.push(userId);
      params.push(companyId);
      const sql = `UPDATE users SET ${setClauses.join(", ")} WHERE id = $${paramIndex} AND "companyId" = $${paramIndex + 1} RETURNING *`;

      const result = await client.query(sql, params);
      if (!result.rows[0]) return null;

      if (audit) {
        await client.query(
          `INSERT INTO admin_audit_events (id, "actorUserId", action, "targetType", "targetId", metadata)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
          [
            `audit-${randomUUID()}`,
            audit.actorUserId,
            audit.action,
            audit.targetType,
            audit.targetId,
            JSON.stringify(audit.metadata ?? {}),
          ],
        );
      }

      return mapUserRow(result.rows[0]);
    });
  }

  public async countAdminOwnersByCompany(companyId: string, excludeUserId?: string): Promise<number> {
    let sql = `SELECT COUNT(*) FROM users WHERE "companyId" = $1 AND role IN ('owner', 'admin') AND "isActive" = true AND COALESCE("isBanned", FALSE) = FALSE AND COALESCE("isDeleted", FALSE) = FALSE`;
    const params: any[] = [companyId];

    if (excludeUserId) {
      sql += ` AND id != $2`;
      params.push(excludeUserId);
    }

    const res = await this.pool.query(sql, params);
    return parseInt(res.rows[0]?.count || "0", 10);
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

    const record: InviteTokenRecord = {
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

    await this.pool.query(
      `INSERT INTO invite_tokens (id, "companyId", "invitedEmail", "tokenHash", role, "fullName", "phoneNumber", "invitedBy", consumed, revoked, "expiresAt", "createdAt")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        record.id,
        record.companyId,
        record.invitedEmail,
        record.tokenHash,
        record.role,
        record.fullName,
        record.phoneNumber || null,
        record.invitedBy,
        record.consumed,
        record.revoked,
        record.expiresAt,
        record.createdAt,
      ],
    );

    return record;
  }

  public async findInviteTokenByHash(tokenHash: string): Promise<InviteTokenRecord | null> {
    const res = await this.pool.query(
      `SELECT * FROM invite_tokens WHERE "tokenHash" = $1 LIMIT 1`,
      [tokenHash],
    );
    return res.rows[0] ? mapInviteTokenRow(res.rows[0]) : null;
  }

  public async consumeInviteToken(tokenHash: string): Promise<boolean> {
    const now = new Date().toISOString();
    const res = await this.pool.query(
      `UPDATE invite_tokens SET consumed = true, "consumedAt" = $1
       WHERE "tokenHash" = $2 AND consumed = false AND revoked = false AND "expiresAt" > NOW()`,
      [now, tokenHash],
    );
    return Boolean(res.rowCount && res.rowCount > 0);
  }

  public async revokeInviteTokensByEmail(companyId: string, email: string): Promise<void> {
    const normalized = normalizeEmail(email);
    await this.pool.query(
      `UPDATE invite_tokens SET revoked = true
       WHERE "companyId" = $1 AND "invitedEmail" = $2 AND consumed = false AND revoked = false`,
      [companyId, normalized],
    );
  }

  public async getPendingInvitesByCompany(companyId: string): Promise<InviteTokenRecord[]> {
    const res = await this.pool.query(
      `SELECT * FROM invite_tokens
       WHERE "companyId" = $1 AND consumed = false AND revoked = false AND "expiresAt" > NOW()
       ORDER BY "createdAt" DESC`,
      [companyId],
    );
    return res.rows.map(mapInviteTokenRow);
  }

  public async getInviteTokenInfo(tokenHash: string): Promise<{ invite: InviteTokenRecord; companyName: string } | null> {
    const res = await this.pool.query(
      `SELECT it.*, c.name as "companyName"
       FROM invite_tokens it
       JOIN companies c ON c.id = it."companyId"
       WHERE it."tokenHash" = $1
         AND it.consumed = false
         AND it.revoked = false
         AND it."expiresAt" > NOW()
       LIMIT 1`,
      [tokenHash],
    );
    if (!res.rows[0]) return null;
    return {
      invite: mapInviteTokenRow(res.rows[0]),
      companyName: res.rows[0].companyName || "Azienda",
    };
  }

  public async acceptInviteAndSetPassword(tokenHash: string, passwordHash: string, salt: string): Promise<UserRecord> {
    return await this.withTransaction(async (client) => {
      const now = new Date().toISOString();

      // 1. Atomically consume token only if consumed=false, revoked=false, and expiresAt > NOW()
      const tokenRes = await client.query(
        `UPDATE invite_tokens
         SET consumed = true, "consumedAt" = $1
         WHERE "tokenHash" = $2
           AND consumed = false
           AND revoked = false
           AND "expiresAt" > NOW()
         RETURNING *`,
        [now, tokenHash],
      );

      if (!tokenRes.rows[0]) {
        throw new Error("Invito non valido, revocato o scaduto.");
      }

      const invite = mapInviteTokenRow(tokenRes.rows[0]);

      // 2. Atomically update user: set password, salt, emailConfirmed=true, increment authVersion
      const userRes = await client.query(
        `UPDATE users
         SET "passwordHash" = $1,
             salt = $2,
             "emailConfirmed" = true,
             "authVersion" = "authVersion" + 1,
             "updatedAt" = $3
         WHERE email = $4 AND "companyId" = $5
         RETURNING *`,
        [passwordHash, salt, now, invite.invitedEmail, invite.companyId],
      );

      if (!userRes.rows[0]) {
        throw new Error("Utente collegato all'invito non trovato.");
      }

      // 3. Invalidate/revoke any other pending invitations for this email in this company
      await client.query(
        `UPDATE invite_tokens
         SET revoked = true
         WHERE "companyId" = $1 AND "invitedEmail" = $2 AND id != $3 AND consumed = false AND revoked = false`,
        [invite.companyId, invite.invitedEmail, invite.id],
      );

      return mapUserRow(userRes.rows[0]);
    });
  }

  // --- Customers Operations ---

  public async getCustomersByCompany(companyId: string, search?: string, activeOnly?: boolean, limit: number = 100): Promise<CustomerRecord[]> {
    let sql = `SELECT * FROM customers WHERE "companyId" = $1`;
    const params: any[] = [companyId];
    let paramIdx = 2;

    if (activeOnly) {
      sql += ` AND "isActive" = true`;
    }

    if (search) {
      sql += ` AND (
        "displayName" ILIKE $${paramIdx} OR
        "legalName" ILIKE $${paramIdx} OR
        "vatNumber" ILIKE $${paramIdx} OR
        email ILIKE $${paramIdx} OR
        "phoneNumber" ILIKE $${paramIdx}
      )`;
      params.push(`%${search}%`);
      paramIdx++;
    }

    sql += ` ORDER BY "displayName" ASC LIMIT $${paramIdx}`;
    params.push(limit);

    const res = await this.pool.query(sql, params);
    return res.rows.map(mapCustomerRow);
  }

  public async getCustomerByIdAndCompany(customerId: string, companyId: string): Promise<CustomerRecord | null> {
    const res = await this.pool.query(
      `SELECT * FROM customers WHERE id = $1 AND "companyId" = $2 LIMIT 1`,
      [customerId, companyId]
    );
    return res.rows[0] ? mapCustomerRow(res.rows[0]) : null;
  }

  public async getCustomersByIdsAndCompany(customerIds: string[], companyId: string): Promise<CustomerRecord[]> {
    if (!companyId) throw new Error("DB_CONTRACT_ERROR: missing companyId in getCustomersByIdsAndCompany");
    if (customerIds.length === 0) return [];
    const res = await this.pool.query(
      `SELECT * FROM customers WHERE "companyId" = $1 AND id = ANY($2::varchar[])`,
      [companyId, [...new Set(customerIds)]],
    );
    return res.rows.map(mapCustomerRow);
  }

  public async createCustomer(companyId: string, data: Partial<CustomerRecord>): Promise<CustomerRecord> {
    const now = new Date().toISOString();
    const id = data.id || `CUS-${randomUUID()}`;

    const res = await this.pool.query(
      `INSERT INTO customers (id, "companyId", "displayName", "legalName", "vatNumber", "taxCode", email, "phoneNumber", pec, notes, "isActive", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       RETURNING *`,
      [
        id,
        companyId,
        data.displayName || "Cliente",
        data.legalName || null,
        data.vatNumber || null,
        data.taxCode || null,
        data.email || null,
        data.phoneNumber || null,
        data.pec || null,
        data.notes || null,
        data.isActive ?? true,
        now,
        now,
      ]
    );
    return mapCustomerRow(res.rows[0]);
  }

  public async updateCustomer(companyId: string, customerId: string, data: Partial<CustomerRecord>): Promise<CustomerRecord | null> {
    const now = new Date().toISOString();
    
    const setClauses: string[] = ['"updatedAt" = $1'];
    const params: any[] = [now];
    let paramIdx = 2;

    const fields = ['displayName', 'legalName', 'vatNumber', 'taxCode', 'email', 'phoneNumber', 'pec', 'notes', 'isActive'];
    for (const field of fields) {
      if ((data as any)[field] !== undefined) {
        setClauses.push(`"${field}" = $${paramIdx}`);
        params.push((data as any)[field]);
        paramIdx++;
      }
    }

    params.push(customerId, companyId);
    const sql = `UPDATE customers SET ${setClauses.join(', ')} WHERE id = $${paramIdx} AND "companyId" = $${paramIdx + 1} RETURNING *`;
    
    const res = await this.pool.query(sql, params);
    if (!res.rows[0]) return null;
    return mapCustomerRow(res.rows[0]);
  }

  public async archiveCustomer(companyId: string, customerId: string): Promise<CustomerRecord | null> {
    const now = new Date().toISOString();
    const res = await this.pool.query(
      `UPDATE customers SET "isActive" = false, "updatedAt" = $1 WHERE id = $2 AND "companyId" = $3 RETURNING *`,
      [now, customerId, companyId]
    );
    if (!res.rows[0]) return null;
    return mapCustomerRow(res.rows[0]);
  }

  public async reactivateCustomer(companyId: string, customerId: string): Promise<CustomerRecord | null> {
    const now = new Date().toISOString();
    const res = await this.pool.query(
      `UPDATE customers SET "isActive" = true, "updatedAt" = $1 WHERE id = $2 AND "companyId" = $3 RETURNING *`,
      [now, customerId, companyId]
    );
    if (!res.rows[0]) return null;
    return mapCustomerRow(res.rows[0]);
  }

  // --- Locations Operations ---

  public async getLocationsByCustomerAndCompany(customerId: string, companyId: string, search?: string, activeOnly?: boolean, limit: number = 100): Promise<LocationRecord[]> {
    let sql = `SELECT * FROM locations WHERE "companyId" = $1 AND "customerId" = $2`;
    const params: any[] = [companyId, customerId];
    let paramIdx = 3;

    if (activeOnly) {
      sql += ` AND "isActive" = true`;
    }

    if (search) {
      sql += ` AND (
        name ILIKE $${paramIdx} OR
        address ILIKE $${paramIdx} OR
        city ILIKE $${paramIdx}
      )`;
      params.push(`%${search}%`);
      paramIdx++;
    }

    sql += ` ORDER BY name ASC LIMIT $${paramIdx}`;
    params.push(limit);

    const res = await this.pool.query(sql, params);
    return res.rows.map(mapLocationRow);
  }

  public async getLocationByIdAndCompany(locationId: string, companyId: string): Promise<LocationRecord | null> {
    const res = await this.pool.query(
      `SELECT * FROM locations WHERE id = $1 AND "companyId" = $2 LIMIT 1`,
      [locationId, companyId]
    );
    return res.rows[0] ? mapLocationRow(res.rows[0]) : null;
  }

  public async getLocationsByIdsAndCompany(locationIds: string[], companyId: string): Promise<LocationRecord[]> {
    if (!companyId) throw new Error("DB_CONTRACT_ERROR: missing companyId in getLocationsByIdsAndCompany");
    if (locationIds.length === 0) return [];
    const res = await this.pool.query(
      `SELECT * FROM locations WHERE "companyId" = $1 AND id = ANY($2::varchar[])`,
      [companyId, [...new Set(locationIds)]],
    );
    return res.rows.map(mapLocationRow);
  }

  public async createLocation(companyId: string, customerId: string, data: Partial<LocationRecord>): Promise<LocationRecord> {
    const now = new Date().toISOString();
    const id = data.id || `LOC-${randomUUID()}`;

    const res = await this.pool.query(
      `INSERT INTO locations (id, "companyId", "customerId", name, address, city, province, "postalCode", notes, "isActive", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       RETURNING *`,
      [
        id,
        companyId,
        customerId,
        data.name || "Sede",
        data.address || "",
        data.city || "",
        data.province || null,
        data.postalCode || null,
        data.notes || null,
        data.isActive ?? true,
        now,
        now,
      ]
    );
    return mapLocationRow(res.rows[0]);
  }

  public async updateLocation(companyId: string, locationId: string, data: Partial<LocationRecord>): Promise<LocationRecord | null> {
    const now = new Date().toISOString();
    
    const setClauses: string[] = ['"updatedAt" = $1'];
    const params: any[] = [now];
    let paramIdx = 2;

    const fields = ['name', 'address', 'city', 'province', 'postalCode', 'notes', 'isActive'];
    for (const field of fields) {
      if ((data as any)[field] !== undefined) {
        setClauses.push(`"${field}" = $${paramIdx}`);
        params.push((data as any)[field]);
        paramIdx++;
      }
    }

    params.push(locationId, companyId);
    const sql = `UPDATE locations SET ${setClauses.join(', ')} WHERE id = $${paramIdx} AND "companyId" = $${paramIdx + 1} RETURNING *`;
    
    const res = await this.pool.query(sql, params);
    if (!res.rows[0]) return null;
    return mapLocationRow(res.rows[0]);
  }

  public async archiveLocation(companyId: string, locationId: string): Promise<LocationRecord | null> {
    const now = new Date().toISOString();
    const res = await this.pool.query(
      `UPDATE locations SET "isActive" = false, "updatedAt" = $1 WHERE id = $2 AND "companyId" = $3 RETURNING *`,
      [now, locationId, companyId]
    );
    if (!res.rows[0]) return null;
    return mapLocationRow(res.rows[0]);
  }

  public async reactivateLocation(companyId: string, locationId: string): Promise<LocationRecord | null> {
    const now = new Date().toISOString();
    const res = await this.pool.query(
      `UPDATE locations SET "isActive" = true, "updatedAt" = $1 WHERE id = $2 AND "companyId" = $3 RETURNING *`,
      [now, locationId, companyId]
    );
    if (!res.rows[0]) return null;
    return mapLocationRow(res.rows[0]);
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
    let sql = `SELECT * FROM assets WHERE "companyId" = $1`;
    const params: any[] = [companyId];
    let paramIdx = 2;

    if (filters?.customerId) {
      sql += ` AND "customerId" = $${paramIdx}`;
      params.push(filters.customerId);
      paramIdx++;
    }

    if (filters?.locationId) {
      sql += ` AND "locationId" = $${paramIdx}`;
      params.push(filters.locationId);
      paramIdx++;
    }

    if (filters?.assetType) {
      sql += ` AND "assetType" = $${paramIdx}`;
      params.push(filters.assetType);
      paramIdx++;
    }

    if (filters?.status) {
      sql += ` AND status = $${paramIdx}`;
      params.push(filters.status);
      paramIdx++;
    }

    if (filters?.activeOnly) {
      sql += ` AND "isActive" = true`;
    }

    if (filters?.search) {
      sql += ` AND (
        name ILIKE $${paramIdx} OR
        manufacturer ILIKE $${paramIdx} OR
        model ILIKE $${paramIdx} OR
        "serialNumber" ILIKE $${paramIdx} OR
        notes ILIKE $${paramIdx}
      )`;
      params.push(`%${filters.search}%`);
      paramIdx++;
    }

    const limit = filters?.limit ? filters.limit : 200;
    sql += ` ORDER BY name ASC, "createdAt" DESC LIMIT $${paramIdx}`;
    params.push(limit);

    const res = await this.pool.query(sql, params);
    return res.rows.map(mapAssetRow);
  }

  public async getAssetByIdAndCompany(assetId: string, companyId: string): Promise<AssetRecord | null> {
    const res = await this.pool.query(
      `SELECT * FROM assets WHERE id = $1 AND "companyId" = $2 LIMIT 1`,
      [assetId, companyId]
    );
    return res.rows[0] ? mapAssetRow(res.rows[0]) : null;
  }

  public async getAssetsByIdsAndCompany(assetIds: string[], companyId: string): Promise<AssetRecord[]> {
    if (!companyId) throw new Error("DB_CONTRACT_ERROR: missing companyId in getAssetsByIdsAndCompany");
    if (assetIds.length === 0) return [];
    const res = await this.pool.query(
      `SELECT * FROM assets WHERE "companyId" = $1 AND id = ANY($2::varchar[])`,
      [companyId, [...new Set(assetIds)]],
    );
    return res.rows.map(mapAssetRow);
  }

  public async createAsset(
    companyId: string,
    customerId: string,
    locationId: string,
    data: Partial<AssetRecord>
  ): Promise<AssetRecord> {
    // Verify that location exists and belongs to both customer and company
    const locRes = await this.pool.query(
      `SELECT id FROM locations WHERE id = $1 AND "customerId" = $2 AND "companyId" = $3 LIMIT 1`,
      [locationId, customerId, companyId]
    );
    if (!locRes.rows[0]) {
      throw new Error("Invalid location or customer: location does not belong to customer within company.");
    }

    const now = new Date().toISOString();
    const id = data.id || `AST-${randomUUID()}`;

    const res = await this.pool.query(
      `INSERT INTO assets (
        id, "companyId", "customerId", "locationId", "assetType",
        name, manufacturer, model, "serialNumber", "installationDate",
        "warrantyEndDate", status, notes, "isActive", "createdAt", "updatedAt"
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
      RETURNING *`,
      [
        id,
        companyId,
        customerId,
        locationId,
        data.assetType || "altro",
        data.name || "Impianto",
        data.manufacturer || null,
        data.model || null,
        data.serialNumber || null,
        data.installationDate || null,
        data.warrantyEndDate || null,
        data.status || "operativo",
        data.notes || null,
        data.isActive ?? true,
        now,
        now,
      ]
    );
    return mapAssetRow(res.rows[0]);
  }

  public async updateAsset(
    companyId: string,
    assetId: string,
    data: Partial<AssetRecord>
  ): Promise<AssetRecord | null> {
    // If customerId or locationId is updated, verify relational consistency
    if (data.customerId !== undefined || data.locationId !== undefined) {
      const current = await this.getAssetByIdAndCompany(assetId, companyId);
      if (!current) return null;
      const targetCustomer = data.customerId !== undefined ? data.customerId : current.customerId;
      const targetLocation = data.locationId !== undefined ? data.locationId : current.locationId;
      const locRes = await this.pool.query(
        `SELECT id FROM locations WHERE id = $1 AND "customerId" = $2 AND "companyId" = $3 LIMIT 1`,
        [targetLocation, targetCustomer, companyId]
      );
      if (!locRes.rows[0]) {
        throw new Error("Invalid location or customer: location does not belong to customer within company.");
      }
    }

    const now = new Date().toISOString();
    const setClauses: string[] = ['"updatedAt" = $1'];
    const params: any[] = [now];
    let paramIdx = 2;

    const fields = [
      "customerId",
      "locationId",
      "assetType",
      "name",
      "manufacturer",
      "model",
      "serialNumber",
      "installationDate",
      "warrantyEndDate",
      "status",
      "notes",
      "isActive",
    ];

    for (const field of fields) {
      if ((data as any)[field] !== undefined) {
        setClauses.push(`"${field}" = $${paramIdx}`);
        params.push((data as any)[field]);
        paramIdx++;
      }
    }

    params.push(assetId, companyId);
    const sql = `UPDATE assets SET ${setClauses.join(", ")} WHERE id = $${paramIdx} AND "companyId" = $${paramIdx + 1} RETURNING *`;

    const res = await this.pool.query(sql, params);
    if (!res.rows[0]) return null;
    return mapAssetRow(res.rows[0]);
  }

  public async archiveAsset(companyId: string, assetId: string): Promise<AssetRecord | null> {
    const now = new Date().toISOString();
    const res = await this.pool.query(
      `UPDATE assets SET "isActive" = false, "updatedAt" = $1 WHERE id = $2 AND "companyId" = $3 RETURNING *`,
      [now, assetId, companyId]
    );
    if (!res.rows[0]) return null;
    return mapAssetRow(res.rows[0]);
  }

  public async reactivateAsset(companyId: string, assetId: string): Promise<AssetRecord | null> {
    const now = new Date().toISOString();
    const res = await this.pool.query(
      `UPDATE assets SET "isActive" = true, "updatedAt" = $1 WHERE id = $2 AND "companyId" = $3 RETURNING *`,
      [now, assetId, companyId]
    );
    if (!res.rows[0]) return null;
    return mapAssetRow(res.rows[0]);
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
    const filterConditions: string[] = ['"companyId" = $1'];
    const filterParams: any[] = [companyId];
    let paramIdx = 2;

    if (filters?.status) {
      filterConditions.push(`status = $${paramIdx}`);
      filterParams.push(filters.status);
      paramIdx++;
    }

    if (filters?.priority) {
      filterConditions.push(`priority = $${paramIdx}`);
      filterParams.push(filters.priority);
      paramIdx++;
    }

    if (filters?.technicianId) {
      filterConditions.push(`"technicianId" = $${paramIdx}`);
      filterParams.push(filters.technicianId);
      paramIdx++;
    }

    if (filters?.customerId) {
      filterConditions.push(`"customerId" = $${paramIdx}`);
      filterParams.push(filters.customerId);
      paramIdx++;
    }

    if (filters?.locationId) {
      filterConditions.push(`"locationId" = $${paramIdx}`);
      filterParams.push(filters.locationId);
      paramIdx++;
    }

    if (filters?.assetId) {
      filterConditions.push(`"assetId" = $${paramIdx}`);
      filterParams.push(filters.assetId);
      paramIdx++;
    }

    if (filters?.scheduledStartFrom) {
      filterConditions.push(`"scheduledStart" >= $${paramIdx}`);
      filterParams.push(filters.scheduledStartFrom);
      paramIdx++;
    }

    if (filters?.scheduledStartTo) {
      filterConditions.push(`"scheduledStart" <= $${paramIdx}`);
      filterParams.push(filters.scheduledStartTo);
      paramIdx++;
    }

    if (filters?.search && filters.search.trim().length > 0) {
      const searchPattern = `%${filters.search.trim()}%`;
      filterConditions.push(`(description ILIKE $${paramIdx} OR problem ILIKE $${paramIdx} OR notes ILIKE $${paramIdx})`);
      filterParams.push(searchPattern);
      paramIdx++;
    }

    const countSql = `SELECT COUNT(*) AS total FROM interventions WHERE ${filterConditions.join(" AND ")}`;

    const selectConditions = [...filterConditions];
    const selectParams = [...filterParams];

    if (filters?.cursor) {
      try {
        const decoded = Buffer.from(filters.cursor, "base64").toString("utf-8");
        const [cursorCreatedAt, cursorId] = decoded.split("::");
        if (cursorCreatedAt && cursorId) {
          selectConditions.push(`("createdAt", id) < ($${paramIdx}, $${paramIdx + 1})`);
          selectParams.push(cursorCreatedAt, cursorId);
          paramIdx += 2;
        }
      } catch {
        // Ignore invalid cursor
      }
    }

    const whereClause = selectConditions.join(" AND ");
    const fetchLimit = boundedLimit + 1;
    selectParams.push(fetchLimit);
    const sql = `SELECT * FROM interventions WHERE ${whereClause} ORDER BY "createdAt" DESC, id DESC LIMIT $${paramIdx}`;

    const [countRes, res] = await Promise.all([
      this.pool.query(countSql, filterParams),
      this.pool.query(sql, selectParams),
    ]);
    const totalCount = parseInt(countRes.rows[0]?.total || "0", 10);
    const rows = res.rows;
    let nextCursor: string | undefined = undefined;

    if (rows.length > boundedLimit) {
      rows.pop(); // remove extra item
      const lastItem = rows[rows.length - 1];
      if (lastItem) {
        const cDate = lastItem.createdAt instanceof Date ? lastItem.createdAt.toISOString() : String(lastItem.createdAt);
        nextCursor = Buffer.from(`${cDate}::${lastItem.id}`).toString("base64");
      }
    }

    return {
      items: rows.map(mapInterventionRow),
      nextCursor,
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
    const res = await this.pool.query(
      `SELECT * FROM interventions WHERE id = $1 AND "companyId" = $2`,
      [interventionId, companyId]
    );
    if (!res.rows[0]) return null;
    return mapInterventionRow(res.rows[0]);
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
    const priority = data.priority || "media";
    const status = data.status || "nuovo";

    const res = await this.pool.query(
      `INSERT INTO interventions (
        id, "companyId", "customerId", "locationId", "assetId",
        description, problem, priority, status,
        "scheduledStart", "scheduledEnd", "technicianId",
        "estimatedHours", "actualHours", notes,
        "createdBy", "updatedBy", "createdAt", "updatedAt"
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)
      RETURNING *`,
      [
        id,
        companyId,
        data.customerId,
        data.locationId,
        data.assetId || null,
        data.description,
        data.problem || null,
        priority,
        status,
        data.scheduledStart || null,
        data.scheduledEnd || null,
        data.technicianId || null,
        data.estimatedHours !== undefined && data.estimatedHours !== null ? data.estimatedHours : null,
        data.actualHours !== undefined && data.actualHours !== null ? data.actualHours : null,
        data.notes || null,
        data.createdBy,
        data.updatedBy,
        data.createdAt || now,
        data.updatedAt || now,
      ]
    );

    return mapInterventionRow(res.rows[0]);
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
    const now = new Date().toISOString();
    const setClauses: string[] = ['"updatedAt" = $1', '"updatedBy" = $2'];
    const params: any[] = [now, data.updatedBy];
    let paramIdx = 3;

    const fields = [
      "customerId",
      "locationId",
      "assetId",
      "description",
      "problem",
      "priority",
      "status",
      "scheduledStart",
      "scheduledEnd",
      "technicianId",
      "estimatedHours",
      "actualHours",
      "notes",
    ];

    for (const field of fields) {
      if ((data as any)[field] !== undefined) {
        setClauses.push(`"${field}" = $${paramIdx}`);
        params.push((data as any)[field]);
        paramIdx++;
      }
    }

    params.push(interventionId, companyId);
    const expectedStatusClause = expectedStatus === undefined ? "" : ` AND status = $${paramIdx + 2}`;
    if (expectedStatus !== undefined) params.push(expectedStatus);
    const sql = `UPDATE interventions SET ${setClauses.join(", ")} WHERE id = $${paramIdx} AND "companyId" = $${paramIdx + 1}${expectedStatusClause} RETURNING *`;

    const res = await this.pool.query(sql, params);
    if (!res.rows[0]) return null;
    return mapInterventionRow(res.rows[0]);
  }
}
