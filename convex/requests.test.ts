/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { todayUtcMidnightInNairobi } from "./lib/dates";

const modules = import.meta.glob("./**/*.ts");
const day = 24 * 60 * 60 * 1000;

async function seedScenario(t: ReturnType<typeof convexTest>) {
  return t.run(async (ctx) => {
    const ownerId = await ctx.db.insert("users", {
      tokenIdentifier: "clerk|loan-owner",
      name: "Loan Owner",
      email: "owner@example.test",
      role: "user",
      trustedLender: false,
    });
    const borrowerId = await ctx.db.insert("users", {
      tokenIdentifier: "clerk|loan-borrower",
      name: "Loan Borrower",
      email: "borrower@example.test",
      role: "user",
      trustedLender: false,
    });
    const otherId = await ctx.db.insert("users", {
      tokenIdentifier: "clerk|loan-other",
      name: "Other Neighbour",
      email: "other@example.test",
      role: "user",
      trustedLender: false,
    });
    const adminId = await ctx.db.insert("users", {
      tokenIdentifier: "clerk|loan-admin",
      name: "Admin Neighbour",
      role: "admin",
      trustedLender: false,
    });
    const listingId = await ctx.db.insert("listings", {
      ownerId,
      name: "Cordless drill",
      category: "power_tools",
      condition: "good",
      description: "With charger",
      removed: false,
    });
    return { ownerId, borrowerId, otherId, adminId, listingId };
  });
}

async function eventsFor(t: ReturnType<typeof convexTest>, requestId: Id<"requests">) {
  return t.run((ctx) => ctx.db
    .query("automationEvents")
    .collect().then((rows) => rows.filter((row) => row.requestId === requestId)));
}

async function seedRequest(
  t: ReturnType<typeof convexTest>,
  values: {
    listingId: Id<"listings">;
    ownerId: Id<"users">;
    borrowerId: Id<"users">;
    startDate: number;
    endDate: number;
    status: "pending" | "approved" | "declined" | "returned";
  },
) {
  return t.run((ctx) => ctx.db.insert("requests", values));
}

function as(t: ReturnType<typeof convexTest>, token: string, name = token) {
  return t.withIdentity({ tokenIdentifier: token, name });
}

describe("loan requests and permissions", () => {
  it("rejects signed-out and unregistered borrowers", async () => {
    const t = convexTest(schema, modules);
    const { listingId } = await seedScenario(t);
    const today = todayUtcMidnightInNairobi();
    const args = { listingId, startDate: today, endDate: today };

    await expect(t.mutation(api.requests.create, args)).rejects.toThrow("Not signed in");
    await expect(as(t, "clerk|not-stored").mutation(api.requests.create, args))
      .rejects.toThrow("User not registered");
  });

  it("rate limits valid request creation per borrower", async () => {
    const t = convexTest(schema, modules);
    const { listingId, ownerId } = await seedScenario(t);
    const borrower = as(t, "clerk|loan-borrower");
    const listingIds = await t.run(async (ctx) => {
      const more = await Promise.all(Array.from({ length: 10 }, (_, index) => ctx.db.insert("listings", {
        ownerId,
        name: `Tool ${index + 1}`,
        category: "other",
        condition: "good",
        description: "Test tool",
        removed: false,
      })));
      return [listingId, ...more];
    });
    const today = todayUtcMidnightInNairobi();

    for (const id of listingIds.slice(0, 10)) {
      await borrower.mutation(api.requests.create, {
        listingId: id,
        startDate: today + 10 * day,
        endDate: today + 10 * day,
      });
    }
    await expect(borrower.mutation(api.requests.create, {
      listingId: listingIds[10]!,
      startDate: today + 10 * day,
      endDate: today + 10 * day,
    })).rejects.toThrow("Hourly request limit reached");

    const counter = await t.run((ctx) => ctx.db.query("rateLimits").withIndex("by_key").unique());
    expect(counter?.count).toBe(10);
  });

  it("rejects self-borrowing, past starts, non-calendar dates, and reversed ranges", async () => {
    const t = convexTest(schema, modules);
    const { listingId, ownerId } = await seedScenario(t);
    const owner = as(t, "clerk|loan-owner");
    const borrower = as(t, "clerk|loan-borrower");
    const today = todayUtcMidnightInNairobi();

    await expect(owner.mutation(api.requests.create, {
      listingId,
      startDate: today,
      endDate: today,
    })).rejects.toThrow("own tool");
    expect(ownerId).toBeTruthy();

    await expect(borrower.mutation(api.requests.create, {
      listingId,
      startDate: today - day,
      endDate: today,
    })).rejects.toThrow("past");
    await expect(borrower.mutation(api.requests.create, {
      listingId,
      startDate: today + 1,
      endDate: today + day,
    })).rejects.toThrow("UTC calendar days");
    await expect(borrower.mutation(api.requests.create, {
      listingId,
      startDate: today + 2 * day,
      endDate: today + day,
    })).rejects.toThrow("on or after");
  });

  it("derives owner, borrower, and pending status on a new request", async () => {
    const t = convexTest(schema, modules);
    const { listingId, ownerId, borrowerId } = await seedScenario(t);
    const borrower = as(t, "clerk|loan-borrower");
    const today = todayUtcMidnightInNairobi();
    const requestId = await borrower.mutation(api.requests.create, {
      listingId,
      startDate: today,
      endDate: today + day,
    });

    const request = await t.run((ctx) => ctx.db.get("requests", requestId));
    expect(request).toMatchObject({
      listingId,
      ownerId,
      borrowerId,
      startDate: today,
      endDate: today + day,
      status: "pending",
    });
    await expect(eventsFor(t, requestId)).resolves.toMatchObject([{
      eventType: "request_created",
      recipientEmail: "owner@example.test",
      toolName: "Cordless drill",
      startDate: today,
      endDate: today + day,
      status: "pending",
    }]);
    await expect(borrower.mutation(api.requests.create, {
      listingId,
      startDate: today,
      endDate: today,
      ownerId,
      borrowerId,
      status: "approved",
    } as never)).rejects.toThrow();
  });

  it("writes approved, declined, and returned events for the borrower in each status mutation", async () => {
    const t = convexTest(schema, modules);
    const { listingId, ownerId, borrowerId } = await seedScenario(t);
    const owner = as(t, "clerk|loan-owner");
    const today = todayUtcMidnightInNairobi();
    const approvedId = await seedRequest(t, {
      listingId,
      ownerId,
      borrowerId,
      startDate: today + day,
      endDate: today + 2 * day,
      status: "pending",
    });
    const declinedId = await seedRequest(t, {
      listingId,
      ownerId,
      borrowerId,
      startDate: today + 4 * day,
      endDate: today + 5 * day,
      status: "pending",
    });

    await owner.mutation(api.requests.approve, { requestId: approvedId });
    await owner.mutation(api.requests.decline, { requestId: declinedId });
    await owner.mutation(api.requests.markReturned, { requestId: approvedId });

    await expect(eventsFor(t, approvedId)).resolves.toMatchObject([
      { eventType: "approved", recipientEmail: "borrower@example.test", toolName: "Cordless drill" },
      { eventType: "returned", recipientEmail: "borrower@example.test", toolName: "Cordless drill" },
    ]);
    await expect(eventsFor(t, declinedId)).resolves.toMatchObject([
      { eventType: "declined", recipientEmail: "borrower@example.test", toolName: "Cordless drill" },
    ]);
  });

  it("writes declined notifications for borrowers when a listing removal declines pending requests", async () => {
    const t = convexTest(schema, modules);
    const { listingId, ownerId, borrowerId, otherId } = await seedScenario(t);
    const owner = as(t, "clerk|loan-owner");
    const today = todayUtcMidnightInNairobi();
    const firstRequestId = await seedRequest(t, {
      listingId,
      ownerId,
      borrowerId,
      startDate: today + day,
      endDate: today + 2 * day,
      status: "pending",
    });
    const secondRequestId = await seedRequest(t, {
      listingId,
      ownerId,
      borrowerId: otherId,
      startDate: today + 3 * day,
      endDate: today + 4 * day,
      status: "pending",
    });

    await owner.mutation(api.listings.remove, { id: listingId });

    await expect(eventsFor(t, firstRequestId)).resolves.toMatchObject([{
      eventType: "declined",
      recipientEmail: "borrower@example.test",
      toolName: "Cordless drill",
    }]);
    const secondEvents = await eventsFor(t, secondRequestId);
    expect(secondEvents).toMatchObject([{ eventType: "declined", recipientEmail: "other@example.test" }]);
  });

  it("blocks approved overlaps but allows a non-overlapping future booking", async () => {
    const t = convexTest(schema, modules);
    const { listingId, ownerId, otherId } = await seedScenario(t);
    const borrower = as(t, "clerk|loan-borrower");
    const other = as(t, "clerk|loan-other");
    const today = todayUtcMidnightInNairobi();
    await seedRequest(t, {
      listingId,
      ownerId,
      borrowerId: otherId,
      startDate: today + 5 * day,
      endDate: today + 7 * day,
      status: "approved",
    });

    await expect(borrower.mutation(api.requests.create, {
      listingId,
      startDate: today + 7 * day,
      endDate: today + 8 * day,
    })).rejects.toThrow("overlap");

    const futureRequest = await other.mutation(api.requests.create, {
      listingId,
      startDate: today + 8 * day,
      endDate: today + 9 * day,
    });
    expect(futureRequest).toBeTruthy();
  });

  it("blocks a new request while a started approved loan is still unreturned, including overdue loans", async () => {
    const t = convexTest(schema, modules);
    const { listingId, ownerId, borrowerId, otherId } = await seedScenario(t);
    const borrower = as(t, "clerk|loan-borrower");
    const today = todayUtcMidnightInNairobi();
    await seedRequest(t, {
      listingId,
      ownerId,
      borrowerId: otherId,
      startDate: today - 3 * day,
      endDate: today - day,
      status: "approved",
    });

    await expect(borrower.mutation(api.requests.create, {
      listingId,
      startDate: today + 5 * day,
      endDate: today + 6 * day,
    })).rejects.toThrow("unreturned loan");
    expect(borrowerId).toBeTruthy();
  });

  it("blocks duplicate pending overlap by the same borrower but permits another borrower", async () => {
    const t = convexTest(schema, modules);
    const { listingId } = await seedScenario(t);
    const borrower = as(t, "clerk|loan-borrower");
    const other = as(t, "clerk|loan-other");
    const today = todayUtcMidnightInNairobi();

    await borrower.mutation(api.requests.create, {
      listingId,
      startDate: today + day,
      endDate: today + 3 * day,
    });
    await expect(borrower.mutation(api.requests.create, {
      listingId,
      startDate: today + 3 * day,
      endDate: today + 4 * day,
    })).rejects.toThrow("overlapping pending");

    const otherRequest = await other.mutation(api.requests.create, {
      listingId,
      startDate: today + day,
      endDate: today + 3 * day,
    });
    expect(otherRequest).toBeTruthy();
  });

  it("lets only the listing owner approve a pending request and rechecks overlap", async () => {
    const t = convexTest(schema, modules);
    const { listingId, ownerId, borrowerId, otherId } = await seedScenario(t);
    const owner = as(t, "clerk|loan-owner");
    const borrower = as(t, "clerk|loan-borrower");
    const today = todayUtcMidnightInNairobi();
    const requestId = await seedRequest(t, {
      listingId,
      ownerId,
      borrowerId,
      startDate: today + 2 * day,
      endDate: today + 3 * day,
      status: "pending",
    });

    await expect(borrower.mutation(api.requests.approve, { requestId }))
      .rejects.toThrow("Not allowed");
    await seedRequest(t, {
      listingId,
      ownerId,
      borrowerId: otherId,
      startDate: today + day,
      endDate: today + 2 * day,
      status: "approved",
    });
    await expect(owner.mutation(api.requests.approve, { requestId }))
      .rejects.toThrow("overlap");

    const afterFailure = await t.run((ctx) => ctx.db.get("requests", requestId));
    expect(afterFailure?.status).toBe("pending");
  });

  it("allows the owner to approve once and rejects invalid status transitions", async () => {
    const t = convexTest(schema, modules);
    const { listingId, ownerId, borrowerId } = await seedScenario(t);
    const owner = as(t, "clerk|loan-owner");
    const today = todayUtcMidnightInNairobi();
    const requestId = await seedRequest(t, {
      listingId,
      ownerId,
      borrowerId,
      startDate: today,
      endDate: today + day,
      status: "pending",
    });

    await owner.mutation(api.requests.approve, { requestId });
    await expect(owner.mutation(api.requests.approve, { requestId }))
      .rejects.toThrow("Only pending");
    await expect(owner.mutation(api.requests.decline, { requestId }))
      .rejects.toThrow("Only pending");
    await expect(as(t, "clerk|loan-borrower").mutation(api.requests.markReturned, { requestId }))
      .rejects.toThrow("Not allowed");
  });

  it("lets only the owner decline a pending request", async () => {
    const t = convexTest(schema, modules);
    const { listingId, ownerId, borrowerId } = await seedScenario(t);
    const owner = as(t, "clerk|loan-owner");
    const borrower = as(t, "clerk|loan-borrower");
    const today = todayUtcMidnightInNairobi();
    const requestId = await seedRequest(t, {
      listingId,
      ownerId,
      borrowerId,
      startDate: today + day,
      endDate: today + day,
      status: "pending",
    });

    await expect(borrower.mutation(api.requests.decline, { requestId }))
      .rejects.toThrow("Not allowed");
    await owner.mutation(api.requests.decline, { requestId });
    await expect(owner.mutation(api.requests.decline, { requestId }))
      .rejects.toThrow("Only pending");
    await expect(owner.mutation(api.requests.approve, { requestId }))
      .rejects.toThrow("Only pending");
  });

  it("allows only the listing owner to return an approved loan once", async () => {
    const t = convexTest(schema, modules);
    const { listingId, ownerId, borrowerId } = await seedScenario(t);
    const owner = as(t, "clerk|loan-owner");
    const borrower = as(t, "clerk|loan-borrower");
    const admin = as(t, "clerk|loan-admin");
    const today = todayUtcMidnightInNairobi();
    const requestId = await seedRequest(t, {
      listingId,
      ownerId,
      borrowerId,
      startDate: today - day,
      endDate: today - day,
      status: "approved",
    });

    await expect(borrower.mutation(api.requests.markReturned, { requestId }))
      .rejects.toThrow("Not allowed");
    await expect(admin.mutation(api.requests.markReturned, { requestId }))
      .rejects.toThrow("Not allowed");
    await owner.mutation(api.requests.markReturned, { requestId });
    await expect(owner.mutation(api.requests.markReturned, { requestId }))
      .rejects.toThrow("Only approved");
    const request = await t.run((ctx) => ctx.db.get("requests", requestId));
    expect(request?.status).toBe("returned");
  });

  it("scopes request history to borrower and listing owner without returning account identifiers", async () => {
    const t = convexTest(schema, modules);
    const { listingId, ownerId, borrowerId } = await seedScenario(t);
    const requestId = await seedRequest(t, {
      listingId,
      ownerId,
      borrowerId,
      startDate: todayUtcMidnightInNairobi(),
      endDate: todayUtcMidnightInNairobi() + day,
      status: "pending",
    });
    const borrower = as(t, "clerk|loan-borrower");
    const owner = as(t, "clerk|loan-owner");
    const other = as(t, "clerk|loan-other");

    const mine = await borrower.query(api.requests.myRequests, {});
    const incoming = await owner.query(api.requests.incoming, {});
    expect(mine).toMatchObject([{ id: requestId, listingName: "Cordless drill", otherUserName: "Loan Owner" }]);
    expect(incoming).toMatchObject([{ id: requestId, listingName: "Cordless drill", otherUserName: "Loan Borrower" }]);
    expect(await other.query(api.requests.myRequests, {})).toEqual([]);
    expect(await other.query(api.requests.incoming, {})).toEqual([]);
    expect(mine[0]).not.toHaveProperty("ownerId");
    expect(mine[0]).not.toHaveProperty("borrowerId");
    expect(mine[0]).not.toHaveProperty("email");
    await expect(t.query(api.requests.myRequests, {})).rejects.toThrow("Not signed in");
  });

  it("rejects signed-out direct calls to each loan action and the incoming view", async () => {
    const t = convexTest(schema, modules);
    const { listingId, ownerId, borrowerId } = await seedScenario(t);
    const today = todayUtcMidnightInNairobi();
    const pendingId = await seedRequest(t, {
      listingId,
      ownerId,
      borrowerId,
      startDate: today + day,
      endDate: today + day,
      status: "pending",
    });
    const approvedId = await seedRequest(t, {
      listingId,
      ownerId,
      borrowerId,
      startDate: today,
      endDate: today,
      status: "approved",
    });

    await expect(t.mutation(api.requests.approve, { requestId: pendingId }))
      .rejects.toThrow("Not signed in");
    await expect(t.mutation(api.requests.decline, { requestId: pendingId }))
      .rejects.toThrow("Not signed in");
    await expect(t.mutation(api.requests.markReturned, { requestId: approvedId }))
      .rejects.toThrow("Not signed in");
    await expect(t.query(api.requests.incoming, {})).rejects.toThrow("Not signed in");
  });

  it("rejects every invalid transition from pending, declined, and returned", async () => {
    const t = convexTest(schema, modules);
    const { listingId, ownerId, borrowerId } = await seedScenario(t);
    const owner = as(t, "clerk|loan-owner");
    const today = todayUtcMidnightInNairobi();
    const pendingId = await seedRequest(t, {
      listingId,
      ownerId,
      borrowerId,
      startDate: today + day,
      endDate: today + day,
      status: "pending",
    });
    const declinedId = await seedRequest(t, {
      listingId,
      ownerId,
      borrowerId,
      startDate: today - day,
      endDate: today - day,
      status: "declined",
    });
    const returnedId = await seedRequest(t, {
      listingId,
      ownerId,
      borrowerId,
      startDate: today - day,
      endDate: today - day,
      status: "returned",
    });

    await expect(owner.mutation(api.requests.markReturned, { requestId: pendingId }))
      .rejects.toThrow("Only approved");

    for (const requestId of [declinedId, returnedId]) {
      await expect(owner.mutation(api.requests.approve, { requestId }))
        .rejects.toThrow("Only pending");
      await expect(owner.mutation(api.requests.decline, { requestId }))
        .rejects.toThrow("Only pending");
      await expect(owner.mutation(api.requests.markReturned, { requestId }))
        .rejects.toThrow("Only approved");
    }
  });

  it("exposes admin profile and loan tools only to admins, and marks the listing owner trusted", async () => {
    const t = convexTest(schema, modules);
    const { listingId, ownerId, borrowerId } = await seedScenario(t);
    const today = todayUtcMidnightInNairobi();
    const requestId = await seedRequest(t, {
      listingId,
      ownerId,
      borrowerId,
      startDate: today,
      endDate: today + day,
      status: "approved",
    });
    await t.run(async (ctx) => {
      await ctx.db.insert("automationEvents", {
        requestId,
        eventType: "approved",
        recipientEmail: "borrower@example.test",
        toolName: "Cordless drill",
        startDate: today,
        endDate: today + day,
        status: "failed",
        attempts: 3,
        createdAt: Date.now() - day,
        lastError: "private upstream diagnostic",
      });
      await ctx.db.insert("reminders", {
        requestId,
        key: `${requestId}:2026-12-27`,
        date: "2026-12-27",
        status: "sent",
        claimedAt: Date.now() - day,
        sentAt: Date.now() - 60_000,
      });
    });
    const admin = as(t, "clerk|loan-admin");
    const owner = as(t, "clerk|loan-owner");
    const borrower = as(t, "clerk|loan-borrower");

    await expect(t.query(api.users.me, {})).rejects.toThrow("Not signed in");
    await expect(t.query(api.listings.adminList, { today })).rejects.toThrow("Not signed in");
    await expect(t.query(api.requests.adminLoans, {
      paginationOpts: { numItems: 10, cursor: null },
    })).rejects.toThrow("Not signed in");
    await expect(t.mutation(api.requests.markLenderTrusted, { listingId }))
      .rejects.toThrow("Not signed in");
    await expect(t.query(api.requests.adminAuditLog, {
      paginationOpts: { numItems: 10, cursor: null },
    })).rejects.toThrow("Not signed in");
    await expect(borrower.query(api.requests.adminLoans, {
      paginationOpts: { numItems: 10, cursor: null },
    })).rejects.toThrow("Not allowed");
    await expect(borrower.query(api.listings.adminList, { today })).rejects.toThrow("Not allowed");
    await expect(borrower.mutation(api.requests.markLenderTrusted, { listingId }))
      .rejects.toThrow("Not allowed");
    await expect(borrower.query(api.requests.adminAuditLog, {
      paginationOpts: { numItems: 10, cursor: null },
    })).rejects.toThrow("Not allowed");
    await expect(admin.query(api.listings.adminList, { today: today + 30 * day }))
      .rejects.toThrow("Availability date must be Nairobi today");

    const profile = await admin.query(api.users.me, {});
    const loans = await admin.query(api.requests.adminLoans, {
      paginationOpts: { numItems: 10, cursor: null },
    });
    const listings = await admin.query(api.listings.adminList, { today });
    expect(profile).toEqual({ role: "admin" });
    expect(loans.page).toMatchObject([{
      listingId,
      listingName: "Cordless drill",
      lenderName: "Loan Owner",
      lenderTrusted: false,
      borrowerName: "Loan Borrower",
      status: "approved",
      activity: [
        { label: "overdue reminder", status: "sent" },
        { label: "approved notification", status: "failed" },
      ],
    }]);
    expect(loans.page[0]).not.toHaveProperty("email");
    expect(loans.page[0]).not.toHaveProperty("tokenIdentifier");
    expect(loans.page[0]?.activity).not.toContainEqual(expect.objectContaining({ lastError: expect.anything() }));
    expect(listings).toMatchObject([{ id: listingId, ownerName: "Loan Owner", trustedLender: false }]);

    await admin.mutation(api.requests.markLenderTrusted, { listingId });
    const audit = await admin.query(api.requests.adminAuditLog, {
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(audit.page).toMatchObject([{ action: "lender_trusted", actorName: "Admin Neighbour", listingName: "Cordless drill" }]);
    expect(await owner.query(api.users.me, {})).toEqual({ role: "user" });
    expect((await admin.query(api.listings.adminList, { today }))[0]?.trustedLender).toBe(true);
  });
});
