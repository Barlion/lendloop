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

  automationEvents: defineTable({
    requestId: v.id("requests"),
    eventType: v.union(
      v.literal("request_created"),
      v.literal("approved"),
      v.literal("declined"),
      v.literal("returned"),
    ),
    recipientEmail: v.optional(v.string()),
    toolName: v.string(),
    startDate: v.number(),
    endDate: v.number(),
    status: v.union(
      v.literal("pending"), v.literal("sending"),
      v.literal("sent"), v.literal("failed"),
    ),
    attempts: v.number(),
    notificationClaimedAt: v.optional(v.number()),
    createdAt: v.number(),
    sentAt: v.optional(v.number()),
    lastError: v.optional(v.string()),
  })
    .index("by_status", ["status"])
    .index("by_request", ["requestId"]),

  // key = `${requestId}:${yyyy-mm-dd}` is claimed before the reminder is sent.
  reminders: defineTable({
    requestId: v.id("requests"),
    key: v.string(),
    date: v.string(),
    status: v.union(v.literal("claimed"), v.literal("sent"), v.literal("failed")),
    claimedAt: v.number(),
    sentAt: v.optional(v.number()),
    lastError: v.optional(v.string()),
  }).index("by_key", ["key"]).index("by_request", ["requestId"]),

  // One reusable fixed-window counter per user and operation.
  rateLimits: defineTable({
    key: v.string(),
    windowStart: v.number(),
    count: v.number(),
  }).index("by_key", ["key"]),

  // Admin changes are recorded in the same transaction as the change.
  auditLogs: defineTable({
    actorId: v.id("users"),
    action: v.union(v.literal("listing_removed"), v.literal("lender_trusted")),
    listingId: v.id("listings"),
    createdAt: v.number(),
  }).index("by_created_at", ["createdAt"]),
});
