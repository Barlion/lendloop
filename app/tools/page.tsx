"use client";

import Link from "next/link";
import { Show, SignInButton, UserButton } from "@clerk/nextjs";
import { ToolBoard } from "@/app/tool-board";

export default function ToolsPage() {
  return (
    <main className="board-page">
      <header className="board-header">
        <Link className="wordmark" href="/">LendLoop</Link>
        <Show when="signed-out">
          <SignInButton mode="modal">
            <button className="button button-secondary" type="button">Sign in</button>
          </SignInButton>
        </Show>
        <Show when="signed-in"><UserButton /></Show>
      </header>
      <Show when="signed-in"><ToolBoard /></Show>
      <Show when="signed-out">
        <section className="panel signed-out-panel">
          <p className="eyebrow">Neighbourhood lending</p>
          <h1>Sign in to lend or borrow</h1>
          <p>Your neighbours’ tools are ready to explore once you sign in.</p>
        </section>
      </Show>
    </main>
  );
}
