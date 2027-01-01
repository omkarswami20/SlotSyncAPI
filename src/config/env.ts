import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  // Default: pretty in development, JSON lines everywhere else.
  LOG_FORMAT: z
    .enum(['', 'pretty', 'json'])
    .optional()
    .transform((v) => v || undefined),
  TURSO_DATABASE_URL: z.string().min(1).default('file:./data/local.db'),
  TURSO_AUTH_TOKEN: z.string().optional(),
  // Comma separated list of frontend origins allowed to call this API from a browser (CORS),
  // e.g. http://localhost:5173,https://slotsync-web.vercel.app
  CORS_ORIGINS: z.string().default(''),
  // Session cookie SameSite. Use "lax" when frontend and API are the same site (localhost, or
  // a reverse proxy). Use "none" only when they are on different sites (needs HTTPS).
  COOKIE_SAMESITE: z.enum(['lax', 'strict', 'none']).default('lax'),
  // Swagger UI at /docs and the OpenAPI document at /openapi.json. Set to "false" to hide them.
  DOCS_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  SESSION_TTL_HOURS: z.coerce
    .number()
    .int()
    .positive()
    .default(24 * 7),
  // AI search, through any OpenAI-compatible API. Off unless the key and model are set.
  LLM_API_KEY: z.string().optional(),
  LLM_BASE_URL: z
    .string()
    .default('')
    .transform((v) => v || 'https://api.groq.com/openai/v1'),
  LLM_MODEL: z.string().optional(),
  // The notification service. Off unless both are set: bookings work, without messages.
  NOTIFICATIONS_URL: z
    .union([z.literal(''), z.url()])
    .optional()
    .transform((v) => v?.replace(/\/$/, '')),
  NOTIFICATIONS_API_KEY: z.string().optional(),
  // How often to look for messages to deliver, and the first wait after a failure (it doubles).
  OUTBOX_POLL_MS: z.coerce.number().int().min(10).default(1000),
  OUTBOX_RETRY_BASE_MS: z.coerce.number().int().min(10).default(1000),
  // How often to end waitlist offers that nobody took. A new free time is offered at once.
  WAITLIST_POLL_MS: z.coerce.number().int().min(20).default(5000),
  // How often a quiet live connection gets a sign of life and its login session is checked.
  LIVE_HEARTBEAT_MS: z.coerce.number().int().min(20).default(20_000),
  // GET /metrics answers only with this token. Without one the route does not exist.
  METRICS_TOKEN: z.union([z.literal(''), z.string().min(16)]).optional(),
  // The platform's share of every booking.
  PLATFORM_COMMISSION_PERCENT: z.coerce.number().min(0).max(50).default(6),
  // Production only: how many proxies stand between the visitor and this server. Too low and all
  // visitors share one IP address (and its rate limits); too high and an address can be faked.
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(1),
  // Used only by `npm run seed:admin`
  ADMIN_EMAIL: z.string().email().optional(),
  ADMIN_PASSWORD: z.string().min(8).optional(),
});

export type Env = z.infer<typeof schema>;

/** Injection token for the validated environment. */
export const ENV = Symbol('ENV');

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  return parsed.data;
}
