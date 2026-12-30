import { Module } from '@nestjs/common';
import { clockProvider } from '../../common/clock.ts';
import { ServicesModule } from '../services/services.module.ts';
import { AiController } from './ai.controller.ts';
import { AiService } from './ai.service.ts';
import { LlmClient } from './llm.client.ts';

@Module({
  imports: [ServicesModule],
  controllers: [AiController],
  providers: [AiService, LlmClient, clockProvider],
})
export class AiModule {}
