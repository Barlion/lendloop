import { internalQuery } from "./_generated/server";
import { ConvexError, v } from "convex/values";
import { category } from "./schema";
import { hasStartedApprovedLoan } from "./lib/availability";
import { isUtcCalendarDay } from "./lib/dates";

export const forDay = internalQuery({
  args: { today: v.number() },
  returns: v.array(v.object({
    id: v.id("listings"),
    name: v.string(),
    category,
  })),
  handler: async (ctx, { today }) => {
    if (!isUtcCalendarDay(today)) throw new ConvexError("Today must be a UTC calendar date");
    const listings = await ctx.db
      .query("listings")
      .withIndex("by_removed", (q) => q.eq("removed", false))
      .take(100);
    const available = [];
    for (const listing of listings) {
      if (!(await hasStartedApprovedLoan(ctx, listing._id, today))) {
        available.push({ id: listing._id, name: listing.name, category: listing.category });
      }
    }
    return available;
  },
});
