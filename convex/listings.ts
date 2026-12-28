import { action, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { category, condition } from "./schema";
import { requireOwnListing, requireUser } from "./lib/auth";
import { hasStartedApprovedLoan } from "./lib/availability";
import { requireCurrentNairobiDay, todayUtcMidnightInNairobi } from "./lib/dates";
import { writeNotificationEvent } from "./lib/automationEvents";
import { consumeRateLimit } from "./lib/rateLimit";

const fields = { name: v.string(), category, condition, description: v.string() };

function clean(a: { name: string; description: string }) {
  const name = a.name.trim();
  const description = a.description.trim();
  if (!name || name.length > 80) throw new ConvexError("Name must be 1-80 characters");
  if (description.length > 500) throw new ConvexError("Description too long");
  return { name, description };
}

const publicListing = v.object({
  id: v.id("listings"),
  name: v.string(),
  category,
});
type PublicListingSummary = {
  id: Id<"listings">;
  name: string;
  category: Doc<"listings">["category"];
};

// Public: name and category only, no owner details or caller-selected date.
export const publicList = action({
  args: {},
  returns: v.array(publicListing),
  handler: async (ctx): Promise<PublicListingSummary[]> => {
    return ctx.runQuery(internal.publicListings.forDay, {
      today: todayUtcMidnightInNairobi(),
    });
  },
});

export const browse = query({
  args: { today: v.number() },
  returns: v.array(v.object({
    id: v.id("listings"),
    name: v.string(),
    category,
    available: v.boolean(),
  })),
  handler: async (ctx, { today }) => {
    requireCurrentNairobiDay(today);
    const rows = await ctx.db
      .query("listings")
      .withIndex("by_removed", (q) => q.eq("removed", false))
      .take(100);
    return Promise.all(rows.map(async (listing) => ({
      id: listing._id,
      name: listing.name,
      category: listing.category,
      available: !(await hasStartedApprovedLoan(ctx, listing._id, today)),
    })));
  },
});

export const myListings = query({
  args: { today: v.number() },
  returns: v.array(v.object({
    id: v.id("listings"),
    name: v.string(),
    category,
    condition,
    description: v.string(),
    available: v.boolean(),
  })),
  handler: async (ctx, { today }) => {
    requireCurrentNairobiDay(today);
    const user = await requireUser(ctx);
    const rows = await ctx.db
      .query("listings")
      .withIndex("by_owner", (q) => q.eq("ownerId", user._id))
      .order("desc")
      .take(100);
    const activeRows = rows.filter((listing) => !listing.removed);
    return Promise.all(activeRows.map(async (listing) => ({
        id: listing._id,
        name: listing.name,
        category: listing.category,
        condition: listing.condition,
        description: listing.description,
        available: !(await hasStartedApprovedLoan(ctx, listing._id, today)),
      })));
  },
});

export const adminList = query({
  args: { today: v.number() },
  returns: v.array(v.object({
    id: v.id("listings"),
    name: v.string(),
    category,
    condition,
    description: v.string(),
    ownerName: v.string(),
    trustedLender: v.boolean(),
    available: v.boolean(),
  })),
  handler: async (ctx, { today }) => {
    const admin = await requireUser(ctx);
    if (admin.role !== "admin") throw new ConvexError("Not allowed");
    requireCurrentNairobiDay(today);

    const listings = await ctx.db
      .query("listings")
      .withIndex("by_removed", (q) => q.eq("removed", false))
      .take(100);
    return Promise.all(listings.map(async (listing) => {
      const owner = await ctx.db.get("users", listing.ownerId);
      return {
        id: listing._id,
        name: listing.name,
        category: listing.category,
        condition: listing.condition,
        description: listing.description,
        ownerName: owner?.name ?? "Neighbour",
        trustedLender: owner?.trustedLender ?? false,
        available: !(await hasStartedApprovedLoan(ctx, listing._id, today)),
      };
    }));
  },
});

export const create = mutation({
  args: fields,
  returns: v.id("listings"),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    await consumeRateLimit(ctx, user._id, "listing");
    return ctx.db.insert("listings", { ...args, ...clean(args), ownerId: user._id, removed: false });
  },
});

export const update = mutation({
  args: { id: v.id("listings"), ...fields },
  returns: v.null(),
  handler: async (ctx, { id, ...args }) => {
    await requireOwnListing(ctx, id);
    await ctx.db.patch(id, { ...args, ...clean(args) });
    return null;
  },
});

export const remove = mutation({
  args: { id: v.id("listings") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const actor = await requireUser(ctx);
    await requireOwnListing(ctx, id, true);
    const listing = await ctx.db.get("listings", id);
    if (!listing) throw new ConvexError("Listing not found");
    const active = await ctx.db
      .query("requests")
      .withIndex("by_listing_status", (q) => q.eq("listingId", id).eq("status", "approved"))
      .first();
    if (active) throw new ConvexError("Mark the loan returned first");
    const pending = await ctx.db
      .query("requests")
      .withIndex("by_listing_status", (q) => q.eq("listingId", id).eq("status", "pending"))
      .collect();
    for (const r of pending) {
      await ctx.db.patch("requests", r._id, { status: "declined" });
      await writeNotificationEvent(ctx, {
        requestId: r._id,
        eventType: "declined",
        recipientId: r.borrowerId,
        toolName: listing.name,
        startDate: r.startDate,
        endDate: r.endDate,
      });
    }
    await ctx.db.patch(id, { removed: true });
    if (actor.role === "admin") {
      await ctx.db.insert("auditLogs", {
        actorId: actor._id,
        action: "listing_removed",
        listingId: id,
        createdAt: Date.now(),
      });
    }
    return null;
  },
});
