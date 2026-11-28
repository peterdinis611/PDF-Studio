import { GlobalWorkerOptions, getDocument, type PDFDocumentProxy } from "pdfjs-dist";
import { assertPdfBytes } from "../shared/pdfMagic.js";

/** Served from /public/js — copied during `build:assets`. */
export function configurePdfJsWorker(): void {
  GlobalWorkerOptions.workerSrc = "/public/js/pdf.worker.min.mjs";
}

configurePdfJsWorker();

/** Open a PDF with pdf.js. Caller must `destroy()` when finished. */
export async function openPdfJsDocument(bytes: Uint8Array): Promise<PDFDocumentProxy> {
  assertPdfBytes(bytes);
  // disableAutoFetch/Stream limit parser network side-effects from crafted PDFs.
  const loadingTask = getDocument({
    data: bytes.slice(),
    useSystemFonts: false,
    disableAutoFetch: true,
    disableStream: true,
  });
  return loadingTask.promise;
}
