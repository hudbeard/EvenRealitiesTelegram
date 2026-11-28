# Account linking and display pairing

## Platform boundary

- Even Hub plugins run in a phone WebView, not on the glasses ([Architecture](https://hub.evenrealities.com/docs/get-started/architecture)). The [Even Hub FAQ](https://hub.evenrealities.com/docs/reference/faq) says there is currently no supported `window.open(url, '_system')` equivalent for external browser deep links. The installed `@evenrealities/even_hub_sdk@0.0.16` declarations also expose no documented system-browser opener. Fieldline does not try to navigate the WebView to a login page. Open owner setup manually in a trusted browser instead.
- [Even Hub Networking](https://hub.evenrealities.com/docs/build/networking) and [Packaging](https://hub.evenrealities.com/docs/ship/packaging) require the full destination origin in the package manifest and correct server CORS independently. `FIELDLINE_BACKEND_URL` is the display API's destination, **not** the WebView Origin. Never whitelist the owner listener or Telegram in the package. `scripts/pack.mjs` puts only the designated backend in `network.whitelist`; it doesn't need or include Telegram credentials.
- [Telegram Login / OIDC](https://core.telegram.org/bots/telegram-login) identifies a person to a website and optionally allows a bot to message that person. It does not grant access to personal chats. For that, [Telegram MTProto QR login](https://core.telegram.org/api/qr-login) authorizes the self-hosted backend as an additional Telegram device after the owner scans and accepts its short-lived QR in Telegram. This is distinct from a Fieldline display pairing code.

## Temporary public demo (including a shared VPS)

Run a fresh build from its own checkout/directory and as an unprivileged service user. Do not copy a live `.env`, database, session file, or owner key. Use a distinct DNS name and port; do not open or proxy any simulator or owner port.

```sh
npm ci
npm run build
npm run server:build
PERSONAL_PORT=3003 npm start -- --public-demo
```

Reverse proxy **only** the above `127.0.0.1:3003` listener via a dedicated HTTPS origin. Health reports `mode: personal-demo` and `synthetic: true`; there are no Telegram login endpoints, no owner listener, and no external speech or AI integrations. Auto-pair is synthetic-only. The sample conversations are shared among visitors to this process and reset on restart; never type real messages or secrets into this demo. Rate-limit the public service at the proxy and take it down after the demo.

The Docker image defaults to the same public-demo mode. Bind the container port to host loopback (`-p 127.0.0.1:3003:3003`), omit `--env-file` and live data mounts, and terminate HTTPS at the VPS proxy. For an Even Hub package, point to the same HTTPS hostname:

```sh
npm ci --prefix .tooling
FIELDLINE_BACKEND_URL=https://demo.example.org FIELDLINE_VOICE=false npm run pack
```

Use `npm run personal:demo` instead for local simulator development. Its optional speech/AI integrations are not appropriate for a credential-free public demo.

## Private single-owner live mode

1. Set `TELEGRAM_API_ID` and `TELEGRAM_API_HASH` from [my.telegram.org](https://my.telegram.org/) on the private server. Use `npm run personal:login` in a trusted interactive terminal to link the account, then `npm run personal:server` (or `npm start -- --live` after both builds). Enter Telegram credentials only in that terminal, never in the display or a web form. Protect `.env`, `.data/`, `.data/personal.session`, the owner key, and backups as account access material.
2. Optional QR instead of terminal login: start live with `PERSONAL_BROWSER_LOGIN=true` and no existing Telegram session. Open `http://127.0.0.1:3004/login` in a trusted **separate screen's browser**, using local loopback or `ssh -L 3004:127.0.0.1:3004 <private-server>` (with local forwarding bound to loopback). At the browser's auth prompt use username `fieldline` and the password from `.data/personal-approval.key`; do not put it into a URL. Select **Start Telegram QR**, then open Telegram on the phone → Settings → Devices → Link Desktop Device, scan, and approve. QR renews while the attempt is live. If Telegram requires 2FA, the browser cancels; stop the private service and use `personal:login`. The browser never accepts a Telegram phone number, OTP, or 2FA password. When finished, remove `PERSONAL_BROWSER_LOGIN` and restart. Use a separate trusted screen rather than trying to scan a QR on the same phone.
3. Both live listeners stay on `127.0.0.1`. A real phone needs the display listener routed through **private** HTTPS ingress (e.g. VPN-only), never the public demo's ingress. Leave the owner listener unproxied unless there is a separate VPN-only HTTPS origin you control; then set `PERSONAL_OWNER_ORIGIN` to that exact HTTPS origin and preserve its Host header. Do not log Authorization headers or API request bodies at either proxy. CORS is browser policy, not ingress authentication.
4. Pack against the private display API HTTPS origin. Set `PERSONAL_ORIGIN` to the actual browser/WebView origins you accept, comma-separated. Debug the WebView origin using its observed preflight on the target platform; don't assume it equals the API origin. Live mode rejects `*`. Use `null` only if explicitly observed and unavoidable, since it matches any opaque origin; keep ingress private regardless. `Authorization` and `Content-Type` are permitted in preflight; the display does not send cookies. The physical-phone WebView origin and hardware pairing have not been verified.
5. Tap on the glasses to generate a six-digit code. As owner, compare it on the device in your possession and run `npm run personal:approve -- CODE` on the private server using the same data directory. The key stays server-side. The display separately holds a high-entropy verifier, submitted in a POST body rather than the URL. Approval alone does not return a bearer. Do not approve unsolicited codes.

The pairing window is five minutes; approval consumes the short code. The bearer expires after four hours and grants access to the configured account's supported operations, so treat the paired phone/WebView as trusted. Disconnect revokes that display. `npm run personal:approve -- --revoke-all` clears all displays and pending pairings; live restart or successful browser linking also clears them. This is **not** Telegram logout. To unlink: first terminate the Fieldline device in Telegram Settings → Devices, stop the server, and remove or securely archive its session and account database (including any SQLite sidecars). Start with a fresh private data directory for a different Telegram account.

Verified locally: public/private mode boundaries, owner route authorization, fake MTProto state transitions, pairing proofs and revocation, HTTP preflight, production build and Even Hub packaging. No real Telegram login, physical G2 test, or hosted deployment was performed here.
