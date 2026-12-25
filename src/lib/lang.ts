// The app's one language setting (Abhinand, 24 Dec 2026, xs-standard 3b): English unless someone
// chose Malayalam; everything follows it, never both at once. Settings → Language, Easy view, the
// plan-end popup, the Plan page, the guide and XS AI all change this same setting.
// From XS Gym's src/lib/lang.ts (561869b); Arena's earlier per-screen choices are carried over once.
import { useCallback, useSyncExternalStore } from 'react';

export type Lang = 'en' | 'ml';

/** Starting language when nobody chose one. This is the only place to change it. */
export const DEFAULT_LANG: Lang = 'en';

const KEY = 'xs-lang';              // same name XS Salon and XS Gym use (Easy view already saved here)
const AI_KEY = 'xs-ai-lang';        // Arena's XS AI saved 'en-IN' / 'ml-IN' (its default was English)
const GUIDE_KEY = 'xs-guide-lang';  // Arena's guide saved 'en' / 'ml'
const EVENT = 'xs-lang-change';

const read = (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } };
const asLang = (v: string | null): Lang | null => (v === 'en' || v === 'en-IN' ? 'en' : v === 'ml' || v === 'ml-IN' ? 'ml' : null);

/** A saved app choice wins; else a choice made earlier in XS AI or the guide; else English. */
export function getLang(): Lang { return asLang(read(KEY)) ?? asLang(read(AI_KEY)) ?? asLang(read(GUIDE_KEY)) ?? DEFAULT_LANG; }

export function setLang(l: Lang) {
  try { localStorage.setItem(KEY, l); } catch { /* storage blocked */ }
  window.dispatchEvent(new CustomEvent(EVENT, { detail: l }));
}

function subscribe(on: () => void) {
  window.addEventListener(EVENT, on);
  window.addEventListener('storage', on);   // another tab changed it
  return () => { window.removeEventListener(EVENT, on); window.removeEventListener('storage', on); };
}

/** Current language; every screen reads the same store, so all switch together (none can miss a change). */
export function useLang(): [Lang, (l: Lang) => void] {
  const lang = useSyncExternalStore(subscribe, getLang, () => DEFAULT_LANG);
  const change = useCallback((l: Lang) => setLang(l), []);
  return [lang, change];
}
