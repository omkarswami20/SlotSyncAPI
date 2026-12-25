import { z } from 'zod';
import { applicationsQuery, listUsersQuery } from '../modules/admin/schemas.ts';
import {
  changePasswordSchema,
  loginSchema,
  registerSchema,
  registerConsultantSchema,
  updateProfileSchema,
} from '../modules/auth/schemas.ts';
import { scheduleSchema } from '../modules/availability/schemas.ts';
import { parseRequestSchema } from '../modules/ai/schemas.ts';
import { createBookingSchema } from '../modules/bookings/schemas.ts';
import { applicationSchema } from '../modules/consultants/schemas.ts';
import { createServiceSchema } from '../modules/services/schemas.ts';

/**
 * Request body schemas are generated from the same Zod validators the API enforces,
 * so the documentation cannot drift from the real validation rules.
 */
function fromZod(schema: z.ZodType): Record<string, unknown> {
  const json = z.toJSONSchema(schema, { io: 'input' }) as Record<string, unknown>;
  delete json.$schema;
  // Drop the very long email regex that Zod emits; `format: email` says the same thing.
  return JSON.parse(
    JSON.stringify(json, (key, value) =>
      key === 'pattern' && String(value).includes('@') ? undefined : value,
    ),
  ) as Record<string, unknown>;
}

const jsonBody = (schema: z.ZodType, example: unknown) => ({
  required: true,
  content: { 'application/json': { schema: fromZod(schema), example } },
});

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const resp = (name: string) => ({ $ref: `#/components/responses/${name}` });
const json = (schemaName: string, description: string) => ({
  description,
  content: { 'application/json': { schema: ref(schemaName) } },
});
const idParam = {
  name: 'id',
  in: 'path',
  required: true,
  schema: { type: 'string', format: 'uuid' },
};
const cookieAuth = [{ cookieAuth: [] }];

export function buildOpenApiSpec(): Record<string, unknown> {
  return {
    openapi: '3.0.3',
    info: {
      title: 'SlotSync API',
      version: '0.1.0',
      description: [
        'REST API for SlotSync: accounts, role-based access control (RBAC), consultant applications and bookings.',
        '',
        '**Authentication:** call `POST /auth/login` (or `/auth/register`). The server answers with an `HttpOnly` session cookie named `sid`, which the browser sends automatically, so after logging in here you can use *Try it out* on protected endpoints.',
        '',
        '**Roles:** `customer` (default), `consultant` (granted when an admin approves an application), `admin` (seeded from the command line, never created through the API).',
        '',
        '**Errors** always use one format: `{ "error": { "code", "message", "details?", "requestId" } }`.',
        '',
        "**Booking model:** a consultant sets a weekly schedule in their own IANA time zone and creates services (name + duration). Customers list free slots, then book one. Every instant in requests and responses is ISO 8601 UTC; dates in the slots query are calendar dates in the consultant's time zone. A database constraint makes double booking impossible; losing a race returns `409 SLOT_TAKEN`.",
      ].join('\n'),
    },
    servers: [{ url: '/api/v1', description: 'This server' }],
    tags: [
      { name: 'System', description: 'Liveness and readiness' },
      { name: 'Auth', description: 'Sign up, log in, profile and password' },
      { name: 'Consultant applications', description: 'Customers apply to become consultants' },
      { name: 'Services', description: 'What consultants offer, and the browsable catalog' },
      { name: 'Availability', description: "A consultant's weekly working hours and time zone" },
      { name: 'Bookings', description: 'Find free slots, book, list and cancel' },
      { name: 'AI', description: 'Natural-language search (optional)' },
      { name: 'Admin', description: 'Admin only: users and application review' },
    ],
    paths: {
      '/health': {
        get: {
          tags: ['System'],
          summary: 'Liveness check',
          servers: [{ url: '/' }],
          responses: { '200': json('Health', 'The process is running') },
        },
      },
      '/ready': {
        get: {
          tags: ['System'],
          summary: 'Readiness check (verifies the database is reachable)',
          servers: [{ url: '/' }],
          responses: {
            '200': json('Ready', 'Database reachable'),
            '503': { description: 'Database unavailable' },
          },
        },
      },

      '/auth/register-consultant': {
        post: {
          tags: ['Auth'],
          summary: 'Register as a consultant (needs admin approval)',
          description:
            'Creates an account with the role `applicant` and a pending application, and signs it in. An applicant can only see their own account and application. When an admin approves, the role becomes `consultant`, which manages services, hours and bookings but cannot book.',
          requestBody: jsonBody(registerConsultantSchema, {
            fullName: 'Meera Shah',
            email: 'meera@example.com',
            password: 'a-long-password',
            headline: 'Physiotherapist',
            bio: 'Eight years of treating back, neck and joint pain.',
          }),
          responses: {
            '201': json('UserEnvelope', 'Account created'),
            '400': resp('ValidationError'),
            '409': resp('Conflict'),
            '429': resp('RateLimited'),
          },
        },
      },
      '/auth/register': {
        post: {
          tags: ['Auth'],
          summary: 'Create an account',
          description:
            'Creates a `customer` and logs them in (sets the session cookie). The role cannot be chosen here. Rate limited.',
          requestBody: jsonBody(registerSchema, {
            fullName: 'Asha Rao',
            email: 'asha@example.com',
            password: 'Sup3r-Secret-Pass!',
          }),
          responses: {
            '201': {
              ...json('UserEnvelope', 'Account created and logged in'),
              headers: { 'Set-Cookie': { schema: { type: 'string' } } },
            },
            '400': resp('ValidationError'),
            '409': resp('Conflict'),
            '429': resp('RateLimited'),
          },
        },
      },
      '/auth/login': {
        post: {
          tags: ['Auth'],
          summary: 'Log in',
          description:
            'Starts a new session. Wrong email and wrong password give the same generic error. Suspended accounts get 403. Rate limited.',
          requestBody: jsonBody(loginSchema, {
            email: 'asha@example.com',
            password: 'Sup3r-Secret-Pass!',
          }),
          responses: {
            '200': {
              ...json('UserEnvelope', 'Logged in'),
              headers: { 'Set-Cookie': { schema: { type: 'string' } } },
            },
            '400': resp('ValidationError'),
            '401': resp('Unauthorized'),
            '403': resp('Forbidden'),
            '429': resp('RateLimited'),
          },
        },
      },
      '/auth/logout': {
        post: {
          tags: ['Auth'],
          summary: 'Log out',
          description: 'Deletes the current session and clears the cookie. Always succeeds.',
          responses: { '204': { description: 'Logged out' } },
        },
      },
      '/auth/me': {
        get: {
          tags: ['Auth'],
          summary: 'Current user',
          security: cookieAuth,
          responses: {
            '200': json('UserEnvelope', 'The logged-in user and their roles'),
            '401': resp('Unauthorized'),
            '403': resp('Forbidden'),
          },
        },
        patch: {
          tags: ['Auth'],
          summary: 'Update my profile',
          security: cookieAuth,
          requestBody: jsonBody(updateProfileSchema, { fullName: 'Asha R. Rao' }),
          responses: {
            '200': json('UserEnvelope', 'Updated user'),
            '400': resp('ValidationError'),
            '401': resp('Unauthorized'),
          },
        },
      },
      '/auth/change-password': {
        post: {
          tags: ['Auth'],
          summary: 'Change my password',
          description: 'Signs out all other devices; the current session stays logged in.',
          security: cookieAuth,
          requestBody: jsonBody(changePasswordSchema, {
            currentPassword: 'Sup3r-Secret-Pass!',
            newPassword: 'An0ther-Strong-One!',
          }),
          responses: {
            '204': { description: 'Password changed' },
            '400': resp('ValidationError'),
            '401': resp('Unauthorized'),
          },
        },
      },

      '/consultant-applications': {
        post: {
          tags: ['Consultant applications'],
          summary: 'Apply to become a consultant',
          description: 'Role required: `customer`. Only one pending application per user.',
          security: cookieAuth,
          requestBody: jsonBody(applicationSchema, {
            headline: 'Career coach for engineers',
            bio: 'Ten years of experience coaching engineers through interviews and promotions.',
          }),
          responses: {
            '201': json('ApplicationEnvelope', 'Application submitted (status pending)'),
            '400': resp('ValidationError'),
            '401': resp('Unauthorized'),
            '403': resp('Forbidden'),
            '409': resp('Conflict'),
          },
        },
      },
      '/consultant-applications/mine': {
        get: {
          tags: ['Consultant applications'],
          summary: 'My applications',
          security: cookieAuth,
          responses: {
            '200': json('ApplicationList', 'My applications, newest first'),
            '401': resp('Unauthorized'),
            '403': resp('Forbidden'),
          },
        },
      },

      '/services/catalog': {
        get: {
          tags: ['Services'],
          summary: 'Browse consultants and their active services',
          security: cookieAuth,
          responses: {
            '200': json('Catalog', 'Consultants that can be booked'),
            '401': resp('Unauthorized'),
            '403': resp('Forbidden'),
          },
        },
      },
      '/services/mine': {
        get: {
          tags: ['Services'],
          summary: 'My services (consultant)',
          security: cookieAuth,
          responses: {
            '200': json('ServiceList', 'Services, including deactivated ones'),
            '401': resp('Unauthorized'),
            '403': resp('Forbidden'),
          },
        },
      },
      '/services': {
        post: {
          tags: ['Services'],
          summary: 'Create a service (consultant)',
          description: 'Duration is 15-240 minutes in steps of 5. At most 20 active services.',
          security: cookieAuth,
          requestBody: jsonBody(createServiceSchema, {
            name: 'Career strategy call',
            durationMinutes: 60,
          }),
          responses: {
            '201': json('ServiceEnvelope', 'Created'),
            '400': resp('ValidationError'),
            '401': resp('Unauthorized'),
            '403': resp('Forbidden'),
            '409': resp('Conflict'),
          },
        },
      },
      '/services/{id}': {
        delete: {
          tags: ['Services'],
          summary: 'Deactivate a service (consultant)',
          description: 'Existing bookings stay valid. No new bookings can be made.',
          security: cookieAuth,
          parameters: [idParam],
          responses: {
            '204': { description: 'Deactivated' },
            '401': resp('Unauthorized'),
            '403': resp('Forbidden'),
            '404': resp('NotFound'),
          },
        },
      },
      '/availability/mine': {
        get: {
          tags: ['Availability'],
          summary: 'My weekly schedule (consultant)',
          security: cookieAuth,
          responses: {
            '200': json(
              'Schedule',
              'Time zone and weekly rules (timezone is null until first set)',
            ),
            '401': resp('Unauthorized'),
            '403': resp('Forbidden'),
          },
        },
        put: {
          tags: ['Availability'],
          summary: 'Replace my weekly schedule (consultant)',
          description:
            'Weekdays are 0 (Sunday) to 6. Times are local wall-clock `HH:MM` in `timezone`, so 09:00 stays 09:00 across daylight-saving changes. Rules of one weekday may not overlap.',
          security: cookieAuth,
          requestBody: jsonBody(scheduleSchema, {
            timezone: 'Asia/Kolkata',
            rules: [
              { weekday: 1, start: '09:00', end: '13:00' },
              { weekday: 3, start: '14:00', end: '18:00' },
            ],
          }),
          responses: {
            '200': json('Schedule', 'Saved'),
            '400': resp('ValidationError'),
            '401': resp('Unauthorized'),
            '403': resp('Forbidden'),
          },
        },
      },
      '/ai/parse-booking-request': {
        post: {
          tags: ['AI'],
          summary: 'Turn a sentence into booking search filters',
          description:
            'Returns a date, a part of the day and a matching service (each may be null). It never books. The text and the service names are sent to the AI provider. `502 AI_UNAVAILABLE` if the provider fails, `503 AI_NOT_CONFIGURED` without LLM settings. At most 30 requests in 15 minutes.',
          security: cookieAuth,
          requestBody: jsonBody(parseRequestSchema, {
            text: 'mock interview tomorrow evening',
            timeZone: 'Asia/Kolkata',
          }),
          responses: {
            '200': { description: 'date, partOfDay, consultantId, serviceId' },
            '400': resp('ValidationError'),
            '401': resp('Unauthorized'),
            '403': resp('Forbidden'),
            '502': json('Error', 'The AI provider failed'),
            '503': json('Error', 'AI is not configured'),
          },
        },
      },
      '/bookings/platform-earnings': {
        get: {
          tags: ['Admin'],
          summary: 'Platform commission over confirmed bookings (admin)',
          security: cookieAuth,
          responses: {
            '200': { description: 'bookings, grossInr, commissionInr' },
            '401': resp('Unauthorized'),
            '403': resp('Forbidden'),
          },
        },
      },
      '/bookings/slots': {
        get: {
          tags: ['Bookings'],
          summary: 'List free slots',
          description:
            "Slots the consultant offers for that service between two calendar dates (inclusive, in the consultant's time zone, at most 31 days). Past and already-booked slots are left out.",
          security: cookieAuth,
          parameters: [
            {
              name: 'consultantId',
              in: 'query',
              required: true,
              schema: { type: 'string', format: 'uuid' },
            },
            {
              name: 'serviceId',
              in: 'query',
              required: true,
              schema: { type: 'string', format: 'uuid' },
            },
            {
              name: 'from',
              in: 'query',
              required: true,
              schema: { type: 'string', format: 'date' },
            },
            { name: 'to', in: 'query', required: true, schema: { type: 'string', format: 'date' } },
          ],
          responses: {
            '200': json('SlotList', 'Free slots in UTC'),
            '400': resp('ValidationError'),
            '401': resp('Unauthorized'),
            '403': resp('Forbidden'),
            '404': resp('NotFound'),
          },
        },
      },
      '/bookings': {
        post: {
          tags: ['Bookings'],
          summary: 'Book a slot',
          description:
            '`startAt` must be a slot from `/bookings/slots`. `409 SLOT_TAKEN` if someone else got it first, `409 CUSTOMER_BUSY` if you already have a booking that overlaps it (with any consultant), `409 CANNOT_BOOK_SELF` for your own service, `422 INVALID_SLOT` if it was never a slot.',
          security: cookieAuth,
          requestBody: jsonBody(createBookingSchema, {
            serviceId: '00000000-0000-4000-8000-000000000000',
            startAt: '2026-12-21T03:30:00.000Z',
          }),
          responses: {
            '201': json('BookingEnvelope', 'Booked'),
            '400': resp('ValidationError'),
            '401': resp('Unauthorized'),
            '403': resp('Forbidden'),
            '404': resp('NotFound'),
            '409': resp('Conflict'),
            '422': json('Error', 'Not an available slot (code INVALID_SLOT)'),
          },
        },
        get: {
          tags: ['Bookings'],
          summary: 'My bookings (as customer or as consultant)',
          security: cookieAuth,
          responses: {
            '200': json('BookingList', 'Soonest first'),
            '401': resp('Unauthorized'),
            '403': resp('Forbidden'),
          },
        },
      },
      '/bookings/{id}/cancel': {
        post: {
          tags: ['Bookings'],
          summary: 'Cancel a booking',
          description:
            "Either side may cancel before the start time. The slot becomes free again. Other people's bookings return 404.",
          security: cookieAuth,
          parameters: [idParam],
          responses: {
            '200': json('BookingEnvelope', 'Cancelled'),
            '401': resp('Unauthorized'),
            '403': resp('Forbidden'),
            '404': resp('NotFound'),
            '409': resp('Conflict'),
          },
        },
      },

      '/admin/users': {
        get: {
          tags: ['Admin'],
          summary: 'List users',
          description: 'Role required: `admin`.',
          security: cookieAuth,
          parameters: [
            { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
            {
              name: 'limit',
              in: 'query',
              schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
            },
          ],
          responses: {
            '200': json('UsersPage', 'A page of users (never includes password hashes)'),
            '400': resp('ValidationError'),
            '401': resp('Unauthorized'),
            '403': resp('Forbidden'),
          },
        },
      },
      '/admin/users/{id}/suspend': {
        post: {
          tags: ['Admin'],
          summary: 'Suspend a user',
          description:
            'Blocks login and immediately revokes every session of that user. You cannot suspend yourself or the last active admin.',
          security: cookieAuth,
          parameters: [idParam],
          responses: {
            '204': { description: 'User suspended' },
            '401': resp('Unauthorized'),
            '403': resp('Forbidden'),
            '404': resp('NotFound'),
            '409': resp('Conflict'),
          },
        },
      },
      '/admin/users/{id}/unsuspend': {
        post: {
          tags: ['Admin'],
          summary: 'Reactivate a user',
          security: cookieAuth,
          parameters: [idParam],
          responses: {
            '204': { description: 'User reactivated' },
            '401': resp('Unauthorized'),
            '403': resp('Forbidden'),
            '404': resp('NotFound'),
          },
        },
      },
      '/admin/consultant-applications': {
        get: {
          tags: ['Admin'],
          summary: 'List consultant applications',
          security: cookieAuth,
          parameters: [
            {
              name: 'status',
              in: 'query',
              schema: fromZod(applicationsQuery.shape.status.unwrap()),
              description: 'Filter by status. Omit for all.',
            },
          ],
          responses: {
            '200': json('ApplicationList', 'Applications, newest first'),
            '401': resp('Unauthorized'),
            '403': resp('Forbidden'),
          },
        },
      },
      '/admin/consultant-applications/{id}/approve': {
        post: {
          tags: ['Admin'],
          summary: 'Approve an application',
          description:
            'Marks it approved and grants the `consultant` role in one atomic transaction.',
          security: cookieAuth,
          parameters: [idParam],
          responses: {
            '204': { description: 'Approved, role granted' },
            '401': resp('Unauthorized'),
            '403': resp('Forbidden'),
            '404': resp('NotFound'),
            '409': resp('Conflict'),
          },
        },
      },
      '/admin/consultant-applications/{id}/reject': {
        post: {
          tags: ['Admin'],
          summary: 'Reject an application',
          security: cookieAuth,
          parameters: [idParam],
          responses: {
            '204': { description: 'Rejected' },
            '401': resp('Unauthorized'),
            '403': resp('Forbidden'),
            '404': resp('NotFound'),
            '409': resp('Conflict'),
          },
        },
      },
    },
    components: {
      securitySchemes: {
        cookieAuth: {
          type: 'apiKey',
          in: 'cookie',
          name: 'sid',
          description: 'HttpOnly session cookie set by /auth/login and /auth/register.',
        },
      },
      schemas: {
        Health: {
          type: 'object',
          properties: {
            status: { type: 'string', example: 'ok' },
            uptimeSeconds: { type: 'integer' },
          },
        },
        Ready: { type: 'object', properties: { status: { type: 'string', example: 'ready' } } },
        Role: { type: 'string', enum: ['customer', 'applicant', 'consultant', 'admin'] },
        User: {
          type: 'object',
          required: ['id', 'email', 'fullName', 'status', 'roles'],
          properties: {
            id: { type: 'string', format: 'uuid' },
            email: { type: 'string', format: 'email' },
            fullName: { type: 'string' },
            status: { type: 'string', enum: ['active', 'suspended'] },
            roles: { type: 'array', items: ref('Role') },
          },
        },
        UserEnvelope: { type: 'object', properties: { user: ref('User') } },
        Application: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid' },
            userId: { type: 'string', format: 'uuid' },
            applicantName: { type: 'string' },
            applicantEmail: { type: 'string', format: 'email' },
            headline: { type: 'string' },
            bio: { type: 'string' },
            status: { type: 'string', enum: ['pending', 'approved', 'rejected'] },
            createdAt: { type: 'integer', description: 'UTC epoch milliseconds' },
            reviewedAt: { type: 'integer', nullable: true, description: 'UTC epoch milliseconds' },
          },
        },
        ApplicationEnvelope: { type: 'object', properties: { application: ref('Application') } },
        ApplicationList: {
          type: 'object',
          properties: { applications: { type: 'array', items: ref('Application') } },
        },
        UsersPage: {
          type: 'object',
          properties: {
            users: { type: 'array', items: ref('User') },
            page: { type: 'integer' },
            limit: { type: 'integer' },
            total: { type: 'integer' },
          },
        },
        Service: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid' },
            consultantId: { type: 'string', format: 'uuid' },
            name: { type: 'string' },
            durationMinutes: { type: 'integer' },
            priceInr: { type: 'number', description: 'Fee in rupees' },
            active: { type: 'boolean' },
          },
        },
        ServiceEnvelope: { type: 'object', properties: { service: ref('Service') } },
        ServiceList: {
          type: 'object',
          properties: { services: { type: 'array', items: ref('Service') } },
        },
        Catalog: {
          type: 'object',
          properties: {
            consultants: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string', format: 'uuid' },
                  fullName: { type: 'string' },
                  services: { type: 'array', items: ref('Service') },
                },
              },
            },
          },
        },
        Schedule: {
          type: 'object',
          properties: {
            timezone: { type: 'string', nullable: true, example: 'Asia/Kolkata' },
            rules: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  weekday: { type: 'integer', minimum: 0, maximum: 6, description: '0 = Sunday' },
                  start: { type: 'string', example: '09:00' },
                  end: { type: 'string', example: '13:00' },
                },
              },
            },
          },
        },
        Slot: {
          type: 'object',
          properties: {
            startAt: { type: 'string', format: 'date-time' },
            endAt: { type: 'string', format: 'date-time' },
          },
        },
        SlotList: {
          type: 'object',
          properties: {
            timezone: { type: 'string', nullable: true },
            slots: { type: 'array', items: ref('Slot') },
          },
        },
        Booking: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid' },
            consultant: {
              type: 'object',
              properties: { id: { type: 'string' }, fullName: { type: 'string' } },
            },
            customer: {
              type: 'object',
              properties: { id: { type: 'string' }, fullName: { type: 'string' } },
            },
            service: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                name: { type: 'string' },
                durationMinutes: { type: 'integer' },
              },
            },
            startAt: { type: 'string', format: 'date-time' },
            endAt: { type: 'string', format: 'date-time' },
            status: { type: 'string', enum: ['confirmed', 'cancelled'] },
            cancelledAt: { type: 'string', format: 'date-time', nullable: true },
          },
        },
        BookingEnvelope: { type: 'object', properties: { booking: ref('Booking') } },
        BookingList: {
          type: 'object',
          properties: { bookings: { type: 'array', items: ref('Booking') } },
        },
        Error: {
          type: 'object',
          required: ['error'],
          properties: {
            error: {
              type: 'object',
              required: ['code', 'message'],
              properties: {
                code: { type: 'string', example: 'VALIDATION_ERROR' },
                message: { type: 'string' },
                details: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: { field: { type: 'string' }, message: { type: 'string' } },
                  },
                },
                requestId: { type: 'string', format: 'uuid' },
              },
            },
          },
        },
      },
      responses: {
        ValidationError: json(
          'Error',
          'Invalid input (code VALIDATION_ERROR, details list each field)',
        ),
        Unauthorized: json('Error', 'Not logged in, session expired, or bad credentials'),
        Forbidden: json(
          'Error',
          'Logged in but the role lacks permission, or the account is suspended',
        ),
        NotFound: json('Error', 'Resource not found'),
        Conflict: json(
          'Error',
          'Conflicts with current state (duplicate email, already reviewed, ...)',
        ),
        RateLimited: json('Error', 'Too many attempts, try again later'),
      },
    },
  };
}

// Re-exported so tests can confirm the generated query schema stays in sync with the validator.
export { listUsersQuery };
