import os from 'node:os';

/**
 * Measures slot listing and booking on a running local API and prints what it saw:
 *   ADMIN_EMAIL=.. ADMIN_PASSWORD=.. node tests/load/booking-load.ts [url]
 * Use an empty local database. Client and server share the machine, so they slow each other down.
 */
const API = `${process.argv[2] ?? 'http://localhost:3100'}/api/v1`;
if (!/^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(API)) throw new Error('Local servers only.');
const LISTINGS = 2000;
const BOOKINGS = 1000;
const CONCURRENCY = 10;

/** Requests as one person: keeps the session cookie. */
function session() {
  let cookie = '';
  return async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${API}${path}`, {
      method,
      headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    cookie = res.headers.getSetCookie()[0]?.split(';')[0] ?? cookie;
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
}
type Call = ReturnType<typeof session>;

const must = async (call: ReturnType<Call>) => {
  const res = await call;
  if (res.status >= 400) throw new Error(`Setup failed: ${JSON.stringify(res.body)}`);
  return res.body;
};

async function measure(name: string, count: number, request: (i: number) => ReturnType<Call>) {
  const times: number[] = [];
  const statuses: Record<number, number> = {};
  let next = 0;
  const started = performance.now();
  const worker = async () => {
    while (next < count) {
      const before = performance.now();
      const { status } = await request(next++);
      times.push(performance.now() - before);
      statuses[status] = (statuses[status] ?? 0) + 1;
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  const seconds = (performance.now() - started) / 1000;
  times.sort((a, b) => a - b);
  const ms = (share: number) => Number(times[Math.floor((times.length - 1) * share)]!.toFixed(1));
  console.log(
    JSON.stringify({
      name,
      requests: count,
      concurrency: CONCURRENCY,
      seconds: Number(seconds.toFixed(2)),
      perSecond: Math.floor(count / seconds),
      ms: { p50: ms(0.5), p95: ms(0.95), p99: ms(0.99), max: ms(1) },
      statuses,
    }),
  );
}

const day = (ahead: number) => new Date(Date.now() + ahead * 86_400_000).toISOString().slice(0, 10);
const run = Date.now();

const admin = session();
await must(
  admin('POST', '/auth/login', {
    email: process.env.ADMIN_EMAIL,
    password: process.env.ADMIN_PASSWORD,
  }),
);
const consultant = session();
const { user } = await must(
  consultant('POST', '/auth/register-consultant', {
    fullName: 'Load Consultant',
    email: `load-consultant-${run}@example.com`,
    password: 'load-Test-pass-1',
    headline: 'Load test',
    bio: 'This account exists only to measure how fast slots can be listed and booked.',
  }),
);
const { applications } = await must(consultant('GET', '/consultant-applications/mine'));
await must(admin('POST', `/admin/consultant-applications/${applications[0].id}/approve`));
const rules = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: '00:00', end: '24:00' }));
await must(consultant('PUT', '/availability/mine', { timezone: 'UTC', rules }));
const { service } = await must(
  consultant('POST', '/services', { name: 'Load call', durationMinutes: 60, priceInr: 0 }),
);
const customer = session();
await must(
  customer('POST', '/auth/register', {
    fullName: 'Load Customer',
    email: `load-customer-${run}@example.com`,
    password: 'load-Test-pass-1',
  }),
);
const listSlots = (from: number, to: number) =>
  customer(
    'GET',
    `/bookings/slots?consultantId=${user.id}&serviceId=${service.id}&from=${day(from)}&to=${day(to)}`,
  );
const slots: { startAt: string }[] = [];
for (const from of [1, 31]) slots.push(...(await must(listSlots(from, from + 29))).slots);

const gb = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1)} GB`;
console.log(
  JSON.stringify({
    machine: `${os.cpus()[0]!.model.trim()}, ${os.cpus().length} threads`,
    memory: `${gb(os.totalmem())}, ${gb(os.freemem())} free`,
    system: `${os.type()} ${os.release()}, Node ${process.version}`,
  }),
);
const book = (startAt: string) => customer('POST', '/bookings', { serviceId: service.id, startAt });
await measure('list 7 days of slots, empty calendar', LISTINGS, () => listSlots(1, 7));
await measure('book different slots', BOOKINGS, (i) => book(slots[i]!.startAt));
await measure('book one and the same slot', 50, () => book(slots[BOOKINGS]!.startAt));
await measure('list 7 days of slots, full calendar', LISTINGS, () => listSlots(1, 7));

const inbox = () => customer('GET', '/notifications?limit=1');
if ((await inbox()).status === 200) {
  const waitedFrom = performance.now();
  while ((await inbox()).body.total < BOOKINGS + 1) {
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  const seconds = Number(((performance.now() - waitedFrom) / 1000).toFixed(1));
  console.log(JSON.stringify({ name: 'every confirmation was in the inbox after', seconds }));
}
