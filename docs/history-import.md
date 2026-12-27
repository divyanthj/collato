# Import personal history

Open **Dashboard → Import history** (`/dashboard/import`) while signed in. You can use a file on your device or paste individual updates. The preview starts with nothing selected.

1. Open your file, or expand **Paste updates instead** and press **Preview updates**.
2. Search by date, conversation title or text. Check up to 25 updates. Selection persists across searches and pages.
3. Press **Review selected**. Check dates, edit out anything you want to keep private and remove messages that only make sense with the rest of a conversation. Each update needs a date and up to 4,000 characters of text.
4. Press **Import** to save the reviewed entries. Open **View insights** to inspect the timeline, calendar and trends. Allow time for AI analysis.

## Supported files

**ChatGPT.** [Request your ChatGPT data](https://help.openai.com/en/articles/7260999-exporting-your-chatgpt-history-and-data), unzip the archive locally and choose `conversations.json`. If the export is split into several conversation JSON files, open each separately. Collato reads text from user messages in the conversation mapping, following the current branch where available. Assistant, system and tool messages, hidden entries and attachments are omitted. Dates come from message timestamps in your browser’s local time zone. You can fill in missing dates during review.

**Plain text.** A UTF-8 `.txt` file or pasted text can have one entry per line. Use YYYY-MM-DD to set an entry’s date.

```text
2026-12-19 Bench press 10 kg per hand.
2026-12-23 Bench press 12.5 kg per hand.
```

**JSON.** Use a UTF-8 `.json` array of updates. An optional stable string `id` can distinguish repeated events. Use unique IDs across files and keep them unchanged on retry. The importer accepts `date` or `eventDate`, `text` and optional `id`. It skips objects with additional fields.

```json
[
  { "id": "journal-231", "date": "2026-12-21", "text": "I decided to launch on Friday." },
  { "id": "journal-232", "date": "2026-12-25", "text": "I launched the new version." }
]
```

File previews support up to 64 MB and 100,000 distinct updates per file. Split larger files locally into smaller files in one of the formats above. Keep the original export private.

## Privacy and retries

The file stays in your browser. Only selected text, its date and an opaque matching key are submitted. Clear the preview to discard the local selection. Confirmed updates are saved to the signed-in account’s personal board and can be read by connected assistants with personal read access. Collato uses AI to organize imported events. Historical entries do not create, complete or reopen current tasks or trigger task reviews. They are separate from team spaces and reports.

The browser sends one selected update per authenticated, same-origin POST to `/api/dashboard/import`. A failed request pauses the import and leaves confirmed entries saved. Retry the remaining items without changing their identifiers. Personal writes share a limit of 30 per minute per account.

Repeating a save with the same source identifier and content returns the existing receipt. For ChatGPT, the source identity uses the conversation and message IDs when present. For plain text and rows without IDs it uses the reviewed date and text. Editing those fields in an ID-less source creates a distinct update. Correct an existing entry through a connected assistant if you need to revise a saved fact.
