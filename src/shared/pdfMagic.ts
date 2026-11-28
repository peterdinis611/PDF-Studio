/** Client/server PDF sniff helpers — reject non-PDF before parser entry. */

/** Default max PDF size for browser import / OCR (bytes). */
export const MAX_CLIENT_PDF_BYTES = 25 * 1024 * 1024;

/** True when buffer starts with `%PDF` (after optional UTF-8 BOM / whitespace). */
export function looksLikePdf(bytes: Uint8Array): boolean {
  if (!bytes?.byteLength || bytes.byteLength < 5) return false;
  let i = 0;
  // UTF-8 BOM
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) i = 3;
  while (i < bytes.byteLength && i < 1024 && (bytes[i] === 0x20 || bytes[i] === 0x09 || bytes[i] === 0x0d || bytes[i] === 0x0a)) {
    i += 1;
  }
  if (i + 4 >= bytes.byteLength) return false;
  return (
    bytes[i] === 0x25 && // %
    bytes[i + 1] === 0x50 && // P
    bytes[i + 2] === 0x44 && // D
    bytes[i + 3] === 0x46 // F
  );
}

export function assertPdfBytes(bytes: Uint8Array, maxBytes = MAX_CLIENT_PDF_BYTES): void {
  if (bytes.byteLength > maxBytes) {
    throw new Error(`PDF is too large (max ${Math.floor(maxBytes / (1024 * 1024))} MB)`);
  }
  if (!looksLikePdf(bytes)) {
    throw new Error("File does not look like a PDF");
  }
}
