import {
  waitForEvenAppBridge,
  OsEventTypeList,
  AudioInputSource,
  type EvenAppBridge,
} from "@evenrealities/even_hub_sdk";
import { GlassesApp, type Frame, type Input, type VoiceIntent } from "./controller.js";
import { GlassesDisplay, displayBadge, displayFooter } from "./display.js";
import { clampLines, wrap } from "./text.js";
import { GlassesMicrophone, VoiceLimitError, type VoiceMode } from "./voice.js";
import { BrowserMicrophone } from "./browser-voice.js";
import { PairingCountdown, formatRemaining } from "./pairing.js";
import { requestTimeout, offlineMessage } from "./net.js";
import { IdleHealthPoll } from "./health-poll.js";
import {
  DisplaySession,
  welcomeFrame,
  pairPromptBody,
  startPairing,
  AutoPair,
  type Health,
} from "./session.js";
import "./style.css";
const host = document.getElementById("app")!;
const judgePackage = import.meta.env.VITE_JUDGE_PACKAGE === "true";
host.innerHTML = `<main>
  <header><span class="brand">FIELDLINE</span><span>Telegram for your glasses</span></header>
  ${judgePackage ? '<section class="intro"><h1>Synthetic judge preview</h1><p>Open Maya and tap her message. Swipe once AI is ready. Only fixed fictional messages go to the model; nothing can be sent.</p></section>' : '<section class="intro"><p class="eyebrow">YOUR CONVERSATIONS. HEADS UP.</p><h1>Telegram lives here.</h1><p>Browse, read, write and respond using your G2 or R1 controls. This screen mirrors the glasses and can also control the preview.</p></section>'}
  <section class="display" aria-label="Glasses display mirror"><div class="display-head"><img id="screen-icon" alt="" width="26" height="26"><h2 id="title"></h2><span id="badge"></span></div><div class="screen-content"><p id="context" hidden></p><pre id="body"></pre><ol id="transcript" class="transcript" aria-label="Visible messages" role="list" hidden></ol><div id="split" hidden><div id="rows"></div><div class="screen-preview"><strong id="preview-title"></strong><pre id="preview-detail"></pre></div></div></div><p id="footer"></p></section>
  <p id="status" role="status">Connecting…</p>
  <nav aria-label="Display controls"><button data-input="up" aria-label="Swipe up">↑<small>Previous</small></button><button data-input="tap">●<small>Tap / open</small></button><button data-input="down" aria-label="Swipe down">↓<small>Next</small></button><button data-input="back">↩<small>Double / back</small></button></nav>
  <p class="hint">Swipe to select · Tap to open · Double tap to go back<br>Keyboard on controls: ↑ / ↓ select · Esc goes back</p>
  <div id="thread-compose" class="compose-actions" aria-label="Compose in this chat" hidden>
    <button type="button" id="reply-draft">Reply draft</button><button type="button" id="new-draft">New message</button>
  </div>
  <section class="voice-panel" aria-label="Dictation" hidden id="voice-panel">
    <p id="voice-hint" role="status"></p>
    <div id="live-panel" hidden><strong>Live words · may change</strong><p id="live-words" aria-live="polite" tabindex="0"></p></div>
    <button type="button" id="voice-start" hidden>Dictate with this device</button>
    <button type="button" id="voice-allow" hidden>Allow dictation</button>
    <button type="button" id="voice-finish" hidden>Finish recording</button>
    <button type="button" id="voice-cancel" hidden>Cancel dictation</button>
  </section>
  <section id="composer" class="composer" aria-label="Message draft" hidden>
    <p id="draft-to"></p><p id="draft-reply" hidden></p>
    <label for="draft-text">Message draft</label>
    <textarea id="draft-text" rows="4" placeholder="Write your message…" aria-describedby="draft-status"></textarea>
    <p id="draft-status"></p>
    <div class="compose-actions"><button type="button" id="draft-review">Review</button><button type="button" id="draft-back">Back to chat</button></div>
  </section>
  ${judgePackage ? '' : '<details><summary>Account setup & server</summary><p>The backend holds your personal Telegram session. Run <code>npm run personal:login</code> on your server, then approve the pairing code shown in your glasses with <code>npm run personal:approve</code>. Never paste Telegram login codes into this page.</p><p>Dictation needs a configured speech-to-text service. Quick replies are available without it.</p><a href="personal.html">Open optional companion workspace</a></details>'}
</main>`;
const el = (id: string) => document.getElementById(id)!;
const controls = Array.from(host.querySelectorAll<HTMLButtonElement>("[data-input]"));
const apiBase = (import.meta.env.VITE_API_BASE ?? "").replace(/\/$/, "");
const session = new DisplaySession(localStorage);
let health: Health | undefined;
let voiceAllowed = false;
let voiceStage: "idle" | "consent" | "starting" | "listening" | "processing" | "notice" = "idle";
let activeVoice: { intent: VoiceIntent; source: "glasses" | "browser"; live: boolean } | undefined;
let liveWords = "", livePage: number | undefined;
let bridge: EvenAppBridge | undefined,
  display: GlassesDisplay | undefined,
  running = true,
  queue = Promise.resolve(),
  synthetic = false,
  pollTimer: ReturnType<typeof setTimeout> | undefined,
  countdown: PairingCountdown | undefined;
let current: Frame = {
  title: "FIELDLINE / TELEGRAM",
  body: "Connecting to your server…",
  footer: "",
  icon: "telegram",
};
async function api(path: string, body?: unknown) {
  const method = body === undefined ? "GET" : "POST";
  try {
    const r = await fetch(apiBase + "/api" + path, {
      method,
      credentials: "omit",
      redirect: "error",
      headers: {
        authorization: "Bearer " + session.token,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(requestTimeout(path, method)),
    });
    const data = await r.json();
    if (r.status === 401) {
      voiceAllowed = false;
      session.clear();
      throw Object.assign(
        new Error("Display session expired. Tap to pair again."),
        { status: 401 }
      );
    }
    if (!r.ok)
      throw Object.assign(
        new Error(data.error ?? "Server error. Nothing was sent."),
        { status: r.status }
      );
    return data;
  } catch (err) {
    const name = (err as Error).name;
    // Timeouts and network failures (TypeError in every browser engine).
    if (name === "TimeoutError" || name === "AbortError" || err instanceof TypeError)
      throw Object.assign(new Error(offlineMessage(method)), { status: 0 });
    throw err;
  }
}
function render(frame: Frame) {
  const enteringDraft = frame.compose && !current.compose;
  current = frame;
  el("title").textContent = frame.title;
  const head = el("title").parentElement!;
  head.parentElement!.setAttribute("aria-busy", String(!!frame.loading));
  for (const control of controls) control.setAttribute("aria-disabled", String(!!frame.loading));
  head.classList.toggle("transcript-head", !!frame.transcript);
  head.parentElement!.classList.toggle("chat-display", !!frame.transcript);
  let state = head.querySelector(".thread-state");
  if (!state) {
    state = document.createElement("span");
    state.className = "thread-state";
    el("title").after(state);
  }
  state.textContent = frame.transcript && frame.context ? "· " + frame.context : "";
  el("badge").textContent = displayBadge(frame);
  el("context").textContent = frame.context ?? "";
  el("context").hidden = !!frame.transcript || !frame.context;
  el("body").hidden = !!frame.split || !!frame.transcript;
  el("body").textContent = frame.transcript ? "" : frame.body;
  el("body").classList.toggle("review", frame.icon === "send" || !!frame.compose);
  const transcript = el("transcript");
  transcript.hidden = !frame.transcript;
  transcript.replaceChildren(
    ...(frame.transcript ?? []).map(({ preview, focused, outgoing, sender }) => {
      const row = document.createElement("li");
      row.className = `bubble ${outgoing ? "outgoing" : "incoming"}`;
      if (focused) {
        row.classList.add("focused");
        row.setAttribute("aria-current", "true");
      }
      if (outgoing) {
        row.textContent = preview;
      } else {
        const label = document.createElement("strong");
        label.className = "bubble-sender";
        label.textContent = sender + ":";
        row.append(label, preview.slice(label.textContent.length));
      }
      return row;
    }),
  );
  el("split").hidden = !frame.split;
  if (frame.split) {
    const split = frame.split;
    el("rows").replaceChildren(
      ...split.rows.map((label, index) => {
        const row = document.createElement("div");
        row.classList.toggle("focused", index === split.index);
        const cursor = document.createElement("span");
        cursor.setAttribute("aria-hidden", "true");
        cursor.textContent = index === split.index ? "▶" : "";
        row.append(cursor, label);
        return row;
      }),
    );
    el("preview-title").textContent = split.heading;
    el("preview-detail").textContent = clampLines(split.detail, frame.context ? 3 : 4, 286);
  }
  const [primary, hints] = displayFooter(frame);
  const action = document.createElement(frame.icon === "send" || frame.compose || frame.transcript ? "strong" : "span");
  action.textContent = primary;
  el("footer").replaceChildren(action, hints ? "  ·  " + hints : "");
  (el("screen-icon") as HTMLImageElement).src =
    "./g2/icons/" + frame.icon + ".png";
  renderVoiceControls();
  renderComposer();
  if (enteringDraft) el("composer").scrollIntoView({ block: "nearest" });
  if (synthetic && !app.publicPreview) {
    const sensitive = frame.compose || (voiceStage === "listening" && !!liveWords);
    console.log("GLASSES_FRAME", JSON.stringify(sensitive ? { ...frame, body: "[draft text hidden]" } : frame));
  }
  if (display && running) {
    queue = queue
      .then(async () => {
        if (running && current === frame) await display!.render(frame);
      })
      .catch((err) => {
        console.error("Display update:", err.message);
        el("status").textContent = "Display update unavailable. Reopen app.";
      });
  }
}
const app = new GlassesApp(
  api,
  (frame) => {
    // Background reply ideas can update app.frame during consent or recording.
    // Keep the voice overlay visible; dismissal restores the latest app frame.
    if (voiceStage === "idle") render(frame);
  },
  async () => {
    await bridge?.shutDownPageContainer(1);
  },
  (intent) => startVoice("toggle", intent),
);
const healthPoll = new IdleHealthPoll({
  isIdle: () => !!session.token && running && app.mode === "menu" && voiceStage === "idle",
  check: async () => {
    await api("/health");
  },
  onDown: () => error(new Error(offlineMessage("GET"))),
});
function stopPairing() {
  session.pairId = "";
  session.pairCode = "";
  clearTimeout(pollTimer);
  pollTimer = undefined;
  countdown?.stop();
  countdown = undefined;
}
// Clear the token *before* leaving the conversation, and show Welcome in
// place. Reloading with the revoked token still in localStorage was painting
// a 401 error (sometimes a frozen DISCONNECT? frame) that ignored taps.
app.disconnected = () => {
  session.clear();
  voiceAllowed = false;
  healthPoll.stop();
  stopPairing();
  render(welcomeFrame());
  el("status").textContent = "Display disconnected. Tap to pair this display.";
};
const autoPair = new AutoPair(session, api);
/** Demo/simulator: pair without taps, then open the inbox. */
async function enterWithAutoPair() {
  if (!(await autoPair.run(health))) return false;
  stopPairing();
  await app.start();
  autoPair.succeeded();
  healthPoll.start();
  el("status").textContent = "Synthetic demo · no real messages sent";
  return true;
}
function error(e: unknown) {
  const status = el("status");
  const previousStatus = status.textContent;
  const message = (e as Error).message;
  status.textContent = message;
  // A synthetic 401 (stale display token): re-pair silently, a bounded number
  // of times. Live servers never get here (canAutoPair is false).
  if (
    !session.token &&
    (e as { status?: number }).status === 401 &&
    autoPair.remaining > 0 &&
    synthetic
  ) {
    void enterWithAutoPair()
      .catch(() => false)
      .then((ok) => {
        if (!ok) showConnect(e);
      });
    return;
  }
  if (!session.token) showConnect(e);
  else showError(e, () => {
    if (status.textContent === message) status.textContent = previousStatus;
  });
}
function showConnect(e: unknown) {
  {
    stopPairing();
    render({
      title: "CONNECT TELEGRAM",
      body: pairPromptBody((e as Error).message),
      footer: "Tap: connect",
      icon: "glasses",
    });
  }
}
function showError(e: unknown, restoreStatus: () => void) {
  {
    const previous = { ...app.frame },
      mode = app.mode,
      menu = app.menu,
      page = app.page,
      reading = app.reading,
      title = app.readTitle,
      icon = app.readIcon,
      next = app.onRead,
      back = app.onReadBack,
      context = app.readContext,
      badge = app.readBadge,
      action = app.readAction;
    app.notice("COULD NOT COMPLETE", (e as Error).message, () => {
      app.mode = mode;
      app.menu = menu;
      app.page = page;
      app.reading = reading;
      app.readTitle = title;
      app.readIcon = icon;
      app.onRead = next;
      app.onReadBack = back;
      app.readContext = context;
      app.readBadge = badge;
      app.readAction = action;
      restoreStatus();
      app.emit(previous);
    });
  }
}
function safe(f: () => Promise<unknown>) {
  void f().catch(error);
}
async function pollPair() {
  clearTimeout(pollTimer);
  if (!session.pairId || !running) return;
  const id = session.pairId;
  try {
    const r = await api("/pair/status", { id });
    if (id !== session.pairId) return; // cancelled or replaced while waiting
    if (r.token) {
      session.remember(r.token);
      stopPairing();
      await app.start();
      healthPoll.start();
      el("status").textContent = synthetic
        ? "Synthetic demo · no real messages sent"
        : "Personal Telegram connected";
      return;
    }
    pollTimer = setTimeout(() => safe(pollPair), 1500);
  } catch (e) {
    if (id === session.pairId) stopPairing();
    throw e;
  }
}
async function input(event: Input, nativeIndex?: number) {
  if (!running || current.loading) return;
  if (voiceStage === "consent" || voiceStage === "notice") {
    if (event === "tap") dismissVoice(voiceStage === "consent");
    else if (event === "back") dismissVoice();
    return;
  }
  if (mic.busy) {
    if (event === "back") await mic.cancel();
    else if (event === "tap" && voiceStage === "listening" && mic.mode === "toggle")
      await mic.stop();
    else if (voiceStage === "listening" && liveWords && (event === "up" || event === "down")) {
      const last = Math.ceil(wrap(liveWords).length / 5) - 1;
      const next = Math.max(0, Math.min(last, (livePage ?? last) + (event === "up" ? -1 : 1)));
      livePage = next === last ? undefined : next;
      renderListening(mic.mode!);
    }
    return;
  }
  if (!session.token) {
    if (event === "back" && session.pairId) {
      stopPairing();
      render(welcomeFrame());
      return;
    }
    if (event !== "tap") return;
    if (!session.pairId) {
      const p = await startPairing(session, api);
      // stopPairing clears ids; restore the new request and start the countdown.
      stopPairing();
      session.pairId = p.id;
      session.pairCode = p.code;
      const pairingFrame = (left: number): Frame => ({
        title: synthetic ? "CONNECT SYNTHETIC DEMO" : "PAIR THIS DISPLAY",
        body:
          "Pairing code: " +
          session.pairCode +
          "\n\n" +
          (synthetic
            ? "Tap again to enter the demo."
            : "Approve this code from your server.\nPhone is only needed for setup."),
        footer:
          (synthetic ? "Tap: approve · " : "") +
          "Expires " +
          formatRemaining(left) +
          " · Double tap: cancel",
        icon: "glasses",
      });
      // Own timer for the countdown; pollPair uses pollTimer.
      countdown = new PairingCountdown(
        Number(p.expiresAt),
        (left) => render(pairingFrame(left)),
        () => {
          stopPairing();
          render({
            title: "PAIRING EXPIRED",
            body: "The pairing code expired.\n\nTap to generate a new code.",
            footer: "Tap: try again",
            icon: "glasses",
          });
        },
      ).start();
      safe(pollPair);
    } else if (synthetic) {
      await api("/pair/approve", { code: session.pairCode });
      await pollPair();
    }
    return;
  }
  await app.input(event, nativeIndex);
}
async function browserInput(event: Input) {
  const returningToEdit = event === "back" && voiceStage === "idle" && app.mode !== "draft";
  await input(event);
  if (returningToEdit && app.mode === "draft" && !el("composer").hidden)
    draftText.focus({ preventScroll: true });
}
controls.forEach((b) => (b.onclick = () => safe(() => browserInput(b.dataset.input as Input))));
host.querySelector("nav")!.addEventListener("keydown", (event) => {
  const key = (event as KeyboardEvent).key;
  const gesture = key === "ArrowUp" ? "up" : key === "ArrowDown" ? "down" : key === "Escape" ? "back" : undefined;
  if (!gesture) return;
  event.preventDefault();
  safe(() => browserInput(gesture));
});
const mic = new GlassesMicrophone({
  control: async (enabled, signal) => {
    if (activeVoice?.source === "glasses")
      return bridge!.audioControl(enabled, AudioInputSource.Glasses);
    if (enabled) return browserMic.start(signal);
    browserMic.stop();
    return true;
  },
  listening: (mode) => {
    voiceStage = "listening";
    renderListening(mode);
  },
  processing: () => {
    voiceStage = "processing";
    render({
      title: "Transcribing",
      body: "Preparing your words…",
      footer: "Double tap  Cancel",
      icon: "mic",
    });
  },
  transcribe: (pcm, signal) => transcribePCM(pcm, signal, false),
  transcribePartial: (pcm, signal) => transcribePCM(pcm, signal, true),
  provisional: (text) => {
    if (running && voiceStage === "listening") {
      liveWords = text;
      renderListening(mic.mode!);
    }
  },
  draft: (text) => {
    if (!running || !activeVoice || activeVoice.intent.prepare() === false) {
      dismissVoice();
      return Promise.resolve();
    }
    voiceStage = "idle";
    activeVoice = undefined;
    liveWords = "";
    return app.voiceText(text);
  },
  restore: () => dismissVoice(),
  error: voiceError,
});
const browserMic = new BrowserMicrophone((pcm) => {
  if (activeVoice?.source === "browser") mic.accept(pcm);
});

async function transcribePCM(pcm: Uint8Array<ArrayBuffer>, signal: AbortSignal, partial: boolean) {
  const response = await fetch(apiBase + "/api/transcribe" + (partial ? "/partial" : ""), {
    method: "POST", credentials: "omit", redirect: "error",
    headers: { authorization: "Bearer " + session.token, "content-type": "application/octet-stream" },
    body: pcm,
    signal: AbortSignal.any([signal, AbortSignal.timeout(partial ? 5500 : 22000)]),
  });
  if (response.status === 401 && !partial && !signal.aborted) {
    voiceAllowed = false;
    session.clear();
    throw Object.assign(new Error("Display session expired. Tap to pair again."), { status: 401 });
  }
  if (!response.ok) throw new Error("Dictation unavailable.");
  const result = await response.json();
  if (typeof result.text !== "string" || !result.text.trim()) throw new Error("No transcript was returned.");
  return result.text as string;
}

function renderListening(mode: VoiceMode) {
  const lines = liveWords ? wrap(liveWords) : [];
  const pages = Math.ceil(lines.length / 5);
  const page = Math.min(livePage ?? pages - 1, pages - 1);
  render({
    title: "Listening", badge: "REC",
    ...(activeVoice?.live ? { context: "Live words may change" + (pages > 1 ? ` · ${page + 1}/${pages}` : "") } : {}),
    body: liveWords ? lines.slice(page * 5, (page + 1) * 5).join("\n")
      : activeVoice?.intent.purpose === "chats" ? "Say a chat name."
        : activeVoice?.intent.purpose === "messages" ? "Say what to find in this chat." : "Speak your message.",
    footer: (mode === "hold" ? "Release  Finish" : "Tap  Finish") +
      (pages > 1 ? "     Swipe  Words" : "") + "     2×  Cancel",
    icon: "mic",
  });
}

function dismissVoice(allow = false) {
  if (allow) voiceAllowed = true;
  voiceStage = "idle";
  activeVoice = undefined;
  liveWords = "";
  if (running) render(app.frame);
  else current = app.frame;
}
function voiceError(err: unknown) {
  if (!running) return;
  if ((err as { status?: number })?.status === 401) return error(err);
  voiceStage = "notice";
  render({
    title: err instanceof VoiceLimitError ? "Recording limit" : "Dictation unavailable",
    body: err instanceof VoiceLimitError ? err.message : "Couldn’t transcribe this recording.\nYour draft is unchanged.\nNothing was sent to Telegram.",
    footer: "Tap  Back     Double tap  Back",
    icon: "mic",
  });
}
function renderVoiceControls() {
  const paired = !!session.token && running;
  const ready = paired && !current.loading && app.voiceEnabled && app.canDictate() && current === app.frame;
  const consent = voiceStage === "consent";
  const starting = voiceStage === "starting";
  const listening = voiceStage === "listening";
  const processing = voiceStage === "processing";
  const active = starting || listening || processing;
  const glasses = activeVoice?.source === "glasses";
  el("voice-panel").hidden = !paired;
  el("voice-start").hidden = !ready || !!display || voiceStage !== "idle";
  el("voice-start").textContent = app.mode === "draft" ? "Dictate again" : app.mode === "menu" ? "Search by voice" : "Dictate with this device";
  el("voice-allow").hidden = !consent;
  el("voice-finish").hidden = !listening || glasses;
  el("voice-cancel").hidden = !consent && !active;
  el("live-panel").hidden = !listening || !activeVoice?.live || !liveWords;
  if (el("live-words").textContent !== liveWords) el("live-words").textContent = liveWords;
  el("voice-hint").textContent = consent
    ? dictationDisclosure()
    : starting ? "Starting microphone…"
    : listening ? `${glasses ? "Recording from the glasses." : "Recording from this device."} ${activeVoice?.live ? "Live clips go to your Fieldline server now." : "Audio uploads only when you finish."}`
    : processing ? "Transcribing. Cancel to discard the result."
    : !app.voiceEnabled ? "Dictation is off on this server. You can still type a draft or use quick replies."
    : current.compose ? "Dictate again to append to this draft, or edit the text yourself."
    : display ? (app.publicPreview ? "Hold on a message to dictate. Release to finish; double tap cancels." : "Hold on a message to dictate a reply, or in Chats to search. Release to finish; double tap cancels.")
    : ready ? (app.publicPreview ? "Draft with this device’s microphone. Sending is off in this preview." : "Search or draft with this device’s microphone. Review before sending.")
    : app.publicPreview ? "Open a chat to dictate a draft." : "Open a chat or reply to dictate, or return to Chats to search by voice.";
}
const draftText = el("draft-text") as HTMLTextAreaElement;
function renderComposer() {
  const idle = !!session.token && running && !current.loading && voiceStage === "idle" && current === app.frame;
  const inChat = idle && app.mode === "thread" && !!app.chat && app.chat.kind !== "channel";
  el("thread-compose").hidden = !inChat;
  el("reply-draft").hidden = !inChat || !app.messages[app.messageIndex];
  const drafting = idle && app.mode === "draft";
  el("composer").hidden = !drafting;
  if (!drafting) {
    draftText.value = "";
    return;
  }
  el("draft-to").textContent = "To: " + app.chat!.title;
  const source = app.reply;
  el("draft-reply").hidden = !source;
  el("draft-reply").textContent = source ? `Reply to ${source.sender}: ${source.text || "[media]"}` : "";
  if (draftText.value !== app.draft) draftText.value = app.draft;
  el("draft-status").textContent = app.draft.length > 4096 ? "Shorten this draft to 4,096 characters to review it."
    : app.publicPreview ? "Preview only. Nothing can be sent." : "Not sent. Review your message before sending.";
  (el("draft-review") as HTMLButtonElement).disabled = !app.draftReady;
}
draftText.oninput = () => { if (!el("composer").hidden) app.editDraftText(draftText.value); };
function openBrowserDraft(isNew: boolean) {
  if (app.busy || el("thread-compose").hidden) return;
  app.openThreadDraft(isNew);
  // A deliberate browser edit opens the keyboard; a dictation result or
  // a glasses event does not.
  if (!el("composer").hidden) draftText.focus({ preventScroll: true });
}
el("reply-draft").onclick = () => openBrowserDraft(false);
el("new-draft").onclick = () => openBrowserDraft(true);
el("draft-back").onclick = () => safe(() => input("back"));
el("draft-review").onclick = () => {
  if (app.busy || el("composer").hidden) return;
  app.reviewDraft();
  el("title").scrollIntoView({ block: "nearest" });
};
app.editOnPhone = () => el("composer").scrollIntoView({ block: "nearest" });
function dictationDisclosure() {
  return app.publicPreview
    ? "Audio uploads on Finish via Cloudflare.\nFieldline transcribes on its server.\nNo audio or text is saved.\nNothing goes to Telegram.\nAllow for this app session?"
    : app.liveDictation
      ? "Live draft clips go to your Fieldline server as you speak.\nCancel can’t recall clips already sent.\nSearch audio uploads on Finish.\nNo audio goes to Telegram.\nAllow for this app session?"
      : "On Finish, audio goes to the Fieldline server, which may use a speech service.\nNo audio goes to Telegram.\nAllow for this app session?";
}
function startCurrentVoice(mode: VoiceMode) {
  if (app.busy || !app.canDictate() || current !== app.frame) return Promise.resolve();
  return startVoice(mode, app.currentVoiceIntent());
}
async function startVoice(mode: VoiceMode, intent: VoiceIntent) {
  if (!session.token || !running || !app.active || !app.voiceEnabled || mic.busy || voiceStage !== "idle") return;
  if (mode === "hold" && !display) return;
  if (!voiceAllowed) {
    voiceStage = "consent";
    render({
      title: "Enable dictation?",
      body: dictationDisclosure(),
      footer: "Tap  Allow     Double tap  Cancel",
      icon: "mic",
    });
    return; // Neither the initial gesture nor the consent tap starts recording.
  }
  const live = app.liveDictation && intent.purpose === "compose";
  activeVoice = { intent, source: display ? "glasses" : "browser", live };
  liveWords = "";
  livePage = undefined;
  voiceStage = "starting";
  render({ title: "Starting microphone…", body: "Cancel to keep your draft unchanged.", footer: "Double tap  Cancel", icon: "mic" });
  try {
    await mic.start(mode, app.dictationMaxSeconds * 1000, live);
  } catch {
    activeVoice = undefined;
    if (!running) return;
    voiceStage = "notice";
    render({
      title: "Microphone unavailable",
      body: "Check microphone permission or try again.\nNothing was sent. Quick Replies still work.",
      footer: "Tap  Back     Double tap  Back",
      icon: "mic",
    });
  }
}
el("voice-start").onclick = () => safe(() => startCurrentVoice("toggle"));
el("voice-allow").onclick = () => { if (voiceStage === "consent") dismissVoice(true); };
el("voice-finish").onclick = () => { if (voiceStage === "listening") void mic.stop().catch(voiceError); };
el("voice-cancel").onclick = () => safe(() => input("back"));
function stop() {
  running = false;
  voiceAllowed = false;
  app.active = false;
  healthPoll.stop();
  clearTimeout(pollTimer);
  countdown?.stop();
  if (mic.busy) void mic.cancel().catch(voiceError);
  else if (voiceStage !== "idle") dismissVoice();
}
window.addEventListener("pagehide", stop);
document.addEventListener("visibilitychange", () => {
  if (document.hidden && activeVoice?.source === "browser") void mic.cancel().catch(voiceError);
});
safe(async () => {
  health = await api("/health");
  synthetic = health!.synthetic === true;
  if (session.token) {
    await app.start();
    autoPair.succeeded();
    healthPoll.start();
  } else if (!(await enterWithAutoPair())) render(welcomeFrame());
  el("status").textContent = synthetic
    ? "Synthetic demo server"
    : "Server ready";
});
void (async () => {
  try {
    bridge = await waitForEvenAppBridge();
    const renderer = new GlassesDisplay(bridge);
    await renderer.start(current);
    display = renderer;
    el("status").textContent = "G2 connected · navigate from glasses";
    bridge.onEvenHubEvent((e) => {
      if (e.audioEvent && activeVoice?.source === "glasses") mic.accept(e.audioEvent.audioPcm);
      const menuId = e.menuItemClickEvent?.itemID;
      if (menuId !== undefined) {
        if (running && display?.visibleFrame === current && !mic.busy && voiceStage === "idle")
          safe(() => app.selectShortcut(menuId));
        return;
      }
      const event = e.sysEvent ?? e.listEvent ?? e.textEvent;
      if (!event) return;
      const type = event.eventType ?? OsEventTypeList.CLICK_EVENT;
      if (
        type === OsEventTypeList.SYSTEM_EXIT_EVENT ||
        type === OsEventTypeList.ABNORMAL_EXIT_EVENT
      ) {
        stop();
        return;
      }
      if (type === OsEventTypeList.FOREGROUND_ENTER_EVENT) {
        if (!running) {
          running = true;
          app.active = true;
          if (session.token) healthPoll.start();
          if (session.pairId) {
            countdown?.start();
            safe(pollPair);
          }
          render(current);
        }
        return;
      }
      if (type === OsEventTypeList.FOREGROUND_EXIT_EVENT) {
        if (mic.busy) void mic.cancel().catch(voiceError);
        return;
      }
      if (!running) return;
      if (type === OsEventTypeList.LONG_PRESS_RELEASE_EVENT) {
        if (mic.mode === "hold") void mic.stop().catch(voiceError);
        return;
      }
      if (display?.visibleFrame !== current && !mic.busy) return;
      if (type === OsEventTypeList.LONG_PRESS_EVENT) {
        safe(() => startCurrentVoice("hold"));
        return;
      }
      if (type === OsEventTypeList.DOUBLE_CLICK_EVENT)
        safe(() => input("back"));
      else if (current.native) {
        const list = e.listEvent;
        if (type !== OsEventTypeList.CLICK_EVENT || !list) return;
        const index =
          list.currentSelectItemIndex ??
          current.native.indexOf(list.currentSelectItemName ?? "");
        if (index >= 0 && index < current.native.length)
          safe(() => input("tap", index));
      } else if (type === OsEventTypeList.SCROLL_TOP_EVENT)
        safe(() => input("up"));
      else if (type === OsEventTypeList.SCROLL_BOTTOM_EVENT)
        safe(() => input("down"));
      else if (type === OsEventTypeList.CLICK_EVENT) safe(() => input("tap"));
    });
    render(current);
    console.log("GLASSES_READY");
  } catch {
    bridge = undefined;
    renderVoiceControls();
    el("status").textContent =
      "Preview · open in Even Hub for glasses controls";
  }
})();
