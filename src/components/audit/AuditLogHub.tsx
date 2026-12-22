import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  AlertOctagon,
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  Eye,
  FileJson,
  FileSpreadsheet,
  FileText,
  Filter,
  Globe,
  Inbox,
  Layers,
  Loader2,
  Lock,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  User,
  X,
} from 'lucide-react';
import {
  AUDIT_DEFAULT_PAGE_SIZE,
  AUDIT_EXPORT_MAX_ROWS,
  AUDIT_MODULES,
  AUDIT_MODULE_LABELS,
  AUDIT_OUTCOME_LABELS,
  getAuditActorRoleLabel,
  getAuditModuleLabel,
  getAuditOutcomeLabel,
  type AuditActorFacet,
  type AuditActorRole,
  type AuditExportFormat,
  type AuditLogEntry,
  type AuditMetaResponse,
  type AuditModule,
  type AuditOutcome,
  type AuditQueryFilters,
  type AuditSummaryStats,
} from '../../types/audit';
import {
  exportAuditLogs,
  fetchAuditLogs,
  fetchAuditMeta,
} from '../../utils/auditApi';
import {
  formatAuditActorDisplay,
  formatAuditDateTime,
  formatAuditDuration,
  formatMetadataPreview,
  getPresetDateRange,
  localDateInputToIsoBounds,
  type AuditDatePreset,
} from '../../utils/auditFormatters';
import './AuditLogHub.css';

export interface AuditLogHubProps {
  onNotify?: (message: string, type?: 'success' | 'error' | 'info') => void;
}

interface ExportBannerState {
  tone: 'success' | 'warning' | 'error';
  message: string;
}

const HTTP_METHODS = ['POST', 'PUT', 'PATCH', 'DELETE', 'GET'] as const;
const PAGE_SIZE_OPTIONS = [25, 50, 100] as const;

const DATE_PRESETS: ReadonlyArray<{ id: AuditDatePreset; label: string }> = [
  { id: 'today', label: 'Hoje' },
  { id: '7d', label: '7 dias' },
  { id: '30d', label: '30 dias' },
  { id: 'all', label: 'Tudo' },
];

const EMPTY_STATS: AuditSummaryStats = {
  totalFiltered: 0,
  successCount: 0,
  deniedCount: 0,
  errorCount: 0,
  uniqueActors: 0,
  last24hCount: 0,
};

function formatCount(value: number): string {
  return value.toLocaleString('pt-BR');
}

function getMethodBadgeClass(method: string): string {
  const upper = method.toUpperCase();
  if (
    upper === 'GET' ||
    upper === 'POST' ||
    upper === 'PUT' ||
    upper === 'PATCH' ||
    upper === 'DELETE'
  ) {
    return `audit-method-badge audit-method-badge--${upper}`;
  }
  return 'audit-method-badge audit-method-badge--OTHER';
}

function getRoleBadgeClass(role: AuditActorRole | null): string {
  const resolved = role || 'anonymous';
  return `audit-role-badge audit-role-badge--${resolved}`;
}

function formatActorOptionLabel(actor: AuditActorFacet): string {
  const handle = actor.username ? ` (@${actor.username})` : '';
  const roleLabel = actor.role ? ` · ${getAuditActorRoleLabel(actor.role)}` : '';
  return `${actor.displayName}${handle}${roleLabel} (${formatCount(actor.count)})`;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback abaixo para ambientes HTTP sem contexto seguro
    }
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export const AuditLogHub: React.FC<AuditLogHubProps> = ({ onNotify }) => {
  // Dados principais
  const [items, setItems] = useState<AuditLogEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [stats, setStats] = useState<AuditSummaryStats>(EMPTY_STATS);
  const [meta, setMeta] = useState<AuditMetaResponse | null>(null);

  // Estados de carregamento / erro / exportação
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [exportingFormat, setExportingFormat] = useState<AuditExportFormat | null>(null);
  const [exportBanner, setExportBanner] = useState<ExportBannerState | null>(null);

  // Paginação
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(AUDIT_DEFAULT_PAGE_SIZE);

  // Filtros
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [ipInput, setIpInput] = useState('');
  const [debouncedIp, setDebouncedIp] = useState('');
  const [moduleFilter, setModuleFilter] = useState<AuditModule | ''>('');
  const [outcomeFilter, setOutcomeFilter] = useState<AuditOutcome | ''>('');
  const [actorFilter, setActorFilter] = useState('');
  const [methodFilter, setMethodFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [activePreset, setActivePreset] = useState<AuditDatePreset | null>('all');

  // Modal Forense
  const [selectedEntry, setSelectedEntry] = useState<AuditLogEntry | null>(null);
  const [copiedMetadata, setCopiedMetadata] = useState(false);

  // Refs de controle
  const listRequestSeqRef = useRef(0);
  const copyTimerRef = useRef<number | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  // Debounce 350ms para busca textual
  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === debouncedSearch) return;
    const timer = window.setTimeout(() => {
      setDebouncedSearch(trimmed);
      setPage(1);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [searchInput, debouncedSearch]);

  // Debounce 350ms para filtro de IP
  useEffect(() => {
    const trimmed = ipInput.trim();
    if (trimmed === debouncedIp) return;
    const timer = window.setTimeout(() => {
      setDebouncedIp(trimmed);
      setPage(1);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [ipInput, debouncedIp]);

  // Fechamento do modal forense via tecla ESC
  useEffect(() => {
    if (!selectedEntry) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSelectedEntry(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedEntry]);

  // Resetar estado de cópia ao trocar evento selecionado
  useEffect(() => {
    setCopiedMetadata(false);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, [selectedEntry]);

  // Filtros combinados para API
  const isoBounds = useMemo(
    () => localDateInputToIsoBounds(fromDate, toDate),
    [fromDate, toDate]
  );

  const isDateRangeInverted = Boolean(fromDate && toDate && fromDate > toDate);

  const queryFilters = useMemo<AuditQueryFilters>(
    () => ({
      page,
      pageSize,
      search: debouncedSearch || undefined,
      module: moduleFilter || undefined,
      outcome: outcomeFilter || undefined,
      actor: actorFilter || undefined,
      method: methodFilter || undefined,
      ip: debouncedIp || undefined,
      from: isoBounds.from,
      to: isoBounds.to,
    }),
    [
      page,
      pageSize,
      debouncedSearch,
      moduleFilter,
      outcomeFilter,
      actorFilter,
      methodFilter,
      debouncedIp,
      isoBounds.from,
      isoBounds.to,
    ]
  );

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (searchInput.trim()) count += 1;
    if (moduleFilter) count += 1;
    if (outcomeFilter) count += 1;
    if (actorFilter) count += 1;
    if (methodFilter) count += 1;
    if (ipInput.trim()) count += 1;
    if (fromDate || toDate) count += 1;
    return count;
  }, [
    searchInput,
    moduleFilter,
    outcomeFilter,
    actorFilter,
    methodFilter,
    ipInput,
    fromDate,
    toDate,
  ]);

  const hasActiveFilters = activeFilterCount > 0;

  // Mapa de contagens por módulo a partir de /api/audit/meta
  const moduleOptions = useMemo(() => {
    const countMap = new Map<AuditModule, number>();
    if (meta?.modules) {
      for (const facet of meta.modules) {
        countMap.set(facet.module, facet.count);
      }
    }
    return AUDIT_MODULES.map((mod) => ({
      value: mod,
      label: AUDIT_MODULE_LABELS[mod],
      count: countMap.get(mod) ?? 0,
    }));
  }, [meta]);

  // Carrega metadados (/api/audit/meta)
  const loadMeta = useCallback(async () => {
    try {
      const response = await fetchAuditMeta();
      if (isMountedRef.current) {
        setMeta(response);
      }
    } catch {
      // Falha em meta não bloqueia a listagem principal
    }
  }, []);

  // Carrega listagem (/api/audit)
  const loadLogs = useCallback(
    async (filters: AuditQueryFilters, options?: { silent?: boolean }) => {
      const seq = ++listRequestSeqRef.current;
      if (!options?.silent) {
        setLoading(true);
      }
      setErrorMessage(null);

      try {
        const response = await fetchAuditLogs(filters);
        if (!isMountedRef.current || seq !== listRequestSeqRef.current) return;

        setItems(response.items || []);
        setTotal(response.total ?? 0);
        setTotalPages(Math.max(1, response.totalPages ?? 1));
        setStats(response.stats || EMPTY_STATS);
      } catch (err: unknown) {
        if (!isMountedRef.current || seq !== listRequestSeqRef.current) return;
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'Erro ao carregar registros de auditoria.';
        setErrorMessage(message);
        if (!options?.silent) {
          onNotify?.(message, 'error');
        }
      } finally {
        if (isMountedRef.current && seq === listRequestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [onNotify]
  );

  // Carregamento inicial de metadados
  useEffect(() => {
    void loadMeta();
  }, [loadMeta]);

  // Recarrega lista sempre que os filtros ou página mudarem
  useEffect(() => {
    void loadLogs(queryFilters);
  }, [loadLogs, queryFilters]);

  // Atualização manual (lista + meta)
  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all([loadLogs(queryFilters), loadMeta()]);
    } finally {
      if (isMountedRef.current) {
        setRefreshing(false);
      }
    }
  }, [loadLogs, loadMeta, queryFilters]);

  // Aplicação de preset de data
  const handleSelectPreset = (preset: AuditDatePreset) => {
    const range = getPresetDateRange(preset);
    setFromDate(range.fromDate);
    setToDate(range.toDate);
    setActivePreset(preset);
    setPage(1);
  };

  const handleFromDateChange = (value: string) => {
    setFromDate(value);
    setActivePreset(value === '' && toDate === '' ? 'all' : null);
    setPage(1);
  };

  const handleToDateChange = (value: string) => {
    setToDate(value);
    setActivePreset(fromDate === '' && value === '' ? 'all' : null);
    setPage(1);
  };

  const handleClearFilters = () => {
    setSearchInput('');
    setDebouncedSearch('');
    setIpInput('');
    setDebouncedIp('');
    setModuleFilter('');
    setOutcomeFilter('');
    setActorFilter('');
    setMethodFilter('');
    setFromDate('');
    setToDate('');
    setActivePreset('all');
    setPage(1);
  };

  const handleToggleOutcomeKpi = (target: AuditOutcome | '') => {
    setOutcomeFilter((prev) => (prev === target ? '' : target));
    setPage(1);
  };

  // Exportação CSV / XLSX / JSON
  const handleExport = async (format: AuditExportFormat) => {
    if (exportingFormat !== null) return;
    setExportingFormat(format);
    setExportBanner(null);

    try {
      const result = await exportAuditLogs(queryFilters, format);
      if (!isMountedRef.current) return;

      if (result.truncated) {
        const warningMsg =
          `Exportação parcial (${result.filename}): ${formatCount(result.exportedCount)} de ` +
          `${formatCount(result.totalMatching)} registros exportados ` +
          `(limite de ${formatCount(AUDIT_EXPORT_MAX_ROWS)} linhas por arquivo). ` +
          `Refine o período ou os filtros para obter o conjunto completo.`;
        setExportBanner({ tone: 'warning', message: warningMsg });
        onNotify?.(
          `Exportação ${format.toUpperCase()} truncada em ${formatCount(result.exportedCount)} de ${formatCount(result.totalMatching)} registros.`,
          'info'
        );
      } else {
        const successMsg =
          `Exportação ${format.toUpperCase()} concluída: ` +
          `${formatCount(result.exportedCount)} ` +
          `${result.exportedCount === 1 ? 'registro exportado' : 'registros exportados'} ` +
          `(${result.filename}).`;
        setExportBanner({ tone: 'success', message: successMsg });
        onNotify?.(successMsg, 'success');
      }

      // Atualiza silenciosamente para refletir o evento de auto-auditoria (audit.export)
      void Promise.all([
        loadLogs(queryFilters, { silent: true }),
        loadMeta(),
      ]);
    } catch (err: unknown) {
      if (!isMountedRef.current) return;
      const message =
        err instanceof Error && err.message
          ? err.message
          : `Erro ao exportar auditoria em ${format.toUpperCase()}.`;
      setExportBanner({ tone: 'error', message });
      onNotify?.(message, 'error');
    } finally {
      if (isMountedRef.current) {
        setExportingFormat(null);
      }
    }
  };

  // Cópia de JSON de metadados no modal
  const selectedMetadataJson = useMemo(
    () => (selectedEntry ? formatMetadataPreview(selectedEntry.metadata) : '{}'),
    [selectedEntry]
  );

  const handleCopyMetadata = async () => {
    if (!selectedEntry) return;
    const ok = await copyTextToClipboard(selectedMetadataJson);
    if (ok) {
      setCopiedMetadata(true);
      onNotify?.('Metadados JSON copiados para a área de transferência.', 'success');
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        if (isMountedRef.current) {
          setCopiedMetadata(false);
        }
        copyTimerRef.current = null;
      }, 2200);
    } else {
      onNotify?.('Não foi possível copiar os metadados automaticamente.', 'error');
    }
  };

  // Cálculos de paginação e KPIs
  const startRecord = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const endRecord = Math.min(total, page * pageSize);
  const successRate =
    stats.totalFiltered > 0
      ? ((stats.successCount / stats.totalFiltered) * 100)
          .toFixed(1)
          .replace('.', ',')
      : '0,0';

  const selectedDateTime = selectedEntry
    ? formatAuditDateTime(selectedEntry.createdAt)
    : null;

  return (
    <div className="formatter-root audit-hub-root">
      {/* Header */}
      <header className="formatter-header audit-header">
        <div className="formatter-header-info">
          <p className="eyebrow">SEGURANÇA &amp; RASTREABILIDADE</p>
          <h1>
            <ShieldCheck size={32} aria-hidden="true" />
            Log Centralizado de Auditoria
          </h1>
          <p>
            Registro automático e imutável das ações executadas pelos usuários, eventos de
            autenticação, acessos a recursos e bloqueios de segurança em todos os módulos.
          </p>
          <div className="audit-header-meta">
            <span className="audit-readonly-badge">
              <Lock size={13} aria-hidden="true" />
              Append-only · Somente leitura
            </span>
            {meta && (
              <span className="audit-total-pill">
                <Activity size={13} aria-hidden="true" />
                {formatCount(meta.totalEvents)}{' '}
                {meta.totalEvents === 1 ? 'evento no histórico' : 'eventos no histórico'}
              </span>
            )}
          </div>
        </div>

        <div className="audit-header-actions">
          <button
            type="button"
            className="audit-btn"
            onClick={() => void handleRefresh()}
            disabled={loading || refreshing}
            title="Recarregar registros e filtros de auditoria"
          >
            <RefreshCw
              size={15}
              className={refreshing || loading ? 'audit-spin' : undefined}
              aria-hidden="true"
            />
            Atualizar
          </button>

          <div
            className="audit-export-group"
            role="group"
            aria-label="Exportar registros de auditoria filtrados"
          >
            <span className="audit-export-label">
              <Download size={13} aria-hidden="true" />
              Exportar
            </span>

            <button
              type="button"
              className="audit-btn audit-btn-export"
              onClick={() => void handleExport('csv')}
              disabled={exportingFormat !== null}
              title="Exportar registros filtrados em CSV (Excel BR)"
            >
              {exportingFormat === 'csv' ? (
                <Loader2 size={14} className="audit-spin" aria-hidden="true" />
              ) : (
                <FileText size={14} aria-hidden="true" />
              )}
              CSV
            </button>

            <button
              type="button"
              className="audit-btn audit-btn-export"
              onClick={() => void handleExport('xlsx')}
              disabled={exportingFormat !== null}
              title="Exportar registros filtrados em planilha Excel (.xlsx)"
            >
              {exportingFormat === 'xlsx' ? (
                <Loader2 size={14} className="audit-spin" aria-hidden="true" />
              ) : (
                <FileSpreadsheet size={14} aria-hidden="true" />
              )}
              XLSX
            </button>

            <button
              type="button"
              className="audit-btn audit-btn-export"
              onClick={() => void handleExport('json')}
              disabled={exportingFormat !== null}
              title="Exportar registros filtrados em JSON estruturado"
            >
              {exportingFormat === 'json' ? (
                <Loader2 size={14} className="audit-spin" aria-hidden="true" />
              ) : (
                <FileJson size={14} aria-hidden="true" />
              )}
              JSON
            </button>
          </div>
        </div>
      </header>

      {/* Banner de feedback de exportação (sucesso / truncamento / erro) */}
      {exportBanner && (
        <div
          className={`audit-feedback-banner audit-feedback-banner--${exportBanner.tone}`}
          role={exportBanner.tone === 'error' ? 'alert' : 'status'}
        >
          <div className="audit-feedback-content">
            {exportBanner.tone === 'warning' ? (
              <AlertTriangle size={18} aria-hidden="true" />
            ) : exportBanner.tone === 'error' ? (
              <AlertCircle size={18} aria-hidden="true" />
            ) : (
              <CheckCircle2 size={18} aria-hidden="true" />
            )}
            <span>{exportBanner.message}</span>
          </div>
          <button
            type="button"
            className="audit-feedback-close"
            onClick={() => setExportBanner(null)}
            aria-label="Dispensar aviso"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {/* 4 Cards KPI */}
      <section className="audit-kpi-grid" aria-label="Resumo de eventos filtrados">
        <button
          type="button"
          className={`audit-kpi-card audit-kpi-card--blue${outcomeFilter === '' ? ' is-active' : ''}`}
          onClick={() => handleToggleOutcomeKpi('')}
          aria-pressed={outcomeFilter === ''}
          title="Exibir todos os resultados"
        >
          <div className="audit-kpi-top">
            <span className="audit-kpi-label">Total Filtrado</span>
            <span className="audit-kpi-icon audit-kpi-icon--blue">
              <Activity size={18} aria-hidden="true" />
            </span>
          </div>
          <div className="audit-kpi-value">{formatCount(stats.totalFiltered)}</div>
          <div className="audit-kpi-sub">
            {formatCount(stats.uniqueActors)}{' '}
            {stats.uniqueActors === 1 ? 'ator distinto' : 'atores distintos'}
          </div>
        </button>

        <button
          type="button"
          className={`audit-kpi-card audit-kpi-card--green${outcomeFilter === 'success' ? ' is-active' : ''}`}
          onClick={() => handleToggleOutcomeKpi('success')}
          aria-pressed={outcomeFilter === 'success'}
          title="Filtrar apenas eventos de sucesso"
        >
          <div className="audit-kpi-top">
            <span className="audit-kpi-label">Sucesso</span>
            <span className="audit-kpi-icon audit-kpi-icon--green">
              <CheckCircle2 size={18} aria-hidden="true" />
            </span>
          </div>
          <div className="audit-kpi-value">{formatCount(stats.successCount)}</div>
          <div className="audit-kpi-sub">{successRate}% dos eventos filtrados</div>
        </button>

        <button
          type="button"
          className={`audit-kpi-card audit-kpi-card--amber${outcomeFilter === 'denied' ? ' is-active' : ''}`}
          onClick={() => handleToggleOutcomeKpi('denied')}
          aria-pressed={outcomeFilter === 'denied'}
          title="Filtrar apenas acessos negados"
        >
          <div className="audit-kpi-top">
            <span className="audit-kpi-label">Acessos Negados</span>
            <span className="audit-kpi-icon audit-kpi-icon--amber">
              <ShieldAlert size={18} aria-hidden="true" />
            </span>
          </div>
          <div className="audit-kpi-value">{formatCount(stats.deniedCount)}</div>
          <div className="audit-kpi-sub">Bloqueios 401 / 403 / 429</div>
        </button>

        <button
          type="button"
          className={`audit-kpi-card audit-kpi-card--red${outcomeFilter === 'error' ? ' is-active' : ''}`}
          onClick={() => handleToggleOutcomeKpi('error')}
          aria-pressed={outcomeFilter === 'error'}
          title="Filtrar apenas erros e falhas"
        >
          <div className="audit-kpi-top">
            <span className="audit-kpi-label">Erros / Falhas</span>
            <span className="audit-kpi-icon audit-kpi-icon--red">
              <AlertOctagon size={18} aria-hidden="true" />
            </span>
          </div>
          <div className="audit-kpi-value">{formatCount(stats.errorCount)}</div>
          <div className="audit-kpi-sub">
            {formatCount(stats.last24hCount)} nas últimas 24h
          </div>
        </button>
      </section>

      {/* Barra de Filtros */}
      <section className="audit-filters-card" aria-label="Filtros do log de auditoria">
        <div className="audit-filters-top">
          <h2 className="audit-filters-title">
            <Filter size={17} aria-hidden="true" />
            Filtros
            {hasActiveFilters && (
              <span className="audit-active-count">
                {activeFilterCount} {activeFilterCount === 1 ? 'ativo' : 'ativos'}
              </span>
            )}
          </h2>

          <div className="audit-presets-bar" role="group" aria-label="Período rápido">
            {DATE_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={`audit-preset-pill${activePreset === preset.id ? ' is-active' : ''}`}
                aria-pressed={activePreset === preset.id}
                onClick={() => handleSelectPreset(preset.id)}
              >
                {preset.label}
              </button>
            ))}

            <button
              type="button"
              className="audit-btn audit-btn-ghost"
              onClick={handleClearFilters}
              disabled={!hasActiveFilters}
              title="Limpar todos os filtros ativos"
            >
              <RotateCcw size={13} aria-hidden="true" />
              Limpar filtros
            </button>
          </div>
        </div>

        <div className="audit-filters-grid">
          {/* Busca Textual */}
          <div className="audit-filter-field audit-col-search">
            <label className="audit-filter-label" htmlFor="audit-filter-search">
              Busca textual
            </label>
            <div className="audit-input-wrap">
              <Search size={15} className="audit-input-icon" aria-hidden="true" />
              <input
                id="audit-filter-search"
                type="text"
                className="audit-input audit-input--with-icon audit-input--with-clear"
                placeholder="Resumo, usuário, ação, caminho ou recurso..."
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
              />
              {searchInput && (
                <button
                  type="button"
                  className="audit-input-clear"
                  onClick={() => {
                    setSearchInput('');
                    setDebouncedSearch('');
                    setPage(1);
                  }}
                  aria-label="Limpar busca textual"
                  title="Limpar busca"
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>

          {/* Módulo */}
          <div className="audit-filter-field audit-col-module">
            <label className="audit-filter-label" htmlFor="audit-filter-module">
              Módulo
            </label>
            <select
              id="audit-filter-module"
              className="audit-select"
              value={moduleFilter}
              onChange={(e) => {
                setModuleFilter(e.target.value as AuditModule | '');
                setPage(1);
              }}
            >
              <option value="">Todos os módulos</option>
              {moduleOptions.map((mod) => (
                <option key={mod.value} value={mod.value}>
                  {mod.count > 0 ? `${mod.label} (${formatCount(mod.count)})` : mod.label}
                </option>
              ))}
            </select>
          </div>

          {/* Resultado */}
          <div className="audit-filter-field audit-col-outcome">
            <label className="audit-filter-label" htmlFor="audit-filter-outcome">
              Resultado
            </label>
            <select
              id="audit-filter-outcome"
              className="audit-select"
              value={outcomeFilter}
              onChange={(e) => {
                setOutcomeFilter(e.target.value as AuditOutcome | '');
                setPage(1);
              }}
            >
              <option value="">Todos</option>
              <option value="success">{AUDIT_OUTCOME_LABELS.success}</option>
              <option value="denied">{AUDIT_OUTCOME_LABELS.denied}</option>
              <option value="error">{AUDIT_OUTCOME_LABELS.error}</option>
            </select>
          </div>

          {/* Método HTTP */}
          <div className="audit-filter-field audit-col-method">
            <label className="audit-filter-label" htmlFor="audit-filter-method">
              Método HTTP
            </label>
            <select
              id="audit-filter-method"
              className="audit-select"
              value={methodFilter}
              onChange={(e) => {
                setMethodFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">Todos</option>
              {HTTP_METHODS.map((method) => (
                <option key={method} value={method}>
                  {method}
                </option>
              ))}
            </select>
          </div>

          {/* Usuário / Ator */}
          <div className="audit-filter-field audit-col-actor">
            <label className="audit-filter-label" htmlFor="audit-filter-actor">
              Usuário / Ator
            </label>
            <select
              id="audit-filter-actor"
              className="audit-select"
              value={actorFilter}
              onChange={(e) => {
                setActorFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">Todos os usuários / atores</option>
              {(meta?.actors || []).map((actor) => (
                <option key={actor.actorKey} value={actor.actorKey}>
                  {formatActorOptionLabel(actor)}
                </option>
              ))}
            </select>
          </div>

          {/* IP */}
          <div className="audit-filter-field audit-col-ip">
            <label className="audit-filter-label" htmlFor="audit-filter-ip">
              Endereço IP
            </label>
            <div className="audit-input-wrap">
              <input
                id="audit-filter-ip"
                type="text"
                className="audit-input audit-input--with-clear"
                placeholder="Ex.: 192.168.0.10"
                value={ipInput}
                onChange={(e) => setIpInput(e.target.value)}
              />
              {ipInput && (
                <button
                  type="button"
                  className="audit-input-clear"
                  onClick={() => {
                    setIpInput('');
                    setDebouncedIp('');
                    setPage(1);
                  }}
                  aria-label="Limpar filtro de IP"
                  title="Limpar IP"
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>

          {/* Período: De */}
          <div className="audit-filter-field audit-col-date">
            <label className="audit-filter-label" htmlFor="audit-filter-from">
              De
            </label>
            <input
              id="audit-filter-from"
              type="date"
              className="audit-input"
              value={fromDate}
              max={toDate || undefined}
              onChange={(e) => handleFromDateChange(e.target.value)}
            />
          </div>

          {/* Período: Até */}
          <div className="audit-filter-field audit-col-date">
            <label className="audit-filter-label" htmlFor="audit-filter-to">
              Até
            </label>
            <input
              id="audit-filter-to"
              type="date"
              className="audit-input"
              value={toDate}
              min={fromDate || undefined}
              onChange={(e) => handleToDateChange(e.target.value)}
            />
          </div>
        </div>

        {isDateRangeInverted && (
          <div className="audit-date-warning" role="alert">
            <AlertTriangle size={15} aria-hidden="true" />
            <span>
              A data inicial (&ldquo;De&rdquo;) é posterior à data final (&ldquo;Até&rdquo;).
              Ajuste o período para visualizar eventos.
            </span>
          </div>
        )}
      </section>

      {/* Tabela Responsiva + Paginação */}
      <section className="audit-table-card" aria-label="Registros de auditoria">
        <div className="audit-table-topbar">
          <div className="audit-table-topbar-title">
            <Layers size={16} aria-hidden="true" />
            Eventos Registrados
          </div>
          <span className="audit-table-topbar-hint">
            Clique em qualquer linha para abrir os detalhes forenses
          </span>
        </div>

        {loading && items.length > 0 && <div className="audit-table-loading-bar" />}

        {errorMessage ? (
          <div className="audit-state-box" role="alert">
            <div className="audit-state-icon audit-state-icon--error">
              <AlertCircle size={26} aria-hidden="true" />
            </div>
            <h3>Não foi possível carregar o log de auditoria</h3>
            <p>{errorMessage}</p>
            <button
              type="button"
              className="audit-btn audit-btn-primary"
              onClick={() => void handleRefresh()}
            >
              <RefreshCw size={15} aria-hidden="true" />
              Tentar novamente
            </button>
          </div>
        ) : loading && items.length === 0 ? (
          <div className="audit-state-box" role="status" aria-live="polite">
            <div className="formatter-spinner" aria-hidden="true" />
            <h3>Carregando registros de auditoria...</h3>
            <p>Consultando eventos mais recentes no histórico centralizado.</p>
          </div>
        ) : items.length === 0 ? (
          <div className="audit-state-box">
            <div className="audit-state-icon">
              <Inbox size={26} aria-hidden="true" />
            </div>
            {hasActiveFilters ? (
              <>
                <h3>Nenhum evento corresponde aos filtros aplicados</h3>
                <p>
                  Não foram encontrados registros para a combinação atual de busca, módulo,
                  usuário, IP ou período selecionado.
                </p>
                <button
                  type="button"
                  className="audit-btn audit-btn-primary"
                  onClick={handleClearFilters}
                >
                  <RotateCcw size={15} aria-hidden="true" />
                  Limpar filtros
                </button>
              </>
            ) : (
              <>
                <h3>Nenhum evento de auditoria registrado ainda</h3>
                <p>
                  Assim que os usuários executarem ações relevantes, logins, downloads ou
                  alterações no BenHermes, o histórico aparecerá automaticamente aqui.
                </p>
              </>
            )}
          </div>
        ) : (
          <div className={`audit-table-scroll${loading ? ' is-dimmed' : ''}`}>
            <table className="audit-table">
              <thead>
                <tr>
                  <th>Data/Hora</th>
                  <th>Usuário</th>
                  <th>Módulo</th>
                  <th>Ação &amp; Resumo</th>
                  <th>Resultado</th>
                  <th>IP</th>
                  <th style={{ textAlign: 'right' }}>Detalhes</th>
                </tr>
              </thead>
              <tbody>
                {items.map((entry) => {
                  const dt = formatAuditDateTime(entry.createdAt);
                  const actor = formatAuditActorDisplay(entry);
                  const roleLabel = getAuditActorRoleLabel(entry.actorRole);
                  const moduleLabel = getAuditModuleLabel(entry.module);
                  const outcomeLabel = getAuditOutcomeLabel(entry.outcome);

                  return (
                    <tr
                      key={entry.id}
                      tabIndex={0}
                      onClick={() => setSelectedEntry(entry)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          setSelectedEntry(entry);
                        }
                      }}
                      aria-label={`Abrir detalhes do evento #${entry.id}: ${entry.summary}`}
                    >
                      <td className="audit-cell-datetime">
                        <div className="audit-date-line">{dt.date}</div>
                        <div className="audit-time-line">{dt.time}</div>
                      </td>

                      <td className="audit-cell-actor">
                        <div className="audit-actor-primary" title={actor.primary}>
                          {actor.primary}
                        </div>
                        <div className="audit-actor-meta">
                          {actor.secondary && (
                            <span className="audit-actor-username">{actor.secondary}</span>
                          )}
                          <span className={getRoleBadgeClass(entry.actorRole)}>
                            {roleLabel}
                          </span>
                        </div>
                      </td>

                      <td>
                        <span className="audit-module-pill">{moduleLabel}</span>
                      </td>

                      <td className="audit-cell-summary">
                        <div className="audit-summary-top">
                          <span className={getMethodBadgeClass(entry.method)}>
                            {entry.method}
                          </span>
                          <span className="audit-summary-text">{entry.summary}</span>
                        </div>
                        <div className="audit-summary-sub">
                          {entry.resourceLabel && (
                            <span
                              className="audit-resource-chip"
                              title={entry.resourceLabel}
                            >
                              {entry.resourceLabel}
                            </span>
                          )}
                          <code className="audit-action-code">{entry.action}</code>
                        </div>
                      </td>

                      <td className="audit-cell-outcome">
                        <div className="audit-outcome-wrap">
                          <span
                            className={`audit-outcome-badge audit-outcome-badge--${entry.outcome}`}
                          >
                            {outcomeLabel}
                          </span>
                          <span className="audit-status-code">{entry.statusCode}</span>
                        </div>
                      </td>

                      <td>
                        <code className="audit-ip-code">{entry.clientIp || '—'}</code>
                      </td>

                      <td className="audit-col-details">
                        <button
                          type="button"
                          className="audit-detail-btn"
                          onClick={(event) => {
                            event.stopPropagation();
                            setSelectedEntry(entry);
                          }}
                          title={`Ver detalhes forenses do evento #${entry.id}`}
                          aria-label={`Ver detalhes do evento #${entry.id}`}
                        >
                          <Eye size={16} aria-hidden="true" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Rodapé de Paginação */}
        {!errorMessage && (
          <div className="audit-pagination-bar">
            <div className="audit-pagination-info">
              {total === 0 ? (
                <>
                  Mostrando <strong>0</strong> de <strong>0</strong> registros
                </>
              ) : (
                <>
                  Mostrando{' '}
                  <strong>
                    {formatCount(startRecord)}–{formatCount(endRecord)}
                  </strong>{' '}
                  de <strong>{formatCount(total)}</strong>{' '}
                  {total === 1 ? 'registro' : 'registros'}
                </>
              )}
            </div>

            <div className="audit-pagination-controls">
              <select
                aria-label="Registros por página"
                className="audit-select audit-pagesize-select"
                value={pageSize}
                onChange={(e) => {
                  const nextSize = Number(e.target.value);
                  setPageSize(nextSize);
                  setPage(1);
                }}
                disabled={loading}
              >
                {PAGE_SIZE_OPTIONS.map((size) => (
                  <option key={size} value={size}>
                    {size} por página
                  </option>
                ))}
              </select>

              <span className="audit-page-indicator">
                Página {formatCount(page)} de {formatCount(totalPages)}
              </span>

              <button
                type="button"
                className="audit-btn"
                onClick={() => setPage((prev) => Math.max(1, prev - 1))}
                disabled={page <= 1 || loading}
              >
                <ChevronLeft size={15} aria-hidden="true" />
                Anterior
              </button>

              <button
                type="button"
                className="audit-btn"
                onClick={() => setPage((prev) => Math.min(totalPages, prev + 1))}
                disabled={page >= totalPages || loading}
              >
                Próxima
                <ChevronRight size={15} aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Modal Forense de Detalhes (Somente Leitura) */}
      {selectedEntry && selectedDateTime && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="audit-detail-modal-title"
          onClick={() => setSelectedEntry(null)}
        >
          <div
            className="modal-card audit-modal-card"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-header">
              <div className="modal-title-group">
                <p className="modal-kicker">
                  REGISTRO FORENSE DE AUDITORIA · SOMENTE LEITURA
                </p>
                <div className="audit-modal-header-main">
                  <h3 id="audit-detail-modal-title" className="modal-title">
                    Evento #{selectedEntry.id}
                  </h3>
                  <span
                    className={`audit-outcome-badge audit-outcome-badge--${selectedEntry.outcome}`}
                  >
                    {getAuditOutcomeLabel(selectedEntry.outcome)}
                  </span>
                  <span className="audit-inline-code">
                    HTTP {selectedEntry.statusCode}
                  </span>
                </div>
              </div>

              <button
                type="button"
                className="modal-close-btn"
                onClick={() => setSelectedEntry(null)}
                aria-label="Fechar detalhes do evento"
                title="Fechar (ESC)"
              >
                <X size={18} />
              </button>
            </div>

            <div className="modal-body audit-modal-body">
              {/* Resumo */}
              <div className="audit-forensic-summary">
                <div className="audit-forensic-summary-label">Resumo da Ação</div>
                <div className="audit-forensic-summary-text">{selectedEntry.summary}</div>
              </div>

              {/* Grade Forense */}
              <div className="audit-forensic-grid">
                {/* Identificação & Tempo */}
                <div className="audit-forensic-section">
                  <div className="audit-forensic-section-title">
                    <Clock size={14} aria-hidden="true" />
                    Identificação &amp; Tempo
                  </div>
                  <div className="audit-kv-list">
                    <div className="audit-kv-row">
                      <span className="audit-kv-key">ID do Registro</span>
                      <span className="audit-kv-val">
                        <code className="audit-inline-code">#{selectedEntry.id}</code>
                      </span>
                    </div>
                    <div className="audit-kv-row">
                      <span className="audit-kv-key">Data/Hora (Local)</span>
                      <span className="audit-kv-val">
                        <Calendar size={13} aria-hidden="true" />
                        {selectedDateTime.full}
                      </span>
                    </div>
                    <div className="audit-kv-row">
                      <span className="audit-kv-key">Timestamp ISO UTC</span>
                      <span className="audit-kv-val">
                        <code className="audit-inline-code">{selectedEntry.createdAt}</code>
                      </span>
                    </div>
                    <div className="audit-kv-row">
                      <span className="audit-kv-key">Duração da Requisição</span>
                      <span className="audit-kv-val">
                        {formatAuditDuration(selectedEntry.durationMs)}
                        {selectedEntry.durationMs >= 1000 && (
                          <code className="audit-inline-code">
                            {formatCount(selectedEntry.durationMs)} ms
                          </code>
                        )}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Ator Completo */}
                <div className="audit-forensic-section">
                  <div className="audit-forensic-section-title">
                    <User size={14} aria-hidden="true" />
                    Ator Responsável
                  </div>
                  <div className="audit-kv-list">
                    <div className="audit-kv-row">
                      <span className="audit-kv-key">Nome de Exibição</span>
                      <span className="audit-kv-val">
                        {selectedEntry.actorDisplayName || '—'}
                      </span>
                    </div>
                    <div className="audit-kv-row">
                      <span className="audit-kv-key">Username (Login)</span>
                      <span className="audit-kv-val">
                        {selectedEntry.actorUsername ? (
                          <code className="audit-inline-code">
                            @{selectedEntry.actorUsername}
                          </code>
                        ) : (
                          '—'
                        )}
                      </span>
                    </div>
                    <div className="audit-kv-row">
                      <span className="audit-kv-key">User ID (Snapshot)</span>
                      <span className="audit-kv-val">
                        {selectedEntry.actorUserId ? (
                          <code className="audit-inline-code">
                            {selectedEntry.actorUserId}
                          </code>
                        ) : (
                          '—'
                        )}
                      </span>
                    </div>
                    <div className="audit-kv-row">
                      <span className="audit-kv-key">Perfil</span>
                      <span className="audit-kv-val">
                        <span className={getRoleBadgeClass(selectedEntry.actorRole)}>
                          {getAuditActorRoleLabel(selectedEntry.actorRole)}
                        </span>
                      </span>
                    </div>
                  </div>
                </div>

                {/* Endpoint & Classificação */}
                <div className="audit-forensic-section">
                  <div className="audit-forensic-section-title">
                    <Terminal size={14} aria-hidden="true" />
                    Endpoint &amp; Ação
                  </div>
                  <div className="audit-kv-list">
                    <div className="audit-kv-row">
                      <span className="audit-kv-key">Método &amp; Caminho Sanitizado</span>
                      <span className="audit-kv-val">
                        <span className={getMethodBadgeClass(selectedEntry.method)}>
                          {selectedEntry.method}
                        </span>
                        <code className="audit-inline-code">{selectedEntry.path}</code>
                      </span>
                    </div>
                    <div className="audit-kv-row">
                      <span className="audit-kv-key">Módulo</span>
                      <span className="audit-kv-val">
                        <span className="audit-module-pill">
                          {getAuditModuleLabel(selectedEntry.module)}
                        </span>
                        <code className="audit-inline-code">{selectedEntry.module}</code>
                      </span>
                    </div>
                    <div className="audit-kv-row">
                      <span className="audit-kv-key">Ação Canônica</span>
                      <span className="audit-kv-val">
                        <code className="audit-inline-code">{selectedEntry.action}</code>
                      </span>
                    </div>
                    <div className="audit-kv-row">
                      <span className="audit-kv-key">Resultado &amp; Status HTTP</span>
                      <span className="audit-kv-val">
                        <span
                          className={`audit-outcome-badge audit-outcome-badge--${selectedEntry.outcome}`}
                        >
                          {getAuditOutcomeLabel(selectedEntry.outcome)}
                        </span>
                        <code className="audit-inline-code">
                          {selectedEntry.statusCode}
                        </code>
                      </span>
                    </div>
                  </div>
                </div>

                {/* Recurso & Origem */}
                <div className="audit-forensic-section">
                  <div className="audit-forensic-section-title">
                    <Globe size={14} aria-hidden="true" />
                    Origem &amp; Recurso Alvo
                  </div>
                  <div className="audit-kv-list">
                    <div className="audit-kv-row">
                      <span className="audit-kv-key">Endereço IP</span>
                      <span className="audit-kv-val">
                        <code className="audit-inline-code">
                          {selectedEntry.clientIp || '—'}
                        </code>
                      </span>
                    </div>
                    <div className="audit-kv-row">
                      <span className="audit-kv-key">Recurso (Tipo / ID)</span>
                      <span className="audit-kv-val">
                        {selectedEntry.resourceType ? (
                          <code className="audit-inline-code">
                            {selectedEntry.resourceType}
                          </code>
                        ) : (
                          '—'
                        )}
                        {selectedEntry.resourceId && (
                          <code className="audit-inline-code">
                            {selectedEntry.resourceId}
                          </code>
                        )}
                      </span>
                    </div>
                    <div className="audit-kv-row">
                      <span className="audit-kv-key">Rótulo do Recurso</span>
                      <span className="audit-kv-val">
                        {selectedEntry.resourceLabel || '—'}
                      </span>
                    </div>
                    <div className="audit-kv-row">
                      <span className="audit-kv-key">User-Agent</span>
                      <span className="audit-ua-text">
                        {selectedEntry.userAgent || '—'}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Bloco de Metadados JSON */}
              <div className="audit-metadata-block">
                <div className="audit-metadata-header">
                  <span className="audit-metadata-title">
                    <FileJson size={14} aria-hidden="true" />
                    Metadados Sanitizados (JSON)
                  </span>
                  <button
                    type="button"
                    className={`audit-btn audit-copy-btn${copiedMetadata ? ' is-copied' : ''}`}
                    onClick={() => void handleCopyMetadata()}
                  >
                    {copiedMetadata ? (
                      <>
                        <Check size={14} aria-hidden="true" />
                        Copiado!
                      </>
                    ) : (
                      <>
                        <Copy size={14} aria-hidden="true" />
                        Copiar JSON
                      </>
                    )}
                  </button>
                </div>
                <pre className="audit-metadata-pre">{selectedMetadataJson}</pre>
              </div>
            </div>

            <div className="modal-footer audit-modal-footer">
              <span className="audit-modal-immutability-note">
                <Lock size={13} aria-hidden="true" />
                Registro append-only imutável — edição e exclusão desabilitadas
              </span>
              <button
                type="button"
                className="audit-btn audit-btn-primary"
                onClick={() => setSelectedEntry(null)}
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AuditLogHub;
