import { QueryCtx, MutationCtx } from "./_generated/server";

type Ctx = QueryCtx | MutationCtx;

export async function requireIdentity(ctx: Ctx) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) throw new Error("Not authenticated");
  return identity;
}

/** Admin is decided server-side from a Convex env var, never from client input. */
export function isAdminId(clerkId: string): boolean {
  const ids = (process.env.ADMIN_CLERK_IDS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return ids.includes(clerkId);
}

export async function requireAdmin(ctx: Ctx) {
  const identity = await requireIdentity(ctx);
  if (!isAdminId(identity.subject)) throw new Error("Admin only");
  return identity;
}

export function assertDate(s: string, field: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) {
    throw new Error(`${field} must be YYYY-MM-DD`);
  }
}

export function clampText(s: string, max: number, field: string) {
  const t = s.trim();
  if (!t) throw new Error(`${field} is required`);
  if (t.length > max) throw new Error(`${field} is too long (max ${max})`);
  return t;
}

export const CATEGORIES = ["Power tools", "Hand tools", "Garden", "Ladders", "Cleaning", "Other"] as const;
