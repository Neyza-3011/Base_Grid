import { appendCsrfHeaders, UserRole } from "../auth";

export interface TeamMember {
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

export interface CreateTeamMemberInput {
  email: string;
  fullName: string;
  role: UserRole;
  phoneNumber?: string;
}

export interface UpdateTeamMemberInput {
  fullName?: string;
  role?: UserRole;
  phoneNumber?: string;
}

export interface InviteResponse {
  member: TeamMember;
  inviteToken: string;
}

const TEAM_MEMBER_ROLES: readonly UserRole[] = [
  "owner",
  "admin",
  "responsabile_tecnico",
  "dispatcher",
  "technician",
  "amministrazione",
  "commerciale",
];

function isTeamMember(value: unknown): value is TeamMember {
  if (typeof value !== "object" || value === null) return false;
  const member = value as Record<string, unknown>;
  return (
    typeof member.id === "string" &&
    member.id.trim().length > 0 &&
    typeof member.fullName === "string" &&
    member.fullName.trim().length > 0 &&
    typeof member.email === "string" &&
    member.email.trim().length > 0 &&
    TEAM_MEMBER_ROLES.includes(member.role as UserRole) &&
    typeof member.phoneNumber === "string" &&
    typeof member.isActive === "boolean" &&
    typeof member.provider === "string" &&
    typeof member.emailConfirmed === "boolean" &&
    typeof member.createdAt === "string" &&
    Number.isFinite(Date.parse(member.createdAt))
  );
}

async function parseSuccessfulJson<T>(
  response: Response,
  validate: (value: unknown) => value is T,
  fallback: string,
): Promise<T> {
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error(fallback);
  }
  if (!validate(payload)) throw new Error(fallback);
  return payload;
}

async function readErrorMessage(response: Response, fallback: string): Promise<string> {
  const body: unknown = await response.json().catch(() => null);
  if (typeof body !== "object" || body === null) return fallback;
  const detail = (body as { detail?: unknown }).detail;
  return typeof detail === "string" && detail.trim() ? detail : fallback;
}

function validateTeamMemberId(id: unknown): asserts id is string {
  if (typeof id !== "string" || !id.trim() || id.length > 100) {
    throw new Error("Identificativo membro del team non valido.");
  }
}

function validateCreateTeamMemberInput(data: CreateTeamMemberInput): void {
  if (
    !data ||
    typeof data !== "object" ||
    typeof data.email !== "string" ||
    !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(data.email.trim()) ||
    typeof data.fullName !== "string" ||
    !data.fullName.trim() ||
    !TEAM_MEMBER_ROLES.includes(data.role) ||
    (data.phoneNumber !== undefined &&
      (typeof data.phoneNumber !== "string" || data.phoneNumber.length > 50))
  ) {
    throw new Error("Dati del membro del team non validi.");
  }
}

function validateUpdateTeamMemberInput(data: UpdateTeamMemberInput): void {
  if (
    !data ||
    typeof data !== "object" ||
    (data.fullName !== undefined &&
      (typeof data.fullName !== "string" || !data.fullName.trim())) ||
    (data.role !== undefined && !TEAM_MEMBER_ROLES.includes(data.role)) ||
    (data.phoneNumber !== undefined &&
      (typeof data.phoneNumber !== "string" || data.phoneNumber.length > 50))
  ) {
    throw new Error("Dati di aggiornamento del membro non validi.");
  }
}

export async function fetchTeamMembers(): Promise<TeamMember[]> {
  const res = await fetch("/api/v1/users/team", {
    headers: appendCsrfHeaders({ Accept: "application/json" }),
    credentials: "include",
  });
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, "Impossibile caricare il team."));
  }
  return parseSuccessfulJson(
    res,
    (value): value is TeamMember[] => Array.isArray(value) && value.every(isTeamMember),
    "Risposta non valida dal server del team.",
  );
}

export async function createTeamMember(data: CreateTeamMemberInput): Promise<InviteResponse> {
  validateCreateTeamMemberInput(data);
  const res = await fetch("/api/v1/users/team", {
    method: "POST",
    headers: appendCsrfHeaders({
      "Content-Type": "application/json",
      Accept: "application/json",
    }),
    credentials: "include",
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, "Impossibile creare il membro del team."));
  }
  return parseSuccessfulJson(
    res,
    (value): value is InviteResponse =>
      typeof value === "object" &&
      value !== null &&
      "member" in value &&
      isTeamMember((value as { member: unknown }).member) &&
      "inviteToken" in value &&
      typeof (value as { inviteToken: unknown }).inviteToken === "string" &&
      (value as { inviteToken: string }).inviteToken.trim().length > 0,
    "Risposta non valida durante la creazione dell'invito.",
  );
}

export async function updateTeamMember(
  id: string,
  data: UpdateTeamMemberInput,
): Promise<TeamMember> {
  validateTeamMemberId(id);
  validateUpdateTeamMemberInput(data);
  const res = await fetch(`/api/v1/users/team/${encodeURIComponent(id)}`, {
    method: "PUT",
    headers: appendCsrfHeaders({
      "Content-Type": "application/json",
      Accept: "application/json",
    }),
    credentials: "include",
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, "Impossibile aggiornare il membro del team."));
  }
  return parseSuccessfulJson(res, isTeamMember, "Risposta non valida dal server del team.");
}

export async function activateTeamMember(id: string): Promise<TeamMember> {
  validateTeamMemberId(id);
  const res = await fetch(`/api/v1/users/team/${encodeURIComponent(id)}/activate`, {
    method: "POST",
    headers: appendCsrfHeaders({ Accept: "application/json" }),
    credentials: "include",
  });
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, "Impossibile attivare il membro."));
  }
  return parseSuccessfulJson(res, isTeamMember, "Risposta non valida dal server del team.");
}

export async function deactivateTeamMember(id: string): Promise<TeamMember> {
  validateTeamMemberId(id);
  const res = await fetch(`/api/v1/users/team/${encodeURIComponent(id)}/deactivate`, {
    method: "POST",
    headers: appendCsrfHeaders({ Accept: "application/json" }),
    credentials: "include",
  });
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, "Impossibile disattivare il membro."));
  }
  return parseSuccessfulJson(res, isTeamMember, "Risposta non valida dal server del team.");
}

export interface InviteInfo {
  valid: boolean;
  email: string;
  fullName: string;
  role: UserRole;
  companyName: string;
  expiresAt: string;
}

export async function fetchInviteInfo(token: string): Promise<InviteInfo> {
  const res = await fetch(`/api/v1/auth/invite?token=${encodeURIComponent(token)}`, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, "Invito non valido o scaduto."));
  }
  return parseSuccessfulJson(
    res,
    (value): value is InviteInfo =>
      typeof value === "object" &&
      value !== null &&
      "valid" in value &&
      typeof (value as { valid: unknown }).valid === "boolean" &&
      "email" in value &&
      typeof (value as { email: unknown }).email === "string" &&
      "fullName" in value &&
      typeof (value as { fullName: unknown }).fullName === "string" &&
      "role" in value &&
      TEAM_MEMBER_ROLES.includes((value as { role: UserRole }).role) &&
      "companyName" in value &&
      typeof (value as { companyName: unknown }).companyName === "string" &&
      (value as { email: string }).email.trim().length > 0 &&
      (value as { fullName: string }).fullName.trim().length > 0 &&
      (value as { companyName: string }).companyName.trim().length > 0 &&
      "expiresAt" in value &&
      typeof (value as { expiresAt: unknown }).expiresAt === "string" &&
      Number.isFinite(Date.parse((value as { expiresAt: string }).expiresAt)),
    "Risposta non valida per l'invito.",
  );
}

export async function acceptInvite(
  token: string,
  password: string,
): Promise<{ success: boolean; message: string }> {
  const res = await fetch("/api/v1/auth/accept-invite", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({ token, password }),
  });
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, "Impossibile accettare l'invito."));
  }
  return parseSuccessfulJson(
    res,
    (value): value is { success: boolean; message: string } =>
      typeof value === "object" &&
      value !== null &&
      "success" in value &&
      typeof (value as { success: unknown }).success === "boolean" &&
      "message" in value &&
      typeof (value as { message: unknown }).message === "string",
    "Risposta non valida durante l'accettazione dell'invito.",
  );
}
