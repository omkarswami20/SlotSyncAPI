import type { TestContext } from './helpers.ts';
import { until } from './outbox-helpers.ts';

export interface LiveEvent {
  name: string;
  data: Record<string, unknown>;
}

/** Logs in over HTTP and returns the session cookie, for requests without an agent. */
export async function login(url: string, email: string, password = 'Passw0rd!long') {
  const res = await fetch(`${url}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (res.status !== 200) throw new Error(`Login answered ${res.status}`);
  return res.headers.getSetCookie()[0]!.split(';')[0]!;
}

/** What a browser does with an EventSource, without reconnecting. */
export async function openStream(url: string, cookie: string, query = '') {
  const abort = new AbortController();
  const res = await fetch(`${url}/api/v1/live${query}`, {
    headers: { cookie },
    signal: abort.signal,
  });
  const stream = {
    status: res.status,
    headers: res.headers,
    events: [] as LiveEvent[],
    comments: 0,
    /** The server ended it. */
    ended: false,
    close: () => abort.abort(),
    /** Waits for the next event of this name that was not waited for yet. */
    next: async (name: string): Promise<LiveEvent> =>
      until(async () => {
        const i = stream.events.findIndex((e) => e.name === name);
        return i >= 0 && stream.events.splice(i, 1)[0];
      }),
  };
  if (res.status === 200) void read(res, stream);
  return stream;
}

async function read(res: Response, stream: Awaited<ReturnType<typeof openStream>>) {
  const decoder = new TextDecoder();
  let text = '';
  try {
    for await (const chunk of res.body!) {
      text += decoder.decode(chunk as Uint8Array, { stream: true });
      const blocks = text.split('\n\n');
      text = blocks.pop()!;
      for (const block of blocks) {
        const [, name, data] = /^event: (.+)\ndata: (.+)$/.exec(block) ?? [];
        if (name) stream.events.push({ name, data: JSON.parse(data!) as LiveEvent['data'] });
        else if (block.startsWith(':')) stream.comments++;
      }
    }
    stream.ended = true;
  } catch {
    // Closed by the test, or cut.
  }
}

/** How many streams the server believes are open. */
export const expectStreams = (ctx: TestContext, count: number) =>
  until(async () => ctx.liveStreams() === count);
