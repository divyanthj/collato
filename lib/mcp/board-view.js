// Static resource. The host bridge supplies data after the frame loads.
export function boardHtml() {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Collato · Personal board</title>
<style>${styles}</style></head>
<body>
<main>
  <header>
    <svg viewBox="0 0 32 34" width="29" height="31" aria-hidden="true"><path stroke="#285c45" stroke-width="5" stroke-linecap="round" d="M9 12 4 23M20 5 10 29"/><path stroke="#94b47c" stroke-width="5" stroke-linecap="round" d="M26 10 20 25"/></svg>
    <h1>Collato board</h1>
    <button type="button" id="refresh" aria-label="Refresh board" title="Refresh board" disabled>
      <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 5v6h-6M20 11a8 8 0 1 0-2 6"/></svg>
    </button>
  </header>
  <p id="notice" role="status">Loading your board…</p>
  <div id="receipt" role="status"></div>
  <div id="affected"></div>
  <details id="questions" hidden>
    <summary></summary>
    <ol></ol>
    <p>Reply in this chat to resolve a question.</p>
  </details>
  <button type="button" id="toggleBoard" aria-controls="board" aria-expanded="false" hidden>Show affected cards</button>
  <section id="board" aria-label="Personal board" hidden>
    <p id="scope"></p>
    <div class="toolbar" id="toolbar">
      <label class="picker"><select id="project" aria-label="Project"></select></label>
      <label class="search">
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
        <input type="search" id="search" aria-label="Search cards" placeholder="Search" autocomplete="off">
      </label>
    </div>
    <p id="empty" class="empty" role="status" hidden></p>
    <div id="lanes" role="group" aria-label="Status"></div>
    <div id="columns"></div>
    <p id="more" hidden>Showing a selection of cards. Ask for a specific project or status to narrow the results.</p>
  </section>
</main>
<script>${script}</script>
</body></html>`;
}

const styles = `
:root{color-scheme:light;--ink:#213b30;--muted:#5d7065;--green:#285c45;--rule:#e1e7df;--wash:#f6f8f3;--mint:#e7f0e1}
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;background:transparent;color:var(--ink);font:14px/1.45 system-ui,sans-serif;-webkit-font-smoothing:antialiased}
main{border:1px solid var(--rule);border-radius:18px;background:white;overflow:hidden;padding:clamp(13px,3vw,23px);overflow-wrap:anywhere}
header,.toolbar,.search,button,h2,.meta,.cardhead{display:flex;align-items:center;gap:8px}
svg{flex-shrink:0}
h1,h2,p,blockquote,ol{margin:0}
h1{font-size:clamp(18px,3.25vw,21px);font-weight:670;letter-spacing:-.04em;flex:1}
button,select,summary,input{font:inherit;color:inherit;cursor:pointer;touch-action:manipulation}
button,select,input{appearance:none;border:0;background:none;padding:0;min-width:0;font-size:13px;border-radius:9px;min-height:36px}
button{font-weight:600;justify-content:center;color:var(--green)}
button:disabled{cursor:default;opacity:.42}
button:hover:enabled,summary:hover,.picker:hover{background:var(--wash)}
:focus-visible{outline:2px solid #57805e;outline-offset:1px}
#refresh{width:36px;flex-shrink:0;border:1px solid var(--rule)}
#notice:not(:empty),#scope:not(:empty),#more{margin-top:12px;font-size:13px;color:var(--muted)}
#notice.error{color:#993f32}
#receipt:not(:empty),#questions{margin-top:12px;background:var(--wash);padding:12px 14px;border-radius:12px;color:var(--green)}
#receipt.success{background:var(--mint)}
#receipt.warning,#questions{background:#fff7e6;color:#795321}
#receipt.error{background:#ffefeb;color:#8a3427}
#receipt small{display:block;margin-top:4px}
#affected{display:grid}
#affected button{justify-content:flex-start;text-align:left;padding:6px 8px;border-bottom:1px solid var(--rule);border-radius:0}
#affected span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#affected small{margin-left:auto;color:var(--accent);white-space:nowrap}
summary{list-style:none;border-radius:inherit}
summary::-webkit-details-marker{display:none}
summary:after,#affected button:after,#toggleBoard:after,.picker:after{content:"";display:block;flex:none;width:6px;height:6px;border:solid currentColor;border-width:0 1.6px 1.6px 0;transform:rotate(45deg);margin-right:3px}
#affected button:after{transform:rotate(-45deg)}
details[open]>summary:after,#toggleBoard[aria-expanded=true]:after{transform:rotate(225deg)}
#questions summary{display:flex;align-items:center;justify-content:space-between;font-weight:650}
#questions summary:hover{background:none}
#questions ol{padding-left:18px}
#questions li{margin:8px 0}
#questions p{font-size:13px}
#toggleBoard{margin-top:12px;border:1px solid var(--rule);width:100%}
#toggleBoard[aria-expanded=true]{margin-bottom:12px}
.toolbar{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);margin:14px 0}
.picker,.search{min-width:0;border:1px solid var(--rule);border-radius:9px}
.picker{position:relative}
.picker:after{pointer-events:none;position:absolute;right:10px;top:42%}
.picker:has(:disabled):after{display:none}
select:disabled{cursor:default;opacity:1}
select{display:block;font-weight:600;width:100%;padding:0 30px 0 10px;text-overflow:ellipsis}
.search{padding-left:10px;color:var(--muted);gap:5px}
input{width:100%;padding:0 6px 0 31px;margin-left:-31px;cursor:text;color:var(--ink)}
input::placeholder{color:var(--muted)}
#lanes,#columns{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:10px}
#lanes{display:none}
.open{--accent:#627464;--tint:#f4f6f2}
.in_progress{--accent:#9a6617;--tint:#fbf6eb}
.done{--accent:#317351;--tint:#ecf5ed}
.column{background:var(--tint);border-radius:13px;padding:9px}
h2,#lanes button{font-weight:650;font-size:13px;gap:6px;color:var(--accent)}
h2{padding:3px 3px 11px}
.count{margin-left:auto;background:#ffffffbd;min-width:21px;text-align:center;border-radius:7px;font-size:12px;line-height:21px;font-variant-numeric:tabular-nums}
.dot{display:block;flex:none;width:13px;height:13px;border:1.6px solid var(--accent);border-radius:50%;color:var(--accent)}
.in_progress .dot{background:linear-gradient(to right,currentColor 50%,transparent 50%)}
.done .dot{background:currentColor;position:relative}
.done .dot:before{content:"";position:absolute;top:1px;left:3px;width:3px;height:6px;border:solid white;border-width:0 1.5px 1.5px 0;transform:rotate(45deg)}
.card{background:white;border:1px solid #213b3017;border-radius:10px;box-shadow:0 1px 2px #24442d08}
.card+.card{margin-top:8px}
.card.changed{border-color:#8eb99b;border-left:3px solid #548e69}
.card summary{padding:11px 12px;position:relative}
.card summary:after{position:absolute;top:16px;right:11px;color:var(--muted)}
.cardhead{font-size:12px;line-height:17px;color:var(--muted);padding-right:16px;margin-bottom:6px;flex-wrap:wrap;gap:5px}
.cardhead span{white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
.cardhead b{font-weight:600;font-size:11px;color:var(--green);background:var(--mint);padding:0 5px;border-radius:4px}
.title{font-weight:600;letter-spacing:-.015em}
.meta,.detail small{font-size:12px;color:var(--muted)}
.meta{margin-top:8px}
.detail{font-size:13px;white-space:pre-wrap;padding:0 12px 11px}
.detail>*+*{display:block;margin-top:9px}
blockquote{border-left:2px solid #94b47c;color:#455e51;padding-left:9px}
.expand{width:100%;margin-top:6px}
.empty{text-align:center;padding:19px 8px;color:var(--muted);font-size:13px}
@media(max-width:579px){
  .column:not(.active),.column:not(:only-child) h2{display:none}
  #lanes:has(> :nth-child(2)){display:grid;gap:3px;margin-bottom:5px}
  #lanes button{min-height:40px;color:var(--muted);gap:5px;padding:5px 1px}
  #lanes button[aria-pressed=true]{background:var(--tint);color:var(--accent)}
  .count{margin-left:0}
  input,select{font-size:16px}
}
@media(max-width:415px){
  #lanes button{font-size:12px;gap:3px}
  #lanes .dot{display:none}
  #lanes:has(> :nth-child(3)){grid-template-columns:1fr 1.35fr 1fr}
}
`;

const script = String.raw`
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const node = (tag, cls, text) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  };
  const button = (cls, title, onClick) => {
    const el = node("button", cls, title);
    el.type = "button";
    el.onclick = onClick;
    return el;
  };
  const labels = { open: "Open", in_progress: "In progress", done: "Done" };
  const statuses = Object.keys(labels);
  const projectName = task => String(task.project || "Unsorted");
  const resize = () => requestAnimationFrame(() => window.collatoResize?.());
  const day = new Intl.DateTimeFormat("en-GB", { day:"numeric", month:"short", year:"numeric", timeZone:"UTC" });
  function date(value) {
    if (!value) return "";
    const parsed = new Date(value);
    return Number.isFinite(parsed.getTime()) ? day.format(parsed) : "";
  }

  let data, lane, changed = new Set();
  const expanded = new Set();
  const project = $("project"), search = $("search");
  const board = $("board"), toggle = $("toggleBoard"), questions = $("questions");

  function showBoard(show) {
    board.hidden = !show;
    $("affected").hidden = show;
    toggle.hidden = !data.compact || !data.tasks.length || (!show && data.tasks.length === 1);
    toggle.setAttribute("aria-expanded", String(show));
    toggle.textContent = (show ? "Hide" : "Show") + (data.tasks.length === 1 ? " affected card" : " affected cards");
    resize();
  }

  function reveal(task) {
    lane = task.status;
    expanded.add(lane);
    showBoard(true);
    renderCards(task);
  }

  function renderReceipt(receipt) {
    const panel = $("receipt");
    panel.replaceChildren();
    panel.className = "";
    $("affected").replaceChildren();
    if (!receipt) return;
    if (["applied","recorded"].includes(receipt.status)) panel.className = "success";
    if (receipt.status === "needs_review") panel.className = "warning";
    if (["failed","blocked","unavailable"].includes(receipt.status)) panel.className = "error";
    panel.append(node("p", "", receipt.message));
    if (receipt.replayed) panel.append(node("small", "", "Already saved. No duplicate was added."));
    for (const task of data.tasks.filter(task => changed.has(task.taskId)).slice(0, 3)) {
      const link = button(task.status, "", () => reveal(task));
      const dot = node("i", "dot");
      dot.setAttribute("aria-hidden", "true");
      link.append(dot, node("span", "", task.title), node("small", "", labels[task.status]));
      link.setAttribute("aria-label", "Show " + task.title + " · " + labels[task.status]);
      $("affected").append(link);
    }
  }

  function renderQuestions(items) {
    const list = questions.querySelector("ol");
    list.replaceChildren();
    if (questions.hidden) questions.open = data.receipt?.status === "needs_review";
    questions.hidden = !items.length;
    questions.querySelector("summary").textContent = items.length === 1
      ? "1 question for you" : items.length + " questions for you";
    for (const item of items) {
      const row = node("li", "", item.question);
      const action = item.action === "create" ? "New card" : item.action === "update" ? "Change card" : "";
      const due = date(item.dueDate);
      const proposal = [action, item.title, statuses.includes(item.status) && labels[item.status], due && "Due " + due].filter(Boolean);
      if (proposal.length) row.append(node("p", "", proposal.join(" · ")));
      if (item.description) row.append(node("p", "", item.description));
      list.append(row);
    }
  }

  function card(task) {
    const affected = changed.has(task.taskId);
    const el = node("details", affected ? "card changed" : "card");
    el.dataset.taskId = task.taskId;
    const summary = node("summary");
    const head = node("div", "cardhead");
    head.append(node("span", "", projectName(task)));
    if (affected) head.append(node("b", "", "Current status"));
    summary.append(head, node("div", "title", task.title));
    const due = date(task.dueDate);
    if (due) summary.append(node("div", "meta", "Due " + due));
    const detail = node("div", "detail");
    if (task.description) detail.append(node("p", "", task.description));
    if (task.sourceQuote) {
      if (affected) detail.append(node("small", "", "From this update"));
      detail.append(node("blockquote", "", "“" + task.sourceQuote + "”"));
    }
    const updated = date(task.updatedAt);
    if (updated) detail.append(node("small", "", "Updated " + updated));
    if (!detail.childElementCount) detail.append(node("small", "", "No further details."));
    el.append(summary, detail);
    return el;
  }

  function selectLane(status) {
    lane = status;
    for (const btn of $("lanes").children) btn.setAttribute("aria-pressed", String(btn.classList.contains(status)));
    for (const col of $("columns").children) col.classList.toggle("active", col.classList.contains(status));
    resize();
  }

  function renderCards(target) {
    const query = search.value.trim().toLowerCase();
    const cards = data.tasks.filter(task =>
      (!project.value || project.value === projectName(task)) &&
      (!query || [task.title, task.description, task.project].some(text => typeof text === "string" && text.toLowerCase().includes(query)))
    );
    const visible = statuses.filter(status => data.compact
      ? cards.some(task => task.status === status) : !data.filters?.status || data.filters.status === status);
    const openCards = new Set(Array.from(board.querySelectorAll(".card[open]"), el => el.dataset.taskId));
    const tabs = $("lanes"), columns = $("columns");
    tabs.replaceChildren();
    columns.replaceChildren();
    $("empty").hidden = Boolean(cards.length);
    if (!cards.length) {
      const filtered = query || project.value || data.filters?.query || data.filters?.project || data.filters?.status;
      $("empty").textContent = filtered ? "No cards match these filters." : "No cards yet. Share your next task in this chat.";
      return resize();
    }
    let focus;
    for (const status of visible) {
      const items = cards.filter(task => task.status === status);
      const col = node("section", "column " + status);
      col.setAttribute("aria-label", labels[status]);
      const tab = button(status, "", () => selectLane(status));
      const heading = node("h2");
      for (const title of [tab, heading]) {
        title.append(node("i", "dot"), labels[status], node("span", "count", items.length));
      }
      tabs.append(tab);
      columns.append(col);
      col.append(heading);
      const limit = expanded.has(status) ? items.length : 4;
      for (const task of items.slice(0, limit)) {
        const el = card(task);
        el.open = task === target || openCards.has(task.taskId);
        col.append(el);
        if (task === target) focus = el.querySelector("summary");
      }
      if (!items.length) col.append(node("p", "empty", "No cards"));
      if (items.length > limit) {
        col.append(button("expand", "Show " + (items.length - limit) + " more", () => {
          expanded.add(status);
          renderCards();
          columns.querySelector("." + status).children[limit + 1].querySelector("summary").focus();
        }));
      }
    }
    if (!cards.some(task => task.status === lane)) {
      const first = cards.find(task => changed.has(task.taskId)) || cards.find(task => task.status === "in_progress") || cards[0];
      lane = first?.status || visible[0];
    }
    selectLane(lane);
    focus?.focus();
  }

  function renderFilters(filters) {
    const selected = project.value;
    const names = [...new Set(data.tasks.map(projectName))].sort((a,b) => a.localeCompare(b));
    project.replaceChildren(new Option(filters.project || "All projects", ""));
    project.disabled = Boolean(filters.project) || !names.length;
    if (!project.disabled) {
      for (const name of names) project.add(new Option(name, name));
      if (names.includes(selected)) project.value = selected;
    }
    const status = statuses.includes(filters.status) ? labels[filters.status] : "";
    $("scope").textContent = [status, filters.query && "Cards matching “" + filters.query + "”"].filter(Boolean).join(" · ");
    $("more").hidden = !data.hasMore;
  }

  window.renderCollatoBoard = next => {
    if (!Array.isArray(next?.tasks)) return window.collatoBoardError();
    const reset = !data || data.compact !== next.compact || data.receipt?.updateId !== next.receipt?.updateId;
    changed = new Set(Array.isArray(next.receipt?.taskIds) ? next.receipt.taskIds : []);
    const tasks = next.tasks.filter(task => statuses.includes(task?.status) && (!next.compact || changed.has(task.taskId)));
    data = { ...next, tasks };
    if (reset) {
      lane = null;
      expanded.clear();
      search.value = "";
      project.replaceChildren();
      $("columns").replaceChildren();
      questions.hidden = true;
    }
    showBoard(!data.compact || (!reset && !board.hidden && data.tasks.length > 0));
    $("toolbar").hidden = Boolean(data.compact) || (!tasks.length && !search.value);
    $("notice").textContent = "";
    $("refresh").disabled = false;
    $("refresh").removeAttribute("aria-busy");
    renderReceipt(data.receipt);
    const items = Array.isArray(data.questions) ? data.questions : [];
    renderQuestions(items.filter(item => item && (!data.compact || item.updateId === data.receipt?.updateId)));
    renderFilters(data.filters || {});
    renderCards();
  };

  window.collatoBoardError = message => {
    $("notice").className = "error";
    $("notice").textContent = message || "Unable to refresh. Try again.";
    $("refresh").disabled = false;
    $("refresh").removeAttribute("aria-busy");
    resize();
  };
  $("refresh").onclick = async () => {
    $("notice").className = "";
    $("notice").textContent = "Refreshing…";
    $("refresh").disabled = true;
    $("refresh").setAttribute("aria-busy", "true");
    try { await window.collatoRefresh(); }
    catch { window.collatoBoardError(); }
  };
  toggle.onclick = () => {
    showBoard(board.hidden);
    if (toggle.hidden) $("affected").firstElementChild?.focus();
  };
  search.oninput = project.onchange = () => renderCards();
  if (window.ResizeObserver) new ResizeObserver(resize).observe(document.querySelector("main"));
})();
`;
