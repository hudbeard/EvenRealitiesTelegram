# Fieldline demo walkthrough

The recorded simulator walkthrough is synthetic. It covers blank gesture capture, replies with review and cancellation, inline receipts, native shortcuts, save and reaction. The separate [dictation checks](docs/dictation-verification.md) verify the official simulator gestures and a browser recording with synthetic audio; they do not use G2 hardware or real Telegram.

## Setup

```bash
npm ci && npm ci --prefix .tooling
npm run build
npm run personal:demo        # terminal 1, http://127.0.0.1:3003
npm run glasses:simulate     # terminal 2
```

There is no sign-in page in either demo mode. The messages, display approval and receipts are synthetic. For a temporary hosted demo, use the dedicated [public-demo configuration](docs/account-linking.md#temporary-public-demo-including-a-shared-vps).

## Pairing the glasses

In demo mode the glasses page pairs itself on boot (and again after an expired display session) and opens the inbox, so there is nothing to do. If auto-pair fails, or after you Disconnect, the manual flow below applies. Live servers always use it.

1. The lens shows "Tap to connect this display."
2. Tap: a 6-digit code appears and the footer counts down from `Expires 5:00` every second. At 0:00 the lens shows PAIRING EXPIRED.
3. Double tap cancels and returns to the welcome screen.
4. In demo mode, Tap again to approve. The inbox opens (Maya, Build night, Design team).

## Glasses behaviour to show

- **Inbox density:** rows read `● Maya · 1`, `● Build night · 2`, `Design team`; the preview reads `DM · 1 unread · 10m`.
- **Read and move on:** open Maya; the message is marked read and the dot clears. Swipe past the last message to land in Build night on its first unread; swipe again for the second; past the end, "You’re caught up" (Tap Inbox, Double tap back).
- **Reply with review:** open Maya, tap the message: the review screen ("Send · Maya") shows a suggested reply; swipe for others, then **Tap Send now**. A tap within 1 second of opening review is ignored, so the tap that opened it cannot send. Double tap goes back without sending.
- **Optional dictation:** if the demo server has speech enabled, hold on Maya's message, or click **Dictate with this device** in a normal browser. Choose **Allow** and start again; the allow step does not record. Double tap or choose **Cancel dictation** to discard a recording before upload. A completed recording opens a draft for review; the public dictation preview has no send action.
- **Catch-up:** rows read `Build night · change`, `Maya · reply`; a card is one page and Tap opens the source message.
- **Offline:** if the server stops answering, quick probes give up after 3 s and reads after 15 s with "Can't reach your server. Nothing was sent."; a send that times out shows "DELIVERY UNVERIFIED" instead of claiming nothing was sent.
- **Exit:** Double tap on Chats shows "EXIT FIELDLINE?". Tap exits; Double tap goes back to Chats.
- **Disconnect:** Settings → Disconnect display shows "DISCONNECT?". Tap disconnects; Double tap goes back to Settings.
- **Catch-up chats:** toggling a chat on and off works (footer `Tap  Toggle`), and Back returns to the screen you came from. Settings reopens on the row you left.

## Real Telegram (not verified against real Telegram)

See [private account linking](docs/account-linking.md#private-single-owner-live-mode). The dedicated owner browser may show a Telegram QR, but only if explicitly enabled. Phone codes and 2FA stay in the private terminal flow. `npm test` exercises fake MTProto clients and the owner/display boundaries without connecting to Telegram.

## URLs

- Companion: http://127.0.0.1:3003/personal.html
- Glasses mirror: http://127.0.0.1:3003/glasses.html
