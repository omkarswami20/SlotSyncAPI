import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.ts';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.ts';
import { RequirePermission } from '../../common/decorators/require-permission.decorator.ts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.ts';
import type { AuthUser } from '../../common/types.ts';
import { ApiErrors, ApiJson, ApiZodBody } from '../../openapi/decorators.ts';
import { parseRequestSchema, type ParseRequestInput } from './ai.schemas.ts';
import { AiService } from './ai.service.ts';

/** Natural-language search over the catalog. Optional: without LLM settings it answers 503. */
@ApiTags('AI')
@Controller('ai')
export class AiController {
  constructor(private readonly ai: AiService) {}

  @Get('status')
  @RequirePermission('catalog:read')
  @ApiOperation({
    summary: 'Is AI search set up on this server?',
    description: 'Hide the AI search when `available` is false.',
  })
  @ApiJson(200, 'AiStatus', 'Set up or not')
  status() {
    return { available: this.ai.available };
  }

  @Post('parse-booking-request')
  @HttpCode(200)
  @RateLimit('ai')
  @RequirePermission('catalog:read')
  @ApiOperation({
    summary: 'Turn a sentence into booking search filters',
    description:
      'Returns a date, a part of the day and a matching service (each may be null). It never books. The text and the service names are sent to the AI provider. `502 AI_UNAVAILABLE` if the provider fails, `503 AI_NOT_CONFIGURED` without LLM settings. At most 30 requests in 15 minutes.',
  })
  @ApiZodBody(parseRequestSchema, {
    text: 'mock interview tomorrow evening',
    timeZone: 'Asia/Kolkata',
  })
  @ApiJson(200, 'ParsedRequest', 'Filters for the search')
  @ApiErrors(400, 429)
  @ApiJson(502, 'Error', 'The AI provider failed')
  @ApiJson(503, 'Error', 'AI is not configured')
  parseBookingRequest(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(parseRequestSchema)) input: ParseRequestInput,
  ) {
    return this.ai.parseBookingRequest(user, input);
  }
}
