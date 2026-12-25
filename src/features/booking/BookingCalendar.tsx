// Staff booking calendar: one row per game, half-hour columns from opening to closing.
// Each cell shows how many tables are still bookable (same rule as taking a booking); bookings sit underneath as bars.
// Tap a free cell to book that time; tap a bar to open the booking.
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef } from 'react';
import { useCentre } from '../../app/centre';
import { Loading, Notice } from '../../components/ui';
import { errorMessage } from '../../lib/errors';
import { useNow } from '../../lib/floor';
import { rpc } from '../../lib/supabase';
import { bookingLabel, type Booking } from './types';

export type DayGrid = {
  open: string; close: string; step_minutes: number; server_time: string;
  activities: { id: string; name: string; color: string; capacity: number; load: number[] }[];
};

const CELL = 56;          // px per half hour
const STEP = 30 * 60_000;
const HOLDS = ['confirmed', 'late', 'arrived', 'seated'];

export function useDayGrid(day: string) {
  const { centre } = useCentre();
  return useQuery({
    queryKey: ['bookings', centre.id, 'grid', day],
    queryFn: () => rpc<DayGrid>('booking_day_grid', { p_centre: centre.id, p_date: day }),
    refetchInterval: 30_000,
  });
}

/** Lay bookings in as few rows as possible without overlaps. */
function lanes(list: Booking[]) {
  const ends: number[] = [];
  return list.map((b) => {
    const s = Date.parse(b.starts_at), e = Date.parse(b.ends_at);
    let i = ends.findIndex((x) => x <= s);
    if (i < 0) { i = ends.length; ends.push(e); } else ends[i] = e;
    return { b, lane: i };
  });
}

export function BookingCalendar({ day, bookings, onBook, onOpen }: {
  day: string; bookings: Booking[];
  onBook: (activityId: string, time: string) => void;
  onOpen: (b: Booking) => void;
}) {
  const { centre } = useCentre();
  const q = useDayGrid(day);
  const now = useNow(30_000);
  const scroller = useRef<HTMLDivElement>(null);
  const g = q.data;
  const open = g ? Date.parse(g.open) : 0;
  const cells = g?.activities[0]?.load.length ?? 0;
  const fmt = useMemo(() => new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: centre.timezone }), [centre.timezone]);
  const hhmm = useMemo(() => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: centre.timezone }), [centre.timezone]);
  const nowX = g && now >= open && now < open + cells * STEP ? ((now - open) / STEP) * CELL : null;

  // start the view at "now" today, or the evening rush on other days
  useEffect(() => {
    const el = scroller.current; if (!el || !g) return;
    const evening = Array.from({ length: cells }, (_, i) => hhmm.format(open + i * STEP)).indexOf('17:00');
    const target = nowX ?? (evening >= 0 ? evening * CELL : 0);
    el.scrollLeft = Math.max(0, target - 80);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [g?.open, day]);

  if (q.isPending) return <Loading rows={4} />;
  if (q.error) return <Notice tone="bad">{errorMessage(q.error)}</Notice>;
  if (!g || !g.activities.length) return <Notice tone="info">Add tables or consoles on the floor to see free slots here.</Notice>;

  const times = Array.from({ length: cells }, (_, i) => open + i * STEP);
  const width = cells * CELL;
  return (
    <div className="bkc card flush">
      <div className="bkc-legend">
        <span><i className="sw free" /> All free</span><span><i className="sw some" /> Some free</span>
        <span><i className="sw last" /> 1 left</span><span><i className="sw full" /> Full</span>
        <span className="muted">Tap a slot to book it</span>
      </div>
      <div className="bkc-scroll" ref={scroller}>
        <div className="bkc-grid" style={{ ['--cell' as string]: `${CELL}px`, width: `calc(${width}px + var(--name-w))` }}>
          <div className="bkc-row bkc-times">
            <div className="bkc-name" />
            <div className="bkc-track" style={{ width }}>
              {times.map((t, i) => i % 2 === 0 && <span key={t} className="bkc-hour" style={{ left: i * CELL }}>{fmt.format(t).replace(':00', '')}</span>)}
            </div>
          </div>
          {g.activities.map((a) => {
            const mine = lanes(bookings.filter((b) => b.activity_id === a.id && HOLDS.includes(b.status))
              .sort((x, y) => Date.parse(x.starts_at) - Date.parse(y.starts_at)));
            const nLanes = Math.max(0, ...mine.map((m) => m.lane + 1));
            return (
              <div key={a.id} className="bkc-row" data-activity={a.name}>
                <div className="bkc-name">
                  <b><i style={{ background: a.color }} />{a.name}</b>
                  <span className="muted">{a.capacity} {a.capacity === 1 ? 'table' : 'tables'}</span>
                </div>
                <div className="bkc-track" style={{ width }}>
                  <div className="bkc-cells">
                    {a.load.map((load, i) => {
                      const free = Math.max(0, a.capacity - load);
                      const past = times[i] + STEP <= now;
                      const tone = free === 0 ? 'full' : free === a.capacity ? 'free' : free === 1 ? 'last' : 'some';
                      const label = `${a.name}, ${fmt.format(times[i])}: ${free === 0 ? 'full' : `${free} of ${a.capacity} free`}`;
                      return (
                        <button key={i} type="button" className={`bkc-cell ${tone} ${past ? 'past' : ''}`} disabled={past || free === 0}
                          aria-label={label} title={label} onClick={() => onBook(a.id, hhmm.format(times[i]))}>
                          {free === 0 ? 'Full' : free}
                        </button>
                      );
                    })}
                  </div>
                  {nLanes > 0 && (
                    <div className="bkc-bars" style={{ height: nLanes * 34 }}>
                      {mine.map(({ b, lane }) => {
                        const x = ((Date.parse(b.starts_at) - open) / STEP) * CELL;
                        const w = Math.max(CELL * 0.9, (b.minutes / 30) * CELL - 4);
                        const st = bookingLabel(b);
                        return (
                          <button key={b.id} type="button" className={`bkc-bar st-${st.tone}`} style={{ left: x + 2, top: lane * 34, width: w, ['--c' as string]: b.color }}
                            onClick={() => onOpen(b)} aria-label={`${b.name}, ${fmt.format(Date.parse(b.starts_at))}, ${st.label}`}>
                            <b>{b.name.split(' ')[0]}</b><span>{fmt.format(Date.parse(b.starts_at))} · {b.party_size}p{b.resource ? ` · ${b.resource}` : ''}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {nowX != null && <i className="bkc-now" style={{ left: nowX }} aria-hidden />}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
