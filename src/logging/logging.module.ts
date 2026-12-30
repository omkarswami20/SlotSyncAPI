import { Global, Module } from '@nestjs/common';
import { ENV } from '../config/env.ts';
import { createLogger, LOGGER } from './logger.ts';

@Global()
@Module({
  providers: [{ provide: LOGGER, inject: [ENV], useFactory: createLogger }],
  exports: [LOGGER],
})
export class LoggingModule {}
