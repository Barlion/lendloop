/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";
import { todayUtcMidnightInNairobi } from "./lib/dates";

const modules = import.meta.glob("./**/*.ts");

const listingInput = {
  name: "Cordless drill",
  category: "power_tools" as const,
  condition: "good" as const,
  description: "18V drill with charger",
};

async function seedListing(t: ReturnType<typeof convexTest>) {
  return t.run(async (ctx) => {
    const ownerId = await ctx.db.insert("users", {
      tokenIdentifier: "clerk|owner",
      name: "Owner",
      role: "user",
      trustedLender: false,
    });
    const listingId = await ctx.db.insert("listings", {
      ownerId,
      ...listingInput,
      removed: false,
    });
    return { ownerId, listingId };
  });
}

describe("listing permissions", () => {
  it("rejects writes from signed-out users", async () => {
    const t = convexTest(schema, modules);
    await expect(t.mutation(api.listings.create, listingInput)).rejects.toThrow("Not signed in");
  });

  it("prevents a user from editing another user's listing", async () => {
    const t = convexTest(schema, modules);
    const { listingId } = await seedListing(t);
    const stranger = t.withIdentity({ name: "Stranger", tokenIdentifier: "clerk|stranger" });
    await stranger.mutation(api.users.store, {});

    await expect(stranger.mutation(api.listings.update, { id: listingId, ...listingInput }))
      .rejects.toThrow("Not allowed");
  });

  it("prevents a user from deleting another user's listing", async () => {
    const t = convexTest(schema, modules);
    const { listingId } = await seedListing(t);
    const stranger = t.withIdentity({ name: "Stranger", tokenIdentifier: "clerk|stranger" });
    await stranger.mutation(api.users.store, {});

    await expect(stranger.mutation(api.listings.remove, { id: listingId }))
      .rejects.toThrow("Not allowed");
  });

  it("allows an admin to remove any listing", async () => {
    const t = convexTest(schema, modules);
    const { listingId } = await seedListing(t);
    const adminId = await t.run(async (ctx) => ctx.db.insert("users", {
      tokenIdentifier: "clerk|admin",
      name: "Admin",
      role: "admin",
      trustedLender: false,
    }));
    const admin = t.withIdentity({ name: "Admin", tokenIdentifier: "clerk|admin" });

    await admin.mutation(api.listings.remove, { id: listingId });
    const listing = await t.run(async (ctx) => ctx.db.get(listingId));
    const audit = await t.run(async (ctx) => ctx.db
      .query("auditLogs")
      .withIndex("by_created_at")
      .unique());
    expect(adminId).toBeTruthy();
    expect(listing?.removed).toBe(true);
    expect(audit).toMatchObject({ actorId: adminId, action: "listing_removed", listingId });
  });

  it("rate limits listing creation per authenticated user", async () => {
    const t = convexTest(schema, modules);
    const user = t.withIdentity({ name: "Fast Lister", tokenIdentifier: "clerk|fast-lister" });
    await user.mutation(api.users.store, {});

    for (let i = 0; i < 5; i += 1) {
      await user.mutation(api.listings.create, { ...listingInput, name: `Tool ${i + 1}` });
    }
    await expect(user.mutation(api.listings.create, { ...listingInput, name: "Tool 6" }))
      .rejects.toThrow("Hourly listing limit reached");

    const counter = await t.run((ctx) => ctx.db.query("rateLimits").withIndex("by_key").unique());
    expect(counter?.count).toBe(5);

    const otherUser = t.withIdentity({ name: "Other Lister", tokenIdentifier: "clerk|other-lister" });
    await otherUser.mutation(api.users.store, {});
    await expect(otherUser.mutation(api.listings.create, listingInput)).resolves.toBeTruthy();
  });

  it("does not accept a client-selected role during registration", async () => {
    const t = convexTest(schema, modules);
    const user = t.withIdentity({ name: "New user", tokenIdentifier: "clerk|new-user" });

    await expect(user.mutation(api.users.store, { role: "admin" } as never)).rejects.toThrow();
    await user.mutation(api.users.store, {});
    const created = await t.run(async (ctx) => ctx.db
      .query("users")
      .withIndex("by_token", (q) => q.eq("tokenIdentifier", "clerk|new-user"))
      .unique());
    expect(created?.role).toBe("user");
  });

  it("returns only available public listings with minimal fields", async () => {
    const t = convexTest(schema, modules);
    const today = todayUtcMidnightInNairobi();
    const ids = await t.run(async (ctx) => {
      const ownerId = await ctx.db.insert("users", {
        tokenIdentifier: "clerk|public-owner",
        name: "Private Owner Name",
        email: "owner@example.test",
        role: "user",
        trustedLender: false,
      });
      const borrowerId = await ctx.db.insert("users", {
        tokenIdentifier: "clerk|public-borrower",
        name: "Borrower",
        role: "user",
        trustedLender: false,
      });
      const availableId = await ctx.db.insert("listings", {
        ownerId,
        ...listingInput,
        removed: false,
      });
      const futureId = await ctx.db.insert("listings", {
        ownerId,
        ...listingInput,
        name: "Future booking",
        removed: false,
      });
      const activeId = await ctx.db.insert("listings", {
        ownerId,
        ...listingInput,
        name: "Started booking",
        removed: false,
      });
      const overdueId = await ctx.db.insert("listings", {
        ownerId,
        ...listingInput,
        name: "Overdue booking",
        removed: false,
      });
      const returnedId = await ctx.db.insert("listings", {
        ownerId,
        ...listingInput,
        name: "Returned booking",
        removed: false,
      });
      await ctx.db.insert("requests", {
        listingId: futureId,
        ownerId,
        borrowerId,
        startDate: today + 86_400_000,
        endDate: today + 2 * 86_400_000,
        status: "approved",
      });
      await ctx.db.insert("requests", {
        listingId: activeId,
        ownerId,
        borrowerId,
        startDate: today,
        endDate: today + 86_400_000,
        status: "approved",
      });
      await ctx.db.insert("requests", {
        listingId: overdueId,
        ownerId,
        borrowerId,
        startDate: today - 3 * 86_400_000,
        endDate: today - 86_400_000,
        status: "approved",
      });
      await ctx.db.insert("requests", {
        listingId: returnedId,
        ownerId,
        borrowerId,
        startDate: today - 3 * 86_400_000,
        endDate: today - 86_400_000,
        status: "returned",
      });
      return { availableId, futureId, activeId, overdueId, returnedId };
    });

    const publicRows = await t.action(api.listings.publicList, {});
    expect(publicRows.map((listing) => listing.id)).toEqual([
      ids.availableId,
      ids.futureId,
      ids.returnedId,
    ]);
    expect(publicRows[0]).toEqual({
      id: ids.availableId,
      name: listingInput.name,
      category: listingInput.category,
    });
    expect(publicRows[0]).not.toHaveProperty("ownerId");
    expect(publicRows[0]).not.toHaveProperty("condition");
    expect(publicRows[0]).not.toHaveProperty("description");
  });

  it("returns availability in browse and limits myListings to the signed-in owner", async () => {
    const t = convexTest(schema, modules);
    const { ownerId, listingId } = await seedListing(t);
    const owner = t.withIdentity({ name: "Owner", tokenIdentifier: "clerk|owner" });
    const other = t.withIdentity({ name: "Other", tokenIdentifier: "clerk|other" });
    await owner.mutation(api.users.store, {});
    await other.mutation(api.users.store, {});

    const today = todayUtcMidnightInNairobi();
    const browseRows = await owner.query(api.listings.browse, { today });
    const mine = await owner.query(api.listings.myListings, { today });
    const others = await other.query(api.listings.myListings, { today });

    expect(browseRows.find((listing) => listing.id === listingId)?.available).toBe(true);
    expect(mine).toMatchObject([{ id: listingId, available: true }]);
    expect(others).toEqual([]);
    expect(ownerId).toBeTruthy();
  });

  it("rejects caller-selected dates that could falsify availability", async () => {
    const t = convexTest(schema, modules);
    const owner = t.withIdentity({ name: "Owner", tokenIdentifier: "clerk|owner" });
    await owner.mutation(api.users.store, {});
    const forgedDay = todayUtcMidnightInNairobi() + 30 * 86_400_000;

    await expect(owner.query(api.listings.browse, { today: forgedDay }))
      .rejects.toThrow("Availability date must be Nairobi today");
    await expect(owner.query(api.listings.myListings, { today: forgedDay }))
      .rejects.toThrow("Availability date must be Nairobi today");
  });
});
