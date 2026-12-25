// One app language (Abhinand, 24 Dec): English unless someone chose Malayalam.
import { beforeEach, describe, expect, it } from 'vitest';

const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); },
};
(globalThis as { window?: unknown }).window ??= { dispatchEvent: () => true };
const { DEFAULT_LANG, getLang, setLang } = await import('./lang');

describe('app language', () => {
  beforeEach(() => store.clear());
  it('starts in English when nobody chose', () => { expect(DEFAULT_LANG).toBe('en'); expect(getLang()).toBe('en'); });
  it('a choice in the app wins', () => { store.set('xs-lang', 'ml'); store.set('xs-ai-lang', 'en-IN'); expect(getLang()).toBe('ml'); });
  it('Malayalam chosen earlier in XS AI is kept', () => { store.set('xs-ai-lang', 'ml-IN'); expect(getLang()).toBe('ml'); });
  it('Malayalam chosen earlier in the guide is kept', () => { store.set('xs-guide-lang', 'ml'); expect(getLang()).toBe('ml'); });
  it('setting it saves one choice for the whole app', () => { setLang('ml'); expect(store.get('xs-lang')).toBe('ml'); expect(getLang()).toBe('ml'); });
});
