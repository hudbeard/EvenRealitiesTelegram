export function ownerPage(nonce: string) {
  return `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Fieldline · Private owner setup</title>
<main><h1>Link your Telegram account</h1>
<p>This private setup authorizes the server as a Telegram device. Only continue on a server you control.</p>
<p>Open this page on a separate trusted screen. In Telegram on your phone, go to Settings → Devices → Link Desktop Device, scan the QR code and review the request.</p>
<button type="button" id="start">Start Telegram QR</button>
<button type="button" id="cancel" hidden>Cancel</button>
<p role="status" id="status"></p>
<img id="qr" alt="Telegram sign-in QR code" width="240" height="240" hidden>
</main>
<script nonce="${nonce}">
  const $ = (id) => document.getElementById(id);
  let attempt, poll, version;
  async function api(path, post = false) {
    const response = await fetch('/api/login/' + path, {
      cache: 'no-store', signal: AbortSignal.timeout(10000),
      ...(post ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"explicit":true}' } : {})
    });
    if (response.status === 401) throw new Error('Owner session unavailable. Reopen this page.');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Sign-in unavailable.');
    return data;
  }
  function clearQr() { $('qr').hidden = true; $('qr').removeAttribute('src'); version = undefined; }
  function reset(message) {
    clearTimeout(poll); clearQr(); attempt = undefined;
    $('cancel').hidden = true; $('start').disabled = false; $('status').textContent = message;
  }
  function update(view) {
    attempt = view.id;
    if (view.state === 'done') {
      reset(view.pickedUp
        ? 'Account linked. Start display pairing, then approve its code from your server.'
        : 'Session saved, but Fieldline could not connect. Restart the live server.');
      $('start').hidden = true;
      return;
    }
    if (view.state === 'awaiting_password') {
      void cancel('Telegram requires two-step verification. Stop the live service, then run npm run personal:login in a private terminal on your server.');
      return;
    }
    if (view.state === 'cancelled' || view.state === 'error') return reset(view.error?.message || 'Sign-in cancelled.');
    $('cancel').hidden = view.state === 'saving';
    if (view.state === 'qr' && view.qr) {
      if (version !== view.qrVersion) { $('qr').src = view.qr; version = view.qrVersion; }
      $('qr').hidden = false;
    } else clearQr();
    $('status').textContent = view.state === 'qr' ? 'Scan and approve this device in Telegram.'
      : view.state === 'saving' ? 'Finishing account setup. This sign-in has already been approved in Telegram.'
      : 'Waiting for Telegram…';
    const id = attempt;
    poll = setTimeout(async () => {
      try { const result = await api(id); if (attempt === id) update(result); }
      catch (error) { if (attempt === id) reset(error.message); }
    }, 1500);
  }
  async function cancel(message) {
    const id = attempt;
    attempt = undefined; clearTimeout(poll); clearQr(); $('cancel').hidden = true;
    try {
      const view = await api(id + '/cancel', true);
      if (view.state === 'cancelled') reset(message);
      else update(view);
    }
    catch (error) { reset('Unable to confirm cancellation. This attempt expires automatically.'); }
  }
  $('start').addEventListener('click', async () => {
    $('start').disabled = true; $('status').textContent = 'Starting…';
    try { update(await api('qr/start', true)); }
    catch (error) { reset(error.message); }
  });
  $('cancel').addEventListener('click', () => cancel('Sign-in cancelled.'));
  window.addEventListener('pagehide', () => { clearTimeout(poll); clearQr(); });
</script></html>`;
}
