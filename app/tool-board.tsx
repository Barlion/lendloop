"use client";

import { useState, type FormEvent } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { formatCategory } from "@/app/tool-list";
import { RequestViews } from "@/app/request-views";
import { AdminPanel } from "@/app/admin-panel";
import { useToday } from "@/app/use-today";

const categories = ["power_tools", "garden", "kitchen", "camping", "other"] as const;
const conditions = ["new", "good", "fair"] as const;
type Category = (typeof categories)[number];
type Condition = (typeof conditions)[number];
type Draft = { name: string; category: Category; condition: Condition; description: string };
const blankDraft: Draft = { name: "", category: "other", condition: "good", description: "" };

export function ToolBoard() {
  const today = useToday();
  const [view, setView] = useState<"browse" | "mine" | "requests" | "incoming" | "admin">("browse");
  const [categoryFilter, setCategoryFilter] = useState<Category | "all">("all");
  const [draft, setDraft] = useState<Draft>(blankDraft);
  const [editingId, setEditingId] = useState<Id<"listings"> | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [requestTarget, setRequestTarget] = useState<Id<"listings"> | null>(null);
  const [requestStart, setRequestStart] = useState("");
  const [requestEnd, setRequestEnd] = useState("");
  const [requestMessage, setRequestMessage] = useState<string | null>(null);
  const allTools = useQuery(api.listings.browse, { today });
  const currentUser = useQuery(api.users.me, {});
  const mine = useQuery(api.listings.myListings, view === "mine" ? { today } : "skip");
  const myListingsForBrowse = useQuery(api.listings.myListings, view === "browse" ? { today } : "skip");
  const create = useMutation(api.listings.create);
  const update = useMutation(api.listings.update);
  const remove = useMutation(api.listings.remove);
  const createRequest = useMutation(api.requests.create);

  async function submitListing(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      if (editingId) await update({ id: editingId, ...draft });
      else await create(draft);
      setDraft(blankDraft);
      setEditingId(null);
      setMessage(editingId ? "Listing updated." : "Your tool is listed.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save this listing.");
    } finally {
      setSaving(false);
    }
  }

  function editListing(listing: NonNullable<typeof mine>[number]) {
    setEditingId(listing.id);
    setDraft({
      name: listing.name,
      category: listing.category,
      condition: listing.condition,
      description: listing.description,
    });
    setMessage(null);
    document.getElementById("listing-form-title")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function removeListing(id: Id<"listings">) {
    setMessage(null);
    try {
      await remove({ id });
      if (editingId === id) cancelEdit();
      setMessage("Listing removed.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not remove this listing.");
    }
  }

  async function submitRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!requestTarget) return;
    setRequestMessage(null);
    try {
      await createRequest({
        listingId: requestTarget,
        startDate: dateInputToUtcMidnight(requestStart),
        endDate: dateInputToUtcMidnight(requestEnd),
      });
      setRequestTarget(null);
      setRequestStart("");
      setRequestEnd("");
      setRequestMessage("Request sent to the lender.");
    } catch (error) {
      setRequestMessage(error instanceof Error ? error.message : "Could not send your request.");
    }
  }

  function cancelEdit() {
    setEditingId(null);
    setDraft(blankDraft);
  }

  const filteredTools = allTools?.filter((tool) => categoryFilter === "all" || tool.category === categoryFilter);

  return (
    <div className="board-content">
      <div className="board-intro">
        <p className="eyebrow">Borrow what you need. Lend what you don’t.</p>
        <h1>Your neighbourhood tool board</h1>
        <p>See what’s around, then add a tool you’re happy to share.</p>
      </div>

      <div className="tabs" role="group" aria-label="Tool views">
        <button type="button" aria-pressed={view === "browse"} onClick={() => setView("browse")}>All tools</button>
        <button type="button" aria-pressed={view === "mine"} onClick={() => setView("mine")}>My listings</button>
        <button type="button" aria-pressed={view === "requests"} onClick={() => setView("requests")}>My requests</button>
        <button type="button" aria-pressed={view === "incoming"} onClick={() => setView("incoming")}>Incoming</button>
        {currentUser?.role === "admin" && <button type="button" aria-pressed={view === "admin"} onClick={() => setView("admin")}>Admin</button>}
      </div>

      {view === "browse" ? (
        <section className="panel" aria-labelledby="browse-title">
          <div className="section-heading">
            <div><p className="eyebrow">The shared shelf</p><h2 id="browse-title">All tools</h2></div>
            <label className="filter-label">
              Category
              <select value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value as Category | "all")}>
                <option value="all">All categories</option>
                {categories.map((category) => <option value={category} key={category}>{formatCategory(category)}</option>)}
              </select>
            </label>
          </div>
          {allTools === undefined ? <p className="notice" role="status">Loading tools…</p> : filteredTools?.length === 0 ? (
            <p className="notice">No tools match this category yet.</p>
          ) : (
            <ul className="tool-grid">
              {filteredTools?.map((tool) => (
                <li className="tool-card" key={tool.id}>
                  <span className={`availability ${tool.available ? "is-available" : "is-unavailable"}`}>
                    {tool.available ? "Available now" : "Currently on loan"}
                  </span>
                  <h3>{tool.name}</h3>
                  <p>{formatCategory(tool.category)}</p>
                  {myListingsForBrowse === undefined ? null : myListingsForBrowse.some((listing) => listing.id === tool.id) ? (
                    <p className="form-message">Your listing</p>
                  ) : (
                    <button
                      className="button button-secondary request-trigger"
                      type="button"
                      aria-expanded={requestTarget === tool.id}
                      onClick={() => {
                        setRequestMessage(null);
                        setRequestTarget(requestTarget === tool.id ? null : tool.id);
                      }}
                    >
                      Request dates
                    </button>
                  )}
                  {requestTarget === tool.id && (
                    <form className="request-form" onSubmit={(event) => void submitRequest(event)}>
                      <label>Start date<input required type="date" value={requestStart} onChange={(event) => setRequestStart(event.target.value)} /></label>
                      <label>End date<input required type="date" value={requestEnd} onChange={(event) => setRequestEnd(event.target.value)} /></label>
                      <button className="button button-primary" type="submit">Send request</button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          )}
          {requestMessage && <p className="form-message" role="status">{requestMessage}</p>}
        </section>
      ) : (
        view === "mine" ? <section className="mine-layout" aria-labelledby="mine-title">
          <div className="panel">
            <p className="eyebrow">Your corner of the board</p>
            <h2 id="mine-title">My listings</h2>
            {mine === undefined ? <p className="notice" role="status">Loading your listings…</p> : mine.length === 0 ? (
              <p className="notice">You haven’t listed a tool yet. Add one using the form.</p>
            ) : (
              <ul className="owned-list">
                {mine.map((listing) => (
                  <li className="owned-item" key={listing.id}>
                    <div>
                      <span className={`availability ${listing.available ? "is-available" : "is-unavailable"}`}>
                        {listing.available ? "Available now" : "Currently on loan"}
                      </span>
                      <h3>{listing.name}</h3>
                      <p>{formatCategory(listing.category)} · {formatCategory(listing.condition)}</p>
                      <p>{listing.description}</p>
                    </div>
                    <div className="item-actions">
                      <button className="button button-secondary" type="button" onClick={() => editListing(listing)}>Edit</button>
                      <button className="button button-quiet" type="button" onClick={() => void removeListing(listing.id)}>Remove</button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <form className="panel listing-form" onSubmit={(event) => void submitListing(event)}>
            <p className="eyebrow">Share something useful</p>
            <h2 id="listing-form-title">{editingId ? "Edit your listing" : "List a tool"}</h2>
            <label>Tool name<input required maxLength={80} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
            <div className="form-row">
              <label>Category<select value={draft.category} onChange={(event) => setDraft({ ...draft, category: event.target.value as Category })}>{categories.map((category) => <option value={category} key={category}>{formatCategory(category)}</option>)}</select></label>
              <label>Condition<select value={draft.condition} onChange={(event) => setDraft({ ...draft, condition: event.target.value as Condition })}>{conditions.map((condition) => <option value={condition} key={condition}>{formatCategory(condition)}</option>)}</select></label>
            </div>
            <label>Description<textarea rows={4} maxLength={500} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} /></label>
            {message && <p className="form-message" role="status">{message}</p>}
            <div className="item-actions">
              <button className="button button-primary" type="submit" disabled={saving}>{saving ? "Saving…" : editingId ? "Save changes" : "List tool"}</button>
              {editingId && <button className="button button-secondary" type="button" onClick={cancelEdit}>Cancel</button>}
            </div>
          </form>
        </section> : view === "admin" ? <AdminPanel /> : <RequestViews view={view === "requests" ? "mine" : "incoming"} />
      )}
    </div>
  );
}

function dateInputToUtcMidnight(value: string) {
  return new Date(`${value}T00:00:00.000Z`).getTime();
}
