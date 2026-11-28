// Fieldline synthetic-only origin guard; no dependencies or request logs.
import http from 'node:http';
import { readFileSync } from 'node:fs';
const port = Number(process.env.FIELDLINE_GUARD_PORT || 13004);
const backend = Number(process.env.PERSONAL_PORT || 13003);
const originsFile = process.env.FIELDLINE_ORIGINS_FILE;
const voiceEnabled = process.env.FIELDLINE_PUBLIC_DICTATION === 'true';
const voiceLimit = 320_000; // Keep in sync with server/personal/local-speech.ts.
let voiceInFlight = 0;
const disclosure = voiceEnabled
  ? 'Synthetic judge preview · Dictation is optional. Audio travels through this HTTPS proxy and is transcribed on the demo server; no audio or transcript is saved by Fieldline. No Telegram account, login, or message writes.'
  : 'Synthetic judge preview · Browse only. No Telegram account, login, microphone, or message writes.';
const page = readFileSync(process.env.FIELDLINE_PAGE, 'utf8').replace(/<body(?:\s[^>]*)?>/i, tag => tag + '<style>#app details,#app .intro,#app .hint{display:none!important}#demo-scope{padding:12px;text-align:center;background:#16233a;color:#fff;font:15px system-ui}</style><aside id="demo-scope">' + disclosure + '</aside>');
if (!page.includes('id="demo-scope"')) throw new Error('Unexpected release HTML');
const staticAsset = /^\/(?:assets\/(?:glasses|dist)-[a-zA-Z0-9_-]+\.(?:js|css)|g2\/icons\/[a-z_]+\.png)$/;
const fixture = 'demo(?::|%3[Aa])(?:maya|crew|design)';
const history = new RegExp(`^/api/glasses/chats/${fixture}/messages$`);
const get = /^\/api\/(?:health|brief|glasses\/(?:dialogs|saved))$/;
const post = /^\/api\/(?:pair(?:\/(?:approve|status))?|logout)$/;
const baseHeaders = {'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow','Cache-Control':'no-store','Vary':'Origin'};
const deny = (res, status, error) => {
  res.writeHead(status, {...baseHeaders, 'Content-Type':'application/json'}).end(JSON.stringify({error}));
};
const api = (method, path) => (method === 'GET' && (get.test(path) || history.test(path))) || (method === 'POST' && post.test(path));
const isConfiguredOrigin = (origin) => {
  if (!origin || origin === '*' || origin === 'null') return false;
  const origins = originsFile ? readFileSync(originsFile, 'utf8').trim().split(',') : [process.env.PERSONAL_ORIGIN];
  return origins.includes(origin);
};
const server = http.createServer({requestTimeout: 12_000, headersTimeout: 8_000, maxHeaderSize: 8192}, (req, res) => {
  const raw = req.url || '';
  const path = raw.split('?')[0];
  const { method } = req;
  if (raw.length > 2048 || /[\r\n#]/.test(raw)) return deny(res, 404, 'Not available in the hosted demo.');
  if ((method === 'GET' || method === 'HEAD') && (path === '/' || path === '/glasses.html')) {
    if (path === '/') return res.writeHead(302, {...baseHeaders, Location:'/glasses.html'}).end();
    return res.writeHead(200, {...baseHeaders, 'Content-Type':'text/html; charset=utf-8', 'Content-Length':Buffer.byteLength(page)}).end(method === 'HEAD' ? undefined : page);
  }
  const asset = (method === 'GET' || method === 'HEAD') && staticAsset.test(path);
  const preflight = method === 'OPTIONS';
  const apiMethod = preflight ? req.headers['access-control-request-method'] : method;
  const voice = voiceEnabled && raw === '/api/transcribe' && apiMethod === 'POST';
  if (!voice && !asset && !api(apiMethod, path)) return deny(res, 404, 'Not available in the synthetic demo. No action was taken.');
  let originHeaders = {};
  if (!asset && (req.headers.origin !== undefined || voice)) {
    if (!isConfiguredOrigin(req.headers.origin)) return deny(res, 403, 'This display origin is not configured.');
    originHeaders = {'Access-Control-Allow-Origin':req.headers.origin};
  }
  if (preflight) {
    const requested = (req.headers['access-control-request-headers'] || '').toLowerCase().split(',').map(x => x.trim()).filter(Boolean);
    if (!req.headers.origin || !requested.every(x => x === 'authorization' || x === 'content-type')) return deny(res, 403, 'Preflight rejected.');
    return res.writeHead(204, {...baseHeaders, ...originHeaders, Vary:'Origin, Access-Control-Request-Method, Access-Control-Request-Headers', 'Access-Control-Allow-Methods':apiMethod, 'Access-Control-Allow-Headers':'Authorization, Content-Type'}).end();
  }
  let uploadTimer;
  if (voice) {
    const rejectUpload = (status, message) => {
      res.setHeader('Connection', 'close');
      return deny(res, status, message);
    };
    if (!/^Bearer [a-f0-9]{64}$/i.test(req.headers.authorization || '')) return rejectUpload(401, 'Pair the display first.');
    if (!/^application\/octet-stream$/i.test(req.headers['content-type'] || '') || (req.headers['content-encoding'] && req.headers['content-encoding'] !== 'identity'))
      return rejectUpload(415, 'Expected uncompressed raw audio.');
    if (Number(req.headers['content-length']) > voiceLimit) return rejectUpload(413, 'Recording is too long.');
    if (voiceInFlight >= 2) return rejectUpload(429, 'Dictation is busy. Try again shortly.');
    voiceInFlight++;
    uploadTimer = setTimeout(() => rejectUpload(408, 'Audio upload timed out.'), 4000).unref();
    res.once('close', () => { clearTimeout(uploadTimer); voiceInFlight--; });
  } else if (method === 'POST' && !/^application\/json(?:\s*;.*)?$/i.test(req.headers['content-type'] || '')) {
    return deny(res, 415, 'Expected JSON.');
  }
  const headers = {host:`127.0.0.1:${backend}`};
  for (const name of ['authorization','content-type','if-modified-since','if-none-match']) {
    if (req.headers[name] !== undefined) headers[name] = req.headers[name];
  }
  if (voice) headers.origin = req.headers.origin;
  let length = 0;
  const chunks = [];
  const limit = voice ? voiceLimit : 1024;
  req.on('error', () => res.destroy());
  req.on('data', chunk => {
    length += chunk.length;
    if (res.headersSent) return;
    if (length <= limit) chunks.push(chunk);
    else {
      clearTimeout(uploadTimer);
      if (voice) res.setHeader('Connection', 'close');
      deny(res, 413, 'Request too large.');
    }
  });
  req.on('end', () => {
    clearTimeout(uploadTimer);
    if (res.headersSent) return;
    if (method !== 'POST' && length) return deny(res, 400, 'Unexpected request body.');
    // Reconstruct the only acceptable POST payloads so arbitrary content cannot
    // enter backend state. The guard, not backend CORS, owns the public boundary.
    let body;
    if (voice) {
      if (length < 3200 || length % 2) return deny(res, 400, 'Expected signed 16-bit PCM audio.');
      body = Buffer.concat(chunks, length);
      headers['content-length'] = body.length;
    } else if (method === 'POST') {
      let parsed;
      try { parsed = JSON.parse(Buffer.concat(chunks)); } catch { return deny(res, 400, 'Expected a JSON object.'); }
      const key = path.endsWith('/approve') ? 'code' : path.endsWith('/status') ? 'id' : undefined;
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed) || Object.keys(parsed).length !== Number(Boolean(key)) ||
          (key && (typeof parsed[key] !== 'string' || !(key === 'code' ? /^\d{6}$/ : /^[a-f0-9]{64}$/).test(parsed[key])))) return deny(res, 400, 'Invalid synthetic pairing request.');
      body = JSON.stringify(key ? {[key]:parsed[key]} : {});
      headers['content-length'] = Buffer.byteLength(body);
    }
    const upstream = http.request({hostname:'127.0.0.1',port:backend,path:history.test(path) ? raw : path,method,headers,timeout:voice ? 17_000 : 8_000}, reply => {
      const out = {...baseHeaders, ...originHeaders};
      for (const name of ['content-type','content-length']) if (reply.headers[name] !== undefined) out[name] = reply.headers[name];
      res.writeHead(reply.statusCode, out);
      reply.pipe(res);
    });
    upstream.on('timeout', () => upstream.destroy());
    upstream.on('error', () => { if (!res.headersSent) deny(res, 502, 'Demo unavailable.'); else res.destroy(); });
    res.on('close', () => upstream.destroy());
    upstream.end(body);
  });
});
server.maxConnections = 32;
server.listen(port, '127.0.0.1');