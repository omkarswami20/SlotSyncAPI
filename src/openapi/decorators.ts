import { applyDecorators } from '@nestjs/common';
import { ApiBody, ApiParam, ApiQuery, ApiResponse } from '@nestjs/swagger';
import { z } from 'zod';
import type { SchemaName } from './schemas.ts';

type JsonSchema = Record<string, unknown>;

/** The JSON schema of the validator the API really enforces, so the docs cannot drift from it. */
function fromZod(schema: z.ZodType): JsonSchema {
  const json = z.toJSONSchema(schema, { io: 'input', target: 'openapi-3.0' }) as JsonSchema;
  // Drop the very long email regex that Zod emits; `format: email` says the same thing.
  return JSON.parse(
    JSON.stringify(json, (key, value) =>
      key === 'pattern' && String(value).includes('@') ? undefined : value,
    ),
  ) as JsonSchema;
}

export const ApiZodBody = (schema: z.ZodType, example: unknown) =>
  ApiBody({ required: true, schema: { ...fromZod(schema), example } });

/** One documented query parameter per property of the schema. */
export function ApiZodQuery(schema: z.ZodObject) {
  const { properties = {}, required = [] } = fromZod(schema) as {
    properties?: Record<string, JsonSchema>;
    required?: string[];
  };
  return applyDecorators(
    ...Object.entries(properties).map(([name, property]) =>
      ApiQuery({ name, required: required.includes(name), schema: property }),
    ),
  );
}

export const ApiIdParam = () =>
  ApiParam({ name: 'id', schema: { type: 'string', format: 'uuid' } });

/** A JSON reply with one of the shapes in schemas.ts. */
export const ApiJson = (status: number, schema: SchemaName, description: string) =>
  ApiResponse({ status, description, schema: { $ref: `#/components/schemas/${schema}` } });

const ERRORS = {
  400: 'Invalid input (code VALIDATION_ERROR, details list each field)',
  401: 'Not logged in, session expired, or bad credentials',
  403: 'Logged in but the role lacks permission, or the account is suspended',
  404: 'Resource not found',
  409: 'Conflicts with current state (duplicate email, already reviewed, ...)',
  429: 'Too many attempts, try again later',
  503: 'The service behind this is not available right now. Try again later',
};

export const ApiErrors = (...statuses: (keyof typeof ERRORS)[]) =>
  applyDecorators(...statuses.map((status) => ApiJson(status, 'Error', ERRORS[status])));
