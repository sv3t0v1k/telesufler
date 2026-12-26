import { it, expect } from 'vitest';
import { midiSignal, wheelSteps } from './controls';

it('filters MIDI clocks, releases, zero velocity and malformed messages', () => {
  for (const data of [[248], [128, 60, 127], [144, 60, 0], [144, 65], [176, 12, 128]]) {
    expect(midiSignal(new Uint8Array(data))).toBeNull();
  }
});
it('keeps MIDI channels distinct and supports CC zero for continuous knobs', () => {
  expect(midiSignal(new Uint8Array([145, 60, 90]))).toEqual({ id: 'Note 60 · 2', value: 90 });
  expect(midiSignal(new Uint8Array([176, 7, 0]))).toEqual({ id: 'CC 7 · 1', value: 0 });
});
it('accumulates fractional trackpad steps, with a bound on bursts', () => {
  expect(wheelSteps(0, -12)).toEqual({ steps: 0, remainder: 12 });
  expect(wheelSteps(12, -10)).toEqual({ steps: 1, remainder: 2 });
  expect(wheelSteps(0, 2000).steps).toBe(-10);
});
