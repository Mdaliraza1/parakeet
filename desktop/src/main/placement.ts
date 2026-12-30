import type { Bounds } from "../shared/types";

export const MIN_SIZE = { width: 340, height: 260 };
const DEFAULT_SIZE = { width: 460, height: 640 };
const MARGIN = 24;

function overlap(a: Bounds, b: Bounds) {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return Math.max(0, width) * Math.max(0, height);
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

/** Fit a window completely inside one monitor's work area. */
export function fitInside(bounds: Bounds, area: Bounds): Bounds {
  const width = Math.min(Math.max(bounds.width, MIN_SIZE.width), area.width);
  const height = Math.min(Math.max(bounds.height, MIN_SIZE.height), area.height);
  return {
    x: Math.round(clamp(bounds.x, area.x, area.x + area.width - width)),
    y: Math.round(clamp(bounds.y, area.y, area.y + area.height - height)),
    width: Math.round(width),
    height: Math.round(height),
  };
}

/** Where to open: the saved place if a monitor still shows it, otherwise the first one's corner. */
export function openingBounds(saved: Bounds | null, areas: Bounds[]): Bounds {
  if (saved) {
    const best = areas.reduce((a, b) => (overlap(saved, b) > overlap(saved, a) ? b : a));
    if (overlap(saved, best) > 0) return fitInside(saved, best);
  }
  const [area] = areas;
  const x = area.x + area.width - DEFAULT_SIZE.width - MARGIN;
  return fitInside({ ...DEFAULT_SIZE, x, y: area.y + MARGIN }, area);
}

/** Move to another monitor, keeping the size and the relative position. */
export function moveBetween(bounds: Bounds, from: Bounds, to: Bounds): Bounds {
  const along = (at: number, size: number, start: number, length: number) =>
    length > size ? clamp((at - start) / (length - size), 0, 1) : 0;
  const x = along(bounds.x, bounds.width, from.x, from.width);
  const y = along(bounds.y, bounds.height, from.y, from.height);
  return fitInside(
    {
      ...bounds,
      x: to.x + x * Math.max(0, to.width - bounds.width),
      y: to.y + y * Math.max(0, to.height - bounds.height),
    },
    to,
  );
}
