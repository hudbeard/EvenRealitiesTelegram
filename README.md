# Fieldline — Telegram on G2

A glasses-first personal Telegram client for Even Realities G2 and the R1 ring. Browse conversations, read message threads, compose, review, send, react, and save messages on the glasses. The phone hosts Even Hub and handles setup; your server maintains the Telegram session and serves the API.

Not affiliated with Telegram or Even Realities.

![Simulator home framebuffer](docs/media/glasses-home.png)

[65-second official-simulator walkthrough](docs/media/fieldline-glasses-demo.mp4) · [Inbox preview](docs/media/glasses-inbox.png) · [Reply review](docs/media/glasses-review.png) · [Display verification](docs/glance-ui.md) · [Server setup](docs/standalone.md)

**Verified:** both production builds, automated tests, and an official Even Hub simulator walkthrough with synthetic conversations. Dictation gestures were checked in the simulator; recording through draft review was checked in Chromium with synthetic audio and a loopback transcript fixture. Physical G2/R1 capture, live transcription quality, and real Telegram delivery were not verified by those checks.

## What happens on the glasses

- **Inbox.** Launch directly into chats, with unread conversations first. Rows read like `● Build night · 2`; the preview shows the chat type, unread count and time of the last message (`Group · 2 unread · 3m`, plus `Muted` when the chat's own Telegram notification setting is muted). Swipe to preview and tap to open. Hold in Chats to find a conversation by voice.
- **Threads:** a message is marked read once it is fully on screen (long messages when you finish reading them; search results are not marked). Swiping past the last message opens the next unread chat, or a “You’re caught up” screen. Swipe messages, paginate full text, inspect the original replied-to message, search history and load older messages. Media is identified; view rich media in Telegram.
- **Replies.** Tap an open message for an immediate built-in reply or your saved draft. If a model is configured, swipe down to see its **AI** ideas once they arrive; they never replace the selection. Tap **Send now** to send the exact text shown. A tap within 1 second of opening review is ignored, Double tap goes back without sending, and the server still requires an explicit confirmation. Long replies get a paginated review first. Hold to dictate. Double tap keeps the draft attached to the source.
- **Actions:** reply as yourself, write a new message, react with thumbs up/heart/check, or forward to Saved Messages. Cancellation preserves a draft. Missing receipts stay uncertain; writes are not automatically retried.
- **Catch-up:** source-linked changes, unanswered questions, replies and your stated commitments, labelled like `Build night · change`. Each card is one page (why plus the quote); Tap opens the source message. Manage its ten-chat selection entirely on G2.
- **Saved Messages:** a real Telegram self-chat, readable and writable from the glasses.

Swipe to select, tap to open, and double tap to go back. Tap then hold for Even Hub shortcuts such as New message, Find in chat, and Next unread chat. Hold on a message to dictate. Model-backed suggestions are optional and fall back to built-in replies. Double tap on Chats asks before exiting: Tap exits, Double tap goes back. The G2 display uses separate context and preview areas, brightness for focus, and native pickers for reactions and characters.

## Quickstart — Demo Mode (No Telegram Account Required)

Node 24.18+ is required for built-in SQLite. This demo runs entirely with synthetic data:

```bash
# Install dependencies
npm ci
npm ci --prefix .tooling

# Build the app
npm run build

# Start the demo server (synthetic Telegram data)
npm run personal:demo

# In another terminal, start the simulator
npm run glasses:simulate
```

**No sign-in needed:** the demo starts with synthetic conversations. There is no Telegram login page or credential prompt. See [temporary public demo setup](docs/account-linking.md#temporary-public-demo-including-a-shared-vps).

**To pair glasses:** in demo mode the glasses page pairs itself on boot, and again after an expired display session (401), and opens the inbox. If that fails it falls back to the manual flow: Tap for a 6-digit code (it counts down from 5:00; Double tap cancels), then Tap again to approve the demo. A live (non-demo) server never auto-pairs.

**Display mirror:** http://127.0.0.1:3003/glasses.html shows what appears on the glasses.

**Controls:** Swipe to navigate, Tap to open/confirm, Double tap to go back, Hold to dictate (when voice is enabled).

## Real Telegram account (optional)

Run `npm run personal:login` on your private server to authorize your Telegram account, then `npm run personal:server`. Optionally link by QR from the dedicated owner-only browser listener. Tap on the display for a code, then run `npm run personal:approve -- CODE` on the private server. See [account linking, HTTPS, and revocation](docs/account-linking.md#private-single-owner-live-mode) before running live mode. Never expose live mode publicly.

Real Telegram sign-in and physical G2 pairing remain unverified; tests use fake MTProto clients and synthetic demo data.

## Dictation and reply ideas

Dictation is opt-in per app session. On G2, hold on a message and release to finish. In the browser mirror over HTTPS or on localhost, choose **Dictate with this device**, then **Finish recording**. The first attempt explains where audio goes; allowing dictation does not start the microphone. When you finish, Fieldline puts the transcript in the editable **Draft** for that chat and message. Dictating again appends to the draft; edit or replace the text in its textarea. **Review** is separate, and sending still needs a guarded confirmation. The public preview cannot send. Typing and quick replies work without a microphone.

Private [offline whisper.cpp](deploy/preview/DICTATION.md) shows provisional words while you speak. It sends short PCM clips to your Fieldline server; cancelling discards the new dictation but cannot recall clips already sent. Voice search, the public preview, and optional `STT_API_URL` transcription still upload only on Finish. The optional `STT_API_KEY` and `STT_MODEL` live on the server. See [dictation verification](docs/dictation-verification.md) for the simulator and browser checks.

[Dictation test commands and evidence](docs/dictation-verification.md)

Private reply ideas are off until you set `REPLY_AI_URL` (the full OpenAI-compatible `/v1/chat/completions` endpoint with JSON Schema output) and `REPLY_AI_MODEL`. Prefer a loopback provider; use `REPLY_AI_KEY` only for a provider-specific API credential if required. Only the selected incoming message excerpt (up to 1,200 characters) goes to the provider when you open Reply. The public preview never uses the model. Non-loopback HTTPS providers are blocked unless the account owner explicitly consents to sharing this excerpt and sets `REPLY_AI_ALLOW_EXTERNAL=true`. Built-in answers remain available if the provider is slow, missing, or returns no usable ideas.

For a synthetic end-to-end check, use [llama.cpp b12845](https://github.com/ggml-org/llama.cpp/releases/tag/b12845) and [Qwen2.5-1.5B-Instruct Q4_K_M](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/blob/91cad51170dc346986eccefdc2dd33a9da36ead9/qwen2.5-1.5b-instruct-q4_k_m.gguf). Keep both outside the repository. Start the loopback server (do not log prompts or expose its port):

```bash
llama-server --model /path/to/qwen2.5-1.5b-instruct-q4_k_m.gguf \
  --alias fieldline-local --host 127.0.0.1 --port 19701 --ctx-size 2048 \
  --parallel 1 --no-cache-prompt --log-disable
```

Then from the Fieldline repository:

```bash
FIELDLINE_TEST_REPLY_AI_URL=http://127.0.0.1:19701/v1/chat/completions \
  ./node_modules/.bin/tsx --test --test-name-pattern='local GGUF' tests/auth-boundaries.test.ts
```

For manual testing, give `npm run personal:demo` that same endpoint as `REPLY_AI_URL` and set `REPLY_AI_MODEL=fieldline-local`. Use the private server with those settings only when you want it to generate suggestions for the linked Telegram account.

## Server and package

[Backend deployment and API](docs/standalone.md) explains local production execution, the Docker image, persistent storage, API endpoints and the device package. The server serves both the API and the app assets. It is a single-owner backend.

```powershell
npm run server:build
npm start -- --public-demo
# Or build a deployable image:
docker build -t fieldline .
# Default package uses glasses.html:
npm run pack
```

Use a reachable HTTPS server for actual glasses. Set FIELDLINE_BACKEND_URL before packing and PERSONAL_ORIGIN on the backend. The packer generates the exact network whitelist. The package requests microphone permission by default. Set FIELDLINE_VOICE=false when packaging a setup without dictation. Localhost packages only work with the local simulator; the phone's localhost is not your computer.

G2 still requires the Even phone app as its SDK/Bluetooth host. “Standalone” here describes the complete glasses interaction flow, with a separate server for Telegram—not independent cellular hardware inside G2.

## Verification

```powershell
npm test
npm run build
npm run server:build
# Fresh synthetic demo + official simulator:
npm run glasses:test
```

The automated suite exercises the controller, write confirmation and idempotency, Telegram linking with a fake MTProto service, public/private isolation, display pairing and revocation, and speech formatting. [The official simulator report](docs/evidence/glance-simulator-report.json) records 13 captured 576×288 framebuffers and successful checks for the five-row inbox, exact confirmed replies, cancellation, receipts, shortcuts, save, reactions, and opening the source from Catch-up. Simulator writes are synthetic.

[Glasses-first verification and setup](docs/standalone.md) · [Submission draft](docs/submission-draft.md) · [Earlier personal prototype](docs/personal-account.md) · [Original bot prototype](docs/crew-prototype.md)

## Source and acknowledgements

Based on the official Even Hub minimal template patterns, SDK 0.0.16, simulator 0.9.5 and CLI 0.2.0. Telegram transport uses Teleproto. Application implementation began November 23, 2026. MIT license; dependency licenses remain their own.

## Build-period disclosure

The workspace was empty when inspected November 18, 2026. These preparation documents were written before November 23. No competition application code was created at this stage. On November 18, official simulator 0.9.5 and CLI 0.2.0 were installed under .tooling with a pinned lockfile, and .gitignore was added for tools, secrets, and generated output. The official rules require building during the hackathon and disclosing everything that existed before November 23. Keep this disclosure and enumerate any subsequent pre-build changes here.

Build opens: November 23, 2026, 08:00 UTC (02:00 America/Chicago).
Submission closes: November 29, 2026, 19:59 UTC (13:59 America/Chicago).

