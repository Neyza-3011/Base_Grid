/**
 * Reports Service Adapter (Server-Authoritative)
 * Completely delegates persistence and retrieval to the backend API.
 * localStorage usage and static seed data have been eliminated.
 */

import {
  fetchReports,
  createReport as apiCreateReport,
  updateDraftReport as apiUpdateDraftReport,
  deleteReport as apiDeleteReport,
  Report,
  MaterialItem,
  MaterialsStatus,
  CreateReportPayload,
  UpdateDraftReportPayload,
} from "./api/reports";

export type {
  Report,
  MaterialItem,
  MaterialsStatus,
  CreateReportPayload,
  UpdateDraftReportPayload,
};

/** Formats a Date using the user's local calendar date, not UTC. */
export function formatLocalDateISO(date: Date): string {
  if (Number.isNaN(date.getTime())) {
    throw new RangeError("Data non valida: impossibile formattare la data del rapportino.");
  }
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function normalizeReportHours(value: unknown, fieldLabel: string): number {
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : NaN;
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 24) {
    throw new Error(`${fieldLabel} non valide: inserisci un numero compreso tra 0 e 24.`);
  }
  return parsed;
}

function normalizeReportDate(value: string): string {
  let normalized = value;
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(value)) {
    const [day, month, year] = value.split("/");
    normalized = year + "-" + month + "-" + day;
  }

  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(normalized);
  if (!match) {
    throw new Error("Data rapportino non valida. Usa YYYY-MM-DD oppure DD/MM/YYYY.");
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1900 || year > 2100) {
    throw new Error("Data rapportino fuori intervallo. Usa una data tra il 1900 e il 2100.");
  }

  const parsedDate = new Date(Date.UTC(year, month - 1, day));
  if (
    parsedDate.getUTCFullYear() !== year ||
    parsedDate.getUTCMonth() !== month - 1 ||
    parsedDate.getUTCDate() !== day
  ) {
    throw new Error("Data rapportino inesistente nel calendario.");
  }
  return normalized;
}

function normalizeReportTime(value: string): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value);
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) {
    throw new Error("Ora rapportino non valida. Usa HH:mm nel formato 00:00–23:59.");
  }
  return match[1].padStart(2, "0") + ":" + match[2];
}

export interface AddReportInput {
  clientName: string;
  clientAddress?: string;
  clientCity?: string;
  customerId?: string;
  locationId?: string;
  interventionId?: string;
  technicianName?: string;
  hours: number;
  travelHours?: number;
  materialsStatus?: MaterialsStatus;
  materials?: MaterialItem[];
  status?: "draft" | "submitted" | "approved";
  notes?: string;
  date?: string; // YYYY-MM-DD or DD/MM/YYYY
  time?: string; // HH:mm
  signatureBase64?: string;
}

/**
 * Fetch reports directly and exclusively from the backend server.
 */
export async function getReports(limit: number = 1000): Promise<Report[]> {
  return await fetchReports(limit);
}

/**
 * Creates a report on the backend server and returns the verified record.
 * Throws if the backend call fails; does NOT write to local storage or mock responses.
 */
export async function addReport(input: AddReportInput): Promise<Report> {
  if (typeof input.clientName !== "string" || input.clientName.trim().length === 0) {
    throw new Error("Il nome del cliente è obbligatorio per il rapportino.");
  }
  for (const [label, value] of [
    ["cliente", input.customerId],
    ["sede", input.locationId],
    ["intervento", input.interventionId],
  ] as const) {
    if (value !== undefined && value.trim().length === 0) {
      throw new Error(`L'identificativo di ${label} non può essere vuoto.`);
    }
  }
  if (input.status !== undefined && input.status !== "draft" && input.status !== "submitted") {
    throw new Error("Stato rapportino non valido per la creazione. Usa draft oppure submitted.");
  }

  const workHours = normalizeReportHours(input.hours, "Ore di lavoro");
  const travelHours = normalizeReportHours(input.travelHours ?? 0, "Ore di viaggio");
  const now = new Date();

  // Format date as YYYY-MM-DD for backend API. Never silently replace a
  // malformed user-supplied date with today's date in an official field report.
  const dateYYYYMMDD =
    input.date !== undefined && input.date !== ""
      ? normalizeReportDate(input.date)
      : formatLocalDateISO(now);

  const timeHHmm =
    input.time !== undefined && input.time !== ""
      ? normalizeReportTime(input.time)
      : `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;

  const payload: CreateReportPayload = {
    client_name: input.clientName.trim(),
    client_address: input.clientAddress?.trim() || undefined,
    client_city: input.clientCity?.trim() || undefined,
    customer_id: input.customerId,
    location_id: input.locationId,
    ...(input.customerId ? { customer_id: input.customerId.trim() } : {}),
    ...(input.locationId ? { location_id: input.locationId.trim() } : {}),
    work_hours: workHours,
    travel_hours: travelHours,
    date: dateYYYYMMDD,
    time: timeHHmm,
    status: input.status === "draft" ? "draft" : "submitted",
    notes: input.notes?.trim() || undefined,
    materials_status:
      input.materialsStatus ||
      (input.materials && input.materials.length > 0 ? "used" : "unverified"),
    materials_used: Array.isArray(input.materials) ? input.materials : [],
    signature_base64: input.signatureBase64 || undefined,
  };

  if (input.interventionId && input.interventionId.trim() !== "") {
    payload.intervention_id = input.interventionId.trim();
  }

  return await apiCreateReport(payload);
}

/** Update a draft through the authenticated API. */
export async function updateDraftReport(
  reportId: string,
  input: AddReportInput & { date: string; time: string },
): Promise<Report> {
  const workHours = normalizeReportHours(input.hours, "Ore di lavoro");
  const travelHours = normalizeReportHours(input.travelHours ?? 0, "Ore di viaggio");
  const dateYYYYMMDD = normalizeReportDate(input.date);
  const timeHHmm = normalizeReportTime(input.time);
  const payload: UpdateDraftReportPayload = {
    client_name: input.clientName.trim(),
    client_address: input.clientAddress?.trim() || "",
    client_city: input.clientCity?.trim() || "",
    work_hours: workHours,
    travel_hours: travelHours,
    date: dateYYYYMMDD,
    time: timeHHmm,
    notes: input.notes?.trim() || "",
    materials_status: input.materialsStatus || "unverified",
    materials_used: Array.isArray(input.materials) ? input.materials : [],
    status: input.status === "submitted" ? "submitted" : "draft",
    signature_base64: input.signatureBase64 || undefined,
  };
  return await apiUpdateDraftReport(reportId, payload);
}

/**
 * Deletes a report on the backend server.
 * Throws if the backend call fails; does NOT fake local deletion.
 */
export async function removeReport(reportId: string): Promise<boolean> {
  return await apiDeleteReport(reportId);
}
