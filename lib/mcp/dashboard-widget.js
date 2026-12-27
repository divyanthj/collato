import { withWidgetBridge } from "./widget-bridge.js";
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

export function dashboardDocument() {
  return withWidgetBridge(dashboardHtml(), "dashboard");
}
