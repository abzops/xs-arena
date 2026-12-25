// @vitest-environment jsdom
// Easy view flows with the database mocked: Start a game, Stop and bill (asks first), What is free,
// and the Malayalam words. The floor data and calls are fakes; the screens are the real ones.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useEffect } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Activity, FloorState, RateCard, Resource } from '../../lib/floor';

const command = vi.fn();
const toast = vi.fn();
let floor: FloorState;

vi.mock('../../app/centre', () => ({
  useCentre: () => ({ centre: { id: 'c1', slug: 'demo', require_customer: true }, can: () => true }),
}));
vi.mock('../floor/useFloor', () => ({
  useFloorState: () => ({ isPending: false, error: null, data: floor, snapshotAt: Date.now() }),
}));
vi.mock('../../lib/commands', () => ({ command: (...a: unknown[]) => command(...a) }));
vi.mock('../billing/BillSheet', () => ({
  BillSheet: ({ tabId }: { tabId: string }) => <div data-testid="bill-sheet">bill {tabId}</div>,
  useKnownCustomer: () => null,
}));
vi.mock('../../components/ui', async (orig) => ({ ...(await orig<typeof import('../../components/ui')>()), useToast: () => toast }));

const { EasyStop } = await import('./EasyStop');
const { EasyStart } = await import('./EasyStart');
const { EasyFree } = await import('./EasyFree');
const { useLang } = await import('../../lib/lang');   // the app's one language (step 4)

const rc = { id: 'rc', activity_id: 'a1', version: 1, billing_mode: 'per_minute', price_paise: 15000, block_minutes: 60, slot_minutes: 15, min_minutes: 30,
  grace_minutes: 0, overtime_price_paise: null, per_player: false, included_players: 1, extra_player_paise: 0, time_rules: [], addons: [], active: true } satisfies RateCard;
const pool: Activity = { id: 'a1', name: 'Pool', kind: 'table', icon: 'pool', color: '#2563eb', active: true, rate_card: { ...rc } };
const ps5: Activity = { id: 'a2', name: 'PS5', kind: 'console', icon: 'ps', color: '#7c3aed', active: true, rate_card: { ...rc, id: 'rc2', activity_id: 'a2' } };
const res = (id: string, name: string, activity: Activity, extra: Partial<Resource> = {}): Resource => ({
  id, floor_id: 'f', activity_id: activity.id, name, shape: 'rect', x: 0, y: 0, w: 1, h: 1, rotation: 0, points: null, capacity: 4,
  online_bookable: true, status: 'active', session: null, ...extra });
const running = { id: 's1', status: 'running' as const, started_at: new Date().toISOString(), players: 2, planned_minutes: 60, frames: 0, tab_id: 't1',
  billable_seconds: 600, running_since: new Date().toISOString(), cost_paise: 7500, customer: { name: 'Anu' } };

function show(ui: React.ReactNode, path = '/s/demo/easy') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/s/demo/easy" element={ui} />
          <Route path="/s/demo" element={<div data-testid="home">home</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>);
}

beforeEach(() => {
  command.mockReset(); toast.mockReset();
  floor = { server_time: new Date().toISOString(), floors: [], activities: [pool, ps5], waitlist: [], open_tabs: [], bookings: [],
    resources: [res('r1', 'Pool 1', pool, { session: running }), res('r2', 'Pool 2', pool), res('r3', 'PS5 A', ps5), res('r4', 'Pool 3', pool, { status: 'out_of_service' })] };
});
/** Sets the app language (a store shared by the whole page) the way the language switch does. */
function Lang({ to }: { to: 'en' | 'ml' }) {
  const [lang, set] = useLang();
  useEffect(() => { if (lang !== to) set(to); }, [lang, set, to]);
  return null;
}
afterEach(() => { cleanup(); render(<Lang to="en" />); cleanup(); localStorage.clear(); });

describe('Easy view · Stop and bill', () => {
  it('asks once before stopping; "No, go back" stops nothing', () => {
    show(<EasyStop />);
    fireEvent.click(screen.getByTestId('ez-stop-go'));
    const ask = screen.getByTestId('ez-confirm');
    expect(within(ask).getByText('Stop Pool 1 now?')).toBeTruthy();
    expect(command).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('ez-no'));
    expect(screen.queryByTestId('ez-confirm')).toBeNull();
    expect(command).not.toHaveBeenCalled();
  });

  it('"Yes, stop" ends the game and opens the bill', async () => {
    command.mockResolvedValue({ tab_id: 't1' });
    show(<EasyStop />);
    fireEvent.click(screen.getByTestId('ez-stop-go'));
    fireEvent.click(screen.getByTestId('ez-yes'));
    expect(command).toHaveBeenCalledWith('end_session', { p_centre: 'c1', p_session: 's1' });
    expect((await screen.findByTestId('bill-sheet')).textContent).toContain('t1');
  });

  it('asks in Malayalam too', () => {
    show(<><Lang to="ml" /><EasyStop /></>);
    fireEvent.click(screen.getByTestId('ez-stop-go'));
    expect(screen.getByText('Pool 1 ഇപ്പോൾ നിർത്തണോ?')).toBeTruthy();
    expect(screen.getByTestId('ez-yes').textContent).toBe('അതെ, നിർത്തുക');
    expect(screen.getByTestId('ez-no').textContent).toBe('വേണ്ട, തിരികെ');
  });

  it('says so when nothing is running', () => {
    floor.resources = floor.resources.map((r) => ({ ...r, session: null }));
    show(<EasyStop />);
    expect(screen.getByText('No games are running.')).toBeTruthy();
  });
});

describe('Easy view · Start a game', () => {
  it('game → table → time → who → start_session with the right details', async () => {
    command.mockResolvedValue({ session_id: 'x' });
    show(<EasyStart />);
    fireEvent.click(screen.getAllByTestId('ez-game')[0]);               // Pool
    const tables = screen.getAllByTestId('ez-table');
    expect(tables.map((b) => b.textContent)).toEqual(['Pool 2']);     // busy and out-of-service tables are not offered
    fireEvent.click(tables[0]);
    fireEvent.click(screen.getByText('1h'));
    const go = screen.getByTestId('ez-go') as HTMLButtonElement;
    expect(go.disabled).toBe(true);                                    // this centre needs name + mobile
    fireEvent.change(screen.getByTestId('ez-phone'), { target: { value: '9847012345' } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Rahul' } });
    expect(go.disabled).toBe(false);
    fireEvent.click(go);
    await vi.waitFor(() => expect(command).toHaveBeenCalledWith('start_session', expect.objectContaining({
      p_centre: 'c1', p_resource: 'r2', p_planned_minutes: 60, p_phone: '9847012345', p_name: 'Rahul', p_source: 'walk_in' })));
    expect(await screen.findByTestId('home')).toBeTruthy();
  });

  it('a table chosen on "What is free" goes straight to "How long?"', () => {
    show(<EasyStart />, '/s/demo/easy?r=r3');
    expect(screen.getByText('How long?')).toBeTruthy();
    expect(screen.getByText(/PS5 A/)).toBeTruthy();
  });
});

describe('Easy view · What is free', () => {
  it('shows free, playing and out-of-service, and links a free one to Start', () => {
    show(<EasyFree />);
    expect(screen.getByText('Pool 1').closest('.ez-free-cell')?.className).toContain('busy');
    expect(screen.getByText('Pool 3').closest('.ez-free-cell')?.className).toContain('off');
    const free = screen.getByText('Pool 2').closest('a');
    expect(free?.getAttribute('href')).toBe('/s/demo/easy/start?r=r2');
  });
});
