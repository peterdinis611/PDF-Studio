import { timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { noticeView } from "./pageMeta.js";

export const ACCESS_COOKIE = "pdf-studio-access";

function siteOrigin(req: Request): string {
  const configured = process.env.SITE_URL?.replace(/\/$/, "");
  if (configured) return configured;
  const proto = (req.get("x-forwarded-proto") || req.protocol || "http").split(",")[0].trim();
  const host = req.get("host") || "localhost";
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

/** Configured shared app gate tokens (comma-separated APP_ACCESS_TOKEN). */
export function appAccessTokens(): string[] {
  const raw = process.env.APP_ACCESS_TOKEN?.trim();
  if (!raw) return [];
  return raw
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
}

export function appAccessConfigured(): boolean {
  return appAccessTokens().length > 0;
}

function extractProvidedToken(req: Request): string | undefined {
  const header = req.get("x-app-token")?.trim();
  if (header) return header;
  const auth = req.get("authorization");
  if (auth?.toLowerCase().startsWith("bearer ")) {
    return auth.slice(7).trim();
  }
  const cookie = parseCookie(req.get("cookie"))[ACCESS_COOKIE]?.trim();
  return cookie || undefined;
}

export function tokenMatchesAppAccess(provided: string | undefined): boolean {
  if (!provided) return false;
  return appAccessTokens().some((expected) => tokensEqual(provided, expected));
}

function wantsSecureCookie(req: Request): boolean {
  if (process.env.NODE_ENV === "production") return true;
  const proto = (req.get("x-forwarded-proto") || req.protocol || "").split(",")[0].trim();
  return proto === "https";
}

export function buildAccessCookie(token: string, req: Request): string {
  const parts = [
    `${ACCESS_COOKIE}=${encodeURIComponent(token)}`,
    "Path=/",
    "SameSite=Strict",
    "HttpOnly",
    `Max-Age=${7 * 24 * 60 * 60}`,
  ];
  if (wantsSecureCookie(req)) parts.push("Secure");
  return parts.join("; ");
}

export function clearAccessCookie(req: Request): string {
  const parts = [`${ACCESS_COOKIE}=`, "Path=/", "SameSite=Strict", "HttpOnly", "Max-Age=0"];
  if (wantsSecureCookie(req)) parts.push("Secure");
  return parts.join("; ");
}

function isApiRequest(req: Request): boolean {
  return req.path.startsWith("/api") || req.originalUrl.startsWith("/api");
}

function isPublicPath(req: Request): boolean {
  const p = req.path;
  if (p === "/health" || p === "/robots.txt" || p === "/sitemap.xml") return true;
  if (p === "/" || p === "/unlock" || p === "/404" || p === "/500") return true;
  if (p.startsWith("/public/")) return true;
  if (p === "/api/access" && (req.method === "POST" || req.method === "DELETE")) return true;
  if (p === "/api/access/status" && req.method === "GET") return true;
  return false;
}

/**
 * Optional shared-secret gate (APP_ACCESS_TOKEN).
 * When unset, anyone with the URL can use the editor (local-first default).
 * When set, /editor + mutating APIs require matching cookie/header/bearer.
 */
export function requireAppAccess(req: Request, res: Response, next: NextFunction): void {
  if (!appAccessConfigured() || isPublicPath(req)) {
    next();
    return;
  }

  if (tokenMatchesAppAccess(extractProvidedToken(req))) {
    next();
    return;
  }

  if (isApiRequest(req)) {
    res.status(401).json({ error: "App access token required", code: "APP_ACCESS_REQUIRED" });
    return;
  }

  if (req.path === "/editor" || req.path.startsWith("/audit-logs") || req.path.startsWith("/uploads")) {
    res.redirect(302, `/unlock?next=${encodeURIComponent(req.originalUrl || "/editor")}`);
    return;
  }

  res.status(401).render(
    "not-found",
    noticeView(siteOrigin(req), "not-found", { path: req.path || "/401" }),
  );
}
