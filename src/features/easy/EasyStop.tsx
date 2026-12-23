// Easy view → Stop and bill: tap the game, stop it, and the usual bill opens (same bill as the Floor).
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Receipt } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useCentre } from '../../app/centre';
import { Loading, Notice, useToast } from '../../components/ui';
import { command } from '../../lib/commands';
import { errorMessage } from '../../lib/errors';
import { clock, playedSeconds, useNow } from '../../lib/floor';
import { formatINR } from '../../lib/money';
import { BillSheet } from '../billing/BillSheet';
import { useFloorState } from '../floor/useFloor';
import { useWords } from './words';

export function EasyStop() {
  const { centre } = useCentre();
  const w = useWords();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const floor = useFloorState();
  const now = useNow();
  const [busy, setBusy] = useState<string | null>(null);
  const [bill, setBill] = useState<string | null>(null);
  // Stopping can't be undone, so ask once first.
  const [asking, setAsking] = useState<string | null>(null);
  const home = `/s/${centre.slug}`;

  if (floor.isPending) return <Loading rows={5} />;
  if (floor.error) return <Notice tone="bad">{errorMessage(floor.error)}</Notice>;
  const playing = floor.data.resources.filter((r) => r.session);

  async function stop(sessionId: string, tabId: string | null | undefined) {
    setAsking(null);
    setBusy(sessionId);
    try {
      const res = await command<{ tab_id: string }>('end_session', { p_centre: centre.id, p_session: sessionId });
      await qc.invalidateQueries({ queryKey: ['floor', centre.id] });
      const tab = res?.tab_id ?? tabId;
      if (tab) setBill(tab); else toast('Game ended (will sync)');
    } catch (e) { toast(errorMessage(e)); }
    finally { setBusy(null); }
  }

  return (
    <div className="ez">
      <div className="ez-top"><button type="button" className="btn" onClick={() => navigate(home)}><ArrowLeft size={22} /> {w.back}</button></div>
      <h1>{w.stop}</h1>
      {!playing.length && <p className="muted ez-empty">{w.nobodyPlaying}</p>}
      <div className="ez-list">{playing.map((r) => {
        const s = r.session!;
        const a = floor.data.activities.find((x) => x.id === r.activity_id);
        const played = playedSeconds(s, floor.snapshotAt, now);
        const left = s.planned_minutes ? s.planned_minutes * 60 - played : null;
        return (
          <section key={r.id} className="card ez-appt" data-testid="ez-playing">
            <div className="ez-row">
              <i className="ez-dot" style={{ background: a?.color }} aria-hidden />
              <span><b>{r.name}</b><small className="muted">{s.customer?.name ? `${s.customer.name} · ` : ''}{s.status === 'paused' ? w.paused : w.playingFor(clock(played))}</small></span>
              <span className="ez-right">{left !== null && <small className={left < 0 ? 'ez-bad' : 'muted'}>{left < 0 ? w.overBy(clock(-left)) : w.left(clock(left))}</small>}
                {s.cost_paise != null && <b className="num">{formatINR(s.cost_paise)}</b>}</span>
            </div>
            {asking === s.id ? (
              <div className="ez-confirm" role="group" aria-label={w.sure(r.name)} data-testid="ez-confirm">
                <b>{w.sure(r.name)}</b>
                <small className="muted">{w.sureSub}</small>
                <button type="button" className="btn primary block ez-go" disabled={!!busy} onClick={() => void stop(s.id, s.tab_id)} data-testid="ez-yes">{w.yesStop}</button>
                <button type="button" className="btn block ez-go" onClick={() => setAsking(null)} data-testid="ez-no">{w.noBack}</button>
              </div>
            ) : (
              <button type="button" className="btn primary block ez-go" disabled={!!busy} onClick={() => setAsking(s.id)} data-testid="ez-stop-go">
                <Receipt size={22} /> {busy === s.id ? w.stopping : w.stopIt(r.name)}</button>
            )}
          </section>);
      })}</div>
      {bill && <BillSheet tabId={bill} onClose={() => { setBill(null); void qc.invalidateQueries({ queryKey: ['floor', centre.id] }); }} />}
    </div>
  );
}
