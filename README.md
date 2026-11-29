# Fieldline: Telegram on G2

Read and reply to your personal Telegram chats on Even Realities G2, using the glasses or the R1 ring. Chats with unread messages appear first. Swipe through a conversation, review a reply before sending it, or open a Catch-up card to jump to the message behind a plan change or question.

![Fieldline’s synthetic unread inbox on the Even Hub simulator](docs/media/glasses-home.png)

[Watch the simulator demo](docs/media/fieldline-glasses-demo.mp4) · [Follow the walkthrough](DEMO_WALKTHROUGH.md)

## Try it locally

Use Node.js 24.18 or later. The local server uses port `3003`, and the simulator’s local automation uses `9899`. In a fresh checkout, run:

```sh
npm ci
npm ci --prefix .tooling
npm run build
npm run personal:demo
```

Leave the server running. Open the [browser mirror](http://127.0.0.1:3003/glasses.html), or run the official Even Hub simulator from a second terminal in the checkout:

```sh
npm run glasses:simulate
```

The display pairs itself and opens an inbox with sample conversations. No Telegram account, API key, microphone, or physical glasses are needed. Swipe to move, tap to open or confirm, and double tap to go back. Sends in this mode only change the sample inbox.

## Use your own account

Follow [private server setup and display pairing](docs/account-linking.md#private-single-owner-live-mode). You run a server for one account, authorize it with Telegram, and package the display for that server’s private HTTPS address. The phone runs the app in Even Hub and connects to the glasses over Bluetooth. Telegram credentials and the account session stay on your server; the paired display gets a revocable access token. Never expose the live server or owner login to the public internet.

The app shows the exact outgoing text and requires a separate confirmation before sending. Optional [dictation](deploy/preview/DICTATION.md) produces an editable draft; optional [reply ideas](docs/standalone.md#reply-ideas) do not send or replace it. See [architecture and data boundaries](docs/standalone.md) for what leaves the device and what the server stores.

## Development and verification

```sh
npm test
npm run build
npm run server:build
node scripts/check-docs.mjs
```

The docs check verifies inline local Markdown links and image paths against tracked files, including heading anchors in Markdown. External URLs are not probed by the test suite. Run [`glasses:test`](docs/glance-ui.md#reproduce) against a fresh local demo and simulator for the display journey. [Display](docs/glance-ui.md), [dictation](docs/dictation-verification.md), and [onboarding](docs/onboarding-verification.md) records identify what was actually tested. The simulator and browser use synthetic chats; the speech tests use injected audio. Physical G2/R1 behavior and delivery to a real Telegram account have not been verified.

Built with the [Even Hub templates](https://github.com/even-realities/evenhub-templates), Even Hub SDK 0.0.16, simulator 0.9.5, CLI 0.2.0, and Teleproto. [MIT license](LICENSE). Fieldline is not affiliated with Telegram or Even Realities.

## Build-period disclosure

Application development began November 23, 2026, when the Heads Up hackathon build window opened. The workspace was empty when inspected on November 18. Pre-build work consisted of the [requirements](docs/requirements.md), [build plan](docs/build-plan.md), and [tooling notes](docs/environment.md), plus a pinned install of the official Even Hub simulator 0.9.5 and CLI 0.2.0 under `.tooling/` and a `.gitignore` for tools, secrets, and generated output. No competition application code was written before the build window. See [hackathon details and historical snapshots](HACKATHON.md).
