import { DocumentType, Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma/prisma.service';
import { ReconciliationEngine } from './reconciliation.engine';

const date = new Date('2026-11-15T00:00:00Z');
function movement(amount = 100) {
  return {
    id: 'movement',
    type: 'INCOME',
    amount: new Prisma.Decimal(amount),
    date,
    fiscalPeriodId: 'period',
  };
}
function document(type: DocumentType = 'FACTURA_ELECTRONICA', reconciled = false) {
  return {
    id: 'doc',
    type,
    direction: 'EMITIDO',
    totalAmount: new Prisma.Decimal(100),
    netAmount: new Prisma.Decimal(100),
    taxAmount: new Prisma.Decimal(0),
    issueDate: date,
    fiscalPeriodId: 'period',
    movementId: 'movement',
    isReconciled: reconciled,
  };
}
function setup(
  movements: ReturnType<typeof movement>[],
  docs: ReturnType<typeof document>[],
  bankAmount?: number,
) {
  const prisma = {
    movement: { findMany: jest.fn().mockResolvedValue(movements), update: jest.fn() },
    taxDocument: {
      findMany: jest.fn(async ({ where, select }) => {
        expect(where.companyId).toBe('company');
        if (select?.movementId) return docs.filter((d) => where.type.in.includes(d.type));
        return docs.filter((d) => !d.isReconciled);
      }),
      update: jest.fn(),
    },
    externalBankMovement: {
      findMany: jest.fn().mockResolvedValue(
        bankAmount === undefined
          ? []
          : [
              {
                id: 'bank',
                type: 'CREDIT',
                amount: new Prisma.Decimal(bankAmount),
                date,
                isReconciled: false,
              },
            ],
      ),
      update: jest.fn(),
    },
    reconciliationMatch: { create: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    $transaction: jest.fn(async (ops) => Promise.all(ops)),
  };
  return { prisma, engine: new ReconciliationEngine(prisma as unknown as PrismaService) };
}

describe('FR-H07 automatic reconciliation exclusions', () => {
  it.each([100, undefined])(
    'ignores negative movements against bank/document (bank=%s)',
    async (bank) => {
      const h = setup([movement(-100)], bank === undefined ? [document()] : [], bank);
      expect(await h.engine.runExactMatching('company', 'period')).toBe(0);
      expect(h.prisma.reconciliationMatch.create).not.toHaveBeenCalled();
      expect(h.prisma.movement.update).not.toHaveBeenCalled();
    },
  );

  it.each(['NOTA_CREDITO', 'NOTA_DEBITO'] as const)(
    'excludes %s documents from exact bank, document and heuristic matching',
    async (type) => {
      for (const [movements, bank] of [
        [[], 100],
        [[movement()], undefined],
      ] as const) {
        const h = setup([...movements], [document(type)], bank);
        expect(await h.engine.runExactMatching('company', 'period')).toBe(0);
        expect(h.prisma.reconciliationMatch.create).not.toHaveBeenCalled();
      }
      const h = setup([], [document(type)], 103);
      expect(await h.engine.runHeuristicMatching('company', 'period')).toBe(0);
      expect(h.prisma.taxDocument.update).not.toHaveBeenCalled();
      expect(h.prisma.reconciliationMatch.create).not.toHaveBeenCalled();
    },
  );

  it.each(['NOTA_CREDITO', 'NOTA_DEBITO'] as const)(
    'excludes positive movements linked to already reconciled %s documents',
    async (type) => {
      const h = setup([movement()], [document(type, true)], 100);
      expect(await h.engine.runExactMatching('company', 'period')).toBe(0);
      expect(h.prisma.reconciliationMatch.create).not.toHaveBeenCalled();
      expect(h.prisma.externalBankMovement.update).not.toHaveBeenCalled();
    },
  );

  it('keeps ordinary bank/movement exact matching', async () => {
    const h = setup([movement()], [], 100);
    expect(await h.engine.runExactMatching('company', 'period')).toBe(1);
    expect(h.prisma.reconciliationMatch.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        movementId: 'movement',
        externalMovementId: 'bank',
        amountDifference: 0,
      }),
    });
  });

  it('keeps invoice/document exact and heuristic matching', async () => {
    const exact = setup([movement()], [document()]);
    expect(await exact.engine.runExactMatching('company', 'period')).toBe(1);
    const fuzzy = setup([], [document()], 103);
    expect(await fuzzy.engine.runHeuristicMatching('company', 'period')).toBe(1);
  });
});
