"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import {
  importIssue, MAX_FILE_BYTES, MAX_SELECTION, parseHistory, prepareImport
} from "@/lib/history-import";

const PAGE_SIZE = 10;
const plural = n => n === 1 ? "update" : "updates";

export function HistoryImport({ account }) {
  const file = useRef(null);
  const [paste, setPaste] = useState("");
  const [preview, setPreview] = useState(null);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState([]);
  const [edits, setEdits] = useState({});
  const [review, setReview] = useState(false);
  const [receipts, setReceipts] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [workspace, setWorkspace] = useState("");
  const [complete, setComplete] = useState(false);

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    const rows = preview?.rows || [];
    if (!term) return rows;
    return rows.filter(row => row.text.toLowerCase().includes(term) ||
      row.title.toLowerCase().includes(term) || row.eventDate.includes(term));
  }, [preview, query]);
  const pending = selected.filter(row => !receipts[row.index]).map(row => edits[row.index] || row);
  const atLimit = selected.length >= MAX_SELECTION;
  const saved = Object.values(receipts);
  const already = saved.filter(value => value === "Already imported").length;

  function openPreview(text, format) {
    setError("");
    try {
      setPreview(parseHistory(text, format));
      setPaste("");
    } catch (err) {
      setError(err.message);
    }
  }

  async function chooseFile(event) {
    const chosen = event.target.files?.[0];
    event.target.value = "";
    if (!chosen) return;
    if (chosen.size > MAX_FILE_BYTES) return setError("Open a smaller file of up to 64 MB.");
    if (!/\.(json|txt)$/i.test(chosen.name)) return setError("Unzip the archive first, then choose a JSON or TXT file.");
    setBusy(true);
    try {
      openPreview(await chosen.text(), /\.json$/i.test(chosen.name) ? "json" : "text");
    } catch {
      setError("Couldn’t read that file. Try a different file.");
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    setError("");
    setWorkspace("");
    setPreview(null);
    setSelected([]);
    setPage(0);
    setQuery("");
    setEdits({});
    setReview(false);
    setComplete(false);
    setReceipts({});
  }

  function showPage(next, reviewing = false) {
    setPage(next);
    setReview(reviewing);
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function toggle(row) {
    setError("");
    if (selected.includes(row)) {
      const next = selected.filter(item => item !== row);
      setSelected(next);
      if (!next.length) setReview(false);
    } else if (!atLimit) setSelected([...selected, row]);
  }

  async function save() {
    if (busy || !pending.length || pending.some(importIssue)) return;
    setBusy(true);
    setError("");
    try {
      // Save in order and stop at the first failure. Confirmed entries stay
      // locked and are excluded from the next attempt.
      for (const row of pending) {
        const response = await fetch("/api/dashboard/import", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Collato-Account": account },
          body: JSON.stringify(await prepareImport(row))
        });
        const data = await response.json();
        if (!response.ok || data.status !== "saved") {
          setError(data.error || "Import paused. Check the remaining updates and try again.");
          return;
        }
        if (data.workspaceSlug) setWorkspace(data.workspaceSlug);
        setReceipts(current => ({ ...current, [row.index]: data.replayed ? "Already imported" : "Saved" }));
      }
      setComplete(true);
    } catch {
      setError("Import paused. Check your connection and retry the remaining updates.");
    } finally {
      setBusy(false);
    }
  }

  if (!preview) return (
    <section className="simple-panel mt-7 p-5 sm:p-7">
      <h2 className="text-xl font-semibold">Choose a file</h2>
      <p className="mt-2 text-sm leading-6 text-base-content/75">
        Unzip your <a className="font-medium text-primary underline underline-offset-2" href="https://help.openai.com/en/articles/7260999-exporting-your-chatgpt-history-and-data" rel="noreferrer" target="_blank">ChatGPT export</a> and open <strong>conversations.json</strong>.
        You can also use a dated TXT or JSON file.
      </p>
      <input ref={file} type="file" hidden accept=".json,.txt" onChange={chooseFile} disabled={busy} />
      <div className="mt-5 flex flex-wrap items-center gap-4">
        <button type="button" className="btn btn-primary" onClick={() => file.current.click()} disabled={busy}>
          {busy ? "Reading file…" : "Open file"}
        </button>
        <span className="text-sm text-base-content/65">Up to 64 MB</span>
      </div>
      <details className="mt-6 border-t border-base-300 pt-5">
        <summary className="cursor-pointer font-semibold text-primary">Paste updates instead</summary>
        <p className="my-3 text-sm text-base-content/75">Enter one update per line. Start each with the date, or add it at review.</p>
        <textarea aria-label="Dated updates" rows={5} autoComplete="off" spellCheck={false} className="textarea textarea-bordered w-full"
          value={paste} disabled={busy} onChange={event => setPaste(event.target.value)}
          placeholder={"2026-12-19 Bench press 10 kg per hand.\n2026-12-23 Bench press 12.5 kg per hand."} />
        <button type="button" className="btn btn-outline mt-3" disabled={busy || !paste.trim()} onClick={() => openPreview(paste, "auto")}>
          Preview updates
        </button>
      </details>
      {error && <p className="mt-4 text-sm text-error" role="alert">{error}</p>}
      <p className="mt-6 rounded-xl bg-base-200 px-4 py-3 text-sm leading-6 text-primary">
        Preview stays on this device. You choose and edit each update before sending it to Collato.
        ChatGPT previews include only your messages.
      </p>
    </section>
  );

  if (complete) return (
    <section className="simple-panel mt-7 p-6" role="status">
      <h2 className="text-xl font-semibold">Import complete</h2>
      <p className="mt-3 text-sm leading-6">{saved.length - already} new {plural(saved.length - already)} saved.
        {already > 0 && " " + already + " already imported."} Insights may take a moment to refresh.</p>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <Link className="btn btn-primary" href={workspace ? "/dashboard/" + encodeURIComponent(workspace) + "/insights" : "/dashboard"} prefetch={false}>
          {workspace ? "View insights" : "Back to dashboard"}
        </Link>
        <button type="button" className="btn btn-outline" onClick={reset}>Open another file</button>
      </div>
    </section>
  );

  const visible = review ? selected : filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  return (
    <section className="simple-panel mt-7">
      <header className="p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-semibold">{review ? "Review your selection" : "Choose updates"}</h2>
          <button type="button" className="text-sm font-semibold text-primary" disabled={busy} onClick={reset}>Clear preview</button>
        </div>
        {review ? (
          <p className="mt-3 text-sm leading-6 text-base-content/75">
            Check dates and remove private details. Collato sends selected updates for AI analysis. They appear on your personal board and are available to your connected assistants.
          </p>
        ) : (
          <>
            <p className="my-3 text-sm leading-6 text-base-content/75">
              {preview.rows.length} {plural(preview.rows.length)} found. Choose up to {MAX_SELECTION} per import.
              {preview.duplicates > 0 && " Removed " + preview.duplicates + " duplicate " + plural(preview.duplicates) + "."}
              {preview.skipped > 0 && " Skipped " + preview.skipped + " unsupported " + plural(preview.skipped) + "."}
            </p>
            <input type="search" value={query} onChange={event => { setQuery(event.target.value); setPage(0); }}
              className="input input-bordered w-full" aria-label="Search preview" placeholder="Search by conversation, text or date" autoComplete="off" />
          </>
        )}
      </header>
      {!visible.length && <p className="px-6 py-7 text-center text-sm text-base-content/75">No updates match your search.</p>}
      <ol>
        {visible.map(item => {
          const row = edits[item.index] || item;
          const included = selected.includes(item);
          const receipt = receipts[item.index];
          return (
            <li key={row.index} className={"border-t border-base-300 p-5 sm:px-6" + (included && !review ? " bg-base-200" : "")}>
              {review ? (
                <fieldset disabled={busy || Boolean(receipt)} className="min-w-0">
                  <div className="flex items-center justify-between gap-3">
                    <span className="truncate text-sm font-medium">{item.title}</span>
                    {receipt ? <span className="text-sm font-semibold text-primary">{receipt}</span> :
                      <button type="button" className="text-sm font-medium text-primary" onClick={() => toggle(item)}>Remove</button>}
                  </div>
                  <input type="date" aria-label="Update date" min="0001-01-01" max="9999-12-31"
                    className="input input-bordered input-sm my-3 max-w-full" value={row.eventDate}
                    onChange={event => setEdits({ ...edits, [item.index]: { ...row, eventDate: event.target.value } })} />
                  <textarea aria-label="Update text" rows={3} value={row.text} autoComplete="off" spellCheck={false}
                    className="textarea textarea-bordered w-full leading-6"
                    onChange={event => setEdits({ ...edits, [item.index]: { ...row, text: event.target.value } })} />
                  {importIssue(row) && <p role="alert" className="mt-1 text-sm text-error">{importIssue(row)}</p>}
                </fieldset>
              ) : (
                <label className="flex cursor-pointer items-start gap-3">
                  <input type="checkbox" className="checkbox checkbox-primary mt-1" checked={included}
                    disabled={Boolean(receipt) || (!included && atLimit)} onChange={() => toggle(item)} />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center justify-between gap-1 text-xs text-base-content/70">
                      <span className="truncate font-medium">{item.title}</span>
                      <span>{receipt || row.eventDate || "Date needed"}</span>
                    </span>
                    <span className="mt-2 line-clamp-3 whitespace-pre-wrap break-words text-sm leading-6">{row.text}</span>
                  </span>
                </label>
              )}
            </li>
          );
        })}
      </ol>
      {!review && filtered.length > PAGE_SIZE && (
        <nav aria-label="Preview pages" className="flex flex-wrap items-center justify-between gap-2 border-t border-base-300 p-4 text-sm">
          <button type="button" className="btn btn-sm btn-outline" disabled={!page} onClick={() => showPage(page - 1)}>Previous</button>
          <span>{page + 1} of {Math.ceil(filtered.length / PAGE_SIZE)}</span>
          <button type="button" className="btn btn-sm btn-outline" disabled={(page + 1) * PAGE_SIZE >= filtered.length}
            onClick={() => showPage(page + 1)}>Next</button>
        </nav>
      )}
      <footer className="sticky bottom-0 rounded-b-2xl border-t border-base-300 bg-white p-4 sm:px-6">
        {error && <p role="alert" className="mb-3 text-sm text-error">{error}</p>}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span role="status" className="text-sm font-medium">
            {saved.length || busy ? saved.length + " of " + selected.length + " confirmed" : selected.length + " selected"}
          </span>
          {review ? (
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={() => showPage(page)}>Back</button>
              <button type="button" className="btn btn-primary btn-sm" disabled={busy || !pending.length || pending.some(importIssue)} onClick={save}>
                {busy ? "Importing…" : "Import " + pending.length + " " + plural(pending.length)}
              </button>
            </div>
          ) : (
            <button type="button" className="btn btn-primary btn-sm" disabled={!selected.length} onClick={() => showPage(page, true)}>Review selected</button>
          )}
        </div>
      </footer>
    </section>
  );
}
