import { internal } from "../_generated/api";
import type { MutationCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";

export type NotificationEventType = "request_created" | "approved" | "declined" | "returned";

export async function writeNotificationEvent(
  ctx: MutationCtx,
  args: {
    requestId: Id<"requests">;
    eventType: NotificationEventType;
    recipientId: Id<"users">;
    toolName: string;
    startDate: number;
    endDate: number;
  },
) {
  const recipient = await ctx.db.get("users", args.recipientId);
  const eventId = await ctx.db.insert("automationEvents", {
    requestId: args.requestId,
    eventType: args.eventType,
    recipientEmail: recipient?.email,
    toolName: args.toolName,
    startDate: args.startDate,
    endDate: args.endDate,
    status: "pending",
    attempts: 0,
    createdAt: Date.now(),
  });
  await ctx.scheduler.runAfter(0, internal.automation.sendRequestNotification, { eventId });
}
