# First-run browser verification

Tested in fresh Chromium contexts at a 390 × 844 viewport. Public coverage used the checked-in judge ingress on loopback, not the deployed site. Private owner coverage used the real owner HTTP application with fake Telegram and an in-memory store.

## Baseline (`84ae5d6`)

| Path | Finding | Outcome |
| --- | --- | --- |
| Judge ingress → Chats → Maya → Reply draft | No account prompt. Back from review preserved the typed reply; tapping to close review made no action request. No sign-in forms; login routes were absent. | No change needed. |
| Local synthetic demo → Chats → Maya → Reply draft | Opened without sign-in. Cancel preserved the draft; only explicit confirmation wrote the synthetic reply to the fixture. | No change needed. |
| Companion `/personal.html` | The demo was a secondary button below private pairing instructions. On a fresh device the screen suggested generating and approving a private display code, even in demo mode. | Demo mode now shows one primary **Try the demo** button and states that no Telegram account is needed. The private companion still shows display pairing instead. |
| Private owner QR → Cancel while an approved session is saving | The owner UI reported “Sign-in cancelled” even though the server had already accepted approval and was saving the session. | The page now reports that setup is finishing, clears the QR, and follows the server's response to completion. |
| Private owner QR → Fake 2FA | The browser cleared the QR and cancelled, but only referred to a terminal command generically. | The fallback gives the exact `npm run personal:login` command and tells the owner to stop the live service first. The browser still has no credential form. |

The owner page did not start automatically. Selecting **Start Telegram QR** after a reload resumed the pending attempt; Cancel before approval disconnected it without saving. After the fake account linked, only the private owner endpoint could approve the display's pairing code, and the display proof was still required to redeem it. Public ingress denied the companion and the action route; the companion on the local synthetic server reused its demo session after refresh with no login or second pairing request.

## Reproduce locally

Install the app and browser tooling in a clean checkout with no live `.env` or account data. If Chromium is missing, run `npm exec --prefix .tooling -- playwright install chromium`.

```sh
npm ci
npm ci --prefix .tooling
npm run build
npm exec -- tsx tests/owner-chromium.mjs
```

In separate terminals, from the same checkout, run:

```sh
PERSONAL_PORT=3183 npm exec -- tsx server/personal/index.ts --public-demo
```

```sh
FIELDLINE_GUARD_PORT=3184 PERSONAL_PORT=3183 PERSONAL_ORIGIN=http://127.0.0.1:3184 \
  FIELDLINE_PAGE="$PWD/dist/glasses.html" node deploy/preview/ingress.mjs
```

```sh
PERSONAL_PORT=3185 npm run personal:demo
```

```sh
node tests/onboarding-chromium.mjs http://127.0.0.1:3184 http://127.0.0.1:3185
```

Run with fresh synthetic servers for a clean inbox. The local demo test confirms one fixture-only reply to check the confirmation boundary. There was no actual Telegram sign-in, credentials entry, or Telegram send. This does not verify a hosted deployment, physical G2 hardware, or the phone's Even Hub WebView.
