# Architecture and data boundaries

G2 or R1 input goes to an Even Hub WebView on the phone. The WebView uses the Fieldline HTTP API; in live mode, only the server talks to Telegram over MTProto. The glasses do not connect to Telegram or the network directly.

- [`glasses.html`](../glasses.html) is the display entry point. [`src/glasses/controller.ts`](../src/glasses/controller.ts) owns navigation and drafts; [`src/glasses/main.ts`](../src/glasses/main.ts) connects the SDK, display rendering, and microphone.
- [`server/personal/index.ts`](../server/personal/index.ts) serves the frontend and API. The server holds Telegram API credentials, the authorized device session, and SQLite state. The display stores a revocable bearer token, not Telegram credentials. Treat the paired phone as trusted.
- Live pairing requires a short code approved by the owner and a separate secret verifier held by the display. The optional QR login runs on a separate owner listener, not on the display API. See [linking, private HTTPS, CORS, and revocation](account-linking.md).
- The server resolves chats against the account’s dialogs and Saved Messages rather than accepting arbitrary Telegram peers. Writes require explicit confirmation. Reply, reaction, and save requests bind to the reviewed source revision. The SQLite operation ledger claims an operation ID before dispatch, preventing automatic redispatch when the result is uncertain.

Fieldline lists up to 100 recent dialogs and loads histories 40 messages at a time. Catch-up is limited to ten selected chats; the main inbox is not subject to that limit. In normal history the focused message is acknowledged once it is fully displayed, advancing Telegram’s read watermark on a best-effort basis. Search results are not acknowledged. The display labels unsupported media rather than playing it. Channel history shows supported sponsored text and redirects richer sponsored content to Telegram. There is no direct channel posting, media upload or playback, secret chat, call, contact discovery, forum-topic, edit, or delete support.

## Server modes and packaging

Use `npm run personal:demo` for the [local simulator](../README.md#try-it-locally). After both builds, `npm start -- --public-demo` starts a distinct synthetic mode with no Telegram account or owner login. The Docker image defaults to public-demo mode. `npm start -- --live` is for a private single-owner service only. See the [synthetic hosting guide](account-linking.md#temporary-public-demo-including-a-shared-vps) before exposing any demo; do not expose the simulator automation port.

To package for a phone, install the tooling with `npm ci --prefix .tooling`, then run `FIELDLINE_BACKEND_URL=https://your-private-host.example npm run pack`. The packer whitelists only that origin. Set `PERSONAL_ORIGIN` on the server to the actual WebView origin, which can differ from the destination. `FIELDLINE_VOICE=false` omits the microphone permission when packaging without dictation. A package pointing at desktop localhost will not reach that computer from a phone.

## Dictation

Dictation requires consent and a separate recording gesture. Private [whisper.cpp setup](../deploy/preview/DICTATION.md) sends short PCM clips to your Fieldline server during recording for provisional text; cancelling discards the new draft but cannot recall clips already sent. Voice search, optional `STT_API_URL` transcription, and guarded public-demo dictation send only on Finish. When configured, the external speech provider receives a WAV copy of the finished recording. `STT_API_KEY` and `STT_MODEL` are server settings. The transcript opens in an editable draft and never sends a message on its own. See [dictation verification](dictation-verification.md) for injected-audio and inference results.

## Reply ideas

Built-in replies work without a model. For private model suggestions, set `REPLY_AI_URL` to the full OpenAI-compatible `/v1/chat/completions` URL with JSON Schema output and set `REPLY_AI_MODEL`. Prefer a loopback provider. `REPLY_AI_KEY` is optional. To use a non-loopback HTTPS provider, the owner must opt into sharing the selected incoming message with `REPLY_AI_ALLOW_EXTERNAL=true`. Fieldline skips messages over 1,200 UTF-8 bytes instead of truncating them. It does not send the rest of the conversation. Suggestions never replace the draft, move the selection, or send automatically.

The ordinary public demo does not use the private provider settings. The optional judge integration is separate and restricted to approved synthetic fixture messages, not account messages or visitor text.

For the opt-in integration test, run a local OpenAI-compatible model server. The recorded test used [llama.cpp b12845](https://github.com/ggml-org/llama.cpp/releases/tag/b12845) and [Qwen2.5-1.5B-Instruct Q4_K_M](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/blob/91cad51170dc346986eccefdc2dd33a9da36ead9/qwen2.5-1.5b-instruct-q4_k_m.gguf):

```sh
llama-server --model /path/to/qwen2.5-1.5b-instruct-q4_k_m.gguf \
  --alias fieldline-local --host 127.0.0.1 --port 19701 --ctx-size 2048 \
  --parallel 1 --no-cache-prompt --log-disable
```


```sh
FIELDLINE_TEST_REPLY_AI_URL=http://127.0.0.1:19701/v1/chat/completions \
  ./node_modules/.bin/tsx --test --test-name-pattern='local GGUF' tests/auth-boundaries.test.ts
```

## Storage and retention

Run one server process per private data directory. Stop it before copying the SQLite database and its WAL sidecars. Protect them like the Telegram session. Public preview state is in memory only.

The action ledger stores operation IDs, payload digests, status, receipt metadata, and timestamps, not messages or drafts. Do not prune live ledger rows: deleting an ID lets a repeated confirmation dispatch again. Check uncertain delivery in Telegram before confirming another send. Old prototype tables, if present, are left untouched and never queried.

See [verification](quality-checks.md) for the current test procedure and what it does not cover.
