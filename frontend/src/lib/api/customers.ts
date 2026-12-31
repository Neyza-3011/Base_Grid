import { appendCsrfHeaders } from "../auth";

export interface Customer {
  id: string;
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

export interface Location {
  id: string;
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

export interface CreateCustomerPayload {
  displayName: string;
  legalName?: string;
  vatNumber?: string;
  taxCode?: string;
  email?: string;
  phoneNumber?: string;
  pec?: string;
  notes?: string;
}

export type UpdateCustomerPayload = Partial<CreateCustomerPayload>;

export interface CreateLocationPayload {
  name: string;
  address: string;
  city: string;
  province?: string;
  postalCode?: string;
  notes?: string;
}

export type UpdateLocationPayload = Partial<CreateLocationPayload>;

export class CustomersApiError extends Error {
  public status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "CustomersApiError";
    this.status = status;
    Object.setPrototypeOf(this, CustomersApiError.prototype);
  }
}

function hasValidEntityId(value: unknown): value is { id: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof (value as { id?: unknown }).id === "string" &&
    (value as { id: string }).id.trim().length > 0 &&
    (!("displayName" in value) ||
      (typeof (value as { displayName?: unknown }).displayName === "string" &&
        (value as { displayName: string }).displayName.trim().length > 0)) &&
    (!("customerId" in value) ||
      (typeof (value as { customerId?: unknown }).customerId === "string" &&
        (value as { customerId: string }).customerId.trim().length > 0)) &&
    (!("isActive" in value) || typeof (value as { isActive?: unknown }).isActive === "boolean") &&
    (!("createdAt" in value) ||
      (typeof (value as { createdAt?: unknown }).createdAt === "string" &&
        Number.isFinite(Date.parse((value as { createdAt: string }).createdAt)))) &&
    (!("updatedAt" in value) ||
      (typeof (value as { updatedAt?: unknown }).updatedAt === "string" &&
        Number.isFinite(Date.parse((value as { updatedAt: string }).updatedAt))))
  );
}

function hasValidCustomer(value: unknown): value is Customer {
  if (!hasValidEntityId(value)) return false;
  const customer = value as Record<string, unknown>;
  return (
    typeof customer.displayName === "string" &&
    customer.displayName.trim().length > 0 &&
    typeof customer.isActive === "boolean" &&
    typeof customer.createdAt === "string" &&
    Number.isFinite(Date.parse(customer.createdAt)) &&
    typeof customer.updatedAt === "string" &&
    Number.isFinite(Date.parse(customer.updatedAt)) &&
    ["legalName", "vatNumber", "taxCode", "email", "phoneNumber", "pec", "notes"].every(
      (key) => customer[key] === undefined || typeof customer[key] === "string",
    )
  );
}

function hasValidLocation(value: unknown): value is Location {
  if (!hasValidEntityId(value)) return false;
  const location = value as Record<string, unknown>;
  return (
    typeof location.customerId === "string" &&
    location.customerId.trim().length > 0 &&
    typeof location.name === "string" &&
    location.name.trim().length > 0 &&
    typeof location.address === "string" &&
    location.address.trim().length > 0 &&
    typeof location.city === "string" &&
    location.city.trim().length > 0 &&
    typeof location.isActive === "boolean" &&
    typeof location.createdAt === "string" &&
    Number.isFinite(Date.parse(location.createdAt)) &&
    typeof location.updatedAt === "string" &&
    Number.isFinite(Date.parse(location.updatedAt)) &&
    ["province", "postalCode", "notes"].every(
      (key) => location[key] === undefined || typeof location[key] === "string",
    )
  );
}

async function parseEntityResponse<T>(
  res: Response,
  validator: (value: unknown) => value is T,
): Promise<T> {
  const payload = await parseResponseOrThrow<unknown>(res);
  if (!validator(payload)) {
    throw new CustomersApiError("Risposta non valida dal server di clienti e sedi.", 502);
  }
  return payload as T;
}

async function parseEntityListResponse<T>(
  res: Response,
  validator: (value: unknown) => value is T,
): Promise<T[]> {
  const payload = await parseResponseOrThrow<unknown>(res);
  if (!Array.isArray(payload) || !payload.every(validator)) {
    throw new CustomersApiError("Risposta non valida dal server di clienti e sedi.", 502);
  }
  return payload as T[];
}

function validateCustomerSearch(search: unknown): asserts search is string | undefined {
  if (search !== undefined && (typeof search !== "string" || search.length > 255)) {
    throw new CustomersApiError(
      "Il filtro di ricerca deve essere testo di massimo 255 caratteri.",
      400,
    );
  }
}

function validateActiveOnly(activeOnly: unknown): asserts activeOnly is boolean {
  if (typeof activeOnly !== "boolean") {
    throw new CustomersApiError("Il filtro activeOnly deve essere booleano.", 400);
  }
}

function validateCustomerId(customerId: unknown): asserts customerId is string {
  if (typeof customerId !== "string" || !customerId.trim() || customerId.length > 100) {
    throw new CustomersApiError("Identificativo cliente non valido.", 400);
  }
}

async function parseResponseOrThrow<T>(res: Response): Promise<T> {
  if (res.ok) {
    try {
      return (await res.json()) as T;
    } catch {
      throw new CustomersApiError("Risposta non valida dal server di clienti e sedi.", 502);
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
    errorMessage = "Risorsa non trovata o non accessibile.";
  } else if (res.status >= 500 && errorMessage === "Errore durante la richiesta.") {
    errorMessage = "Errore interno del server.";
  }

  throw new CustomersApiError(errorMessage, res.status);
}

export async function fetchCustomers(
  searchOrOptions?: string | { search?: string; activeOnly?: boolean },
  activeOnlyParam = true,
): Promise<Customer[]> {
  let search: string | undefined;
  let activeOnly = activeOnlyParam;
  if (typeof searchOrOptions === "object" && searchOrOptions !== null) {
    search = searchOrOptions.search;
    if (searchOrOptions.activeOnly !== undefined) {
      activeOnly = searchOrOptions.activeOnly;
    }
  } else {
    search = searchOrOptions;
  }
  validateCustomerSearch(search);
  validateActiveOnly(activeOnly);
  const query = new URLSearchParams();
  if (search) query.append("search", search);
  query.append("activeOnly", String(activeOnly));

  const res = await fetch(`/api/v1/customers?${query.toString()}`, {
    method: "GET",
    credentials: "include",
    headers: appendCsrfHeaders({ Accept: "application/json" }),
  });
  return parseEntityListResponse<Customer>(res, hasValidCustomer);
}

export async function fetchCustomer(id: string): Promise<Customer> {
  const res = await fetch(`/api/v1/customers/${encodeURIComponent(id)}`, {
    method: "GET",
    credentials: "include",
    headers: appendCsrfHeaders({ Accept: "application/json" }),
  });
  return parseEntityResponse<Customer>(res, hasValidCustomer);
}

export async function createCustomer(payload: CreateCustomerPayload): Promise<Customer> {
  const res = await fetch(`/api/v1/customers`, {
    method: "POST",
    credentials: "include",
    headers: appendCsrfHeaders({
      "Content-Type": "application/json",
      Accept: "application/json",
    }),
    body: JSON.stringify(payload),
  });
  return parseEntityResponse<Customer>(res, hasValidCustomer);
}

export async function updateCustomer(
  id: string,
  payload: UpdateCustomerPayload,
): Promise<Customer> {
  const res = await fetch(`/api/v1/customers/${encodeURIComponent(id)}`, {
    method: "PUT",
    credentials: "include",
    headers: appendCsrfHeaders({
      "Content-Type": "application/json",
      Accept: "application/json",
    }),
    body: JSON.stringify(payload),
  });
  return parseEntityResponse<Customer>(res, hasValidCustomer);
}

export async function archiveCustomer(id: string): Promise<Customer> {
  const res = await fetch(`/api/v1/customers/${encodeURIComponent(id)}/archive`, {
    method: "POST",
    credentials: "include",
    headers: appendCsrfHeaders({
      Accept: "application/json",
    }),
  });
  return parseEntityResponse<Customer>(res, hasValidCustomer);
}

export async function reactivateCustomer(id: string): Promise<Customer> {
  const res = await fetch(`/api/v1/customers/${encodeURIComponent(id)}/reactivate`, {
    method: "POST",
    credentials: "include",
    headers: appendCsrfHeaders({
      Accept: "application/json",
    }),
  });
  return parseEntityResponse<Customer>(res, hasValidCustomer);
}

export async function fetchLocations(
  customerId: string,
  searchOrOptions?: string | { search?: string; activeOnly?: boolean },
  activeOnlyParam = true,
): Promise<Location[]> {
  validateCustomerId(customerId);
  let search: string | undefined;
  let activeOnly = activeOnlyParam;
  if (typeof searchOrOptions === "object" && searchOrOptions !== null) {
    search = searchOrOptions.search;
    if (searchOrOptions.activeOnly !== undefined) {
      activeOnly = searchOrOptions.activeOnly;
    }
  } else {
    search = searchOrOptions;
  }
  validateCustomerSearch(search);
  validateActiveOnly(activeOnly);
  const query = new URLSearchParams();
  if (search) query.append("search", search);
  query.append("activeOnly", String(activeOnly));

  const res = await fetch(
    `/api/v1/customers/${encodeURIComponent(customerId)}/locations?${query.toString()}`,
    {
      method: "GET",
      credentials: "include",
      headers: appendCsrfHeaders({ Accept: "application/json" }),
    },
  );
  return parseEntityListResponse<Location>(res, hasValidLocation);
}

export async function fetchLocation(id: string): Promise<Location> {
  const res = await fetch(`/api/v1/locations/${encodeURIComponent(id)}`, {
    method: "GET",
    credentials: "include",
    headers: appendCsrfHeaders({ Accept: "application/json" }),
  });
  return parseEntityResponse<Location>(res, hasValidLocation);
}

export async function createLocation(
  customerId: string,
  payload: CreateLocationPayload,
): Promise<Location> {
  const res = await fetch(`/api/v1/customers/${encodeURIComponent(customerId)}/locations`, {
    method: "POST",
    credentials: "include",
    headers: appendCsrfHeaders({
      "Content-Type": "application/json",
      Accept: "application/json",
    }),
    body: JSON.stringify(payload),
  });
  return parseEntityResponse<Location>(res, hasValidLocation);
}

export async function updateLocation(
  id: string,
  payload: UpdateLocationPayload,
): Promise<Location> {
  const res = await fetch(`/api/v1/locations/${encodeURIComponent(id)}`, {
    method: "PUT",
    credentials: "include",
    headers: appendCsrfHeaders({
      "Content-Type": "application/json",
      Accept: "application/json",
    }),
    body: JSON.stringify(payload),
  });
  return parseEntityResponse<Location>(res, hasValidLocation);
}

export async function archiveLocation(id: string): Promise<Location> {
  const res = await fetch(`/api/v1/locations/${encodeURIComponent(id)}/archive`, {
    method: "POST",
    credentials: "include",
    headers: appendCsrfHeaders({
      Accept: "application/json",
    }),
  });
  return parseEntityResponse<Location>(res, hasValidLocation);
}

export async function reactivateLocation(id: string): Promise<Location> {
  const res = await fetch(`/api/v1/locations/${encodeURIComponent(id)}/reactivate`, {
    method: "POST",
    credentials: "include",
    headers: appendCsrfHeaders({
      Accept: "application/json",
    }),
  });
  return parseEntityResponse<Location>(res, hasValidLocation);
}
