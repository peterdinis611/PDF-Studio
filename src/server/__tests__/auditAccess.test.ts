import { jest } from "@jest/globals";
import type { Request, Response } from "express";
import { extractAuditToken, requireAuditAccess } from "../auditAccess.js";

function mockReq(partial: Partial<Request> & { headers?: Record<string, string> }): Request {
  const headers = partial.headers ?? {};
  return {
    ...partial,
    get: (name: string) => headers[name.toLowerCase()] ?? headers[name],
    query: partial.query ?? {},
    baseUrl: partial.baseUrl ?? "",
    originalUrl: partial.originalUrl ?? "/",
    path: partial.path ?? "/",
  } as unknown as Request;
}

describe("extractAuditToken", () => {
  describe("positive", () => {
    it("reads header and bearer token", () => {
      expect(
        extractAuditToken(mockReq({ headers: { "x-audit-token": "abc" } })),
      ).toBe("abc");
      expect(
        extractAuditToken(mockReq({ headers: { authorization: "Bearer secret" } })),
      ).toBe("secret");
    });

    it("reads HttpOnly cookie", () => {
      expect(
        extractAuditToken(
          mockReq({ headers: { cookie: "pdf-studio-audit=cookie-secret" } }),
        ),
      ).toBe("cookie-secret");
    });
  });

  describe("negative", () => {
    it("returns undefined when absent", () => {
      expect(extractAuditToken(mockReq({}))).toBeUndefined();
    });

    it("ignores query tokens", () => {
      expect(extractAuditToken(mockReq({ query: { token: "q" } }))).toBeUndefined();
    });
  });
});

describe("requireAuditAccess", () => {
  const prevEnv = process.env.NODE_ENV;
  const prevToken = process.env.AUDIT_LOGS_TOKEN;
  const prevTokens = process.env.AUDIT_LOGS_TOKENS;
  const prevOpen = process.env.ALLOW_OPEN_AUDIT;

  afterEach(() => {
    process.env.NODE_ENV = prevEnv;
    if (prevToken === undefined) delete process.env.AUDIT_LOGS_TOKEN;
    else process.env.AUDIT_LOGS_TOKEN = prevToken;
    if (prevTokens === undefined) delete process.env.AUDIT_LOGS_TOKENS;
    else process.env.AUDIT_LOGS_TOKENS = prevTokens;
    if (prevOpen === undefined) delete process.env.ALLOW_OPEN_AUDIT;
    else process.env.ALLOW_OPEN_AUDIT = prevOpen;
  });

  describe("positive", () => {
    it("allows access when ALLOW_OPEN_AUDIT=1 without a token", () => {
      delete process.env.AUDIT_LOGS_TOKEN;
      delete process.env.AUDIT_LOGS_TOKENS;
      process.env.ALLOW_OPEN_AUDIT = "1";
      const next = jest.fn();
      requireAuditAccess(mockReq({}), {} as Response, next);
      expect(next).toHaveBeenCalled();
    });

    it("allows access when the token matches", () => {
      process.env.AUDIT_LOGS_TOKEN = "secret";
      delete process.env.ALLOW_OPEN_AUDIT;
      const next = jest.fn();
      requireAuditAccess(
        mockReq({ headers: { "x-audit-token": "secret" }, baseUrl: "/api" }),
        {} as Response,
        next,
      );
      expect(next).toHaveBeenCalled();
    });

    it("allows any token listed in AUDIT_LOGS_TOKENS", () => {
      delete process.env.AUDIT_LOGS_TOKEN;
      process.env.AUDIT_LOGS_TOKENS = "alpha,beta";
      const next = jest.fn();
      requireAuditAccess(
        mockReq({ headers: { "x-audit-token": "beta" }, baseUrl: "/api" }),
        {} as Response,
        next,
      );
      expect(next).toHaveBeenCalled();
    });
  });

  describe("negative", () => {
    it("does not open audit in development without ALLOW_OPEN_AUDIT", () => {
      process.env.NODE_ENV = "development";
      delete process.env.AUDIT_LOGS_TOKEN;
      delete process.env.AUDIT_LOGS_TOKENS;
      delete process.env.ALLOW_OPEN_AUDIT;
      const res = {
        status: jest.fn().mockReturnThis(),
        json: jest.fn(),
        render: jest.fn(),
      };
      const next = jest.fn();
      requireAuditAccess(
        mockReq({ originalUrl: "/audit-logs", path: "/audit-logs" }),
        res as unknown as Response,
        next,
      );
      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(404);
    });

    it("returns 401 JSON for API when token is wrong", () => {
      process.env.AUDIT_LOGS_TOKEN = "secret";
      const res = {
        status: jest.fn().mockReturnThis(),
        json: jest.fn(),
        render: jest.fn(),
      };
      const next = jest.fn();
      requireAuditAccess(
        mockReq({
          headers: { "x-audit-token": "nope" },
          baseUrl: "/api",
          originalUrl: "/api/audit-logs",
        }),
        res as unknown as Response,
        next,
      );
      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.json).toHaveBeenCalled();
    });

    it("hides the page in production when no token is configured", () => {
      process.env.NODE_ENV = "production";
      delete process.env.AUDIT_LOGS_TOKEN;
      delete process.env.AUDIT_LOGS_TOKENS;
      delete process.env.ALLOW_OPEN_AUDIT;
      const res = {
        status: jest.fn().mockReturnThis(),
        json: jest.fn(),
        render: jest.fn(),
      };
      const next = jest.fn();
      requireAuditAccess(
        mockReq({ originalUrl: "/audit-logs", path: "/audit-logs" }),
        res as unknown as Response,
        next,
      );
      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });
});
