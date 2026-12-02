import { MovementImportService } from './movement-import.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RlsService } from '../../common/rls/rls.service';
import { StorageService } from '../../common/storage/storage.service';

// FR-H06 — the movement import reads Chilean amounts through the shared parser.
describe('MovementImportService.validateRows — Chilean amounts (FR-H06)', () => {
  const prisma = {
    category: { findMany: jest.fn().mockResolvedValue([]) },
    counterparty: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const service = new MovementImportService(
    prisma as unknown as PrismaService,
    {} as RlsService,
    {} as StorageService,
  );

  const row = (monto: string | number) => ({
    fecha: '01/04/2026',
    tipo: 'EGRESO',
    monto,
    descripcion: 'Pago proveedor',
  });

  it.each([
    ['1.234.567', 1234567],
    ['1.234.567,89', 1234567.89],
    ['1234567', 1234567],
    [1234567, 1234567],
  ])('%p → amount %p', async (monto, expected) => {
    const { validRows, errors } = await service.validateRows([row(monto)], 'c1');
    expect(errors).toEqual([]);
    expect(validRows[0].amount).toBe(expected);
  });

  it.each(['1.5', '1.23', '1234567.89'])(
    '%p → row error naming the value, no row imported',
    async (monto) => {
      const { validRows, errors } = await service.validateRows([row(monto)], 'c1');
      expect(validRows).toEqual([]);
      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatchObject({ row: 2, field: 'monto' });
      expect(errors[0].message).toContain(`"${monto}"`);
      expect(errors[0].message).toContain('1.234.567,89');
    },
  );

  it('negatives stay rejected for movements ("-1.000" → row error)', async () => {
    const { validRows, errors } = await service.validateRows([row('-1.000')], 'c1');
    expect(validRows).toEqual([]);
    expect(errors[0]).toMatchObject({ field: 'monto' });
  });
});
