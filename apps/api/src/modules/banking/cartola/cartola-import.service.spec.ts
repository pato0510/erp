import { CartolaImportService } from './cartola-import.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RlsService } from '../../common/rls/rls.service';
import { StorageService } from '../../common/storage/storage.service';

// FR-H06 — the cartola parser reads Chilean amounts through the shared parser.
describe('CartolaImportService.parseCartola — Chilean amounts (FR-H06)', () => {
  const service = new CartolaImportService(
    {} as PrismaService,
    {} as RlsService,
    {} as StorageService,
  );
  const csv = (header: string, line: string) =>
    service.parseCartola(Buffer.from(`${header}\n${line}\n`, 'utf8'), 'text/csv');

  it.each([
    ['"1.234.567"', 1234567],
    ['"1.234.567,89"', 1234567.89],
    ['1234567', 1234567],
    ['"-1.000"', -1000],
  ])('generic monto %s → %p', (monto, expected) => {
    const res = csv('fecha,descripcion,monto,saldo', `01/04/2026,ABONO,${monto},`);
    expect(res.errors).toEqual([]);
    expect(res.movements[0].amount).toBe(expected);
  });

  it('cargo "1.234.567" is a debit of 1234567 and saldo "15.000.000" is read whole', () => {
    const res = csv(
      'Fecha,Descripcion,Cargo,Abono,Saldo',
      '01/04/2026,PAGO,"1.234.567",,"15.000.000"',
    );
    expect(res.errors).toEqual([]);
    expect(res.movements[0]).toMatchObject({ amount: -1234567, type: 'DEBIT', balance: 15000000 });
  });

  it.each([
    ['monto', 'fecha,descripcion,monto', '01/04/2026,ABONO,"1.5"', 'monto'],
    ['abono', 'Fecha,Descripcion,Cargo,Abono,Saldo', '01/04/2026,ABONO,,"1.23",', 'monto'],
    ['saldo', 'Fecha,Descripcion,Cargo,Abono,Saldo', '01/04/2026,ABONO,,1000,"1.5"', 'saldo'],
  ])('ambiguous %s → row error, nothing imported', (_label, header, line, field) => {
    const res = csv(header, line);
    expect(res.movements).toEqual([]);
    expect(res.errors).toHaveLength(1);
    expect(res.errors[0]).toMatchObject({ row: 2, field });
    expect(res.errors[0].message).toContain('1.234.567,89');
  });
});
