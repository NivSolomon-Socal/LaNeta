import { createHmac } from "node:crypto";

const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";

function base62Encode(bytes: Buffer): string {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let out = "";
  while (n > 0n) {
    out = ALPHABET[Number(n % 62n)] + out;
    n = n / 62n;
  }
  return out || "0";
}

/** A short, stable id for a channel (used in `c_<id>` deep links): 8 base62 characters of an HMAC of its uuid. */
export function channelShortId(channelUuid: string, secret: string): string {
  const mac = createHmac("sha256", secret).update(channelUuid).digest();
  return base62Encode(mac.subarray(0, 6)).slice(0, 8);
}
