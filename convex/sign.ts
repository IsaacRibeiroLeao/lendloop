// HMAC-SHA256 helpers (Web Crypto, available in the Convex runtime).
const enc = new TextEncoder();

export async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Constant-time string comparison. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Signature scheme (both directions): hex(HMAC_SHA256(secret, `${timestampMs}.${body}`)).
 * Headers: x-lendloop-timestamp, x-lendloop-signature. Requests older than 5 minutes are rejected (replay protection).
 */
export async function verifySignature(secret: string, timestamp: string | null, signature: string | null, body: string) {
  if (!secret || !timestamp || !signature) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > 5 * 60 * 1000) return false;
  const expected = await hmacHex(secret, `${timestamp}.${body}`);
  return safeEqual(expected, signature);
}
