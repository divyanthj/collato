"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import { readResponsePayload } from "@/lib/client-api";
import { trackDatafastGoal } from "@/lib/client-analytics";
import { prepareCaptureImage } from "@/lib/capture-images";

function CaptureIcon({ photo = false, stop = false }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">{stop ? <rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" stroke="none" /> : photo ? <><rect x="3" y="4" width="18" height="16" rx="3" /><circle cx="8" cy="9" r="1.4" /><path d="m4 17 5-5 4 4 3-3 5 5" strokeLinejoin="round" /></> : <><rect x="9" y="3" width="6" height="12" rx="3" /><path d="M6 11v1a6 6 0 0 0 12 0v-1M12 18v3M9 21h6" strokeLinecap="round" /></>}</svg>;
}

export function CaptureHome({ displayName = "there", workspaces = [] }) {
  const [text, setText] = useState("");
  const [typing, setTyping] = useState(false);
  const [photos, setPhotos] = useState([]);
  const [stage, setStage] = useState("idle");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(null);
  const [pending, setPending] = useState([]);
  const [pendingError, setPendingError] = useState("");
  const [pendingBusy, setPendingBusy] = useState("");
  const [seconds, setSeconds] = useState(0);
  const [audioRetry, setAudioRetry] = useState(null);
  const [submission, setSubmission] = useState(null);
  const recorder = useRef(null);
  const stream = useRef(null);
  const chunks = useRef([]);
  const draftId = useRef(null);
  const fileInput = useRef(null);
  const photosRef = useRef([]);
  const mounted = useRef(true);
  const busy = stage !== "idle" && stage !== "recording";
  const locked = stage !== "idle" || Boolean(pendingBusy);
  const editingLocked = locked || Boolean(submission);
  const firstName = displayName.split(" ")[0];

  useEffect(() => { photosRef.current = photos; }, [photos]);
  const loadPending = useCallback(async () => {
    try {
      const response = await fetch("/api/capture", { cache: "no-store" });
      const result = await readResponsePayload(response);
      if (!response.ok) throw new Error(result.error || "Couldn’t load your saved updates.");
      if (mounted.current) { setPending(result.pendingCaptures || []); setPendingError(""); }
    } catch { if (mounted.current) setPendingError("Couldn’t check for updates waiting for a workspace."); }
  }, []);
  useEffect(() => {
    mounted.current = true;
    void loadPending();
    return () => { mounted.current = false; if (recorder.current?.state === "recording") { recorder.current.onstop = null; recorder.current.stop(); } stream.current?.getTracks().forEach(track => track.stop()); photosRef.current.forEach(photo => URL.revokeObjectURL(photo.preview)); };
  }, [loadPending]);
  useEffect(() => {
    if (stage !== "recording") return;
    const timer = setInterval(() => setSeconds(value => value + 1), 1000);
    return () => clearInterval(timer);
  }, [stage]);
  useEffect(() => {
    if (stage === "recording" && seconds >= 180 && recorder.current?.state === "recording") { setStage("transcribing"); recorder.current.stop(); }
  }, [seconds, stage]);
  useEffect(() => {
    if (!pending.some(item => item.status === "processing")) return;
    const timer = setInterval(loadPending, 3000);
    return () => clearInterval(timer);
  }, [pending, loadPending]);
  useEffect(() => {
    const warn = event => { event.preventDefault(); event.returnValue = ""; };
    if (text || photos.length || audioRetry || stage !== "idle") window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [text, photos.length, audioRetry, stage]);

  function clearDraft() {
    setText(""); setTyping(false); setAudioRetry(null);
    photosRef.current.forEach(photo => URL.revokeObjectURL(photo.preview));
    setPhotos([]); draftId.current = null; setSubmission(null);
  }
  function handleResult(result) {
    if (result.status === "saved") {
      setSuccess(result.workspace);
      setPending(items => items.filter(item => item.id !== result.captureId));
      trackDatafastGoal("capture_saved", { source: "quick_capture", routing: "automatic" });
    } else if (result.status === "needs_destination") {
      setPending(items => [{ id: result.captureId, text: result.text || text, candidates: result.candidates || workspaces, status: result.status }, ...items.filter(item => item.id !== result.captureId)]);
      trackDatafastGoal("capture_destination_needed", { source: "quick_capture" });
    } else throw new Error("Your update is still being saved. Please wait a moment and try sending again.");
    clearDraft();
  }
  async function sendUpdate(body = text, inputMethod = "typed") {
    if (!body.trim() && !photosRef.current.length) return;
    setStage("saving"); setError(""); setSuccess(null);
    if (!draftId.current) draftId.current = crypto.randomUUID();
    const snapshot = submission || { text: body, files: photosRef.current.map(photo => photo.file), inputMethod, key: draftId.current };
    setSubmission(snapshot);
    try {
      const form = new FormData(); form.append("text", snapshot.text); form.append("idempotencyKey", snapshot.key); form.append("inputMethod", snapshot.inputMethod);
      snapshot.files.forEach(file => form.append("files", file));
      const response = await fetch("/api/capture", { method: "POST", body: form });
      const result = await readResponsePayload(response);
      if (!response.ok) throw new Error(result.error || "Couldn’t send your update. Your draft is still here.");
      if (result.status === "processing") {
        for (let attempt = 0; attempt < 5; attempt++) {
          await new Promise(resolve => setTimeout(resolve, 1500));
          const checkResponse = await fetch(`/api/capture?idempotencyKey=${encodeURIComponent(snapshot.key)}`, { cache: "no-store" });
          const check = await readResponsePayload(checkResponse);
          if (checkResponse.ok && ["saved", "needs_destination"].includes(check.status)) { handleResult(check); return; }
        }
        throw new Error("Your update is still processing. Wait a moment, then use Retry update to check it safely.");
      }
      handleResult(result);
    } catch (failure) {
      try {
        const checkResponse = await fetch(`/api/capture?idempotencyKey=${encodeURIComponent(snapshot.key)}`, { cache: "no-store" });
        const check = await readResponsePayload(checkResponse);
        if (checkResponse.ok && ["saved", "needs_destination"].includes(check.status)) { handleResult(check); return; }
        // A confirmed absence means validation failed before persistence. The
        // contributor can safely correct the draft and use a new request key.
        if (checkResponse.status === 404) { setSubmission(null); draftId.current = null; }
      } catch { /* Keep the immutable retry snapshot while the outcome is unknown. */ }
      setText(snapshot.text); setTyping(true); setError(failure.message || "You’re offline. Your update is still here; try again when you’re connected."); trackDatafastGoal("capture_failed", { source: "quick_capture", stage: "save" });
    }
    finally { if (mounted.current) setStage("idle"); }
  }
  async function transcribe(blob) {
    setStage("transcribing"); setAudioRetry(blob); setError("");
    try {
      const form = new FormData(); form.append("file", blob, blob.type.includes("mp4") ? "update.m4a" : "update.webm");
      const response = await fetch("/api/transcribe", { method: "POST", body: form });
      const result = await readResponsePayload(response);
      if (!response.ok || !result.text?.trim()) throw new Error(result.error || "We couldn’t hear any words. Retry the recording or type your update.");
      const combined = [text.trim(), result.text.trim()].filter(Boolean).join("\n");
      setText(combined); setAudioRetry(null);
      await sendUpdate(combined, "voice");
    } catch (failure) { setError(failure.message || "Couldn’t transcribe. Your recording is still here for retry."); setStage("idle"); }
  }
  async function startRecording() {
    setError(""); setSuccess(null); setStage("starting");
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error("Voice recording isn’t available here. You can type an update or add photos instead.");
      stream.current = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mounted.current) { stream.current.getTracks().forEach(track => track.stop()); return; }
      const mimeType = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm"].find(type => MediaRecorder.isTypeSupported(type));
      const activeRecorder = new MediaRecorder(stream.current, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 64000 });
      recorder.current = activeRecorder; chunks.current = [];
      activeRecorder.ondataavailable = event => { if (event.data.size) chunks.current.push(event.data); };
      activeRecorder.onerror = () => { stream.current?.getTracks().forEach(track => track.stop()); setStage("idle"); setError("Recording stopped unexpectedly. Please try again or type your update."); };
      activeRecorder.onstop = () => { stream.current?.getTracks().forEach(track => track.stop()); if (mounted.current) void transcribe(new Blob(chunks.current, { type: activeRecorder.mimeType || "audio/webm" })); };
      setSeconds(0); activeRecorder.start(1000); setStage("recording");
      trackDatafastGoal("capture_recording_started", { source: "quick_capture" });
    } catch (failure) {
      stream.current?.getTracks().forEach(track => track.stop()); setStage("idle"); setTyping(true);
      setError(failure.name === "NotAllowedError" ? "Microphone access is off. Allow it in your browser, or type an update below." : failure.message || "Couldn’t start recording. Please try typing instead.");
    }
  }
  function stopRecording() {
    if (recorder.current?.state !== "recording") return;
    setStage("transcribing"); recorder.current.stop();
  }
  async function addPhotos(event) {
    const files = [...event.target.files]; event.target.value = "";
    if (!files.length) return;
    if (photos.length + files.length > 6) { setError("You can send up to 6 photos in one update."); return; }
    setStage("photos"); setError(""); setSuccess(null);
    try {
      // Prepare sequentially so big camera photos do not exhaust phone memory.
      const prepared = [];
      for (const file of files) prepared.push(await prepareCaptureImage(file));
      setPhotos(items => [...items, ...prepared.map(file => ({ file, preview: URL.createObjectURL(file), id: crypto.randomUUID() }))]);
      trackDatafastGoal("capture_photos_added", { source: "quick_capture", item_count: files.length });
    } catch (failure) { setError(failure.message); }
    finally { setStage("idle"); }
  }
  async function chooseDestination(captureId, workspaceSlug) {
    setPendingBusy(captureId); setPendingError("");
    try {
      const response = await fetch("/api/capture", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ captureId, workspaceSlug }) });
      const result = await readResponsePayload(response);
      if (!response.ok || result.status !== "saved") throw new Error(result.error || "Couldn’t save there. Your update is still waiting here.");
      setPending(items => items.filter(item => item.id !== captureId)); setSuccess(result.workspace);
      trackDatafastGoal("capture_destination_confirmed", { source: "quick_capture", routing: "confirmed" });
    } catch (failure) { await loadPending(); setPendingError(failure.message); }
    finally { setPendingBusy(""); }
  }

  return <section className="capture-home mx-auto max-w-2xl text-center">
    <div className="capture-greeting mb-7 flex items-center justify-center gap-2 text-xs font-medium text-base-content/55"><span className="h-1.5 w-1.5 rounded-full bg-primary" /> A little update goes a long way</div>
    <h1 className="text-[2.6rem] font-semibold leading-[1.12] text-neutral sm:text-5xl">What’s happening,<br /><span className="text-primary">{firstName}?</span></h1>
    <p className="mx-auto mt-5 max-w-sm text-sm leading-7 text-base-content/65">Tell us what’s new. Add a photo if you like.<br />We’ll put it in the right workspace.</p>
    <div className={`record-orbit mx-auto mt-9 ${stage === "recording" ? "is-recording" : ""}`}>
      <button type="button" className="record-button" disabled={busy || Boolean(pendingBusy) || Boolean(audioRetry) || Boolean(submission)} onClick={() => stage === "recording" ? stopRecording() : void startRecording()} aria-label={stage === "recording" ? "Finish recording and send update" : "Record an update"}>
        {busy ? <span className="loading loading-spinner h-10 w-10" /> : <CaptureIcon stop={stage === "recording"} />}
      </button>
    </div>
    <div className="mt-5 min-h-12" role="status" aria-live="polite"><p className="text-sm font-semibold text-neutral">{stage === "recording" ? `Recording · ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` : stage === "transcribing" ? "Listening back…" : stage === "saving" ? "Finding its place…" : stage === "photos" ? "Preparing your photos…" : stage === "starting" ? "Opening your microphone…" : "Tap to record"}</p><p className="mt-1.5 text-xs text-base-content/50">{stage === "recording" ? "Tap again to finish and send · up to 3 minutes" : "Speak naturally. We’ll take care of the rest."}</p></div>
    <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
      <input ref={fileInput} className="hidden" type="file" multiple accept="image/jpeg,image/png,image/webp,image/gif" onChange={addPhotos} disabled={editingLocked} aria-label="Choose photos" />
      <button type="button" onClick={() => fileInput.current?.click()} disabled={editingLocked} className="photo-button"><CaptureIcon photo /> Add photos</button>
      <button type="button" onClick={() => setTyping(value => !value)} disabled={locked} className="px-3 py-2 text-xs text-base-content/55 underline decoration-base-300 underline-offset-4">{typing ? "Hide text" : "Rather type?"}</button>
    </div>
    {photos.length > 0 && <div className="mt-6 flex flex-wrap justify-center gap-3">{photos.map(photo => <div className="relative" key={photo.id}><Image unoptimized width={80} height={80} src={photo.preview} alt={photo.file.name} className="h-20 w-20 rounded-2xl border border-base-300 object-cover" /><button aria-label={`Remove ${photo.file.name}`} type="button" className="absolute -right-2 -top-2 flex h-6 w-6 items-center justify-center rounded-full border border-base-300 bg-base-100 text-sm" disabled={editingLocked} onClick={() => { URL.revokeObjectURL(photo.preview); setPhotos(items => items.filter(item => item.id !== photo.id)); }}>×</button></div>)}</div>}
    {typing && <div className="mt-6 text-left"><label className="mb-2 block text-xs font-medium" htmlFor="capture-text">Your update</label><textarea id="capture-text" className="textarea textarea-bordered w-full text-sm leading-6" placeholder="What happened? Mention the project or place if you can." rows={4} value={text} onChange={event => setText(event.target.value)} maxLength={30000} disabled={editingLocked} /></div>}
    {(photos.length > 0 || text.trim()) && <button type="button" className="btn btn-primary mt-4 min-w-40" disabled={locked || Boolean(audioRetry)} onClick={() => void sendUpdate()}>{submission ? "Retry update" : "Send update"} <span aria-hidden="true">↗</span></button>}
    {audioRetry && <div className="mt-5 flex flex-wrap justify-center gap-3"><button className="btn btn-outline btn-sm" disabled={locked} onClick={() => void transcribe(audioRetry)}>Retry recorded update</button><button className="btn btn-ghost btn-sm" disabled={locked} onClick={() => { setAudioRetry(null); setError(""); }}>Discard recording</button></div>}
    {error && <p className="mt-5 rounded-2xl bg-error/10 p-4 text-sm text-error" role="alert">{error}</p>}
    {success && <div className="notice-success mt-6" role="status"><span className="mr-2" aria-hidden="true">✓</span> Update saved to <strong>{success.name}</strong>{success.organizationName && <span className="block pt-1 text-xs font-normal">{success.organizationName}</span>}</div>}
    {pending.length > 0 && <section className="simple-panel mt-8 p-5 text-left" aria-label="Updates waiting for a workspace">
      <h2 className="text-base font-semibold">One quick thing.</h2>
      <p className="mt-2 text-sm text-base-content/65">Your updates are safely saved here.</p>
      {pending.map(item => <div className="mt-5 border-t border-base-300 pt-4" key={item.id}>
        {item.text && <p className="mb-4 line-clamp-3 text-sm leading-6 text-base-content/70">“{item.text}”</p>}
        {item.status === "processing" ? <p className="text-sm text-base-content/60" role="status">Finishing your update…</p> : <>
          <p className="mb-3 text-sm text-base-content/65">Which workspace is it for?</p>
          <div className="grid gap-2">{(item.candidates || workspaces).map(workspace => <button key={workspace.slug} type="button" onClick={() => void chooseDestination(item.id, workspace.slug)} disabled={Boolean(pendingBusy) || stage !== "idle"} className="destination-button"><span><strong className="block text-sm">{workspace.name}</strong><span className="text-xs text-base-content/55">{workspace.organizationName}</span></span><span aria-hidden="true">{pendingBusy === item.id ? "…" : "↗"}</span></button>)}</div>
          {item.candidates?.length === 0 && <p className="text-sm text-base-content/60">The original workspace is no longer available to you. Ask its owner to restore access so this update can finish saving.</p>}
        </>}
      </div>)}
    </section>}
    {pendingError && <p className="mt-4 text-sm text-error" role="alert">{pendingError} <button type="button" className="underline" onClick={loadPending}>Try again</button></p>}
    <p className="mt-10 text-[11px] text-base-content/45">Shared only with the team in the chosen workspace.</p>
  </section>;
}
