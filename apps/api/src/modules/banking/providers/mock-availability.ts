/* FR-H05 — the mock bank provider fabricates movements and balances. It exists for local
   development only: in production its 6-hourly cron would add fake external movements and
   overwrite the period's opening balance. Repo convention: NODE_ENV (webpack inlines it from
   `--node-env`: `nx build api` → production, `nx serve api` → development; Jest → test).
   Fail-closed: anything other than development/test (production, staging, unset) has no mock. */
export const MOCK_BANK_PROVIDER = 'mock';

export const MOCK_BANK_PROVIDER_UNAVAILABLE =
  'El proveedor de simulación (Mock) solo está disponible en desarrollo local. ' +
  'Aún no hay un proveedor bancario real disponible.';

export function isMockBankProviderAvailable(nodeEnv: string | undefined = process.env.NODE_ENV) {
  return nodeEnv === 'development' || nodeEnv === 'test';
}

/** False only for a mock connection where the mock is unavailable: nothing may sync it. */
export function isBankProviderUsable(
  provider: string,
  nodeEnv: string | undefined = process.env.NODE_ENV,
) {
  return provider !== MOCK_BANK_PROVIDER || isMockBankProviderAvailable(nodeEnv);
}
