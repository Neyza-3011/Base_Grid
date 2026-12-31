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

  it("returns false when the browser blocks focusing or printing the preview", () => {
    const focus = vi.fn(() => {
      throw new DOMException("Blocked frame", "SecurityError");
    });
    const print = vi.fn();
    const frame = {
      contentWindow: { focus, print },
    } as unknown as HTMLIFrameElement;

    expect(printPdfFrame(frame)).toBe(false);
    expect(print).not.toHaveBeenCalled();
  });

  it("returns false when the browser print operation throws", () => {
    const focus = vi.fn();
    const print = vi.fn(() => {
      throw new Error("Printing is unavailable");
    });
    const frame = {
      contentWindow: { focus, print },
    } as unknown as HTMLIFrameElement;

    expect(printPdfFrame(frame)).toBe(false);
    expect(focus).toHaveBeenCalledOnce();
    expect(print).toHaveBeenCalledOnce();
  });

  it("returns false when the browser blocks focusing or printing the preview", () => {
    const focus = vi.fn(() => {
      throw new DOMException("Blocked frame", "SecurityError");
    });
    const print = vi.fn();
    const frame = {
      contentWindow: { focus, print },
    } as unknown as HTMLIFrameElement;

    expect(printPdfFrame(frame)).toBe(false);
    expect(print).not.toHaveBeenCalled();
  });

  it("returns false when the browser print operation throws", () => {
    const focus = vi.fn();
    const print = vi.fn(() => {
      throw new Error("Printing is unavailable");
    });
    const frame = {
      contentWindow: { focus, print },
    } as unknown as HTMLIFrameElement;

    expect(printPdfFrame(frame)).toBe(false);
    expect(focus).toHaveBeenCalledOnce();
    expect(print).toHaveBeenCalledOnce();
  });

});
