import {
  CreateStartUpPageContainer,
  ImageContainerProperty,
  ImageRawDataUpdate,
  ImageRawDataUpdateResult,
  ListContainerProperty,
  ListItemContainerProperty,
  MenuContainerProperty,
  MenuItemProperty,
  RebuildPageContainer,
  TextContainerProperty,
  TextContainerUpgrade,
  type EvenAppBridge,
} from "@evenrealities/even_hub_sdk";
import { getTextWidth } from "@evenrealities/pretext";
import {
  bubbleFill,
  bubbleRadius,
  encodeBubbleFill,
  type BubbleBounds,
} from "./bubble-fill.js";
import type { Frame } from "./controller.js";
import { clampLines, fitLine, fitWithSuffix } from "./text.js";

function text(
  id: number,
  name: string,
  x: number,
  y: number,
  w: number,
  h: number,
  content: string,
  color: number,
  options: Partial<TextContainerProperty> = {},
) {
  return new TextContainerProperty({
    containerID: id,
    containerName: name,
    xPosition: x,
    yPosition: y,
    width: w,
    height: h,
    content: content || " ",
    textColor: color,
    ...options,
  });
}

export function page(frame: Frame) {
  return displayPage(frame).layout;
}

function displayPage(frame: Frame) {
  const transcript = frame.transcript;
  const outgoing: BubbleBounds[] = [];
  const y = frame.context ? 82 : 51;
  const height = 245 - y;
  const badge = displayBadge(frame);
  const badgeWidth = frame.split?.summary || badge.startsWith("AI ") ? 180 : 106;
  const badgeX = 565 - badgeWidth;
  const titleX = transcript ? 12 : 46;
  const titleWidth = (badge ? badgeX - 8 : 564) - titleX;
  const [primary, hints] = displayFooter(frame);
  const actionWidth = transcript ? 140 : 211;
  const hintsX = 12 + actionWidth + 1;
  const textObject = [
    ...(!frame.native?.length
      ? [text(10, "gestures", 0, 0, 576, 288, " ", 0, { isEventCapture: 1 })]
      : []),
    text(
      1,
      "title",
      titleX,
      10,
      titleWidth,
      34,
      displayTitle(frame, titleWidth - 5),
      4,
    ),
    ...(badge
      ? [
          text(2, "badge", badgeX, 10, badgeWidth, 35, fitLine(badge, badgeWidth - 11), 3, {
            paddingLength: 2,
            borderWidth: 1,
            borderRadius: 5,
            borderColor: 4,
          }),
        ]
      : []),
    text(
      3,
      "footer",
      12,
      253,
      hints ? actionWidth : 552,
      35,
      fitLine(primary, hints ? actionWidth - 5 : 548),
      frame.icon === "send" || frame.compose || transcript ? 4 : 2,
    ),
    ...(hints
      ? [text(11, "hints", hintsX, 253, 564 - hintsX, 35, fitLine(hints, 560 - hintsX), 3)]
      : []),
  ];
  if (frame.context && !transcript) {
    textObject.push(
      text(5, "context", 12, 46, 552, 33, fitLine(frame.context, 540), 2),
    );
  }
  let listObject: ListContainerProperty[] = [];
  if (frame.native?.length) {
    listObject = [
      new ListContainerProperty({
        containerID: 6,
        containerName: "picker",
        xPosition: 12,
        yPosition: y,
        width: 552,
        height,
        isEventCapture: 1,
        itemContainer: new ListItemContainerProperty({
          itemName: frame.native,
          itemCount: frame.native.length,
          itemWidth: 532,
          isItemSelectBorderEn: 1,
        }),
      }),
    ];
  } else if (transcript) {
    // Seven 27px firmware lines plus three bubble edges and two gaps fit
    // above the isolated footer at y=253. The outside gutters hold focus.
    const lineHeight = 27;
    // Keep the uniform inset at 2px so all seven firmware lines fit.
    const paddingLength = 0;
    const borderWidth = 2;
    const inset = paddingLength + borderWidth;
    let top = 45;
    let focus: TextContainerProperty | undefined;
    transcript.forEach((row, index) => {
      const height = row.lines.length * lineHeight + inset * 2;
      // SDK padding is uniform; add one invisible glyph for horizontal breathing
      // room without paying for extra padding on every vertical line budget.
      const padded = row.lines.map((line) => "\u00a0" + line);
      const width = Math.ceil(Math.max(...padded.map(getTextWidth))) + inset * 2 + 6;
      const x = row.outgoing ? 546 - width : 36;
      if (row.outgoing) outgoing.push({ x, y: top, width, height });
      textObject.push(
        text(
          12 + index,
          `transcript${index}`,
          x,
          top,
          width,
          height,
          padded.join("\n"),
          row.focused ? 4 : 3,
          { paddingLength, borderWidth, borderRadius: bubbleRadius, borderColor: row.outgoing ? 4 : 7 },
        ),
      );
      if (row.focused) {
        focus = text(15, "focus", row.outgoing ? 550 : 12, top + inset, 24,
          lineHeight, row.outgoing ? "◀" : "▶", 4);
      }
      top += height + 2;
    });
    if (focus) textObject.push(focus);
  } else if (frame.split) {
    const split = frame.split;
    const rail = split.rows.map((label, index) =>
      (split.index === index ? "▶ " : "     ") + fitLine(label, 188),
    );
    textObject.push(
      text(6, "rail", 12, y + 8, 224, height - 8, rail.join("\n"), 4),
      text(
        9,
        "preview",
        248,
        y,
        316,
        height,
        fitLine(split.heading, 286),
        3,
        { paddingLength: 8, borderWidth: 1, borderRadius: 8, borderColor: 7 },
      ),
      text(
        8,
        "excerpt",
        258,
        y + 45,
        292,
        height - 51,
        clampLines(split.detail, frame.context ? 3 : 4, 286),
        4,
      ),
    );
  } else {
    textObject.push(
      text(6, "body", 12, y, 552, height, frame.body, 4, {
        ...(frame.icon === "send" || frame.compose
          ? {
              paddingLength: 8,
              borderWidth: 1,
              borderRadius: 8,
              borderColor: 10,
            }
          : {}),
      }),
    );
  }
  // The transcript uses the image slots for dim backdrops, not the section icon.
  const tiles = bubbleFill(outgoing);
  if (tiles.length) {
    // SDK stacking is all-or-nothing. Keep native glyphs above each tile.
    for (const box of textObject) box.zOrderIndex = 4 + box.containerID!;
  }
  const imageObject = transcript ? tiles.map(({ image }) => image) : [
    new ImageContainerProperty({
      containerID: 4,
      containerName: "sectionIcon",
      xPosition: 12,
      yPosition: 11,
      width: 24,
      height: 24,
    }),
  ];
  const menuObject = frame.shortcuts?.length
    ? new MenuContainerProperty({
        menuItems: frame.shortcuts.map(
          (item) =>
            new MenuItemProperty({ itemID: item.id, itemName: item.label }),
        ),
      })
    : undefined;
  const layout = {
    containerTotalNum:
      textObject.length + listObject.length + imageObject.length,
    textObject,
    listObject,
    imageObject,
    menuObject,
  };
  return { layout, tiles };
}

export function displayBadge(frame: Frame) {
  return [frame.badge, frame.split?.summary].filter(Boolean).join(" · ");
}

function displayTitle(frame: Frame, width: number) {
  return frame.transcript && frame.context
    ? fitWithSuffix("", frame.title, " · " + frame.context, width)
    : fitLine(frame.title, width);
}

export function displayFooter(frame: Frame) {
  const parts = frame.footer
    .split(/ {3,}| · (?=Hold {2})/)
    .map((part) => part.trim().replace(/ {2,}/, ": "));
  if (((frame.icon === "send" || frame.compose) && !frame.split) || frame.transcript) {
    const tap = parts.findIndex((part) => part.startsWith("Tap: "));
    if (tap >= 0) {
      const [primary] = parts.splice(tap, 1);
      return [primary, parts.join("  ·  ")] as const;
    }
  }
  return [parts.join("  ·  "), ""] as const;
}

export class GlassesDisplay {
  private shown?: Frame;
  private previous?: ReturnType<typeof page>;
  private icons = new Map<string, number[]>();
  constructor(private bridge: EvenAppBridge) {}
  get visibleFrame() {
    return this.shown;
  }

  async start(frame: Frame) {
    const { layout, tiles } = displayPage(frame);
    const result = await this.bridge.createStartUpPageContainer(
      new CreateStartUpPageContainer(layout),
    );
    if (result !== 0) throw new Error("Display refused startup.");
    this.previous = layout;
    await this.showBubbleFill(tiles);
  }

  async render(frame: Frame) {
    const { layout, tiles } = displayPage(frame);
    const previous = this.previous;
    const signature = (value: typeof layout) =>
      JSON.stringify([
        value.textObject.map(({ content, textColor, ...box }) => box),
        value.listObject,
        value.imageObject,
        value.menuObject,
      ]);
    const rebuild = !previous || signature(previous) !== signature(layout);
    if (rebuild) {
      if (
        !(await this.bridge.rebuildPageContainer(
          new RebuildPageContainer(layout),
        ))
      )
        throw new Error("Glasses layout update failed.");
    } else {
      for (let i = 0; i < layout.textObject.length; i++) {
        const box = layout.textObject[i];
        const old = previous.textObject[i];
        if (old.content === box.content && old.textColor === box.textColor)
          continue;
        const updated = await this.bridge.textContainerUpgrade(
          new TextContainerUpgrade({
            containerID: box.containerID,
            containerName: box.containerName,
            content: box.content,
            textColor: box.textColor,
          }),
        );
        if (!updated) throw new Error("Glasses text update failed.");
      }
    }
    const updateIcon = rebuild || this.shown?.icon !== frame.icon;
    this.previous = layout;
    this.shown = frame;
    if (frame.transcript) {
      if (rebuild) await this.showBubbleFill(tiles);
    } else if (updateIcon) await this.showIcon(frame.icon);
  }

  private async showBubbleFill(tiles: ReturnType<typeof bubbleFill>) {
    try {
      for (const tile of tiles) {
        const { containerID, containerName } = tile.image;
        // The SDK serializes and paces image uploads; never send concurrently.
        const result = await this.bridge.updateImageRawData(
          new ImageRawDataUpdate({
            containerID,
            containerName,
            imageData: encodeBubbleFill(tile),
          }),
        );
        if (result !== ImageRawDataUpdateResult.success) throw new Error(result);
      }
    } catch (error) {
      // Native text, outlines and gestures still work if an image cannot load.
      console.warn("Outgoing bubble fill unavailable:", error);
    }
  }

  private async showIcon(name: string) {
    try {
      if (!this.icons.has(name)) {
        const response = await fetch("./g2/icons/" + name + ".png");
        if (!response.ok) return;
        this.icons.set(
          name,
          Array.from(new Uint8Array(await response.arrayBuffer())),
        );
      }
      await this.bridge.updateImageRawData(
        new ImageRawDataUpdate({
          containerID: 4,
          containerName: "sectionIcon",
          imageData: this.icons.get(name),
        }),
      );
    } catch {
      // The label and action remain available if an optional image cannot load.
    }
  }
}
