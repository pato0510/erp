import { PrismaService } from '../common/prisma/prisma.service';
import { AlertsService } from '../alerts/alerts.service';
import { ReconciliationService } from '../reconciliation/reconciliation.service';
import { TaxService } from '../tax/tax.service';
import { DashboardService } from './dashboard.service';
import { GoalsService } from './goals.service';

const period = {
  id: 'period',
  companyId: 'company',
  year: 2026,
  month: 11,
  name: 'Noviembre',
  status: 'OPEN',
};
const rows = [
  { type: 'INCOME', amount: 1190 },
  { type: 'INCOME', amount: -238 },
  { type: 'INCOME', amount: 119 },
  { type: 'EXPENSE', amount: 595 },
  { type: 'EXPENSE', amount: -119 },
  { type: 'EXPENSE', amount: 59.5 },
].map((m) => ({ ...m, fiscalPeriod: period, date: new Date('2026-11-15'), categoryId: m.type }));

describe('FR-H07 dashboard signed totals', () => {
  function setup() {
    const prisma = {
      fiscalPeriod: { findFirst: jest.fn().mockResolvedValue(period) },
      movement: {
        findMany: jest.fn().mockResolvedValue(rows),
        aggregate: jest.fn(async ({ where }) => ({
          _sum: {
            amount: rows.filter((m) => m.type === where.type).reduce((sum, m) => sum + m.amount, 0),
          },
        })),
        groupBy: jest.fn(async ({ where }) => [
          {
            categoryId: where.type,
            _sum: {
              amount: rows
                .filter((m) => m.type === where.type)
                .reduce((sum, m) => sum + m.amount, 0),
            },
          },
        ]),
        count: jest.fn().mockResolvedValue(rows.length),
      },
      accountBalance: {
        findMany: jest.fn().mockResolvedValue([]),
        aggregate: jest.fn().mockResolvedValue({ _sum: { openingBalance: 0 } }),
      },
      commitment: {
        aggregate: jest.fn().mockResolvedValue({ _count: 0, _sum: { amount: 0 } }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      category: { findMany: jest.fn().mockResolvedValue([]) },
      alert: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const tax = {
      getSummary: jest.fn().mockResolvedValue({
        emitidos: { total: 1071 },
        recibidos: { total: 535.5 },
        balance: 535.5,
        pendingReconciliation: 0,
      }),
    };
    const alerts = {
      getAlertCounts: jest.fn().mockResolvedValue({}),
      findAll: jest.fn().mockResolvedValue([]),
    };
    const service = new DashboardService(
      prisma as unknown as PrismaService,
      alerts as unknown as AlertsService,
      tax as unknown as TaxService,
      { getKpis: jest.fn().mockResolvedValue({}) } as unknown as ReconciliationService,
      { getGoals: jest.fn().mockResolvedValue(null) } as unknown as GoalsService,
    );
    return { service, tax, prisma };
  }

  it('reduces monthly income and expense independently and delegates net fiscal totals', async () => {
    const { service, tax } = setup();
    const result = await service.getDashboardData('company', 'period');
    expect(result.movements).toMatchObject({
      totalIncome: 1071,
      totalExpense: 535.5,
      balance: 535.5,
    });
    expect(result.cash).toMatchObject({ totalCash: 535.5, freeCash: 535.5 });
    expect(result.categories.topIncome[0]).toMatchObject({ total: 1071, percentage: 100 });
    expect(result.categories.topExpenses[0]).toMatchObject({ total: 535.5, percentage: 100 });
    expect(result.tax).toEqual({
      emitidosTotal: 1071,
      recibidosTotal: 535.5,
      balance: 535.5,
      pendingReconciliation: 0,
    });
    expect(tax.getSummary).toHaveBeenCalledWith('company', 'period');
  });

  it('reduces annual/monthly buckets, multiyear totals and realtime cash', async () => {
    const { service } = setup();
    const annual = await service.getAnnualData('company', 2026);
    expect(annual.months[10]).toMatchObject({
      income: 1071,
      expense: 535.5,
      margin: 50,
      hasData: true,
    });
    expect(annual.totals).toMatchObject({
      income: 1071,
      expense: 535.5,
      result: 535.5,
      margin: 50,
    });
    expect(annual.categories.topIncome[0]).toMatchObject({ total: 1071, percentage: 100 });
    expect(annual.categories.topExpenses[0]).toMatchObject({ total: 535.5, percentage: 100 });
    const history = await service.getMultiYearData('company', 2026, 2026);
    expect(history.totals).toMatchObject({
      income: 1071,
      expense: 535.5,
      result: 535.5,
      margin: 50,
    });
    expect(await service.getRealTimeCash('company')).toMatchObject({
      totalCash: 535.5,
      freeCash: 535.5,
    });
  });
});
