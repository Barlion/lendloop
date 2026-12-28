import { httpRouter } from "convex/server";
import { env, httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { verifyRawBodySignature } from "./lib/hmac";
import { signedJsonResponse } from "./lib/httpSigning";
import { todayUtcMidnightInNairobi } from "./lib/dates";

const http = httpRouter();

async function authenticatedRawBody(request: Request): Promise<Uint8Array | null> {
  const secret = env.N8N_HMAC_SECRET;
  if (!secret) return null;
  const rawBody = new Uint8Array(await request.arrayBuffer());
  const valid = await verifyRawBodySignature({
    secret,
    timestamp: request.headers.get("x-lendloop-timestamp"),
    signature: request.headers.get("x-lendloop-signature"),
    rawBody,
    now: Date.now(),
  });
  return valid ? rawBody : null;
}

function parseJson(rawBody: Uint8Array): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(rawBody));
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    return value as Record<string, unknown>;
  } catch {
    return null;
  }
}

http.route({
  path: "/automation/request-notification/claim",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    if (!env.N8N_HMAC_SECRET) return new Response("Automation is not configured", { status: 503 });
    const rawBody = await authenticatedRawBody(request);
    if (!rawBody) return new Response("Invalid or stale signature", { status: 401 });
    const body = parseJson(rawBody);
    if (typeof body?.eventId !== "string") return new Response("Invalid payload", { status: 400 });
    try {
      const claimed = await ctx.runMutation(internal.automation.claimRequestNotification, {
        eventId: body.eventId as Id<"automationEvents">,
      });
      return await signedJsonResponse(env.N8N_HMAC_SECRET, { claimed });
    } catch {
      return await signedJsonResponse(env.N8N_HMAC_SECRET, { error: "Invalid event" }, 400);
    }
  }),
});

http.route({
  path: "/automation/overdue",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    if (!env.N8N_HMAC_SECRET) return new Response("Automation is not configured", { status: 503 });
    const signatureValid = await verifyRawBodySignature({
      secret: env.N8N_HMAC_SECRET,
      timestamp: request.headers.get("x-lendloop-timestamp"),
      signature: request.headers.get("x-lendloop-signature"),
      rawBody: new Uint8Array(),
      now: Date.now(),
    });
    if (!signatureValid) return new Response("Invalid or stale signature", { status: 401 });

    const today = todayUtcMidnightInNairobi();
    const loans = [];
    let cursor: string | null = null;
    for (let pageNumber = 0; pageNumber < 100; pageNumber += 1) {
      const page: {
        page: Array<{
          requestId: Id<"requests">;
          recipientEmail: string;
          toolName: string;
          startDate: number;
          endDate: number;
          date: string;
        }>;
        isDone: boolean;
        continueCursor: string;
      } = await ctx.runQuery(internal.automation.overduePage, {
        today,
        paginationOpts: { numItems: 200, cursor },
      });
      loans.push(...page.page);
      if (page.isDone) break;
      cursor = page.continueCursor;
      if (pageNumber === 99) {
        return await signedJsonResponse(env.N8N_HMAC_SECRET, { error: "Too many overdue loans for one daily run" }, 413);
      }
    }
    return await signedJsonResponse(env.N8N_HMAC_SECRET, { loans });
  }),
});

http.route({
  path: "/automation/reminders/claim",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    if (!env.N8N_HMAC_SECRET) return new Response("Automation is not configured", { status: 503 });
    const rawBody = await authenticatedRawBody(request);
    if (!rawBody) return new Response("Invalid or stale signature", { status: 401 });
    const body = parseJson(rawBody);
    if (typeof body?.requestId !== "string" || typeof body.date !== "string") {
      return new Response("Invalid payload", { status: 400 });
    }
    try {
      const claimed = await ctx.runMutation(internal.automation.claimReminder, {
        requestId: body.requestId as Id<"requests">,
        date: body.date,
      });
      return await signedJsonResponse(env.N8N_HMAC_SECRET, { claimed });
    } catch {
      return await signedJsonResponse(env.N8N_HMAC_SECRET, { error: "Invalid reminder" }, 400);
    }
  }),
});

http.route({
  path: "/automation/reminders/result",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    if (!env.N8N_HMAC_SECRET) return new Response("Automation is not configured", { status: 503 });
    const rawBody = await authenticatedRawBody(request);
    if (!rawBody) return new Response("Invalid or stale signature", { status: 401 });
    const body = parseJson(rawBody);
    if (
      typeof body?.requestId !== "string" ||
      typeof body.date !== "string" ||
      (body.result !== "sent" && body.result !== "failed") ||
      (body.error !== undefined && typeof body.error !== "string")
    ) return new Response("Invalid payload", { status: 400 });
    try {
      await ctx.runMutation(internal.automation.writeReminderResult, {
        requestId: body.requestId as Id<"requests">,
        date: body.date,
        result: body.result,
        error: body.error as string | undefined,
      });
      return await signedJsonResponse(env.N8N_HMAC_SECRET, { recorded: true });
    } catch {
      return await signedJsonResponse(env.N8N_HMAC_SECRET, { error: "Reminder write-back failed" }, 400);
    }
  }),
});

export default http;
