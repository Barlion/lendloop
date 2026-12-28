"use client";

import { useState } from "react";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { formatCategory } from "@/app/tool-list";
import { ActivityList } from "@/app/activity-list";
import { useToday } from "@/app/use-today";

export function AdminPanel() {
  const today = useToday();
  const listings = useQuery(api.listings.adminList, { today });
  const loans = usePaginatedQuery(api.requests.adminLoans, {}, { initialNumItems: 20 });
  const audit = usePaginatedQuery(api.requests.adminAuditLog, {}, { initialNumItems: 20 });
  const removeListing = useMutation(api.listings.remove);
  const markLenderTrusted = useMutation(api.requests.markLenderTrusted);
  const [pendingId, setPendingId] = useState<Id<"listings"> | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function removeAnyListing(id: Id<"listings">) {
    setPendingId(id);
    setMessage(null);
    try {
      await removeListing({ id });
      setMessage("Listing removed.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not remove this listing.");
    } finally {
      setPendingId(null);
    }
  }

  async function trustLender(listingId: Id<"listings">) {
    setPendingId(listingId);
    setMessage(null);
    try {
      await markLenderTrusted({ listingId });
      setMessage("Lender marked as trusted.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not update lender status.");
    } finally {
      setPendingId(null);
    }
  }

  return (
    <div className="admin-layout">
      <section className="panel" aria-labelledby="admin-listings-title">
        <p className="eyebrow">Moderation</p>
        <h2 id="admin-listings-title">Listings</h2>
        {message && <p className="form-message" role="status">{message}</p>}
        {listings === undefined ? <p className="notice" role="status">Loading listings…</p> : listings.length === 0 ? (
          <p className="notice">There are no active listings.</p>
        ) : (
          <ul className="owned-list">
            {listings.map((listing) => (
              <li className="owned-item" key={listing.id}>
                <div>
                  <span className={`availability ${listing.available ? "is-available" : "is-unavailable"}`}>
                    {listing.available ? "Available now" : "Currently on loan"}
                  </span>
                  <h3>{listing.name}</h3>
                  <p>{formatCategory(listing.category)} · {formatCategory(listing.condition)}</p>
                  <p>Lender: {listing.ownerName}{listing.trustedLender ? " · Trusted Lender" : ""}</p>
                  <p>{listing.description}</p>
                </div>
                <button className="button button-quiet" type="button" disabled={pendingId === listing.id} onClick={() => void removeAnyListing(listing.id)}>
                  {pendingId === listing.id ? "Working…" : "Remove listing"}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="panel" aria-labelledby="admin-loans-title">
        <p className="eyebrow">Neighbourhood activity</p>
        <h2 id="admin-loans-title">All requests and loans</h2>
        {loans.status === "LoadingFirstPage" ? <p className="notice" role="status">Loading loan history…</p> : loans.results.length === 0 ? (
          <p className="notice">There are no requests or loans yet.</p>
        ) : (
          <ul className="owned-list">
            {loans.results.map((loan) => (
              <li className="owned-item" key={loan.id}>
                <div>
                  <span className={`status-pill status-${loan.status}`}>{capitalize(loan.status)}</span>
                  <h3>{loan.listingName}</h3>
                  <p>{formatCategory(loan.category)} · {formatDate(loan.startDate)} to {formatDate(loan.endDate)} inclusive</p>
                  <p>Lender: {loan.lenderName}{loan.lenderTrusted ? " · Trusted Lender" : ""}</p>
                  <p>Borrower: {loan.borrowerName}</p>
                  <ActivityList activity={loan.activity} />
                </div>
                {!loan.lenderTrusted && (
                  <button className="button button-secondary" type="button" disabled={pendingId === loan.listingId} onClick={() => void trustLender(loan.listingId)}>
                    {pendingId === loan.listingId ? "Working…" : "Mark lender trusted"}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {loans.status === "CanLoadMore" && <button className="button button-secondary load-more" type="button" onClick={() => loans.loadMore(20)}>Load more</button>}
        {loans.status === "LoadingMore" && <p className="notice" role="status">Loading more…</p>}
      </section>

      <section className="panel" aria-labelledby="admin-audit-title">
        <p className="eyebrow">Accountability</p>
        <h2 id="admin-audit-title">Admin activity</h2>
        {audit.status === "LoadingFirstPage" ? (
          <p className="notice" role="status">Loading admin activity…</p>
        ) : audit.results.length === 0 ? (
          <p className="notice">No admin actions have been recorded.</p>
        ) : (
          <ul className="audit-list">
            {audit.results.map((entry) => (
              <li key={entry.id}>
                <strong>{entry.actorName}</strong>
                <span>{entry.action === "listing_removed" ? "removed" : "trusted"} {entry.listingName}</span>
                <time dateTime={new Date(entry.createdAt).toISOString()}>{formatDateTime(entry.createdAt)}</time>
              </li>
            ))}
          </ul>
        )}
        {audit.status === "CanLoadMore" && <button className="button button-secondary load-more" type="button" onClick={() => audit.loadMore(20)}>Load more</button>}
        {audit.status === "LoadingMore" && <p className="notice" role="status">Loading more…</p>}
      </section>
    </div>
  );
}

function formatDate(date: number) {
  return new Intl.DateTimeFormat("en-KE", { dateStyle: "medium", timeZone: "UTC" }).format(date);
}

function formatDateTime(timestamp: number) {
  return new Intl.DateTimeFormat("en-KE", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Africa/Nairobi",
  }).format(timestamp);
}

function capitalize(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}
