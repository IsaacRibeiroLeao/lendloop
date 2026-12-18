import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { requireAdmin, requireIdentity, isAdminId } from "./lib";

/** Called once after sign-in. Creates/updates the caller's own profile only. */
export const ensure = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await requireIdentity(ctx);
    const existing = await ctx.db
      .query("users")
      .withIndex("by_clerkId", (q) => q.eq("clerkId", identity.subject))
      .unique();
    const name = identity.name ?? identity.givenName ?? "Neighbor";
    const email = identity.email ?? "";
    if (existing) {
      await ctx.db.patch(existing._id, { name, email });
      return existing._id;
    }
    return await ctx.db.insert("users", {
      clerkId: identity.subject,
      name,
      email,
      trustedLender: false,
    });
  },
});

export const me = query({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return null;
    return { clerkId: identity.subject, isAdmin: isAdminId(identity.subject) };
  },
});

export const setTrustedLender = mutation({
  args: { clerkId: v.string(), trusted: v.boolean() },
  handler: async (ctx, { clerkId, trusted }) => {
    await requireAdmin(ctx);
    const user = await ctx.db
      .query("users")
      .withIndex("by_clerkId", (q) => q.eq("clerkId", clerkId))
      .unique();
    if (!user) throw new Error("User not found");
    await ctx.db.patch(user._id, { trustedLender: trusted });
  },
});

/** Admin: list lenders so they can be marked "Trusted Lender". */
export const listForAdmin = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const users = await ctx.db.query("users").collect();
    return users.map((u) => ({ clerkId: u.clerkId, name: u.name, trustedLender: u.trustedLender }));
  },
});
