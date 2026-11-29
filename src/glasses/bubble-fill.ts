import { ImageContainerProperty } from "@evenrealities/even_hub_sdk";

export const bubbleRadius = 8;
export type BubbleBounds = { x: number; y: number; width: number; height: number };

const minSize = 20;
const maxWidth = 288;
const maxHeight = 144;

type Tile = {
  image: ImageContainerProperty;
  bounds: BubbleBounds;
  bubbles: readonly BubbleBounds[];
};

// Image containers are 20–288px wide and 20–144px tall. All outgoing
// bubbles share the same right anchor. Split their envelope into up to
// two horizontal bands and up to two tiles per band, without scaling.
export function bubbleFill(bubbles: readonly BubbleBounds[]): Tile[] {
  if (!bubbles.length) return [];
  const right = bubbles[0].x + bubbles[0].width;
  const top = bubbles[0].y;
  const bottom = Math.max(...bubbles.map((box) => box.y + box.height));
  const tiles: Tile[] = [];
  for (let y = top; y < bottom;) {
    const remaining = bottom - y;
    const height = remaining > maxHeight ? Math.min(maxHeight, remaining - minSize) : remaining;
    const band = bubbles.filter((box) => box.y < y + height && box.y + box.height > y);
    const left = Math.min(right - minSize, ...band.map((box) => box.x));
    for (let edge = right; band.length && edge > left;) {
      const remaining = edge - left;
      const width = remaining > maxWidth ? Math.min(maxWidth, remaining - minSize) : remaining;
      const x = edge - width;
      const index = tiles.length;
      tiles.push({
        image: new ImageContainerProperty({
          containerID: 20 + index,
          containerName: `bubbleFill${index}`,
          xPosition: x,
          yPosition: y,
          width,
          height,
          zOrderIndex: index,
        }),
        bounds: { x, y, width, height },
        bubbles: band,
      });
      edge = x;
    }
    y += height;
  }
  return tiles;
}

export function encodeBubbleFill({ bounds, bubbles }: Tile) {
  const canvas = document.createElement("canvas");
  canvas.width = bounds.width;
  canvas.height = bounds.height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("No canvas for bubble fill");
  // Dim gray glows under bright native glyphs. The untouched pixels are
  // transparent black, including the gutters and gaps between bubbles.
  context.fillStyle = "#111";
  for (const box of bubbles) {
    context.beginPath();
    // Draw the full shape at its original coordinates so a tile boundary
    // clips the same shape instead of rounding the edge of each tile.
    context.roundRect(
      box.x - bounds.x + 1, box.y - bounds.y + 1,
      box.width - 2, box.height - 2, bubbleRadius - 1,
    );
    context.fill();
  }
  const png = canvas.toDataURL("image/png");
  return Array.from(atob(png.slice("data:image/png;base64,".length)), (byte) => byte.charCodeAt(0));
}
