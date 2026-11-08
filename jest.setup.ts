process.env.LOG_LEVEL = "silent";
process.env.NODE_ENV = process.env.NODE_ENV || "test";

/** Minimal DOMMatrix stand-in — pdf.js 5+ reads it at module load. */
class DOMMatrixPolyfill {
  a = 1;
  b = 0;
  c = 0;
  d = 1;
  e = 0;
  f = 0;

  constructor(init?: number[] | string) {
    if (Array.isArray(init) && init.length >= 6) {
      [this.a, this.b, this.c, this.d, this.e, this.f] = init;
    }
  }

  multiplySelf(): this {
    return this;
  }

  invertSelf(): this {
    return this;
  }

  translateSelf(tx = 0, ty = 0): this {
    this.e += tx;
    this.f += ty;
    return this;
  }

  scaleSelf(sx = 1, sy = sx): this {
    this.a *= sx;
    this.d *= sy;
    return this;
  }
}

if (typeof globalThis.DOMMatrix === "undefined") {
  (globalThis as typeof globalThis & { DOMMatrix: typeof DOMMatrixPolyfill }).DOMMatrix =
    DOMMatrixPolyfill;
}
