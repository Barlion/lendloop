import { signRawBody, bytesFromUtf8 } from "./hmac";

export async function signedJsonResponse(secret: string, data: unknown, status = 200): Promise<Response> {
  const rawBody = JSON.stringify(data);
  const timestamp = String(Date.now());
  return new Response(rawBody, {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      "x-lendloop-timestamp": timestamp,
      "x-lendloop-signature": await signRawBody(secret, timestamp, bytesFromUtf8(rawBody)),
    },
  });
}
