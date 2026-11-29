# Fieldline on G2: glance UI

[Walkthrough](media/fieldline-glasses-demo.mp4) · [Inbox](media/glasses-home.png) · [Thread](media/glasses-thread.png) · [Review](media/glasses-review.png) · [Catch-up](media/glasses-catchup.png)

- **Chats:** five rows on the standard rail, four under a context line. Unread chats come first, and the header shows the unread total. The cursor moves inside the window; only crossing its edge moves the list. The right panel shows the selected chat’s type, unread state, recency, and excerpt.
- **Transcript:** one tap opens up to three chronological messages. Incoming bubbles are outlined on the left. Outgoing bubbles are filled on the right and omit the sender prefix. Brighter text and an arrow mark the message that reply and message actions target. Swipe moves the focus. Only a fully shown, focused message in normal history is acknowledged. **Read** opens a long message from the beginning.
- **Review:** destination and reply source remain above the exact outgoing text. The primary tap action has its own bright slot; adjacent hints explain how to change ideas or go back. Long text is paginated, with a separate one-second guard when you arrive on the final confirmation page.
- **Catch-up:** each row identifies the conversation and card type while the preview shows the actual source text. Tap for context, then tap again to open the linked message.

The lens is not a web page. [Even Hub’s display spec](https://hub.evenrealities.com/docs/build/display) defines a 576×288 monochrome canvas with a fixed font. Fieldline layers dim grayscale tiles under the native outgoing text and uses a single blank capture container for gestures. Changed text can update without a rebuild when the layout is unchanged. The screenshots above come from the official simulator. The video labels the simulator separately from the mobile browser mirror, which uses blue outgoing bubbles.

## Reproduce

Follow the [local demo quickstart](../README.md#try-it-locally) on a fresh synthetic server with no speech or reply-model endpoints set. Once the server and simulator are both running, open a third terminal in the checkout and run:

```sh
npm run glasses:test
```

Restart both before replaying the smoke journey. The script acknowledges messages and writes synthetic replies, so it expects the initial unread state.

The smoke test checks the framebuffer for five inbox rows, translucent outgoing fill under brighter text with transparent gaps, moving focus, seven lines in a long preview, and separate action labels. It verifies the complete long message in Read, the exact synthetic reply after cancellation and confirmation, and the shortcuts, reaction picker, Saved Messages, and Catch-up source jump. Raw RGBA and dark-background PNGs are emitted to `artifacts/glasses`.

**Verified in:** official Even Hub simulator 0.9.5, using a loopback synthetic backend and built-in reply suggestions. **Not verified:** physical G2/R1 rendering or Bluetooth timing, physical microphone capture, external transcription or model providers, and live Telegram delivery.
