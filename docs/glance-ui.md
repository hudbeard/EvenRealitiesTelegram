# Fieldline on G2: glance UI

[Simulator walkthrough](media/fieldline-glasses-demo.mp4) · [Inbox](media/glasses-home.png) · [Thread](media/glasses-thread.png) · [Review](media/glasses-review.png) · [Catch-up](media/glasses-catchup.png) · [Smoke test record](evidence/glance-simulator-report.json)

- **Chats:** five rows on the standard rail, four under a context line. Unread chats come first, and the header shows the unread total. The cursor moves inside the window; only crossing its edge moves the list. The right panel shows the selected chat’s type, unread state, recency, and excerpt.
- **Review:** destination and reply source remain above the exact outgoing text. The primary tap action has its own bright slot; adjacent hints explain how to change ideas or go back. Long text is paginated, with a separate one-second guard when you arrive on the final confirmation page.
- **Catch-up:** each row identifies the conversation and card type while the preview shows the actual source text. Tap for context, then tap again to open the linked message.

The lens is not a web page. [Even Hub’s display spec](https://hub.evenrealities.com/docs/build/display) defines a 576×288 monochrome canvas, fixed firmware font, up to eight non-image containers per page, and exactly one event-capture container. The passive rail, preview metadata and excerpt stay in fixed containers; a blank full-screen text container receives gestures. Without a layout change, the renderer updates only changed text containers. The standalone web mirror shares the labels and review hierarchy; the PNGs and video here come from the official simulator framebuffer, not the mirror.

## Reproduce

Run on a fresh synthetic demo server with no speech or reply-model endpoints set. Start the server before launching the simulator. Restart both before replaying the smoke journey: the script really acknowledges and writes synthetic messages, so it expects the initial unread state.

```sh
npm ci && npm ci --prefix .tooling
npm run build
npm run personal:demo        # terminal 1
npm run glasses:simulate     # terminal 2
npm run glasses:test         # terminal 3
node scripts/render-glasses-demo.mjs  # ffmpeg on PATH or FFMPEG_PATH set
```

The smoke test asserts five rendered row bands, cursor movement, preview and action text regions, and the synthetic message history after cancellation and confirmation. It also drives the native shortcut and reaction picker, Saved Messages, and a Catch-up source jump. Raw RGBA and dark-background presentation PNGs are emitted to `artifacts/glasses`; the video is an edited walkthrough built from the captured frames.

**Verified in:** official Even Hub simulator 0.9.5, using a loopback synthetic backend and built-in reply suggestions. **Not verified:** physical G2/R1 rendering or Bluetooth timing, physical microphone capture, external transcription or model providers, and live Telegram delivery.
