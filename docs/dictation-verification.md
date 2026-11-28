# Dictation verification

- [Official EvenHub 0.9.5 simulator report](evidence/dictation-simulator.json): actual `long_press`, `long_press_release`, `double_click`, and `click` events with the installed SDK. The host had no audio input device, so the simulator exercised consent, gesture routing, and the no-microphone fallback, not recording.
- [Chromium report](evidence/dictation-browser.json): the built mobile-width mirror, a browser-generated `MediaStream` (never a physical microphone), real AudioWorklet PCM conversion, and Fieldline's actual authenticated upload to a loopback speech fixture. Checked denial, cancellation before upload, stopped tracks, guarded review, preserved draft, and deliberate synthetic confirmation. The fixture validates the WAV framing and returns a fixed transcript; it does not recognize speech. No Telegram account, external transcription provider, or G2 hardware was exercised.
- `tests/glasses-voice.test.ts` covers the SDK PCM buffer and shutdown order, cancellation during startup, the public draft-only review, and rejection of an over-limit clip without upload.

## Repeat on localhost

```sh
npm ci
npm ci --prefix .tooling
npm run build
node .tooling/node_modules/playwright/cli.js install chromium --only-shell
```

Start the synthetic speech fixture and demo backend in separate terminals:

```sh
node scripts/dictation-stt-fixture.mjs
```

```sh
PERSONAL_HOST=127.0.0.1 PERSONAL_PORT=3013 STT_API_URL=http://127.0.0.1:3014/transcribe STT_API_KEY= npm run personal:demo
```

Then run `node scripts/dictation-browser.mjs`. The recording is synthetic, and confirmation writes only to the demo provider. Use ordinary HTTPS or localhost for microphone access in a non-test browser.

For the no-audio-device simulator check, use `--list-audio-input-devices` first. Only if it reports none, start a fresh simulator:

```sh
node .tooling/node_modules/@evenrealities/evenhub-simulator/bin/index.js http://127.0.0.1:3013/glasses.html --automation-port 9913
```

In another terminal, run `node scripts/dictation-simulator.mjs`.
