export interface JobCompleteCheck {
  id: string;
  label: string;
  passed: boolean;
  weight: number;
  isMandatory: boolean;
  missingDataReason?: string;
  details?: string;
}

export interface JobCompleteScoreResult {
  score: number;
  readyForBilling: boolean;
  checks: JobCompleteCheck[];
  missingMandatoryCount: number;
}

import { appendCsrfHeaders } from "../auth";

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

export interface Intervention {
  id: string;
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
  customerName?: string;
  customerPhone?: string;
  locationName?: string;
  locationAddress?: string;
  locationCity?: string;
  assetName?: string;
  technicianName?: string;
  jobCompleteScore?: JobCompleteScoreResult;
}

export interface CreateInterventionPayload {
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

export interface UpdateInterventionPayload {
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

export interface TransitionInterventionPayload {
  targetStatus: InterventionStatus;
  technicianId?: string;
  actualHours?: number;
  notes?: string;
}

export interface GetInterventionsParams {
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

export interface PaginatedInterventionsResponse {
  items: Intervention[];
  nextCursor?: string;
  totalCount?: number;
}

export class InterventionsApiError extends Error {
  public status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "InterventionsApiError";
    this.status = status;
    Object.setPrototypeOf(this, InterventionsApiError.prototype);
  }
}

async function parseResponseOrThrow<T>(res: Response): Promise<T> {
  if (res.ok) {
    return (await res.json()) as T;
  }

  let errorMessage = "Errore durante la richiesta.";
  try {
    const errorData = await res.json();
    if (errorData && typeof errorData.detail === "string") {
      errorMessage = errorData.detail;
    } else if (errorData && typeof errorData.error === "string") {
      errorMessage = errorData.error;
    } else if (errorData && typeof errorData.message === "string") {
      errorMessage = errorData.message;
    }
  } catch {
    // Non-JSON response
  }

  if (res.status >= 500) {
    errorMessage = "Errore interno del server.";
  }

  throw new InterventionsApiError(errorMessage, res.status);
}

const INTERVENTION_STATUSES: readonly InterventionStatus[] = [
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
];
const INTERVENTION_PRIORITIES: readonly InterventionPriority[] = [
  "bassa",
  "media",
  "alta",
  "urgente",
];

function hasValidInterventionId(value: unknown): value is { id: string } {
  if (typeof value !== "object" || value === null) return false;
  const intervention = value as Record<string, unknown>;
  return (
    typeof intervention.id === "string" &&
    intervention.id.trim().length > 0 &&
    typeof intervention.customerId === "string" &&
    intervention.customerId.trim().length > 0 &&
    typeof intervention.locationId === "string" &&
    intervention.locationId.trim().length > 0 &&
    typeof intervention.description === "string" &&
    intervention.description.trim().length > 0 &&
    typeof intervention.priority === "string" &&
    INTERVENTION_PRIORITIES.includes(intervention.priority as InterventionPriority) &&
    typeof intervention.status === "string" &&
    INTERVENTION_STATUSES.includes(intervention.status as InterventionStatus) &&
    typeof intervention.createdBy === "string" &&
    intervention.createdBy.trim().length > 0 &&
    typeof intervention.updatedBy === "string" &&
    intervention.updatedBy.trim().length > 0 &&
    typeof intervention.createdAt === "string" &&
    Number.isFinite(Date.parse(intervention.createdAt)) &&
    typeof intervention.updatedAt === "string" &&
    Number.isFinite(Date.parse(intervention.updatedAt))
  );
}

async function parseInterventionResponse(res: Response): Promise<Intervention> {
  const payload = await parseResponseOrThrow<unknown>(res);
  if (!hasValidInterventionId(payload)) {
    throw new InterventionsApiError("Risposta non valida dal server degli interventi.", 502);
  }
  return payload as Intervention;
}

async function parseInterventionsListResponse(
  res: Response,
): Promise<PaginatedInterventionsResponse> {
  const payload = await parseResponseOrThrow<unknown>(res);
  if (
    typeof payload !== "object" ||
    payload === null ||
    !("items" in payload) ||
    !Array.isArray((payload as { items?: unknown }).items) ||
    !(payload as { items: unknown[] }).items.every(hasValidInterventionId)
  ) {
    throw new InterventionsApiError("Risposta non valida dal server degli interventi.", 502);
  }
  return payload as PaginatedInterventionsResponse;
}

/**
 * Fetch list of interventions with filters and cursor pagination
 */
export async function getInterventions(
  params?: GetInterventionsParams,
): Promise<PaginatedInterventionsResponse> {
  if (
    params?.status !== undefined &&
    !INTERVENTION_STATUSES.includes(params.status as InterventionStatus)
  ) {
    throw new InterventionsApiError("Stato intervento non valido.", 400);
  }
  if (
    params?.priority !== undefined &&
    !INTERVENTION_PRIORITIES.includes(params.priority as InterventionPriority)
  ) {
    throw new InterventionsApiError("Priorità intervento non valida.", 400);
  }

  const boundedFilters: Array<[string, string | undefined, number]> = [
    ["search", params?.search, 255],
    ["technicianId", params?.technicianId, 100],
    ["customerId", params?.customerId, 100],
    ["locationId", params?.locationId, 100],
    ["assetId", params?.assetId, 100],
    ["cursor", params?.cursor, 512],
    ["scheduledStartFrom", params?.scheduledStartFrom, 40],
    ["scheduledStartTo", params?.scheduledStartTo, 40],
  ];
  const oversizedFilter = boundedFilters.find(
    ([, value, max]) => value !== undefined && value.length > max,
  );
  if (oversizedFilter) {
    throw new InterventionsApiError(
      `Il filtro ${oversizedFilter[0]} supera la lunghezza massima consentita.`,
      400,
    );
  }
  if (params?.limit !== undefined && (!Number.isSafeInteger(params.limit) || params.limit < 1)) {
    throw new InterventionsApiError("Parametro limit non valido: usare un intero positivo.", 400);
  }

  const query = new URLSearchParams();
  if (params?.search) query.set("search", params.search);
  if (params?.status) query.set("status", params.status);
  if (params?.priority) query.set("priority", params.priority);
  if (params?.technicianId) query.set("technicianId", params.technicianId);
  if (params?.customerId) query.set("customerId", params.customerId);
  if (params?.locationId) query.set("locationId", params.locationId);
  if (params?.assetId) query.set("assetId", params.assetId);
  if (params?.scheduledStartFrom) query.set("scheduledStartFrom", params.scheduledStartFrom);
  if (params?.scheduledStartTo) query.set("scheduledStartTo", params.scheduledStartTo);
  if (params?.limit !== undefined) query.set("limit", String(Math.min(params.limit, 100)));
  if (params?.cursor) query.set("cursor", params.cursor);

  const qs = query.toString();
  const url = `/api/v1/interventions${qs ? `?${qs}` : ""}`;

  const res = await fetch(url, {
    method: "GET",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
  });

  return parseInterventionsListResponse(res);
}

/**
 * Fetch a single intervention by ID
 */
export async function getInterventionById(id: string): Promise<Intervention> {
  const res = await fetch(`/api/v1/interventions/${encodeURIComponent(id)}`, {
    method: "GET",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
  });

  return parseInterventionResponse(res);
}

/**
 * Create a new intervention (created with status 'nuovo')
 */
export async function createIntervention(
  payload: CreateInterventionPayload,
): Promise<Intervention> {
  const headers = appendCsrfHeaders({ "Content-Type": "application/json" });

  const res = await fetch("/api/v1/interventions", {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify(payload),
  });

  return parseInterventionResponse(res);
}

/**
 * Update intervention details
 */
export async function updateIntervention(
  id: string,
  payload: UpdateInterventionPayload,
): Promise<Intervention> {
  const headers = appendCsrfHeaders({ "Content-Type": "application/json" });

  const res = await fetch(`/api/v1/interventions/${encodeURIComponent(id)}`, {
    method: "PUT",
    headers,
    credentials: "include",
    body: JSON.stringify(payload),
  });

  return parseInterventionResponse(res);
}

/**
 * Trigger a server-authoritative status transition
 */
export async function transitionInterventionStatus(
  id: string,
  payload: TransitionInterventionPayload,
): Promise<Intervention> {
  const headers = appendCsrfHeaders({ "Content-Type": "application/json" });

  const res = await fetch(`/api/v1/interventions/${encodeURIComponent(id)}/transition`, {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify(payload),
  });

  return parseInterventionResponse(res);
}

/**
 * Fetch Job Complete Score and billing readiness checks for a single intervention
 */
function isJobCompleteScoreResult(value: unknown): value is JobCompleteScoreResult {
  if (typeof value !== "object" || value === null) return false;
  const result = value as Record<string, unknown>;
  if (
    typeof result.score !== "number" ||
    !Number.isFinite(result.score) ||
    result.score < 0 ||
    result.score > 100 ||
    typeof result.readyForBilling !== "boolean" ||
    !Number.isSafeInteger(result.missingMandatoryCount) ||
    (result.missingMandatoryCount as number) < 0 ||
    !Array.isArray(result.checks)
  ) {
    return false;
  }

  return result.checks.every((item: unknown) => {
    if (typeof item !== "object" || item === null) return false;
    const check = item as Record<string, unknown>;
    return (
      typeof check.id === "string" &&
      check.id.trim().length > 0 &&
      typeof check.label === "string" &&
      check.label.trim().length > 0 &&
      typeof check.passed === "boolean" &&
      typeof check.weight === "number" &&
      Number.isFinite(check.weight) &&
      check.weight >= 0 &&
      typeof check.isMandatory === "boolean" &&
      (check.missingDataReason === undefined || typeof check.missingDataReason === "string") &&
      (check.details === undefined || typeof check.details === "string")
    );
  });
}

export async function getInterventionScore(id: string): Promise<JobCompleteScoreResult> {
  const res = await fetch(`/api/v1/interventions/${encodeURIComponent(id)}/score`, {
    method: "GET",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
  });

  const payload = await parseResponseOrThrow<unknown>(res);
  if (!isJobCompleteScoreResult(payload)) {
    throw new InterventionsApiError("Risposta non valida del punteggio di completamento.", 502);
  }
  return payload;
}
