// Zoom and pan for the floor designer: pinch with two fingers, drag empty floor with one, mouse wheel on a computer,
// and + / − / fit buttons. The map inside keeps working as usual (it reads positions through the transform).
import { Maximize, Minus, Plus } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

type View = { s: number; x: number; y: number };
const MIN = 1, MAX = 8;
const clampS = (s: number) => Math.max(MIN, Math.min(MAX, s));

/** `children(zoom, width, height)`: the current zoom (1 = whole hall) and the box size in screen pixels, for sizing handles. */
export function PanZoom({ children, className, resetKey }: {
  children: (zoom: number, w: number, h: number) => ReactNode; className?: string;
  /** Change it (e.g. the hall id) to go back to "fit". */ resetKey?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [v, setV] = useState<View>({ s: 1, x: 0, y: 0 });
  const [size, setSize] = useState({ w: 0, h: 0 });
  const vr = useRef(v); vr.current = v;
  const ptrs = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ kind: 'pan' | 'pinch'; sx: number; sy: number; d: number; v: View; moved: boolean } | null>(null);

  useEffect(() => { setV({ s: 1, x: 0, y: 0 }); }, [resetKey]);

  // keep the content on screen: at zoom s the content is s× the box; never leave a gap past its edges
  const fit = useCallback((n: View): View => {
    const el = box.current; if (!el) return n;
    const w = el.clientWidth, h = el.clientHeight; const s = clampS(n.s);
    return { s, x: Math.min(0, Math.max(w - w * s, n.x)), y: Math.min(0, Math.max(h - h * s, n.y)) };
  }, []);
  useEffect(() => {
    const el = box.current; if (!el) return;
    const ro = new ResizeObserver(() => { setSize({ w: el.clientWidth, h: el.clientHeight }); setV((cur) => fit(cur)); });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fit]);
  const zoomAt = useCallback((factor: number, cx?: number, cy?: number) => {
    const el = box.current; if (!el) return;
    const r = el.getBoundingClientRect();
    const px = cx ?? r.left + r.width / 2, py = cy ?? r.top + r.height / 2;
    const cur = vr.current; const s = clampS(cur.s * factor);
    const k = s / cur.s;
    setV(fit({ s, x: px - r.left - (px - r.left - cur.x) * k, y: py - r.top - (py - r.top - cur.y) * k }));
  }, [fit]);

  // wheel / trackpad zoom (needs a non-passive listener to stop the page scrolling)
  useEffect(() => {
    const el = box.current; if (!el) return;
    const onWheel = (e: WheelEvent) => { e.preventDefault(); zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0025)), e.clientX, e.clientY); };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  const pinchState = () => {
    const [a, b] = [...ptrs.current.values()];
    return { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1 };
  };

  return (
    <div ref={box} className={`panzoom ${className ?? ''}`}
      // capture: see every finger, even one that lands on a table, so two fingers always mean zoom
      onPointerDownCapture={(e) => {
        ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (ptrs.current.size === 2) {
          const p = pinchState();
          gesture.current = { kind: 'pinch', sx: p.cx, sy: p.cy, d: p.d, v: vr.current, moved: true };
          e.stopPropagation();
        }
      }}
      // bubble: reaches here only when the finger is on empty floor (tables stop it), so one finger pans
      onPointerDown={(e) => {
        if (ptrs.current.size !== 1 || e.button > 0) return;
        gesture.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, d: 0, v: vr.current, moved: false };
      }}
      onPointerMoveCapture={(e) => {
        if (!ptrs.current.has(e.pointerId)) return;
        ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const g = gesture.current; if (!g) return;
        const el = box.current!; const r = el.getBoundingClientRect();
        if (g.kind === 'pinch' && ptrs.current.size >= 2) {
          e.stopPropagation();   // don't let the table under a finger move while zooming
          const p = pinchState();
          const s = clampS(g.v.s * (p.d / g.d)); const k = s / g.v.s;
          setV(fit({ s, x: p.cx - r.left - (g.sx - r.left - g.v.x) * k, y: p.cy - r.top - (g.sy - r.top - g.v.y) * k }));
        } else if (g.kind === 'pan') {
          const dx = e.clientX - g.sx, dy = e.clientY - g.sy;
          if (!g.moved && Math.hypot(dx, dy) < 6) return;
          g.moved = true;
          setV(fit({ s: g.v.s, x: g.v.x + dx, y: g.v.y + dy }));
        }
      }}
      onPointerUpCapture={(e) => { ptrs.current.delete(e.pointerId); if (ptrs.current.size < 2 && gesture.current?.kind === 'pinch') gesture.current = null; if (!ptrs.current.size && gesture.current?.kind === 'pan') gesture.current = null; }}
      onPointerCancelCapture={(e) => { ptrs.current.delete(e.pointerId); gesture.current = null; }}>
      <div className="panzoom-inner" style={{ transform: `translate(${v.x}px, ${v.y}px) scale(${v.s})` }}>
        {children(v.s, size.w, size.h)}
      </div>
      <div className="panzoom-tools">
        <button type="button" className="btn small icon-btn" aria-label="Zoom in" onClick={() => zoomAt(1.5)}><Plus size={18} /></button>
        <button type="button" className="btn small icon-btn" aria-label="Zoom out" onClick={() => zoomAt(1 / 1.5)} disabled={v.s <= MIN}><Minus size={18} /></button>
        <button type="button" className="btn small icon-btn" aria-label="Fit the whole hall" onClick={() => setV({ s: 1, x: 0, y: 0 })} disabled={v.s === 1 && !v.x && !v.y}><Maximize size={16} /></button>
      </div>
    </div>
  );
}
