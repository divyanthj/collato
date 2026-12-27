"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

// The website hosts the same MCP App as ChatGPT. The sandbox gets only
// display rows. It cannot access cookies, fetch, navigate or mutate a workspace.
export function PersonalInsights({ documentHtml, data }) {
  const router = useRouter();
  const frame = useRef(null);
  const request = useRef(null);
  const [ready, setReady] = useState(false);
  const [started, setStarted] = useState(false);
  const [height, setHeight] = useState(520);

  useEffect(() => {
    function receive(event) {
      const child = frame.current?.contentWindow;
      if (!child || event.source !== child || event.data?.jsonrpc !== "2.0") return;
      const { method, id, params } = event.data;
      if (method === "ui/initialize") {
        child.postMessage({ jsonrpc: "2.0", id, result: {
          protocolVersion: "2026-01-26", hostInfo: { name: "Collato", version: "2.0.0" },
          hostCapabilities: { serverTools: {} }, hostContext: { displayMode: "inline" }
        } }, "*");
      } else if (method === "ui/notifications/initialized") {
        setStarted(true);
      } else if (method === "ui/notifications/size-changed" && Number.isFinite(params?.height)) {
        setHeight(Math.min(20000, Math.max(260, Math.ceil(params.height) + 3)));
      } else if (method === "tools/call" && params?.name === "show_dashboard" && Number.isSafeInteger(id)) {
        request.current = id;
        router.refresh();
      }
    }
    window.addEventListener("message", receive);
    setReady(true);
    return () => window.removeEventListener("message", receive);
  }, [router]);

  useEffect(() => {
    if (!started) return;
    const now = new Date();
    const today = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    const result = { _meta: { dashboard: { ...data, today } } };
    const id = request.current;
    request.current = null;
    const rpc = id === null ? { method: "ui/notifications/tool-result", params: result } : { id, result };
    frame.current?.contentWindow?.postMessage({ jsonrpc: "2.0", ...rpc }, "*");
  }, [data, started]);

  useEffect(() => {
    const refresh = () => { if (document.visibilityState === "visible") router.refresh(); };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [router]);

  return (
    <section className="mt-6" aria-label="Your personal insights">
      {ready ? <iframe ref={frame} title="Collato timeline, calendar and measurement trends"
        className="block w-full border-0" style={{ height }} sandbox="allow-scripts"
        referrerPolicy="no-referrer" srcDoc={documentHtml} />
        : <p className="py-8 text-center text-sm text-base-content/60">Loading your updates…</p>}
    </section>
  );
}
