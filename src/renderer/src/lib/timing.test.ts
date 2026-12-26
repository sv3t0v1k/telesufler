import { expect, it } from 'vitest';
import { formatRemaining, scrollSpeed } from './timing';

it('keeps 300 words at 20 wpm on screen for 900 seconds across layouts', () => {
  expect(scrollSpeed(9000, 300, 20)).toBe(10);
  expect(scrollSpeed(4500, 300, 20)).toBe(5);
  expect(scrollSpeed(4500, 300, 120)).toBe(30);
});

it('does not move for an empty document or zero distance', () => {
  expect(scrollSpeed(800, 0, 120)).toBe(0);
  expect(scrollSpeed(0, 10, 120)).toBe(0);
});

it.each([
  [0, '0:00'],
  [0.2, '0:01'],
  [49, '0:49'],
  [59.1, '1:00'],
  [60.00000000001, '1:00'],
  [61, '1:01'],
] as const)('formats %s seconds with a single rounding step', (seconds, want) => {
  expect(formatRemaining(seconds)).toBe(want);
});
