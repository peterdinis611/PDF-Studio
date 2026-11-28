import { Router } from "express";
import multer from "multer";
import path from "node:path";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { imageSize } from "image-size";
import express from "express";
import { exportPdf } from "../services/pdfExport.js";
import type { ExportPayload } from "../../shared/types.js";
import { PAGE_SIZES } from "../../shared/types.js";
import { ensureSessionDirs, sessionPublicUrl } from "../session.js";
import { audit, listAuditEvents, requestContext, type AuditLevel } from "../audit.js";
import {
  buildAuditCookie,
  clearAuditCookie,
  requireAuditAccess,
  tokenMatchesAudit,
} from "../auditAccess.js";
import {
  appAccessConfigured,
  buildAccessCookie,
  clearAccessCookie,
  tokenMatchesAppAccess,
} from "../appAccess.js";
import { googleFontsRouter } from "./googleFonts.js";
import { rateLimit } from "../rateLimit.js";
import { EXPORT_LIMITS, withExportGate } from "../exportGate.js";
import { fontExt, imageExt, sniffFont, sniffImage } from "../fileMagic.js";
import { looksLikePdf } from "../../shared/pdfMagic.js";

function imageStorage() {
  return multer.diskStorage({
    destination: (req, _file, cb) => {
      const { uploads } = ensureSessionDirs(req.sessionId);
      cb(null, uploads);
    },
    filename: (_req, _file, cb) => {
      // Extension finalized after magic-byte sniff
      cb(null, `${randomUUID()}.upload`);
    },
  });
}

function fontStorage() {
  return multer.diskStorage({
    destination: (req, _file, cb) => {
      const { fonts } = ensureSessionDirs(req.sessionId);
      cb(null, fonts);
    },
    filename: (_req, _file, cb) => {
      cb(null, `${randomUUID()}.upload`);
    },
  });
}

const upload = multer({
  storage: imageStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (/^image\/(png|jpeg|jpg)$/.test(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error("Only PNG and JPEG images are allowed"));
    }
  },
});

const uploadFont = multer({
  storage: fontStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if ([".ttf", ".otf", ".woff", ".woff2"].includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error("Only TTF, OTF, WOFF, or WOFF2 fonts are allowed"));
    }
  },
});

export const apiRouter = Router();

apiRouter.get("/session", (req, res) => {
  res.json({ sessionId: req.sessionId });
});

apiRouter.get("/access/status", (_req, res) => {
  res.json({ required: appAccessConfigured() });
});

apiRouter.post(
  "/access",
  rateLimit({ name: "app-access", limit: 20, windowMs: 60_000 }),
  (req, res) => {
    const token =
      (typeof req.body?.token === "string" && req.body.token.trim()) ||
      req.get("x-app-token")?.trim() ||
      "";
    if (!appAccessConfigured()) {
      res.json({ ok: true, required: false });
      return;
    }
    if (!tokenMatchesAppAccess(token)) {
      res.status(401).json({ error: "Invalid access token", code: "APP_ACCESS_INVALID" });
      return;
    }
    res.setHeader("Set-Cookie", buildAccessCookie(token, req));
    res.json({ ok: true, required: true });
  },
);

apiRouter.delete("/access", (req, res) => {
  res.setHeader("Set-Cookie", clearAccessCookie(req));
  res.json({ ok: true });
});

apiRouter.post(
  "/audit-auth",
  rateLimit({ name: "audit-auth", limit: 20, windowMs: 60_000 }),
  (req, res) => {
    const token =
      (typeof req.body?.token === "string" && req.body.token.trim()) ||
      req.get("x-audit-token")?.trim() ||
      "";
    if (!tokenMatchesAudit(token)) {
      res.status(401).json({ error: "Invalid audit token", code: "AUDIT_TOKEN_INVALID" });
      return;
    }
    res.setHeader("Set-Cookie", buildAuditCookie(token, req));
    res.json({ ok: true });
  },
);

apiRouter.delete("/audit-auth", (req, res) => {
  res.setHeader("Set-Cookie", clearAuditCookie(req));
  res.json({ ok: true });
});

apiRouter.use("/fonts/google", googleFontsRouter);

apiRouter.get(
  "/audit-logs",
  rateLimit({ name: "audit", limit: 60, windowMs: 60_000 }),
  requireAuditAccess,
  (req, res) => {
    const level = typeof req.query.level === "string" ? (req.query.level as AuditLevel) : undefined;
    const action = typeof req.query.action === "string" ? req.query.action : undefined;
    const q = typeof req.query.q === "string" ? req.query.q : undefined;
    const limit = typeof req.query.limit === "string" ? Number(req.query.limit) : 100;

    const result = listAuditEvents({
      level: level === "info" || level === "warn" || level === "error" ? level : undefined,
      action,
      q,
      limit: Number.isFinite(limit) ? limit : 100,
    });

    res.json(result);
  },
);

apiRouter.post(
  "/export",
  rateLimit({ name: "export", limit: 8, windowMs: 60_000 }),
  express.json({ limit: EXPORT_LIMITS.bodyLimit }),
  async (req, res) => {
    try {
      const payload = req.body as ExportPayload;
      if (!payload?.pages?.length) {
        audit("warn", "pdf.export.fail", "Export rejected: no pages", {
          sessionId: req.sessionId,
          req: requestContext(req, 400),
        });
        res.status(400).json({ error: "Document needs at least one page" });
        return;
      }
      if (!(payload.pageSize in PAGE_SIZES)) {
        audit("warn", "pdf.export.fail", "Export rejected: invalid page size", {
          sessionId: req.sessionId,
          req: requestContext(req, 400),
          meta: { pageSize: payload.pageSize },
        });
        res.status(400).json({ error: "Invalid page size" });
        return;
      }
      if (payload.pages.length > EXPORT_LIMITS.maxPages) {
        res.status(400).json({ error: `Too many pages (max ${EXPORT_LIMITS.maxPages})` });
        return;
      }
      const elementCount = payload.pages.reduce((n, p) => n + (p.elements?.length ?? 0), 0);
      if (elementCount > EXPORT_LIMITS.maxElements) {
        res.status(400).json({ error: `Too many elements (max ${EXPORT_LIMITS.maxElements})` });
        return;
      }
      if (
        typeof payload.importedPdfData === "string" &&
        payload.importedPdfData.length > EXPORT_LIMITS.maxImportedPdfChars
      ) {
        res.status(400).json({ error: "Imported PDF payload too large" });
        return;
      }
      if (typeof payload.importedPdfData === "string" && payload.importedPdfData.length) {
        try {
          const raw = Buffer.from(payload.importedPdfData, "base64");
          if (!looksLikePdf(new Uint8Array(raw))) {
            res.status(400).json({ error: "Imported PDF data is not a valid PDF" });
            return;
          }
        } catch {
          res.status(400).json({ error: "Imported PDF data is not valid base64" });
          return;
        }
      }

      const bytes = await withExportGate(() =>
        exportPdf(payload, { sessionId: req.sessionId }),
      );
      const filename = `${(payload.name || "document").replace(/[^\w.-]+/g, "_")}.pdf`;

      audit("info", "pdf.export", `Exported “${payload.name || "document"}”`, {
        sessionId: req.sessionId,
        req: requestContext(req, 200),
        meta: {
          name: payload.name || "document",
          filename,
          pages: payload.pages.length,
          elements: elementCount,
          pageSize: payload.pageSize,
          bytes: bytes.byteLength,
          hasImportedPdf: Boolean(payload.importedPdfData),
        },
      });

      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      res.send(Buffer.from(bytes));
    } catch (err) {
      const message = err instanceof Error ? err.message : "unknown";
      audit("error", "pdf.export.fail", "Export failed", {
        sessionId: req.sessionId,
        req: requestContext(req, 500),
        meta: { error: message },
      });
      const status = /password-protected|timed out|Too many/i.test(message) ? 400 : 500;
      res.status(status).json({
        error: status === 400 ? message : "Failed to export PDF",
      });
    }
  },
);

apiRouter.post(
  "/upload/font",
  rateLimit({ name: "upload-font", limit: 30, windowMs: 60_000 }),
  (req, res) => {
    uploadFont.single("font")(req, res, (err) => {
      if (err) {
        audit("warn", "font.upload.fail", err.message || "Font upload failed", {
          sessionId: req.sessionId,
          req: requestContext(req, 400),
        });
        res.status(400).json({ error: err.message || "Font upload failed" });
        return;
      }
      if (!req.file) {
        audit("warn", "font.upload.fail", "No font uploaded", {
          sessionId: req.sessionId,
          req: requestContext(req, 400),
        });
        res.status(400).json({ error: "No font uploaded" });
        return;
      }

      try {
        const buf = new Uint8Array(fs.readFileSync(req.file.path));
        const kind = sniffFont(buf);
        if (!kind) {
          fs.unlinkSync(req.file.path);
          res.status(400).json({ error: "File is not a valid TTF/OTF/WOFF/WOFF2 font" });
          return;
        }
        const finalName = `${path.parse(req.file.filename).name}${fontExt(kind)}`;
        const finalPath = path.join(path.dirname(req.file.path), finalName);
        fs.renameSync(req.file.path, finalPath);
        req.file.filename = finalName;
        req.file.path = finalPath;

        const id = path.parse(finalName).name;
        const name = path.parse(req.file.originalname).name || id;

        audit("info", "font.upload", `Uploaded font ${req.file.originalname}`, {
          sessionId: req.sessionId,
          req: requestContext(req, 200),
          meta: {
            name: req.file.originalname,
            mime: req.file.mimetype,
            storedAs: finalName,
            bytes: req.file.size,
            id,
            sniffed: kind,
          },
        });

        res.json({
          id,
          name,
          url: sessionPublicUrl(req.sessionId, finalName, "font"),
        });
      } catch (e) {
        try {
          fs.unlinkSync(req.file.path);
        } catch {
          /* ignore */
        }
        res.status(400).json({
          error: e instanceof Error ? e.message : "Font validation failed",
        });
      }
    });
  },
);

apiRouter.post(
  "/upload",
  rateLimit({ name: "upload-image", limit: 60, windowMs: 60_000 }),
  (req, res) => {
    upload.single("image")(req, res, (err) => {
      if (err) {
        audit("warn", "image.upload.fail", err.message || "Upload failed", {
          sessionId: req.sessionId,
          req: requestContext(req, 400),
        });
        res.status(400).json({ error: err.message || "Upload failed" });
        return;
      }
      if (!req.file) {
        audit("warn", "image.upload.fail", "No image uploaded", {
          sessionId: req.sessionId,
          req: requestContext(req, 400),
        });
        res.status(400).json({ error: "No image uploaded" });
        return;
      }

      try {
        const buffer = fs.readFileSync(req.file.path);
        const kind = sniffImage(new Uint8Array(buffer));
        if (!kind) {
          fs.unlinkSync(req.file.path);
          res.status(400).json({ error: "File is not a valid PNG or JPEG image" });
          return;
        }
        const finalName = `${path.parse(req.file.filename).name}${imageExt(kind)}`;
        const finalPath = path.join(path.dirname(req.file.path), finalName);
        fs.renameSync(req.file.path, finalPath);
        req.file.filename = finalName;
        req.file.path = finalPath;

        let width = 240;
        let height = 180;
        try {
          const dims = imageSize(new Uint8Array(buffer));
          if (dims.width && dims.height) {
            const maxEdge = 360;
            const scale = Math.min(1, maxEdge / Math.max(dims.width, dims.height));
            width = Math.round(dims.width * scale);
            height = Math.round(dims.height * scale);
          }
        } catch {
          /* keep defaults */
        }

        audit("info", "image.upload", `Uploaded ${req.file.originalname}`, {
          sessionId: req.sessionId,
          req: requestContext(req, 200),
          meta: {
            name: req.file.originalname,
            mime: req.file.mimetype,
            storedAs: finalName,
            bytes: req.file.size,
            width,
            height,
            sniffed: kind,
          },
        });

        res.json({
          url: sessionPublicUrl(req.sessionId, finalName),
          name: req.file.originalname,
          width,
          height,
        });
      } catch (e) {
        try {
          fs.unlinkSync(req.file.path);
        } catch {
          /* ignore */
        }
        res.status(400).json({
          error: e instanceof Error ? e.message : "Image validation failed",
        });
      }
    });
  },
);
