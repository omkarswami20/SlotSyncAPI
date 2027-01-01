import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { ENV, type Env } from '../../config/env.ts';

/** Also the longest a user waits for the list when the service hangs. */
const TIMEOUT_MS = 3_000;

const notificationSchema = z.object({
  id: z.string(),
  referenceId: z.string(),
  type: z.string(),
  title: z.string(),
  message: z.string(),
  status: z.enum(['scheduled', 'queued', 'sent', 'failed', 'cancelled', 'skipped']),
  readAt: z.string().nullable(),
  attempts: z.number(),
  lastError: z.string().nullable(),
  createdAt: z.string(),
});
const oneSchema = z.object({ notification: notificationSchema });
const pageSchema = z.object({
  notifications: z.array(notificationSchema),
  page: z.number(),
  limit: z.number(),
  total: z.number(),
});
const inboxSchema = pageSchema.extend({ unread: z.number() });
const preferencesSchema = z.object({ reminderEmails: z.boolean() });
const statsSchema = z.object({
  from: z.string(),
  to: z.string(),
  sent: z.number(),
  failed: z.number(),
  skipped: z.number(),
  retried: z.number(),
  medianDeliverySeconds: z.number().nullable(),
  waiting: z.number(),
  oldestWaitingSeconds: z.number().nullable(),
});
const errorSchema = z.object({ error: z.object({ code: z.string() }) });

export type NotiflowNotification = z.output<typeof notificationSchema>;

/** A failed call. `status` is null when there was no usable answer at all. */
export class NotiflowError extends Error {
  constructor(
    readonly status: number | null,
    reason: string,
  ) {
    super(reason);
  }

  /**
   * The same request may work later: an outage, a rate limit, or a wrong service key that somebody
   * will correct. Any other 4xx is about the message itself and will be refused again.
   */
  get isTemporary(): boolean {
    return this.status === null || this.status >= 500 || [401, 403, 429].includes(this.status);
  }
}

/** The internal API of NotiFlow. Its replies are checked, because it is another program. */
@Injectable()
export class NotiflowClient {
  readonly enabled: boolean;

  constructor(@Inject(ENV) private readonly env: Env) {
    this.enabled = Boolean(env.NOTIFICATIONS_URL && env.NOTIFICATIONS_API_KEY);
  }

  async send(payload: unknown, idempotencyKey: string, correlationId: string): Promise<void> {
    await this.call('POST', '/notifications', correlationId, oneSchema, payload, {
      'idempotency-key': idempotencyKey,
    });
  }

  async cancelScheduled(payload: unknown, correlationId: string): Promise<void> {
    const schema = z.object({ cancelled: z.number() });
    await this.call('POST', '/notifications/cancel', correlationId, schema, payload);
  }

  listFor(userRef: string, page: number, limit: number, correlationId: string) {
    const query = new URLSearchParams({ userRef, page: String(page), limit: String(limit) });
    return this.call('GET', `/notifications?${query}`, correlationId, inboxSchema);
  }

  markRead(id: string, userRef: string, correlationId: string) {
    return this.call('POST', `/notifications/${id}/read`, correlationId, oneSchema, { userRef });
  }

  markAllRead(userRef: string, correlationId: string) {
    const schema = z.object({ updated: z.number() });
    return this.call('POST', '/notifications/read-all', correlationId, schema, { userRef });
  }

  listFailed(page: number, limit: number, correlationId: string) {
    const path = `/notifications/failed?page=${page}&limit=${limit}`;
    return this.call('GET', path, correlationId, pageSchema);
  }

  retry(id: string, correlationId: string) {
    return this.call('POST', `/notifications/${id}/retry`, correlationId, oneSchema);
  }

  getPreferences(userRef: string, correlationId: string) {
    return this.call('GET', preferencesPath(userRef), correlationId, preferencesSchema);
  }

  setPreferences(userRef: string, preferences: { reminderEmails: boolean }, correlationId: string) {
    const path = preferencesPath(userRef);
    return this.call('PUT', path, correlationId, preferencesSchema, preferences);
  }

  stats(from: string, to: string, correlationId: string) {
    const query = new URLSearchParams({ from, to });
    return this.call('GET', `/stats?${query}`, correlationId, statsSchema);
  }

  private async call<T>(
    method: 'GET' | 'POST' | 'PUT',
    path: string,
    correlationId: string,
    schema: z.ZodType<T>,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<T> {
    let status: number;
    let text: string;
    try {
      const res = await fetch(`${this.env.NOTIFICATIONS_URL}/internal/v1${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.env.NOTIFICATIONS_API_KEY}`,
          'x-correlation-id': correlationId,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...headers,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS), // covers reading the body too
      });
      status = res.status;
      text = await res.text();
    } catch (err) {
      const timedOut = err instanceof Error && err.name === 'TimeoutError';
      throw new NotiflowError(null, timedOut ? 'timeout' : 'unreachable');
    }

    const json = parseJson(text);
    if (status >= 400) {
      const known = errorSchema.safeParse(json);
      // The code only: a message could repeat what was sent, such as an email address.
      throw new NotiflowError(status, `${status} ${known.success ? known.data.error.code : ''}`);
    }
    const reply = schema.safeParse(json);
    if (!reply.success) throw new NotiflowError(null, 'unexpected reply');
    return reply.data;
  }
}

const preferencesPath = (userRef: string) => `/preferences/${encodeURIComponent(userRef)}`;

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
