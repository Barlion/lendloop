"use client";

export default function ToolsError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="board-page">
      <section className="panel error-panel" role="alert">
        <p className="eyebrow">Tool board unavailable</p>
        <h1>We couldn’t load the board.</h1>
        <p>Check your connection and try again.</p>
        <button className="button button-primary" type="button" onClick={reset}>Try again</button>
      </section>
    </main>
  );
}
