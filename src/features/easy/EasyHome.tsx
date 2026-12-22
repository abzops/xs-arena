import { useQuery } from '@tanstack/react-query';
import { CalendarDays, ChevronRight, CirclePlay, LayoutGrid, Receipt } from 'lucide-react';
import { Link } from 'react-router';
import { useCentre } from '../../app/centre';
import { Loading, Notice } from '../../components/ui';
import { formatDay } from '../../lib/dates';
import { errorMessage } from '../../lib/errors';
import { formatINR } from '../../lib/money';
import { rpc } from '../../lib/supabase';
import { useView } from '../../lib/view';
import { useFloorState } from '../floor/useFloor';
import { LangSwitch } from './parts';
import { useWords } from './words';

type Summary = { today: string; revenue_today: number; bills_today: number };

/** Four big buttons and today's sales. Nothing else. */
export function EasyHome() {
  const { centre, can } = useCentre();
  const w = useWords();
  const [, setView] = useView();
  const base = `/s/${centre.slug}`;
  const floor = useFloorState();
  const summary = useQuery({ queryKey: ['dashboard', centre.id], queryFn: () => rpc<Summary>('dashboard_summary', { p_centre: centre.id }), refetchInterval: 60_000 });
  if (summary.isPending || floor.isPending) return <Loading rows={6} />;
  if (summary.error) return <Notice tone="bad">{errorMessage(summary.error)}</Notice>;
  if (floor.error) return <Notice tone="bad">{errorMessage(floor.error)}</Notice>;
  const s = summary.data;
  const res = floor.data.resources.filter((r) => r.status === 'active');
  const free = res.filter((r) => !r.session).length;
  const playing = floor.data.resources.filter((r) => r.session).length;
  const bookings = (floor.data.bookings ?? []).filter((b) => !['cancelled', 'no_show', 'seated'].includes(b.status)).length;
  const operate = can('floor.operate');
  return (
    <div className="ez ez-home" data-testid="easy-home">
      <div className="ez-top"><span className="muted">{formatDay(s.today, { weekday: 'long', day: 'numeric', month: 'long' })}</span><LangSwitch /></div>
      <h1>{w.hello}</h1>
      <nav className="ez-tiles" aria-label={w.hello}>
        {operate && <Link className="ez-tile main" to={`${base}/easy/start`} data-testid="ez-start"><CirclePlay size={34} /><b>{w.start}</b><small>{w.startSub(free)}</small></Link>}
        {operate && <Link className="ez-tile" to={`${base}/easy/stop`} data-testid="ez-stop"><Receipt size={34} /><b>{w.stop}</b><small>{w.stopSub(playing)}</small></Link>}
        {operate && <Link className="ez-tile" to={`${base}/bookings`} data-testid="ez-bookings"><CalendarDays size={34} /><b>{w.bookings}</b><small>{w.bookingsSub(bookings)}</small></Link>}
        <Link className="ez-tile" to={`${base}/easy/free`} data-testid="ez-free"><LayoutGrid size={34} /><b>{w.free}</b><small>{w.freeSub}</small></Link>
      </nav>
      {(can('billing.create') || can('reports.view')) && (
        <Link className="ez-sales" to={`${base}/bills`}><span>{w.salesToday}<small>{w.nBills(s.bills_today ?? 0)}</small></span><b className="num">{formatINR(s.revenue_today)}</b><ChevronRight size={24} aria-hidden /></Link>)}
      <button type="button" className="btn ghost block" onClick={() => setView('full')} data-testid="ez-full">{w.fullView}</button>
    </div>
  );
}
