import { describe, expect, it } from "vitest";
import { validatePdfBlob } from "./pdfBlobValidation";

describe("validatePdfBlob MIME type parameters", () => {
  it("accepts application/pdf with a MIME parameter", async () => {
    const blob = new Blob(["%PDF-1.7\nvalid document\n%%EOF\n"], {
      type: "application/pdf; charset=binary",
    });
    await expect(validatePdfBlob(blob)).resolves.toBeUndefined();
  });

  it("continues to reject a non-PDF MIME type with parameters", async () => {
    const blob = new Blob(["%PDF-1.7\nvalid document\n%%EOF\n"], {
      type: "text/html; charset=utf-8",
    });
    await expect(validatePdfBlob(blob)).rejects.toThrow(
      "Il server non ha restituito un PDF valido.",
    );
  });
});
