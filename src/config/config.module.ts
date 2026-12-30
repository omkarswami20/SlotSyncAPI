import { Global, Module } from '@nestjs/common';
import { ENV, loadEnv } from './env.ts';

/** The validated environment. An invalid value stops the process before anything else starts. */
@Global()
@Module({
  providers: [{ provide: ENV, useFactory: () => loadEnv() }],
  exports: [ENV],
})
export class ConfigModule {}
