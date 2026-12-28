"use client";

import { Show, SignInButton, UserButton } from "@clerk/nextjs";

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
            <p>You’re signed in. Tool listings are coming next.</p>
            <UserButton />
          </div>
        </Show>
      </section>
    </main>
  );
}
