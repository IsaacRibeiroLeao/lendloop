import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { verifySignature } from "./sign";

const http = httpRouter();

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

/** n8n -> Convex. Every request must be signed with AUTOMATION_SHARED_SECRET. */
async function authorize(req: Request, body: string) {
  const secret = process.env.AUTOMATION_SHARED_SECRET ?? "";
  return await verifySignature(secret, req.headers.get("x-lendloop-timestamp"), req.headers.get("x-lendloop-signature"), body);
}

// GET /automation/overdue  (signature is computed over an empty body)
http.route({
  path: "/automation/overdue",
  method: "GET",
  handler: httpAction(async (ctx, req) => {
    if (!(await authorize(req, ""))) return json({ error: "unauthorized" }, 401);
    const loans = await ctx.runQuery(internal.loans.overdue, {});
    return json({ loans });
  }),
});

// POST /automation/reminder-status  { loanId, status: "sent"|"failed", idempotencyKey }
http.route({
  path: "/automation/reminder-status",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    const body = await req.text();
    if (!(await authorize(req, body))) return json({ error: "unauthorized" }, 401);
    let parsed: { loanId?: string; status?: string; idempotencyKey?: string };
    try {
      parsed = JSON.parse(body);
    } catch {
      return json({ error: "bad json" }, 400);
    }
    const { loanId, status, idempotencyKey } = parsed;
    if (!loanId || !idempotencyKey || (status !== "sent" && status !== "failed")) return json({ error: "bad request" }, 400);
    try {
      const res = await ctx.runMutation(internal.loans.recordEvent, {
        loanId: loanId as any,
        kind: status === "sent" ? "overdue_reminder" : "delivery_failed",
        status,
        idempotencyKey,
      });
      return json(res);
    } catch {
      return json({ error: "invalid loan" }, 400);
    }
  }),
});

export default http;
