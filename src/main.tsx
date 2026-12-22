import '@fontsource/manrope/latin-400.css';
import '@fontsource/manrope/latin-600.css';
import './styles/app.css';
import './styles/elevation.css';
import './styles/centre.css';
import './styles/easy.css';
import './features/easy/easy-arena.css';
import './lib/theme';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { lazy, StrictMode, Suspense, type ComponentType, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import {
  createBrowserRouter, createRoutesFromElements, isRouteErrorResponse, Link, Navigate, Outlet, Route, RouterProvider, useLocation, useParams, useRouteError,
} from 'react-router';
import { AuthProvider, useAuth } from './app/auth';
import { CentreProvider, useMyCentres, useCentre, useCentreBySlug } from './app/centre';
import { Shell } from './app/Shell';
import { Empty, Loading, Notice, ToastProvider } from './components/ui';
import { LoginPage, SetNewPassword, SetupCentre } from './features/auth/AuthPages';
import { Dashboard } from './features/dashboard/Dashboard';
import { EasyHome } from './features/easy/EasyHome';
import { useView } from './lib/view';
import { LandingPage } from './features/landing/LandingPage';
import { errorMessage } from './lib/errors';

// A deploy replaces the app's files. A page first opened after that, from an app loaded before it, can't find its old
// file: reload once to the new version instead of showing an error. (Once in 30 s, so a real outage can't loop.)
/** Easy view or Full view, as chosen on this device (XS Salon pattern). */
function HomeScreen() { return useView()[0] === 'easy' ? <EasyHome /> : <Dashboard />; }

const isStaleChunk = (e: unknown) => /Importing a module script failed|Failed to fetch dynamically imported module|error loading dynamically imported module|Unable to preload CSS/i
  .test(String((e as Error)?.message ?? e));
function reloadOnce(): boolean {
  try {
    const last = Number(sessionStorage.getItem('xs-update-reload') || 0);
    if (Date.now() - last < 30_000) return false;
    sessionStorage.setItem('xs-update-reload', String(Date.now()));
  } catch { /* storage off: still reload */ }
  window.location.reload();
  return true;
}

// Every page is fetched in the background right after the app opens, so the first tap on a feature is instant.
const pageLoaders: (() => Promise<unknown>)[] = [];
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function lazyPage<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  pageLoaders.push(load);
  return lazy(() => load().catch((e) => (isStaleChunk(e) && reloadOnce() ? new Promise<never>(() => {}) : Promise.reject(e))));
}
function warmPages() {
  if (/^\/(b|t|r)\//.test(window.location.pathname)) return;   // customers' booking, ticket and receipt pages stay light
  const go = () => { for (const load of pageLoaders) load().catch(() => {}); };
  if ('requestIdleCallback' in window) window.requestIdleCallback(go, { timeout: 3000 }); else setTimeout(go, 1500);
}

const BookPage = lazyPage(() => import('./features/booking/BookPage').then((m) => ({ default: m.BookPage })));
const ReceiptPublic = lazyPage(() => import('./features/billing/ReceiptPublic').then((m) => ({ default: m.ReceiptPublic })));
const TicketPage = lazyPage(() => import('./features/booking/TicketPage').then((m) => ({ default: m.TicketPage })));
const BookingsPage = lazyPage(() => import('./features/booking/BookingsPage').then((m) => ({ default: m.BookingsPage })));
const AiPage = lazyPage(() => import('./features/ai/AiPage').then((m) => ({ default: m.AiPage })));
const RcPage = lazyPage(() => import('./features/rc/RcPage').then((m) => ({ default: m.RcPage })));
const DaySummaryPage = lazyPage(() => import('./features/owner/DaySummaryPage').then((m) => ({ default: m.DaySummaryPage })));
const OffersPage = lazyPage(() => import('./features/owner/OffersPage').then((m) => ({ default: m.OffersPage })));
const DesignerPage = lazyPage(() => import('./features/floor/DesignerPage').then((m) => ({ default: m.DesignerPage })));
const PricesPage = lazyPage(() => import('./features/prices/PricesPage').then((m) => ({ default: m.PricesPage })));
const BillsPage = lazyPage(() => import('./features/billing/BillsPage').then((m) => ({ default: m.BillsPage })));
const BillPage = lazyPage(() => import('./features/billing/BillPage').then((m) => ({ default: m.BillPage })));
const ShiftPage = lazyPage(() => import('./features/shift/ShiftPage').then((m) => ({ default: m.ShiftPage })));
const TvPage = lazyPage(() => import('./features/tv/TvPage').then((m) => ({ default: m.TvPage })));
const FloorPage = lazyPage(() => import('./features/floor/FloorPage').then((m) => ({ default: m.FloorPage })));
const CustomersPage = lazyPage(() => import('./features/customers/CustomersPage').then((m) => ({ default: m.CustomersPage })));
const CustomerDetail = lazyPage(() => import('./features/customers/CustomerDetail').then((m) => ({ default: m.CustomerDetail })));
const TeamPage = lazyPage(() => import('./features/team/TeamPage').then((m) => ({ default: m.TeamPage })));
const InventoryPage = lazyPage(() => import('./features/inventory/InventoryPage').then((m) => ({ default: m.InventoryPage })));
const ExpensesPage = lazyPage(() => import('./features/expenses/ExpensesPage').then((m) => ({ default: m.ExpensesPage })));
const AssetsPage = lazyPage(() => import('./features/assets/AssetsPage').then((m) => ({ default: m.AssetsPage })));
const TicketsPage = lazyPage(() => import('./features/assets/tickets').then((m) => ({ default: m.TicketsPage })));
const SetupPage = lazyPage(() => import('./features/setup/SetupPage').then((m) => ({ default: m.SetupPage })));
const PlanPage = lazyPage(() => import('./features/plan/PlanPage').then((m) => ({ default: m.PlanPage })));
const EasyStart = lazyPage(() => import('./features/easy/EasyStart').then((m) => ({ default: m.EasyStart })));
const EasyStop = lazyPage(() => import('./features/easy/EasyStop').then((m) => ({ default: m.EasyStop })));
const EasyFree = lazyPage(() => import('./features/easy/EasyFree').then((m) => ({ default: m.EasyFree })));
const SettingsPage = lazyPage(() => import('./features/settings/SettingsPage').then((m) => ({ default: m.SettingsPage })));

// Refuse to render inside a frame.
if (window.top !== window.self) {
  document.documentElement.style.display = 'none';
  throw new Error('Framing is not allowed');
}

window.addEventListener('unhandledrejection', (e) => {
  const r = e.reason as { name?: string; message?: string } | undefined;
  if ((r?.name === 'InvalidStateError' || r?.name === 'AbortError') && /transition/i.test(r.message ?? '')) e.preventDefault();
});

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: true },
    mutations: { retry: false },
  },
});

function Splash() {
  return <div className="center-screen" aria-busy="true"><span className="spinner" /></div>;
}

function RequireAuth() {
  const { session, loading, recovering } = useAuth();
  const location = useLocation();
  if (loading) return <Splash />;
  if (recovering) return <SetNewPassword />;
  if (!session) {
    // Keep the link they opened, so sign-in brings them back to it.
    const next = location.pathname + location.search;
    return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />;
  }
  return <Outlet />;
}

/** Signed out: landing page. Signed in: straight to the centre. */
function Root() {
  const { session, loading, recovering } = useAuth();
  if (loading) return <Splash />;
  if (recovering) return <SetNewPassword />;
  if (!session) {
    // A failed email link comes back as #error=…&error_code=…; send it to sign-in with a plain explanation.
    const h = new URLSearchParams(window.location.hash.slice(1));
    if (h.get('error')) return <Navigate to={`/login?link_error=${encodeURIComponent(h.get('error_code') ?? h.get('error') ?? '')}`} replace />;
    return <LandingPage />;
  }
  return <Home />;
}

function Home() {
  const centres = useMyCentres();
  if (centres.isPending) return <Splash />;
  if (centres.error) return <div className="center-screen"><Notice tone="bad">{errorMessage(centres.error)}</Notice></div>;
  if (centres.data.length === 0) return <Navigate to="/setup" replace />;
  const saved = localStorage.getItem('xs-arena');
  const pick = centres.data.find((s) => s.slug === saved) ?? centres.data[0];
  return <Navigate to={`/s/${pick.slug}`} replace />;
}

function CentreLayout() {
  const { slug } = useParams();
  const ctx = useCentreBySlug(slug);
  if (ctx.isPending) return <Splash />;
  if (ctx.error) return <div className="center-screen"><Notice tone="bad">{errorMessage(ctx.error)}</Notice></div>;
  if (!ctx.data) {
    return <div className="center-screen"><Empty title="Centre not found"><Link className="btn" to="/">Go home</Link></Empty></div>;
  }
  try { localStorage.setItem('xs-arena', ctx.data.centre.slug); } catch { /* storage blocked */ }
  return <CentreProvider value={ctx.data}><Shell /></CentreProvider>;
}

function Allow({ perm, feature, children }: { perm?: string; feature?: string; children: ReactNode }) {
  const { can, hasFeature } = useCentre();
  if (perm && !can(perm)) return <Empty title="No access">Ask the centre owner for access.</Empty>;
  if (feature && !hasFeature(feature)) return <Empty title="Not on your plan">This is an add-on. The owner can add it from Settings → Plan.</Empty>;
  return <Suspense fallback={<Loading rows={5} />}>{children}</Suspense>;
}

// Any page that crashes shows this instead of the router's raw "Unexpected Application Error!".
function RouteError() {
  const err = useRouteError();
  if (isStaleChunk(err) && reloadOnce()) return <Splash />;
  const msg = isRouteErrorResponse(err) ? `${err.status} ${err.statusText}` : errorMessage(err);
  return (
    <div className="stack" style={{ maxWidth: 420, margin: '15vh auto', padding: 24, textAlign: 'center' }}>
      <h1>Something went wrong</h1>
      <p className="muted">{isStaleChunk(err) ? 'XS Arena was just updated. Reload to get the new version.' : msg}</p>
      <button type="button" className="btn primary" onClick={() => window.location.reload()}>Reload</button>
    </div>
  );
}

const router = createBrowserRouter(
  createRoutesFromElements(
    <Route errorElement={<RouteError />}>
      <Route path="/" element={<Root />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/tv" element={<Suspense fallback={<Splash />}><TvPage /></Suspense>} />
      <Route path="/b/:slug" element={<Suspense fallback={<Splash />}><BookPage /></Suspense>} />
      <Route path="/t/:token" element={<Suspense fallback={<Splash />}><TicketPage /></Suspense>} />
      <Route path="/r/:token" element={<Suspense fallback={<Splash />}><ReceiptPublic /></Suspense>} />
      <Route element={<RequireAuth />}>
        <Route path="/setup" element={<SetupCentre />} />
        <Route path="/s/:slug" element={<CentreLayout />}>
          <Route index element={<HomeScreen />} />
          <Route path="easy/start" element={<Allow perm="floor.operate"><EasyStart /></Allow>} />
          <Route path="easy/stop" element={<Allow perm="floor.operate"><EasyStop /></Allow>} />
          <Route path="easy/free" element={<Allow><EasyFree /></Allow>} />
          <Route path="floor" element={<Allow perm="floor.operate"><FloorPage /></Allow>} />
          <Route path="ai" element={<Allow perm="floor.operate"><AiPage /></Allow>} />
          <Route path="bookings" element={<Allow perm="floor.operate"><BookingsPage /></Allow>} />
          <Route path="designer" element={<Allow perm="floor.design"><DesignerPage /></Allow>} />
          <Route path="prices" element={<Allow><PricesPage /></Allow>} />
          <Route path="bills" element={<Allow perm="billing.create"><BillsPage /></Allow>} />
          <Route path="bills/:billId" element={<Allow><BillPage /></Allow>} />
          <Route path="shift" element={<Allow perm="floor.operate"><ShiftPage /></Allow>} />
          <Route path="customers" element={<Allow><CustomersPage /></Allow>} />
          <Route path="customers/:customerId" element={<Allow><CustomerDetail /></Allow>} />
          <Route path="snacks" element={<Allow feature="snacks"><InventoryPage /></Allow>} />
          <Route path="day" element={<Allow perm="reports.view"><DaySummaryPage /></Allow>} />
          <Route path="offers" element={<Allow perm="customers.manage"><OffersPage /></Allow>} />
          <Route path="rc" element={<Allow perm="floor.operate"><RcPage /></Allow>} />
          <Route path="expenses" element={<Allow perm="expenses.manage"><ExpensesPage /></Allow>} />
          <Route path="assets" element={<Allow><AssetsPage /></Allow>} />
          <Route path="repairs" element={<Allow perm="floor.operate"><TicketsPage /></Allow>} />
          <Route path="team" element={<Allow><TeamPage /></Allow>} />
          <Route path="settings" element={<Allow><SettingsPage /></Allow>} />
          <Route path="plan" element={<Allow perm="settings.manage"><PlanPage /></Allow>} />
          <Route path="welcome" element={<Allow perm="settings.manage"><SetupPage /></Allow>} />
          <Route path="*" element={<Empty title="Page not found"><Link className="btn primary" to="..">Go to Home</Link></Empty>} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Route>,
  ),
  { basename: import.meta.env.BASE_URL.replace(/\/$/, '') || '/' },
);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </AuthProvider>
    </QueryClientProvider>
  </StrictMode>,
);
warmPages();
