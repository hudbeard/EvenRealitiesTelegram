# Standalone Telegram glasses app

The primary entrypoint is glasses.html. src/glasses/controller.ts owns navigation and composition; src/glasses/main.ts binds the controller to Even Hub events, microphone capture and display containers. The optional phone workspace is not involved in the glasses smoke test.

## Architecture

G2 / R1 gestures → Even App WebView → authenticated HTTPS API → personal Telegram MTProto session.

The server owns Telegram credentials, the saved account session, peer resolution, history/search, read acknowledgements and writes. The client stores only a revocable random bearer token. The phone provides Even Hub/Bluetooth hosting and initial account/pairing support. G2 has no independent network client in this SDK environment.

The account browser currently lists the most recent 100 account dialogs. Histories load 40 messages per page, with older-page navigation and server-side text search. Catch-up is optional and restricted to ten selected chats; this restriction does not limit the main chat browser. Read state advances when a message is fully on screen in a thread (a long message when its last page is reached; search results are not marked), always forward-only and best-effort. Reading a newer Telegram message advances the account's read watermark normally.

Direct channel posting is not offered. Channel text histories request sponsored content and display supported sponsored text before proceeding; rich sponsored media causes an explicit Telegram fallback. Regular media is labelled rather than played. Secret chats, calls, media upload/playback, contact discovery, forum topics, editing and deletion are not implemented.

## Production server

The server requires an explicit mode. Use `npm run personal:demo` for local synthetic use, or `npm start -- --public-demo` after both builds for a credential-free demo behind HTTPS. The Docker image defaults to public-demo mode. Use `npm start -- --live` only on a private single-owner server. See [account linking and deployment](account-linking.md) for exact settings, TLS/CORS, QR setup and unpairing. Do not expose the simulator's automation port.

## Authenticated glasses API

- GET /api/glasses/dialogs — recent account conversations and catch-up selection.
- GET /api/glasses/saved — resolve the owner's Saved Messages chat.
- GET /api/glasses/chats/:id/messages?search=&before= — history, revision digests, sponsored messages, older-page availability.
- POST /api/glasses/chats/:id/read — acknowledge a displayed message.
- POST /api/glasses/action — confirmed send/reply/react/save with operationId, action, source revision and confirmed:true.
- GET /api/brief; POST /api/watch and /api/checkpoint — optional source-linked catch-up.
- POST /api/transcribe — optional raw 16kHz mono signed16 PCM, at most 30 seconds, returned as a draft only.

Telegram QR sign-in is opt-in on a separate loopback-only owner listener and requires owner authentication. No login or approval credentials are accepted by the live display listener. Display pairing starts with `POST /api/pair` and polls `POST /api/pair/status` with the secret verifier in the request body. All account endpoints require a display bearer token. Chat access is resolved against the owner's dialogs or own self-chat; arbitrary peer strings are rejected. New message sends use messageId:0 and account scope. Replies, reactions and saves bind to the reviewed source digest. The durable SQLite operation ledger binds an ID to its payload and claims it once before dispatch. Uncertain results cannot automatically dispatch again with that operation ID.

## Speech

Configure a Whisper-compatible multipart endpoint through STT_API_URL, STT_API_KEY and STT_MODEL. The server wraps G2 PCM in a WAV container; audio is not written to disk. Audio is transmitted to the configured provider. The returned transcript becomes a draft and still requires glasses review plus confirmation. Without speech configuration, use built-in or model-backed replies. Dictating a new message and voice search require speech setup. Live capture/transcription requires hardware/provider verification.

## Verified November 24

28 tests and both builds passed at that time. The official simulator verifies direct inbox entry, blank gesture capture, two-tap reply confirmation, cancellation, inline receipts, local-model suggestions, Saved Messages, and reactions. Microphone and transcription logic are tested with synthetic PCM. The app stops microphone capture when leaving the foreground and resumes input on return. Closing a contextual menu leaves the conversation active. Hardware behavior remains unverified.

No real Telegram receipt, live speech receipt or DoraHacks submission is claimed.
