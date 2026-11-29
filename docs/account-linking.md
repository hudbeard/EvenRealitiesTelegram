# Account linking and display pairing

## Platform boundary

- Even Hub plugins run in a phone WebView, not on the glasses ([Architecture](https://hub.evenrealities.com/docs/get-started/architecture)). The [Even Hub FAQ](https://hub.evenrealities.com/docs/reference/faq) says there is currently no supported `window.open(url, '_system')` equivalent for external browser deep links. The installed `@evenrealities/even_hub_sdk@0.0.16` declarations also expose no documented system-browser opener. Fieldline does not try to navigate the WebView to a login page. Open owner setup manually in a trusted browser instead.
- [Even Hub Networking](https://hub.evenrealities.com/docs/build/networking) and [Packaging](https://hub.evenrealities.com/docs/ship/packaging) require the full destination origin in the package manifest and correct server CORS independently. `FIELDLINE_BACKEND_URL` is the display API's destination, **not** the WebView Origin. Never whitelist the owner listener or Telegram in the package. `scripts/pack.mjs` puts only the designated backend in `network.whitelist`; it doesn't need or include Telegram credentials.
- [Telegram Login / OIDC](https://core.telegram.org/bots/telegram-login) identifies a person to a website and optionally allows a bot to message that person. It does not grant access to personal chats. For that, [Telegram MTProto QR login](https://core.telegram.org/api/qr-login) authorizes the self-hosted backend as an additional Telegram device after the owner scans and accepts its short-lived QR in Telegram. This is distinct from a Fieldline display pairing code.

## Temporary public demo (including a shared VPS)

Run a fresh build from its own checkout/directory and as an unprivileged service user. Do not copy a live `.env`, database, session file, or owner key. Use a distinct DNS name and port; do not open or proxy any simulator or owner port. Start the backend, then the guard in a second process using the same build and port:

```sh
npm ci
npm run build
npm run server:build
PERSONAL_PORT=3003 npm start -- --public-demo
# Separate process; use your actual public HTTPS origin.
PERSONAL_PORT=3003 FIELDLINE_GUARD_PORT=13004 PERSONAL_ORIGIN=https://demo.example.org \
  FIELDLINE_PAGE=dist/glasses.html node deploy/preview/ingress.mjs
```

Reverse proxy only the guard at `127.0.0.1:13004`, not the backend. The guard forwards to the synthetic listener and enforces its own allowlist and rate limits. The inbox is read-only, pairing state stays in memory, and there is no owner listener or Telegram sign-in. [Local dictation](../deploy/preview/DICTATION.md) and fixed-fixture judge replies are separate opt-ins. Never enter real messages or secrets in the public demo. Take it down when the demo ends.

The Docker image is intended for the same public-demo backend. Bind the container port to host loopback (`-p 127.0.0.1:3003:3003`), omit `--env-file` and data mounts, use the guard on the host with `FIELDLINE_PAGE` from the same build, and terminate HTTPS at the proxy. The normal judge path is the HTTPS preview URL. To build a separate judge package pointed at that origin:

```sh
npm ci --prefix .tooling
FIELDLINE_PACKAGE_MODE=judge FIELDLINE_BACKEND_URL=https://demo.example.org FIELDLINE_VOICE=false npm run pack
```

`artifacts/fieldline-judge.ehpk` excludes the phone companion and does not redirect the WebView to the hosted preview. The temporary `f8ab621` launcher instead replaced the entire WebView document with the hosted preview to get a same-origin session; it is intentionally excluded from these packages, not a product navigation or CORS fix. Do not infer cross-origin package support on a phone from the hosted page or simulator. Check the installed WebView Origin and configure the ingress and app accordingly; if that origin is unknown or opaque, use the hosted demo directly.

Use `npm run personal:demo` instead for local simulator development. Its optional speech/AI integrations are not appropriate for a credential-free public demo. For Vite development, add `http://127.0.0.1:5173` to `PERSONAL_ORIGIN` before starting the backend on port 3003; then open `/glasses.html` on the Vite server.

## Private single-owner live mode

1. In your own checkout on a private server, use Node.js 24.18+ and run `npm ci` and `npm run build`. Create an ignored `.env` and set `TELEGRAM_API_ID` and `TELEGRAM_API_HASH` from [my.telegram.org](https://my.telegram.org/). Use `npm run personal:login` in a trusted terminal to link the account, then run `npm run personal:server` (or `npm start -- --live` after `npm run server:build`). Enter Telegram credentials only in that terminal, never in the display or a web form. Protect `.env`, `.data/`, the Telegram session file, the owner key, and backups as account access material.
2. Optional QR instead of terminal login: start live with `PERSONAL_BROWSER_LOGIN=true` and no existing Telegram session. Open `http://127.0.0.1:3004/login` in a trusted **separate screen's browser**, using local loopback or `ssh -L 3004:127.0.0.1:3004 <private-server>` (with local forwarding bound to loopback). At the browser's auth prompt use username `fieldline` and the password from `.data/personal-approval.key`; do not put it into a URL. Select **Start Telegram QR**, then open Telegram on the phone → Settings → Devices → Link Desktop Device, scan, and approve. QR renews while the attempt is live. If Telegram requires 2FA, the browser cancels; stop the private service and use `personal:login`. The browser never accepts a Telegram phone number, OTP, or 2FA password. When finished, remove `PERSONAL_BROWSER_LOGIN` and restart. Use a separate trusted screen rather than trying to scan a QR on the same phone.
3. Both live listeners stay on `127.0.0.1`. A real phone needs the display listener routed through **private** HTTPS ingress (e.g. VPN-only), never the public demo's ingress. Leave the owner listener unproxied unless there is a separate VPN-only HTTPS origin you control; then set `PERSONAL_OWNER_ORIGIN` to that exact HTTPS origin and preserve its Host header. Do not log Authorization headers or API request bodies at either proxy. CORS is browser policy, not ingress authentication.
4. Run `npm ci --prefix .tooling`, then `FIELDLINE_BACKEND_URL=https://your-private-host.example npm run pack` against your private display API origin. Use the generated `.ehpk` with the Even Hub app. Set `PERSONAL_ORIGIN` on the server to the actual browser/WebView origins you accept, comma-separated. Debug the WebView origin using its observed preflight on the target platform; don't assume it equals the API origin. Live mode rejects `*`. Use `null` only if explicitly observed and unavoidable, since it matches any opaque origin; keep ingress private regardless. `Authorization` and `Content-Type` are permitted in preflight; the display does not send cookies. The physical-phone WebView origin and hardware pairing have not been verified.
5. Tap on the glasses to generate a six-digit code. As owner, compare it on the device in your possession and run `npm run personal:approve -- CODE` on the private server using the same data directory. The key stays server-side. The display separately holds a high-entropy verifier, submitted in a POST body rather than the URL. Approval alone does not return a bearer. Do not approve unsolicited codes.

The pairing window is five minutes; approval consumes the short code. The bearer expires after four hours and grants access to the configured account's supported operations, so treat the paired phone/WebView as trusted. Disconnect revokes that display. `npm run personal:approve -- --revoke-all` clears all displays and pending pairings; live restart or successful browser linking also clears them. This is **not** Telegram logout. To unlink: first terminate the Fieldline device in Telegram Settings → Devices, stop the server, and remove or securely archive its session and account database (including any SQLite sidecars). Start with a fresh private data directory for a different Telegram account.

Verified locally: public/private mode boundaries, owner route authorization, fake MTProto state transitions, pairing proofs and revocation, HTTP preflight, production build and Even Hub packaging. No real Telegram login, physical G2 test, or hosted deployment was performed here.
