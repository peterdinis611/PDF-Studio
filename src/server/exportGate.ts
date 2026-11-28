/** Limits concurrent PDF exports and enforces a wall-clock timeout. */

const MAX_CONCURRENT = Math.max(1, Number(process.env.EXPORT_MAX_CONCURRENT) || 1);
const EXPORT_TIMEOUT_MS = Number(process.env.EXPORT_TIMEOUT_MS) || 45_000;

let inFlight = 0;
const waitQueue: Array<() => void> = [];

function acquire(): Promise<void> {
  if (inFlight < MAX_CONCURRENT) {
    inFlight += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    waitQueue.push(() => {
      inFlight += 1;
      resolve();
    });
  });
}

function release(): void {
  inFlight = Math.max(0, inFlight - 1);
  const next = waitQueue.shift();
  if (next) next();
}

export async function withExportGate<T>(fn: () => Promise<T>): Promise<T> {
  await acquire();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      fn(),
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("Export timed out")), EXPORT_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
    release();
  }
}

/** Shared export payload caps (CPU / RAM guardrails). */
export const EXPORT_LIMITS = {
  maxPages: Number(process.env.EXPORT_MAX_PAGES) || 100,
  maxElements: Number(process.env.EXPORT_MAX_ELEMENTS) || 2_000,
  /** Max base64 length for importedPdfData (~15 MB binary). */
  maxImportedPdfChars: Number(process.env.EXPORT_MAX_IMPORTED_B64) || 20_000_000,
  bodyLimit: process.env.EXPORT_BODY_LIMIT?.trim() || "20mb",
};
