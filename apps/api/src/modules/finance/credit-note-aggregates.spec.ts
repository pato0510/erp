import * as ExcelJS from 'exceljs';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma/prisma.service';
import { RlsService } from '../common/rls/rls.service';
import { AccountAttributionReadService } from '../comercial/attribution-read/attribution-read.service';
import { CampaignLookupService } from '../marketing/campaigns/campaign-lookup.service';
import { CashflowService } from '../cashflow/cashflow.service';
import { MovementsService } from '../movements/movements.service';
import { ReportsService } from '../reports/reports.service';
import { AlertsService } from '../alerts/alerts.service';

// The persisted amounts represent invoice, credit note and debit note, respectively.
// These existing consumers must preserve the sign, including a negative net period.
function setup(negativeNet = false) {
  const rows = [
    { type: 'INCOME', amount: 1000 },
    { type: 'INCOME', amount: negativeNet ? -1300 : -200 },
    { type: 'INCOME', amount: 100 },
    { type: 'EXPENSE', amount: 500 },
    { type: 'EXPENSE', amount: negativeNet ? -650 : -100 },
    { type: 'EXPENSE', amount: 50 },
  ].map((row) => ({
    ...row,
    amount: new Prisma.Decimal(row.amount),
    status: 'CONFIRMED',
    date: new Date('2026-11-15'),
    description: 'FR-H07 fixture',
    categoryId: row.type,
    category: { name: row.type },
    counterparty: null,
    costCenter: null,
    currency: 'CLP',
  }));
  const aggregate = jest.fn(async ({ where }) => {
    expect(where).toMatchObject({
      companyId: 'company',
      fiscalPeriodId: 'period',
      status: 'CONFIRMED',
    });
    expect(where.amount).toBeUndefined();
    return {
      _sum: {
        amount: Prisma.Decimal.sum(
          ...rows.filter((r) => r.type === where.type).map((r) => r.amount),
        ),
      },
    };
  });
  const prisma = {
    movement: {
      aggregate,
      findMany: jest.fn().mockResolvedValue(rows),
      count: jest.fn(async ({ where }) => (where.status === 'DRAFT' ? 0 : rows.length)),
      groupBy: jest.fn(async () => [
        { categoryId: 'EXPENSE', _sum: { amount: negativeNet ? -100 : 450 } },
      ]),
    },
    accountBalance: {
      findMany: jest
        .fn()
        .mockResolvedValue([{ openingBalance: 100, bankAccount: { name: 'Caja', type: 'CASH' } }]),
    },
    bankAccount: { findMany: jest.fn().mockResolvedValue([]) },
    commitment: {
      findMany: jest.fn().mockResolvedValue([]),
      aggregate: jest.fn().mockResolvedValue({ _count: 0, _sum: { amount: 0 } }),
    },
    company: { findUnique: jest.fn().mockResolvedValue({ name: 'FR-H07 fixture' }) },
    fiscalPeriod: { findFirst: jest.fn().mockResolvedValue({ id: 'period', name: 'Noviembre' }) },
    category: { findMany: jest.fn().mockResolvedValue([{ id: 'EXPENSE', name: 'EXPENSE' }]) },
    alert: {
      count: jest.fn().mockResolvedValue(0),
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn(),
    },
    alertThreshold: {
      upsert: jest.fn().mockResolvedValue({
        lowCashThreshold: 600,
        commitmentDaysWarning: 7,
        commitmentDaysCritical: 3,
      }),
    },
  };
  const db = prisma as unknown as PrismaService;
  return {
    prisma,
    movements: new MovementsService(db, {} as RlsService),
    cashflow: new CashflowService(
      db,
      {} as RlsService,
      {} as AccountAttributionReadService,
      {} as CampaignLookupService,
    ),
    reports: new ReportsService(db),
    alerts: new AlertsService(db),
  };
}

async function workbook(buffer: Buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as Parameters<typeof wb.xlsx.load>[0]);
  return wb;
}

describe('FR-H07 existing movement aggregates', () => {
  it.each([false, true])(
    'preserves signed income/expense in summary and cashflow (negative net=%s)',
    async (negative) => {
      const h = setup(negative);
      const income = negative ? -200 : 900;
      const expense = negative ? -100 : 450;
      expect(await h.movements.getSummary('company', 'period')).toMatchObject({
        totalIncome: income,
        totalExpense: expense,
        balance: income - expense,
      });
      expect(await h.cashflow.getConsolidatedCash('company', 'period')).toMatchObject({
        openingBalance: 100,
        totalIncome: income,
        totalExpense: expense,
        totalCash: 100 + income - expense,
      });
      expect(await h.cashflow.getFreeCash('company', 'period')).toMatchObject({
        totalCash: 100 + income - expense,
        freeCash: 100 + income - expense,
      });
    },
  );

  it.each([false, true])(
    'nets credit notes in both Excel exports and executive summary (negative net=%s)',
    async (negative) => {
      const h = setup(negative);
      const income = negative ? -200 : 900;
      const expense = negative ? -100 : 450;
      const exported = await workbook(
        await h.reports.exportMovementsExcel('company', { fiscalPeriodId: 'period' }),
      );
      expect(exported.getWorksheet('Movimientos')?.getCell('K3').value).toBe(
        negative ? -1300 : -200,
      );
      expect(exported.getWorksheet('Resumen')?.getCell('B2').value).toBe(income);
      expect(exported.getWorksheet('Resumen')?.getCell('B3').value).toBe(expense);
      expect(exported.getWorksheet('Resumen')?.getCell('B4').value).toBe(income - expense);
      const cash = await workbook(await h.reports.exportCashflowExcel('company', 'period'));
      expect(cash.getWorksheet('Posición de Caja')?.getCell('B3').value).toBe(income);
      expect(cash.getWorksheet('Posición de Caja')?.getCell('B4').value).toBe(expense);
      expect(cash.getWorksheet('Posición de Caja')?.getCell('B7').value).toBe(
        100 + income - expense,
      );
      const executive = await h.reports.generateExecutiveSummary('company', 'period');
      expect(executive.movements).toMatchObject({ income, expense, balance: income - expense });
      expect(executive.cash).toMatchObject({
        total: 100 + income - expense,
        free: 100 + income - expense,
      });
      expect(executive.topCategories[0].total).toBe(expense);
    },
  );

  it('uses net movements when deciding and recording a low-cash alert', async () => {
    const h = setup();
    // Before correction cash was 750 (above 600); corrected cash is 550.
    expect(await h.alerts.generateAlerts('company', 'period')).toEqual({
      generated: 1,
      alerts: ['LOW_CASH_BALANCE'],
    });
    expect(h.prisma.alert.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        type: 'LOW_CASH_BALANCE',
        metadata: { totalCash: 550, threshold: 600 },
      }),
    });
  });
});
