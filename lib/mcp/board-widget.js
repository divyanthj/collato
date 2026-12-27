import { boardHtml } from "./board-view.js";
import { withWidgetBridge } from "./widget-bridge.js";

export const boardResource = {
  uri: "ui://collato/personal-board-v4.html",
  name: "Collato personal Kanban",
  description: "Check what changed after a save, explore your cards and see what needs a decision.",
  mimeType: "text/html;profile=mcp-app"
};

// Writes can render a receipt. The app can only call the read tool.
export function boardMetadata(readable) {
  return {
    ui: { resourceUri: boardResource.uri, visibility: readable ? ["model", "app"] : ["model"] },
    "openai/outputTemplate": boardResource.uri,
    "openai/widgetAccessible": readable
  };
}

export function boardContents(origin) {
  return {
    uri: boardResource.uri, mimeType: boardResource.mimeType,
    text: withWidgetBridge(boardHtml(), "board"),
    _meta: {
      ui: { domain: origin, prefersBorder: true, csp: { connectDomains: [], resourceDomains: [] } },
      "openai/widgetDescription": "A read-only personal Kanban board or a save receipt. Follow-up checks only read progress for this update."
    }
  };
}

export function boardResult(name, result, args) {
  const write = name !== "get_progress";
  // Never put a write payload (text, entry key, etc.) into a refresh request.
  const filters = write || args.updateId
    ? { updateId: result.updateId ?? args.updateId, revision: result.receipt?.revision ?? result.revision ?? args.revision }
    : args;
  const { tasks = [], questions = [], ...fields } = result;
  const board = {
    ...(result.boardUrl && { boardUrl: result.boardUrl }),
    compact: Boolean(filters.updateId), filters, tasks, questions, hasMore: Boolean(result.hasMore),
    ...(result.receipt && { receipt: { ...result.receipt, replayed: Boolean(result.replayed) } })
  };
  // Keep source excerpts and card descriptions out of model-visible text.
  const structuredContent = write ? fields : {
    ...fields, questions,
    tasks: tasks.map(({ taskId, title, project, status, dueDate, updatedAt, sourceUpdateId }) =>
      ({ taskId, title, project, status, dueDate, updatedAt, sourceUpdateId }))
  };
  return {
    structuredContent, content: [{ type: "text", text: JSON.stringify(structuredContent) }],
    _meta: { board, filters }
  };
}
