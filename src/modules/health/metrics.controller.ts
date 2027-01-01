import { createHash, timingSafeEqual } from 'node:crypto';
import { Controller, Get, Header, Inject, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../../common/decorators/public.decorator.ts';
import { notFound, unauthorized } from '../../common/errors.ts';
import { ENV, type Env } from '../../config/env.ts';
import { Metrics } from '../../metrics/metrics.ts';
import { ApiErrors } from '../../openapi/decorators.ts';

const sha256 = (value: string) => createHash('sha256').update(value).digest();

/** Mounted at the root, outside /api/v1. For a monitoring program, not for a person. */
@ApiTags('System')
@Public()
@Controller('metrics')
export class MetricsController {
  constructor(
    private readonly metrics: Metrics,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Get()
  @Header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  @ApiBearerAuth('metricsToken')
  @ApiOperation({
    summary: 'Numbers for monitoring (Prometheus format)',
    description:
      'Needs `Authorization: Bearer <METRICS_TOKEN>`. `404` while no token is configured.',
    servers: [{ url: '/' }],
  })
  @ApiOkResponse({
    description: 'Request durations, errors by code, the outbox, live connections',
    content: { 'text/plain': { schema: { type: 'string' } } },
  })
  @ApiErrors(401, 404)
  read(@Req() req: Request): Promise<string> {
    const token = this.env.METRICS_TOKEN;
    if (!token) throw notFound();
    // Hashes have one length, so the comparison tells nothing about the token.
    const given = sha256(req.get('authorization') ?? '');
    if (!timingSafeEqual(given, sha256(`Bearer ${token}`))) throw unauthorized();
    return this.metrics.render();
  }
}
