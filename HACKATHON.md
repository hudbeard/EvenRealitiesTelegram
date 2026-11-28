# Fieldline — Heads Up hackathon

**Team:** Hudson Beard · **Track:** Messaging & News
**Deadline:** November 29, 2026, 19:59 UTC (1:59 p.m. Central)
**Source:** [hudbeard/EvenRealitiesTelegram](https://github.com/hudbeard/EvenRealitiesTelegram)
**Walkthrough:** [65-second official-simulator demo](docs/media/fieldline-glasses-demo.mp4) (synthetic conversations)

Fieldline brings your personal Telegram inbox to Even Realities G2. Swipe through unread chats, preview and open a thread, then review the exact outgoing text before sending. Catch-up takes you straight to the message behind a plan change, reply, or question. No message is sent without an explicit confirmation.

## Show it in one minute

1. Start in **Chats**. Five rows fit beside a preview; swiping moves the selection without moving the list until it reaches the edge.
2. Tap an unread chat and read the thread. Swipe through to the next unread chat.
3. Tap a message, swipe through suggested replies, then tap **Send now**. Double tap cancels instead. The local synthetic demo verifies the exact outgoing reply and displays a receipt.
4. Open **Catch-up**, select a card, and open its source message. The card shows where the excerpt came from.

## Judge setup

Install Node 24.18+, then:

```sh
npm ci && npm ci --prefix .tooling
npm run build
npm run personal:demo        # Terminal 1
npm run glasses:simulate     # Terminal 2
```

No Telegram account, keys, live speech provider, or physical glasses required. The local synthetic demo is fully interactive; [public-demo deployment](docs/account-linking.md#temporary-public-demo-including-a-shared-vps) is separate from private account linking. Do not enter real messages or credentials in any public demo.

A real account links privately using Telegram MTProto, not Telegram’s website identity/OIDC. The glasses display an expiring pairing code; the owner approves the code on the private server. See [account linking](docs/account-linking.md) and [technical verification](docs/glance-ui.md). Physical G2/R1, live Telegram delivery, and transcription with a live provider are not claimed.

Before submitting, attach the repository and current walkthrough. Use the [submission copy](docs/submission-draft.md); retain the README’s build-period disclosure. This repository does not submit to DoraHacks automatically.
