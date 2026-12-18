"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { UserButton } from "@clerk/nextjs";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";

const CATEGORIES = ["Power tools", "Hand tools", "Garden", "Ladders", "Cleaning", "Other"];
type Tab = "all" | "listings" | "requests" | "incoming" | "admin";

function useAction<A extends unknown[]>(fn: (...a: A) => Promise<unknown>) {
  const [error, setError] = useState("");
  const run = async (...a: A) => {
    setError("");
    try { await fn(...a); } catch (e) {
      setError((e instanceof Error ? e.message : "Something went wrong").replace(/^.*Uncaught Error: /, ""));
    }
  };
  return { run, error };
}

function Events({ events }: { events: { kind: string; status: string; at: number }[] }) {
  if (!events.length) return null;
  return (
    <small className="ev">
      Automation: {events.map((e) => `${e.kind.replace("_", " ")} ${e.status} ${new Date(e.at).toLocaleString()}`).join(" · ")}
    </small>
  );
}

export default function Dashboard() {
  const ensure = useMutation(api.users.ensure);
  const me = useQuery(api.users.me);
  const [tab, setTab] = useState<Tab>("all");
  useEffect(() => { void ensure(); }, [ensure]);

  return (
    <main>
      <header className="top">
        <h1><Link href="/">LendLoop</Link></h1>
        <UserButton />
      </header>
      <div className="tabs">
        {(["all", "listings", "requests", "incoming"] as Tab[]).map((t) => (
          <button key={t} className={tab === t ? "active" : ""} onClick={() => setTab(t)}>
            {{ all: "All tools", listings: "My listings", requests: "My requests", incoming: "Incoming requests", admin: "Admin" }[t]}
          </button>
        ))}
        {me?.isAdmin && <button className={tab === "admin" ? "active" : ""} onClick={() => setTab("admin")}>Admin</button>}
      </div>
      {tab === "all" && <AllTools />}
      {tab === "listings" && <MyListings />}
      {tab === "requests" && <MyRequests />}
      {tab === "incoming" && <Incoming />}
      {tab === "admin" && me?.isAdmin && <Admin />}
    </main>
  );
}

function AllTools() {
  const [category, setCategory] = useState("");
  const tools = useQuery(api.tools.listAll, { category: category || undefined });
  const request = useMutation(api.loans.request);
  const remove = useMutation(api.tools.remove);
  const me = useQuery(api.users.me);
  const [open, setOpen] = useState<string | null>(null);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const act = useAction(async (id: Id<"tools">) => { await request({ toolId: id, startDate: start, endDate: end }); setOpen(null); });
  const del = useAction(async (id: Id<"tools">) => { await remove({ id }); });
  return (
    <>
      <select value={category} onChange={(e) => setCategory(e.target.value)} style={{ width: 200 }}>
        <option value="">All categories</option>
        {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
      </select>
      {act.error && <p className="err">{act.error}</p>}
      {del.error && <p className="err">{del.error}</p>}
      {tools?.map((t) => (
        <div key={t.id} className="card">
          <div>
            <strong>{t.name}</strong> <span className="pill">{t.category}</span>{" "}
            <span className={`pill ${t.available ? "ok" : "no"}`}>{t.available ? "Available" : "On loan"}</span>
            {t.trustedLender && <span className="pill ok"> Trusted Lender</span>}
            <div className="muted">{t.condition} · {t.ownerName}</div>
            <div>{t.description}</div>
            {open === t.id && (
              <div style={{ marginTop: 8, display: "flex", gap: 8 }}>
                <input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
                <input type="date" value={end} onChange={(e) => setEnd(e.target.value)} />
                <button className="primary" onClick={() => act.run(t.id)}>Send request</button>
              </div>
            )}
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            {t.ownerId !== me?.clerkId && <button onClick={() => setOpen(open === t.id ? null : t.id)}>Borrow</button>}
            {me?.isAdmin && <button className="danger" onClick={() => del.run(t.id)}>Remove</button>}
          </div>
        </div>
      ))}
    </>
  );
}

function MyListings() {
  const tools = useQuery(api.tools.mine);
  const create = useMutation(api.tools.create);
  const update = useMutation(api.tools.update);
  const remove = useMutation(api.tools.remove);
  const [form, setForm] = useState({ name: "", category: CATEGORIES[0], condition: "Good", description: "" });
  const [editing, setEditing] = useState<Id<"tools"> | null>(null);
  const act = useAction(async () => {
    if (editing) await update({ id: editing, ...form });
    else await create(form);
    setForm({ name: "", category: CATEGORIES[0], condition: "Good", description: "" });
    setEditing(null);
  });
  const del = useAction(async (id: Id<"tools">) => { await remove({ id }); });
  return (
    <>
      <form className="grid" onSubmit={(e) => { e.preventDefault(); void act.run(); }}>
        <input placeholder="Tool name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
        <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
          {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
        </select>
        <select value={form.condition} onChange={(e) => setForm({ ...form, condition: e.target.value })}>
          {["New", "Good", "Fair", "Worn"].map((c) => <option key={c}>{c}</option>)}
        </select>
        <input placeholder="Short description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} required />
        <button className="primary full" type="submit">{editing ? "Save changes" : "List tool"}</button>
      </form>
      {(act.error || del.error) && <p className="err">{act.error || del.error}</p>}
      {tools?.map((t) => (
        <div key={t._id} className="card">
          <div><strong>{t.name}</strong> <span className="pill">{t.category}</span><div className="muted">{t.condition} · {t.description}</div></div>
          <div style={{ display: "flex", gap: 6 }}>
            <button onClick={() => { setEditing(t._id); setForm({ name: t.name, category: t.category, condition: t.condition, description: t.description }); }}>Edit</button>
            <button className="danger" onClick={() => del.run(t._id)}>Delete</button>
          </div>
        </div>
      ))}
    </>
  );
}

function MyRequests() {
  const loans = useQuery(api.loans.myRequests);
  return (
    <>
      {loans?.length === 0 && <p className="muted">You have not requested anything yet.</p>}
      {loans?.map((l) => (
        <div key={l._id} className="card">
          <div><strong>{l.toolName}</strong> <span className="pill">{l.status}</span>
            <div className="muted">{l.startDate} → {l.endDate}</div><Events events={l.events} /></div>
        </div>
      ))}
    </>
  );
}

function Incoming() {
  const loans = useQuery(api.loans.incoming);
  const respond = useMutation(api.loans.respond);
  const ret = useMutation(api.loans.markReturned);
  const act = useAction(async (fn: () => Promise<unknown>) => { await fn(); });
  return (
    <>
      {act.error && <p className="err">{act.error}</p>}
      {loans?.length === 0 && <p className="muted">No requests for your tools yet.</p>}
      {loans?.map((l) => (
        <div key={l._id} className="card">
          <div><strong>{l.toolName}</strong> <span className="pill">{l.status}</span>
            <div className="muted">{l.borrowerName} · {l.startDate} → {l.endDate}</div><Events events={l.events} /></div>
          <div style={{ display: "flex", gap: 6 }}>
            {l.status === "pending" && (<>
              <button className="primary" onClick={() => act.run(() => respond({ loanId: l._id, approve: true }))}>Approve</button>
              <button onClick={() => act.run(() => respond({ loanId: l._id, approve: false }))}>Decline</button>
            </>)}
            {l.status === "approved" && <button onClick={() => act.run(() => ret({ loanId: l._id }))}>Mark returned</button>}
          </div>
        </div>
      ))}
    </>
  );
}

function Admin() {
  const loans = useQuery(api.loans.adminAll);
  const users = useQuery(api.users.listForAdmin);
  const setTrusted = useMutation(api.users.setTrustedLender);
  const act = useAction(async (clerkId: string, trusted: boolean) => { await setTrusted({ clerkId, trusted }); });
  return (
    <>
      <h2>Lenders</h2>
      {act.error && <p className="err">{act.error}</p>}
      {users?.map((u) => (
        <div key={u.clerkId} className="card">
          <span>{u.name} {u.trustedLender && <span className="pill ok">Trusted Lender</span>}</span>
          <button onClick={() => act.run(u.clerkId, !u.trustedLender)}>{u.trustedLender ? "Remove trusted" : "Mark Trusted Lender"}</button>
        </div>
      ))}
      <h2>All loans</h2>
      {loans?.map((l) => (
        <div key={l._id} className="card">
          <div><strong>{l.toolName}</strong> <span className="pill">{l.status}</span>
            <div className="muted">{l.startDate} → {l.endDate}</div><Events events={l.events} /></div>
        </div>
      ))}
      <p className="muted">To remove a listing, use the Remove button on the All tools tab.</p>
    </>
  );
}
