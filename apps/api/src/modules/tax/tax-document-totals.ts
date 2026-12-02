import { DocumentDirection, Prisma } from '@prisma/client';

interface DirectionTotals {
  count: number;
  netTotal: number;
  taxTotal: number;
  total: number;
}

/** FR-H07: fiscal rows remain as reported; only financial aggregates net credit notes. */
export async function taxDocumentTotals(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  companyId: string,
  fiscalPeriodId?: string,
): Promise<Record<DocumentDirection, DirectionTotals>> {
  // ABS is applied per row, not to a group sum: mixed provider signs must not cancel.
  const rows = await db.$queryRaw<
    {
      direction: DocumentDirection;
      count: number;
      netTotal: Prisma.Decimal;
      taxTotal: Prisma.Decimal;
      total: Prisma.Decimal;
    }[]
  >(Prisma.sql`
    SELECT direction, COUNT(*)::int AS count,
      SUM(CASE WHEN type = 'NOTA_CREDITO' THEN -ABS("netAmount") ELSE ABS("netAmount") END) AS "netTotal",
      SUM(CASE WHEN type = 'NOTA_CREDITO' THEN -ABS("taxAmount") ELSE ABS("taxAmount") END) AS "taxTotal",
      SUM(CASE WHEN type = 'NOTA_CREDITO' THEN -ABS("totalAmount") ELSE ABS("totalAmount") END) AS total
    FROM tax_documents
    WHERE "companyId" = ${companyId}::uuid
      ${fiscalPeriodId ? Prisma.sql`AND "fiscalPeriodId" = ${fiscalPeriodId}::uuid` : Prisma.empty}
    GROUP BY direction
  `);
  const totals = {
    EMITIDO: { count: 0, netTotal: 0, taxTotal: 0, total: 0 },
    RECIBIDO: { count: 0, netTotal: 0, taxTotal: 0, total: 0 },
  };
  for (const row of rows) {
    totals[row.direction] = {
      count: row.count,
      netTotal: Number(row.netTotal),
      taxTotal: Number(row.taxTotal),
      total: Number(row.total),
    };
  }
  return totals;
}
