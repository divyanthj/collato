from pathlib import Path
from html import escape
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, PageBreak, KeepTogether
from reportlab.lib import colors
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from pypdf import PdfReader

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "output/pdf/collato-field-automation-readiness.pdf"
OUT.parent.mkdir(parents=True, exist_ok=True)
for name, filename in [("Arial", "arial.ttf"), ("Arial-Bold", "arialbd.ttf"), ("Arial-Italic", "ariali.ttf")]:
    pdfmetrics.registerFont(TTFont(name, str(Path("C:/Windows/Fonts") / filename)))
pdfmetrics.registerFontFamily("Arial", normal="Arial", bold="Arial-Bold", italic="Arial-Italic", boldItalic="Arial-Bold")

GREEN = colors.HexColor("#285C45")
INK = colors.HexColor("#24372D")
MUTED = colors.HexColor("#59675D")
LIGHT = colors.HexColor("#EDF1E8")
IVORY = colors.HexColor("#F8F9F5")
LINE = colors.HexColor("#DDE4D9")
AMBER = colors.HexColor("#8A5E26")
WIDTH = 499.28

def style(name, size=10, leading=14, **extra):
    options = dict(fontName="Arial", fontSize=size, leading=leading, textColor=INK, spaceAfter=8)
    options.update(extra)
    return ParagraphStyle(name, **options)

STYLES = {
    "body": style("body"),
    "small": style("small", 8.5, 11.8, textTransform="none"),
    "tiny": style("tiny", 7.8, 10.5),
    "cell": style("cell", 9.1, 12.6, spaceAfter=0),
    "headcell": style("headcell", 8.5, 11, fontName="Arial-Bold", textColor=colors.white, spaceAfter=0),
    "h1": style("h1", 31, 35, fontName="Arial-Bold", textColor=GREEN, spaceAfter=12),
    "h2": style("h2", 21, 25, fontName="Arial-Bold", spaceAfter=12),
    "h3": style("h3", 12, 16, fontName="Arial-Bold", spaceBefore=6, spaceAfter=6),
    "kicker": style("kicker", 8.4, 12, fontName="Arial-Bold", textColor=GREEN, spaceAfter=8),
}

def P(text, kind="body"):
    return Paragraph(text, STYLES[kind])

def S(height=6):
    return Spacer(1, height)

def block(text, background=LIGHT):
    table = Table([[P(text)]], colWidths=[WIDTH])
    table.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), background), ("BOX", (0, 0), (-1, -1), .6, LINE), ("LEFTPADDING", (0, 0), (-1, -1), 15), ("RIGHTPADDING", (0, 0), (-1, -1), 15), ("TOPPADDING", (0, 0), (-1, -1), 12), ("BOTTOMPADDING", (0, 0), (-1, -1), 6)]))
    return table

def table(rows, widths, header=True):
    data = [[P(cell, "headcell" if index == 0 and header else "cell") for cell in row] for index, row in enumerate(rows)]
    tab = Table(data, colWidths=widths, repeatRows=1 if header else 0, hAlign="LEFT")
    commands = [("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 10), ("RIGHTPADDING", (0, 0), (-1, -1), 10), ("TOPPADDING", (0, 0), (-1, -1), 9), ("BOTTOMPADDING", (0, 0), (-1, -1), 9), ("LINEBELOW", (0, 0), (-1, -1), .5, LINE)]
    if header:
        commands += [("BACKGROUND", (0, 0), (-1, 0), GREEN), ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, IVORY])]
    tab.setStyle(TableStyle(commands))
    return tab

def source(path, needle):
    lines = (ROOT / path).read_text(encoding="utf-8").splitlines()
    matches = [i + 1 for i, line in enumerate(lines) if needle in line]
    if not matches:
        raise RuntimeError(f"Missing source anchor: {path} / {needle}")
    return f"{path}:{matches[0]}"

REFERENCES = [
    ("R1", "Voice capture, retry and timing", [source("components/capture-home.jsx", "seconds >= 180"), source("components/capture-home.jsx", "async function transcribe")]),
    ("R2", "Capture persistence and retrieval indexing", [source("app/api/capture/route.js", "actionItems: []"), source("app/api/capture/route.js", "await indexWorkspaceUpdate")]),
    ("R3", "Destination checks and photo limits", [source("lib/update-routing.js", "CAPTURE_LIMITS"), source("lib/update-routing.js", "confidence < 0.88")]),
    ("R4", "Current knowledge interface and retired routes", [source("app/dashboard/[slug]/knowledge/page.jsx", "EvidenceFeed workspace"), source("app/dashboard/[slug]/report/page.jsx", "redirect("), source("app/dashboard/[slug]/chat/page.jsx", "redirect("), source("app/dashboard/[slug]/tasks/page.jsx", "redirect(")]),
    ("R5", "Report engine, versions and exports", [source("app/api/ai/workspace-report/route.js", "getAuthorizedOwnerWorkspace(workspaceSlug"), source("lib/workspace-reports.js", "export async function saveReportVersion"), source("app/api/workspace-reports/[id]/export/route.js", "export const GET")]),
    ("R6", "Question answering and task endpoints", [source("app/api/ai/workspace-chat/route.js", "const stream = await openai"), source("app/api/workspace-tasks/route.js", "const task = await createWorkspaceTask")]),
    ("R7", "Schedules and existing daily cron", [source("app/api/workspace-report-schedule/route.js", "workspace_report_schedules"), source("vercel.json", "workspace-update-digests")]),
    ("R8", "Bounded report evidence, analytics and price", [source("lib/data.js", "maximum 60"), source("lib/client-analytics.js", "const METADATA_VALUES"), source("config/app.js", "price: 19.99"), source("config/app.js", "price: 199.99")]),
]

story = []
story += [P("PRODUCT READINESS  /  07 DECEMBER 2026", "kicker"), P("Speak. Done.", "h1"), P("How much works today?", "h2"), P("<b>The capture-to-knowledge loop works in the local implementation. The automatic back office is still to build.</b> Reports, questions and progress tracking have reusable foundations, but the simplified app does not yet deliver them from a spoken update."), S(4)]
story += [table([
    ["Promise", "Current position", "What is delivered today"],
    ["Speak an update", "<b>Implemented</b>", "Record, stop, transcribe and submit. Context can choose an authorized workspace; ambiguity asks for a choice. [R1-R3]"],
    ["Knowledge base", "<b>Automatic core</b>", "Original notes and images are retained and indexed. Owners/admins can search knowledge and review interpretations. [R2, R4]"],
    ["Reports", "<b>Engine built</b>", "Dated generation, saved drafts, approvals and PDF/DOCX export exist behind owner APIs. The current report page redirects to Knowledge. [R4, R5]"],
    ["Questions", "<b>Engine built</b>", "Workspace retrieval, streaming answers and conversation history exist. The current chat page redirects to Knowledge. [R4, R6]"],
    ["Progress / tickets", "<b>Task foundation</b>", "Task creation, status, assignee and due-date support exist. Voice capture creates no action items or tickets. [R2, R6]"],
    ["Ask AI for other work", "<b>Vision</b>", "The current AI handles scoped answers and reports. There is no general action/tool execution layer for arbitrary requests. [R5, R6]"],
], [92, 105, WIDTH - 197]), S(14)]
story += [block("<b>Do not confuse a retained API with an accessible, automatic product.</b><br/>The next product milestone is a spoken field update that reliably becomes an actionable output, without adding work for the contributor."), S(10), P("Scope: local source inspection and the existing 55-test regression suite. This is not a live-production audit, a customer study or a measured savings result. No overall readiness percentage is assigned.", "small")]
story += [P("<b>Coverage is bounded:</b> workspace detail loads the latest 200 files and 200 updates. Report context supplies at most 60 sources, each limited to 4,000 characters, plus 30 current task references. This is not exhaustive historical knowledge. [R8]", "small")]

story += [PageBreak(), P("01  /  THE WORKING LOOP", "kicker"), P("What happens after someone speaks", "h2"), P("The useful core is already present: field members do not need to maintain a wiki or organize their notes into a workspace before every submission.")]
story += [table([
    ["Automatic stage", "Current behavior"],
    ["1. Record and transcribe", "Browser recording sends audio for transcription. The transcript is submitted automatically after recording stops. Failed transcription can be retried while the page remains open. [R1]"],
    ["2. Choose a destination", "Only active, authorized, billing-eligible workspaces are candidates. A single destination is automatic. Multi-workspace ambiguity is preserved for the contributor to resolve. [R3]"],
    ["3. Preserve the source", "The server saves original text and image bytes before calling AI. Deterministic identifiers and leases protect retries. Private retained images provide a storage fallback. [R2]"],
    ["4. Make it usable knowledge", "Updates and images enter the knowledge feed and are indexed for retrieval. AI interpretations remain marked for review; originals are retained. Indexing failures do not discard the source. [R2, R4]"],
], [139, WIDTH - 139]), S(12)]
story += [P("Where the loop stops", "h3"), P("The capture handler writes <b>actionItems: []</b>. It does not call report generation, task creation or the notification queue. A saved field update therefore does not currently produce a report, create a Jira-like ticket, or start a question/clarification workflow. [R2]"), P("The report-cadence endpoint stores dates and cadence, and the retained component shows reminders. The configured daily cron runs update digests; it is not a report-generation worker. [R7]"), S(3)]
story += [table([
    ["Operational boundary", "Implication for field teams"],
    ["3-minute voice limit; up to 6 photos / 3 MB combined", "Suitable for short updates. Long interviews and unrestricted image batches need another workflow. [R1, R3]"],
    ["Online browser and microphone support", "No durable offline recording/upload queue was found. Unsaved audio is held in browser memory; leaving the page can lose it. [R1]"],
    ["Conservative destination matching", "Multi-workspace auto-routing needs confidence at least 0.88 and a lead of at least 0.20 over the runner-up. A short confirmation is intentional. [R3]"],
    ["Role-separated interfaces", "Contributors capture only. Owners/admins read assigned knowledge. Retained reports, chat and task APIs are owner-only and hidden in the current UI. [R4-R6]"],
], [196, WIDTH - 196])]

story += [PageBreak(), P("02  /  THE NEXT PRODUCT MILESTONE", "kicker"), P("Connect the outputs to the input", "h2"), P("Preserve the contributor's single record button. Put review, configuration and exception handling in an owner workbench. Build the following sequence before promising that everything else is automatic.")]

priorities = [
    ("01", "Reconnect the owner workbench", "Expose the retained report, question and task surfaces in one place. Keep organization boundaries and contributor simplicity intact.", "An owner can ask a grounded question, generate/export a saved report, and view progress from the current UI."),
    ("02", "Add durable work after capture", "Persist a post-capture job and process it asynchronously with retries, audit state and idempotent writes. Keep capture acknowledgement fast and preserve original evidence.", "A worker outage resumes safely; one spoken update produces at most one set of downstream changes."),
    ("03", "Turn updates into living progress", "Extract proposed tasks, assignees, due dates and status changes; match existing tickets before creating new ones. Keep evidence links and human review for uncertain changes.", "Saying a named task is complete updates the correct ticket without duplicating it or assigning the wrong person."),
    ("04", "Deliver reports and clarify gaps", "Generate period-based drafts on schedule or request; add approval and delivery. Ask a concise follow-up when missing information prevents a reliable report or task update.", "A reporting period yields a cited draft with explicit gaps; approved output is deliverable and its version is retained."),
    ("05", "Prove field reliability and value", "Add a durable offline queue and safe reconnection. Evaluate routing, extraction, answer grounding and time saved on representative customer work.", "A weak connection does not lose an update; measured benefit includes review, correction, retries and subscription cost."),
]
for number, title, detail, acceptance in priorities:
    story += [KeepTogether([P(f"{number}  {title}", "h3"), P(detail), P(f"<b>Acceptance:</b> {acceptance}", "small"), S(8)])]
story += [S(3), block("<b>Sequence principle</b><br/>Reconnect existing capabilities first. Then make them dependable automatic outputs. Broad 'ask AI to do anything' tool execution should follow clear actions, permissions and approval rules; it is a separate capability.")]

story += [PageBreak(), P("03  /  MEASURING THE 90% AMBITION", "kicker"), P("Make the savings claim testable", "h2"), P("The searched code, analytics schema and report artifacts contain no measured labor baseline, operating-cost comparison or customer study supporting a 90% reduction. The figure should be presented as a <b>goal for repetitive reporting and coordination overhead</b>, with current product availability visible. [R8]"), S(2)]
story += [block("<b>Illustration, not a Collato result</b><br/>If administrative work is 15% of total operating expenses, reducing that work by 90% saves <b>13.5% of total expenses</b> before subscription and review costs. A reduction in a task category is different from a reduction in the whole cost base."), S(10)]
story += [P("A small pilot can supply the missing evidence", "h3"), P("Measure comparable projects before and after adoption: time spent writing updates, collating reports, answering status questions and maintaining tickets; loaded labor cost; turnaround; missing evidence; and correction/review effort. Include Collato fees and AI/error-handling work in the after-cost. Publish the period, sample and scope alongside any savings claim.", "small"), P("<b>Formula:</b> net savings = baseline process cost - (new labor cost + review/rework + software cost). Total-expense savings = net savings / baseline total operating expenses.", "small"), P("Pricing remains $19.99 per member/month or $199.99 per member/year ($16.67 monthly equivalent). Payment-plan configuration is unchanged. [R8]", "small"), S(6)]
story += [P("Evidence notes", "h3"), P("References point to the inspected local working tree. The 55 passing regression tests include mocked AI/database flows, report/export behavior and authorization checks; they do not establish customer savings, real-device microphone reliability or production automation. Source locations below are implementation evidence, not deployment proof.", "small")]
for label, title, paths in REFERENCES:
    story += [P(f"<b>{label} - {title}</b><br/>" + " &nbsp; | &nbsp; ".join(escape(path) for path in paths), "tiny")]

def decorate(c, doc):
    c.saveState()
    c.setFillColor(IVORY)
    c.rect(0, 0, 595.28, 841.89, fill=1, stroke=0)
    c.setFillColor(GREEN)
    c.setFont("Arial-Bold", 16)
    c.drawString(48, 806, "collato.")
    c.setFont("Arial", 8)
    c.setFillColor(MUTED)
    c.drawRightString(547.28, 807, "FIELD OPERATIONS / CAPABILITY REVIEW")
    c.setStrokeColor(LINE)
    c.line(48, 791, 547.28, 791)
    c.line(48, 45, 547.28, 45)
    c.setFont("Arial", 7.5)
    c.drawString(48, 29, "LOCAL WORKTREE  /  07 DEC 2026")
    c.drawRightString(547.28, 29, f"{doc.page} / 4")
    c.restoreState()

doc = SimpleDocTemplate(str(OUT), pagesize=(595.28, 841.89), rightMargin=48, leftMargin=48, topMargin=67, bottomMargin=58, title="Collato - Speak. Done. - How much works today?", author="Collato product review")
doc.build(story, onFirstPage=decorate, onLaterPages=decorate)
reader = PdfReader(OUT)
if len(reader.pages) != 4:
    raise RuntimeError(f"Expected 4 pages, got {len(reader.pages)}")
text = "\n".join(page.extract_text() for page in reader.pages)
for phrase in ["Speak. Done.", "Knowledge base", "Reports", "Questions", "Progress / tickets", "13.5%", "55"]:
    assert phrase in text, phrase
print(f"Created {OUT} ({len(reader.pages)} pages)")
