"use client";

import { Show, SignInButton, UserButton } from "@clerk/nextjs";
import Link from "next/link";
import { PublicToolList } from "@/app/tool-list";

export default function HomePage() {
  return (
    <main className="home">
      <section className="card" aria-labelledby="title">
        <p className="brand">Neighbourhood tool lending</p>
        <h1 id="title">LendLoop</h1>
        <p className="tagline">Borrow what you need. Lend what you don’t.</p>
        <Show when="signed-out">
          <SignInButton mode="modal">
            <button className="signin" type="button">Sign in to lend or borrow</button>
          </SignInButton>
        </Show>
        <Show when="signed-in">
          <div className="signed-in">
            <p>You’re signed in. Find a tool or manage your listings.</p>
            <div className="actions-row">
              <Link className="signin" href="/tools">Open the lending board</Link>
              <UserButton />
            </div>
          </div>
        </Show>
        <PublicToolList />
      </section>
    </main>
  );
}
