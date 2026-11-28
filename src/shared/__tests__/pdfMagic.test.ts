import { assertPdfBytes, looksLikePdf, MAX_CLIENT_PDF_BYTES } from "../pdfMagic.js";

describe("looksLikePdf", () => {
  it("accepts a normal PDF header", () => {
    const bytes = new TextEncoder().encode("%PDF-1.7\n...");
    expect(looksLikePdf(bytes)).toBe(true);
  });

  it("accepts BOM + whitespace before %PDF", () => {
    const body = new TextEncoder().encode("%PDF-1.4");
    const bytes = new Uint8Array(3 + 2 + body.length);
    bytes.set([0xef, 0xbb, 0xbf, 0x20, 0x0a], 0);
    bytes.set(body, 5);
    expect(looksLikePdf(bytes)).toBe(true);
  });

  it("rejects non-PDF", () => {
    expect(looksLikePdf(new TextEncoder().encode("not a pdf"))).toBe(false);
    expect(looksLikePdf(new Uint8Array([0]))).toBe(false);
  });
});

describe("assertPdfBytes", () => {
  it("throws on oversized or invalid buffers", () => {
    expect(() => assertPdfBytes(new TextEncoder().encode("nope"))).toThrow(/look like a PDF/);
    const huge = new Uint8Array(MAX_CLIENT_PDF_BYTES + 1);
    huge.set(new TextEncoder().encode("%PDF-1.7"));
    expect(() => assertPdfBytes(huge)).toThrow(/too large/);
  });
});
