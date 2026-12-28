import { env, internalAction, internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import { signRawBody, bytesFromUtf8, verifyRawBodySignature } from "./lib/hmac";
import { todayUtcMidnightInNairobi } from "./lib/dates";

const requestEventId = v.id("automationEvents");
const notificationType = v.union(
  v.literal("request_created"),
  v.literal("approved"),
  v.literal("declined"),
  v.literal("returned"),
);
const reminderRequestId = v.id("requests");
const reminderResult = v.union(v.literal("sent"), v.literal("failed"));
const requestEventPayload = v.object({
  eventId: v.string(),
  type: notificationType,
  recipientEmail: v.string(),
  toolName: v.string(),
  startDate: v.number(),
  endDate: v.number(),
});

const overdueLoan = v.object({
  requestId: reminderRequestId,
  recipientEmail: v.string(),
  toolName: v.string(),
  startDate: v.number(),
  endDate: v.number(),
  date: v.string(),
});

const MAX_NOTIFICATION_ATTEMPTS = 3;

export const beginNotificationAttempt = internalMutation({
  args: { eventId: requestEventId },
  returns: v.union(v.null(), requestEventPayload),
  handler: async (ctx, { eventId }) => {
    const event = await ctx.db.get("automationEvents", eventId);
    if (!event || event.status === "sent" || event.status === "sending") return null;
    if (event.attempts >= MAX_NOTIFICATION_ATTEMPTS) {
      await ctx.db.patch("automationEvents", eventId, { status: "failed" });
      return null;
    }
    await ctx.db.patch("automationEvents", eventId, {
      status: "sending",
      attempts: event.attempts + 1,
      lastError: undefined,
    });
    if (!event.recipientEmail) {
      return {
        eventId: event._id,
        type: event.eventType,
        recipientEmail: "",
        toolName: event.toolName,
        startDate: event.startDate,
        endDate: event.endDate,
      };
    }
    return {
      eventId: event._id,
      type: event.eventType,
      recipientEmail: event.recipientEmail,
      toolName: event.toolName,
      startDate: event.startDate,
      endDate: event.endDate,
    };
  },
});

export const finishNotificationAttempt = internalMutation({
  args: {
    eventId: requestEventId,
    success: v.boolean(),
    error: v.optional(v.string()),
    retryable: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const event = await ctx.db.get("automationEvents", args.eventId);
    if (!event || event.status === "sent") return null;
    if (args.success) {
      await ctx.db.patch("automationEvents", args.eventId, {
        status: "sent",
        sentAt: Date.now(),
        lastError: undefined,
      });
      return null;
    }
    const exhausted = !args.retryable || event.attempts >= MAX_NOTIFICATION_ATTEMPTS;
    await ctx.db.patch("automationEvents", args.eventId, {
      status: exhausted ? "failed" : "pending",
      lastError: args.error?.slice(0, 500) ?? "Notification delivery failed",
    });
    if (!exhausted) {
      const delayMs = 1_000 * 2 ** (event.attempts - 1);
      await ctx.scheduler.runAfter(delayMs, internal.automation.sendRequestNotification, {
        eventId: args.eventId,
      });
    }
    return null;
  },
});

export const claimRequestNotification = internalMutation({
  args: { eventId: requestEventId },
  returns: v.boolean(),
  handler: async (ctx, { eventId }) => {
    const event = await ctx.db.get("automationEvents", eventId);
    if (!event || event.status !== "sending" || event.notificationClaimedAt !== undefined) return false;
    await ctx.db.patch("automationEvents", eventId, { notificationClaimedAt: Date.now() });
    return true;
  },
});

export const sendRequestNotification = internalAction({
  args: { eventId: requestEventId },
  returns: v.null(),
  handler: async (ctx, { eventId }) => {
    const event = await ctx.runMutation(internal.automation.beginNotificationAttempt, { eventId });
    if (!event) return null;
    if (!event.recipientEmail) {
      await ctx.runMutation(internal.automation.finishNotificationAttempt, {
        eventId,
        success: false,
        retryable: false,
        error: "Notification recipient has no email address",
      });
      return null;
    }
    if (!env.N8N_HMAC_SECRET || !env.N8N_REQUEST_WEBHOOK_URL) {
      await ctx.runMutation(internal.automation.finishNotificationAttempt, {
        eventId,
        success: false,
        retryable: true,
        error: "N8N_HMAC_SECRET or N8N_REQUEST_WEBHOOK_URL is not configured",
      });
      return null;
    }

    try {
      const rawBody = JSON.stringify(event);
      const timestamp = String(Date.now());
      const signature = await signRawBody(env.N8N_HMAC_SECRET, timestamp, bytesFromUtf8(rawBody));
      const response = await fetch(env.N8N_REQUEST_WEBHOOK_URL, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-lendloop-timestamp": timestamp,
          "x-lendloop-signature": signature,
        },
        body: rawBody,
      });
      const responseBody = new Uint8Array(await response.arrayBuffer());
      const responseTimestamp = response.headers.get("x-lendloop-timestamp");
      const responseSignature = response.headers.get("x-lendloop-signature");
      const validResponseSignature = await verifyRawBodySignature({
        secret: env.N8N_HMAC_SECRET,
        timestamp: responseTimestamp,
        signature: responseSignature,
        rawBody: responseBody,
        now: Date.now(),
      });
      if (!response.ok || !validResponseSignature) {
        throw new Error(`n8n response failed authentication or returned ${response.status}`);
      }
      await ctx.runMutation(internal.automation.finishNotificationAttempt, {
        eventId,
        success: true,
        retryable: false,
      });
    } catch (error) {
      await ctx.runMutation(internal.automation.finishNotificationAttempt, {
        eventId,
        success: false,
        retryable: true,
        error: error instanceof Error ? error.message : "Unknown notification failure",
      });
    }
    return null;
  },
});

export const overduePage = internalQuery({
  args: { today: v.number(), paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(overdueLoan),
  handler: async (ctx, { today, paginationOpts }) => {
    const date = new Date(today).toISOString().slice(0, 10);
    const result = await ctx.db
      .query("requests")
      .withIndex("by_status_end", (q) => q.eq("status", "approved").lt("endDate", today))
      .paginate(paginationOpts);
    const page = await Promise.all(result.page.map(async (request) => {
      const listing = await ctx.db.get("listings", request.listingId);
      const lender = await ctx.db.get("users", request.ownerId);
      return {
        requestId: request._id,
        recipientEmail: lender?.email ?? "",
        toolName: listing?.name ?? "Removed tool",
        startDate: request.startDate,
        endDate: request.endDate,
        date,
      };
    }));
    return { ...result, page };
  },
});

export const claimReminder = internalMutation({
  args: { requestId: reminderRequestId, date: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { requestId, date }) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ConvexError("Invalid reminder date");
    const request = await ctx.db.get("requests", requestId);
    if (
      !request ||
      request.status !== "approved" ||
      request.endDate >= todayUtcMidnightInNairobi() ||
      date !== new Date(todayUtcMidnightInNairobi()).toISOString().slice(0, 10)
    ) return false;
    const key = `${requestId}:${date}`;
    const existing = await ctx.db
      .query("reminders")
      .withIndex("by_key", (q) => q.eq("key", key))
      .unique();
    if (existing) return false;
    await ctx.db.insert("reminders", {
      requestId,
      key,
      date,
      status: "claimed",
      claimedAt: Date.now(),
    });
    return true;
  },
});

export const writeReminderResult = internalMutation({
  args: { requestId: reminderRequestId, date: v.string(), result: reminderResult, error: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const key = `${args.requestId}:${args.date}`;
    const reminder = await ctx.db
      .query("reminders")
      .withIndex("by_key", (q) => q.eq("key", key))
      .unique();
    if (!reminder) throw new ConvexError("Reminder was not claimed");
    if (reminder.status === args.result) return null;
    if (reminder.status !== "claimed") throw new ConvexError("Reminder result conflicts with prior write-back");
    await ctx.db.patch("reminders", reminder._id, {
      status: args.result,
      sentAt: args.result === "sent" ? Date.now() : undefined,
      lastError: args.result === "failed" ? args.error?.slice(0, 500) ?? "Reminder send failed" : undefined,
    });
    return null;
  },
});

