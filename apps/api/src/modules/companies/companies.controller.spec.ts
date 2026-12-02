import { ForbiddenException } from '@nestjs/common';
import { CompaniesController } from './companies.controller';
import { CompaniesService } from './companies.service';

// FR-H04 — every :id route acts only on the company PoliciesGuard validated (x-company-id).
describe('CompaniesController — route company must match x-company-id (FR-H04)', () => {
  const OWN = '11111111-1111-4111-8111-111111111111';
  const FOREIGN = '22222222-2222-4222-8222-222222222222';
  const user = { id: '33333333-3333-4333-8333-333333333333' };

  let service: jest.Mocked<
    Pick<CompaniesService, 'getCompanyById' | 'getSettings' | 'updateCompany' | 'updateSettings'>
  >;
  let controller: CompaniesController;

  beforeEach(() => {
    service = {
      getCompanyById: jest.fn().mockResolvedValue({ id: OWN }),
      getSettings: jest.fn().mockResolvedValue({ companyId: OWN }),
      updateCompany: jest.fn().mockResolvedValue({ id: OWN }),
      updateSettings: jest.fn().mockResolvedValue({ companyId: OWN }),
    };
    controller = new CompaniesController(service as unknown as CompaniesService);
  });

  const routes: Array<{
    name: string;
    call: (id: string, header: string | undefined) => unknown;
    method: keyof typeof service;
  }> = [
    { name: 'GET :id', call: (id, h) => controller.getCompany(id, h), method: 'getCompanyById' },
    {
      name: 'GET :id/settings',
      call: (id, h) => controller.getSettings(id, h),
      method: 'getSettings',
    },
    {
      name: 'PATCH :id',
      call: (id, h) => controller.updateCompany(id, h, user, {}),
      method: 'updateCompany',
    },
    {
      name: 'PATCH :id/settings',
      call: (id, h) => controller.updateSettings(id, h, user, {}),
      method: 'updateSettings',
    },
  ];

  describe.each(routes)('$name', ({ call, method }) => {
    it('delegates when :id equals the validated company', async () => {
      await call(OWN, OWN);
      expect(service[method]).toHaveBeenCalledTimes(1);
      expect((service[method] as jest.Mock).mock.calls[0][0]).toBe(OWN);
    });

    it('rejects with 403 when :id is another company, without touching the service', () => {
      expect(() => call(FOREIGN, OWN)).toThrow(ForbiddenException);
      expect(service[method]).not.toHaveBeenCalled();
    });

    it('rejects with 403 when the header is missing', () => {
      expect(() => call(OWN, undefined)).toThrow(ForbiddenException);
      expect(service[method]).not.toHaveBeenCalled();
    });
  });
});
