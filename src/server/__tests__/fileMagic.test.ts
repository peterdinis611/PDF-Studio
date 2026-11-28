import { sniffFont, sniffImage } from "../fileMagic.js";

describe("sniffImage", () => {
  it("detects PNG and JPEG", () => {
    expect(sniffImage(Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe("png");
    expect(sniffImage(Uint8Array.of(0xff, 0xd8, 0xff, 0xe0))).toBe("jpeg");
  });

  it("rejects non-images", () => {
    expect(sniffImage(Uint8Array.of(0x00, 0x01, 0x02))).toBeNull();
  });
});

describe("sniffFont", () => {
  it("detects common font magics", () => {
    expect(sniffFont(Uint8Array.of(0x00, 0x01, 0x00, 0x00))).toBe("ttf");
    expect(sniffFont(Uint8Array.of(0x4f, 0x54, 0x54, 0x4f))).toBe("otf");
    expect(sniffFont(Uint8Array.of(0x77, 0x4f, 0x46, 0x46))).toBe("woff");
    expect(sniffFont(Uint8Array.of(0x77, 0x4f, 0x46, 0x32))).toBe("woff2");
  });
});
