-- FR-H07: ejecutar ANTES del merge; una sentencia, solo agregados, sin datos personales.
-- Año = issueDate del documento. EMITIDO reduce ingresos; RECIBIDO reduce egresos.
-- El delta aplica únicamente a TAX_SYNC positivos, igual que la migración.
-- Con el inventario de 2026-11-24 (todos CONFIRMED y vínculo 1:1), es el cambio
-- de los totales actuales. Si los estados/vínculos cambian, revisar su participación.
SELECT
  d.direction AS direccion,
  EXTRACT(YEAR FROM d."issueDate")::int AS anio,
  COUNT(*) AS notas_credito,
  SUM(d."totalAmount") AS total_documentos,
  COALESCE(SUM(m.amount), 0) AS total_movimientos_vinculados,
  -2 * COALESCE(SUM(m.amount) FILTER (WHERE m.source = 'TAX_SYNC' AND m.amount > 0), 0)
    AS cambio_total_de_la_direccion
FROM tax_documents AS d
LEFT JOIN movements AS m
  ON m.id = d."movementId"
 AND m."companyId" = d."companyId"
WHERE d.type = 'NOTA_CREDITO'
GROUP BY d.direction, EXTRACT(YEAR FROM d."issueDate")
ORDER BY direccion, anio;
