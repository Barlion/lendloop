import { ConvexError } from "convex/values";
import type { QueryCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { isUtcCalendarDay } from "./dates";

/** An approved loan remains unavailable after its end date until returned. */
export async function hasStartedApprovedLoan(
  ctx: QueryCtx,
  listingId: Id<"listings">,
  today: number,
): Promise<boolean> {
  if (!isUtcCalendarDay(today)) throw new ConvexError("Today must be a UTC calendar date");
  const started = await ctx.db
    .query("requests")
    .withIndex("by_listing_status", (q) =>
      q.eq("listingId", listingId).eq("status", "approved"),
    )
    .filter((q) => q.lte(q.field("startDate"), today))
    .first();
  return started !== null;
}
