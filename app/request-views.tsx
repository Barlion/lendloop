"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { formatCategory } from "@/app/tool-list";
import { ActivityList } from "@/app/activity-list";

type RequestView = "mine" | "incoming";

export function RequestViews({ view }: { view: RequestView }) {
  const mine = useQuery(api.requests.myRequests, view === "mine" ? {} : "skip");
  const incoming = useQuery(api.requests.incoming, view === "incoming" ? {} : "skip");
  const approve = useMutation(api.requests.approve);
  const decline = useMutation(api.requests.decline);
  const markReturned = useMutation(api.requests.markReturned);
  const [busyId, setBusyId] = useState<Id<"requests"> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const requests = view === "mine" ? mine : incoming;

  async function changeStatus(
    id: Id<"requests">,
    next: "approve" | "decline" | "return",
  ) {
    setBusyId(id);
    setError(null);
    try {
      if (next === "approve") await approve({ requestId: id });
      else if (next === "decline") await decline({ requestId: id });
      else await markReturned({ requestId: id });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "That request could not be updated.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="panel" aria-labelledby={`${view}-requests-title`}>
      <p className="eyebrow">{view === "mine" ? "Your borrowing" : "Requests for your tools"}</p>
      <h2 id={`${view}-requests-title`}>{view === "mine" ? "My requests" : "Incoming requests"}</h2>
      {error && <p className="form-message" role="alert">{error}</p>}
      {requests === undefined ? (
        <p className="notice" role="status">Loading requests…</p>
      ) : requests.length === 0 ? (
        <p className="notice">{view === "mine" ? "You haven’t requested a tool yet." : "No one has requested one of your tools yet."}</p>
      ) : (
        <ul className="owned-list">
          {requests.map((request) => (
            <li className="owned-item request-item" key={request.id}>
              <div>
                <span className={`status-pill status-${request.status}`}>{formatStatus(request.status)}</span>
                <h3>{request.listingName}</h3>
                <p>{formatCategory(request.category)} · {view === "mine" ? "Lender" : "Borrower"}: {request.otherUserName}</p>
                <p>{formatDate(request.startDate)} to {formatDate(request.endDate)} inclusive</p>
                <ActivityList activity={request.activity} />
              </div>
              {view === "incoming" && request.status === "pending" && (
                <div className="item-actions">
                  <button className="button button-primary" type="button" disabled={busyId === request.id} onClick={() => void changeStatus(request.id, "approve")}>
                    {busyId === request.id ? "Working…" : "Approve"}
                  </button>
                  <button className="button button-quiet" type="button" disabled={busyId === request.id} onClick={() => void changeStatus(request.id, "decline")}>Decline</button>
                </div>
              )}
              {view === "incoming" && request.status === "approved" && (
                <button className="button button-secondary" type="button" disabled={busyId === request.id} onClick={() => void changeStatus(request.id, "return")}>
                  {busyId === request.id ? "Working…" : "Mark returned"}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function formatDate(date: number) {
  return new Intl.DateTimeFormat("en-KE", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(date);
}

function formatStatus(status: string) {
  return status.charAt(0).toUpperCase() + status.slice(1);
}
