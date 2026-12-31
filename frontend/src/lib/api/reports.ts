import { appendCsrfHeaders } from "../auth";

export type MaterialItem = {
  name: string;
  quantity: number;
};

export type MaterialsStatus = "used" | "none" | "unverified";

export type Report = {
  id: string;
  date: string;
  time: string;
  dateTimeFormatted: string;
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
  materials_status: MaterialsStatus;
  materials_used: MaterialItem[];
  notes?: string;
  signature_base64?: string;
  created_at: string;
  customer_id?: string;
  location_id?: string;
  intervention_id?: string;
};

export type CreateReportPayload = {
  client_name: string;
  client_address?: string;
  client_city?: string;
  customer_id?: string;
  location_id?: string;
  intervention_id?: string;
  work_hours: number;
  travel_hours?: number;
  date: string; // YYYY-MM-DD
  time: string; // HH:mm
  notes?: string;
  materials_status?: MaterialsStatus;
  materials_used?: MaterialItem[];
  status?: "draft" | "submitted" | "approved";
  signature_base64?: string;
};

export type UpdateDraftReportPayload = Omit<
  CreateReportPayload,
  "customer_id" | "location_id" | "intervention_id" | "status"
> & { status?: "draft" | "submitted" };

export type ApiReportResponse = {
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
  materials_status?: MaterialsStatus;
  materials_used: MaterialItem[];
  notes?: string;
  created_at: string;
};

export class ReportsApiError extends Error {
  public status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ReportsApiError";
    this.status = status;
    Object.setPrototypeOf(this, ReportsApiError.prototype);
  }
}

/**
 * Format date and time for presentation from server values.
 */
export function formatReportDateTime(
  rawDate?: string,
  rawTime?: string,
): {
  date: string;
  time: string;
  dateTimeFormatted: string;
} {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(rawDate ?? "");
  const timeMatch = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(rawTime ?? "");
  if (!dateMatch || !timeMatch) {
    throw new ReportsApiError("Risposta non valida dal server dei rapportini.", 502);
  }

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const parsedDate = new Date(Date.UTC(year, month - 1, day));
  if (
    parsedDate.getUTCFullYear() !== year ||
    parsedDate.getUTCMonth() !== month - 1 ||
    parsedDate.getUTCDate() !== day
  ) {
    throw new ReportsApiError("Risposta non valida dal server dei rapportini.", 502);
  }

  const formattedDate = `${dateMatch[3]}/${dateMatch[2]}/${dateMatch[1]}`;
  return {
    date: formattedDate,
    time: rawTime!,
    dateTimeFormatted: `${formattedDate} ${rawTime!}`,
  };
}

/**
 * Centralized mapping from Server DTO to Frontend View Model.
 */
export function mapDtoToReport(dto: ApiReportResponse): Report {
  // The backend owns report lifecycle state. Never turn a missing or unknown
  // status into "submitted", because that can make an incomplete report look final.
  if (
    !dto ||
    typeof dto !== "object" ||
    typeof dto.id !== "string" ||
    dto.id.trim().length === 0 ||
    (dto.status !== "draft" && dto.status !== "submitted" && dto.status !== "approved") ||
    typeof dto.created_at !== "string" ||
    dto.created_at.trim().length === 0 ||
    !Number.isFinite(Date.parse(dto.created_at)) ||
    typeof dto.work_hours !== "number" ||
    !Number.isFinite(dto.work_hours) ||
    dto.work_hours < 0 ||
    typeof dto.travel_hours !== "number" ||
    !Number.isFinite(dto.travel_hours) ||
    dto.travel_hours < 0 ||
    typeof dto.client !== "object" ||
    dto.client === null ||
    typeof dto.client.name !== "string" ||
    dto.client.name.trim().length === 0 ||
    typeof dto.technician !== "object" ||
    dto.technician === null ||
    typeof dto.technician.full_name !== "string" ||
    dto.technician.full_name.trim().length === 0 ||
    (dto.client.address !== undefined && typeof dto.client.address !== "string") ||
    (dto.client.city !== undefined && typeof dto.client.city !== "string") ||
    (dto.notes !== undefined && typeof dto.notes !== "string") ||
    ["customer_id", "location_id", "intervention_id"].some(
      (key) =>
        dto[key as keyof ApiReportResponse] !== undefined &&
        (typeof dto[key as keyof ApiReportResponse] !== "string" ||
          (dto[key as keyof ApiReportResponse] as string).trim().length === 0),
    )
  ) {
    throw new ReportsApiError("Risposta non valida dal server dei rapportini.", 502);
  }

  if (
    (dto.materials_status !== undefined &&
      dto.materials_status !== "used" &&
      dto.materials_status !== "none" &&
      dto.materials_status !== "unverified") ||
    !Array.isArray(dto.materials_used) ||
    !dto.materials_used.every(
      (item) =>
        typeof item === "object" &&
        item !== null &&
        typeof item.name === "string" &&
        item.name.trim().length > 0 &&
        typeof item.quantity === "number" &&
        Number.isFinite(item.quantity) &&
        item.quantity >= 0,
    )
  ) {
    throw new ReportsApiError("Risposta non valida dal server dei rapportini.", 502);
  }

  const { date, time, dateTimeFormatted } = formatReportDateTime(dto.date, dto.time);
  const report: Report = {
    id: dto.id,
    date,
    time,
    dateTimeFormatted,
    work_hours: typeof dto.work_hours === "number" ? dto.work_hours : 0,
    travel_hours: typeof dto.travel_hours === "number" ? dto.travel_hours : 0,
    status: dto.status,
    client: {
      name: dto.client?.name || "Cliente Senza Nome",
      address: dto.client?.address || "",
      city: dto.client?.city || "",
    },
    technician: {
      full_name: dto.technician?.full_name || "Tecnico",
    },
    materials_status:
      dto.materials_status ?? (dto.materials_used.length > 0 ? "used" : "unverified"),
    materials_used: dto.materials_used,
    notes: dto.notes || "",
    created_at: dto.created_at || new Date().toISOString(),
  };

  if (dto.customer_id) {
    report.customer_id = dto.customer_id;
  }
  if (dto.location_id) {
    report.location_id = dto.location_id;
  }
  if (dto.intervention_id) {
    report.intervention_id = dto.intervention_id;
  }

  return report;
}

/**
 * Handle API responses and normalize errors safely.
 */
async function parseResponseOrThrow<T>(res: Response): Promise<T> {
  if (res.ok) {
    try {
      return (await res.json()) as T;
    } catch {
      throw new ReportsApiError("Risposta non valida dal server dei rapportini.", 502);
    }
  }

  let errorMessage = "Errore durante la richiesta.";
  try {
    const errorData = await res.json();
    if (errorData && typeof errorData.detail === "string") {
      errorMessage = errorData.detail;
    }
  } catch {
    // Non-JSON or empty response body
  }

  if (res.status === 401) {
    errorMessage = "Non autenticato o sessione scaduta.";
  } else if (res.status === 403) {
    errorMessage = "Accesso non autorizzato.";
  } else if (res.status === 404) {
    errorMessage = "Rapportino non trovato.";
  } else if (res.status === 413) {
    errorMessage = "File o firma troppo grande (massimo 500KB).";
  } else if (res.status >= 500) {
    errorMessage = "Errore interno del server.";
  }

  throw new ReportsApiError(errorMessage, res.status);
}

/**
 * Fetch all reports from the backend for the current authenticated tenant.
 */
export async function fetchReports(limit: number = 1000): Promise<Report[]> {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
    throw new ReportsApiError("Parametro limit non valido: usare un intero tra 1 e 1000.", 400);
  }

  try {
    const query = new URLSearchParams({ limit: String(limit) });
    const res = await fetch(`/api/v1/reports?${query.toString()}`, {
      method: "GET",
      credentials: "include",
      headers: appendCsrfHeaders({ Accept: "application/json" }),
    });

    const data: unknown = await parseResponseOrThrow<unknown>(res);
    if (!Array.isArray(data)) {
      throw new ReportsApiError("Risposta non valida dal server dei rapportini.", 502);
    }
    return data.map(mapDtoToReport);
  } catch (err: unknown) {
    if (err instanceof ReportsApiError) {
      throw err;
    }
    const message =
      err instanceof Error ? err.message : "Impossibile connettersi al server dei rapportini.";
    throw new ReportsApiError(message, 0);
  }
}

/**
 * Create a new report on the backend server.
 */
export async function createReport(payload: CreateReportPayload): Promise<Report> {
  try {
    const res = await fetch("/api/v1/reports", {
      method: "POST",
      credentials: "include",
      headers: appendCsrfHeaders({
        "Content-Type": "application/json",
        Accept: "application/json",
      }),
      body: JSON.stringify(payload),
    });

    const createdDto = await parseResponseOrThrow<ApiReportResponse>(res);
    return mapDtoToReport(createdDto);
  } catch (err: unknown) {
    if (err instanceof ReportsApiError) {
      throw err;
    }
    const message =
      err instanceof Error ? err.message : "Impossibile salvare il rapportino sul server.";
    throw new ReportsApiError(message, 0);
  }
}

/** Update a draft; the server remains authoritative for tenant ownership and state. */
export async function updateDraftReport(
  reportId: string,
  payload: UpdateDraftReportPayload,
): Promise<Report> {
  try {
    const res = await fetch(`/api/v1/reports/${encodeURIComponent(reportId)}`, {
      method: "PATCH",
      credentials: "include",
      headers: appendCsrfHeaders({
        "Content-Type": "application/json",
        Accept: "application/json",
      }),
      body: JSON.stringify(payload),
    });
    return mapDtoToReport(await parseResponseOrThrow<ApiReportResponse>(res));
  } catch (err: unknown) {
    if (err instanceof ReportsApiError) throw err;
    const message =
      err instanceof Error ? err.message : "Impossibile aggiornare il rapportino sul server.";
    throw new ReportsApiError(message, 0);
  }
}

/**
 * Delete a report on the backend server.
 */
export async function deleteReport(reportId: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/v1/reports/${encodeURIComponent(reportId)}`, {
      method: "DELETE",
      credentials: "include",
      headers: appendCsrfHeaders({ Accept: "application/json" }),
    });

    await parseResponseOrThrow<{ message: string }>(res);
    return true;
  } catch (err: unknown) {
    if (err instanceof ReportsApiError) {
      throw err;
    }
    const message =
      err instanceof Error ? err.message : "Impossibile eliminare il rapportino dal server.";
    throw new ReportsApiError(message, 0);
  }
}

/**
 * Fetch the official PDF blob for a given report.
 */
export async function fetchReportPdfBlob(reportId: string, signal?: AbortSignal): Promise<Blob> {
  try {
    const res = await fetch(`/api/v1/reports/${encodeURIComponent(reportId)}/pdf`, {
      method: "GET",
      credentials: "include",
      headers: { Accept: "application/pdf" },
      signal,
    });

    if (!res.ok) {
      if (res.status === 404) {
        throw new ReportsApiError("Rapportino non trovato.", 404);
      }
      if (res.status >= 500) {
        throw new ReportsApiError("Errore interno durante la generazione del PDF.", res.status);
      }
      throw new ReportsApiError("Impossibile scaricare il PDF del rapportino.", res.status);
    }

    const blob = await res.blob();
    const contentType = blob.type.split(";")[0].trim().toLowerCase();
    const hasPdfSignature = (await blob.slice(0, 5).text()) === "%PDF-";
    if (
      blob.size < 8 ||
      (contentType !== "" && contentType !== "application/pdf") ||
      !hasPdfSignature
    ) {
      throw new ReportsApiError(
        "La risposta del server non contiene un documento PDF valido.",
        502,
      );
    }
    return blob;
  } catch (err: unknown) {
    if (signal?.aborted || err instanceof ReportsApiError) {
      throw err;
    }
    const message =
      err instanceof Error ? err.message : "Errore di connessione durante lo scaricamento del PDF.";
    throw new ReportsApiError(message, 0);
  }
}
