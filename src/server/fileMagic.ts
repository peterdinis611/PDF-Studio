/** Magic-byte sniffing for uploads (do not trust client MIME / extension). */

export type ImageKind = "png" | "jpeg";
export type FontKind = "ttf" | "otf" | "woff" | "woff2";

export function sniffImage(buf: Uint8Array): ImageKind | null {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return "png";
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "jpeg";
  }
  return null;
}

export function sniffFont(buf: Uint8Array): FontKind | null {
  if (buf.length < 4) return null;
  // WOFF
  if (buf[0] === 0x77 && buf[1] === 0x4f && buf[2] === 0x46 && buf[3] === 0x46) return "woff";
  // WOFF2
  if (buf[0] === 0x77 && buf[1] === 0x4f && buf[2] === 0x46 && buf[3] === 0x32) return "woff2";
  // OTF (OTTO) or TTF (0x00010000) or trueType collection
  if (buf[0] === 0x4f && buf[1] === 0x54 && buf[2] === 0x54 && buf[3] === 0x4f) return "otf";
  if (buf[0] === 0x00 && buf[1] === 0x01 && buf[2] === 0x00 && buf[3] === 0x00) return "ttf";
  if (buf[0] === 0x74 && buf[1] === 0x72 && buf[2] === 0x75 && buf[3] === 0x65) return "ttf"; // true
  return null;
}

export function imageExt(kind: ImageKind): ".png" | ".jpg" {
  return kind === "png" ? ".png" : ".jpg";
}

export function fontExt(kind: FontKind): string {
  return `.${kind}`;
}
