import { readFile, writeFile, mkdir } from "node:fs/promises";
import { spawn } from "node:child_process";
import { once } from "node:events";
import sharp from "sharp";
const scenes = [
  [
    "01-inbox",
    "Five rows. One glance.",
    "Unread chats rise to the top. See the total, chat type, time, and message preview without opening the chat.",
  ],
  [
    "02-inbox-scrolled",
    "Swipe to move the cursor, not the whole screen.",
    "The five-row rail stays in place until the cursor reaches its edge.",
  ],
  [
    "03-thread",
    "One tap opens the conversation.",
    "Read the message with its sender and position. Tap again for reply ideas.",
  ],
  [
    "04-quick-reply",
    "The first tap opens a ready-to-send reply.",
    "See who will receive the reply, what it refers to, and exactly what will be sent.",
  ],
  [
    "05-second-idea",
    "Swipe to read another reply.",
    "The Send action stays separate from swipe and back. Opening review never sends anything.",
  ],
  [
    "06-inline-receipt",
    "The second tap sends and returns to the thread.",
    "The reply appears with its receipt. Double tap before sending to keep a draft.",
  ],
  [
    "07-shortcuts",
    "Jump to actions from the native menu.",
    "Open message actions, skip to the next unread chat, or return to the inbox.",
  ],
  [
    "08-saved",
    "Open Saved Messages directly.",
    "The inbox shortcut opens your personal Telegram notebook.",
  ],
  [
    "09-reacted",
    "See actions confirmed in the conversation.",
    "The receipt appears inline after you review and confirm a reaction.",
  ],
  [
    "10-plan-idea",
    "Ask about the specific change.",
    "This reply uses the time mentioned in the original message.",
  ],
  [
    "11-controls",
    "Controls are available on the glasses.",
    "The same gestures move through chats, messages, suggestions, and settings.",
  ],
  [
    "12-catchup",
    "Catch up on what changed.",
    "Review changes, open questions, and commitments from the chats you choose.",
  ],
  [
    "13-catchup-card",
    "Check the source, not just the summary.",
    "Each card quotes the source and opens the exact message on tap.",
  ],
];
const escape = (s) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
await mkdir("docs/media", { recursive: true });
const ff = spawn(
  process.env.FFMPEG_PATH ?? "ffmpeg",
  [
    "-y",
    "-loglevel",
    "error",
    "-f",
    "image2pipe",
    "-vcodec",
    "png",
    "-framerate",
    "24",
    "-i",
    "pipe:0",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "20",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    "docs/media/fieldline-glasses-demo.mp4",
  ],
  { windowsHide: true, stdio: ["pipe", "ignore", "pipe"] },
);
let error = "";
ff.stderr.on("data", (b) => (error += b));
const duration = 5;
const encoded = once(ff, "exit");
for (const [i, [name, title, caption]] of scenes.entries()) {
  const bg = Buffer.from(
    '<svg width="1280" height="720"><rect width="1280" height="720" fill="#101711"/><text x="64" y="54" font-family="Arial" font-size="20" fill="#c4ee99" letter-spacing="4">FIELDLINE / TELEGRAM ON G2</text><text x="1216" y="54" text-anchor="end" font-family="Arial" font-size="12" fill="#a5b1a4">SYNTHETIC DEMO</text><text x="64" y="108" font-family="Arial" font-size="29" fill="#edf4e8">' +
      escape(title) +
      '</text><text x="640" y="643" text-anchor="middle" font-family="Arial" font-size="18" fill="#c4d0bf">' +
      escape(caption) +
      '</text><text x="64" y="692" font-family="Arial" font-size="12" fill="#a5b1a4">Actual official simulator frame captures · No live Telegram writes · Voice/hardware unverified</text><text x="1216" y="692" text-anchor="end" font-family="Arial" font-size="12" fill="#a5b1a4">' +
      (i + 1) +
      " / " +
      scenes.length +
      "</text></svg>",
  );
  const screen = await sharp(
    await readFile("artifacts/glasses/" + name + ".png"),
  )
    .resize(864, 432, { kernel: "nearest" })
    .toBuffer();
  const frame = await sharp(bg)
    .composite([{ input: screen, left: 208, top: 152 }])
    .png()
    .toBuffer();
  for (let j = 0; j < 24 * duration; j++)
    if (!ff.stdin.write(frame)) await once(ff.stdin, "drain");
}
ff.stdin.end();
const [code] = await encoded;
if (code !== 0) throw Error(error);
await writeFile(
  "docs/evidence/glasses-demo.json",
  JSON.stringify(
    {
      source: "official Even Hub simulator framebuffer captures",
      synthetic: true,
      liveTelegram: false,
      durationSeconds: scenes.length * duration,
      scenes,
    },
    null,
    2,
  ) + "\n",
);
console.log(
  "Rendered " + scenes.length * duration + "-second glasses capture walkthrough.",
);
