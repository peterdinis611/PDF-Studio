import { PDFDocument } from "pdf-lib";
import path from "node:path";
import { PAGE_SIZES, type PageSize, type PdfDocument, type PdfPage } from "../../shared/types.js";
import { randomUUID } from "node:crypto";
import { uploadsRoot } from "../session.js";

function closestPageSize(width: number, height: number): PageSize {
  let best: PageSize = "a4";
  let bestScore = Infinity;
  for (const [key, size] of Object.entries(PAGE_SIZES) as [
    PageSize,
    (typeof PAGE_SIZES)[PageSize],
  ][]) {
    const score = Math.abs(size.width - width) + Math.abs(size.height - height);
    if (score < bestScore) {
      bestScore = score;
      best = key;
    }
  }
  return best;
}

/**
 * Resolve a path under the ephemeral OS temp uploads root.
 * When `sessionId` is set, the path must live under that session only (IDOR guard).
 */
export function resolveUploadPath(src: string, sessionId?: string): string | null {
  if (!src.startsWith("/uploads/")) return null;
  const relative = src.replace(/^\/uploads\//, "");
  if (!relative || relative.includes("..") || path.isAbsolute(relative)) return null;
  if (sessionId) {
    const prefix = `sessions/${sessionId}/`;
    if (!relative.startsWith(prefix)) return null;
  }
  const resolved = path.resolve(uploadsRoot, relative);
  if (!resolved.startsWith(uploadsRoot + path.sep) && resolved !== uploadsRoot) return null;
  return resolved;
}

function base64ToBytes(data: string): Uint8Array {
  const cleaned = data.includes(",") ? data.split(",").pop()! : data;
  return Uint8Array.from(Buffer.from(cleaned, "base64"));
}

/** Build a studio document from PDF bytes (used in tests / optional server paths). */
export async function importPdfFromBytes(
  bytes: Uint8Array,
  originalName: string,
): Promise<PdfDocument> {
  const src = await PDFDocument.load(bytes, { ignoreEncryption: false });
  const pageCount = src.getPageCount();
  const first = src.getPage(0);
  const { width, height } = first.getSize();
  const pageSize = closestPageSize(width, height);

  const pages: PdfPage[] = [];
  for (let i = 0; i < pageCount; i++) {
    pages.push({
      id: randomUUID(),
      elements: [],
      applyMaster: false,
      sourcePageIndex: i,
    });
  }

  const name = originalName.replace(/\.pdf$/i, "") || "Imported PDF";

  return {
    id: randomUUID(),
    name,
    pageSize,
    pageBackground: "#ffffff",
    showGrid: false,
    pages,
    updatedAt: new Date().toISOString(),
    guides: [],
    comments: [],
    importedPdf: { pageCount, name: originalName, ephemeral: true },
  };
}

export { base64ToBytes };
