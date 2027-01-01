import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequirePermission } from '../../common/decorators/require-permission.decorator.ts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.ts';
import { ApiErrors, ApiJson, ApiZodQuery } from '../../openapi/decorators.ts';
import { auditQuery, type AuditQuery } from './audit.schemas.ts';
import { AuditService } from './audit.service.ts';

/** Read only. Entries are written by the actions themselves and never change. */
@ApiTags('Admin')
@Controller('admin/audit-log')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  @RequirePermission('audit:read')
  @ApiOperation({
    summary: 'What admins did, newest first',
    description:
      'Approved and rejected applications, suspended and reactivated accounts, emails sent again. An action that changed nothing has no entry. Names are the current ones.',
  })
  @ApiZodQuery(auditQuery)
  @ApiJson(200, 'AuditPage', 'One page of entries')
  @ApiErrors(400)
  list(@Query(new ZodValidationPipe(auditQuery)) query: AuditQuery) {
    return this.audit.list(query);
  }
}
