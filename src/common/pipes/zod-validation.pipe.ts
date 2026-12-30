import { Injectable, type PipeTransform } from '@nestjs/common';
import type { z } from 'zod';
import { badRequest } from '../errors.ts';

/** Validates a body, query or params object: `@Body(new ZodValidationPipe(loginSchema))`. */
@Injectable()
export class ZodValidationPipe<T extends z.ZodType> implements PipeTransform<unknown, z.output<T>> {
  constructor(private readonly schema: T) {}

  transform(value: unknown): z.output<T> {
    const result = this.schema.safeParse(value);
    if (result.success) return result.data;
    throw badRequest(
      'Some fields are invalid.',
      result.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
    );
  }
}
