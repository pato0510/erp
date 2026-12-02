import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma/prisma.service';
import { RlsService } from '../common/rls/rls.service';
import { CategoryRulesService } from '../catalogs/category-rules.service';
import { SiiProviderFactory } from './providers/sii-provider.factory';
import { TaxService } from './tax.service';
import { taxDocumentTotals } from './tax-document-totals';

// SQL arithmetic is also exercised against PostgreSQL by the rolled-back local
// migration verification. Here the real helper and service enforce their contract.
const netRows = [
  {
    direction: 'EMITIDO',
    count: 3,
    netTotal: new Prisma.Decimal(900),
    taxTotal: new Prisma.Decimal(171),
    total: new Prisma.Decimal(1071),
  },
  {
    direction: 'RECIBIDO',
    count: 3,
    netTotal: new Prisma.Decimal(450),
    taxTotal: new Prisma.Decimal('85.5'),
    total: new Prisma.Decimal('535.5'),
  },
];

describe('FR-H07 fiscal totals', () => {
  function setup() {
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue(netRows),
      fiscalPeriod: { findFirst: jest.fn().mockResolvedValue({ id: 'period' }) },
      taxDocument: { count: jest.fn().mockResolvedValue(2) },
      taxSyncRun: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const service = new TaxService(
      prisma as unknown as PrismaService,
      {} as SiiProviderFactory,
      {} as CategoryRulesService,
      {} as RlsService,
    );
    return { prisma, service };
  }

  it('nets credit notes in all three amounts, preserves counts, and scopes the SQL', async () => {
    const { prisma, service } = setup();
    const result = await service.getSummary('company', 'period');
    expect(result).toMatchObject({
      emitidos: { count: 3, netTotal: 900, taxTotal: 171, total: 1071 },
      recibidos: { count: 3, netTotal: 450, taxTotal: 85.5, total: 535.5 },
      balance: 535.5,
      pendingReconciliation: 2,
    });
    const sql: Prisma.Sql = prisma.$queryRaw.mock.calls[0][0];
    expect(sql.values).toEqual(['company', 'period']);
    for (const field of ['netAmount', 'taxAmount', 'totalAmount']) {
      expect(sql.text).toContain(
        `CASE WHEN type = 'NOTA_CREDITO' THEN -ABS("${field}") ELSE ABS("${field}") END`,
      );
    }
    expect(sql.text).toContain('COUNT(*)::int');
    expect(sql.text).toContain('GROUP BY direction');
    expect(sql.text).toContain('"companyId" = $1::uuid');
    expect(sql.text).toContain('"fiscalPeriodId" = $2::uuid');
  });

  it('returns zero totals for absent directions and supports the company-wide query', async () => {
    const { prisma } = setup();
    prisma.$queryRaw.mockResolvedValue([]);
    expect(await taxDocumentTotals(prisma, 'company')).toEqual({
      EMITIDO: { count: 0, netTotal: 0, taxTotal: 0, total: 0 },
      RECIBIDO: { count: 0, netTotal: 0, taxTotal: 0, total: 0 },
    });
    expect(prisma.$queryRaw.mock.calls[0][0].values).toEqual(['company']);
  });
});
