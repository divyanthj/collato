import { dashboardHtml } from "./dashboard-view.js";

export const dashboardResource = {
  uri: "ui://collato/personal-dashboard-v2.html",
  name: "Collato activity dashboard",
  description: "Explore personal projects, events and measurements by date.",
  mimeType: "text/html;profile=mcp-app"
};

export const dashboardMetadata = {
  ui: { resourceUri: dashboardResource.uri, visibility: ["model", "app"] },
  "openai/outputTemplate": dashboardResource.uri,
  "openai/widgetAccessible": true
};

// The template is identical for all accounts. Data travels only in the
// authorized tool result, never in the template, its URL or a third-party script.
export function dashboardContents(origin) {
  const { uri, mimeType } = dashboardResource;
  return {
    uri, mimeType, text: dashboardDocument(),
    _meta: {
      ui: { domain: origin, prefersBorder: true, csp: { connectDomains: [], resourceDomains: [] } },
      "openai/widgetDescription": "A filterable project timeline, calendar and measurement chart. Use the controls to explore the returned events."
    }
  };
}

export function dashboardResult(data, filters) {
  // Keep quotes and individual records out of the model's conversation context.
  const { events, projects, view, pending, hasMore, dashboardUrl } = data;
  const structuredContent = {
    view, eventCount: events.length, projects: projects.slice(0, 30),
    projectCount: projects.length, pending, hasMore, ...(dashboardUrl && { dashboardUrl })
  };
  const message = events.length
    ? `Showing ${events.length} event${events.length === 1 ? "" : "s"} across ${projects.length} project${projects.length === 1 ? "" : "s"}.`
    : pending ? "Collato is still organizing your updates." : "No matching events yet.";
  return {
    structuredContent,
    content: [{ type: "text", text: message + (hasMore ? " Results are partial. Narrow the date range or project." : "") }],
    _meta: { dashboard: data, filters }
  };
}

// JSON-RPC between an MCP App and the parent host. The site uses this same
// handshake in a sandboxed iframe. Only explicit refreshes can call a tool.
const bridge = String.raw`
<script>
(() => {
  let hostOrigin = "*", initialized = false, rendered = false, sequence = 1, pending = 0, timer;
  let filters = {}, height = 0;
  const send = body => parent.postMessage({ jsonrpc: "2.0", ...body }, hostOrigin);
  const notify = (method, params) => send({ method, params });
  const failed = () => {
    pending = 0;
    clearTimeout(timer);
    window.collatoDashboardError("Couldn’t load this view. Try refreshing the dashboard.");
  };
  function receive(result) {
    const data = result?._meta?.dashboard;
    if (!data || !Array.isArray(data.events) || result.isError) return failed();
    filters = result._meta.filters || {};
    rendered = true;
    pending = 0;
    clearTimeout(timer);
    window.renderCollatoDashboard(data);
    window.collatoResize();
  }
  window.collatoResize = () => requestAnimationFrame(() => {
    const next = Math.ceil(document.body.getBoundingClientRect().height);
    if (!next || next === height || !initialized) return;
    height = next;
    notify("ui/notifications/size-changed", { height });
  });
  window.collatoRefresh = () => {
    if (pending) return;
    pending = ++sequence;
    timer = setTimeout(failed, 20000);
    if (initialized) {
      send({ id: pending, method: "tools/call", params: { name: "show_dashboard", arguments: filters } });
    } else if (window.openai?.callTool) {
      window.openai.callTool("show_dashboard", filters).then(receive, failed);
    } else failed();
  };
  window.addEventListener("message", event => {
    if (event.source !== parent || (hostOrigin !== "*" && event.origin !== hostOrigin)) return;
    const message = event.data;
    if (message?.jsonrpc !== "2.0") return;
    if (!initialized && message.id === 1 && message.result) {
      if (event.origin && event.origin !== "null") hostOrigin = event.origin;
      initialized = true;
      notify("ui/notifications/initialized", {});
      window.collatoResize();
    } else if (message.method === "ui/notifications/tool-result") {
      receive(message.params);
    } else if (pending && message.id === pending) {
      receive(message.result);
    } else if (message.method === "ui/resource-teardown") {
      clearTimeout(timer);
      send({ id: message.id, result: {} });
    }
  });
  const legacy = globals => {
    if (!rendered && globals?.toolResponseMetadata?.dashboard) receive({ _meta: globals.toolResponseMetadata });
  };
  window.addEventListener("openai:set_globals", event => legacy(event.detail?.globals));
  send({ id: 1, method: "ui/initialize", params: {
    protocolVersion: "2026-01-26", appInfo: { name: "collato-dashboard", version: "2.0.0" }, appCapabilities: {}
  } });
  legacy(window.openai);
  setTimeout(() => { if (!rendered) failed(); }, 20000);
})();
</script>`;

export function dashboardDocument() {
  return dashboardHtml().replace("</body>", () => bridge + "</body>");
}
