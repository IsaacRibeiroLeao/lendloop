import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { clampText, isAdminId, requireIdentity } from "./lib";

/** Public: ONLY name and category. No owner, no description, no ids that identify people. */
export const listPublic = query({
  args: {},
  handler: async (ctx) => {
    const tools = await ctx.db.query("tools").order("desc").take(100);
    return tools.map((t) => ({ id: t._id, name: t.name, category: t.category }));
  },
});

const today = () => new Date().toISOString().slice(0, 10);

/** Signed-in: all tools with availability, optional category filter. */
export const listAll = query({
  args: { category: v.optional(v.string()) },
  handler: async (ctx, { category }) => {
    await requireIdentity(ctx);
    const tools = category
      ? await ctx.db.query("tools").withIndex("by_category", (q) => q.eq("category", category)).collect()
      : await ctx.db.query("tools").collect();
    const now = today();
    const out = [];
    for (const t of tools) {
      const loans = await ctx.db.query("loans").withIndex("by_tool", (q) => q.eq("toolId", t._id)).collect();
      const busy = loans.some((l) => l.status === "approved" && l.startDate <= now && l.endDate >= now) ||
        loans.some((l) => l.status === "approved" && !l.returnedAt && l.endDate < now);
      const owner = await ctx.db.query("users").withIndex("by_clerkId", (q) => q.eq("clerkId", t.ownerId)).unique();
      out.push({
        id: t._id,
        name: t.name,
        category: t.category,
        condition: t.condition,
        description: t.description,
        ownerId: t.ownerId,
        ownerName: owner?.name ?? "Neighbor",
        trustedLender: owner?.trustedLender ?? false,
        available: !busy,
      });
    }
    return out;
  },
});

export const mine = query({
  args: {},
  handler: async (ctx) => {
    const identity = await requireIdentity(ctx);
    return await ctx.db.query("tools").withIndex("by_owner", (q) => q.eq("ownerId", identity.subject)).collect();
  },
});

export const create = mutation({
  args: { name: v.string(), category: v.string(), condition: v.string(), description: v.string() },
  handler: async (ctx, a) => {
    const identity = await requireIdentity(ctx);
    return await ctx.db.insert("tools", {
      ownerId: identity.subject,
      name: clampText(a.name, 80, "name"),
      category: clampText(a.category, 40, "category"),
      condition: clampText(a.condition, 40, "condition"),
      description: clampText(a.description, 400, "description"),
    });
  },
});

export const update = mutation({
  args: { id: v.id("tools"), name: v.string(), category: v.string(), condition: v.string(), description: v.string() },
  handler: async (ctx, a) => {
    const identity = await requireIdentity(ctx);
    const tool = await ctx.db.get(a.id);
    if (!tool) throw new Error("Not found");
    // Users edit only their own listings (admin can remove, but not edit others' content).
    if (tool.ownerId !== identity.subject) throw new Error("Forbidden");
    await ctx.db.patch(a.id, {
      name: clampText(a.name, 80, "name"),
      category: clampText(a.category, 40, "category"),
      condition: clampText(a.condition, 40, "condition"),
      description: clampText(a.description, 400, "description"),
    });
  },
});

export const remove = mutation({
  args: { id: v.id("tools") },
  handler: async (ctx, { id }) => {
    const identity = await requireIdentity(ctx);
    const tool = await ctx.db.get(id);
    if (!tool) throw new Error("Not found");
    if (tool.ownerId !== identity.subject && !isAdminId(identity.subject)) throw new Error("Forbidden");
    const loans = await ctx.db.query("loans").withIndex("by_tool", (q) => q.eq("toolId", id)).collect();
    if (loans.some((l) => l.status === "approved" && !l.returnedAt)) {
      throw new Error("Tool has an active loan; mark it returned first");
    }
    for (const l of loans) await ctx.db.delete(l._id);
    await ctx.db.delete(id);
  },
});
