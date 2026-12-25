import { describe, expect, it, vi } from "vitest";
import { printPdfFrame } from "./pdfPreviewActions";

describe("printPdfFrame", () => {
  it("focuses and prints the existing preview frame", () => {
    const focus = vi.fn();
    const print = vi.fn();
    const frame = {
      contentWindow: { focus, print },
    } as unknown as HTMLIFrameElement;

    expect(printPdfFrame(frame)).toBe(true);
    expect(focus).toHaveBeenCalledOnce();
    expect(print).toHaveBeenCalledOnce();
  });

  it("does not throw when the preview frame has no content window", () => {
    expect(printPdfFrame(null)).toBe(false);
    expect(printPdfFrame({ contentWindow: null } as unknown as HTMLIFrameElement)).toBe(false);
  });
});
