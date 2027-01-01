import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A small stand-in for NotiFlow that keeps everything in memory and follows
 * docs/architecture.md. Emails to an address starting with "bounce" fail until an
 * admin retries them.
 */
export const FAKE_KEY = 'fake-service-key';

interface Stored {
  id: string;
  userRef: string;
  referenceId: string;
  type: string;
  title: string;
  message: string;
  status: 'scheduled' | 'queued' | 'sent' | 'failed' | 'cancelled' | 'skipped';
  sendAt: string | null;
  sentAt: string | null;
  readAt: string | null;
  attempts: number;
  lastError: string | null;
  createdAt: string;
}
type Body = Record<string, unknown>;

export interface ReceivedCall {
  method: string;
  path: string;
  body: Body;
  idempotencyKey: string | undefined;
  correlationId: string | undefined;
  /** What was answered: a status, or null if the connection was cut. */
  status: number | null;
}

/** Like the real service, it refuses fields it does not know. */
const FIELDS = ['userRef', 'referenceId', 'type', 'recipient', 'title', 'message', 'sendAt'];
const TYPES = [
  'booking.confirmed',
  'booking.cancelled',
  'booking.rescheduled',
  'booking.reminder',
  'waitlist.offer',
];

export class FakeService {
  readonly notifications: Stored[] = [];
  readonly calls: ReceivedCall[] = [];
  /** People who do not want reminder emails. */
  readonly noReminders = new Set<string>();
  /**
   * Decides per call to misbehave: answer with a status, 'cut' the connection, 'hang', or
   * 'lose-reply', which does the work and then cuts the connection.
   */
  fault: (call: ReceivedCall) => number | 'cut' | 'hang' | 'lose-reply' | undefined = () =>
    undefined;

  private readonly byKey = new Map<string, { body: string; stored: Stored }>();
  private readonly server = createServer((req, res) => void this.handle(req, res));

  async listen(port = 0): Promise<string> {
    await new Promise<void>((resolve) => this.server.listen(port, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async close(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise((resolve) => this.server.close(resolve));
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://fake');
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const call: ReceivedCall = {
      method: req.method ?? '',
      path: url.pathname.replace('/internal/v1', ''),
      body: JSON.parse(Buffer.concat(chunks).toString() || '{}') as Body,
      idempotencyKey: req.headers['idempotency-key'] as string | undefined,
      correlationId: req.headers['x-correlation-id'] as string | undefined,
      status: null,
    };
    this.calls.push(call);

    const fault = this.fault(call);
    if (fault === 'hang') return;
    if (fault === 'cut') {
      req.socket.destroy();
      return;
    }
    const [status, body] =
      typeof fault === 'number'
        ? failure(fault, 'INJECTED')
        : req.headers.authorization !== `Bearer ${FAKE_KEY}`
          ? failure(401, 'UNAUTHORIZED')
          : this.route(call, url.searchParams);
    if (fault === 'lose-reply') {
      req.socket.destroy();
      return;
    }
    call.status = status;
    res.writeHead(status, {
      'content-type': 'application/json',
      'x-correlation-id': call.correlationId ?? '',
    });
    res.end(JSON.stringify(body));
  }

  private route(call: ReceivedCall, query: URLSearchParams): [number, unknown] {
    const { method, path, body } = call;
    const [, , id, action] = path.split('/');
    if (method === 'POST' && path === '/notifications') return this.create(call);
    if (method === 'POST' && path === '/notifications/cancel') return this.cancel(body);
    if (method === 'GET' && path === '/notifications') {
      const mine = this.inboxOf(query.get('userRef'));
      const unread = mine.filter((n) => !n.readAt).length;
      return [200, { ...page(mine, query), unread }];
    }
    if (method === 'GET' && path === '/notifications/failed') {
      return [
        200,
        page(
          this.notifications.filter((n) => n.status === 'failed'),
          query,
        ),
      ];
    }
    if (method === 'POST' && path === '/notifications/read-all') {
      const unread = this.inboxOf(body.userRef).filter((n) => !n.readAt);
      for (const n of unread) n.readAt = new Date().toISOString();
      return [200, { updated: unread.length }];
    }
    if (path.startsWith('/preferences/')) {
      const userRef = decodeURIComponent(id ?? '');
      if (method === 'PUT') {
        if (typeof body.reminderEmails !== 'boolean') return failure(400, 'VALIDATION_ERROR');
        this.noReminders[body.reminderEmails ? 'delete' : 'add'](userRef);
      }
      return [200, { reminderEmails: !this.noReminders.has(userRef) }];
    }
    if (method === 'GET' && path === '/stats') {
      const count = (status: string) =>
        this.notifications.filter((n) => n.status === status).length;
      return [
        200,
        {
          from: query.get('from'),
          to: query.get('to'),
          sent: count('sent'),
          failed: count('failed'),
          skipped: count('skipped'),
          retried: 0,
          medianDeliverySeconds: count('sent') > 0 ? 0.1 : null,
          waiting: 0,
          oldestWaitingSeconds: null,
        },
      ];
    }
    const found = this.notifications.find((n) => n.id === id);
    if (method === 'POST' && action === 'read') {
      if (!found || found.userRef !== body.userRef) return failure(404, 'NOT_FOUND');
      found.readAt ??= new Date().toISOString();
      return [200, { notification: found }];
    }
    if (method === 'POST' && action === 'retry') {
      if (!found) return failure(404, 'NOT_FOUND');
      if (found.status !== 'failed') return failure(409, 'NOT_FAILED');
      const queued = { ...found, status: 'queued', attempts: 0, lastError: null };
      Object.assign(found, queued, { status: 'sent', attempts: 1 }); // delivered a moment later
      return [202, { notification: queued }];
    }
    return failure(404, 'NOT_FOUND');
  }

  private create({ body, idempotencyKey }: ReceivedCall): [number, unknown] {
    const recipient = body.recipient as { email?: string; name?: string } | undefined;
    const texts = [body.userRef, body.referenceId, recipient?.email, recipient?.name];
    const valid =
      idempotencyKey &&
      Object.keys(body).every((field) => FIELDS.includes(field)) &&
      [...texts, body.title, body.message].every((t) => typeof t === 'string' && t.length > 0) &&
      TYPES.includes(String(body.type)) &&
      String(body.title).length <= 150 &&
      String(body.message).length <= 2000;
    if (!valid) return failure(400, 'VALIDATION_ERROR');

    const seen = this.byKey.get(idempotencyKey);
    if (seen) {
      return seen.body === JSON.stringify(body)
        ? [200, { notification: seen.stored }]
        : failure(409, 'IDEMPOTENCY_CONFLICT');
    }
    const now = new Date().toISOString();
    const sendAt = (body.sendAt as string | undefined) ?? null;
    const scheduled = sendAt !== null && sendAt > now;
    const bounces = recipient!.email!.startsWith('bounce');
    const stored: Stored = {
      id: randomUUID(),
      userRef: String(body.userRef),
      referenceId: String(body.referenceId),
      type: String(body.type),
      title: String(body.title),
      message: String(body.message),
      status: scheduled ? 'scheduled' : bounces ? 'failed' : 'sent',
      sendAt,
      sentAt: scheduled || bounces ? null : now,
      readAt: null,
      attempts: scheduled ? 0 : bounces ? 5 : 1,
      lastError: !scheduled && bounces ? 'mailbox unavailable' : null,
      createdAt: now,
    };
    this.byKey.set(idempotencyKey, { body: JSON.stringify(body), stored });
    this.notifications.unshift(stored);
    return [202, { notification: stored }];
  }

  private cancel({ referenceId, types }: Body): [number, unknown] {
    const found = this.notifications.filter(
      (n) =>
        n.referenceId === referenceId &&
        n.status === 'scheduled' &&
        (!Array.isArray(types) || types.includes(n.type)),
    );
    for (const n of found) n.status = 'cancelled';
    return [200, { cancelled: found.length }];
  }

  /** As if the time of every planned reminder had come. */
  runReminders(): void {
    for (const n of this.notifications.filter((n) => n.status === 'scheduled')) {
      n.status = this.noReminders.has(n.userRef) ? 'skipped' : 'sent';
    }
  }

  private inboxOf(userRef: unknown): Stored[] {
    return this.notifications.filter(
      (n) => n.userRef === userRef && ['queued', 'sent', 'failed', 'skipped'].includes(n.status),
    );
  }
}

const failure = (status: number, code: string): [number, unknown] => [
  status,
  { error: { code, message: `NotiFlow says ${code}` } },
];

function page(all: Stored[], query: URLSearchParams) {
  const number = Number(query.get('page') ?? 1);
  const limit = Number(query.get('limit') ?? 20);
  const notifications = all.slice((number - 1) * limit, number * limit);
  return { notifications, page: number, limit, total: all.length };
}
