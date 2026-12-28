import { mutation, query } from "./_generated/server";
import { ConvexError, v } from "convex/values";
import { requireUser } from "./lib/auth";

const role = v.union(v.literal("admin"), v.literal("user"));

// Call once after sign-in. Takes no args, so a client can't pick its own role.
export const store = mutation({
  args: {},
  returns: v.id("users"),
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new ConvexError("Not signed in");
    const existing = await ctx.db
      .query("users")
      .withIndex("by_token", (q) => q.eq("tokenIdentifier", identity.tokenIdentifier))
      .unique();
    if (existing) {
      if (identity.email && identity.email !== existing.email) await ctx.db.patch(existing._id, { email: identity.email });
      return existing._id;
    }
    return ctx.db.insert("users", {
      tokenIdentifier: identity.tokenIdentifier,
      name: identity.name ?? "Neighbour",
      email: identity.email,
      role: "user", // promote your first admin from the Convex dashboard
      trustedLender: false,
    });
  },
});

export const me = query({
  args: {},
  returns: v.object({ role }),
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    return { role: user.role };
  },
});
