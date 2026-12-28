"use client";

import { useEffect, useState } from "react";
import { todayUtcMidnightInNairobi } from "@/convex/lib/dates";

export function useToday() {
  const [today, setToday] = useState(todayUtcMidnightInNairobi);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setToday((previous) => {
        const current = todayUtcMidnightInNairobi();
        return current === previous ? previous : current;
      });
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  return today;
}
