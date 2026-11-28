import type { NextFunction, Request, Response } from "express";

/** Baseline browser hardening headers for HTML + API responses. */
export function securityHeaders(req: Request, res: Response, next: NextFunction): void {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");

  const proto = (req.get("x-forwarded-proto") || req.protocol || "").split(",")[0].trim();
  if (process.env.NODE_ENV === "production" || proto === "https") {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }

  // CSP: no script 'unsafe-inline' (theme boot is an external file).
  // Alpine's expression evaluator needs 'unsafe-eval' (new Function); keep
  // 'unsafe-inline' out so injected <script> tags still fail.
  // style-src keeps 'unsafe-inline' for TipTap / Alpine style bindings.
  const csp = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "img-src 'self' data: blob:",
    "font-src 'self' data: https://fonts.gstatic.com",
    "media-src 'self' blob:",
    "worker-src 'self' blob:",
    "child-src 'self' blob:",
    "connect-src 'self'",
    "script-src 'self' 'unsafe-eval'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  ];
  if (process.env.NODE_ENV === "production" || proto === "https") {
    csp.push("upgrade-insecure-requests");
  }
  res.setHeader("Content-Security-Policy", csp.join("; "));

  next();
}
