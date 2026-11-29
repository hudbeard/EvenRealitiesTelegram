# Verification and walkthrough captures

Use a clean checkout with Node 24.18 or newer. These checks use fictional chats and a simulated Telegram sign-in. Do not configure a real Telegram account in the checkout you use for testing.

```sh
npm ci
npm ci --prefix .tooling
npm exec --prefix .tooling -- playwright install chromium
npm test
npm run build
npm run server:build
node scripts/verify-journeys.mjs
```

`verify-journeys.mjs` starts disposable local backends, an allowlisted public-demo ingress on loopback, a fresh Chromium context, and the official Even Hub simulator. It checks both onboarding paths, pairing, message focus, draft preservation, and confirmed synthetic delivery. It removes the synthetic state when it exits. Screenshots stay in `artifacts/`; set `FIELDLINE_QA_ARTIFACTS` to direct them elsewhere.

To run only the companion onboarding check after both builds, use `node tests/companion-setup-chromium.mjs`. It checks the signed-out, linked (fixture only), and unreachable private-server views, tests the sample workspace at desktop and phone widths without API calls, and verifies opt-in to the full local synthetic demo. Set `FIELDLINE_SCREENSHOTS` to an existing directory to save screenshots.

## Add real speech and AI inference

The default run checks built-in replies. To exercise server-generated suggestions, start a [local Qwen server](standalone.md#reply-ideas). For speech, use whisper.cpp, the Tiny English model, and the [public-domain PCM fixture](../deploy/preview/DICTATION.md).

```sh
export FIELDLINE_TEST_REPLY_AI_URL=http://127.0.0.1:19701/v1/chat/completions
export FIELDLINE_TEST_REPLY_AI_MODEL=fieldline-local
export FIELDLINE_WHISPER_CLI=/absolute/path/to/whisper-cli
export FIELDLINE_WHISPER_MODEL=/absolute/path/to/ggml-tiny.en.bin
export FIELDLINE_TEST_JFK_PCM=/absolute/path/to/jfk.pcm
npm test
node scripts/verify-journeys.mjs
```

The simulator receives injected PCM through the SDK audio callback. Browser QA uses a synthetic MediaStream. Neither check exercises a physical microphone, the phone's Even Hub WebView, or a live Telegram account.

## Refresh the walkthrough

Run the full checks above so the AI and draft captures exist. The video renderer uses their actual pixels. It does not redraw or recolor the lens UI.

For the walkthrough, the simulator can instead dictate a reply to Maya. On macOS, generate the matching synthetic fixture before running the journeys:

```sh
mkdir -p artifacts
say -v Samantha -r 115 -o artifacts/demo-voice.aiff \
  'Yes, I can bring the prototype. What time should I be there?'
ffmpeg -i artifacts/demo-voice.aiff -af apad=pad_dur=0.7 \
  -ac 1 -ar 16000 -f s16le artifacts/demo-voice.pcm
export FIELDLINE_WALKTHROUGH_PCM="$PWD/artifacts/demo-voice.pcm"
node scripts/verify-journeys.mjs
```

The browser voice test still uses the public-domain fixture. Leave `FIELDLINE_WALKTHROUGH_PCM` set to include the same synthetic reply in the video's audio track, or unset it for a caption-only render.

```sh
node scripts/render-glasses-demo.mjs \
  artifacts/glasses artifacts/transcript artifacts/voice-simulator \
  docs/media/fieldline-glasses-demo.mp4
ffmpeg -v error -i docs/media/fieldline-glasses-demo.mp4 \
  -map 0:v:0 -map '0:a:0?' -f null -
```
