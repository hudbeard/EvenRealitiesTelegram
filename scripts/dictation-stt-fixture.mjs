import { createServer } from "node:http";

// Local synthetic smoke fixture: validate framing, never persist or print audio.
createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "/transcribe") {
    res.writeHead(404).end();
    return;
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const data = Buffer.concat(chunks);
  const offset = data.indexOf("RIFF");
  const wav = data.subarray(offset);
  if (offset < 0 || wav.length < 3244 || wav.toString("ascii", 8, 12) !== "WAVE" || wav.readUInt16LE(22) !== 1 || wav.readUInt32LE(24) !== 16000 || wav.readUInt16LE(34) !== 16) {
    res.writeHead(400).end();
    return;
  }
  res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ text: "I’ll bring the prototype." }));
}).listen(Number(process.env.FIELDLINE_STT_FIXTURE_PORT ?? 3014), "127.0.0.1");
