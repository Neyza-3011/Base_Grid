export async function validatePdfBlob(blob: Blob): Promise<void> {
  const mimeType = blob.type.split(";")[0]?.trim().toLowerCase();
  if (blob.size < 8 || (mimeType && mimeType !== "application/pdf")) {
    throw new Error("Il server non ha restituito un PDF valido.");
  }

  if ((await blob.slice(0, 5).text()) !== "%PDF-") {
    throw new Error("La risposta del server non contiene un documento PDF valido.");
  }

  // A header alone does not detect a truncated transfer. The EOF marker must
  // be present near the end; allow the whitespace permitted after a PDF EOF.
  const tail = await blob.slice(Math.max(0, blob.size - 1024)).text();
  if (!/%%EOF\s*$/.test(tail)) {
    throw new Error("Il PDF ricevuto sembra incompleto o troncato.");
  }
}
