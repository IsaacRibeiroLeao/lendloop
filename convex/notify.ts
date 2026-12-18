import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { hmacHex } from "./sign";

/**
 * Sends a signed webhook to n8n. Secrets come from Convex env vars:
 *   N8N_WEBHOOK_URL, AUTOMATION_SHARED_SECRET
 * Retries 3 times with backoff; a final failure is recorded on the loan (never silent).
 */
export const sendLoanEvent = internalAction({
  args: { loanId: v.id("loans"), type: v.union(v.literal("requested"), v.literal("approved"), v.literal("declined"), v.literal("returned")) },
  handler: async (ctx, { loanId, type }) => {
    const data = await ctx.runQuery(internal.loans.eventPayload, { loanId });
    if (!data) return;
    const url = process.env.N8N_WEBHOOK_URL;
    const secret = process.env.AUTOMATION_SHARED_SECRET;
    const key = `notify:${loanId}:${type}`;
    if (!url || !secret) {
      await ctx.runMutation(internal.loans.recordEvent, { loanId, kind: "request_notification", status: "failed", idempotencyKey: `${key}:config` });
      console.error("N8N_WEBHOOK_URL / AUTOMATION_SHARED_SECRET not configured");
      return;
    }
    const { loan } = data;
    // Data minimization: recipient + the fields needed to write the message. No ids of people, no descriptions.
    const recipientEmail = type === "requested" || type === "returned" ? data.ownerEmail : data.borrowerEmail;
    const body = JSON.stringify({
      eventId: key,
      type,
      recipientEmail,
      toolName: loan.toolName,
      startDate: loan.startDate,
      endDate: loan.endDate,
      status: loan.status,
    });

    let lastError = "";
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const ts = String(Date.now());
        const signature = await hmacHex(secret, `${ts}.${body}`);
        const res = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json", "x-lendloop-timestamp": ts, "x-lendloop-signature": signature },
          body,
        });
        if (res.ok) {
          await ctx.runMutation(internal.loans.recordEvent, { loanId, kind: "request_notification", status: "sent", idempotencyKey: key });
          return;
        }
        lastError = `HTTP ${res.status}`;
      } catch (e) {
        lastError = e instanceof Error ? e.message : "network error";
      }
      await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
    }
    console.error(`n8n notification failed for ${key}: ${lastError}`);
    await ctx.runMutation(internal.loans.recordEvent, { loanId, kind: "request_notification", status: "failed", idempotencyKey: `${key}:failed` });
  },
});
