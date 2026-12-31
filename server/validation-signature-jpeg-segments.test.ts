import { describe, expect, it } from "vitest";
import { validateSignatureBase64 } from "./validation";

function jpegDataUrl(bytes: number[]): string {
  return `data:image/jpeg;base64,${Buffer.from(bytes).toString("base64")}`;
}

function sof0(width: number, height: number): number[] {
  return [
    0xff, 0xc0,       // SOF0
    0x00, 0x0b,       // Segment length includes its two length bytes
    0x08,             // Sample precision
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x01, 0x01, 0x11, 0x00,
  ];
}

describe("JPEG signature marker parsing boundaries", () => {
  it("finds dimensions after an APP segment and repeated marker-prefix bytes", () => {
    const bytes = [
      0xff, 0xd8,                 // SOI
      0xff, 0xe0, 0x00, 0x04, 0x01, 0x02, // APP0 segment, length 4
      0xff, 0xff, ...sof0(1600, 1200),
      0xff, 0xd9,                 // EOI
    ];

    const result = validateSignatureBase64(jpegDataUrl(bytes));
    expect(result.valid).toBe(true);
    expect(result.status).toBe(200);
  });

  it.each([
    [0, 100],
    [100, 0],
  ])("rejects JPEG dimensions with a zero side (%s x %s)", (width, height) => {
    const result = validateSignatureBase64(jpegDataUrl([
      0xff, 0xd8,
      ...sof0(width, height),
      0xff, 0xd9,
    ]));
    expect(result.valid).toBe(false);
    expect(result.status).toBe(400);
  });

  it("rejects a start-of-frame segment shorter than its required fields", () => {
    const result = validateSignatureBase64(jpegDataUrl([
      0xff, 0xd8,
      0xff, 0xc0, 0x00, 0x05, 0x08, 0x00, 0x01, 0x00, 0x01,
    ]));
    expect(result.valid).toBe(false);
    expect(result.status).toBe(400);
  });
});
