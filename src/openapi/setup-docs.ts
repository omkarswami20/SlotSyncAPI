import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from '@nestjs/swagger';
import helmet from 'helmet';
import { API_PREFIX } from '../common/api-prefix.ts';
import { SESSION_COOKIE } from '../modules/auth/session-cookie.ts';
import { schemas } from './schemas.ts';

const DESCRIPTION = [
  'REST API for SlotSync: accounts, role-based access control (RBAC), consultant applications and bookings.',
  '',
  '**Authentication:** call `POST /auth/login` (or `/auth/register`). The server answers with an `HttpOnly` session cookie named `sid`, which the browser sends automatically, so after logging in here you can use *Try it out* on protected endpoints.',
  '',
  '**Roles:** `customer` (default), `consultant` (granted when an admin approves an application), `admin` (seeded from the command line, never created through the API).',
  '',
  '**Errors** always use one format: `{ "error": { "code", "message", "details?", "requestId" } }`.',
  '',
  "**Booking model:** a consultant sets a weekly schedule in their own IANA time zone and creates services (name + duration). Customers list free slots, then book one. Every instant in requests and responses is ISO 8601 UTC; dates in the slots query are calendar dates in the consultant's time zone. A database constraint makes double booking impossible; losing a race returns `409 SLOT_TAKEN`.",
].join('\n');

function buildDocument(app: NestExpressApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setOpenAPIVersion('3.0.3')
    .setTitle('SlotSync API')
    .setVersion('0.1.0')
    .setDescription(DESCRIPTION)
    .addServer(`/${API_PREFIX}`, 'This server')
    .addTag('System', 'Liveness and readiness')
    .addTag('Auth', 'Sign up, log in, profile and password')
    .addTag('Consultant applications', 'Customers apply to become consultants')
    .addTag('Services', 'What consultants offer, and the browsable catalog')
    .addTag('Consultants', 'What customers and visitors see of a consultant')
    .addTag('Availability', "A consultant's weekly working hours and time zone")
    .addTag('Bookings', 'Find free slots, book, list and cancel')
    .addTag('Waitlist', 'Wait for a full day')
    .addTag('Reviews', 'Ratings by customers after a session')
    .addTag('Earnings', 'What a consultant earned')
    .addTag('Notifications', 'Messages about your bookings')
    .addTag('Live updates', 'Server-Sent Events for open pages')
    .addTag('AI', 'Natural-language search (optional)')
    .addTag('Admin', 'Admin only: users, applications and failed notifications')
    .addCookieAuth(
      SESSION_COOKIE,
      {
        type: 'apiKey',
        description: 'HttpOnly session cookie set by /auth/login and /auth/register.',
      },
      'cookieAuth',
    )
    .addBearerAuth({ type: 'http', description: 'METRICS_TOKEN of the server' }, 'metricsToken')
    .build();
  const document = SwaggerModule.createDocument(app, {
    ...config,
    components: { ...config.components, schemas },
  });

  // The server URL already contains the prefix, so the paths are listed without it.
  const paths = Object.entries(document.paths).map(([path, operations]) => [
    path.replace(`/${API_PREFIX}`, ''),
    operations,
  ]);
  return { ...document, paths: Object.fromEntries(paths) };
}

/**
 * Swagger UI at /docs and the raw OpenAPI document at /openapi.json.
 * Swagger UI needs inline scripts and styles, so these two paths use a relaxed
 * Content-Security-Policy; the rest of the API keeps the strict one.
 */
export function setupDocs(app: NestExpressApplication): void {
  app.use(['/docs', '/openapi.json'], helmet({ contentSecurityPolicy: false }));
  SwaggerModule.setup('docs', app, buildDocument(app), {
    raw: ['json'],
    jsonDocumentUrl: 'openapi.json',
    customSiteTitle: 'SlotSync API docs',
    swaggerOptions: { persistAuthorization: true, tryItOutEnabled: true },
  });
}
