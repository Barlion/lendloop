"use client";

export default function AppError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="home">
      <section className="card error-panel" role="alert">
        <p className="brand">LendLoop</p>
        <h1>Something went wrong.</h1>
        <p className="tagline">The tool list didn’t load. Please try again.</p>
        <button className="signin" type="button" onClick={reset}>Try again</button>
      </section>
    </main>
  );
}
