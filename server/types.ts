import { JobCompleteScoreResult } from "./services/job-complete-score.domain";
import type { SubscriptionPlanId } from "./subscription-plans";
export type PlatformRole = "ceo";

export type UserRole =
  | "superadmin"
  | "owner"
  | "admin"
  | "responsabile_tecnico"
  | "dispatcher"
  | "technician"
  | "amministrazione"
  | "commerciale"
  | "cliente";

/** Roles that can administer the team (add/edit/activate/deactivate members) */
export const TEAM_ADMIN_ROLES: readonly UserRole[] = ["superadmin", "owner", "admin"] as const;

/** Roles that a tenant admin/owner is allowed to assign to team members */
export const ASSIGNABLE_ROLES: readonly UserRole[] = [
  "owner",
  "admin",
  "responsabile_tecnico",
  "dispatcher",
  "technician",
  "amministrazione",
  "commerciale",
  "cliente",
] as const;

/** Roles considered as admin/owner for self-protection (cannot deactivate last one) */
export const ADMIN_OWNER_ROLES: readonly UserRole[] = ["owner", "admin"] as const;

export interface UserRecord {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  /** Trusted platform authority, independent from tenant-scoped company role. */
  platformRole?: PlatformRole | null;
  companyId: string;
  companyName: string;
  passwordHash: string;
  salt: string;
  isActive: boolean;
  /** Persisted platform ban; checked by every authentication path. */
  isBanned?: boolean;
  banReason?: string | null;
  /** Identity was erased; the row remains only as an operational/audit tombstone. */
  isDeleted?: boolean;
  provider: "local" | "google";
  emailConfirmed: boolean;
  phoneNumber?: string;
  /** Validated PNG/JPEG data URL for the authenticated user profile. */
  avatarDataUrl?: string | null;
  createdAt: string;
  updatedAt: string;
  authVersion: number;
}

export interface CompanyRecord {
  id: string;
  name: string;
  vatNumber: string;
  address: string;
  contactEmail?: string;
  contactPhone?: string;
  serviceArea?: string;
  serviceCategories?: string[];
  locale?: string;
  timeZone?: string;
  defaultHourlyRate: number;
  reportFooterNotes: string;
  stripeSubscriptionStatus: string;
  /** Persisted commercial plan assignment; null for legacy/unassigned tenants. */
  subscriptionPlanId?: SubscriptionPlanId | null;
  maxUsers: number;
  featurePdfExport: boolean;
  /** Validated PNG/JPEG data URL, stored per tenant and used only for company-branded documents. */
  logoDataUrl?: string | null;
  /** False when platform administration has suspended the tenant. */
  isActive?: boolean;
  /** Timestamp when CEO scheduled deletion and tenant access was blocked. */
  deletionScheduledAt?: string | null;
  /** Earliest time the scheduled tenant can be permanently erased. */
  purgeAfter?: string | null;
  /** Server-assigned start of a one-time free trial; null for legacy companies. */
  trialStartedAt?: string | null;
  /** Exclusive trial expiry instant; null for legacy companies without a trial. */
  trialEndsAt?: string | null;
  /** Persistent one-time trial grant key; unique when present. */
  trialGrantKey?: string | null;
  /** Previous active state restored when deletion is cancelled within the recovery window. */
  deletionPreviousIsActive?: boolean | null;
  createdAt: string;
  updatedAt: string;
}

export interface CompanyLifecycleMutationResult {
  company: CompanyRecord;
  changed: boolean;
}

export interface TenantDeletionImpact {
  users: number;
  customers: number;
  locations: number;
  assets: number;
  interventions: number;
  reports: number;
}

export type AdminAuditTargetType = "company" | "user" | "platform";

export interface AdminAuditEventRecord {
  id: string;
  actorUserId: string | null;
  action: string;
  targetType: AdminAuditTargetType;
  targetId: string;
  metadata: Record<string, string | number | boolean | null>;
  createdAt: string;
}

export interface CreateAdminAuditEventInput {
  actorUserId: string;
  action: string;
  targetType: AdminAuditTargetType;
  targetId: string;
  metadata?: Record<string, string | number | boolean | null>;
}

export interface CustomerRecord {
  id: string;
  companyId: string;
  displayName: string;
  legalName?: string;
  vatNumber?: string;
  taxCode?: string;
  email?: string;
  phoneNumber?: string;
  pec?: string;
  notes?: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface LocationRecord {
  id: string;
  companyId: string;
  customerId: string;
  name: string;
  address: string;
  city: string;
  province?: string;
  postalCode?: string;
  notes?: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateCustomerInput {
  displayName: string;
  legalName?: string;
  vatNumber?: string;
  taxCode?: string;
  email?: string;
  phoneNumber?: string;
  pec?: string;
  notes?: string;
}

export interface UpdateCustomerInput {
  displayName?: string;
  legalName?: string;
  vatNumber?: string;
  taxCode?: string;
  email?: string;
  phoneNumber?: string;
  pec?: string;
  notes?: string;
}

export interface CreateLocationInput {
  name: string;
  address: string;
  city: string;
  province?: string;
  postalCode?: string;
  notes?: string;
}

export interface UpdateLocationInput {
  name?: string;
  address?: string;
  city?: string;
  province?: string;
  postalCode?: string;
  notes?: string;
}

export interface CustomerResponse extends Omit<CustomerRecord, "companyId"> {}
export interface LocationResponse extends Omit<LocationRecord, "companyId"> {}

// ==============================================================================
// Asset Types (P1.3 Equipment / Impianti)
// ==============================================================================

export type AssetType =
  | "quadro"
  | "fotovoltaico"
  | "inverter"
  | "batteria"
  | "wallbox"
  | "climatizzazione"
  | "automazione"
  | "allarme"
  | "rete_cablaggio"
  | "altro";

export type AssetStatus =
  | "operativo"
  | "manutenzione"
  | "fuori_servizio"
  | "dismesso";

export interface AssetRecord {
  id: string;
  companyId: string;
  customerId: string;
  locationId: string;
  assetType: AssetType;
  name: string;
  manufacturer?: string;
  model?: string;
  serialNumber?: string;
  installationDate?: string;
  warrantyEndDate?: string;
  status: AssetStatus;
  notes?: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AssetResponse extends Omit<AssetRecord, "companyId"> {}

export interface CreateAssetInput {
  customerId: string;
  locationId: string;
  assetType: AssetType;
  name: string;
  manufacturer?: string;
  model?: string;
  serialNumber?: string;
  installationDate?: string;
  warrantyEndDate?: string;
  status?: AssetStatus;
  notes?: string;
}

export interface UpdateAssetInput {
  customerId?: string;
  locationId?: string;
  assetType?: AssetType;
  name?: string;
  manufacturer?: string;
  model?: string;
  serialNumber?: string;
  installationDate?: string;
  warrantyEndDate?: string;
  status?: AssetStatus;
  notes?: string;
}

// ==============================================================================
// Intervention Types (P1.4 Interventions Module)
// ==============================================================================

export type InterventionPriority = "bassa" | "media" | "alta" | "urgente";

export type InterventionStatus =
  | "nuovo"
  | "da_assegnare"
  | "assegnato"
  | "in_viaggio"
  | "sul_posto"
  | "in_lavorazione"
  | "in_attesa"
  | "completato"
  | "verificato"
  | "pronto_per_fatturazione"
  | "fatturato";

export const VALID_INTERVENTION_PRIORITIES: readonly InterventionPriority[] = [
  "bassa",
  "media",
  "alta",
  "urgente",
] as const;

export const VALID_INTERVENTION_STATUSES: readonly InterventionStatus[] = [
  "nuovo",
  "da_assegnare",
  "assegnato",
  "in_viaggio",
  "sul_posto",
  "in_lavorazione",
  "in_attesa",
  "completato",
  "verificato",
  "pronto_per_fatturazione",
  "fatturato",
] as const;

export const VALID_STATUS_TRANSITIONS: Record<InterventionStatus, readonly InterventionStatus[]> = {
  nuovo: ["da_assegnare"],
  da_assegnare: ["assegnato"],
  assegnato: ["in_viaggio"],
  in_viaggio: ["sul_posto"],
  sul_posto: ["in_lavorazione"],
  in_lavorazione: ["in_attesa", "completato"],
  in_attesa: ["in_lavorazione", "completato"],
  completato: ["verificato"],
  verificato: ["pronto_per_fatturazione"],
  pronto_per_fatturazione: ["fatturato"],
  fatturato: [],
};

export const TECHNICIAN_ALLOWED_STATUS_TRANSITIONS: Record<string, readonly InterventionStatus[]> = {
  assegnato: ["in_viaggio"],
  in_viaggio: ["sul_posto"],
  sul_posto: ["in_lavorazione"],
  in_lavorazione: ["in_attesa", "completato"],
  in_attesa: ["in_lavorazione", "completato"],
};

export interface InterventionRecord {
  id: string;
  companyId: string;
  customerId: string;
  locationId: string;
  assetId?: string;
  description: string;
  problem?: string;
  priority: InterventionPriority;
  status: InterventionStatus;
  scheduledStart?: string;
  scheduledEnd?: string;
  technicianId?: string;
  estimatedHours?: number;
  actualHours?: number;
  notes?: string;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface InterventionResponse extends Omit<InterventionRecord, "companyId"> {
  jobCompleteScore?: JobCompleteScoreResult;
  customerName?: string;
  customerPhone?: string;
  locationName?: string;
  locationAddress?: string;
  locationCity?: string;
  assetName?: string;
  technicianName?: string;
}

export interface CreateInterventionInput {
  customerId: string;
  locationId: string;
  assetId?: string;
  description: string;
  problem?: string;
  priority?: InterventionPriority;
  scheduledStart?: string;
  scheduledEnd?: string;
  technicianId?: string;
  estimatedHours?: number;
  notes?: string;
}

export interface UpdateInterventionInput {
  customerId?: string;
  locationId?: string;
  assetId?: string | null;
  description?: string;
  problem?: string | null;
  priority?: InterventionPriority;
  scheduledStart?: string | null;
  scheduledEnd?: string | null;
  technicianId?: string | null;
  estimatedHours?: number | null;
  actualHours?: number | null;
  notes?: string | null;
}

export interface TransitionInterventionInput {
  targetStatus: InterventionStatus;
  technicianId?: string;
  actualHours?: number;
  notes?: string;
}

export type ReportMaterialsStatus = "used" | "none" | "unverified";

export interface ReportRecord {
  id: string;
  companyId: string;
  customerId?: string;
  locationId?: string;
  locationName?: string;
  interventionId?: string;
  date: string;
  time: string;
  workHours: number;
  travelHours: number;
  status: "draft" | "submitted" | "approved";
  client: {
    name: string;
    address?: string;
    city?: string;
  };
  technician: {
    fullName: string;
  };
  materialsStatus?: ReportMaterialsStatus;
  materialsUsed: { name: string; quantity: number }[];
  notes?: string;
  signatureBase64?: string;
  createdAt: string;
}

export interface CreateReportRequest {
  client_name?: string;
  client_address?: string;
  client_city?: string;
  customer_id?: string;
  location_id?: string;
  intervention_id?: string;
  work_hours: number;
  travel_hours?: number;
  date: string;
  time: string;
  notes?: string;
  materials_status?: ReportMaterialsStatus;
  materials_used?: { name: string; quantity: number }[];
  status?: "draft" | "submitted" | "approved";
  signature_base64?: string;
}

export interface ReportResponseDTO {
  id: string;
  customer_id?: string;
  location_id?: string;
  intervention_id?: string;
  date: string;
  time: string;
  work_hours: number;
  travel_hours: number;
  status: "draft" | "submitted" | "approved";
  client: {
    name: string;
    address?: string;
    city?: string;
  };
  technician: {
    full_name: string;
  };
  materials_status: ReportMaterialsStatus;
  materials_used: { name: string; quantity: number }[];
  notes?: string;
  created_at: string;
}

export interface UpdateCompanyInput {
  name?: string;
  vatNumber?: string;
  address?: string;
  contactEmail?: string;
  contactPhone?: string;
  serviceArea?: string;
  serviceCategories?: string[];
  locale?: string;
  timeZone?: string;
  defaultHourlyRate?: number;
  reportFooterNotes?: string;
  subscriptionPlanId?: SubscriptionPlanId;
  maxUsers?: number;
  featurePdfExport?: boolean;
  logoDataUrl?: string | null;
}

export interface CreateUserInput {
  email: string;
  fullName: string;
  role: UserRole;
  password?: string;
  phoneNumber?: string;
}

export interface UpdateUserInput {
  fullName?: string;
  role?: UserRole;
  phoneNumber?: string;
  isActive?: boolean;
}

export interface JwtPayload {
  sub: string; // userId
  email: string;
  role: UserRole;
  companyId: string;
  tokenType: "access" | "refresh";
  jti?: string; // unique JWT ID
  familyId?: string; // token rotation lineage family ID
  iat?: number;
  exp?: number;
  authVersion?: number;
}

export interface SafeUserSession {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  /** Trusted platform authority, independent from the company-scoped role. */
  platformRole?: PlatformRole | null;
  companyId: string;
  companyName: string;
  provider: string;
  emailConfirmed: boolean;
  phoneNumber?: string;
}

export type AuthTokenType = "email_verification" | "password_reset";

export interface AuthTokenRecord {
  id: string;
  userId: string;
  tokenHash: string;
  type: AuthTokenType;
  consumed: boolean;
  expiresAt: string;
  createdAt: string;
  consumedAt?: string;
}

// --- Team Management Types ---

/**
 * Public response for a team member — NEVER includes passwordHash, salt, authVersion, or tokens.
 */
export interface TeamMemberResponse {
  id: string;
  fullName: string;
  email: string;
  role: UserRole;
  phoneNumber: string;
  isActive: boolean;
  provider: string;
  emailConfirmed: boolean;
  createdAt: string;
}

/**
 * Input for creating/inviting a new team member.
 * companyId is NEVER accepted from the client — derived server-side from auth context.
 */
export interface CreateTeamMemberInput {
  email: string;
  fullName: string;
  role: UserRole;
  phoneNumber?: string;
}

/**
 * Input for updating an existing team member.
 * email changes are NOT supported in this task.
 * companyId changes are NEVER allowed.
 */
export interface UpdateTeamMemberInput {
  fullName?: string;
  role?: UserRole;
  phoneNumber?: string;
  isActive?: boolean;
}

/**
 * Invite token record for secure team member invitations.
 * Raw token is never stored — only its SHA-256 hash.
 */
export interface InviteTokenRecord {
  id: string;
  companyId: string;
  invitedEmail: string;
  tokenHash: string;
  role: UserRole;
  fullName: string;
  phoneNumber?: string;
  invitedBy: string;
  consumed: boolean;
  revoked: boolean;
  expiresAt: string;
  createdAt: string;
  consumedAt?: string;
}

/**
 * Team stats for dashboard display.
 */
export interface TeamStats {
  totalMembers: number;
  activeMembers: number;
  inactiveMembers: number;
  pendingInvites: number;
  roleBreakdown: Record<string, number>;
}

/**
 * Public response for invitation information before password setup.
 */
export interface InviteInfoResponse {
  email: string;
  fullName: string;
  role: UserRole;
  companyName: string;
  expiresAt: string;
}

/**
 * Parameters for atomic team member and invite token creation.
 */
export interface CreateTeamMemberWithInviteParams {
  companyId: string;
  companyName: string;
  inviterId: string;
  email: string;
  fullName: string;
  role: UserRole;
  phoneNumber?: string;
  passwordHash: string;
  salt: string;
  tokenHash: string;
  expiresAt: string;
}

