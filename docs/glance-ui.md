# Fieldline on G2: glance UI

[Simulator video](media/fieldline-glasses-demo.mp4) · [Inbox](media/glasses-home.png) · [Review](media/glasses-review.png) · [Catch-up](media/glasses-catchup.png)

The earlier [smoke test record](evidence/glance-simulator-report.json) predates the bubble transcript. Its [thread](https://github.com/hudbeard/EvenRealitiesTelegram/blob/b28bd253e24bcb4a829174ebbb1252e68874b553/docs/media/glasses-thread.png) and [long-message](https://github.com/hudbeard/EvenRealitiesTelegram/blob/b28bd253e24bcb4a829174ebbb1252e68874b553/docs/media/glasses-thread-long.png) screenshots are kept in that Git snapshot.

- **Chats:** five rows on the standard rail, four under a context line. Unread chats come first, and the header shows the unread total. The cursor moves inside the window; only crossing its edge moves the list. The right panel shows the selected chat’s type, unread state, recency, and excerpt.
- **Transcript:** one tap opens up to three chronological messages across the lens. The arrow marks the message that Tap and Message actions target. Swipe moves the focus; neighbors use the space left over and may be shortened. Only a fully shown, focused message in normal history is acknowledged. A longer message takes all seven transcript lines; **Read** opens from the beginning so the whole message can be read without skipping any text. Swipe still moves between messages in the transcript, rather than between pages of a long message.
- **Review:** destination and reply source remain above the exact outgoing text. The primary tap action has its own bright slot; adjacent hints explain how to change ideas or go back. Long text is paginated, with a separate one-second guard when you arrive on the final confirmation page.
- **Catch-up:** each row identifies the conversation and card type while the preview shows the actual source text. Tap for context, then tap again to open the linked message.

The lens is not a web page. [Even Hub’s display spec](https://hub.evenrealities.com/docs/build/display) defines a 576×288 monochrome canvas, fixed firmware font, up to eight non-image containers per page, and exactly one event-capture container. A blank full-screen text container receives gestures. Without a layout change, the renderer updates only changed text containers. The standalone web mirror shares the transcript, focus, and review hierarchy; the PNGs and video here come from the official simulator framebuffer, not the mirror.

## Reproduce

Follow the [local demo quickstart](../README.md#try-it-locally) on a fresh synthetic server with no speech or reply-model endpoints set. Once the server and simulator are both running, open a third terminal in the checkout and run:

```sh
npm run glasses:test
```

Restart both before replaying the smoke journey. The script acknowledges messages and writes synthetic replies, so it expects the initial unread state.

The smoke test checks the framebuffer for five inbox rows, a three-message transcript with moving focus, seven lines in a long preview, and separate action labels. It verifies the complete long message in Read, the exact synthetic reply after cancellation and confirmation, and the shortcuts, reaction picker, Saved Messages, and Catch-up source jump. Raw RGBA and dark-background PNGs are emitted to `artifacts/glasses`.

**Verified in:** official Even Hub simulator 0.9.5, using a loopback synthetic backend and built-in reply suggestions. **Not verified:** physical G2/R1 rendering or Bluetooth timing, physical microphone capture, external transcription or model providers, and live Telegram delivery.
