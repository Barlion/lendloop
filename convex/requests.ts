import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { writeNotificationEvent } from "./lib/automationEvents";
import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import type { QueryCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { category } from "./schema";
import { requireUser } from "./lib/auth";
import { hasStartedApprovedLoan } from "./lib/availability";
import { isUtcCalendarDay, todayUtcMidnightInNairobi } from "./lib/dates";
import { consumeRateLimit } from "./lib/rateLimit";

const status = v.union(
  v.literal("pending"),
  v.literal("approved"),
  v.literal("declined"),
  v.literal("returned"),
);

const requestId = v.id("requests");
const activityRow = v.object({
  label: v.string(),
  status: v.string(),
  occurredAt: v.number(),
});
const viewRow = v.object({
  id: requestId,
  listingName: v.string(),
  category,
  otherUserName: v.string(),
  startDate: v.number(),
  endDate: v.number(),
  status,
  activity: v.array(activityRow),
});

const adminLoanRow = v.object({
  id: requestId,
  listingId: v.id("listings"),
  listingName: v.string(),
  category,
  lenderName: v.string(),
  lenderTrusted: v.boolean(),
  borrowerName: v.string(),
  startDate: v.number(),
  endDate: v.number(),
  status,
  activity: v.array(activityRow),
});

async function requireAdmin(ctx: QueryCtx) {
  const user = await requireUser(ctx);
  if (user.role !== "admin") throw new ConvexError("Not allowed");
  return user;
}

async function recentAutomationActivity(ctx: QueryCtx, id: Id<"requests">) {
  const events = await ctx.db
    .query("automationEvents")
    .withIndex("by_request", (q) => q.eq("requestId", id))
    .order("desc")
    .take(5);
  const reminders = await ctx.db
    .query("reminders")
    .withIndex("by_request", (q) => q.eq("requestId", id))
    .order("desc")
    .take(5);
  return [
    ...events.map((event) => ({
      label: `${event.eventType.replaceAll("_", " ")} notification`,
      status: event.status,
      occurredAt: event.sentAt ?? event.createdAt,
    })),
    ...reminders.map((reminder) => ({
      label: "overdue reminder",
      status: reminder.status,
      occurredAt: reminder.sentAt ?? reminder.claimedAt,
    })),
  ].sort((a, b) => b.occurredAt - a.occurredAt).slice(0, 5);
}

async function hasApprovedOverlap(
  ctx: QueryCtx,
  listingId: Id<"listings">,
  startDate: number,
  endDate: number,
) {
  const overlap = await ctx.db
    .query("requests")
    .withIndex("by_listing_status", (q) =>
      q.eq("listingId", listingId).eq("status", "approved"),
    )
    .filter((q) =>
      q.and(q.lte(q.field("startDate"), endDate), q.gte(q.field("endDate"), startDate)),
    )
    .first();
  return overlap !== null;
}

async function hasDuplicatePendingRequest(
  ctx: QueryCtx,
  listingId: Id<"listings">,
  borrowerId: Id<"users">,
  startDate: number,
  endDate: number,
) {
  const duplicate = await ctx.db
    .query("requests")
    .withIndex("by_listing_status", (q) =>
      q.eq("listingId", listingId).eq("status", "pending"),
    )
    .filter((q) =>
      q.and(
        q.eq(q.field("borrowerId"), borrowerId),
        q.lte(q.field("startDate"), endDate),
        q.gte(q.field("endDate"), startDate),
      ),
    )
    .first();
  return duplicate !== null;
}

function validateDateRange(startDate: number, endDate: number, today: number) {
  if (!isUtcCalendarDay(startDate) || !isUtcCalendarDay(endDate)) {
    throw new ConvexError("Dates must be UTC calendar days");
  }
  if (startDate < today) throw new ConvexError("Start date cannot be in the past");
  if (endDate < startDate) throw new ConvexError("End date must be on or after the start date");
}

async function getRequestOrThrow(
  ctx: QueryCtx,
  id: Id<"requests">,
) {
  const request = await ctx.db.get("requests", id);
  if (!request) throw new ConvexError("Request not found");
  return request;
}

export const create = mutation({
  args: {
    listingId: v.id("listings"),
    startDate: v.number(),
    endDate: v.number(),
  },
  returns: requestId,
  handler: async (ctx, args) => {
    const borrower = await requireUser(ctx);
    const listing = await ctx.db.get("listings", args.listingId);
    if (!listing || listing.removed) throw new ConvexError("Listing not found");
    if (listing.ownerId === borrower._id) throw new ConvexError("You cannot borrow your own tool");

    const today = todayUtcMidnightInNairobi();
    validateDateRange(args.startDate, args.endDate, today);

    if (await hasStartedApprovedLoan(ctx, listing._id, today)) {
      throw new ConvexError("This tool has an unreturned loan in progress");
    }
    if (await hasApprovedOverlap(ctx, listing._id, args.startDate, args.endDate)) {
      throw new ConvexError("These dates overlap an approved loan");
    }
    if (await hasDuplicatePendingRequest(ctx, listing._id, borrower._id, args.startDate, args.endDate)) {
      throw new ConvexError("You already have an overlapping pending request for this tool");
    }
    await consumeRateLimit(ctx, borrower._id, "request");

    const requestId = await ctx.db.insert("requests", {
      listingId: listing._id,
      ownerId: listing.ownerId,
      borrowerId: borrower._id,
      startDate: args.startDate,
      endDate: args.endDate,
      status: "pending",
    });
    await writeNotificationEvent(ctx, {
      requestId,
      eventType: "request_created",
      recipientId: listing.ownerId,
      toolName: listing.name,
      startDate: args.startDate,
      endDate: args.endDate,
    });
    return requestId;
  },
});

export const approve = mutation({
  args: { requestId },
  returns: v.null(),
  handler: async (ctx, { requestId: id }) => {
    const user = await requireUser(ctx);
    const request = await getRequestOrThrow(ctx, id);
    if (request.ownerId !== user._id) throw new ConvexError("Not allowed");
    if (request.status !== "pending") throw new ConvexError("Only pending requests can be approved");

    const listing = await ctx.db.get("listings", request.listingId);
    if (!listing || listing.removed) throw new ConvexError("Listing not found");

    const today = todayUtcMidnightInNairobi();
    if (request.startDate < today) throw new ConvexError("This request has already started");
    if (await hasStartedApprovedLoan(ctx, listing._id, today)) {
      throw new ConvexError("This tool has an unreturned loan in progress");
    }
    if (await hasApprovedOverlap(ctx, listing._id, request.startDate, request.endDate)) {
      throw new ConvexError("These dates overlap an approved loan");
    }

    await ctx.db.patch("requests", id, { status: "approved" });
    await writeNotificationEvent(ctx, {
      requestId: id,
      eventType: "approved",
      recipientId: request.borrowerId,
      toolName: listing.name,
      startDate: request.startDate,
      endDate: request.endDate,
    });
    return null;
  },
});

export const decline = mutation({
  args: { requestId },
  returns: v.null(),
  handler: async (ctx, { requestId: id }) => {
    const user = await requireUser(ctx);
    const request = await getRequestOrThrow(ctx, id);
    if (request.ownerId !== user._id) throw new ConvexError("Not allowed");
    if (request.status !== "pending") throw new ConvexError("Only pending requests can be declined");
    await ctx.db.patch("requests", id, { status: "declined" });
    const listing = await ctx.db.get("listings", request.listingId);
    await writeNotificationEvent(ctx, {
      requestId: id,
      eventType: "declined",
      recipientId: request.borrowerId,
      toolName: listing?.name ?? "Removed tool",
      startDate: request.startDate,
      endDate: request.endDate,
    });
    return null;
  },
});

export const markReturned = mutation({
  args: { requestId },
  returns: v.null(),
  handler: async (ctx, { requestId: id }) => {
    const user = await requireUser(ctx);
    const request = await getRequestOrThrow(ctx, id);
    if (request.ownerId !== user._id) throw new ConvexError("Not allowed");
    if (request.status !== "approved") throw new ConvexError("Only approved loans can be returned");
    await ctx.db.patch("requests", id, { status: "returned" });
    const listing = await ctx.db.get("listings", request.listingId);
    await writeNotificationEvent(ctx, {
      requestId: id,
      eventType: "returned",
      recipientId: request.borrowerId,
      toolName: listing?.name ?? "Removed tool",
      startDate: request.startDate,
      endDate: request.endDate,
    });
    return null;
  },
});

export const myRequests = query({
  args: {},
  returns: v.array(viewRow),
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const requests = await ctx.db
      .query("requests")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", user._id))
      .order("desc")
      .take(100);
    return await Promise.all(requests.map(async (request) => {
      const listing = await ctx.db.get("listings", request.listingId);
      const owner = await ctx.db.get("users", request.ownerId);
      const activity = await recentAutomationActivity(ctx, request._id);
      return {
        id: request._id,
        listingName: listing?.name ?? "Removed tool",
        category: listing?.category ?? "other",
        otherUserName: owner?.name ?? "Neighbour",
        startDate: request.startDate,
        endDate: request.endDate,
        status: request.status,
        activity,
      };
    }));
  },
});

export const incoming = query({
  args: {},
  returns: v.array(viewRow),
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const requests = await ctx.db
      .query("requests")
      .withIndex("by_owner", (q) => q.eq("ownerId", user._id))
      .order("desc")
      .take(100);
    return await Promise.all(requests.map(async (request) => {
      const listing = await ctx.db.get("listings", request.listingId);
      const borrower = await ctx.db.get("users", request.borrowerId);
      const activity = await recentAutomationActivity(ctx, request._id);
      return {
        id: request._id,
        listingName: listing?.name ?? "Removed tool",
        category: listing?.category ?? "other",
        otherUserName: borrower?.name ?? "Neighbour",
        startDate: request.startDate,
        endDate: request.endDate,
        status: request.status,
        activity,
      };
    }));
  },
});

export const adminLoans = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(adminLoanRow),
  handler: async (ctx, { paginationOpts }) => {
    await requireAdmin(ctx);
    const result = await ctx.db.query("requests").order("desc").paginate(paginationOpts);
    const page = await Promise.all(result.page.map(async (request) => {
      const listing = await ctx.db.get("listings", request.listingId);
      const lender = await ctx.db.get("users", request.ownerId);
      const borrower = await ctx.db.get("users", request.borrowerId);
      const activity = await recentAutomationActivity(ctx, request._id);
      return {
        id: request._id,
        listingId: request.listingId,
        listingName: listing?.name ?? "Removed tool",
        category: listing?.category ?? "other",
        lenderName: lender?.name ?? "Neighbour",
        lenderTrusted: lender?.trustedLender ?? false,
        borrowerName: borrower?.name ?? "Neighbour",
        startDate: request.startDate,
        endDate: request.endDate,
        status: request.status,
        activity,
      };
    }));
    return { ...result, page };
  },
});

const auditAction = v.union(v.literal("listing_removed"), v.literal("lender_trusted"));
const auditRow = v.object({
  id: v.id("auditLogs"),
  action: auditAction,
  actorName: v.string(),
  listingName: v.string(),
  createdAt: v.number(),
});

export const adminAuditLog = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(auditRow),
  handler: async (ctx, { paginationOpts }) => {
    await requireAdmin(ctx);
    const result = await ctx.db
      .query("auditLogs")
      .withIndex("by_created_at")
      .order("desc")
      .paginate(paginationOpts);
    const page = await Promise.all(result.page.map(async (record) => {
      const actor = await ctx.db.get("users", record.actorId);
      const listing = await ctx.db.get("listings", record.listingId);
      return {
        id: record._id,
        action: record.action,
        actorName: actor?.name ?? "Former user",
        listingName: listing?.name ?? "Removed tool",
        createdAt: record.createdAt,
      };
    }));
    return { ...result, page };
  },
});

export const markLenderTrusted = mutation({
  args: { listingId: v.id("listings") },
  returns: v.null(),
  handler: async (ctx, { listingId }) => {
    const admin = await requireAdmin(ctx);
    const listing = await ctx.db.get("listings", listingId);
    if (!listing) throw new ConvexError("Listing not found");
    const lender = await ctx.db.get("users", listing.ownerId);
    if (!lender) throw new ConvexError("Lender not found");
    if (!lender.trustedLender) {
      await ctx.db.patch("users", lender._id, { trustedLender: true });
      await ctx.db.insert("auditLogs", {
        actorId: admin._id,
        action: "lender_trusted",
        listingId,
        createdAt: Date.now(),
      });
    }
    return null;
  },
});
