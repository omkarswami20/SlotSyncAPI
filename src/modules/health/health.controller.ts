import { Controller, Get, Inject, Res } from '@nestjs/common';
import { ApiExcludeEndpoint, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '../../common/decorators/public.decorator.ts';
import { ENV, type Env } from '../../config/env.ts';
import { ApiJson } from '../../openapi/decorators.ts';
import { HealthService } from './health.service.ts';

/** Mounted at the root, outside /api/v1. */
@ApiTags('System')
@Public()
@Controller()
export class HealthController {
  constructor(
    private readonly healthService: HealthService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Get('health')
  @ApiOperation({ summary: 'Liveness check', servers: [{ url: '/' }] })
  @ApiJson(200, 'Health', 'The process is running')
  health() {
    return { status: 'ok', uptimeSeconds: Math.round(process.uptime()) };
  }

  @Get('ready')
  @ApiOperation({
    summary: 'Readiness check (verifies the database is reachable)',
    servers: [{ url: '/' }],
  })
  @ApiJson(200, 'Ready', 'Database reachable')
  @ApiResponse({ status: 503, description: 'Database unavailable' })
  async ready(@Res({ passthrough: true }) res: Response) {
    if (await this.healthService.isDatabaseReachable()) return { status: 'ready' };
    res.status(503);
    return { status: 'unavailable' };
  }

  @Get()
  @ApiExcludeEndpoint()
  index() {
    return {
      name: 'SlotSync API',
      version: 'v1',
      docs: this.env.DOCS_ENABLED ? '/docs' : null,
      openapi: this.env.DOCS_ENABLED ? '/openapi.json' : null,
      health: '/health',
    };
  }
}
