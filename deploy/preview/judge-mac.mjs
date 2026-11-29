// Start only the fixture boundary, never proxy the llama.cpp HTTP listener.
import { readFileSync } from 'node:fs';
import { createJudgeReplyServer } from '../../dist-server/server/personal/judge-replies.js';
import { suggestReplies } from '../../dist-server/server/personal/reply-suggestions.js';
const [keyFile, portText, cutoffText, ...extra] = process.argv.slice(2);
const port = Number(portText), remaining = Number(cutoffText) * 1000 - Date.now();
if (extra.length || !Number.isInteger(port) || port < 1024 || port > 65535 || !Number.isSafeInteger(remaining) || remaining < 1 || remaining > 43_200_000)
  throw new Error('Expected protected relay key file, loopback port and absolute cutoff (<12h).');
const key = readFileSync(keyFile, 'utf8').trim();
const server = createJudgeReplyServer(key, text => suggestReplies(text, {
  url: 'http://127.0.0.1:19701/v1/chat/completions', model: 'fieldline-local',
}), (event, fixture, count, elapsedMs) => {
  // Only public fixture IDs and timings. Never log prompt, reply, key or visitor data.
  console.log(JSON.stringify({ at: new Date().toISOString(), event, fixture, count, elapsedMs }));
});
const stop = () => { server.closeAllConnections(); server.close(() => process.exit()); };
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
setTimeout(stop, remaining).unref();
server.listen(port, '127.0.0.1', () => console.log(JSON.stringify({ event: 'ready-empty-cache', port, cutoff: new Date(Number(cutoffText) * 1000).toISOString() })));
