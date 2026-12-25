// Easy view → Start a game: which game → which table → how long → who. One question at a time.
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CirclePlay } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useLinkValues } from '../../lib/linkOnce';
import { useCentre } from '../../app/centre';
import { Loading, Notice, useToast } from '../../components/ui';
import { command } from '../../lib/commands';
import { errorMessage } from '../../lib/errors';
import { minutesLabel, priceSummary, uid, type Activity, type Resource } from '../../lib/floor';
import { useKnownCustomer } from '../billing/BillSheet';
import { useFloorState } from '../floor/useFloor';
import { Step } from './parts';
import { useWords } from './words';

export function EasyStart() {
  const { centre } = useCentre();
  const w = useWords();
  const navigate = useNavigate();
  const floor = useFloorState();
  const home = `/s/${centre.slug}`;
  const [activityId, setActivityId] = useState<string | null>(null);
  const [resourceId, setResourceId] = useState<string | null>(null);
  const [preset, setPresetTable] = useState<string | null>(null);
  // "What is free" → ?r=<table>: used once and gone from the address before the step opens
  const linking = useLinkValues(['r'], (v) => { if (v.r) { setPresetTable(v.r); setResourceId(v.r); } });
  const [time, setTime] = useState<number | null | undefined>(undefined);

  if (floor.isPending || linking) return <Loading rows={5} />;
  if (floor.error) return <Notice tone="bad">{errorMessage(floor.error)}</Notice>;
  const data = floor.data;
  const free = data.resources.filter((r) => r.status === 'active' && !r.session);
  const games = data.activities.filter((a) => a.active && data.resources.some((r) => r.activity_id === a.id && r.status === 'active'));
  const r = data.resources.find((x) => x.id === resourceId) ?? null;
  const a = r ? data.activities.find((x) => x.id === r.activity_id) ?? null : games.find((g) => g.id === activityId) ?? null;
  // with only one game, skip "which game?"
  const pickedGame = a ?? (games.length === 1 ? games[0] : null);
  const steps = games.length > 1 ? 4 : 3;
  const n = (k: number) => (games.length > 1 ? k : k - 1);

  if (!pickedGame) {
    return (
      <Step n={1} of={steps} title={w.whichGame} onBack={() => navigate(home)}>
        {!games.length && <p className="muted">{w.nothingSetUp}</p>}
        <div className="ez-list">{games.map((g) => {
          const nFree = free.filter((x) => x.activity_id === g.id).length;
          return (
            <button key={g.id} type="button" className="ez-row" onClick={() => setActivityId(g.id)} data-testid="ez-game">
              <i className="ez-dot" style={{ background: g.color }} aria-hidden />
              <span><b>{g.name}</b><small className="muted">{priceSummary(g.rate_card)}</small></span>
              <b className={nFree ? 'ez-ok' : 'muted'}>{w.freeCount(nFree)}</b>
            </button>);
        })}</div>
      </Step>
    );
  }
  if (!r || r.session) {
    const list = free.filter((x) => x.activity_id === pickedGame.id);
    return (
      <Step n={n(2)} of={steps} title={w.whichTable} onBack={() => (games.length > 1 ? (setActivityId(null), setResourceId(null)) : navigate(home))}>
        {!list.length && <p className="muted">{w.allBusy}</p>}
        <div className="ez-people">{list.map((x) => (
          <button key={x.id} type="button" className="ez-row" onClick={() => setResourceId(x.id)} data-testid="ez-table">
            <i className="ez-dot" style={{ background: pickedGame.color }} aria-hidden /><b>{x.name}</b>
          </button>))}</div>
      </Step>
    );
  }
  const rc = pickedGame.rate_card;
  const slot = rc?.billing_mode === 'per_slot';
  if (time === undefined) {
    const times = slot ? [1, 2, 3, 4].map((k) => k * rc!.slot_minutes) : [30, 60, 90, 120];
    return (
      <Step n={n(3)} of={steps} title={w.howLong} onBack={() => (preset ? navigate(-1) : setResourceId(null))}>
        <p className="muted">{r.name} · {priceSummary(rc)}</p>
        <div className="ez-times">{times.map((m) => (
          <button key={m} type="button" onClick={() => setTime(m)} data-testid="ez-time">{minutesLabel(m)}</button>))}</div>
        {!slot && <button type="button" className="btn block" onClick={() => setTime(null)} data-testid="ez-nolimit">{w.noLimit}</button>}
      </Step>
    );
  }
  return <WhoStep n={n(4)} of={steps} r={r} a={pickedGame} time={time} onBack={() => setTime(undefined)} />;
}

function WhoStep({ n, of, r, a, time, onBack }: { n: number; of: number; r: Resource; a: Activity; time: number | null; onBack: () => void }) {
  const { centre } = useCentre();
  const w = useWords();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const slot = a.rate_card?.billing_mode === 'per_slot';
  const [players, setPlayers] = useState(Math.min(r.capacity, slot ? 1 : 2));
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const known = useKnownCustomer(phone);
  const phoneOk = phone.replace(/\D/g, '').length >= 10;
  const missing = centre.require_customer && (!phoneOk || !(known?.full_name || name.trim()));
  const start = useMutation({
    mutationFn: () => command<{ session_id: string }>('start_session', {
      p_centre: centre.id, p_session: uid(), p_resource: r.id, p_players: players, p_planned_minutes: time,
      p_phone: phoneOk ? phone : null, p_name: name.trim() || known?.full_name || null, p_tab: null, p_source: 'walk_in', p_waitlist: null,
    }),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['floor', centre.id] }); toast(w.started(r.name)); navigate(`/s/${centre.slug}`); },
  });
  return (
    <Step n={n} of={of} title={w.who} onBack={onBack}
      foot={<button className="btn primary block ez-go" disabled={start.isPending || !!missing} onClick={() => start.mutate()} data-testid="ez-go">
        <CirclePlay size={24} /> {w.startIt(time ? minutesLabel(time) : w.timer)}</button>}>
      <p className="muted">{r.name} · {a.name}</p>
      <label className="field"><span>{w.phone}</span>
        <input className="input" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="off" data-testid="ez-phone" />
        <small className="muted">{known ? known.full_name : centre.require_customer ? w.needed : w.optional}</small></label>
      {!known && <label className="field"><span>{w.name}</span><input className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" /></label>}
      {r.capacity > 1 && (
        <div className="ez-row" style={{ cursor: 'default' }}>
          <span><b>{slot && a.kind === 'track' ? w.cars : w.players}</b></span>
          <button type="button" className="btn icon-btn" aria-label="−" onClick={() => setPlayers(Math.max(1, players - 1))}>−</button>
          <b className="num ez-amount" style={{ minWidth: 40, textAlign: 'center' }}>{players}</b>
          <button type="button" className="btn icon-btn" aria-label="+" onClick={() => setPlayers(Math.min(r.capacity, players + 1))}>+</button>
        </div>)}
      {start.error && <Notice tone="bad">{errorMessage(start.error)}</Notice>}
    </Step>
  );
}
