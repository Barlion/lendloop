import { mutation } from "./_generated/server";
import { ConvexError } from "convex/values";

// Call once after sign-in. Takes no args, so a client can't pick its own role.
export const store = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new ConvexError("Not signed in");
    const existing = await ctx.db
      .query("users")
      .withIndex("by_token", (q) => q.eq("tokenIdentifier", identity.tokenIdentifier))
      .unique();
    if (existing) return existing._id;
    return ctx.db.insert("users", {
      tokenIdentifier: identity.tokenIdentifier,
      name: identity.name ?? "Neighbour",
      email: identity.email,
      role: "user", // promote your first admin from the Convex dashboard
      trustedLender: false,
    });
  },
});
