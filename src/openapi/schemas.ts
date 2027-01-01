import type { OpenAPIObject } from '@nestjs/swagger';
import { ERROR_STATUS } from '../common/errors.ts';
import { AUDIT_ACTIONS } from '../modules/audit/audit.schemas.ts';

type Schemas = NonNullable<NonNullable<OpenAPIObject['components']>['schemas']>;

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });

const notification = {
  id: { type: 'string', format: 'uuid' },
  type: {
    type: 'string',
    enum: [
      'booking.confirmed',
      'booking.cancelled',
      'booking.rescheduled',
      'booking.reminder',
      'waitlist.offer',
    ],
  },
  title: { type: 'string' },
  message: { type: 'string' },
  bookingId: { type: 'string', format: 'uuid', nullable: true },
  waitlistId: {
    type: 'string',
    format: 'uuid',
    nullable: true,
    description: 'For waitlist.offer, instead of a booking',
  },
  readAt: { type: 'string', format: 'date-time', nullable: true },
  createdAt: { type: 'string', format: 'date-time' },
};
const review = {
  rating: { type: 'integer', minimum: 1, maximum: 5 },
  comment: { type: 'string', nullable: true },
  createdAt: { type: 'string', format: 'date-time' },
};
const money = {
  sessions: { type: 'integer' },
  grossInr: { type: 'number', description: 'What customers were charged' },
  commissionInr: { type: 'number', description: 'The part of the platform' },
  netInr: { type: 'number', description: 'The part of the consultant' },
};
const timeRange = {
  type: 'object',
  properties: {
    start: { type: 'string', example: '09:00' },
    end: { type: 'string', example: '13:00' },
  },
};
const pageNumbers = {
  page: { type: 'integer' },
  limit: { type: 'integer' },
  total: { type: 'integer' },
};

/** What the API sends back. Request bodies and queries are not here: those come from Zod. */
export const schemas = {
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
      timezone: { type: 'string', nullable: true, example: 'Asia/Kolkata' },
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
      rejectionReason: { type: 'string', nullable: true },
    },
  },
  ParsedRequest: {
    type: 'object',
    properties: {
      date: { type: 'string', format: 'date', nullable: true },
      partOfDay: {
        type: 'string',
        nullable: true,
        enum: ['morning', 'afternoon', 'evening', null],
      },
      consultantId: { type: 'string', format: 'uuid', nullable: true },
      serviceId: { type: 'string', format: 'uuid', nullable: true },
      maxPriceInr: {
        type: 'number',
        nullable: true,
        description: 'The limit from the text. A service that costs more is not returned.',
      },
    },
  },
  PlatformEarnings: {
    type: 'object',
    properties: {
      bookings: { type: 'integer' },
      grossInr: { type: 'number' },
      commissionInr: { type: 'number' },
    },
  },
  AiStatus: { type: 'object', properties: { available: { type: 'boolean' } } },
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
    properties: {
      services: { type: 'array', items: ref('Service') },
      commissionPercent: { type: 'number', description: 'The part of the platform, e.g. 6' },
    },
  },
  Rating: {
    type: 'object',
    properties: {
      average: {
        type: 'number',
        nullable: true,
        example: 4.5,
        description: 'Null without reviews',
      },
      count: { type: 'integer' },
    },
  },
  Review: {
    type: 'object',
    properties: review,
  },
  ReviewEnvelope: { type: 'object', properties: { review: ref('Review') } },
  ReviewsPage: {
    type: 'object',
    properties: {
      reviews: {
        type: 'array',
        items: {
          type: 'object',
          properties: { author: { type: 'string', description: 'First name only' }, ...review },
        },
      },
      ...pageNumbers,
    },
  },
  Consultant: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      fullName: { type: 'string' },
      headline: { type: 'string', nullable: true },
      bio: { type: 'string', nullable: true },
      rating: ref('Rating'),
      services: { type: 'array', items: ref('Service') },
    },
  },
  SessionDetails: {
    type: 'object',
    properties: {
      agenda: { type: 'string', nullable: true },
      meetingLink: { type: 'string', format: 'uri', nullable: true },
    },
  },
  EarningsSummary: {
    type: 'object',
    properties: {
      year: { type: 'integer' },
      timezone: { type: 'string', example: 'Asia/Kolkata' },
      years: { type: 'array', items: { type: 'integer' }, description: 'Years to choose from' },
      earned: { type: 'object', properties: money },
      upcoming: { type: 'object', properties: money },
      months: {
        type: 'array',
        items: {
          type: 'object',
          properties: { month: { type: 'string', example: '2030-01' }, ...money },
        },
      },
      services: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid' },
            name: { type: 'string' },
            ...money,
          },
        },
      },
    },
  },
  AuditPage: {
    type: 'object',
    properties: {
      entries: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'integer' },
            action: { type: 'string', enum: [...AUDIT_ACTIONS] },
            createdAt: { type: 'string', format: 'date-time' },
            actor: {
              type: 'object',
              properties: { id: { type: 'string', format: 'uuid' }, fullName: { type: 'string' } },
            },
            user: {
              type: 'object',
              nullable: true,
              description: 'The person it was about. Null for emails',
              properties: {
                id: { type: 'string', format: 'uuid' },
                fullName: { type: 'string' },
                email: { type: 'string' },
              },
            },
            targetId: { type: 'string', description: 'The application, account or notification' },
            requestId: { type: 'string', description: 'The request in the server log' },
          },
        },
      },
      ...pageNumbers,
    },
  },
  FavouriteState: { type: 'object', properties: { favourite: { type: 'boolean' } } },
  ConsultantsPage: {
    type: 'object',
    properties: {
      consultants: { type: 'array', items: ref('Consultant') },
      ...pageNumbers,
    },
  },
  ConsultantEnvelope: { type: 'object', properties: { consultant: ref('Consultant') } },
  ProfileEnvelope: {
    type: 'object',
    properties: {
      profile: {
        type: 'object',
        properties: {
          headline: { type: 'string', nullable: true },
          bio: { type: 'string', nullable: true },
        },
      },
    },
  },
  Catalog: {
    type: 'object',
    properties: {
      consultants: {
        type: 'array',
        items: ref('Consultant'),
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
  BookingRules: {
    type: 'object',
    properties: {
      bufferMinutes: { type: 'integer', description: 'Free minutes around each session' },
      minNoticeMinutes: { type: 'integer' },
    },
  },
  DayException: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      date: { type: 'string', format: 'date', description: 'In your time zone' },
      hours: { type: 'array', items: timeRange, description: 'Empty: the day is blocked' },
      conflicts: {
        type: 'array',
        description: 'Sessions that stay booked although they are outside these hours',
        items: {
          type: 'object',
          properties: {
            bookingId: { type: 'string', format: 'uuid' },
            customerName: { type: 'string' },
            serviceName: { type: 'string' },
            startAt: { type: 'string', format: 'date-time' },
            endAt: { type: 'string', format: 'date-time' },
          },
        },
      },
    },
  },
  DayExceptionEnvelope: { type: 'object', properties: { exception: ref('DayException') } },
  DayExceptionsPage: {
    type: 'object',
    properties: {
      exceptions: { type: 'array', items: ref('DayException') },
      ...pageNumbers,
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
      bookableDates: {
        type: 'array',
        items: { type: 'string', format: 'date' },
        description:
          "Days with at least one time that can be booked or is taken, in the consultant's time zone. Such a day without free slots is full; any other day has no sessions.",
      },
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
      consultantTimezone: { type: 'string', nullable: true, example: 'Asia/Kolkata' },
      customerTimezone: { type: 'string', nullable: true, example: 'America/New_York' },
      status: { type: 'string', enum: ['confirmed', 'cancelled'] },
      priceInr: { type: 'number', description: 'The fee agreed when it was booked' },
      commissionInr: {
        type: 'number',
        description: 'The part of the platform. Only the consultant gets this field',
      },
      earningsInr: { type: 'number', description: 'The rest. Only for the consultant' },
      cancelledAt: { type: 'string', format: 'date-time', nullable: true },
      cancelledBy: {
        type: 'string',
        nullable: true,
        enum: ['customer', 'consultant', 'platform', null],
      },
      cancelReason: { type: 'string', nullable: true, description: 'Set by the platform' },
      review: { type: 'object', nullable: true, properties: review },
      agenda: { type: 'string', nullable: true, description: 'What the customer wants to discuss' },
      meetingLink: { type: 'string', format: 'uri', nullable: true },
      canEditDetails: { type: 'boolean', description: 'Agenda and link can still change' },
      canReview: { type: 'boolean', description: 'You may review it now' },
    },
  },
  BookingEnvelope: { type: 'object', properties: { booking: ref('Booking') } },
  BookingList: {
    type: 'object',
    properties: {
      bookings: { type: 'array', items: ref('Booking') },
      page: { type: 'integer' },
      limit: { type: 'integer' },
      total: { type: 'integer' },
    },
  },
  WaitlistEntry: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      consultant: {
        type: 'object',
        properties: { id: { type: 'string' }, fullName: { type: 'string' } },
      },
      service: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          durationMinutes: { type: 'integer' },
          priceInr: { type: 'number' },
        },
      },
      date: { type: 'string', format: 'date', description: 'In `timezone`' },
      timezone: { type: 'string', example: 'Asia/Kolkata' },
      status: {
        type: 'string',
        enum: ['waiting', 'offered', 'booked', 'expired', 'left', 'closed'],
      },
      position: { type: 'integer', nullable: true, description: '1 is next. Only while waiting' },
      offer: {
        type: 'object',
        nullable: true,
        description: 'The time that is held for you',
        properties: {
          startAt: { type: 'string', format: 'date-time' },
          endAt: { type: 'string', format: 'date-time' },
          expiresAt: { type: 'string', format: 'date-time' },
        },
      },
      createdAt: { type: 'string', format: 'date-time' },
    },
  },
  WaitlistEntryEnvelope: { type: 'object', properties: { entry: ref('WaitlistEntry') } },
  WaitlistPage: {
    type: 'object',
    properties: { entries: { type: 'array', items: ref('WaitlistEntry') }, ...pageNumbers },
  },
  Notification: { type: 'object', properties: notification },
  NotificationEnvelope: { type: 'object', properties: { notification: ref('Notification') } },
  NotificationsPage: {
    type: 'object',
    properties: {
      notifications: { type: 'array', items: ref('Notification') },
      ...pageNumbers,
      unread: { type: 'integer' },
    },
  },
  NotificationPreferences: {
    type: 'object',
    required: ['reminderEmails'],
    properties: { reminderEmails: { type: 'boolean', description: 'true until switched off' } },
  },
  NotificationStats: {
    type: 'object',
    properties: {
      from: { type: 'string', format: 'date-time' },
      to: { type: 'string', format: 'date-time' },
      sent: { type: 'integer' },
      failed: { type: 'integer' },
      skipped: { type: 'integer', description: 'Reminders of people who switched them off' },
      retried: { type: 'integer', description: 'How many needed more than one try' },
      medianDeliverySeconds: { type: 'number', nullable: true },
      waiting: { type: 'integer', description: 'Now, whatever the period' },
      oldestWaitingSeconds: { type: 'number', nullable: true },
    },
  },
  NotificationsUpdated: { type: 'object', properties: { updated: { type: 'integer' } } },
  AdminNotification: {
    type: 'object',
    properties: {
      ...notification,
      status: {
        type: 'string',
        enum: ['scheduled', 'queued', 'sent', 'failed', 'cancelled', 'skipped'],
      },
      attempts: { type: 'integer' },
      lastError: { type: 'string', nullable: true },
    },
  },
  AdminNotificationEnvelope: {
    type: 'object',
    properties: { notification: ref('AdminNotification') },
  },
  AdminNotificationsPage: {
    type: 'object',
    properties: {
      notifications: { type: 'array', items: ref('AdminNotification') },
      ...pageNumbers,
    },
  },
  Error: {
    type: 'object',
    required: ['error'],
    properties: {
      error: {
        type: 'object',
        required: ['code', 'message'],
        properties: {
          code: {
            type: 'string',
            enum: Object.keys(ERROR_STATUS),
            example: 'VALIDATION_ERROR',
          },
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
} satisfies Schemas;

export type SchemaName = keyof typeof schemas;
