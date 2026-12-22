import {
  getAuditActorRoleLabel,
  getAuditModuleLabel,
  getAuditOutcomeLabel,
  type AuditExportFormat,
  type AuditLogEntry,
  type AuditQueryFilters,
} from '../src/types/audit.ts';

export interface AuditExportContext {
  exportedAt?: string;
  exportedBy: {
    userId?: string | null;
    username?: string | null;
    displayName: string;
    role?: string | null;
  };
  filters: AuditQueryFilters;
  totalMatching: number;
  truncated: boolean;
}

const DANGEROUS_CELL_START_RE = /^[=+\-@\t\r]/;
const DANGEROUS_CELL_TRIMMED_START_RE = /^[=+\-@]/;

const CSV_BOM = '\uFEFF';
const CSV_SEPARATOR = ';';
const CSV_CRLF = '\r\n';

const AUDIT_EXPORT_COLUMNS = [
  { key: 'id', header: 'ID', width: 10 },
  { key: 'createdAt', header: 'Data/Hora (UTC)', width: 24 },
  { key: 'actorDisplayName', header: 'Usuário', width: 24 },
  { key: 'actorUsername', header: 'Login', width: 18 },
  { key: 'actorRole', header: 'Perfil', width: 14 },
  { key: 'module', header: 'Módulo', width: 18 },
  { key: 'action', header: 'Ação', width: 28 },
  { key: 'outcome', header: 'Resultado', width: 14 },
  { key: 'statusCode', header: 'Status HTTP', width: 13 },
  { key: 'method', header: 'Método', width: 10 },
  { key: 'path', header: 'Caminho', width: 34 },
  { key: 'resourceType', header: 'Tipo de Recurso', width: 18 },
  { key: 'resourceId', header: 'ID do Recurso', width: 24 },
  { key: 'resourceLabel', header: 'Rótulo do Recurso', width: 28 },
  { key: 'summary', header: 'Resumo', width: 48 },
  { key: 'clientIp', header: 'IP', width: 18 },
  { key: 'userAgent', header: 'User-Agent', width: 34 },
  { key: 'durationMs', header: 'Duração (ms)', width: 14 },
  { key: 'metadata', header: 'Metadados (JSON)', width: 46 },
] as const;

/**
 * Neutraliza fórmulas de planilhas (CSV / XLSX Formula Injection):
 * prefixa com apóstrofo `'` valores que iniciam com `=`, `+`, `-`, `@`, `\t`, `\r`
 * ou cujo `trimStart()` comece com `=`, `+`, `-`, `@`.
 */
export function sanitizeSpreadsheetCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const text =
    typeof value === 'string'
      ? value
      : typeof value === 'number' || typeof value === 'boolean'
        ? String(value)
        : JSON.stringify(value);
  if (!text) return '';
  if (
    DANGEROUS_CELL_START_RE.test(text) ||
    DANGEROUS_CELL_TRIMMED_START_RE.test(text.trimStart())
  ) {
    return `'${text}`;
  }
  return text;
}

function escapeCsvCell(rawValue: unknown): string {
  const safe = sanitizeSpreadsheetCell(rawValue);
  if (
    safe.includes(CSV_SEPARATOR) ||
    safe.includes('"') ||
    safe.includes('\r') ||
    safe.includes('\n')
  ) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function formatEntryActorName(entry: AuditLogEntry): string {
  if (entry.actorDisplayName) return entry.actorDisplayName;
  if (entry.actorUsername) return entry.actorUsername;
  if (entry.actorRole === 'system') return 'Sistema';
  return 'Anônimo';
}

function formatMetadataJson(metadata: Record<string, unknown> | null | undefined): string {
  if (!metadata || Object.keys(metadata).length === 0) return '{}';
  try {
    return JSON.stringify(metadata);
  } catch {
    return '{}';
  }
}

export function buildAuditExportFilename(
  format: AuditExportFormat,
  now: Date = new Date()
): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = [
    now.getUTCFullYear(),
    pad(now.getUTCMonth() + 1),
    pad(now.getUTCDate()),
    '-',
    pad(now.getUTCHours()),
    pad(now.getUTCMinutes()),
    pad(now.getUTCSeconds()),
  ].join('');
  return `auditoria-benhermes-${stamp}.${format}`;
}

/**
 * Gera CSV no padrão Excel BR:
 * - BOM UTF-8 (`\uFEFF`)
 * - Separador `;`
 * - Quebra CRLF (`\r\n`)
 * - Escaping RFC 4180 + proteção anti-Formula Injection
 */
export function buildAuditCsv(items: readonly AuditLogEntry[]): string {
  const headerLine = AUDIT_EXPORT_COLUMNS.map((col) => escapeCsvCell(col.header)).join(
    CSV_SEPARATOR
  );

  const lines: string[] = [headerLine];
  for (const entry of items) {
    const rowValues: unknown[] = [
      entry.id,
      entry.createdAt,
      formatEntryActorName(entry),
      entry.actorUsername ?? '',
      getAuditActorRoleLabel(entry.actorRole),
      getAuditModuleLabel(entry.module),
      entry.action,
      getAuditOutcomeLabel(entry.outcome),
      entry.statusCode,
      entry.method,
      entry.path,
      entry.resourceType ?? '',
      entry.resourceId ?? '',
      entry.resourceLabel ?? '',
      entry.summary,
      entry.clientIp ?? '',
      entry.userAgent ?? '',
      entry.durationMs,
      formatMetadataJson(entry.metadata),
    ];
    lines.push(rowValues.map(escapeCsvCell).join(CSV_SEPARATOR));
  }

  return `${CSV_BOM}${lines.join(CSV_CRLF)}${CSV_CRLF}`;
}

function cleanActiveFilters(filters: AuditQueryFilters): Record<string, string> {
  const result: Record<string, string> = {};
  const map: Array<[string, unknown]> = [
    ['search', filters.search],
    ['module', filters.module],
    ['action', filters.action],
    ['outcome', filters.outcome],
    ['actor', filters.actor],
    ['method', filters.method],
    ['ip', filters.ip],
    ['from', filters.from],
    ['to', filters.to],
  ];
  for (const [k, v] of map) {
    if (typeof v === 'string' && v.trim()) {
      result[k] = v.trim();
    }
  }
  return result;
}

/**
 * Gera planilha XLSX via `exceljs` com abas `Auditoria` e `Resumo`,
 * aplicando `sanitizeSpreadsheetCell` em TODAS as células de texto.
 */
export async function buildAuditXlsx(
  items: readonly AuditLogEntry[],
  context: AuditExportContext
): Promise<Buffer> {
  const mod = await import('exceljs');
  const ExcelJS = (mod as any).default?.Workbook ? (mod as any).default : mod;

  const exportedAtIso = context.exportedAt || new Date().toISOString();
  const workbook = new ExcelJS.Workbook();
  workbook.creator = sanitizeSpreadsheetCell(context.exportedBy.displayName || 'BenHermes');
  workbook.created = new Date(exportedAtIso);

  // ==========================================
  // Aba 1: Auditoria
  // ==========================================
  const auditSheet = workbook.addWorksheet('Auditoria', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });

  auditSheet.columns = AUDIT_EXPORT_COLUMNS.map((col) => ({
    header: sanitizeSpreadsheetCell(col.header),
    key: col.key,
    width: col.width,
  }));

  const headerRow = auditSheet.getRow(1);
  headerRow.height = 24;
  headerRow.eachCell((cell: any) => {
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF1D4ED8' },
    };
    cell.font = {
      bold: true,
      color: { argb: 'FFFFFFFF' },
      size: 11,
    };
    cell.alignment = {
      vertical: 'middle',
      horizontal: 'left',
      wrapText: true,
    };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FF1E40AF' } },
      bottom: { style: 'thin', color: { argb: 'FF1E40AF' } },
      left: { style: 'thin', color: { argb: 'FF1E40AF' } },
      right: { style: 'thin', color: { argb: 'FF1E40AF' } },
    };
  });

  let successCount = 0;
  let deniedCount = 0;
  let errorCount = 0;

  items.forEach((entry, idx) => {
    if (entry.outcome === 'success') successCount++;
    else if (entry.outcome === 'denied') deniedCount++;
    else errorCount++;

    const row = auditSheet.addRow({
      id: entry.id,
      createdAt: sanitizeSpreadsheetCell(entry.createdAt),
      actorDisplayName: sanitizeSpreadsheetCell(formatEntryActorName(entry)),
      actorUsername: sanitizeSpreadsheetCell(entry.actorUsername ?? ''),
      actorRole: sanitizeSpreadsheetCell(getAuditActorRoleLabel(entry.actorRole)),
      module: sanitizeSpreadsheetCell(getAuditModuleLabel(entry.module)),
      action: sanitizeSpreadsheetCell(entry.action),
      outcome: sanitizeSpreadsheetCell(getAuditOutcomeLabel(entry.outcome)),
      statusCode: entry.statusCode,
      method: sanitizeSpreadsheetCell(entry.method),
      path: sanitizeSpreadsheetCell(entry.path),
      resourceType: sanitizeSpreadsheetCell(entry.resourceType ?? ''),
      resourceId: sanitizeSpreadsheetCell(entry.resourceId ?? ''),
      resourceLabel: sanitizeSpreadsheetCell(entry.resourceLabel ?? ''),
      summary: sanitizeSpreadsheetCell(entry.summary),
      clientIp: sanitizeSpreadsheetCell(entry.clientIp ?? ''),
      userAgent: sanitizeSpreadsheetCell(entry.userAgent ?? ''),
      durationMs: entry.durationMs,
      metadata: sanitizeSpreadsheetCell(formatMetadataJson(entry.metadata)),
    });

    const isZebra = idx % 2 === 1;
    row.eachCell({ includeEmpty: true }, (cell: any, colNumber: number) => {
      cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: false };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      };

      // Coluna 8 = Resultado (cor semântica por outcome)
      if (colNumber === 8) {
        if (entry.outcome === 'success') {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } };
          cell.font = { bold: true, color: { argb: 'FF166534' } };
        } else if (entry.outcome === 'denied') {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
          cell.font = { bold: true, color: { argb: 'FF92400E' } };
        } else {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
          cell.font = { bold: true, color: { argb: 'FF991B1B' } };
        }
      } else if (isZebra) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      }
    });
  });

  // Autofilter abrangendo todas as colunas do cabeçalho
  auditSheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: Math.max(1, items.length + 1), column: AUDIT_EXPORT_COLUMNS.length },
  };

  // ==========================================
  // Aba 2: Resumo
  // ==========================================
  const summarySheet = workbook.addWorksheet('Resumo');
  summarySheet.columns = [
    { header: 'Campo', key: 'label', width: 32 },
    { header: 'Valor', key: 'value', width: 64 },
  ];

  const summaryHeader = summarySheet.getRow(1);
  summaryHeader.height = 24;
  summaryHeader.eachCell((cell: any) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D4ED8' } };
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
    cell.alignment = { vertical: 'middle', horizontal: 'left' };
  });

  const exporterLabel = context.exportedBy.username
    ? `${context.exportedBy.displayName} (@${context.exportedBy.username})`
    : context.exportedBy.displayName;

  const summaryRows: Array<{ label: string; value: string | number }> = [
    { label: 'Relatório', value: sanitizeSpreadsheetCell('Log Centralizado de Auditoria — BenHermes') },
    { label: 'Exportado por', value: sanitizeSpreadsheetCell(exporterLabel) },
    {
      label: 'Perfil do exportador',
      value: sanitizeSpreadsheetCell(getAuditActorRoleLabel(context.exportedBy.role)),
    },
    { label: 'Data/Hora da exportação (UTC)', value: sanitizeSpreadsheetCell(exportedAtIso) },
    { label: 'Total correspondente aos filtros', value: context.totalMatching },
    { label: 'Registros exportados', value: items.length },
    {
      label: 'Truncado pelo limite máximo',
      value: sanitizeSpreadsheetCell(context.truncated ? 'Sim' : 'Não'),
    },
    { label: 'Sucesso (exportados)', value: successCount },
    { label: 'Negados (exportados)', value: deniedCount },
    { label: 'Erros (exportados)', value: errorCount },
  ];

  const activeFilters = cleanActiveFilters(context.filters);
  const filterLabels: Record<string, string> = {
    search: 'Filtro: Busca',
    module: 'Filtro: Módulo',
    action: 'Filtro: Ação',
    outcome: 'Filtro: Resultado',
    actor: 'Filtro: Usuário/Ator',
    method: 'Filtro: Método HTTP',
    ip: 'Filtro: IP',
    from: 'Filtro: Período (De)',
    to: 'Filtro: Período (Até)',
  };

  if (Object.keys(activeFilters).length === 0) {
    summaryRows.push({
      label: 'Filtros aplicados',
      value: sanitizeSpreadsheetCell('Nenhum (histórico completo)'),
    });
  } else {
    for (const [k, v] of Object.entries(activeFilters)) {
      summaryRows.push({
        label: sanitizeSpreadsheetCell(filterLabels[k] || `Filtro: ${k}`),
        value: sanitizeSpreadsheetCell(v),
      });
    }
  }

  summaryRows.forEach((item, idx) => {
    const row = summarySheet.addRow({
      label: sanitizeSpreadsheetCell(item.label),
      value: typeof item.value === 'number' ? item.value : sanitizeSpreadsheetCell(item.value),
    });
    row.getCell(1).font = { bold: true };
    if (idx % 2 === 1) {
      row.eachCell((cell: any) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      });
    }
  });

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

/**
 * Gera envelope JSON estruturado formatado para exportação forense.
 */
export function buildAuditJson(
  items: readonly AuditLogEntry[],
  context: AuditExportContext
): string {
  const envelope = {
    exportedAt: context.exportedAt || new Date().toISOString(),
    exportedBy: {
      userId: context.exportedBy.userId ?? null,
      username: context.exportedBy.username ?? null,
      displayName: context.exportedBy.displayName,
      role: context.exportedBy.role ?? null,
    },
    filters: cleanActiveFilters(context.filters),
    totalMatching: context.totalMatching,
    exportedCount: items.length,
    truncated: context.truncated,
    items,
  };
  return JSON.stringify(envelope, null, 2);
}
