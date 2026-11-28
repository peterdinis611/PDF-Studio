import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express, { type NextFunction, type Request, type Response } from "express";
import { engine } from "express-handlebars";
import { pinoHttp } from "pino-http";
import { getAssetUrls, publicCacheControl } from "./assets.js";
import { audit, requestContext } from "./audit.js";
import { auditTokenConfigured, requireAuditAccess } from "./auditAccess.js";
import { appAccessConfigured, requireAppAccess } from "./appAccess.js";
import { logger } from "./logger.js";
import { currentEdition, noticeView, seo } from "./pageMeta.js";
import { rateLimit } from "./rateLimit.js";
import { apiRouter } from "./routes/api.js";
import { securityHeaders } from "./securityHeaders.js";
import {
  isSessionUploadUrl,
  pruneExpiredUploads,
  sessionMiddleware,
  sessionUploadsDir,
} from "./session.js";
import { buildRobotsTxt, buildSitemapXml } from "./sitemap.js";
import { isValidSessionId } from "../shared/session.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, "../..");
const isProd = process.env.NODE_ENV === "production";

const app = express();
const PORT = Number(process.env.PORT) || 3847;
/** Default loopback — set HOST=0.0.0.0 explicitly to listen on all interfaces. */
const HOST = process.env.HOST || "127.0.0.1";

/** Only trust X-Forwarded-* when explicitly enabled (misconfig → spoofed IP / Host). */
const trustProxyRaw = process.env.TRUST_PROXY?.trim();
if (trustProxyRaw === "1" || trustProxyRaw?.toLowerCase() === "true") {
  app.set("trust proxy", 1);
} else if (trustProxyRaw && /^\d+$/.test(trustProxyRaw)) {
  app.set("trust proxy", Number(trustProxyRaw));
}

pruneExpiredUploads();
setInterval(() => pruneExpiredUploads(), 60 * 60 * 1000).unref();

app.engine(
  "hbs",
  engine({
    extname: ".hbs",
    defaultLayout: "main",
    layoutsDir: path.join(root, "views/layouts"),
    partialsDir: path.join(root, "views/partials"),
  }),
);
app.set("view engine", "hbs");
app.set("views", path.join(root, "views"));

app.use(securityHeaders);

app.use(
  pinoHttp({
    logger,
    autoLogging: {
      ignore: (req) => {
        const url = req.url ?? "";
        return url.startsWith("/public") || url.startsWith("/uploads") || url.startsWith("/health");
      },
    },
    customLogLevel: (_req, res, err) => {
      if (err || res.statusCode >= 500) return "error";
      if (res.statusCode >= 400) return "warn";
      return "info";
    },
  }),
);

function isExportPath(req: Request): boolean {
  return req.method === "POST" && (req.path === "/api/export" || req.originalUrl.startsWith("/api/export"));
}

// Keep default JSON small; /api/export applies its own capped parser.
app.use((req, res, next) => {
  if (isExportPath(req)) return next();
  return express.json({ limit: "1mb" })(req, res, next);
});
app.use((req, res, next) => {
  if (isExportPath(req)) return next();
  return express.urlencoded({ extended: true, limit: "1mb" })(req, res, next);
});

app.use(sessionMiddleware);
app.use(rateLimit({ name: "global", limit: 300, windowMs: 60_000 }));
app.use(requireAppAccess);

app.use((_req, res, next) => {
  res.locals.assets = getAssetUrls(root, isProd);
  next();
});

const staticOpts = isProd
  ? {
      etag: true,
      lastModified: true,
      setHeaders(res: Response, filePath: string) {
        res.setHeader("Cache-Control", publicCacheControl(filePath));
      },
    }
  : { maxAge: 0 };

app.use("/public", express.static(path.join(root, "public"), staticOpts));

/** Session-scoped uploads only — blocks cross-session IDOR via express.static. */
app.use("/uploads/sessions", (req, res) => {
  const parts = req.path.split("/").filter(Boolean);
  const sessionId = parts[0];
  const rest = parts.slice(1).join("/");
  if (!isValidSessionId(sessionId) || sessionId !== req.sessionId) {
    res.status(404).end();
    return;
  }
  if (!rest || rest.includes("..") || path.isAbsolute(rest)) {
    res.status(404).end();
    return;
  }
  const urlPath = `/uploads/sessions/${sessionId}/${rest}`;
  if (!isSessionUploadUrl(urlPath, req.sessionId)) {
    res.status(404).end();
    return;
  }
  const abs = path.resolve(sessionUploadsDir(sessionId), rest);
  const rootDir = sessionUploadsDir(sessionId);
  if (!abs.startsWith(rootDir + path.sep) && abs !== rootDir) {
    res.status(404).end();
    return;
  }
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
    res.status(404).end();
    return;
  }
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.sendFile(abs);
});

function siteOrigin(req: Request): string {
  const configured = process.env.SITE_URL?.replace(/\/$/, "");
  if (configured) return configured;
  const proto = (req.get("x-forwarded-proto") || req.protocol || "http").split(",")[0].trim();
  const trustProxy = Boolean(trustProxyRaw);
  const host = trustProxy
    ? req.get("x-forwarded-host") || req.get("host") || `localhost:${PORT}`
    : req.get("host") || `localhost:${PORT}`;
  return `${proto}://${host}`;
}

app.get("/robots.txt", (req, res) => {
  res
    .type("text/plain")
    .set("Cache-Control", "public, max-age=3600")
    .send(buildRobotsTxt(siteOrigin(req)));
});

app.get("/sitemap.xml", (req, res) => {
  res
    .type("application/xml")
    .set("Cache-Control", "public, max-age=3600")
    .send(buildSitemapXml(siteOrigin(req)));
});

function noStoreHtml(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader("Cache-Control", "no-store");
  next();
}

app.get("/health", (_req, res) => {
  res.status(200).json({ ok: true, service: "pdf-studio" });
});

const HOME_DESCRIPTION =
  "Design invoices, letters, CVs and proposals on a real page grid, then export a genuine PDF with the fonts embedded. Runs in your browser — no account, no upload.";

const EDITOR_DESCRIPTION =
  "Open the PDF Studio editor — place text, images, tables and forms on A4, Letter and more, then export a print-ready PDF locally in your browser.";

app.get("/", noStoreHtml, (req, res) => {
  res.render("home", {
    ...seo(siteOrigin(req), {
      title: "PDF Studio — a local-first PDF editor in your browser",
      description: HOME_DESCRIPTION,
      path: "/",
      keywords:
        "PDF editor, local-first PDF, invoice template, CV PDF, proposal PDF, browser PDF export, free PDF maker, pdf-lib editor",
      schemaType: "WebSite",
    }),
    newsprint: true,
    ...currentEdition(),
  });
});

app.get("/editor", noStoreHtml, (req, res) => {
  const googleFontsCss = !["0", "false", "off"].includes(
    (process.env.GOOGLE_FONTS_FETCH || "1").trim().toLowerCase(),
  );
  res.render("editor", {
    ...seo(siteOrigin(req), {
      title: "Editor — PDF Studio",
      description: EDITOR_DESCRIPTION,
      path: "/editor",
      keywords:
        "PDF editor online, design PDF, export PDF, page templates, TipTap rich text, markdown PDF",
      schemaType: "WebApplication",
    }),
    layout: "editor",
    googleFontsCss,
  });
});

app.get("/unlock", noStoreHtml, (req, res) => {
  if (!appAccessConfigured()) {
    res.redirect(302, "/editor");
    return;
  }
  const nextRaw = typeof req.query.next === "string" ? req.query.next : "/editor";
  const next = nextRaw.startsWith("/") && !nextRaw.startsWith("//") ? nextRaw : "/editor";
  res.render("unlock", {
    title: "Unlock — PDF Studio",
    next,
    layout: "main",
    noindex: true,
  });
});

app.get("/audit-logs", noStoreHtml, requireAuditAccess, (req, res) => {
  audit("info", "audit.view", "Opened audit logs page", {
    sessionId: req.sessionId,
    req: requestContext(req, 200),
  });
  res.render("audit-logs", {
    title: "Audit logs — PDF Studio",
    locked: false,
    tokenRequired: auditTokenConfigured(),
  });
});

app.use("/api", apiRouter);

/** Explicit notice pages — correct status codes, useful for preview and deep links. */
app.get("/404", noStoreHtml, (req, res) => {
  res.status(404).render("not-found", noticeView(siteOrigin(req), "not-found", { path: "/404" }));
});

app.get("/500", noStoreHtml, (req, res) => {
  res.status(500).render(
    "500",
    noticeView(siteOrigin(req), "error", {
      path: "/500",
      detail: isProd ? null : "Preview of the server error page.",
    }),
  );
});

app.use("/api", (req, res) => {
  audit("warn", "http.error", `API route not found: ${req.method} ${req.originalUrl}`, {
    sessionId: req.sessionId,
    req: requestContext(req, 404),
  });
  res.status(404).json({ error: "Not found" });
});

app.use(noStoreHtml, (req, res) => {
  audit("warn", "http.error", `Page not found: ${req.method} ${req.originalUrl}`, {
    sessionId: req.sessionId,
    req: requestContext(req, 404),
  });
  res.status(404).render(
    "not-found",
    noticeView(siteOrigin(req), "not-found", { path: req.path || "/404" }),
  );
});

app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
  const message = err instanceof Error ? err.message : "Internal server error";
  const status =
    typeof (err as { status?: number })?.status === "number"
      ? (err as { status: number }).status
      : typeof (err as { statusCode?: number })?.statusCode === "number"
        ? (err as { statusCode: number }).statusCode
        : 500;
  const code = status >= 400 && status < 600 ? status : 500;

  logger.error({ err, path: req.originalUrl, method: req.method }, message);
  audit("error", "http.error", `Unhandled error: ${req.method} ${req.originalUrl}`, {
    sessionId: req.sessionId,
    req: requestContext(req, code),
    meta: { error: message },
  });

  if (res.headersSent) return;

  res.setHeader("Cache-Control", "no-store");

  const wantsJson =
    req.path.startsWith("/api") || req.xhr || req.accepts(["html", "json"]) === "json";

  if (wantsJson) {
    res.status(code).json({
      error: isProd && code >= 500 ? "Internal server error" : message,
    });
    return;
  }

  if (code === 404) {
    res.status(404).render(
      "not-found",
      noticeView(siteOrigin(req), "not-found", { path: req.path || "/404" }),
    );
    return;
  }

  res.status(code).render(
    "500",
    noticeView(siteOrigin(req), "error", {
      path: "/500",
      detail: isProd ? null : message,
    }),
  );
});

app.listen(PORT, HOST, () => {
  audit("info", "server.start", `Listening on http://${HOST}:${PORT}`, {
    meta: {
      env: isProd ? "production" : "development",
      port: PORT,
      appAccess: appAccessConfigured(),
      trustProxy: Boolean(trustProxyRaw),
    },
  });
});
