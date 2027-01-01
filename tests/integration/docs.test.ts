import SwaggerParser from '@apidevtools/swagger-parser';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, type TestContext } from '../helpers.ts';

let ctx: TestContext;
let hidden: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
  hidden = await createTestContext({ DOCS_ENABLED: 'false' });
});
afterAll(async () => {
  await ctx.cleanup();
  await hidden.cleanup();
});

describe('API documentation', () => {
  it('serves a valid OpenAPI 3 document', async () => {
    const res = await request(ctx.app).get('/openapi.json').expect(200);
    // validate() throws if the spec is malformed or a $ref is broken
    const api = await SwaggerParser.validate(structuredClone(res.body));
    expect('openapi' in api && api.openapi).toBe('3.0.3');
  });

  it('documents every real route', async () => {
    const res = await request(ctx.app).get('/openapi.json');
    const documented = Object.entries(res.body.paths as Record<string, object>).flatMap(
      ([path, ops]) =>
        Object.keys(ops)
          .filter((m) => m !== 'servers')
          .map((m) => `${m.toUpperCase()} ${path}`),
    );
    expect(documented.sort()).toEqual(
      [
        'GET /health',
        'GET /ready',
        'GET /metrics',
        'POST /auth/register',
        'POST /auth/register-consultant',
        'POST /auth/login',
        'POST /auth/logout',
        'GET /auth/me',
        'PATCH /auth/me',
        'POST /auth/change-password',
        'POST /consultant-applications',
        'GET /consultant-applications/mine',
        'GET /admin/users',
        'POST /admin/users/{id}/suspend',
        'POST /admin/users/{id}/unsuspend',
        'GET /admin/consultant-applications',
        'POST /admin/consultant-applications/{id}/approve',
        'POST /admin/consultant-applications/{id}/reject',
        'GET /consultants',
        'GET /consultants/{id}',
        'GET /consultants/{id}/favourite',
        'PUT /consultants/{id}/favourite',
        'DELETE /consultants/{id}/favourite',
        'GET /consultants/{id}/reviews',
        'POST /bookings/{id}/review',
        'GET /bookings/{id}/calendar.ics',
        'PUT /bookings/{id}/agenda',
        'PUT /bookings/{id}/meeting-link',
        'GET /consultants/me/profile',
        'PUT /consultants/me/profile',
        'GET /consultants/me/earnings',
        'GET /consultants/me/earnings.csv',
        'GET /services/catalog',
        'GET /services/mine',
        'POST /services',
        'PATCH /services/{id}',
        'DELETE /services/{id}',
        'GET /availability/mine',
        'PUT /availability/mine',
        'GET /availability/settings',
        'PUT /availability/settings',
        'GET /availability/exceptions',
        'POST /availability/exceptions',
        'DELETE /availability/exceptions/{id}',
        'GET /bookings/slots',
        'GET /bookings/platform-earnings',
        'POST /bookings',
        'GET /bookings',
        'POST /bookings/{id}/cancel',
        'POST /bookings/{id}/reschedule',
        'GET /bookings/{id}/slots',
        'GET /notifications',
        'GET /notifications/preferences',
        'PUT /notifications/preferences',
        'GET /admin/notifications/stats',
        'POST /notifications/read-all',
        'POST /notifications/{id}/read',
        'GET /admin/notifications/failed',
        'POST /admin/notifications/{id}/retry',
        'GET /admin/audit-log',
        'GET /live',
        'GET /waitlist',
        'POST /waitlist',
        'DELETE /waitlist/{id}',
        'GET /ai/status',
        'POST /ai/parse-booking-request',
      ].sort(),
    );
  });

  it('does not name the service behind the notifications', async () => {
    const res = await request(ctx.app).get('/openapi.json');
    expect(res.text).not.toMatch(/notiflow/i);
  });

  it('derives request schemas from the real Zod validators', async () => {
    const res = await request(ctx.app).get('/openapi.json');
    const register =
      res.body.paths['/auth/register'].post.requestBody.content['application/json'].schema;
    expect(register.required.sort()).toEqual(['email', 'fullName', 'password']);
    expect(register.properties.password.minLength).toBe(8);
    expect(register.properties.password.maxLength).toBe(128);
  });

  it('serves the Swagger UI page', async () => {
    const res = await request(ctx.app).get('/docs/').expect(200);
    expect(res.headers['content-type']).toMatch(/html/);
    expect(res.text).toMatch(/swagger/i);
  });

  it('can be switched off with DOCS_ENABLED=false', async () => {
    await request(hidden.app).get('/openapi.json').expect(404);
    await request(hidden.app).get('/docs/').expect(404);
  });
});
