// Contract test for push-alerts with a fake Supabase REST API. Run: deno run -A supabase/functions/_tests/push-alerts.contract.ts
// Checks: when the database call fails, the answer is a fixed text (the database's own words stay in
// the function log); with no alerts due, it answers with the counts.
const ROOT = new URL('../', import.meta.url).pathname;
const fails: string[] = [];
const ok = (name: string, cond: unknown, seen?: unknown) => {
  console.log(`${cond ? 'pass' : 'FAIL'}  ${name}${seen === undefined ? '' : ` | ${JSON.stringify(seen).slice(0, 160)}`}`);
  if (!cond) fails.push(name);
};
const DB_WORDS = 'relation "public.push_subscriptions" does not exist at character 42';
let failRpc = true;
const db = Deno.serve({ port: 8822, onListen() {} }, (req) => {
  const u = new URL(req.url);
  if (u.pathname === '/rest/v1/push_vapid') return Response.json({ public_key: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U', private_key: 'UUxI4O8-FbRouAevSmBQ6o18hgE4nSG3qwvJTfKc-ls' });
  if (u.pathname === '/rest/v1/rpc/_due_push_alerts') return failRpc ? Response.json({ message: DB_WORDS, code: '42P01' }, { status: 400 }) : Response.json([]);
  return Response.json({ message: 'nope' }, { status: 404 });
});
const env = { SUPABASE_URL: 'http://127.0.0.1:8822', SUPABASE_SERVICE_ROLE_KEY: 'service-test' };
// the function listens on Deno.serve's default port, 8000 (as in billing.contract.ts)
const fn = new Deno.Command(Deno.execPath(), { args: ['run', '-A', '--node-modules-dir=none', `${ROOT}push-alerts/index.ts`], env, stdout: 'null', stderr: 'null' }).spawn();
const call = async () => {
  for (let i = 0; i < 300; i++) {
    try { const r = await fetch('http://localhost:8000/', { method: 'POST' }); return { status: r.status, text: await r.text() }; }
    catch { await new Promise((r) => setTimeout(r, 200)); }
  }
  throw new Error('function did not start');
};
let r = await call();
ok('database error: answers 500', r.status === 500, r);
ok('database error: the database\'s own words are not in the answer', !r.text.includes('push_subscriptions') && !r.text.includes('42P01'), r.text);
ok('database error: a fixed text instead', /could not be read/.test(r.text), r.text);
failRpc = false;
r = await call();
ok('no alerts due: counts', r.status === 200 && JSON.parse(r.text).sent === 0, r);
fn.kill(); await fn.status; await db.shutdown();
if (fails.length) { console.log(`${fails.length} FAILED`); Deno.exit(1); }
console.log('All push-alerts contract checks passed');
