// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { getApi } from '../api';

describe('getApi() fallback', () => {
  it('returns object with required methods', () => {
    const api = getApi();
    expect(typeof api.getState).toBe('function');
    expect(typeof api.patchState).toBe('function');
    expect(typeof api.onState).toBe('function');
    expect(typeof api.listDisplays).toBe('function');
    expect(typeof api.openPrompter).toBe('function');
    expect(typeof api.closePrompter).toBe('function');
    expect(typeof api.importText).toBe('function');
    expect(typeof api.reportScroll).toBe('function');
    expect(typeof api.getWindowKind).toBe('function');
    expect(typeof api.onPrompterViewport).toBe('function');
  });

  it('returns a promise for getState', async () => {
    const api = getApi();
    const state = await api.getState();
    expect(state).toHaveProperty('text');
    expect(state).toHaveProperty('settings');
    expect(state).toHaveProperty('playing');
  });
});
