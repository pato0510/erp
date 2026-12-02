'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Receipt,
  RefreshCw,
  TrendingUp,
  TrendingDown,
  Scale,
  AlertCircle,
  CheckCircle,
  Search,
  ShieldCheck,
  Tag,
  X,
} from 'lucide-react';
import { useFiscalPeriods, useFiscalPeriodSelection } from '../../../hooks/useFiscalPeriods';
import { FiscalPeriodNotice } from '../../../components/shared/PeriodSelector';
import { apiClient } from '../../../lib/api';
import { formatCLP, formatDate, formatRelativeDate, formatRUT } from '../../../lib/formatters';
import { useAuth } from '../../../hooks/useAuth';
import { Toast } from '../../../components/shared/Toast';
import { TaxDocumentTypeBadge } from '../../../components/tax/TaxDocumentTypeBadge';

const MONTH_SHORT = [
  'Ene',
  'Feb',
  'Mar',
  'Abr',
  'May',
  'Jun',
  'Jul',
  'Ago',
  'Sep',
  'Oct',
  'Nov',
  'Dic',
];

type Direction = 'EMITIDO' | 'RECIBIDO';
type Tab = 'EMITIDO' | 'RECIBIDO' | 'ALL';

interface TaxDocument {
  id: string;
  type: string;
  direction: Direction;
  folio: number;
  issuerRut: string;
  issuerName: string;
  receiverRut: string;
  receiverName: string;
  issueDate: string;
  netAmount: string;
  taxAmount: string;
  totalAmount: string;
  status: string;
  isReconciled: boolean;
}

interface Paginated<T> {
  data: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

interface Summary {
  emitidos: { count: number; netTotal: number; taxTotal: number; total: number };
  recibidos: { count: number; netTotal: number; taxTotal: number; total: number };
  balance: number;
  pendingReconciliation: number;
  lastSync: { emitidos: string | null; recibidos: string | null };
}

interface PendingCategorizationDoc {
  id: string;
  type: string;
  direction: Direction;
  folio: number;
  issuerName: string;
  issuerRut: string;
  receiverName: string;
  receiverRut: string;
  issueDate: string;
  totalAmount: string;
  movementId: string | null;
  movementType: 'INCOME' | 'EXPENSE' | null;
  currentCategoryId: string | null;
}

interface CategoryOption {
  id: string;
  name: string;
  type: 'INCOME' | 'EXPENSE';
}

interface SyncResultSummary {
  documentsSynced: number;
  movementsCreated: number;
}

const STATUS_BADGES: Record<string, { label: string; cls: string }> = {
  PENDING: { label: 'Pendiente', cls: 'bg-yellow-100 text-yellow-700' },
  ACCEPTED: { label: 'Aceptado', cls: 'bg-green-100 text-green-700' },
  REJECTED: { label: 'Rechazado', cls: 'bg-red-100 text-red-700' },
  CANCELLED: { label: 'Anulado', cls: 'bg-subtle text-fg-secondary' },
};

const PAGE_SIZE = 20;

function SummaryCard({
  title,
  value,
  subtitle,
  icon: Icon,
  color,
}: {
  title: string;
  value: string;
  subtitle?: string;
  icon: React.ElementType;
  color: string;
}) {
  return (
    <div className="bg-card rounded-xl border border-line p-5 shadow-sm">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm text-fg-secondary" style={{ fontWeight: 500 }}>
            {title}
          </p>
          <p className={`amount text-[26px] mt-1 leading-tight ${color}`}>{value}</p>
          {subtitle && (
            <p className="text-xs text-fg-muted mt-1" style={{ fontWeight: 300 }}>
              {subtitle}
            </p>
          )}
        </div>
        <div
          className={`p-2.5 rounded-lg ${color.replace('text-', 'bg-').replace('600', '100').replace('500', '100')}`}
        >
          <Icon size={20} className={color} />
        </div>
      </div>
    </div>
  );
}

export default function TributarioPage() {
  // FR-H03 — the selected company's own name and RUT (from /auth/me), never a hardcoded one.
  const { companies } = useAuth();
  const selectedCompanyId = apiClient.getCompanyId();
  const currentCompany =
    companies.find((company) => company.companyId === selectedCompanyId) ?? null;
  const fiscalPeriods = useFiscalPeriods();
  const { periodId, setPeriodId } = useFiscalPeriodSelection(fiscalPeriods);
  const selectedPeriod = fiscalPeriods.periods.find((period) => period.id === periodId);
  const selectedYear = selectedPeriod?.year;
  const selectedMonth = selectedPeriod?.month;
  const yearPeriods = fiscalPeriods.periods.filter((period) => period.year === selectedYear);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [documents, setDocuments] = useState<Paginated<TaxDocument> | null>(null);
  const [tab, setTab] = useState<Tab>('EMITIDO');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [isSummaryLoading, setIsSummaryLoading] = useState(true);
  const [isDocsLoading, setIsDocsLoading] = useState(true);
  const [syncingAction, setSyncingAction] = useState<'EMITIDO' | 'RECIBIDO' | 'ALL' | null>(null);
  const [isBackfillingGiro, setIsBackfillingGiro] = useState(false);
  const [isTestingConnection, setIsTestingConnection] = useState(false);
  const [toast, setToast] = useState<{
    message: string;
    type: 'success' | 'error' | 'info';
  } | null>(null);
  const [lastSyncSummary, setLastSyncSummary] = useState<SyncResultSummary | null>(null);
  const [pending, setPending] = useState<PendingCategorizationDoc[]>([]);
  const [isPendingLoading, setIsPendingLoading] = useState(true);
  const [categorizingDoc, setCategorizingDoc] = useState<PendingCategorizationDoc | null>(null);

  const reloadRef = useRef<(() => void) | null>(null);

  const loadSummary = useCallback(async () => {
    if (!periodId) {
      setSummary(null);
      setIsSummaryLoading(false);
      return;
    }
    setIsSummaryLoading(true);
    try {
      // Always pin to a specific period — the tributario summary must never
      // fall back to company-wide totals.
      const res = await apiClient.get<Summary>(`/api/tax/summary?fiscalPeriodId=${periodId}`);
      setSummary(res);
    } catch {
      /* handled */
    } finally {
      setIsSummaryLoading(false);
    }
  }, [periodId]);

  const loadDocuments = useCallback(async () => {
    if (!periodId) {
      setDocuments(null);
      setIsDocsLoading(false);
      return;
    }
    setIsDocsLoading(true);
    try {
      const params = new URLSearchParams();
      if (tab !== 'ALL') params.set('direction', tab);
      if (periodId) params.set('fiscalPeriodId', periodId);
      if (search.trim()) params.set('search', search.trim());
      params.set('page', String(page));
      params.set('limit', String(PAGE_SIZE));
      const res = await apiClient.get<Paginated<TaxDocument>>(
        `/api/tax/documents?${params.toString()}`,
      );
      setDocuments(res);
    } catch {
      /* handled */
    } finally {
      setIsDocsLoading(false);
    }
  }, [tab, periodId, search, page]);

  const loadPending = useCallback(async () => {
    setIsPendingLoading(true);
    try {
      const res = await apiClient.get<PendingCategorizationDoc[]>(
        '/api/tax/pending-categorization',
      );
      setPending(res);
    } catch {
      /* handled */
    } finally {
      setIsPendingLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  useEffect(() => {
    loadDocuments();
  }, [loadDocuments]);

  useEffect(() => {
    loadPending();
  }, [loadPending]);

  const handleTestConnection = async () => {
    setIsTestingConnection(true);
    try {
      const res = await apiClient.post<{ ok: boolean; message: string }>(
        '/api/tax/test-connection',
      );
      setToast({
        message: res.message,
        type: res.ok ? 'success' : 'error',
      });
    } catch (err) {
      setToast({
        message: err instanceof Error ? err.message : 'Error al probar la conexión',
        type: 'error',
      });
    } finally {
      setIsTestingConnection(false);
    }
  };

  // Reset page when tab / filters change
  useEffect(() => {
    setPage(1);
  }, [tab, periodId, search]);

  reloadRef.current = () => {
    loadSummary();
    loadDocuments();
    loadPending();
  };

  const handleBackfillGiro = async () => {
    setIsBackfillingGiro(true);
    try {
      const { updated } = await apiClient.post<{ updated: number }>(
        '/api/tax/counterparty-giro/backfill',
        {},
      );
      setToast({ message: `Giros completados: ${updated}`, type: 'success' });
    } catch (err) {
      setToast({
        message: err instanceof Error ? err.message : 'Error al recuperar giros desde SII',
        type: 'error',
      });
    } finally {
      setIsBackfillingGiro(false);
    }
  };

  const handleSync = async (action: 'EMITIDO' | 'RECIBIDO' | 'ALL') => {
    if (!periodId || periodId.trim() === '') {
      setToast({
        message: 'Selecciona un período fiscal antes de sincronizar',
        type: 'info',
      });
      return;
    }
    setSyncingAction(action);
    try {
      if (action === 'ALL') {
        const res = await apiClient.post<{
          totalSynced: number;
          totalSkipped: number;
          totalMovementsCreated: number;
          emitidos?: { errors?: { folio: number; message: string }[] };
          recibidos?: { errors?: { folio: number; message: string }[] };
        }>('/api/tax/sync-all', { fiscalPeriodId: periodId });

        // `syncDocuments` swallows provider errors and returns them in the
        // errors array rather than throwing. If we synced nothing AND the
        // service reported at least one error, surface it — otherwise the
        // user sees "0 nuevos" with no context on why.
        const firstError =
          res.emitidos?.errors?.[0]?.message ?? res.recibidos?.errors?.[0]?.message;
        if ((res.totalSynced ?? 0) === 0 && firstError) {
          setToast({ message: `Sync falló: ${firstError}`, type: 'error' });
          setLastSyncSummary(null);
        } else {
          const synced = res.totalSynced ?? 0;
          const movementsCreated = res.totalMovementsCreated ?? 0;
          setLastSyncSummary({ documentsSynced: synced, movementsCreated });
          setToast({
            message: `${synced} documentos SII + ${movementsCreated} movimientos creados`,
            type: 'success',
          });
        }
      } else {
        const res = await apiClient.post<{
          synced: number;
          skipped: number;
          movementsCreated: number;
          errors?: { folio: number; message: string }[];
        }>('/api/tax/sync', { fiscalPeriodId: periodId, direction: action });

        const firstError = res.errors?.[0]?.message;
        if ((res.synced ?? 0) === 0 && firstError) {
          setToast({ message: `Sync falló: ${firstError}`, type: 'error' });
          setLastSyncSummary(null);
        } else {
          const synced = res.synced ?? 0;
          const movementsCreated = res.movementsCreated ?? 0;
          setLastSyncSummary({ documentsSynced: synced, movementsCreated });
          setToast({
            message: `${synced} documentos SII + ${movementsCreated} movimientos creados`,
            type: 'success',
          });
        }
      }
      reloadRef.current?.();
    } catch (err) {
      setToast({
        message: err instanceof Error ? err.message : 'Error en sincronización',
        type: 'error',
      });
    } finally {
      setSyncingAction(null);
    }
  };

  const balanceColor = summary && summary.balance >= 0 ? 'text-green-600' : 'text-red-500';

  const lastSyncLabel = (() => {
    if (!summary) return null;
    const dates = [summary.lastSync.emitidos, summary.lastSync.recibidos]
      .filter((d): d is string => !!d)
      .map((d) => new Date(d).getTime());
    if (dates.length === 0) return null;
    const latest = new Date(Math.max(...dates));
    return formatRelativeDate(latest.toISOString());
  })();

  const siiStatusText = !periodId
    ? null
    : isSummaryLoading
      ? 'Consultando la última sincronización…'
      : lastSyncLabel
        ? `Última sincronización exitosa: ${lastSyncLabel}`
        : 'Sin sincronizaciones exitosas registradas';

  return (
    <div>
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}

      {/* Header */}
      <div className="flex items-start justify-between mb-6 flex-wrap gap-3">
        <div>
          <h1 className="text-2xl text-fg flex items-center gap-2">
            <Receipt size={24} className="text-fg-secondary" /> Tributario
          </h1>
          <p className="text-fg-secondary text-sm mt-1">
            Facturación electrónica y documentos tributarios sincronizados desde SII
          </p>
        </div>
      </div>

      {/* Period picker — year row then month row */}
      <div className="bg-card rounded-xl border border-line p-4 mb-4 space-y-3">
        <div>
          <p className="text-xs text-fg-secondary mb-2 font-medium uppercase tracking-wider">Año</p>
          <div className="flex gap-2 overflow-x-auto pb-1 -mb-1">
            {fiscalPeriods.years.map((y) => {
              const active = selectedYear === y;
              return (
                <button
                  key={y}
                  onClick={() => {
                    const period =
                      fiscalPeriods.periods.find(
                        (p) => p.year === y && p.month === selectedMonth,
                      ) ?? fiscalPeriods.periods.find((p) => p.year === y);
                    if (period) setPeriodId(period.id);
                  }}
                  aria-pressed={active}
                  className={`shrink-0 px-3 py-1.5 text-sm rounded-md border transition ${
                    active ? 'text-white' : 'text-fg hover:bg-subtle-hover'
                  }`}
                  style={{
                    background: active ? 'var(--color-accent)' : 'var(--bg-card)',
                    borderColor: active ? 'var(--color-accent)' : 'var(--border-color)',
                  }}
                >
                  {y}
                </button>
              );
            })}
          </div>
        </div>
        <div>
          <p className="text-xs text-fg-secondary mb-2 font-medium uppercase tracking-wider">Mes</p>
          <div className="flex gap-2 overflow-x-auto pb-1 -mb-1">
            {yearPeriods.map((period) => {
              const monthNum = period.month;
              const m = MONTH_SHORT[monthNum - 1];
              const active = selectedMonth === monthNum;
              return (
                <button
                  key={monthNum}
                  onClick={() => setPeriodId(period.id)}
                  aria-pressed={active}
                  className={`shrink-0 px-3 py-1.5 text-sm rounded-md border transition relative ${
                    active ? 'text-white' : 'text-fg hover:bg-subtle-hover'
                  }`}
                  style={{
                    background: active ? 'var(--color-accent)' : 'var(--bg-card)',
                    borderColor: active ? 'var(--color-accent)' : 'var(--border-color)',
                  }}
                >
                  {m}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <FiscalPeriodNotice catalog={fiscalPeriods} />

      {/* SECTION 0 — SII Connection (BaseAPI) */}
      {/* FR-H03 — no fixed «Activo»: the card states the last successful sync on record
          (tax_sync_runs via /api/tax/summary); «Probar conexión» is the live check. */}
      <div className="bg-card rounded-xl border border-line p-5 mb-6 flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="p-2.5 rounded-lg bg-subtle">
          <ShieldCheck size={20} className="text-fg-secondary" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-fg">Integración con el SII vía BaseAPI</p>
          {currentCompany && (
            <p className="text-xs text-fg-secondary mt-0.5">
              {currentCompany.companyName} · RUT {formatRUT(currentCompany.taxId)}
            </p>
          )}
          {siiStatusText && <p className="text-xs text-fg-muted mt-0.5">{siiStatusText}</p>}
        </div>
        <button
          onClick={handleTestConnection}
          disabled={isTestingConnection}
          className="flex items-center gap-2 px-3 py-2 text-sm border border-line text-fg rounded-lg hover:bg-subtle-hover disabled:opacity-50 transition"
        >
          <RefreshCw size={14} className={isTestingConnection ? 'animate-spin' : ''} />
          Probar conexión
        </button>
      </div>

      {/* SECTION 1 — Summary cards */}
      <h2 className="text-sm font-semibold text-fg mb-3">
        Resumen tributario{selectedPeriod ? ` — ${selectedPeriod.name}` : ''}
      </h2>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        {!periodId ? (
          <div className="md:col-span-2 lg:col-span-4 text-center py-8 text-sm text-fg-muted">
            Selecciona un período fiscal para ver el resumen tributario.
          </div>
        ) : isSummaryLoading || !summary ? (
          <>
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="bg-card rounded-xl border border-line p-5 shadow-sm animate-pulse"
              >
                <div className="h-4 bg-subtle-hover rounded w-24 mb-3" />
                <div className="h-6 bg-subtle-hover rounded w-32" />
              </div>
            ))}
          </>
        ) : (
          <>
            <SummaryCard
              title="Facturas Emitidas"
              value={formatCLP(summary.emitidos.total)}
              subtitle={`${summary.emitidos.count} documento${summary.emitidos.count === 1 ? '' : 's'}`}
              icon={TrendingUp}
              color="text-blue-600"
            />
            <SummaryCard
              title="Facturas Recibidas"
              value={formatCLP(summary.recibidos.total)}
              subtitle={`${summary.recibidos.count} documento${summary.recibidos.count === 1 ? '' : 's'}`}
              icon={TrendingDown}
              color="text-orange-500"
            />
            <SummaryCard
              title="Balance Tributario"
              value={formatCLP(summary.balance)}
              subtitle={summary.balance >= 0 ? 'Emitidas − Recibidas' : 'Gasto mayor al ingreso'}
              icon={Scale}
              color={balanceColor}
            />
            <SummaryCard
              title="Pendientes conciliación"
              value={String(summary.pendingReconciliation)}
              subtitle="Aún sin movimiento vinculado"
              icon={AlertCircle}
              color="text-yellow-500"
            />
          </>
        )}
      </div>

      {/* SECTION 2 — Sync controls */}
      <div className="bg-card rounded-xl border border-line p-5 mb-6 flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="flex-1">
          <p className="text-sm font-medium text-fg">Sincronización con SII</p>
          <p className="text-xs text-fg-muted mt-0.5">
            {lastSyncLabel
              ? `Última sincronización: ${lastSyncLabel}`
              : 'Aún no se ha sincronizado este período'}
          </p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <button
            onClick={() => handleSync('EMITIDO')}
            disabled={!!syncingAction || isBackfillingGiro}
            className="flex items-center gap-2 px-4 py-2 text-sm border border-line text-fg rounded-lg hover:bg-subtle-hover disabled:opacity-50 transition"
          >
            <RefreshCw size={14} className={syncingAction === 'EMITIDO' ? 'animate-spin' : ''} />
            Sincronizar Emitidos
          </button>
          <button
            onClick={() => handleSync('RECIBIDO')}
            disabled={!!syncingAction || isBackfillingGiro}
            className="flex items-center gap-2 px-4 py-2 text-sm border border-line text-fg rounded-lg hover:bg-subtle-hover disabled:opacity-50 transition"
          >
            <RefreshCw size={14} className={syncingAction === 'RECIBIDO' ? 'animate-spin' : ''} />
            Sincronizar Recibidos
          </button>
          <button
            onClick={() => handleSync('ALL')}
            disabled={!!syncingAction || isBackfillingGiro}
            className="flex items-center gap-2 px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 transition"
          >
            <RefreshCw size={14} className={syncingAction === 'ALL' ? 'animate-spin' : ''} />
            Sincronizar Todo
          </button>
          <button
            onClick={handleBackfillGiro}
            disabled={isBackfillingGiro || !!syncingAction}
            aria-busy={isBackfillingGiro}
            className="flex items-center gap-2 px-4 py-2 text-sm border border-line text-fg rounded-lg hover:bg-subtle-hover disabled:opacity-50 transition"
          >
            <RefreshCw size={14} className={isBackfillingGiro ? 'animate-spin' : ''} />
            Recuperar giros desde SII
          </button>
        </div>
      </div>

      {/* Sync result summary (ephemeral) */}
      {lastSyncSummary && (
        <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 mb-6 flex items-center gap-3">
          <div className="p-2 rounded-lg bg-blue-100">
            <CheckCircle size={18} className="text-blue-600" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-blue-900">
              {lastSyncSummary.documentsSynced} factura
              {lastSyncSummary.documentsSynced === 1 ? '' : 's'} sincronizada
              {lastSyncSummary.documentsSynced === 1 ? '' : 's'} →{' '}
              {lastSyncSummary.movementsCreated} movimiento
              {lastSyncSummary.movementsCreated === 1 ? '' : 's'} creado
              {lastSyncSummary.movementsCreated === 1 ? '' : 's'}
            </p>
            <p className="text-xs text-blue-700 mt-0.5">
              Los movimientos creados aparecen en el dashboard y flujo de caja.
            </p>
          </div>
          <button
            onClick={() => setLastSyncSummary(null)}
            className="p-1.5 rounded-md hover:bg-blue-100 text-blue-700 transition"
            aria-label="Cerrar resumen"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* Pending categorization */}
      <div className="bg-card rounded-xl border border-line shadow-sm mb-6">
        <div className="px-5 py-4 border-b border-line flex items-center gap-3">
          <div className="p-2 rounded-lg bg-yellow-50">
            <Tag size={18} className="text-yellow-600" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-fg">Movimientos pendientes de categorizar</p>
            <p className="text-xs text-fg-secondary mt-0.5">
              Documentos importados con la categoría &quot;Productos no categorizados&quot;
            </p>
          </div>
          <span className="text-xs px-2 py-0.5 rounded-full bg-subtle text-fg font-medium">
            {pending.length}
          </span>
        </div>
        <div className="overflow-x-auto">
          {isPendingLoading ? (
            <div className="px-5 py-8 text-center text-sm text-fg-muted">
              Cargando pendientes...
            </div>
          ) : pending.length === 0 ? (
            <div className="px-5 py-8 text-center text-sm text-fg-muted">
              <CheckCircle size={28} className="mx-auto text-fg-muted mb-2" />
              No hay movimientos pendientes de categorizar.
            </div>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-subtle border-b border-line">
                <tr>
                  <th className="text-left px-4 py-2.5 text-fg-secondary font-medium">Tipo</th>
                  <th className="text-left px-4 py-2.5 text-fg-secondary font-medium">Folio</th>
                  <th className="text-left px-4 py-2.5 text-fg-secondary font-medium">
                    Contraparte
                  </th>
                  <th className="text-right px-4 py-2.5 text-fg-secondary font-medium">Monto</th>
                  <th className="text-left px-4 py-2.5 text-fg-secondary font-medium">
                    Categoría actual
                  </th>
                  <th className="text-right px-4 py-2.5 text-fg-secondary font-medium">Acción</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {pending.map((p) => {
                  const counterpartyName =
                    p.direction === 'EMITIDO' ? p.receiverName : p.issuerName;
                  return (
                    <tr key={p.id} className="hover:bg-subtle-hover">
                      <td className="px-4 py-2.5">
                        <TaxDocumentTypeBadge type={p.type} />
                      </td>
                      <td className="px-4 py-2.5 font-medium text-fg">{p.folio}</td>
                      <td className="px-4 py-2.5 text-fg">{counterpartyName}</td>
                      <td className="amount px-4 py-2.5 text-right text-fg">
                        {formatCLP(p.totalAmount)}
                      </td>
                      <td className="px-4 py-2.5">
                        <span className="inline-flex items-center text-xs px-2 py-0.5 rounded-full bg-yellow-100 text-yellow-700 font-medium">
                          Productos no categorizados
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <button
                          onClick={() => setCategorizingDoc(p)}
                          className="px-3 py-1.5 text-xs border border-line text-fg rounded-lg hover:bg-subtle-hover transition"
                        >
                          Categorizar
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {categorizingDoc && (
        <CategorizeModal
          doc={categorizingDoc}
          onClose={() => setCategorizingDoc(null)}
          onSaved={() => {
            setCategorizingDoc(null);
            loadPending();
            setToast({ message: 'Categoría actualizada', type: 'success' });
          }}
          onError={(message) => setToast({ message, type: 'error' })}
        />
      )}

      {/* SECTION 3 — Documents */}
      <div className="bg-card rounded-xl border border-line shadow-sm">
        {/* Tabs + search */}
        <div className="border-b border-line px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-3">
          <div className="flex gap-1">
            {(
              [
                { value: 'EMITIDO', label: 'Emitidos' },
                { value: 'RECIBIDO', label: 'Recibidos' },
                { value: 'ALL', label: 'Todos' },
              ] as { value: Tab; label: string }[]
            ).map((t) => (
              <button
                key={t.value}
                onClick={() => setTab(t.value)}
                className={`px-4 py-2 text-sm rounded-lg transition ${
                  tab === t.value
                    ? 'bg-blue-600 text-white'
                    : 'text-fg-secondary hover:bg-subtle-hover'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className="flex-1 flex justify-end">
            <div className="relative w-full sm:w-72">
              <Search
                size={14}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-fg-muted"
              />
              <input
                type="text"
                placeholder="Buscar por RUT o nombre..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-9 pr-3 py-2 text-sm border border-line rounded-lg"
              />
            </div>
          </div>
        </div>

        {/* Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-subtle border-b border-line">
              <tr>
                <th className="text-left px-4 py-2.5 text-fg-secondary font-medium">Folio</th>
                <th className="text-left px-4 py-2.5 text-fg-secondary font-medium">Tipo</th>
                <th className="text-left px-4 py-2.5 text-fg-secondary font-medium">Fecha</th>
                <th className="text-left px-4 py-2.5 text-fg-secondary font-medium">
                  {tab === 'EMITIDO' ? 'Receptor' : tab === 'RECIBIDO' ? 'Emisor' : 'Contraparte'}
                </th>
                <th className="text-right px-4 py-2.5 text-fg-secondary font-medium">Neto</th>
                <th className="text-right px-4 py-2.5 text-fg-secondary font-medium">IVA</th>
                <th className="text-right px-4 py-2.5 text-fg-secondary font-medium">Total</th>
                <th className="text-center px-4 py-2.5 text-fg-secondary font-medium">Estado</th>
                <th className="text-center px-4 py-2.5 text-fg-secondary font-medium">Concilia.</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {isDocsLoading ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-fg-muted text-sm">
                    Cargando documentos...
                  </td>
                </tr>
              ) : !documents || documents.data.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-fg-muted text-sm">
                    <Receipt size={32} className="mx-auto text-fg-muted mb-2" />
                    Sin documentos. Sincroniza para ver datos.
                  </td>
                </tr>
              ) : (
                documents.data.map((doc) => {
                  const st = STATUS_BADGES[doc.status] || STATUS_BADGES.PENDING;
                  const counterpartyName =
                    doc.direction === 'EMITIDO' ? doc.receiverName : doc.issuerName;
                  const counterpartyRut =
                    doc.direction === 'EMITIDO' ? doc.receiverRut : doc.issuerRut;
                  return (
                    <tr key={doc.id} className="hover:bg-subtle-hover">
                      <td className="px-4 py-2.5 font-medium text-fg">{doc.folio}</td>
                      <td className="px-4 py-2.5">
                        <TaxDocumentTypeBadge type={doc.type} />
                      </td>
                      <td className="mono px-4 py-2.5 text-fg-secondary">
                        {formatDate(doc.issueDate)}
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="text-fg">{counterpartyName}</div>
                        <div className="text-xs text-fg-muted">{counterpartyRut}</div>
                      </td>
                      <td className="amount px-4 py-2.5 text-right text-fg">
                        {formatCLP(doc.netAmount)}
                      </td>
                      <td className="amount px-4 py-2.5 text-right text-fg-secondary">
                        {formatCLP(doc.taxAmount)}
                      </td>
                      <td className="amount px-4 py-2.5 text-right text-fg">
                        {formatCLP(doc.totalAmount)}
                      </td>
                      <td className="px-4 py-2.5 text-center">
                        <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${st.cls}`}>
                          {st.label}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-center">
                        {doc.isReconciled ? (
                          <span className="inline-flex items-center gap-1 text-green-600 text-xs font-medium">
                            <CheckCircle size={12} /> Conciliado
                          </span>
                        ) : (
                          <span className="text-fg-muted text-xs">Pendiente</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {documents && documents.totalPages > 1 && (
          <div className="border-t border-line px-4 py-3 flex items-center justify-between text-sm">
            <span className="text-fg-secondary">
              Página {documents.page} de {documents.totalPages} · {documents.total} documentos
            </span>
            <div className="flex gap-1">
              <button
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1.5 border border-line text-fg rounded-lg hover:bg-subtle-hover disabled:opacity-40 transition"
              >
                Anterior
              </button>
              <button
                disabled={page >= documents.totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="px-3 py-1.5 border border-line text-fg rounded-lg hover:bg-subtle-hover disabled:opacity-40 transition"
              >
                Siguiente
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function CategorizeModal({
  doc,
  onClose,
  onSaved,
  onError,
}: {
  doc: PendingCategorizationDoc;
  onClose: () => void;
  onSaved: () => void;
  onError: (message: string) => void;
}) {
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [selected, setSelected] = useState<string>('');
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);

  // The movement type drives which categories the user can pick — INCOME for
  // EMITIDO, EXPENSE for RECIBIDO. Falling back to direction handles the rare
  // case where the backend didn't include movementType.
  const movementType: 'INCOME' | 'EXPENSE' =
    doc.movementType ?? (doc.direction === 'EMITIDO' ? 'INCOME' : 'EXPENSE');

  useEffect(() => {
    setIsLoading(true);
    apiClient
      .get<CategoryOption[]>(`/api/categories?type=${movementType}`)
      .then((res) => {
        setCategories(res);
      })
      .catch((err) => {
        onError(err instanceof Error ? err.message : 'Error cargando categorías');
      })
      .finally(() => setIsLoading(false));
  }, [movementType, onError]);

  const handleSave = async () => {
    if (!selected || !doc.movementId) return;
    setIsSaving(true);
    try {
      await apiClient.patch(`/api/movements/${doc.movementId}`, { categoryId: selected });
      onSaved();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Error al guardar categoría');
    } finally {
      setIsSaving(false);
    }
  };

  const counterpartyName = doc.direction === 'EMITIDO' ? doc.receiverName : doc.issuerName;
  const counterpartyRut = doc.direction === 'EMITIDO' ? doc.receiverRut : doc.issuerRut;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4"
      onClick={onClose}
    >
      <div
        className="bg-card-solid rounded-xl shadow-lg max-w-md w-full p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-base font-semibold text-fg">Categorizar movimiento</h3>
          <button
            onClick={onClose}
            className="p-1 rounded-md hover:bg-subtle-hover text-fg-secondary transition"
            aria-label="Cerrar"
          >
            <X size={16} />
          </button>
        </div>

        <div className="space-y-2 mb-4 text-sm">
          <div className="flex justify-between">
            <span className="text-fg-secondary">Documento</span>
            <span className="text-fg font-medium">
              {doc.type.replace('_', ' ')} #{doc.folio}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-fg-secondary">Contraparte</span>
            <span className="text-fg font-medium text-right">
              {counterpartyName}
              <span className="block text-xs text-fg-muted">{counterpartyRut}</span>
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-fg-secondary">Monto</span>
            <span className="text-fg font-medium amount">{formatCLP(doc.totalAmount)}</span>
          </div>
        </div>

        <label className="block text-xs text-fg-secondary mb-1.5 font-medium">
          Nueva categoría ({movementType === 'INCOME' ? 'Ingreso' : 'Egreso'})
        </label>
        <select
          value={selected}
          onChange={(e) => setSelected(e.target.value)}
          disabled={isLoading || isSaving}
          className="w-full px-3 py-2 text-sm border border-line rounded-lg mb-4 disabled:bg-subtle"
        >
          <option value="">{isLoading ? 'Cargando...' : 'Selecciona una categoría'}</option>
          {categories
            .filter((c) => c.id !== doc.currentCategoryId)
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
        </select>

        <div className="flex justify-end gap-2">
          <button
            onClick={onClose}
            disabled={isSaving}
            className="px-4 py-2 text-sm border border-line text-fg rounded-lg hover:bg-subtle-hover disabled:opacity-50 transition"
          >
            Cancelar
          </button>
          <button
            onClick={handleSave}
            disabled={!selected || isSaving}
            className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 transition"
          >
            {isSaving ? 'Guardando...' : 'Guardar categoría'}
          </button>
        </div>
      </div>
    </div>
  );
}
