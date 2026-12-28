import { ConvexError } from "convex/values";
import type { QueryCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";

export async function requireUser(ctx: QueryCtx) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) throw new ConvexError("Not signed in");
  const user = await ctx.db
    .query("users")
    .withIndex("by_token", (q) => q.eq("tokenIdentifier", identity.tokenIdentifier))
    .unique();
  if (!user) throw new ConvexError("User not registered");
  return user;
}

export async function requireOwnListing(ctx: QueryCtx, id: Id<"listings">, allowAdmin = false) {
  const user = await requireUser(ctx);
  const listing = await ctx.db.get(id);
  if (!listing || listing.removed) throw new ConvexError("Listing not found");
  if (listing.ownerId !== user._id && !(allowAdmin && user.role === "admin")) {
    throw new ConvexError("Not allowed");
  }
  return listing;
}
