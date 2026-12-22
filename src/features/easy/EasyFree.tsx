// Easy view → What is free: every game with its free and busy tables. Tap a free one to start.
import { ArrowLeft } from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import { useCentre } from '../../app/centre';
import { Loading, Notice } from '../../components/ui';
import { errorMessage } from '../../lib/errors';
import { clock, playedSeconds, useNow } from '../../lib/floor';
import { useFloorState } from '../floor/useFloor';
import { LangSwitch } from './parts';
import { useWords } from './words';

export function EasyFree() {
  const { centre, can } = useCentre();
  const w = useWords();
  const navigate = useNavigate();
  const floor = useFloorState();
  const now = useNow();
  const base = `/s/${centre.slug}`;
  if (floor.isPending) return <Loading rows={5} />;
  if (floor.error) return <Notice tone="bad">{errorMessage(floor.error)}</Notice>;
  const { activities, resources } = floor.data;
  const games = activities.filter((a) => a.active && resources.some((r) => r.activity_id === a.id));
  const operate = can('floor.operate');
  return (
    <div className="ez">
      <div className="ez-top"><button type="button" className="btn" onClick={() => navigate(base)}><ArrowLeft size={22} /> {w.back}</button><LangSwitch /></div>
      <h1>{w.free}</h1>
      {operate && <p className="muted">{w.tapToStart}</p>}
      {!games.length && <p className="muted">{w.nothingSetUp}</p>}
      {games.map((a) => {
        const list = resources.filter((r) => r.activity_id === a.id);
        const nFree = list.filter((r) => r.status === 'active' && !r.session).length;
        return (
          <section key={a.id} className="stack" data-testid="ez-free-game">
            <h2 className="ez-free-head"><i className="ez-dot" style={{ background: a.color }} aria-hidden />{a.name}<span className={nFree ? 'ez-ok' : 'muted'}>{w.freeCount(nFree)}</span></h2>
            <div className="ez-free-grid">{list.map((r) => {
              if (r.status !== 'active') return <span key={r.id} className="ez-free-cell off"><b>{r.name}</b><small>{w.outOfService}</small></span>;
              if (r.session) {
                const played = playedSeconds(r.session, floor.snapshotAt, now);
                return <span key={r.id} className="ez-free-cell busy"><b>{r.name}</b><small>{w.busyNow} · {clock(played)}</small></span>;
              }
              return operate
                ? <Link key={r.id} className="ez-free-cell free" to={`${base}/easy/start?r=${r.id}`}><b>{r.name}</b><small>{w.freeNow}</small></Link>
                : <span key={r.id} className="ez-free-cell free"><b>{r.name}</b><small>{w.freeNow}</small></span>;
            })}</div>
          </section>);
      })}
    </div>
  );
}
