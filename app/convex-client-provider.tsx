"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useAuth } from "@clerk/nextjs";
import { ConvexReactClient } from "convex/react";
import { ConvexProviderWithClerk } from "convex/react-clerk";
import { useMutation } from "convex/react";
import { api } from "@/convex/_generated/api";

function StoreSignedInUser({ children }: { children: ReactNode }) {
  const { isLoaded, isSignedIn, userId, sessionId } = useAuth();
  const store = useMutation(api.users.store);
  const [result, setResult] = useState<{
    identityKey: string;
    status: "stored" | "failed";
  } | null>(null);
  const identityKey =
    isLoaded && isSignedIn && userId && sessionId ? `${userId}:${sessionId}` : null;

  useEffect(() => {
    if (!identityKey) return;

    let active = true;
    void store().then(
      () => {
        if (active) setResult({ identityKey, status: "stored" });
      },
      () => {
        if (active) setResult({ identityKey, status: "failed" });
      },
    );
    return () => {
      active = false;
    };
  }, [identityKey, store]);

  const currentResult = result?.identityKey === identityKey ? result : null;
  if (!isLoaded || (isSignedIn && !identityKey) || (identityKey && !currentResult)) {
    return <p role="status" className="bootstrap-message">Loading your account…</p>;
  }
  if (currentResult?.status === "failed") {
    return (
      <p role="alert" className="bootstrap-message">
        We couldn’t prepare your account. Please refresh and try again.
      </p>
    );
  }
  return <>{children}</>;
}

export function ConvexClientProvider({ children }: { children: ReactNode }) {
  const convex = useMemo(() => {
    const url = process.env.NEXT_PUBLIC_CONVEX_URL;
    if (!url) throw new Error("NEXT_PUBLIC_CONVEX_URL is required");
    return new ConvexReactClient(url);
  }, []);

  return (
    <ConvexProviderWithClerk client={convex} useAuth={useAuth}>
      <StoreSignedInUser>{children}</StoreSignedInUser>
    </ConvexProviderWithClerk>
  );
}
