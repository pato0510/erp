import { Body, Controller, ForbiddenException, Get, Param, Patch, UseGuards } from '@nestjs/common';
import { CompaniesService } from './companies.service';
import { UpdateCompanyDto } from './dto/update-company.dto';
import { UpdateSettingsDto } from './dto/update-settings.dto';
import { JwtAuthGuard } from '../iam/guards/jwt-auth.guard';
import { PoliciesGuard } from '../common/guards/policies.guard';
import { CheckPolicies } from '../common/decorators/check-policies.decorator';
import { CurrentCompany } from '../common/decorators/current-company.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { CompanySubject } from '../common/casl/casl-ability.factory';

/* FR-H04 — PoliciesGuard validates membership of the x-company-id header company only.
   Every :id route must therefore act on that same company: a different :id is a 403,
   never an operation on a company the guard did not check. */
export function assertRouteCompany(routeId: string, validatedCompanyId: string | undefined) {
  if (!validatedCompanyId || routeId !== validatedCompanyId) {
    throw new ForbiddenException('La empresa de la ruta no coincide con la empresa seleccionada.');
  }
}

@Controller('companies')
@UseGuards(JwtAuthGuard, PoliciesGuard)
export class CompaniesController {
  constructor(private readonly companiesService: CompaniesService) {}

  @Get(':id')
  @CheckPolicies((ability) => ability.can('read', CompanySubject))
  getCompany(@Param('id') id: string, @CurrentCompany() companyId: string | undefined) {
    assertRouteCompany(id, companyId);
    return this.companiesService.getCompanyById(id);
  }

  @Get(':id/settings')
  @CheckPolicies((ability) => ability.can('read', CompanySubject))
  getSettings(@Param('id') id: string, @CurrentCompany() companyId: string | undefined) {
    assertRouteCompany(id, companyId);
    return this.companiesService.getSettings(id);
  }

  @Patch(':id')
  @CheckPolicies((ability) => ability.can('update', CompanySubject))
  updateCompany(
    @Param('id') id: string,
    @CurrentCompany() companyId: string | undefined,
    @CurrentUser() user: { id: string },
    @Body() dto: UpdateCompanyDto,
  ) {
    assertRouteCompany(id, companyId);
    return this.companiesService.updateCompany(id, user.id, dto);
  }

  @Patch(':id/settings')
  @CheckPolicies((ability) => ability.can('update', CompanySubject))
  updateSettings(
    @Param('id') id: string,
    @CurrentCompany() companyId: string | undefined,
    @CurrentUser() user: { id: string },
    @Body() dto: UpdateSettingsDto,
  ) {
    assertRouteCompany(id, companyId);
    return this.companiesService.updateSettings(id, user.id, dto);
  }
}
