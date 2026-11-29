# Dictation verification

- The private offline worker advertises `liveDictation` in `/api/health`. Starting at three seconds, the client opportunistically decodes at two-second steps, keeping one provisional request in flight with up to ten seconds of recent PCM. These are revisable words, not the draft. Release/Finish cancels the provisional request and transcribes the full clip once. Cancel leaves any existing draft unchanged; it cannot recall snippets already sent. No new audio or transcript storage is added.
- The transcript lands in a draft bound to the focused chat and, when replying, its specific message. Another successful clip appends on a new line. The browser textarea allows replacement without opening the keyboard automatically. Review is a separate screen, and nothing sends without the existing guarded confirmation. The G2 lens can page the exact draft, open Review, dictate again, or use **Edit on phone**. Voice search, a configured remote STT service, and the public preview have no live uploads. Public preview cannot send.
- Unit and HTTP tests cover rate/size limits, stale/aborted provisional results, final priority, preserving edits, target isolation, draft-only public review, and real JFK speech on the final and private provisional routes. The [no-device simulator check](evidence/live-dictation/no-device.json) separately covers missing-microphone behavior. The [older Chromium report](evidence/dictation-browser.json) used a fixed-response fixture, not a speech decoder.
- [Current Chromium private report](evidence/live-dictation/browser-private.json) · [public release-only](evidence/live-dictation/browser-public.json) · [fixed-response fallback](evidence/live-dictation/browser-fallback.json). See the [live words](evidence/live-dictation/browser-live.png) and the [editable reply draft](evidence/live-dictation/browser-draft.png) at mobile width.
- [Current EvenHub report](evidence/live-dictation/simulator.json) · [consent framebuffer](evidence/live-dictation/sim-consent.png) · [live framebuffer](evidence/live-dictation/sim-live.png) · [draft framebuffer](evidence/live-dictation/sim-draft.png). The simulator microphone was replaced by fixture PCM; the official gestures and framebuffer were not replaced.

## Repeat locally

```sh
npm ci
npm ci --prefix .tooling
npm run build
npm run server:build
node .tooling/node_modules/playwright/cli.js install chromium --only-shell
```

Set `FIELDLINE_WHISPER_CLI` and `FIELDLINE_WHISPER_MODEL` to absolute paths as described in [offline setup](../deploy/preview/DICTATION.md). Set `FIELDLINE_TEST_JFK_PCM` to the raw 16 kHz mono signed 16-bit JFK test recording from that guide. Use a clean synthetic demo database and a free local port.

```sh
npm test # adds the real decoder checks when all three fixture variables are set
PERSONAL_PORT=43193 npm run personal:demo
```

From another terminal on that loopback-only demo:

```sh
GLASSES_SERVER_URL=http://127.0.0.1:43193 FIELDLINE_EVIDENCE=artifacts/live-browser node scripts/dictation-browser.mjs
GLASSES_SERVER_URL=http://127.0.0.1:43193 FIELDLINE_EVIDENCE=artifacts/live-simulator node scripts/dictation-simulator-audio.mjs
```

Run them separately because the server has one decoder. Chromium uses a generated `MediaStream` carrying the recorded speech and the app's normal PCM capture code; confirmation can write only a synthetic message. The simulator test uses real gestures and the official framebuffer; it replaces the microphone with PCM events from the same recording because the host has no audio device. Neither run exercises physical G2 audio or Telegram.

For public release-only browser testing, use a fresh loopback demo started with `PERSONAL_PORT=43195 PERSONAL_ORIGIN=http://127.0.0.1:43195 FIELDLINE_PUBLIC_DICTATION=true npm start -- --public-demo`, then run the browser check with `GLASSES_SERVER_URL=http://127.0.0.1:43195`. The HTTP suite also covers the existing preview guard; testing did not touch a hosted preview.

For the cloud-style, final-only fixture, unset the whisper and JFK environment variables, run `node scripts/dictation-stt-fixture.mjs`, and in another terminal run `PERSONAL_PORT=3013 STT_API_URL=http://127.0.0.1:3014/transcribe STT_API_KEY= npm run personal:demo`. Then run `node scripts/dictation-browser.mjs`. The speech endpoint validates WAV framing and returns fixed text; no external provider is called.

For the separate no-audio-device simulator check, use `--list-audio-input-devices` first. Only if it reports none, start a fresh simulator on your local demo (use unused ports):

```sh
node .tooling/node_modules/@evenrealities/evenhub-simulator/bin/index.js http://127.0.0.1:3013/glasses.html --automation-port 9913
node scripts/dictation-simulator.mjs # run in another terminal
```
