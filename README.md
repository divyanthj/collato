# Collato.io

Frontend workspace app for Collato.io, focused on project knowledge, team updates, tasks, and grounded AI assistance.

## Stack

- Next.js (App Router)
- JavaScript
- Tailwind CSS
- DaisyUI
- Auth.js / NextAuth
- Resend

## What the POC shows

- Project-first dashboard
- Chat-style update capture
- Monthly report builder preview
- Review queue and export/send affordances
- SaaS-friendly product framing

## Run locally

1. Add env vars to `.env.local`
2. `cmd /c npm install`
3. `cmd /c npm run dev`

Then open `http://localhost:3000`.

## Required env vars

- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET`
- `MONGODB_URI`
- `OPENAI_API_KEY`
- `AUTH_SECRET`

To enable email sign-in and outbound email scaffolding:

- `RESEND_API_KEY`
- `AUTH_RESEND_FROM`
- `RESEND_REPLY_TO`
- `AUTH_URL` or `NEXTAUTH_URL`

Optional for contact form notifications:

- `CONTACT_NOTIFICATION_EMAIL` (defaults to `divyanthj@gmail.com`)

## Wired basics

- Google sign-in with Auth.js
- Email magic-link sign-in with Auth.js + Resend
- MongoDB-backed seeded projects and saved updates
- OpenAI-powered update structuring via `/api/ai/structure-update`
- Protected save flow via `/api/updates`

## Resend setup

1. Verify `resend.collato.io` as a sending domain in Resend.
2. Add the DNS records Resend provides for SPF/DKIM/domain verification.
3. Set `AUTH_RESEND_FROM` to a verified sender, for example `Collato.io <hello@resend.collato.io>`.
4. Add your Resend API key to `RESEND_API_KEY`.

Reusable email helpers now live in `C:\projects\GSC raw file samples\collato\lib\resend.js`.
The Auth.js magic-link email is also sent through that helper, so the same verified domain can be reused for future transactional mail.



## Personal tracking and connected assistants

[Connect a private board to ChatGPT](docs/chatgpt-mcp.md) to track selected updates, correct details and resolve proposed card changes. Collato groups events and Kanban cards by project. Ask ChatGPT for an interactive Kanban board, timeline, calendar or progress chart. Each save includes a receipt that tracks processing, changed cards and questions. The remote endpoint is `/api/mcp`. Set `MCP_BASE_URL` on the target deployment to enable it.

Open **Dashboard → Connections** to check public discovery, copy your MCP URL and first prompt, review access, disconnect assistants or link direct messages. **Import history** opens a private preview. See the setup guides for each feature.

- [Claude and other MCP clients](docs/mcp-clients.md)
- [Owner-only team and organization reports](docs/mcp-team-reports.md)
- [WhatsApp and Telegram](docs/messaging.md)
- [Selective ChatGPT, text and JSON imports](docs/history-import.md)
