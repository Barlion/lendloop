import { mutation, query } from "./_generated/server";
import { ConvexError, v } from "convex/values";
import { category, condition } from "./schema";
import { requireOwnListing, requireUser } from "./lib/auth";

const fields = { name: v.string(), category, condition, description: v.string() };

function clean(a: { name: string; description: string }) {
  const name = a.name.trim();
  const description = a.description.trim();
  if (!name || name.length > 80) throw new ConvexError("Name must be 1-80 characters");
  if (description.length > 500) throw new ConvexError("Description too long");
  return { name, description };
}

// Public: name and category only, no owner details
export const publicList = query({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("listings")
      .withIndex("by_removed", (q) => q.eq("removed", false))
      .take(100);
    return rows.map((l) => ({ id: l._id, name: l.name, category: l.category }));
  },
});

export const create = mutation({
  args: fields,
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    return ctx.db.insert("listings", { ...args, ...clean(args), ownerId: user._id, removed: false });
  },
});

export const update = mutation({
  args: { id: v.id("listings"), ...fields },
  handler: async (ctx, { id, ...args }) => {
    await requireOwnListing(ctx, id);
    await ctx.db.patch(id, { ...args, ...clean(args) });
  },
});

export const remove = mutation({
  args: { id: v.id("listings") },
  handler: async (ctx, { id }) => {
    await requireOwnListing(ctx, id, true);
    const active = await ctx.db
      .query("requests")
      .withIndex("by_listing_status", (q) => q.eq("listingId", id).eq("status", "approved"))
      .first();
    if (active) throw new ConvexError("Mark the loan returned first");
    const pending = await ctx.db
      .query("requests")
      .withIndex("by_listing_status", (q) => q.eq("listingId", id).eq("status", "pending"))
      .collect();
    for (const r of pending) await ctx.db.patch(r._id, { status: "declined" });
    await ctx.db.patch(id, { removed: true });
  },
});
