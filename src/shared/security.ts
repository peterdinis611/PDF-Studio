/** Shared XSS / CSS / URL helpers used by client + server. */

import sanitizeHtml from "sanitize-html";

const SAFE_CSS_COLOR_RE =
  /^(#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})|rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)|rgba\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*(0|1|0?\.\d+)\s*\)|transparent|currentcolor|inherit|[a-z]{3,20})$/i;

export function isSafeCssColor(value: string | null | undefined): boolean {
  if (!value) return false;
  const v = value.trim().slice(0, 64);
  return SAFE_CSS_COLOR_RE.test(v);
}

export function safeCssColor(value: string | null | undefined, fallback = "#1a1815"): string {
  return isSafeCssColor(value) ? value!.trim() : fallback;
}

export function escapeHtml(value: string): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function escapeAttr(value: string): string {
  return escapeHtml(value).replace(/`/g, "&#96;");
}

/** Allow only http(s), mailto, or in-page hash links. */
export function isSafeHref(href: string | null | undefined): boolean {
  if (!href) return false;
  const v = href.trim();
  if (v.startsWith("#") && !v.includes(":")) return true;
  if (/^mailto:[^\s]+$/i.test(v) && !/javascript:/i.test(v)) return true;
  return /^https?:\/\//i.test(v);
}

const RICH_ALLOWED_TAGS = [
  "p",
  "br",
  "h1",
  "h2",
  "h3",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "code",
  "pre",
  "ul",
  "ol",
  "li",
  "blockquote",
  "a",
  "span",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
];

/**
 * TipTap-oriented HTML sanitizer — htmlparser2 allowlist (DOMPurify-class).
 * Strips scripts/svg/handlers; keeps safe color styles + http(s)/mailto hrefs.
 */
export function sanitizeRichHtml(html: string): string {
  return sanitizeHtml(String(html || ""), {
    allowedTags: RICH_ALLOWED_TAGS,
    allowedAttributes: {
      a: ["href", "title"],
      span: ["style"],
      td: ["colspan", "rowspan"],
      th: ["colspan", "rowspan"],
    },
    allowedStyles: {
      span: {
        color: [SAFE_CSS_COLOR_RE],
      },
    },
    allowedSchemes: ["http", "https", "mailto"],
    allowProtocolRelative: false,
    disallowedTagsMode: "discard",
    enforceHtmlBoundary: true,
    parseStyleAttributes: true,
    transformTags: {
      a: (tagName, attribs) => {
        const href = attribs.href;
        if (!isSafeHref(href)) {
          const { href: _drop, ...rest } = attribs;
          return { tagName, attribs: rest };
        }
        return {
          tagName,
          attribs: {
            ...attribs,
            href: href.trim(),
            rel: "noopener noreferrer",
          },
        };
      },
    },
  });
}
