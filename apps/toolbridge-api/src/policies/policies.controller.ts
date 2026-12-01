/**
 * HTTP: upload and read a spec's role policy (RBAC and approval rules). Versions are kept.
 */
import { Body, Controller, Get, Param, Put } from '@nestjs/common';

import { CurrentCaller, type Caller } from '../auth/auth.decorators.js';
import { SetPolicyDto } from './policies.dto.js';
import { PoliciesService } from './policies.service.js';

/** A spec's role policy (Step 4.3b). Tenant from the API key only; another tenant's spec is 404. */
@Controller('specs/:specId/policy')
export class PoliciesController {
  constructor(private readonly policies: PoliciesService) {}

  /** Uploads a new version. Returns its number and warnings about names the spec lacks. */
  @Put()
  set(@CurrentCaller() caller: Caller, @Param('specId') specId: string, @Body() dto: SetPolicyDto) {
    return this.policies.set(caller.tenantId, caller.keyId, specId, dto.policy);
  }

  /** GET /specs/:specId/policy: the policy in force, and whether it is older than the spec; 404 when none was uploaded (runs then use DENY_ALL). */
  @Get()
  current(@CurrentCaller() caller: Caller, @Param('specId') specId: string) {
    return this.policies.current(caller.tenantId, specId);
  }

  /** GET /specs/:specId/policy/versions: the history, newest first, without bodies. */
  @Get('versions')
  versions(@CurrentCaller() caller: Caller, @Param('specId') specId: string) {
    return this.policies.versions(caller.tenantId, specId);
  }
}
