import { All, Controller, Module, Next } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { NextFunction } from 'express';

/**
 * Under these paths even an unknown route needs a login: 401 for anonymous callers, 404 for the
 * rest. Nest runs guards only on routes that exist, hence this catch-all. It must be the last
 * module, because Express takes the first route that matches.
 */
@ApiExcludeController()
@Controller([
  'admin',
  'ai',
  'availability',
  'bookings',
  'live',
  'notifications',
  'services',
  'waitlist',
])
class PrivatePathsController {
  @All(['', '*path'])
  unknownRoute(@Next() next: NextFunction): void {
    next();
  }
}

@Module({ controllers: [PrivatePathsController] })
export class PrivatePathsModule {}
