import type { Message } from "../../server/personal/types.js";
import { clampLines, fitLine, wrap } from "./text.js";

// Lens text starts at x=36 (after the focus gutter) and has 528 px of room.
export const transcriptWidth = 520;
export const transcriptLineCount = 7;
export type TranscriptRow = { lines: string[]; focused: boolean };

export function messageText(message: Message) {
  return (
    message.text || "[" + (message.media ?? "Media") + " · view in Telegram]"
  );
}

function attributed(message: Message) {
  const sender = fitLine(message.outgoing ? "You" : message.sender, 132);
  return `${sender}: ${messageText(message)}`;
}

export function transcriptLines(message: Message) {
  return wrap(attributed(message), transcriptWidth);
}

export function transcriptWindow(messages: Message[], focus: number) {
  const lines = transcriptLines(messages[focus]);
  const fullyVisible = lines.length <= transcriptLineCount;
  const selected = {
    lines: lines.slice(0, transcriptLineCount),
    focused: true,
  };
  const spare = transcriptLineCount - selected.lines.length;
  const neighbors = [focus - 1, focus + 1, focus - 2, focus + 2]
    .filter((index) => index >= 0 && index < messages.length)
    .slice(0, Math.min(2, spare));
  const rows = new Map<number, TranscriptRow>([[focus, selected]]);
  // Reserve a line for each neighbor before offering either an extra line.
  let extra = spare - neighbors.length;
  for (const index of neighbors) {
    const excerpt = clampLines(
      attributed(messages[index]),
      extra > 0 ? 2 : 1,
      transcriptWidth,
    ).split("\n");
    rows.set(index, { lines: excerpt, focused: false });
    extra -= excerpt.length - 1;
  }
  return {
    fullyVisible,
    rows: [...rows].sort(([a], [b]) => a - b).map(([, row]) => row),
  };
}
