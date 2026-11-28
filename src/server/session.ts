import type { Request, Response, NextFunction } from "express";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { SESSION_COOKIE, SESSION_HEADER, isValidSessionId } from "../shared/session.js";

/** Ephemeral storage — never lives in the project / deploy bundle. */
export const uploadsRoot = path.join(os.tmpdir(), "pdf-studio-uploads");

/** Session folders older than this are deleted on startup / periodic prune. */
const UPLOAD_TTL_MS = 24 * 60 * 60 * 1000;
const COOKIE_MAX_AGE_S = 24 * 60 * 60;

declare global {
  namespace Express {
    interface Request {
      sessionId: string;
    }
  }
}

function parseCookie(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

function wantsSecureCookie(req: Request): boolean {
  if (process.env.NODE_ENV === "production") return true;
  const proto = (req.get("x-forwarded-proto") || req.protocol || "").split(",")[0].trim();
  return proto === "https";
}

export function buildSessionCookie(sessionId: string, req: Request): string {
  const parts = [
    `${SESSION_COOKIE}=${sessionId}`,
    "Path=/",
    "SameSite=Lax",
    "HttpOnly",
    `Max-Age=${COOKIE_MAX_AGE_S}`,
  ];
  if (wantsSecureCookie(req)) parts.push("Secure");
  return parts.join("; ");
}

export function sessionUploadsDir(sessionId: string): string {
  return path.join(uploadsRoot, "sessions", sessionId);
}

export function sessionFontsDir(sessionId: string): string {
  return path.join(sessionUploadsDir(sessionId), "fonts");
}

export function ensureSessionDirs(sessionId: string): { uploads: string; fonts: string } {
  const uploads = sessionUploadsDir(sessionId);
  const fonts = sessionFontsDir(sessionId);
  fs.mkdirSync(fonts, { recursive: true });
  return { uploads, fonts };
}

export function sessionPublicUrl(
  sessionId: string,
  filename: string,
  kind: "file" | "font" = "file",
): string {
  if (kind === "font") return `/uploads/sessions/${sessionId}/fonts/${filename}`;
  return `/uploads/sessions/${sessionId}/${filename}`;
}

/** True when `src` is an upload path belonging to `sessionId`. */
export function isSessionUploadUrl(src: string, sessionId: string): boolean {
  if (!isValidSessionId(sessionId)) return false;
  const prefix = `/uploads/sessions/${sessionId}/`;
  return src.startsWith(prefix) && !src.includes("..");
}

/** Remove expired session upload dirs so deploys don't accumulate files. */
export function pruneExpiredUploads(maxAgeMs = UPLOAD_TTL_MS): void {
  const sessionsRoot = path.join(uploadsRoot, "sessions");
  if (!fs.existsSync(sessionsRoot)) return;

  const now = Date.now();
  for (const name of fs.readdirSync(sessionsRoot)) {
    const dir = path.join(sessionsRoot, name);
    try {
      const stat = fs.statSync(dir);
      if (!stat.isDirectory()) continue;
      if (now - stat.mtimeMs > maxAgeMs) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    } catch {
      /* ignore */
    }
  }
}

/**
 * Attach anonymous session id (no login).
 * Server-minted only — client-chosen UUIDs are ignored (anti-fixation).
 * Cookie is HttpOnly (+ Secure in HTTPS/prod); API clients also get the id in JSON / header echo.
 */
export function sessionMiddleware(req: Request, res: Response, next: NextFunction): void {
  const cookie = parseCookie(req.headers.cookie)[SESSION_COOKIE];
  const sessionId = isValidSessionId(cookie) ? cookie : randomUUID();

  // Always (re)issue HttpOnly cookie — refreshes Max-Age / Secure; never trusts client UUID minting.
  res.setHeader("Set-Cookie", buildSessionCookie(sessionId, req));
  // Echo for sessionStorage mirror (not a privilege — cookie is authoritative).
  res.setHeader(SESSION_HEADER, sessionId);

  req.sessionId = sessionId;
  ensureSessionDirs(sessionId);
  next();
}
