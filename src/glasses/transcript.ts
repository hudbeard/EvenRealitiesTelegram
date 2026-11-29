import type { Message } from "../../server/personal/types.js";
import { clampLines, fitLine, wrap } from "./text.js";

// Leave a visible stagger for opposing bubbles even at their maximum width.
export const transcriptWidth = 456;
export const transcriptLineCount = 7;
export type TranscriptRow = {
  lines: string[];
  focused: boolean;
  outgoing: boolean;
  sender: string;
  preview: string;
};

export function messageText(message: Message) {
  return (
    message.text || "[" + (message.media ?? "Media") + " · view in Telegram]"
  );
}

function senderLabel(message: Message) {
  return fitLine(message.outgoing ? "You" : message.sender, 132);
}

function attributed(message: Message) {
  return message.outgoing
    ? messageText(message)
    : `${senderLabel(message)}: ${messageText(message)}`;
}

export function transcriptLines(message: Message) {
  return wrap(attributed(message), transcriptWidth);
}

function transcriptRow(
  message: Message,
  lines: string[],
  focused: boolean,
): TranscriptRow {
  // The lens breaks on firmware widths. Let CSS wrap the same excerpt at
  // browser widths while retaining only line breaks authored in the message.
  const source = attributed(message).replace(/\r\n?/g, "\n");
  let offset = 0;
  const preview = lines
    .map((line, i) => {
      const hardBreak = i > 0 && source[offset] === "\n";
      offset += line.length + (hardBreak ? 1 : 0);
      return (hardBreak ? "\n" : "") + line;
    })
    .join("");
  return {
    lines,
    focused,
    outgoing: message.outgoing,
    sender: senderLabel(message),
    preview,
  };
}

export function transcriptWindow(messages: Message[], focus: number) {
  const message = messages[focus];
  const lines = transcriptLines(message);
  const fullyVisible = lines.length <= transcriptLineCount;
  const selected = transcriptRow(
    message,
    fullyVisible
      ? lines
      : clampLines(
          attributed(message),
          transcriptLineCount,
          transcriptWidth,
        ).split("\n"),
    true,
  );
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
    rows.set(index, transcriptRow(messages[index], excerpt, false));
    extra -= excerpt.length - 1;
  }
  return {
    fullyVisible,
    rows: [...rows].sort(([a], [b]) => a - b).map(([, row]) => row),
  };
}
