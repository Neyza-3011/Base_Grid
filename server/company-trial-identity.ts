import { ConflictError, ValidationError } from "./errors";
import type { CompanyRecord } from "./types";
import { createHash } from "crypto";

/**
 * Returns a privacy-preserving stable key for an Italian company VAT identity.
 * Formatting is normalized; this does not verify the VAT number against an external registry.
 */
export function createCompanyVatTrialGrantKey(vatNumber: string): string {
  if (typeof vatNumber !== "string") {
    throw new ValidationError("La Partita IVA deve essere una stringa.");
  }

  const normalizedVat = vatNumber.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  const vatDigits = normalizedVat.startsWith("IT") ? normalizedVat.slice(2) : normalizedVat;
  if (!/^[0-9]{11}$/.test(vatDigits)) {
    throw new ValidationError("Inserisci una Partita IVA italiana valida di 11 cifre.");
  }

  return "vat:" + createHash("sha256").update("basegrid:trial:vat:" + vatDigits).digest("hex");
}
/**
 * Enforces the one-time VAT claim at the persistence boundary as well as in the
 * service layer. This prevents concurrent onboarding requests from replacing a
 * VAT identity after another request has already claimed it.
 */
export function assertCompanyTrialVatIdentityImmutable(
  current: Pick<CompanyRecord, "trialGrantKey">,
  updates: Pick<Partial<CompanyRecord>, "trialGrantKey" | "vatNumber">,
): void {
  const currentGrantKey = current.trialGrantKey || "";
  if (!currentGrantKey.startsWith("vat:")) return;

  const conflict = () =>
    new ConflictError("La Partita IVA associata alla prova gratuita non può essere rimossa o modificata.");

  if (updates.trialGrantKey !== undefined && updates.trialGrantKey !== currentGrantKey) {
    throw conflict();
  }

  if (updates.vatNumber !== undefined) {
    let proposedGrantKey: string;
    try {
      proposedGrantKey = createCompanyVatTrialGrantKey(String(updates.vatNumber));
    } catch {
      throw conflict();
    }
    if (proposedGrantKey !== currentGrantKey) {
      throw conflict();
    }
  }
}
