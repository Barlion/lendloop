/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";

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
    expect(adminId).toBeTruthy();
    expect(listing?.removed).toBe(true);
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
});
