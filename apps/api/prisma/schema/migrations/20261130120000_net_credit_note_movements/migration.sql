-- FR-H07: correct only positive SII credit-note movements. Fiscal source rows stay intact.
-- ENGINE_USER_ID: CLAUDE.md, "Doctrina nueva — auditar FLUJOS" (OPS-022 convention).
-- The existing audit_movements trigger records old/new rows and the company below.
DO $$
DECLARE
  company_id uuid;
  changed_rows bigint;
  total_changed bigint := 0;
  previous_company text := current_setting('audit.company_id', true);
  previous_user text := current_setting('audit.user_id', true);
BEGIN
  PERFORM set_config('audit.user_id', '00000000-0000-0000-0000-000000000000', true);
  FOR company_id IN
    SELECT DISTINCT m."companyId"
    FROM movements AS m
    WHERE m.source = 'TAX_SYNC' AND m.amount > 0
      AND EXISTS (
        SELECT 1 FROM tax_documents AS d
        WHERE d."movementId" = m.id AND d."companyId" = m."companyId"
          AND d.type = 'NOTA_CREDITO'
      )
  LOOP
    PERFORM set_config('audit.company_id', company_id::text, true);
    UPDATE movements AS m
    SET amount = -m.amount
    WHERE m."companyId" = company_id
      AND m.source = 'TAX_SYNC' AND m.amount > 0
      AND EXISTS (
        SELECT 1 FROM tax_documents AS d
        WHERE d."movementId" = m.id AND d."companyId" = m."companyId"
          AND d.type = 'NOTA_CREDITO'
      );
    GET DIAGNOSTICS changed_rows = ROW_COUNT;
    total_changed := total_changed + changed_rows;
  END LOOP;
  -- Avoid leaking the final company's audit context into subsequent statements.
  PERFORM set_config('audit.company_id', COALESCE(previous_company, ''), true);
  PERFORM set_config('audit.user_id', COALESCE(previous_user, ''), true);
  RAISE NOTICE 'FR-H07: corrected % movement(s)', total_changed;
END;
$$;
