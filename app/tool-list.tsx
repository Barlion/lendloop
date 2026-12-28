"use client";

import { useAction } from "convex/react";
import { useEffect, useState } from "react";
import { api } from "@/convex/_generated/api";

export function PublicToolList() {
  const listTools = useAction(api.listings.publicList);
  const [tools, setTools] = useState<Awaited<ReturnType<typeof listTools>> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const result = await listTools({});
        if (active) {
          setTools(result);
          setError(false);
        }
      } catch {
        if (active) setError(true);
      } finally {
        if (active) setLoading(false);
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 60_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [listTools]);

  return (
    <section className="public-tools" aria-labelledby="available-title">
      <div className="section-heading">
        <div>
          <p className="eyebrow">Shared around the neighbourhood</p>
          <h2 id="available-title">Available tools</h2>
        </div>
      </div>
      {loading ? (
        <p className="notice" role="status">Loading available tools…</p>
      ) : error ? (
        <p className="notice" role="alert">Available tools couldn’t be loaded. Please refresh to try again.</p>
      ) : tools?.length === 0 ? (
        <p className="notice">No tools are available right now. Check back soon.</p>
      ) : (
        <ul className="tool-grid public-tool-grid">
          {tools?.map((tool) => (
            <li className="tool-card" key={tool.id}>
              <h3>{tool.name}</h3>
              <p>{formatCategory(tool.category)}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function formatCategory(category: string) {
  return category.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}
