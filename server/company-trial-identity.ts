import { ValidationError } from "./errors";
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
