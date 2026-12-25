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

async function readErrorMessage(response: Response, fallback: string): Promise<string> {
  const body: unknown = await response.json().catch(() => null);
  if (typeof body !== "object" || body === null) return fallback;
  const detail = (body as { detail?: unknown }).detail;
  return typeof detail === "string" && detail.trim() ? detail : fallback;
}

export async function fetchTeamMembers(): Promise<TeamMember[]> {
  const res = await fetch("/api/v1/users/team", {
    headers: appendCsrfHeaders({ Accept: "application/json" }),
    credentials: "include",
  });
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, "Impossibile caricare il team."));
  }
  return res.json();
}

export async function createTeamMember(data: CreateTeamMemberInput): Promise<InviteResponse> {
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
  return res.json();
}

export async function updateTeamMember(
  id: string,
  data: UpdateTeamMemberInput,
): Promise<TeamMember> {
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
  return res.json();
}

export async function activateTeamMember(id: string): Promise<TeamMember> {
  const res = await fetch(`/api/v1/users/team/${encodeURIComponent(id)}/activate`, {
    method: "POST",
    headers: appendCsrfHeaders({ Accept: "application/json" }),
    credentials: "include",
  });
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, "Impossibile attivare il membro."));
  }
  return res.json();
}

export async function deactivateTeamMember(id: string): Promise<TeamMember> {
  const res = await fetch(`/api/v1/users/team/${encodeURIComponent(id)}/deactivate`, {
    method: "POST",
    headers: appendCsrfHeaders({ Accept: "application/json" }),
    credentials: "include",
  });
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, "Impossibile disattivare il membro."));
  }
  return res.json();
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
  return res.json();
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
  return res.json();
}
