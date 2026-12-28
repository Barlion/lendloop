import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const category = v.union(
  v.literal("power_tools"), v.literal("garden"), v.literal("kitchen"),
  v.literal("camping"), v.literal("other"),
);
export const condition = v.union(v.literal("new"), v.literal("good"), v.literal("fair"));

export default defineSchema({
  users: defineTable({
    tokenIdentifier: v.string(),
    name: v.string(),
    email: v.optional(v.string()),
    role: v.union(v.literal("admin"), v.literal("user")),
    trustedLender: v.boolean(),
  }).index("by_token", ["tokenIdentifier"]),

  listings: defineTable({
    ownerId: v.id("users"),
    name: v.string(),
    category,
    condition,
    description: v.string(),
    removed: v.boolean(), // soft delete keeps loan history
  }).index("by_owner", ["ownerId"]).index("by_removed", ["removed"]),

  // A loan is a request that was approved
  requests: defineTable({
    listingId: v.id("listings"),
    ownerId: v.id("users"),
    borrowerId: v.id("users"),
    startDate: v.number(),
    endDate: v.number(),
    status: v.union(
      v.literal("pending"), v.literal("approved"),
      v.literal("declined"), v.literal("returned"),
    ),
  })
    .index("by_borrower", ["borrowerId"])
    .index("by_owner", ["ownerId"])
    .index("by_listing_status", ["listingId", "status"])
    .index("by_status_end", ["status", "endDate"]),

  // key = `${requestId}:${yyyy-mm-dd}` makes reminder write-backs idempotent
  reminders: defineTable({
    requestId: v.id("requests"),
    key: v.string(),
    sentAt: v.number(),
  }).index("by_key", ["key"]).index("by_request", ["requestId"]),
});
