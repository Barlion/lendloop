const encoder = new TextEncoder();
const MAX_AGE_MS = 5 * 60 * 1000;

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(hex: string): Uint8Array | null {
  if (!/^(?:[0-9a-f]{2})+$/i.test(hex)) return null;
  return Uint8Array.from(hex.match(/.{2}/g) ?? [], (pair) => Number.parseInt(pair, 16));
}

async function importHmacKey(secret: string, usage: KeyUsage[]): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    usage,
  );
}

function signedBytes(timestamp: string, rawBody: Uint8Array): Uint8Array {
  const prefix = encoder.encode(`${timestamp}.`);
  const message = new Uint8Array(prefix.length + rawBody.length);
  message.set(prefix);
  message.set(rawBody, prefix.length);
  return message;
}

function asArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return copy.buffer;
}

export async function signRawBody(
  secret: string,
  timestamp: string,
  rawBody: Uint8Array,
): Promise<string> {
  const key = await importHmacKey(secret, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, asArrayBuffer(signedBytes(timestamp, rawBody)));
  return `sha256=${bytesToHex(new Uint8Array(signature))}`;
}

export async function verifyRawBodySignature(args: {
  secret: string;
  timestamp: string | null;
  signature: string | null;
  rawBody: Uint8Array;
  now: number;
}): Promise<boolean> {
  const { secret, timestamp, signature, rawBody, now } = args;
  if (!timestamp || !/^\d{13}$/.test(timestamp)) return false;
  const timestampNumber = Number(timestamp);
  if (now - timestampNumber > MAX_AGE_MS || timestampNumber - now > MAX_AGE_MS) return false;
  if (!signature?.startsWith("sha256=")) return false;
  const digest = hexToBytes(signature.slice("sha256=".length));
  if (!digest || digest.length !== 32) return false;
  const key = await importHmacKey(secret, ["verify"]);
  return crypto.subtle.verify("HMAC", key, asArrayBuffer(digest), asArrayBuffer(signedBytes(timestamp, rawBody)));
}

export function bytesFromUtf8(text: string): Uint8Array {
  return encoder.encode(text);
}
