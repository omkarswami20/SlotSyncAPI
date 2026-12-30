import { Module } from '@nestjs/common';
import { ServicesController } from './services.controller.ts';
import { ServicesRepository } from './services.repository.ts';
import { ServicesService } from './services.service.ts';

@Module({
  controllers: [ServicesController],
  providers: [ServicesService, ServicesRepository],
  exports: [ServicesService],
})
export class ServicesModule {}
