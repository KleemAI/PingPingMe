import { badRequest } from "../common/errors";

// The clients crop and encode thumbnails before sending them. No remote URLs.
export function thumbnail(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value === "string" && value.length <= 24000 && /^data:image\/jpeg;base64,[a-zA-Z0-9+/]+=*$/.test(value)) {
    const bytes = Buffer.from(value.slice(23), "base64");
    if (bytes.length > 16 && bytes.readUInt16BE(0) === 0xffd8 && bytes.readUInt16BE(bytes.length - 2) === 0xffd9) {
      for (let i = 2; i + 9 < bytes.length && bytes[i] === 255;) {
        const tag = bytes[i+1], len = bytes.readUInt16BE(i+2);
        if (len < 2 || i + len + 2 > bytes.length || tag === 0xda) break;
        if (tag === 0xc0 || tag === 0xc2) {
          if (bytes.readUInt16BE(i+5) === 128 && bytes.readUInt16BE(i+7) === 128) return value;
          break;
        }
        i += 2 + len;
      }
    }
  }
  throw badRequest("Choose a smaller JPEG photo");
}
