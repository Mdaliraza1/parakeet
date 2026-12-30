import { expect, test } from "vitest";
import { fitInside, moveBetween, openingBounds } from "../src/main/placement";

const main = { x: 0, y: 0, width: 1920, height: 1040 };
const left = { x: -1280, y: 100, width: 1280, height: 680 };
const size = { width: 400, height: 500 };

test("reopens where it was, on any monitor", () => {
  const saved = { x: -1000, y: 150, ...size };
  expect(openingBounds(saved, [main, left])).toEqual(saved);
});

test("comes back to the first monitor when its own is gone", () => {
  const { x, y } = openingBounds({ x: -1000, y: 150, ...size }, [main]);
  expect(x).toBeGreaterThan(0);
  expect(y).toBeGreaterThan(0);
});

test("a window hanging off the edge is pulled in", () => {
  expect(fitInside({ x: 1900, y: -50, ...size }, main)).toEqual({ x: 1520, y: 0, ...size });
});

test("moving to another monitor keeps the corner it was in", () => {
  const corner = { x: 1520, y: 540, ...size };
  const moved = moveBetween(corner, main, left);
  expect(moved).toEqual({ x: -400, y: 280, ...size });
  expect(moveBetween(moved, left, main)).toEqual(corner);
});

test("a window taller than the next monitor is shrunk to fit", () => {
  expect(moveBetween({ x: 0, y: 0, width: 400, height: 1000 }, main, left)).toEqual({
    x: -1280, y: 100, width: 400, height: 680,
  });
});
