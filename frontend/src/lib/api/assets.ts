import { appendCsrfHeaders } from "../auth";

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

export type AssetStatus = "operativo" | "manutenzione" | "fuori_servizio" | "dismesso";

export interface Asset {
  id: string;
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

export interface CreateAssetPayload {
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

export type UpdateAssetPayload = Partial<CreateAssetPayload>;

export class AssetsApiError extends Error {
  public status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "AssetsApiError";
    this.status = status;
    Object.setPrototypeOf(this, AssetsApiError.prototype);
  }
}

function validateAssetId(id: unknown): asserts id is string {
  if (typeof id !== "string" || id.trim().length === 0 || id.length > 100) {
    throw new AssetsApiError("Identificativo impianto non valido.", 400);
  }
}

async function parseResponseOrThrow<T>(res: Response): Promise<T> {
  if (res.ok) {
    try {
      return (await res.json()) as T;
    } catch {
      throw new AssetsApiError("Risposta non valida dal server degli impianti.", 502);
    }
  }

  let errorMessage = "Errore durante la richiesta.";
  try {
    const errorData = await res.json();
    if (errorData && typeof errorData.detail === "string") {
      errorMessage = errorData.detail;
    } else if (errorData && typeof errorData.message === "string") {
      errorMessage = errorData.message;
    }
  } catch {
    // Non-JSON or empty response body
  }

  if (res.status === 401 && errorMessage === "Errore durante la richiesta.") {
    errorMessage = "Non autenticato o sessione scaduta.";
  } else if (res.status === 403 && errorMessage === "Errore durante la richiesta.") {
    errorMessage = "Accesso non autorizzato.";
  } else if (res.status === 404 && errorMessage === "Errore durante la richiesta.") {
    errorMessage = "Impianto/Asset non trovato o non accessibile.";
  } else if (res.status >= 500 && errorMessage === "Errore durante la richiesta.") {
    errorMessage = "Errore interno del server.";
  }

  throw new AssetsApiError(errorMessage, res.status);
}

function hasValidAssetId(value: unknown): value is { id: string } {
  if (typeof value !== "object" || value === null) return false;
  const asset = value as Record<string, unknown>;
  return (
    typeof asset.id === "string" &&
    asset.id.trim().length > 0 &&
    typeof asset.customerId === "string" &&
    asset.customerId.trim().length > 0 &&
    typeof asset.locationId === "string" &&
    asset.locationId.trim().length > 0 &&
    typeof asset.assetType === "string" &&
    ASSET_TYPES.includes(asset.assetType as AssetType) &&
    typeof asset.name === "string" &&
    asset.name.trim().length > 0 &&
    typeof asset.status === "string" &&
    ASSET_STATUSES.includes(asset.status as AssetStatus) &&
    typeof asset.isActive === "boolean" &&
    typeof asset.createdAt === "string" &&
    Number.isFinite(Date.parse(asset.createdAt)) &&
    typeof asset.updatedAt === "string" &&
    Number.isFinite(Date.parse(asset.updatedAt)) &&
    ["manufacturer", "model", "serialNumber", "notes"].every(
      (key) => asset[key] === undefined || typeof asset[key] === "string",
    ) &&
    ["installationDate", "warrantyEndDate"].every(
      (key) =>
        asset[key] === undefined ||
        (typeof asset[key] === "string" &&
          (asset[key] === "" || Number.isFinite(Date.parse(asset[key] as string)))),
    )
  );
}

async function parseAssetResponse(res: Response): Promise<Asset> {
  const payload = await parseResponseOrThrow<unknown>(res);
  if (!hasValidAssetId(payload)) {
    throw new AssetsApiError("Risposta non valida dal server degli asset.", 502);
  }
  return payload as Asset;
}

async function parseAssetsListResponse(res: Response): Promise<Asset[]> {
  const payload = await parseResponseOrThrow<unknown>(res);
  if (!Array.isArray(payload) || !payload.every(hasValidAssetId)) {
    throw new AssetsApiError("Risposta non valida dal server degli asset.", 502);
  }
  return payload as Asset[];
}

const ASSET_TYPES: readonly AssetType[] = [
  "quadro",
  "fotovoltaico",
  "inverter",
  "batteria",
  "wallbox",
  "climatizzazione",
  "automazione",
  "allarme",
  "rete_cablaggio",
  "altro",
];
const ASSET_STATUSES: readonly AssetStatus[] = [
  "operativo",
  "manutenzione",
  "fuori_servizio",
  "dismesso",
];

export interface FetchAssetsFilters {
  search?: string;
  customerId?: string;
  locationId?: string;
  assetType?: AssetType | string;
  status?: AssetStatus | string;
  activeOnly?: boolean;
  limit?: number;
}

export async function fetchAssets(filters?: FetchAssetsFilters): Promise<Asset[]> {
  if (filters?.search !== undefined && typeof filters.search !== "string") {
    throw new AssetsApiError("Il filtro di ricerca deve essere testo.", 400);
  }
  if (filters?.search !== undefined && filters.search.length > 255) {
    throw new AssetsApiError("Il filtro di ricerca non può superare 255 caratteri.", 400);
  }
  if (
    [filters?.customerId, filters?.locationId].some(
      (value) => value !== undefined && typeof value !== "string",
    )
  ) {
    throw new AssetsApiError("Gli identificativi dei filtri devono essere stringhe.", 400);
  }
  if (filters?.activeOnly !== undefined && typeof filters.activeOnly !== "boolean") {
    throw new AssetsApiError("Il filtro activeOnly deve essere booleano.", 400);
  }
  if (filters?.limit !== undefined && (!Number.isSafeInteger(filters.limit) || filters.limit < 1)) {
    throw new AssetsApiError("Parametro limit non valido: usare un intero positivo.", 400);
  }
  if (
    [filters?.customerId, filters?.locationId].some(
      (value) => value !== undefined && value.length > 100,
    )
  ) {
    throw new AssetsApiError(
      "Gli identificativi dei filtri non possono superare 100 caratteri.",
      400,
    );
  }

  if (filters?.assetType && !ASSET_TYPES.includes(filters.assetType as AssetType)) {
    throw new AssetsApiError("Tipo impianto non valido.", 400);
  }
  if (filters?.status && !ASSET_STATUSES.includes(filters.status as AssetStatus)) {
    throw new AssetsApiError("Stato impianto non valido.", 400);
  }

  const query = new URLSearchParams();
  if (filters?.search) query.append("search", filters.search);
  if (filters?.customerId) query.append("customerId", filters.customerId);
  if (filters?.locationId) query.append("locationId", filters.locationId);
  if (filters?.assetType) query.append("assetType", filters.assetType);
  if (filters?.status) query.append("status", filters.status);
  if (filters?.activeOnly !== undefined) query.append("activeOnly", String(filters.activeOnly));
  if (filters?.limit !== undefined) query.append("limit", String(filters.limit));

  const res = await fetch(`/api/v1/assets?${query.toString()}`, {
    method: "GET",
    credentials: "include",
    headers: appendCsrfHeaders({ Accept: "application/json" }),
  });
  return parseAssetsListResponse(res);
}

export async function fetchAsset(id: string): Promise<Asset> {
  validateAssetId(id);
  const res = await fetch(`/api/v1/assets/${encodeURIComponent(id)}`, {
    method: "GET",
    credentials: "include",
    headers: appendCsrfHeaders({ Accept: "application/json" }),
  });
  return parseAssetResponse(res);
}

export async function createAsset(payload: CreateAssetPayload): Promise<Asset> {
  const res = await fetch("/api/v1/assets", {
    method: "POST",
    credentials: "include",
    headers: appendCsrfHeaders({
      "Content-Type": "application/json",
      Accept: "application/json",
    }),
    body: JSON.stringify(payload),
  });
  return parseAssetResponse(res);
}

export async function updateAsset(id: string, payload: UpdateAssetPayload): Promise<Asset> {
  validateAssetId(id);
  const res = await fetch(`/api/v1/assets/${encodeURIComponent(id)}`, {
    method: "PUT",
    credentials: "include",
    headers: appendCsrfHeaders({
      "Content-Type": "application/json",
      Accept: "application/json",
    }),
    body: JSON.stringify(payload),
  });
  return parseAssetResponse(res);
}

export async function archiveAsset(id: string): Promise<Asset> {
  validateAssetId(id);
  const res = await fetch(`/api/v1/assets/${encodeURIComponent(id)}/archive`, {
    method: "POST",
    credentials: "include",
    headers: appendCsrfHeaders({ Accept: "application/json" }),
  });
  return parseAssetResponse(res);
}

export async function reactivateAsset(id: string): Promise<Asset> {
  validateAssetId(id);
  const res = await fetch(`/api/v1/assets/${encodeURIComponent(id)}/reactivate`, {
    method: "POST",
    credentials: "include",
    headers: appendCsrfHeaders({ Accept: "application/json" }),
  });
  return parseAssetResponse(res);
}
