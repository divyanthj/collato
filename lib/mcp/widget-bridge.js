// Static HTML only. All user data comes from the authenticated host's tool
// result. Bind the allowed read method at template creation, never from a
// message, so no refresh or retry can call a write tool.
export function withWidgetBridge(html, kind) {
  const board = kind === "board";
  const script = String.raw`
<script>
(() => {
  const board = ${board};
  const key = board ? "board" : "dashboard";
  const method = board ? "get_progress" : "show_dashboard";
  const render = board ? window.renderCollatoBoard : window.renderCollatoDashboard;
  const showError = board ? window.collatoBoardError : window.collatoDashboardError;
  let hostOrigin = "*", initialized = false, rendered = false, closed = false;
  let sequence = 1, pending = 0, timer, refreshTimer, height = 0, filters = {};
  let replayed = false, attempts = 0, resume = false;
  const delays = [1400, 2800, 5500, 10000, 18000, 22000];
  const send = body => parent.postMessage({ jsonrpc: "2.0", ...body }, hostOrigin);
  const notify = (method, params) => send({ method, params });
  function clearPending() {
    clearTimeout(timer);
    clearTimeout(refreshTimer);
    pending = 0;
    resume = false;
  }
  function failed() {
    if (closed) return;
    clearPending();
    showError("Couldn’t load this view. Try refreshing.");
  }
  function receive(result) {
    if (closed) return;
    let data = result?._meta?.[key];
    if (result?.isError || !Array.isArray(board ? data?.tasks : data?.events)) return failed();
    const next = result._meta.filters || {};
    if (board && filters.updateId && (next.updateId !== filters.updateId || next.revision !== filters.revision)) return failed();
    if (board && next.updateId && (data.receipt?.updateId !== next.updateId || (next.revision && data.receipt?.revision !== next.revision))) return failed();
    filters = next;
    rendered = true;
    clearPending();
    if (board && data.receipt) {
      replayed = replayed || data.receipt.replayed;
      data = { ...data, receipt: { ...data.receipt, replayed } };
    }
    render(data);
    window.collatoResize();
    // Follow only the submitted revision, for about a minute. Stop on any
    // terminal outcome, error or teardown. Afterwards manual refresh remains.
    if (board && filters.updateId && filters.revision && data.receipt?.status === "processing" && attempts < delays.length) {
      refreshTimer = setTimeout(() => {
        if (closed) return;
        if (document.hidden) resume = true;
        else window.collatoRefresh();
      }, delays[attempts++]);
    }
  }
  if (board) document.addEventListener("visibilitychange", () => {
    if (resume && !document.hidden) window.collatoRefresh();
  });
  window.collatoResize = () => requestAnimationFrame(() => {
    if (closed || !initialized) return;
    const next = Math.ceil(document.body.getBoundingClientRect().height);
    if (!next || next === height) return;
    height = next;
    notify("ui/notifications/size-changed", { height });
  });
  window.collatoRefresh = () => {
    if (closed || pending) return;
    resume = false;
    clearTimeout(refreshTimer);
    const id = pending = ++sequence;
    timer = setTimeout(failed, 20000);
    if (initialized) {
      send({ id, method: "tools/call", params: { name: method, arguments: filters } });
    } else if (window.openai?.callTool) {
      window.openai.callTool(method, filters).then(result => {
        if (id === pending) receive(result);
      }, () => { if (id === pending) failed(); });
    } else failed();
  };
  window.addEventListener("message", event => {
    if (closed || event.source !== parent || (hostOrigin !== "*" && event.origin !== hostOrigin)) return;
    const message = event.data;
    if (message?.jsonrpc !== "2.0") return;
    if (!initialized && message.id === 1 && message.result) {
      if (event.origin && event.origin !== "null") hostOrigin = event.origin;
      initialized = true;
      notify("ui/notifications/initialized", {});
      window.collatoResize();
    } else if (initialized && message.method === "ui/notifications/tool-result") {
      receive(message.params);
    } else if (message.method === "ui/resource-teardown") {
      clearPending();
      closed = true;
      send({ id: message.id, result: {} });
    } else if (pending && message.id === pending) {
      receive(message.result);
    }
  });
  const legacy = globals => {
    if (!rendered && globals?.toolResponseMetadata?.[key]) receive({ _meta: globals.toolResponseMetadata });
  };
  window.addEventListener("openai:set_globals", event => legacy(event.detail?.globals));
  timer = setTimeout(failed, 20000);
  send({ id: 1, method: "ui/initialize", params: {
    protocolVersion: "2026-01-26", appInfo: { name: "collato-" + key, version: "4.0.0" }, appCapabilities: {}
  } });
  legacy(window.openai);
})();
</script>`;
  return html.replace("</body>", () => script + "</body>");
}
