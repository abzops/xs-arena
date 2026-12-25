// Big, plain pieces for Easy view: one question on the screen at a time (from XS Salon).
import { ArrowLeft } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { useLang } from '../../lib/lang';
import { useWords } from './words';

export function Step({ n, of, title, onBack, children, foot }: { n: number; of: number; title: string; onBack: () => void; children: ReactNode; foot?: ReactNode }) {
  const w = useWords();
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => { window.scrollTo(0, 0); head.current?.focus({ preventScroll: true }); }, [n]);
  return (
    <div className={`ez${foot ? ' has-foot' : ''}`}>
      <div className="ez-top">
        <button type="button" className="btn" onClick={onBack}><ArrowLeft size={22} /> {w.back}</button>
        <span className="muted">{w.step(n, of)}</span>
      </div>
      <h1 ref={head} tabIndex={-1}>{title}</h1>
      {children}
      {foot && <div className="ez-foot">{foot}</div>}
    </div>
  );
}

export function LangSwitch() {
  const [lang, setLang] = useLang();
  return (
    <div className="ez-lang" role="group" aria-label="Language">
      <button type="button" aria-pressed={lang === 'en'} onClick={() => setLang('en')}>English</button>
      <button type="button" lang="ml" aria-pressed={lang === 'ml'} onClick={() => setLang('ml')}>മലയാളം</button>
    </div>
  );
}
