import { timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { noticeView } from "./pageMeta.js";

export const AUDIT_COOKIE = "pdf-studio-audit";

function siteOrigin(req: Request): string {
  const configured = process.env.SITE_URL?.replace(/\/$/, "");
  if (configured) return configured;
  const proto = (req.get("x-forwarded-proto") || req.protocol || "http").split(",")[0].trim();
  // Prefer Host; only trust X-Forwarded-Host when TRUST_PROXY is enabled.
  const trustProxy = Boolean(process.env.TRUST_PROXY?.trim());
  const host = trustProxy
    ? req.get("x-forwarded-host") || req.get("host") || "localhost"
    : req.get("host") || "localhost";
  return `${proto}://${host}`;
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

function tokensEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) {
    timingSafeEqual(left, left);
    return false;
  }
  return timingSafeEqual(left, right);
}

/**
 * Audit tokens from AUDIT_LOGS_TOKEN and/or AUDIT_LOGS_TOKENS (comma-separated).
 * Multiple values allow per-admin secrets with manual rotation.
 */
export function auditAccessTokens(): string[] {
  const fromMulti = process.env.AUDIT_LOGS_TOKENS?.trim() ?? "";
  const fromSingle = process.env.AUDIT_LOGS_TOKEN?.trim() ?? "";
  const raw = [fromMulti, fromSingle].filter(Boolean).join(",");
  if (!raw) return [];
  return [...new Set(raw.split(",").map((t) => t.trim()).filter(Boolean))];
}

export function auditTokenConfigured(): boolean {
  return auditAccessTokens().length > 0;
}

/** Open audit UI only when explicitly opted in (never via NODE_ENV alone). */
export function allowOpenAudit(): boolean {
  return process.env.ALLOW_OPEN_AUDIT === "1" || process.env.ALLOW_OPEN_AUDIT === "true";
}

function wantsSecureCookie(req: Request): boolean {
  if (process.env.NODE_ENV === "production") return true;
  const proto = (req.get("x-forwarded-proto") || req.protocol || "").split(",")[0].trim();
  return proto === "https";
}

export function buildAuditCookie(token: string, req: Request): string {
  const parts = [
    `${AUDIT_COOKIE}=${encodeURIComponent(token)}`,
    "Path=/",
    "SameSite=Strict",
    "HttpOnly",
    `Max-Age=${12 * 60 * 60}`,
  ];
  if (wantsSecureCookie(req)) parts.push("Secure");
  return parts.join("; ");
}

export function clearAuditCookie(req: Request): string {
  const parts = [`${AUDIT_COOKIE}=`, "Path=/", "SameSite=Strict", "HttpOnly", "Max-Age=0"];
  if (wantsSecureCookie(req)) parts.push("Secure");
  return parts.join("; ");
}

/** Header / Bearer / HttpOnly cookie — query tokens are not accepted. */
export function extractAuditToken(req: Request): string | undefined {
  const header = req.get("x-audit-token")?.trim();
  if (header) return header;

  const auth = req.get("authorization");
  if (auth?.toLowerCase().startsWith("bearer ")) {
    return auth.slice(7).trim();
  }

  const cookie = parseCookie(req.get("cookie"))[AUDIT_COOKIE]?.trim();
  return cookie || undefined;
}

export function tokenMatchesAudit(provided: string | undefined): boolean {
  if (!provided) return false;
  return auditAccessTokens().some((expected) => tokensEqual(provided, expected));
}

function isApiRequest(req: Request): boolean {
  return req.baseUrl.startsWith("/api") || req.originalUrl.startsWith("/api");
}

/**
 * Protects audit UI + API.
 * - If tokens configured → require matching header/bearer/cookie.
 * - If unset → 404 unless ALLOW_OPEN_AUDIT=1 (explicit; NODE_ENV alone never opens logs).
 */
export function requireAuditAccess(req: Request, res: Response, next: NextFunction): void {
  const expected = auditAccessTokens();

  if (!expected.length) {
    if (allowOpenAudit()) {
      next();
      return;
    }
    if (isApiRequest(req)) {
      res.status(404).json({ error: "Not found" });
    } else {
      res.status(404).render(
        "not-found",
        noticeView(siteOrigin(req), "not-found", { path: req.path || "/404" }),
      );
    }
    return;
  }

  const provided = extractAuditToken(req);
  if (tokenMatchesAudit(provided)) {
    next();
    return;
  }

  if (isApiRequest(req)) {
    res.status(401).json({ error: "Audit token required", code: "AUDIT_TOKEN_REQUIRED" });
    return;
  }

  res.status(401).render("audit-logs", {
    title: "Audit logs — PDF Studio",
    locked: true,
    tokenRequired: true,
  });
}
