import { useSyncExternalStore } from 'react';

/** How the app looks on this phone or computer: Easy (big, one question at a time) or Full. */
export type View = 'easy' | 'full';
export type AppLang = 'en' | 'ml';

function pref<T extends string>(key: string, values: readonly T[]) {
  const listeners = new Set<() => void>();
  let value = values[0];
  try { const v = localStorage.getItem(key) as T; if (values.includes(v)) value = v; } catch { /* private mode */ }
  const set = (v: T) => {
    value = v;
    try { localStorage.setItem(key, v); } catch { /* applies for this visit */ }
    listeners.forEach((l) => l());
  };
  return () => [useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, () => value), set] as const;
}

export const useView = pref<View>('xs-view', ['easy', 'full']);
export const useLang = pref<AppLang>('xs-lang', ['en', 'ml']);
