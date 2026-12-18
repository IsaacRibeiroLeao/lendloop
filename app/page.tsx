"use client";
import Link from "next/link";
import { SignInButton, SignedIn, SignedOut, UserButton } from "@clerk/nextjs";
import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";

export default function Home() {
  // Public, read-only: the server only returns name + category.
  const tools = useQuery(api.tools.listPublic);
  return (
    <main>
      <header className="top">
        <div>
          <h1>LendLoop</h1>
          <span className="muted">Borrow tools from your neighbors. Lend what you are not using.</span>
        </div>
        <div>
          <SignedOut>
            <SignInButton mode="modal"><button className="primary">Sign in to lend or borrow</button></SignInButton>
          </SignedOut>
          <SignedIn>
            <Link className="btn" href="/dashboard">Dashboard</Link> <UserButton />
          </SignedIn>
        </div>
      </header>
      <h2>Available tools</h2>
      {tools === undefined && <p className="muted">Loading…</p>}
      {tools?.length === 0 && <p className="muted">No tools listed yet.</p>}
      {tools?.map((t) => (
        <div key={t.id} className="card">
          <strong>{t.name}</strong>
          <span className="pill">{t.category}</span>
        </div>
      ))}
    </main>
  );
}
