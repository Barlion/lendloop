/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { bytesFromUtf8, signRawBody, verifyRawBodySignature } from "./lib/hmac";
import { todayUtcMidnightInNairobi } from "./lib/dates";

const modules = import.meta.glob("./**/*.ts");
const secret = "test-only-hmac-secret-not-for-production";

async function seedEvent(t: ReturnType<typeof convexTest>) {
  return t.run(async (ctx) => {
    const ownerId = await ctx.db.insert("users", {
      tokenIdentifier: "clerk|automation-owner",
      name: "Lender",
      email: "lender@example.test",
      role: "user",
      trustedLender: false,
    });
    const borrowerId = await ctx.db.insert("users", {
      tokenIdentifier: "clerk|automation-borrower",
      name: "Borrower",
      role: "user",
      trustedLender: false,
    });
    const listingId = await ctx.db.insert("listings", {
      ownerId,
      name: "Spade",
      category: "garden",
      condition: "good",
      description: "Steel spade",
      removed: false,
    });
    const requestId = await ctx.db.insert("requests", {
      listingId,
      ownerId,
      borrowerId,
      startDate: Date.UTC(2027, 0, 5),
      endDate: Date.UTC(2027, 0, 6),
      status: "pending",
    });
    const eventId = await ctx.db.insert("automationEvents", {
      requestId,
      eventType: "request_created",
      recipientEmail: "lender@example.test",
      toolName: "Spade",
      startDate: Date.UTC(2027, 0, 5),
      endDate: Date.UTC(2027, 0, 6),
      status: "pending",
      attempts: 0,
      createdAt: Date.UTC(2027, 0, 1),
    });
    return { eventId, requestId, ownerId, borrowerId, listingId };
  });
}

describe("signed automation and idempotency", () => {
  it("verifies HMAC over the exact raw bytes and rejects altered bodies", async () => {
    const timestamp = "1800000000000";
    const rawBody = bytesFromUtf8('{"name":"spade"}');
    const signature = await signRawBody(secret, timestamp, rawBody);
    expect(await verifyRawBodySignature({
      secret,
      timestamp,
      signature,
      rawBody,
      now: Number(timestamp) + 1000,
    })).toBe(true);
    expect(await verifyRawBodySignature({
      secret,
      timestamp,
      signature,
      rawBody: bytesFromUtf8('{ "name": "spade" }'),
      now: Number(timestamp) + 1000,
    })).toBe(false);
  });

  it("rejects bad signatures and timestamps older than five minutes", async () => {
    const timestamp = "1800000000000";
    const rawBody = bytesFromUtf8("payload");
    const signature = await signRawBody(secret, timestamp, rawBody);
    expect(await verifyRawBodySignature({
      secret,
      timestamp,
      signature: "sha256=" + "0".repeat(64),
      rawBody,
      now: Number(timestamp),
    })).toBe(false);
    expect(await verifyRawBodySignature({
      secret,
      timestamp,
      signature,
      rawBody,
      now: Number(timestamp) + 5 * 60 * 1000 + 1,
    })).toBe(false);
  });

  it("claims a request notification once, before the downstream send", async () => {
    const t = convexTest(schema, modules);
    const { eventId } = await seedEvent(t);
    await t.mutation(internal.automation.beginNotificationAttempt, { eventId });
    await expect(t.mutation(internal.automation.claimRequestNotification, { eventId })).resolves.toBe(true);
    await expect(t.mutation(internal.automation.claimRequestNotification, { eventId })).resolves.toBe(false);
  });

  it("records notification retry failures and stops after three attempts", async () => {
    const t = convexTest(schema, modules);
    const { eventId } = await seedEvent(t);
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const event = await t.mutation(internal.automation.beginNotificationAttempt, { eventId });
      expect(event?.eventId).toBe(eventId);
      await t.mutation(internal.automation.finishNotificationAttempt, {
        eventId,
        success: false,
        retryable: true,
        error: `simulated network failure ${attempt}`,
      });
    }
    const stored = await t.run((ctx) => ctx.db.get("automationEvents", eventId));
    expect(stored).toMatchObject({
      status: "failed",
      attempts: 3,
      lastError: "simulated network failure 3",
    });
    await expect(t.mutation(internal.automation.beginNotificationAttempt, { eventId })).resolves.toBeNull();
  });

  it("claims one reminder per request and calendar date; duplicate write-backs are idempotent", async () => {
    const t = convexTest(schema, modules);
    const { requestId, ownerId, borrowerId, listingId } = await seedEvent(t);
    const today = todayUtcMidnightInNairobi();
    const day = 24 * 60 * 60 * 1000;
    const overdueId = await t.run((ctx) => ctx.db.insert("requests", {
      listingId,
      ownerId,
      borrowerId,
      startDate: today - 2 * day,
      endDate: today - day,
      status: "approved",
    }));
    const date = new Date(today).toISOString().slice(0, 10);
    await expect(t.mutation(internal.automation.claimReminder, { requestId: overdueId, date })).resolves.toBe(true);
    await expect(t.mutation(internal.automation.claimReminder, { requestId: overdueId, date })).resolves.toBe(false);
    await t.mutation(internal.automation.writeReminderResult, {
      requestId: overdueId,
      date,
      result: "sent",
    });
    await expect(t.mutation(internal.automation.writeReminderResult, {
      requestId: overdueId,
      date,
      result: "sent",
    })).resolves.toBeNull();
    await expect(t.mutation(internal.automation.writeReminderResult, {
      requestId: overdueId,
      date,
      result: "failed",
    })).rejects.toThrow("conflicts");
    const row = await t.run((ctx) => ctx.db.query("reminders").withIndex("by_request", (q) => q.eq("requestId", overdueId)).unique());
    expect(row).toMatchObject({ status: "sent", key: `${overdueId}:${date}` });
    expect(requestId).not.toBe(overdueId);
  });

  it("does not claim reminders for requests that are not approved", async () => {
    const t = convexTest(schema, modules);
    const { requestId } = await seedEvent(t);
    const date = new Date(todayUtcMidnightInNairobi()).toISOString().slice(0, 10);
    await expect(t.mutation(internal.automation.claimReminder, {
      requestId: requestId as Id<"requests">,
      date,
    })).resolves.toBe(false);
  });
});
