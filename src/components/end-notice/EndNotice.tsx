// Plan-end banner and popup. Shared and wordless: the app passes every word and date in.
// Copy this folder as it is into XS Salon or XS Arena; only the words file is per app.
import { CreditCard } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { NavLink } from 'react-router';
import './end-notice.css';

import { LangSwitch, type SwitchLang } from './LangSwitch';

/** Banner: first line bold (English), second line (Malayalam). The app passes every word. */
export type BannerWords = { lines: { lang: string; text: string }[]; tone: 'info' | 'warn' | 'bad'; action?: { label: string; href: string } };
/** One language's words for the popup. */
export type PopupLangWords = { title: string; lines: ReactNode[]; primary: string; secondary?: string };
export type PopupWords = Record<SwitchLang, PopupLangWords>;

/** Small banner in the page flow: it never covers the tab bar, XS AI or a save button. */
export function EndNoticeBanner({ words }: { words: BannerWords }) {
  return (
    <div className={`end-banner ${words.tone}`} role="status" data-testid="end-banner">
      <span className="end-banner-text">
        {words.lines.map((l, i) => <span key={l.lang} lang={l.lang} className={i === 0 ? 'first' : 'second'}>{l.text}</span>)}
      </span>
      {words.action && <NavLink className="end-banner-pay" to={words.action.href}><CreditCard size={18} aria-hidden /> {words.action.label}</NavLink>}
    </div>
  );
}

const readSeen = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const writeSeen = (key: string, day: string) => { try { localStorage.setItem(key, day); } catch { /* private mode */ } };

// The last field someone typed in. React keeps a field's default in step with what is typed,
// so "changed from its default" can't be read from the page; this remembers it instead.
let lastTyped: WeakRef<Element> | null = null;
if (typeof document !== 'undefined') {
  document.addEventListener('input', (e) => { if (e.target instanceof Element) lastTyped = new WeakRef(e.target); }, true);
}
/** A sheet or dialog is open, someone is in a field, or a form has something typed in it. */
function busy(): boolean {
  if (document.querySelector('.overlay, [role="dialog"]:not(.end-dialog), [role="alertdialog"]:not(.end-dialog)')) return true;
  const a = document.activeElement;
  if (a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement || a instanceof HTMLSelectElement) return true;
  // A sheet that just closed still has its history entry for a moment; wait until it is gone,
  // or its clean-up "Back" would close this popup.
  if ((window.history.state as { xsSheet?: boolean } | null)?.xsSheet) return true;
  const t = lastTyped?.deref();
  return !!(t && t.isConnected && (t as HTMLInputElement).value);
}

/**
 * Shows once per `day` (the server's India date) for `seenKey`, never over an open sheet or a
 * half-filled form. Closed with one tap, phone Back or Escape. `onPrimary` runs after it closes.
 */
export function EndNoticePopup({ show, seenKey, day, words, lang, onLang, onPrimary }:
  { show: boolean; seenKey: string; day: string | null | undefined; words: PopupWords; lang: SwitchLang; onLang: (l: SwitchLang) => void; onPrimary?: () => void }) {
  const [open, setOpen] = useState(false);
  const pushed = useRef(false);
  const primary = useRef(false);
  const due = show && !!day && readSeen(seenKey) !== day;

  useEffect(() => {
    if (!due || open) return;
    const tryOpen = () => {
      if (busy()) return false;
      writeSeen(seenKey, day!);
      setOpen(true);
      return true;
    };
    if (tryOpen()) return;
    const t = window.setInterval(() => { if (tryOpen()) window.clearInterval(t); }, 1000);
    return () => window.clearInterval(t);
  }, [due, open, seenKey, day]);

  // Callers pass a new onPrimary on every render; keep the latest in a ref so the history entry
  // below is pushed once per opening, not once per render.
  const onPrimaryRef = useRef(onPrimary);
  useEffect(() => { onPrimaryRef.current = onPrimary; }, [onPrimary]);
  const finish = useCallback(() => {
    pushed.current = false;
    setOpen(false);
    if (primary.current) { primary.current = false; onPrimaryRef.current?.(); }
  }, []);

  const close = useCallback((isPrimary = false) => {
    primary.current = isPrimary;
    const marked = !!(window.history.state as { xsEndNotice?: boolean } | null)?.xsEndNotice;
    if (pushed.current && marked) { window.history.back(); return; }   // popstate finishes
    finish();
  }, [finish]);

  useEffect(() => {
    if (!open) return;
    try { window.history.pushState({ ...(window.history.state ?? {}), xsSheet: undefined, xsEndNotice: true }, ''); pushed.current = true; } catch { /* ignore */ }
    const onPop = () => { if (!(window.history.state as { xsEndNotice?: boolean } | null)?.xsEndNotice) finish(); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('popstate', onPop);
    document.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('popstate', onPop); document.removeEventListener('keydown', onKey); };
  }, [open, close, finish]);

  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (open) first.current?.focus({ preventScroll: true }); }, [open]);

  if (!open) return null;
  const w = words[lang];
  // Three parts: language switch (fixed), text (the only part that scrolls), buttons (fixed).
  return createPortal(
    <div className="end-overlay">
      <div className="end-backdrop" onClick={() => close()} aria-hidden />
      <div className="end-dialog" role="alertdialog" aria-modal="true" aria-labelledby="end-title" lang={lang}>
        <div className="end-head"><LangSwitch lang={lang} onChange={onLang} /></div>
        <div className="end-body" data-testid="end-body">
          <h2 id="end-title">{w.title}</h2>
          {w.lines.map((l, j) => <p key={j}>{l}</p>)}
        </div>
        <div className="end-actions">
          <button ref={first} className="btn primary" onClick={() => close(!!w.secondary)}>{w.primary}</button>
          {w.secondary && <button className="btn" onClick={() => close()}>{w.secondary}</button>}
        </div>
      </div>
    </div>,
    document.body);
}
