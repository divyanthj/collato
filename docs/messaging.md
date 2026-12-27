# WhatsApp and Telegram updates

Use a dedicated Collato business number or bot for each deployment. Both integrations are optional. The **Connections** page lists a channel as available only when its settings are present. Keep credentials on the server. The database user needs permission to create indexes on `personal_channels`. Use a stable `AUTH_SECRET` and set `AUTH_URL` to the public Collato origin. Use the existing [automation worker](ai-automation.md) for retries.

## Connect your chat

1. Sign in to Collato. Open **Dashboard → Connections** and choose **Open WhatsApp** or **Open Telegram**.
2. Send **CONNECT** in the private chat. On Telegram, pressing Start also works.
3. Enter the one-use code on the same channel’s form in Collato within ten minutes. Check the displayed time zone. Never send the code to someone else.
4. Send a text such as “Fitness. Bench press 12.5 kg per hand today.” Check **Updates** or ask a connected assistant for the entry. Use **Insights** for charts. The bot accepts new updates only, so ask an assistant to correct an entry or answer a review question.
5. Send **STOP** or use **Disconnect** in Collato. This stops future capture. Entries already saved remain on the personal board.

Each linked private chat is a dedicated inbox. Messages up to 4,000 characters go to the linked personal board and through the same AI processing as assistant updates. Connected assistants with personal read permission can read eligible entries. Collato does not fetch chat history, ingest attachments or group conversations, publish to teams or return board contents in chat. The bot replies to connection requests and overlong messages. There is no per-update outgoing receipt.

## WhatsApp Cloud API

Use the [Meta WhatsApp Business Platform](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview/) and [webhook configuration](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/).

- Configure `WHATSAPP_NUMBER` as the public business number with country code, digits only. Set `WHATSAPP_PHONE_NUMBER_ID` to its Meta phone number ID.
- Set `WHATSAPP_APP_SECRET` to the Meta app secret. Generate a separate random `WHATSAPP_VERIFY_TOKEN` for webhook verification.
- Set `WHATSAPP_ACCESS_TOKEN` to a token that can send messages for this number. Set `WHATSAPP_GRAPH_VERSION` to a supported version for the app, formatted like `v25.0`.
- Set the callback URL to `https://YOUR-DOMAIN/api/channels/whatsapp`, enter the verify token and subscribe to the WhatsApp Business Account’s `messages` field. Incoming requests must have a valid `X-Hub-Signature-256` signature over the original bytes. Keep the path reachable for Meta’s GET verification and signed POST requests.

## Telegram Bot API

- Create a bot with BotFather. Set `TELEGRAM_BOT_USERNAME` without the @ and `TELEGRAM_BOT_TOKEN` to the token from BotFather.
- Generate a separate `TELEGRAM_WEBHOOK_SECRET`, for example with `openssl rand -hex 32`. Use 24–256 characters from letters, numbers, underscore and hyphen.
- Call [setWebhook](https://core.telegram.org/bots/api#setwebhook) for that bot from a trusted environment. Use `url` of `https://YOUR-DOMAIN/api/channels/telegram`, `allowed_updates` of `["message"]` and `secret_token` matching the configured secret. Keep the token out of logs. Check `getWebhookInfo` for delivery errors.

## Delivery and privacy

Collato verifies the provider before parsing messages and accepts direct text messages only. It identifies each sender with a keyed digest and stores the linked Collato account, provider, date and time zone. The pairing record expires after ten minutes unless confirmed. A short-lived marker blocks consumed codes after disconnection. Rotating `AUTH_SECRET` changes sender digests, so disconnect and reconnect channels when rotating it.

External message identifiers are hashed for retry deduplication. An account can use one chat per provider and has a shared limit of 30 personal writes per minute. Transient failures return HTTP 503 for redelivery. A hosting login page in front of either webhook prevents delivery. Use a reachable HTTPS origin and verify the provider registration before announcing the channel.

Run `node --experimental-vm-modules --test tests/mcp-channels.test.mjs` for fixture tests. The [integration check](chatgpt-mcp.md#verify-locally) uses a temporary database, local provider replies and synthetic credentials.
