import { ConvexError } from "convex/values";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

const WINDOW_MS = 60 * 60 * 1000;
const LIMITS = {
  listing: 5,
  request: 10,
} as const;

export type RateLimitedOperation = keyof typeof LIMITS;

/** Fixed-window limits are updated transactionally with the protected write. */
export async function consumeRateLimit(
  ctx: MutationCtx,
  userId: Id<"users">,
  operation: RateLimitedOperation,
) {
  const now = Date.now();
  const key = `${userId}:${operation}`;
  const existing = await ctx.db
    .query("rateLimits")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();

  if (!existing || now - existing.windowStart >= WINDOW_MS) {
    if (existing) {
      await ctx.db.patch("rateLimits", existing._id, { windowStart: now, count: 1 });
    } else {
      await ctx.db.insert("rateLimits", { key, windowStart: now, count: 1 });
    }
    return;
  }

  if (existing.count >= LIMITS[operation]) {
    throw new ConvexError(`Hourly ${operation} limit reached`);
  }
  await ctx.db.patch("rateLimits", existing._id, { count: existing.count + 1 });
}
