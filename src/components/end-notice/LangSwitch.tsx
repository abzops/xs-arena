// മലയാളം / English switch, the same look as in XS AI. Shared: no app words.
import './end-notice.css';

export type SwitchLang = 'en' | 'ml';

export function LangSwitch({ lang, onChange, className = '' }: { lang: SwitchLang; onChange: (l: SwitchLang) => void; className?: string }) {
  return (
    <div className={`lang-switch ${className}`} role="group" aria-label="Language / ഭാഷ">
      <button type="button" lang="ml" aria-pressed={lang === 'ml'} onClick={() => onChange('ml')}>മലയാളം</button>
      <button type="button" lang="en" aria-pressed={lang === 'en'} onClick={() => onChange('en')}>English</button>
    </div>
  );
}
