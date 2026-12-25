// Floor designer (owner only): draw the hall, drop in tables/consoles/tracks and fixtures, save.
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, PencilLine, Plus, RotateCw, Save, Settings2, Shapes, Sparkles, Trash2, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useBlocker } from 'react-router';
import { useLinkValues } from '../../lib/linkOnce';
import { useCentre } from '../../app/centre';
import { Empty, Field, Loading, Notice, Segmented, Sheet, useToast } from '../../components/ui';
import { errorMessage } from '../../lib/errors';
import { CLOTHS, CLOTH_KEYS, defaultSize, FIXTURE_LABEL, uid, type Activity, type Fixture, type FixtureType, type Floor, type Resource } from '../../lib/floor';
import { rpc } from '../../lib/supabase';
import { artKind } from './Art';
import { FloorMap, type DragKind } from './FloorMap';
import { PanZoom } from './PanZoom';
import { useFloorState } from './useFloor';
import './floor.css';

const SNAP = 10;
const snap = (v: number) => Math.round(v / SNAP) * SNAP;
type Draft = { floor: Floor; resources: Resource[] };
const FIXTURES: FixtureType[] = ['counter', 'entrance', 'cafe', 'toilet', 'wall', 'tv'];

/** Phones and small tablets get the full-screen designer with a bottom toolbar and sheets. */
function useNarrow(q = '(max-width: 999px)') {
  const [m, setM] = useState(() => window.matchMedia(q).matches);
  useEffect(() => { const mq = window.matchMedia(q); const on = () => setM(mq.matches); mq.addEventListener('change', on); return () => mq.removeEventListener('change', on); }, [q]);
  return m;
}

export function DesignerPage() {
  const { centre } = useCentre();
  const state = useFloorState();
  const [floorId, setFloorId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [dirty, setDirty] = useState(false);
  const [sel, setSel] = useState<{ id: string; kind: 'resource' | 'fixture' } | null>(null);
  const [editOutline, setEditOutline] = useState(false);
  // XS AI can open the quick layout pre-filled: ?quick={"<activity id>": count}, used once and gone from
  // the address before it opens.
  const [preset, setPreset] = useState<Record<string, number> | null>(null);
  const [quick, setQuick] = useState(false);
  const linking = useLinkValues(['quick'], (v) => {
    try { setPreset(JSON.parse(v.quick ?? 'null') as Record<string, number> | null); setQuick(true); } catch { /* bad link: ignore */ }
  });
  const qc = useQueryClient();
  const toast = useToast();
  const phone = useNarrow();
  const touch = useMemo(() => window.matchMedia('(pointer: coarse)').matches, []);
  const [sheet, setSheet] = useState<null | 'add' | 'edit'>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [stageH, setStageH] = useState<number | null>(null);

  // phone: the bottom app tabs give way to the designer's own toolbar, and the map fills the rest of the screen
  useEffect(() => {
    if (!phone) return;
    document.body.classList.add('designer-open');
    return () => document.body.classList.remove('designer-open');
  }, [phone]);
  useLayoutEffect(() => {
    if (!phone) { setStageH(null); return; }
    const fit = () => { const el = stage.current; if (!el) return; const top = el.getBoundingClientRect().top + window.scrollY; setStageH(Math.max(280, window.innerHeight - top - 112)); };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [phone, state.isPending, sel, editOutline]);

  const data = state.data;
  const floors = data?.floors ?? [];
  const current = floors.find((f) => f.id === floorId) ?? floors[0];

  // load a floor into the draft (only when not editing)
  useEffect(() => {
    if (!data || !current || dirty) return;
    setFloorId(current.id);
    setDraft({ floor: structuredClone(current), resources: structuredClone(data.resources.filter((r) => r.floor_id === current.id)) });
  }, [data, current, dirty]);

  // only leaving the page asks; a sheet's own Back entry (same address) must not, or the router reloads the page
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (blocker.state === 'blocked') { if (window.confirm('Leave without saving the floor?')) blocker.proceed(); else blocker.reset(); }
  }, [blocker]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (dirty) e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const save = useMutation({
    mutationFn: async () => {
      if (!draft) return;
      const res = await rpc<{ floor_id: string; version: number }>('save_floor', {
        p_centre: centre.id,
        p_floor: {
          id: draft.floor.id, version: draft.floor.version, name: draft.floor.name, width: Math.round(draft.floor.width), height: Math.round(draft.floor.height),
          outline: draft.floor.outline, fixtures: draft.floor.fixtures,
          resources: draft.resources.map((r) => ({
            id: r.id, activity_id: r.activity_id, name: r.name.trim(), shape: r.shape, x: r.x, y: r.y, w: r.w, h: r.h, rotation: r.rotation,
            points: r.points, capacity: r.capacity, online_bookable: r.online_bookable, status: r.status, cloth: r.cloth ?? null,
          })),
        },
      });
      return res;
    },
    onSuccess: async () => { setDirty(false); await qc.invalidateQueries({ queryKey: ['floor', centre.id] }); toast('Floor saved'); },
  });
  const addFloor = useMutation({
    mutationFn: () => rpc<{ floor_id: string }>('save_floor', {
      p_centre: centre.id, p_floor: { name: `Hall ${floors.length + 1}`, width: 2000, height: 1200, outline: rect(2000, 1200), fixtures: [], resources: [] },
    }),
    onSuccess: async (r) => { await qc.invalidateQueries({ queryKey: ['floor', centre.id] }); setFloorId(r.floor_id); setDirty(false); toast('Hall added'); },
  });

  const activities = useMemo(() => (data?.activities ?? []).filter((a) => a.active), [data]);
  if (state.isPending) return <Loading rows={6} />;
  if (state.error) return <Notice tone="bad">{errorMessage(state.error)}</Notice>;
  if (!draft) return <Empty title="No hall yet" />;

  const update = (fn: (d: Draft) => void) => { setDraft((d) => { if (!d) return d; const n = structuredClone(d); fn(n); return n; }); setDirty(true); };
  const allNames = new Set((data?.resources ?? []).filter((r) => r.floor_id !== draft.floor.id).map((r) => r.name.toLowerCase()));
  draft.resources.forEach((r) => allNames.add(r.name.toLowerCase()));
  const nextName = (a: Activity) => {
    const base = a.kind === 'console' ? `${a.name} #` : a.kind === 'track' ? `${a.name} track` : `${a.name} `;
    if (a.kind === 'track' && !allNames.has(base.toLowerCase())) return base;
    for (let i = 1; i < 200; i++) { const n = a.kind === 'track' ? `${base} ${i + 1}` : `${base}${i}`; if (!allNames.has(n.toLowerCase())) return n; }
    return `${a.name} ${uid().slice(0, 4)}`;
  };
  const addResource = (a: Activity) => {
    const sz = defaultSize(a);
    const id = uid();
    update((d) => {
      const n = d.resources.length;
      d.resources.push({
        id, floor_id: d.floor.id, activity_id: a.id, name: nextName(a), shape: sz.shape, w: sz.w, h: sz.h, rotation: 0, points: null,
        x: snap(Math.min(d.floor.width - sz.w, 60 + (n % 5) * 80)), y: snap(Math.min(d.floor.height - sz.h, 60 + (n % 5) * 60)),
        capacity: sz.capacity, online_bookable: true, status: 'active', session: null,
      });
    });
    setSel({ id, kind: 'resource' });
  };
  const addFixture = (type: FixtureType) => {
    const id = uid();
    const size = type === 'wall' ? { w: 400, h: 20 } : type === 'entrance' ? { w: 160, h: 60 } : type === 'counter' ? { w: 300, h: 100 } : { w: 200, h: 140 };
    update((d) => d.floor.fixtures.push({ id, type, label: FIXTURE_LABEL[type], x: 40, y: 40, rotation: 0, ...size }));
    setSel({ id, kind: 'fixture' });
  };
  const onDrag = (g: DragKind, x: number, y: number, dx: number, dy: number) => {
    setDirty(true);
    setDraft((d) => {
      if (!d) return d;
      const n = { ...d, floor: { ...d.floor }, resources: d.resources };
      if (g.kind === 'vertex') {
        n.floor.outline = d.floor.outline.map((p, i) => (i === g.index ? [snap(clamp(x, 0, d.floor.width)), snap(clamp(y, 0, d.floor.height))] : p)) as [number, number][];
        return n;
      }
      const resize = g.handle === 'resize';
      const apply = <T extends { x: number; y: number; w: number; h: number }>(o: T): T => resize
        ? { ...o, w: Math.max(40, o.w + dx), h: Math.max(type(o) ? 10 : 40, o.h + dy) }
        : { ...o, x: clamp(o.x + dx, -o.w / 2, d.floor.width - o.w / 2), y: clamp(o.y + dy, -o.h / 2, d.floor.height - o.h / 2) };
      if (g.kind === 'resource') n.resources = d.resources.map((r) => (r.id === g.id ? apply(r) : r));
      else n.floor.fixtures = d.floor.fixtures.map((f) => (f.id === g.id ? apply(f) : f));
      return n;
    });
  };
  const onDragEnd = () => update((d) => {
    d.resources.forEach((r) => { r.x = snap(r.x); r.y = snap(r.y); r.w = snap(r.w); r.h = snap(r.h); });
    d.floor.fixtures.forEach((f) => { f.x = snap(f.x); f.y = snap(f.y); f.w = snap(f.w); f.h = Math.max(10, snap(f.h)); });
  });

  const selRes = sel?.kind === 'resource' ? draft.resources.find((r) => r.id === sel.id) : undefined;
  const selFix = sel?.kind === 'fixture' ? draft.floor.fixtures.find((f) => f.id === sel.id) : undefined;
  const live = (id: string) => !!data?.resources.find((r) => r.id === id)?.session;

  const duplicate = (r: Resource) => {
    const a = activities.find((x) => x.id === r.activity_id); if (!a) return; const id = uid();
    update((d) => d.resources.push({ ...r, id, name: nextName(a), x: r.x + 40, y: r.y + 40, session: null })); setSel({ id, kind: 'resource' });
  };
  const removeRes = (id: string) => { update((d) => { d.resources = d.resources.filter((x) => x.id !== id); }); setSel(null); setSheet(null); };
  const removeFix = (id: string) => { update((d) => { d.floor.fixtures = d.floor.fixtures.filter((x) => x.id !== id); }); setSel(null); setSheet(null); };
  const turn = (deg: number) => update((d) => {
    const o = sel?.kind === 'resource' ? d.resources.find((x) => x.id === sel.id) : d.floor.fixtures.find((x) => x.id === sel?.id);
    if (o) o.rotation = (o.rotation + deg) % 360;
  });

  const inspector = selRes ? (
    <ResourceInspector r={selRes} activities={activities} live={live(selRes.id)}
      onChange={(patch) => update((d) => { Object.assign(d.resources.find((x) => x.id === selRes.id)!, patch); })}
      onDuplicate={() => duplicate(selRes)} onDelete={() => removeRes(selRes.id)} />
  ) : selFix ? (
    <FixtureInspector f={selFix} onChange={(patch) => update((d) => { Object.assign(d.floor.fixtures.find((x) => x.id === selFix.id)!, patch); })}
      onDelete={() => removeFix(selFix.id)} />
  ) : (
    <HallInspector floor={draft.floor} editOutline={editOutline} setEditOutline={(v) => { setEditOutline(v); if (v && phone) setSheet(null); }}
      onChange={(patch) => update((d) => { Object.assign(d.floor, patch); })} count={draft.resources.length} />
  );
  const palette = (pick: () => void) => (
    <div className="palette">
      {activities.map((a) => (
        <button key={a.id} className="btn small" onClick={() => { addResource(a); pick(); }}><span className="dot" style={{ background: a.color }} /> {a.name}</button>
      ))}
      {FIXTURES.map((t) => (
        <button key={t} className="btn small ghost" onClick={() => { addFixture(t); pick(); }}><Shapes size={14} /> {FIXTURE_LABEL[t]}</button>
      ))}
    </div>
  );
  // resize handles stay about finger-sized on screen whatever the zoom
  const vbW = draft.floor.width + 80, vbH = draft.floor.height + 80;
  const handleSize = (z: number, w: number, h: number) => {
    if (!w || !h) return 44;
    const unitsPerPx = Math.max(vbW / w, vbH / h) / z;
    return Math.round(Math.max(20, Math.min(400, (touch ? 40 : 24) * unitsPerPx)));
  };
  const selName = selRes ? (selRes.name || 'Item') : selFix ? (selFix.label || FIXTURE_LABEL[selFix.type]) : '';

  return (
    <div className={`designer ${phone ? 'designer-phone' : ''}`}>
      <div className="page-head">
        <h1>Floor designer</h1>
        <div className="row">
          {!phone && <button className="btn" onClick={() => setQuick(true)}><Sparkles size={18} /> <span className="btn-text">Quick layout</span></button>}
          <button className="btn primary" data-testid="designer-save" disabled={!dirty || save.isPending} onClick={() => save.mutate()}><Save size={18} /> {save.isPending ? 'Saving…' : dirty ? (phone ? 'Save' : 'Save floor') : 'Saved'}</button>
        </div>
      </div>
      {save.error && <Notice tone="bad">{errorMessage(save.error)}</Notice>}

      <div className="floor-tabs">
        {floors.map((f) => (
          <button key={f.id} className={`chip`} aria-pressed={f.id === draft.floor.id}
            onClick={() => { if (dirty && !window.confirm('Switch hall without saving?')) return; setDirty(false); setSel(null); setFloorId(f.id); }}>{f.name}</button>
        ))}
        <button className="chip" disabled={addFloor.isPending} onClick={() => { if (!dirty || window.confirm('Add a hall without saving this one?')) addFloor.mutate(); }}><Plus size={14} /> Hall</button>
      </div>

      {!phone && (
        <div className="card stack">
          <span className="muted" style={{ fontSize: 'var(--t-sm)' }}>Tap to add, then drag into place. Drag the corner square to resize. Scroll or use + / − to zoom; drag empty floor to move around.</span>
          {palette(() => {})}
        </div>
      )}

      <div className="designer-body">
        <div ref={stage} className="designer-stage" style={stageH ? { height: stageH } : undefined}>
          <PanZoom resetKey={draft.floor.id}>
            {(z, w, h) => (
              <FloorMap floor={draft.floor} resources={draft.resources} activities={data?.activities ?? []} mode="design"
                selectedId={sel?.id} onSelect={(id, kind) => setSel(id ? { id, kind: kind ?? 'resource' } : null)}
                editOutline={editOutline} onDrag={onDrag} onDragEnd={onDragEnd} handle={handleSize(z, w, h)} />
            )}
          </PanZoom>
        </div>
        {!phone && <aside className="inspector card">{inspector}</aside>}
      </div>

      {phone && (
        <div className="designer-bar" role="toolbar" aria-label="Floor designer tools">
          {editOutline ? (
            <>
              <span className="db-title">Drag the corners to match your hall</span>
              <button className="btn primary small" onClick={() => setEditOutline(false)}><Check size={16} /> Done</button>
            </>
          ) : sel && (selRes || selFix) ? (
            <>
              <div className="db-head">
                <span className="db-title">{selName}</span>
                <button className="db-close" aria-label="Clear selection" onClick={() => setSel(null)}><X size={18} /></button>
              </div>
              <button className="db-btn" onClick={() => turn(90)}><RotateCw size={20} /><span>Turn</span></button>
              {selRes && <button className="db-btn" onClick={() => duplicate(selRes)}><Copy size={20} /><span>Copy</span></button>}
              <button className="db-btn" onClick={() => setSheet('edit')} data-testid="designer-edit"><PencilLine size={20} /><span>{selRes && isTable(selRes, activities) ? 'Edit colour' : 'Edit'}</span></button>
              {!(selRes && live(selRes.id)) && <button className="db-btn danger" onClick={() => (selRes ? removeRes(selRes.id) : removeFix(selFix!.id))}><Trash2 size={20} /><span>Remove</span></button>}
            </>
          ) : (
            <>
              <button className="db-btn primary" onClick={() => setSheet('add')} data-testid="designer-add"><Plus size={22} /><span>Add item</span></button>
              <button className="db-btn" onClick={() => setSheet('edit')}><Settings2 size={20} /><span>Hall</span></button>
              <button className="db-btn" onClick={() => setQuick(true)}><Sparkles size={20} /><span>Quick layout</span></button>
            </>
          )}
        </div>
      )}
      {phone && sheet === 'add' && (
        <Sheet title="Add to the floor" onClose={() => setSheet(null)}>
          <div className="stack">
            <span className="muted" style={{ fontSize: 'var(--t-sm)' }}>Pick one. It lands near the top-left; drag it into place. Pinch to zoom.</span>
            {palette(() => setSheet(null))}
          </div>
        </Sheet>
      )}
      {phone && sheet === 'edit' && <Sheet title={selName || 'Hall settings'} onClose={() => setSheet(null)}>{inspector}</Sheet>}
      {quick && !linking && <QuickLayout activities={activities} floor={draft.floor} preset={preset} onClose={() => setQuick(false)}
        onApply={(resources) => { update((d) => { d.resources = [...d.resources.filter((r) => live(r.id)), ...resources]; }); setQuick(false); setSel(null); }} />}
    </div>
  );
}

function defaultCloth(r: Resource, activities: Activity[]) {
  return artKind(activities.find((a) => a.id === r.activity_id)) === 'snooker' ? 'green' as const : 'blue' as const;
}
function isTable(r: Resource, activities: Activity[]) {
  const k = artKind(activities.find((a) => a.id === r.activity_id));
  return k === 'snooker' || k === 'pool';
}

function type(o: unknown) { return (o as Fixture).type === 'wall'; }
function clamp(v: number, a: number, b: number) { return Math.max(a, Math.min(b, v)); }
function rect(w: number, h: number): [number, number][] { return [[0, 0], [w, 0], [w, h], [0, h]]; }
function lShape(w: number, h: number): [number, number][] { return [[0, 0], [w, 0], [w, Math.round(h * 0.55)], [Math.round(w * 0.55), Math.round(h * 0.55)], [Math.round(w * 0.55), h], [0, h]]; }

function HallInspector({ floor, onChange, editOutline, setEditOutline, count }: {
  floor: Floor; onChange: (p: Partial<Floor>) => void; editOutline: boolean; setEditOutline: (v: boolean) => void; count: number;
}) {
  const shape = floor.outline.length === 4 ? 'rect' : floor.outline.length === 6 ? 'l' : 'custom';
  const m = (v: number) => String(Math.round(v / 100) / 1);
  return (
    <div className="stack lg">
      <h2>Hall</h2>
      <Field label="Name"><input className="input" value={floor.name} onChange={(e) => onChange({ name: e.target.value })} /></Field>
      <div className="grid-2">
        <Field label="Width (m)"><input className="input num" inputMode="decimal" value={m(floor.width)}
          onChange={(e) => { const w = Math.max(2, Number(e.target.value) || 0) * 100; onChange({ width: w, outline: shape === 'l' ? lShape(w, floor.height) : shape === 'rect' ? rect(w, floor.height) : floor.outline }); }} /></Field>
        <Field label="Length (m)"><input className="input num" inputMode="decimal" value={m(floor.height)}
          onChange={(e) => { const h = Math.max(2, Number(e.target.value) || 0) * 100; onChange({ height: h, outline: shape === 'l' ? lShape(floor.width, h) : shape === 'rect' ? rect(floor.width, h) : floor.outline }); }} /></Field>
      </div>
      <div className="seg-wrap"><Segmented label="Hall shape" value={shape} onChange={(v) => {
        if (v === 'rect') onChange({ outline: rect(floor.width, floor.height) });
        if (v === 'l') onChange({ outline: lShape(floor.width, floor.height) });
        if (v === 'custom') setEditOutline(true);
      }} options={[{ value: 'rect', label: 'Rectangle' }, { value: 'l', label: 'L-shape' }, { value: 'custom', label: 'Custom' }]} /></div>
      <label className="check-row" style={{ padding: 0 }}><input type="checkbox" checked={editOutline} onChange={(e) => setEditOutline(e.target.checked)} />
        <span className="grow">Drag the corners to match your hall</span></label>
      {editOutline && (
        <div className="row">
          <button className="btn small" onClick={() => {
            const o = floor.outline; const i = o.length - 1; const a = o[i], b = o[0];
            onChange({ outline: [...o, [Math.round((a[0] + b[0]) / 2), Math.round((a[1] + b[1]) / 2)]] as [number, number][] });
          }}><Plus size={14} /> Add corner</button>
          {floor.outline.length > 3 && <button className="btn small ghost" onClick={() => onChange({ outline: floor.outline.slice(0, -1) })}>Remove last corner</button>}
        </div>
      )}
      <p className="muted" style={{ fontSize: 'var(--t-sm)', margin: 0 }}>{count} item{count === 1 ? '' : 's'} on this hall. Select one to edit it.</p>
    </div>
  );
}

function ResourceInspector({ r, activities, live, onChange, onDuplicate, onDelete }: {
  r: Resource; activities: Activity[]; live: boolean; onChange: (p: Partial<Resource>) => void; onDuplicate: () => void; onDelete: () => void;
}) {
  return (
    <div className="stack lg">
      <h2>{r.name || 'Item'}</h2>
      <Field label="Name"><input className="input" value={r.name} onChange={(e) => onChange({ name: e.target.value })} /></Field>
      <Field label="Game"><select className="input" value={r.activity_id} onChange={(e) => onChange({ activity_id: e.target.value })} disabled={live}>
        {activities.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
      <div className="grid-2">
        <Field label="Width (cm)"><input className="input num" inputMode="numeric" value={Math.round(r.w)} onChange={(e) => onChange({ w: Math.max(40, Number(e.target.value) || 40) })} /></Field>
        <Field label="Length (cm)"><input className="input num" inputMode="numeric" value={Math.round(r.h)} onChange={(e) => onChange({ h: Math.max(40, Number(e.target.value) || 40) })} /></Field>
      </div>
      <div className="grid-2">
        <Field label="Shape"><select className="input" value={r.shape} onChange={(e) => onChange({ shape: e.target.value as Resource['shape'] })}>
          <option value="rect">Rectangle</option><option value="round">Round / oval</option></select></Field>
        <Field label="Max players"><input className="input num" inputMode="numeric" value={r.capacity} onChange={(e) => onChange({ capacity: Math.max(1, Math.min(50, Number(e.target.value) || 1)) })} /></Field>
      </div>
      {isTable(r, activities) && (
        <div className="field">
          <span>Table cloth</span>
          <div className="cloth-row" role="radiogroup" aria-label="Table cloth colour">
            {CLOTH_KEYS.map((k) => (
              <button key={k} type="button" role="radio" aria-checked={(r.cloth ?? defaultCloth(r, activities)) === k} aria-label={CLOTHS[k].label} title={CLOTHS[k].label}
                className="cloth-swatch" style={{ background: `linear-gradient(135deg, ${CLOTHS[k].felt[0]}, ${CLOTHS[k].felt[1]})`, borderColor: CLOTHS[k].cushion }}
                onClick={() => onChange({ cloth: k })} data-testid={`cloth-${k}`} />
            ))}
          </div>
          <span className="muted" style={{ fontSize: 'var(--t-sm)' }}>{CLOTHS[r.cloth ?? defaultCloth(r, activities)].label}{r.cloth ? '' : ' (standard)'}</span>
        </div>
      )}
      <div className="row">
        <button className="btn small" onClick={() => onChange({ rotation: (r.rotation + 90) % 360 })}><RotateCw size={14} /> Turn 90°</button>
        <button className="btn small" onClick={() => onChange({ rotation: (r.rotation + 15) % 360 })}>+15°</button>
        <button className="btn small" onClick={onDuplicate}><Copy size={14} /> Duplicate</button>
      </div>
      <label className="check-row" style={{ padding: 0 }}><input type="checkbox" checked={r.online_bookable} onChange={(e) => onChange({ online_bookable: e.target.checked })} />
        <span className="grow">Customers can book it online</span></label>
      <label className="check-row" style={{ padding: 0 }}><input type="checkbox" checked={r.status === 'out_of_service'} disabled={live}
        onChange={(e) => onChange({ status: e.target.checked ? 'out_of_service' : 'active' })} /><span className="grow">Out of service</span></label>
      {live ? <Notice tone="info">A game is running here. End it before removing or changing the game type.</Notice>
        : <button className="btn danger block" onClick={onDelete}><Trash2 size={16} /> Remove from floor</button>}
    </div>
  );
}

function FixtureInspector({ f, onChange, onDelete }: { f: Fixture; onChange: (p: Partial<Fixture>) => void; onDelete: () => void }) {
  return (
    <div className="stack lg">
      <h2>{FIXTURE_LABEL[f.type]}</h2>
      {f.type !== 'wall' && <Field label="Label"><input className="input" value={f.label} onChange={(e) => onChange({ label: e.target.value })} /></Field>}
      <div className="grid-2">
        <Field label="Width (cm)"><input className="input num" value={Math.round(f.w)} onChange={(e) => onChange({ w: Math.max(10, Number(e.target.value) || 10) })} /></Field>
        <Field label="Length (cm)"><input className="input num" value={Math.round(f.h)} onChange={(e) => onChange({ h: Math.max(10, Number(e.target.value) || 10) })} /></Field>
      </div>
      <button className="btn small" style={{ justifySelf: 'start' }} onClick={() => onChange({ rotation: (f.rotation + 90) % 360 })}><RotateCw size={14} /> Turn 90°</button>
      <button className="btn danger block" onClick={onDelete}><Trash2 size={16} /> Remove</button>
    </div>
  );
}

/** "4 pool, 2 snooker, 6 PS5, 1 drift track" → a tidy starter layout. */
function QuickLayout({ activities, floor, preset, onClose, onApply }: {
  activities: Activity[]; floor: Floor; preset?: Record<string, number> | null; onClose: () => void; onApply: (r: Resource[]) => void;
}) {
  const [counts, setCounts] = useState<Record<string, number>>(() => Object.fromEntries(activities.map((a) =>
    [a.id, preset ? Math.max(0, Math.min(40, Number(preset[a.id]) || 0)) : a.kind === 'track' ? 1 : 2])));
  const build = () => {
    const out: Resource[] = [];
    const gap = 80;
    let x = gap, y = gap, rowH = 0;
    const tracks = activities.filter((a) => a.kind === 'track');
    const others = activities.filter((a) => a.kind !== 'track');
    // tracks along the right side, everything else fills rows from the top-left
    let ty = gap;
    for (const a of tracks) {
      const sz = defaultSize(a);
      for (let i = 0; i < (counts[a.id] ?? 0); i++) {
        out.push(res(a, floor, floor.width - sz.w - gap, ty, `${a.name}${counts[a.id] > 1 ? ` ${i + 1}` : ''} track`.replace(' track track', ' track'), sz));
        ty += sz.h + gap;
      }
    }
    const maxX = tracks.some((a) => counts[a.id]) ? floor.width - defaultSize(tracks[0]).w - gap * 2 : floor.width - gap;
    for (const a of others) {
      const sz = defaultSize(a);
      for (let i = 0; i < (counts[a.id] ?? 0); i++) {
        if (x + sz.w > maxX) { x = gap; y += rowH + gap; rowH = 0; }
        out.push(res(a, floor, x, y, a.kind === 'console' ? `${a.name} #${i + 1}` : `${a.name} ${i + 1}`, sz));
        x += sz.w + gap; rowH = Math.max(rowH, sz.h);
      }
      x = gap; y += rowH + gap; rowH = 0;
    }
    return out;
  };
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  return (
    <Sheet title="Quick layout" onClose={onClose}>
      <div className="stack lg">
        <p className="muted" style={{ margin: 0 }}>How many of each do you have? We lay them out in rows; then drag them to where they really are. Items with a game running stay where they are.</p>
        {activities.map((a) => (
          <div key={a.id} className="row" style={{ justifyContent: 'space-between' }}>
            <span><span className="dot" style={{ display: 'inline-block', width: 12, height: 12, borderRadius: 4, background: a.color, marginRight: 8 }} />{a.name}</span>
            <span className="row">
              <button className="btn small icon-btn" aria-label={`Fewer ${a.name}`} onClick={() => setCounts({ ...counts, [a.id]: Math.max(0, (counts[a.id] ?? 0) - 1) })}>−</button>
              <b className="num" style={{ minWidth: 24, textAlign: 'center' }}>{counts[a.id] ?? 0}</b>
              <button className="btn small icon-btn" aria-label={`More ${a.name}`} onClick={() => setCounts({ ...counts, [a.id]: Math.min(30, (counts[a.id] ?? 0) + 1) })}>+</button>
            </span>
          </div>
        ))}
        <Notice tone="warn">This replaces the items on this hall (games in progress are kept). Save afterwards to keep it.</Notice>
        <button className="btn primary block xl" disabled={!total} onClick={() => onApply(build())}>Lay out {total} item{total === 1 ? '' : 's'}</button>
      </div>
    </Sheet>
  );
}

function res(a: Activity, floor: Floor, x: number, y: number, name: string, sz: ReturnType<typeof defaultSize>): Resource {
  return { id: uid(), floor_id: floor.id, activity_id: a.id, name, shape: sz.shape, x: snap(x), y: snap(y), w: sz.w, h: sz.h, rotation: 0, points: null,
    capacity: sz.capacity, online_bookable: true, status: 'active', session: null };
}
