import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { assertDate, requireAdmin, requireIdentity } from "./lib";

const today = () => new Date().toISOString().slice(0, 10);

export const request = mutation({
  args: { toolId: v.id("tools"), startDate: v.string(), endDate: v.string() },
  handler: async (ctx, a) => {
    const identity = await requireIdentity(ctx);
    assertDate(a.startDate, "startDate");
    assertDate(a.endDate, "endDate");
    if (a.endDate < a.startDate) throw new Error("End date must be on or after start date");
    if (a.startDate < today()) throw new Error("Start date cannot be in the past");
    const tool = await ctx.db.get(a.toolId);
    if (!tool) throw new Error("Tool not found");
    if (tool.ownerId === identity.subject) throw new Error("You cannot borrow your own tool");

    const existing = await ctx.db.query("loans").withIndex("by_tool", (q) => q.eq("toolId", a.toolId)).collect();
    const overlaps = existing.some(
      (l) => l.status === "approved" && !l.returnedAt && l.startDate <= a.endDate && l.endDate >= a.startDate,
    );
    if (overlaps) throw new Error("Tool is already booked for those dates");

    const loanId = await ctx.db.insert("loans", {
      toolId: tool._id,
      toolName: tool.name,
      ownerId: tool.ownerId,
      borrowerId: identity.subject,
      startDate: a.startDate,
      endDate: a.endDate,
      status: "pending",
    });
    await ctx.scheduler.runAfter(0, internal.notify.sendLoanEvent, { loanId, type: "requested" });
    return loanId;
  },
});

export const respond = mutation({
  args: { loanId: v.id("loans"), approve: v.boolean() },
  handler: async (ctx, { loanId, approve }) => {
    const identity = await requireIdentity(ctx);
    const loan = await ctx.db.get(loanId);
    if (!loan) throw new Error("Not found");
    if (loan.ownerId !== identity.subject) throw new Error("Forbidden"); // only the tool's owner
    if (loan.status !== "pending") throw new Error("Request already handled");
    if (approve) {
      const others = await ctx.db.query("loans").withIndex("by_tool", (q) => q.eq("toolId", loan.toolId)).collect();
      const clash = others.some(
        (l) => l._id !== loan._id && l.status === "approved" && !l.returnedAt && l.startDate <= loan.endDate && l.endDate >= loan.startDate,
      );
      if (clash) throw new Error("Dates now overlap with another approved loan");
    }
    await ctx.db.patch(loanId, { status: approve ? "approved" : "declined" });
    await ctx.scheduler.runAfter(0, internal.notify.sendLoanEvent, {
      loanId,
      type: approve ? "approved" : "declined",
    });
  },
});

export const markReturned = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const identity = await requireIdentity(ctx);
    const loan = await ctx.db.get(loanId);
    if (!loan) throw new Error("Not found");
    if (loan.ownerId !== identity.subject) throw new Error("Forbidden");
    if (loan.status !== "approved") throw new Error("Only approved loans can be returned");
    await ctx.db.patch(loanId, { status: "returned", returnedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.notify.sendLoanEvent, { loanId, type: "returned" });
  },
});

async function withEvents(ctx: any, loans: any[]) {
  const out = [];
  for (const l of loans) {
    const events = await ctx.db.query("automationEvents").withIndex("by_loan", (q: any) => q.eq("loanId", l._id)).order("desc").take(5);
    out.push({ ...l, events: events.map((e: any) => ({ kind: e.kind, status: e.status, at: e.at })) });
  }
  return out;
}

export const myRequests = query({
  args: {},
  handler: async (ctx) => {
    const identity = await requireIdentity(ctx);
    const loans = await ctx.db.query("loans").withIndex("by_borrower", (q) => q.eq("borrowerId", identity.subject)).order("desc").collect();
    return await withEvents(ctx, loans);
  },
});

export const incoming = query({
  args: {},
  handler: async (ctx) => {
    const identity = await requireIdentity(ctx);
    const loans = await ctx.db.query("loans").withIndex("by_owner", (q) => q.eq("ownerId", identity.subject)).order("desc").collect();
    const out = await withEvents(ctx, loans);
    const named = [];
    for (const l of out) {
      const b = await ctx.db.query("users").withIndex("by_clerkId", (q) => q.eq("clerkId", l.borrowerId)).unique();
      named.push({ ...l, borrowerName: b?.name ?? "Neighbor" });
    }
    return named;
  },
});

export const adminAll = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    return await withEvents(ctx, await ctx.db.query("loans").order("desc").collect());
  },
});

// ---------- internal (used by notify.ts and http.ts only; not callable from clients) ----------

export const eventPayload = internalQuery({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const loan = await ctx.db.get(loanId);
    if (!loan) return null;
    const owner = await ctx.db.query("users").withIndex("by_clerkId", (q) => q.eq("clerkId", loan.ownerId)).unique();
    const borrower = await ctx.db.query("users").withIndex("by_clerkId", (q) => q.eq("clerkId", loan.borrowerId)).unique();
    return { loan, ownerEmail: owner?.email ?? "", borrowerEmail: borrower?.email ?? "" };
  },
});

export const overdue = internalQuery({
  args: {},
  handler: async (ctx) => {
    const now = today();
    const approved = await ctx.db.query("loans").withIndex("by_status", (q) => q.eq("status", "approved")).collect();
    const dayAgo = Date.now() - 20 * 60 * 60 * 1000;
    const out = [];
    for (const l of approved) {
      if (l.endDate >= now) continue;
      if (l.lastReminderAt && l.lastReminderAt > dayAgo) continue; // at most one reminder per day
      const b = await ctx.db.query("users").withIndex("by_clerkId", (q) => q.eq("clerkId", l.borrowerId)).unique();
      // Data minimization: only what the reminder needs.
      out.push({ loanId: l._id, toolName: l.toolName, endDate: l.endDate, borrowerEmail: b?.email ?? "", borrowerName: b?.name ?? "Neighbor" });
    }
    return out;
  },
});

/** Idempotent: the same idempotencyKey is applied at most once. */
export const recordEvent = internalMutation({
  args: {
    loanId: v.id("loans"),
    kind: v.string(),
    status: v.string(),
    idempotencyKey: v.string(),
  },
  handler: async (ctx, a) => {
    const dup = await ctx.db.query("automationEvents").withIndex("by_key", (q) => q.eq("idempotencyKey", a.idempotencyKey)).unique();
    if (dup) return { applied: false };
    const loan = await ctx.db.get(a.loanId);
    if (!loan) return { applied: false };
    await ctx.db.insert("automationEvents", { ...a, at: Date.now() });
    if (a.kind === "overdue_reminder" && a.status === "sent") {
      await ctx.db.patch(a.loanId, { lastReminderAt: Date.now() });
    }
    return { applied: true };
  },
});
