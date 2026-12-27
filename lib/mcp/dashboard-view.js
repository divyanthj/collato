// A single static resource for the sandboxed Collato and MCP Apps frames.
// Hosts install the bridge separately. Never interpolate update text into HTML.
export function dashboardHtml() {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Collato · Personal dashboard</title>
<style>${styles}</style></head>
<body>
<main>
  <header>
    <div class="identity">
      <svg viewBox="0 0 32 34" width="29" height="31" aria-hidden="true"><path stroke="#285c45" stroke-width="5" stroke-linecap="round" d="M9 12 4 23M20 5 10 29"/><path stroke="#94b47c" stroke-width="5" stroke-linecap="round" d="M26 10 20 25"/></svg>
      <label class="picker project"><select id="project" aria-label="Project" disabled><option value="">All projects</option></select></label>
    </div>
    <button type="button" id="refresh" aria-label="Refresh dashboard" title="Refresh dashboard"></button>
  </header>
  <nav aria-label="Dashboard views"></nav>
  <div id="notice" role="status"></div>
  <section id="content" aria-label="Personal events"><p class="empty" role="status">Loading your updates…</p></section>
</main>
<script>${script}</script>
</body></html>`;
}

const styles = `
:root{color-scheme:light;--ink:#213b30;--muted:#5d7065;--green:#285c45;--rule:#e1e7df;--wash:#f6f8f3;--mint:#e7f0e1}
*{box-sizing:border-box}
body{margin:0;background:transparent;color:var(--ink);font:14px/1.45 system-ui,sans-serif;-webkit-font-smoothing:antialiased}
main{border:1px solid var(--rule);border-radius:18px;background:white;overflow:hidden;--pad:clamp(14px,3vw,24px)}
header,.identity,nav,button,.picker,.row,.bar,.tag,.pager,.legend,.key,.dots{display:flex;align-items:center}
header,.bar{justify-content:space-between;gap:10px}
header{padding:var(--pad) var(--pad) 10px}
.identity{gap:9px;min-width:0}
.identity>svg,button>svg,.symbol{flex-shrink:0}
button,select,summary{font:inherit;color:inherit;cursor:pointer;touch-action:manipulation}
button,select{appearance:none;border:0;background:none;padding:0}
button{font-weight:600;justify-content:center;border-radius:9px;gap:6px;min-height:35px}
button:disabled{cursor:default;opacity:.42}
button:hover:enabled,summary:hover,.picker:hover{background:var(--wash)}
button:focus-visible,summary:focus-visible,select:focus-visible{outline:2px solid #57805e;outline-offset:1px}
#refresh,.pager button{width:35px;flex-shrink:0;border:1px solid var(--rule);color:var(--green)}
.picker{border-radius:9px;min-width:0;position:relative;font-size:13px;font-weight:550;border:1px solid var(--rule)}
.picker:after{content:"";pointer-events:none;position:absolute;right:13px;top:50%;width:6px;height:6px;border:solid currentColor;border-width:0 1.6px 1.6px 0;transform:translateY(-70%) rotate(45deg)}
select{font-weight:inherit;color:inherit;min-width:0;max-width:100%;height:35px;padding:0 31px 0 11px;text-overflow:ellipsis;border-radius:inherit}
.project{font-size:clamp(18px,3.25vw,21px);font-weight:670;letter-spacing:-.04em;border:0}
.project select{letter-spacing:inherit;padding-left:3px;field-sizing:content}
.project:has(select:disabled):after{content:none}
.project select:disabled{cursor:default;opacity:1;padding-right:0}
option{font-size:14px;font-weight:400}
nav{gap:clamp(5px,3vw,21px);padding:0 var(--pad);border-bottom:1px solid var(--rule)}
nav button{color:var(--muted);padding:0 5px;min-height:43px;border-radius:6px 6px 0 0;font-size:13px;position:relative}
nav button[aria-pressed=true]{color:var(--green)}
nav button[aria-pressed=true]:after{content:"";height:3px;border-radius:3px;background:var(--green);position:absolute;bottom:-1px;left:0;right:0}
#notice:not(:empty){margin:14px var(--pad) 0;color:var(--muted);font-size:12px}
#notice[data-error=true]{color:#9a3d2d}
#content{padding:16px var(--pad) var(--pad)}
.filters{font-size:13px;color:var(--muted);margin-bottom:15px}
.filters .picker{color:var(--ink);flex-shrink:0}
h2,p,blockquote{margin:0}
h2{font-size:16px;font-weight:640;letter-spacing:-.02em}
.stamp,.tag,.value,.tick{font-variant-numeric:tabular-nums}
.stamp{font-size:12px;font-weight:630;color:var(--muted);padding:5px 0}
.group+.group{margin-top:12px}
.entry{position:relative}
.group .entry:not(:last-child):before{content:"";position:absolute;left:16px;top:37px;bottom:-30px;border-left:1px solid var(--rule)}
.group .symbol{align-self:flex-start;margin-top:4px}
summary{display:block;list-style:none;border-radius:9px}
summary::-webkit-details-marker{display:none}
.row{gap:10px;padding:10px 1px}
.symbol{background:var(--tint);color:var(--color);display:grid;place-items:center;width:31px;height:31px;border-radius:50%;position:relative}
.activity{--color:#277453;--tint:#e6f3e8}
.decision{--color:#8054ab;--tint:#f2ebfb}
.measurement{--color:#306fa6;--tint:#e4f0fc}
.commitment{--color:#9b6018;--tint:#faf0d9}
.copy{flex:1;min-width:0;overflow-wrap:anywhere}
.title{font-size:14px;font-weight:580;letter-spacing:-.015em}
.meta{font-size:12px;line-height:1.5;color:var(--muted);margin-top:2px}
.tag{display:inline-block;max-width:35%;overflow-wrap:anywhere;font-weight:650;color:var(--color);font-size:14px;text-align:right}
.arrow{display:flex;color:#718476;flex-shrink:0}
details[open] .arrow{transform:rotate(90deg)}
blockquote{border-radius:0 8px 8px 0;border-left:2px solid #a5bf98;margin:0 0 14px 42px;font-size:13px;line-height:1.55;background:var(--wash);padding:11px;color:#3d5947;overflow-wrap:anywhere;white-space:pre-wrap}
.more,.reset{margin:12px auto 0;color:var(--green);font-size:13px;padding:0 14px;border:1px solid var(--rule)}
.empty{padding:35px 12px;text-align:center;color:var(--muted);font-size:13px;overflow-wrap:anywhere}
.empty h2{color:var(--ink);margin-bottom:6px}
.calendar{display:grid;gap:18px;grid-template-columns:minmax(0,1fr)}
.pager{gap:5px}
.pager .today{width:auto;padding:0 11px;font-size:12px}
.month{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:3px;margin-top:12px;text-align:center}
.weekday{color:var(--muted);font-size:11px;font-weight:600;padding-bottom:4px}
.day{font-size:13px;min-height:38px;flex-direction:column;gap:3px;line-height:1.15;color:var(--muted);font-weight:460}
.day.filled{font-weight:650;background:var(--wash);color:var(--ink)}
.day[aria-current=date]{box-shadow:inset 0 0 0 1px #81a371}
.day[aria-pressed=true],.day[aria-pressed=true]:hover{color:white;background:var(--green);box-shadow:none;font-weight:650}
.dots{height:4px;gap:2px}
.dots i,.key i{width:5px;height:5px;background:var(--color);border-radius:50%}
.day[aria-pressed=true] i{background:var(--tint)}
.legend{gap:5px 11px;color:var(--muted);flex-wrap:wrap;font-size:11px;margin-top:12px}
.key{gap:5px}
.key i{width:7px;height:7px}
.agenda{border-top:1px solid var(--rule);padding-top:12px;min-width:0}
@media(min-width:700px){
 .calendar{grid-template-columns:minmax(300px,1fr) minmax(0,1fr);gap:24px}
 .agenda{padding:0 0 0 22px;border-top:none;border-left:1px solid var(--rule)}
 .day{min-height:43px}
}
.series{max-width:100%;width:fit-content}
.series select{font-size:14px;max-width:100%}
.reading{margin:20px 0 0}
.value{display:flex;align-items:baseline;gap:7px;flex-wrap:wrap;font-weight:670;font-size:30px;letter-spacing:-.045em;line-height:1.1;overflow-wrap:anywhere}
.unit{font-size:16px;font-weight:530;letter-spacing:0;color:var(--muted)}
.plot{width:100%;margin:12px 0 4px;display:block;touch-action:pan-y;cursor:crosshair}
.tick{font:11px system-ui,sans-serif;fill:#617569}
.source{margin-top:12px;border-top:1px solid var(--rule);padding-top:6px}
@media(max-width:390px){nav{justify-content:space-between}nav button{font-size:12px;padding:0 2px;gap:4px}.row{gap:8px}.tag{font-size:13px}blockquote{margin-left:39px}}
@media(max-width:330px){nav svg{display:none}.filters{font-size:12px}.identity{gap:5px}.picker{font-size:12px}.project{font-size:17px}}
`;

// Keep the script literal intact through server bundling and minification.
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
  const svg = (tag, attrs) => {
    const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
    return el;
  };
  const paths = {
    refresh:"M21 4v6h-6 M3 20v-6h6 M4 9a8.5 8.5 0 0 1 15-3l2 4 M20 15a8.5 8.5 0 0 1-15 3l-2-4",
    timeline:"M8 5h12 M8 12h12 M8 19h12 M3 5h.2 M3 12h.2 M3 19h.2",
    calendar:"M4 5h16v16H4z M4 10h16 M8 3v4 M16 3v4 M8 14h1 M12 14h1 M8 17h1",
    trends:"M3 18l6-7 4 3 8-10 M15 4h6v6",
    commitment:"M4 4h16v16H4z M8 12l3 3 5-6",
    activity:"M2 12h5l3-8 4 16 3-8h5",
    decision:"M5 4v16 M5 5c5-5 8 4 15-1v10c-7 5-10-4-15 1",
    measurement:"M5 19v-6 M12 19V5 M19 19V9",
    right:"M9 5l7 7-7 7",left:"M15 5l-7 7 7 7"
  };
  const icon = (name, size=16) => {
    const el = svg("svg",{width:size,height:size,viewBox:"0 0 24 24",fill:"none",stroke:"currentColor","stroke-width":1.9,"stroke-linecap":"round","stroke-linejoin":"round","aria-hidden":"true"});
    el.append(svg("path",{d:paths[name]}));
    return el;
  };
  function button(label, click, cls, symbol) {
    const el = node("button",cls);
    el.type = "button";
    el.setAttribute("aria-label",label);
    el.addEventListener("click",click);
    if (symbol) { el.title = label; el.append(icon(symbol)); }
    else el.textContent = label;
    return el;
  }
  function picker(id, label, options, selected, changed) {
    const select = node("select");
    select.id = id;
    select.setAttribute("aria-label", label);
    select.append(...options.map(([key, value]) => new Option(value, key)));
    select.value = selected;
    select.onchange = () => changed(select.value);
    const wrap = node("label","picker");
    wrap.append(select);
    return wrap;
  }

  const kinds = {decision:"Decision",activity:"Activity",measurement:"Measurement",commitment:"Commitment"};
  const views = {timeline:"Timeline",calendar:"Calendar",trends:"Trends"};
  const count = (n, name) => n+" "+name+(n === 1 ? "" : "s");
  const numeric = new Intl.NumberFormat("en-US",{maximumSignificantDigits:17});
  const measurement = item => item.kind === "measurement" && Number.isFinite(item.value) && item.metric;
  const quantity = item => numeric.format(item.value)+(item.unit ? " "+item.unit : "");
  // Date-only values are civil days. Always format and navigate them in UTC.
  const at = date => new Date(date+"T00:00:00Z");
  const iso = d => d.toISOString().slice(0,10);
  const format = options => new Intl.DateTimeFormat("en-GB",{...options,timeZone:"UTC"});
  const fullDay = format({weekday:"short",day:"numeric",month:"short",year:"numeric"});
  const shortDay = format({day:"numeric",month:"short"});
  const datedDay = format({day:"numeric",month:"short",year:"numeric"});
  const monthLabel = format({month:"long",year:"numeric"});
  const stamp = date => (date === today ? "Today · " : "")+fullDay.format(at(date));

  let events = [], pending = 0, today = iso(new Date()), current = "timeline", project = "", kind = "", day = "";
  let metricKey = "", pinnedProject = "", initialized = false, chartResize;
  const panel = $("content"), notice = $("notice"), refresh = $("refresh");
  const focus = id => $(id)?.focus({preventScroll:true});
  const resize = () => requestAnimationFrame(() => window.collatoResize?.());
  if (window.ResizeObserver) new ResizeObserver(resize).observe(document.querySelector("main"));

  for (const [name, title] of Object.entries(views)) {
    const item = button(title, () => { current = name; render(); });
    item.id = "view-"+name;
    item.disabled = true;
    item.prepend(icon(name));
    document.querySelector("nav").append(item);
  }

  function entry(item) {
    const details = node("details","entry "+item.kind);
    const summary = node("summary");
    const row = node("div","row");
    const badge = node("span","symbol");
    badge.append(icon(item.kind));
    const copy = node("div","copy");
    copy.append(node("div","title",item.title),node("div","meta",[!project && item.project,kinds[item.kind]].filter(Boolean).join(" · ")));
    row.append(badge,copy);
    if (measurement(item)) row.append(node("span","tag",quantity(item)));
    const arrow = node("span","arrow");
    arrow.append(icon("right",14));
    row.append(arrow);
    summary.append(row);
    summary.title = "Show source update";
    const source = node("blockquote",null,item.quote || item.title);
    if (item.source) source.append(node("div","meta",item.source));
    details.append(summary,source);
    details.addEventListener("toggle",resize);
    return details;
  }

  function empty(container, title, detail, canReset) {
    const box = node("div","empty");
    box.append(node("h2",null,title),node("p",null,detail));
    if (canReset) box.append(button("Clear filters",() => {
      project = pinnedProject; kind = ""; day = ""; $("project").value = project; render();
    },"reset"));
    container.append(box);
  }
  function timeline(container, rows) {
    let index = 0, section, groupDate;
    const more = button("Show more",appendPage,"more");
    function appendPage() {
      const page = rows.slice(index,index+7);
      for (const item of page) {
        if (item.date !== groupDate) {
          groupDate = item.date;
          section = node("div","group");
          section.append(node("h2","stamp",stamp(item.date)));
          container.append(section);
        }
        section.append(entry(item));
      }
      index += page.length;
      if (index < rows.length) container.append(more);
      else more.remove();
      resize();
    }
    appendPage();
  }

  function calendar(rows) {
    const month = day.slice(0,7);
    const start = at(month+"-01");
    const end = at(month+"-01");
    end.setUTCMonth(end.getUTCMonth()+1,0);
    const days = new Map();
    for (const item of rows) {
      if (!item.date.startsWith(month)) continue;
      if (!days.has(item.date)) days.set(item.date,[]);
      days.get(item.date).push(item);
    }
    const calendar = node("div","calendar"), grid = node("div","month");
    const left = node("div"), bar = node("div","bar"), pager = node("div","pager");
    const choose = (date, id) => { day = date; render(); focus(id); };
    function shift(delta) {
      const date = at(month+"-01");
      date.setUTCMonth(date.getUTCMonth()+delta);
      if (date.getUTCFullYear() < 1 || date.getUTCFullYear() > 9999) return;
      const next = iso(date).slice(0,7);
      choose(rows.find(item => item.date.startsWith(next))?.date || next+"-01",delta < 0 ? "prev" : "next");
    }
    const prev = button("Previous month",()=>shift(-1),null,"left");
    const next = button("Next month",()=>shift(1),null,"right");
    const now = button("Today",()=>choose(today,"today"),"today");
    prev.id = "prev"; next.id = "next"; now.id = "today";
    pager.append(prev,now,next);
    bar.append(node("h2",null,monthLabel.format(start)),pager);
    for (const label of ["Mo","Tu","We","Th","Fr","Sa","Su"]) grid.append(node("div","weekday",label));
    for (let i=0;i<(start.getUTCDay()+6)%7;i++) grid.append(node("span"));
    const shownKinds = new Set();
    for (let n=1;n<=end.getUTCDate();n++) {
      const date = month+"-"+String(n).padStart(2,"0");
      const items = days.get(date) || [];
      const cell = button(stamp(date)+", "+count(items.length,"event"),()=>choose(date,"d"+date),"day"+(items.length ? " filled" : ""));
      cell.id = "d"+date;
      cell.textContent = n;
      cell.setAttribute("aria-pressed",String(day === date));
      if (today === date) cell.setAttribute("aria-current","date");
      const dots = node("span","dots");
      for (const key of new Set(items.map(item => item.kind))) {
        shownKinds.add(key);
        dots.append(node("i",key));
      }
      cell.append(dots);
      grid.append(cell);
    }
    const legend = node("div","legend");
    for (const key of Object.keys(kinds)) if (shownKinds.has(key)) {
      const item = node("span","key",kinds[key]);
      item.prepend(node("i",key));
      legend.append(item);
    }
    left.append(bar,grid,legend);
    const agenda = node("div","agenda");
    if (days.has(day)) timeline(agenda,days.get(day));
    else agenda.append(node("h2","stamp",stamp(day)),node("p","empty","No events on this day."));
    calendar.append(left,agenda);
    panel.append(calendar);
  }

  function trends(rows) {
    // Never join observations from unrelated projects or different units.
    const groups = new Map();
    for (const item of rows) if (measurement(item)) {
      const key = JSON.stringify([item.project,item.metric,item.unit || ""]);
      if (!groups.has(key)) groups.set(key,[]);
      groups.get(key).push(item);
    }
    if (!groups.size) {
      empty(panel,"No measurements yet","Save an update with a number and unit to start tracking a trend.",project !== pinnedProject);
      return;
    }
    if (!groups.has(metricKey)) metricKey = groups.keys().next().value;
    const options = Array.from(groups, ([key, items]) => {
      const item = items[0];
      return [key,[item.metric,item.unit,!project && item.project].filter(Boolean).join(" · ")];
    });
    const select = picker("series","Measurement series",options,metricKey,value=>{
      metricKey = value; render(); focus("series");
    });
    select.classList.add("series");
    panel.append(select);
    const series = groups.get(metricKey).slice().reverse();
    const last = series.length-1;
    const reading = node("div","bar reading"), labels = node("div","copy");
    const amount = node("div","value"), caption = node("div","meta");
    labels.setAttribute("aria-live","polite");
    labels.append(amount,caption);
    const pager = node("div","pager");
    const prev = button("Previous reading",() => choose(active-1),null,"left");
    const next = button("Next reading",() => choose(active+1),null,"right");
    pager.append(prev,next);
    reading.append(labels,pager);
    const plot = svg("svg",{class:"plot",role:"img","aria-label":options.find(pair=>pair[0] === metricKey)[1]+", "+count(series.length,"reading")+" in chronological order"});
    const source = node("div","source");
    panel.append(reading,plot,source);
    const values = series.map(item=>item.value), lo = Math.min(...values), hi = Math.max(...values);
    const height = 174, top = 13, bottom = height-32;
    let active = -1, width, left, right, dot, guide;
    // X positions show consecutive observations, including multiple entries on one day.
    const x = i => last ? left + i*(right-left)/last : (left+right)/2;
    const y = value => hi === lo ? (top+bottom)/2 : top + (hi-value)/(hi-lo)*(bottom-top);
    function highlight() {
      if (!dot) return;
      dot.setAttribute("cx",x(active)); dot.setAttribute("cy",y(values[active]));
      guide.setAttribute("x1",x(active)); guide.setAttribute("x2",x(active));
    }
    function choose(index) {
      if (index < 0 || index > last || index === active) return;
      active = index;
      prev.disabled = index === 0;
      next.disabled = index === last;
      const item = series[index];
      amount.replaceChildren(document.createTextNode(numeric.format(item.value)),node("span","unit",item.unit || ""));
      caption.textContent = stamp(item.date)+" · Reading "+(index+1)+" of "+series.length;
      source.replaceChildren(entry(item));
      highlight();
      resize();
    }
    function draw() {
      width = plot.clientWidth;
      if (!width) return;
      plot.replaceChildren();
      plot.setAttribute("viewBox","0 0 "+width+" "+height);
      const ticks = lo === hi ? [lo] : [lo,lo+(hi-lo)/2,hi];
      const tickLabel = value => numeric.format(value).length > 9 ? value.toExponential(2) : numeric.format(value);
      left = 13+Math.max(...ticks.map(n=>tickLabel(n).length))*7;
      right = width-15;
      function label(text,x,y,anchor) {
        const el = svg("text",{x,y,class:"tick","text-anchor":anchor});
        el.textContent = text;
        plot.append(el);
      }
      for (const tick of ticks) {
        plot.append(svg("line",{x1:left,x2:right,y1:y(tick),y2:y(tick),stroke:"#dfe7dc","stroke-dasharray":"3 4"}));
        label(tickLabel(tick),left-10,y(tick)+4,"end");
      }
      if (last) {
        const points = values.map((v,i)=>x(i)+","+y(v)).join(" ");
        const defs = svg("defs",{}), gradient = svg("linearGradient",{id:"wash",x1:0,x2:0,y1:0,y2:1});
        gradient.append(svg("stop",{offset:"0%","stop-color":"#95c587","stop-opacity":.35}),svg("stop",{offset:"100%","stop-color":"#95c587","stop-opacity":.03}));
        defs.append(gradient);
        plot.append(defs,svg("polygon",{points:left+","+bottom+" "+points+" "+right+","+bottom,fill:"url(#wash)"}));
        plot.append(svg("polyline",{points,stroke:"#285c45",fill:"none","stroke-width":2.5,"stroke-linejoin":"round"}));
      }
      if (last < 35) values.forEach((v,i)=>plot.append(svg("circle",{cx:x(i),cy:y(v),r:3,fill:"#fff",stroke:"#285c45","stroke-width":1.8})));
      const sameDay = series[0].date === series[last].date;
      if (sameDay) label(shortDay.format(at(series[0].date)),(left+right)/2,height-7,"middle");
      else {
        const axis = series[0].date.slice(0,4) === series[last].date.slice(0,4) ? shortDay : datedDay;
        label(axis.format(at(series[0].date)),left,height-7,"start");
        label(axis.format(at(series[last].date)),right,height-7,"end");
      }
      guide = svg("line",{y1:top,y2:bottom,stroke:"#285c45","stroke-dasharray":"3 3","stroke-opacity":.5});
      dot = svg("circle",{r:5.5,fill:"#285c45",stroke:"#fff","stroke-width":2});
      plot.append(guide,dot);
      highlight();
    }
    const point = event => {
      if (!width || right <= left) return;
      const pos = event.clientX-plot.getBoundingClientRect().left;
      choose(Math.max(0,Math.min(last,Math.round((pos-left)/(right-left)*last))));
    };
    plot.onpointermove = point;
    plot.onclick = point;
    choose(last);
    draw();
    if (window.ResizeObserver) {
      chartResize = new ResizeObserver(() => { if (plot.clientWidth !== width) draw(); });
      chartResize.observe(plot);
    }
  }

  function render() {
    chartResize?.disconnect();
    panel.replaceChildren();
    for (const name of Object.keys(views)) $("view-"+name).setAttribute("aria-pressed",String(current === name));
    const rows = events.filter(item=>(!project || item.project === project) && (current === "trends" || !kind || item.kind === kind));
    if (!events.length && pending) empty(panel,"Organizing your updates","Refresh in a moment to see the results.");
    else if (!events.length) empty(panel,"No matching events","Try a different request or save an update to Collato.");
    else if (current === "trends") trends(rows);
    else {
      const bar = node("div","bar filters");
      const options = [["","All types"],...Object.entries(kinds).map(([key,label])=>[key,key === "activity" ? "Activities" : label+"s"])];
      bar.append(node("span",null,count(rows.length,"event")),picker("kind","Event type",options,kind,value=>{
        kind = value; day = ""; render(); focus("kind");
      }));
      panel.append(bar);
      if (!rows.length) empty(panel,"No matching events","Try another project or event type.",true);
      else if (current === "calendar") {
        if (!day) day = rows[0].date;
        calendar(rows);
      } else timeline(panel,rows);
    }
    resize();
  }
  function ready() {
    refresh.disabled = false;
    refresh.removeAttribute("aria-busy");
  }
  window.collatoDashboardError = message => {
    ready();
    notice.dataset.error = "true";
    notice.textContent = message || "Unable to refresh. Try again.";
    if (!initialized) panel.replaceChildren();
    resize();
  };
  window.renderCollatoDashboard = data => {
    if (!Array.isArray(data?.events)) return;
    ready();
    notice.dataset.error = "false";
    events = data.events.filter(item => item && Object.hasOwn(kinds,item.kind) && /^\d{4}-\d{2}-\d{2}$/.test(item.date) && Number.isFinite(+at(item.date)))
      .sort((a,b)=>b.date.localeCompare(a.date));
    pending = data.pending || 0;
    if (data.today) today = data.today;
    const names = [...new Set([...(data.projects || []).map(item=>item.name),...events.map(item=>item.project)].filter(Boolean))];
    // The server can scope the entire result to one project. In that case
    // there are no other projects in the frame to switch to.
    pinnedProject = data.project && names.length <= 1 ? data.project : "";
    if (!initialized) {
      for (const name of Object.keys(views)) $("view-"+name).disabled = false;
      if (Object.hasOwn(views,data.view)) current = data.view;
      project = data.project || "";
      const metric = events.find(item => measurement(item) && item.metric === data.metric && (!project || project === item.project));
      if (metric) metricKey = JSON.stringify([metric.project,metric.metric,metric.unit || ""]);
      initialized = true;
    }
    if (pinnedProject || !names.includes(project)) project = pinnedProject;
    $("project").disabled = Boolean(pinnedProject) || !names.length;
    if (pinnedProject) $("project").replaceChildren(new Option(pinnedProject,pinnedProject));
    else $("project").replaceChildren(new Option("All projects",""),...names.map(name=>new Option(name,name)));
    $("project").value = project;
    notice.textContent = [data.pending ? count(data.pending,"update")+" still processing" : "",data.hasMore ? "Showing a limited set of recent events." : ""].filter(Boolean).join(" · ");
    render();
  };
  $("project").onchange = event => { project = event.target.value; day = ""; render(); };
  refresh.append(icon("refresh",17));
  refresh.onclick = async () => {
    if (!window.collatoRefresh) return window.collatoDashboardError("Refresh from the original conversation.");
    refresh.disabled = true;
    refresh.setAttribute("aria-busy","true");
    notice.dataset.error = "false";
    notice.textContent = "Refreshing…";
    try {
      const result = await window.collatoRefresh();
      if (result?.events) window.renderCollatoDashboard(result);
    } catch { window.collatoDashboardError(); }
  };
})();
`;
