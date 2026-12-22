import type {
  AuditExportFormat,
  AuditLogEntry,
  AuditQueryFilters,
} from '../types/audit';

export type AuditDatePreset = 'today' | '7d' | '30d' | 'all';

const DATE_INPUT_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function formatLocalDateInput(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function parseLocalDateInput(
  value: string | undefined,
  endOfDay: boolean
): string | undefined {
  if (!value || typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  const match = DATE_INPUT_REGEX.exec(trimmed);
  if (!match) return undefined;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  const date = endOfDay
    ? new Date(year, month - 1, day, 23, 59, 59, 999)
    : new Date(year, month - 1, day, 0, 0, 0, 0);

  if (
    Number.isNaN(date.getTime()) ||
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return undefined;
  }

  return date.toISOString();
}

/**
 * Monta URLSearchParams para consultas e exportações de auditoria,
 * omitindo valores vazios/undefined e normalizando strings com trim().
 */
export function buildAuditQueryParams(
  filters: AuditQueryFilters,
  extra?: { format?: AuditExportFormat; limit?: number }
): URLSearchParams {
  const params = new URLSearchParams();

  if (
    typeof filters.page === 'number' &&
    Number.isFinite(filters.page) &&
    filters.page > 0
  ) {
    params.set('page', String(Math.floor(filters.page)));
  }

  if (
    typeof filters.pageSize === 'number' &&
    Number.isFinite(filters.pageSize) &&
    filters.pageSize > 0
  ) {
    params.set('pageSize', String(Math.floor(filters.pageSize)));
  }

  const appendString = (key: string, value: string | undefined, upper = false) => {
    if (typeof value !== 'string') return;
    const normalized = upper ? value.trim().toUpperCase() : value.trim();
    if (normalized) {
      params.set(key, normalized);
    }
  };

  appendString('search', filters.search);
  appendString('module', filters.module);
  appendString('action', filters.action);
  appendString('outcome', filters.outcome);
  appendString('actor', filters.actor);
  appendString('method', filters.method, true);
  appendString('ip', filters.ip);
  appendString('from', filters.from);
  appendString('to', filters.to);

  if (extra?.format) {
    const format = extra.format.trim();
    if (format) {
      params.set('format', format);
    }
  }

  if (
    typeof extra?.limit === 'number' &&
    Number.isFinite(extra.limit) &&
    extra.limit > 0
  ) {
    params.set('limit', String(Math.floor(extra.limit)));
  }

  return params;
}

/**
 * Converte datas locais de inputs <input type="date"> (YYYY-MM-DD)
 * em limites ISO UTC (00:00:00.000 local e 23:59:59.999 local).
 */
export function localDateInputToIsoBounds(
  fromDate?: string,
  toDate?: string
): { from?: string; to?: string } {
  const result: { from?: string; to?: string } = {};

  const fromIso = parseLocalDateInput(fromDate, false);
  if (fromIso) {
    result.from = fromIso;
  }

  const toIso = parseLocalDateInput(toDate, true);
  if (toIso) {
    result.to = toIso;
  }

  return result;
}

/**
 * Retorna strings YYYY-MM-DD no fuso horário local para atalhos rápidos de período.
 */
export function getPresetDateRange(
  preset: AuditDatePreset,
  now?: Date
): { fromDate: string; toDate: string } {
  if (preset === 'all') {
    return { fromDate: '', toDate: '' };
  }

  const ref =
    now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  const toDate = formatLocalDateInput(ref);

  if (preset === 'today') {
    return { fromDate: toDate, toDate };
  }

  const daysOffset = preset === '7d' ? 6 : 29;
  const start = new Date(
    ref.getFullYear(),
    ref.getMonth(),
    ref.getDate() - daysOffset
  );

  return {
    fromDate: formatLocalDateInput(start),
    toDate,
  };
}

/**
 * Formata timestamp ISO em data (DD/MM/AAAA) e hora (HH:MM:SS) no fuso local (pt-BR),
 * com fallback seguro para entradas inválidas.
 */
export function formatAuditDateTime(iso: string): {
  date: string;
  time: string;
  full: string;
} {
  if (!iso || typeof iso !== 'string') {
    return { date: '—', time: '—', full: '—' };
  }

  const parsed = new Date(iso.trim());
  if (Number.isNaN(parsed.getTime())) {
    return { date: '—', time: '—', full: '—' };
  }

  const date = `${pad2(parsed.getDate())}/${pad2(parsed.getMonth() + 1)}/${parsed.getFullYear()}`;
  const time = `${pad2(parsed.getHours())}:${pad2(parsed.getMinutes())}:${pad2(parsed.getSeconds())}`;

  return {
    date,
    time,
    full: `${date} ${time}`,
  };
}

/**
 * Formata duração de requisição em milissegundos de forma amigável em pt-BR (ex.: "12 ms", "1,4 s").
 */
export function formatAuditDuration(ms: number): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) {
    return '0 ms';
  }

  const rounded = Math.round(ms);
  if (rounded < 1000) {
    return `${rounded} ms`;
  }

  if (rounded < 60_000) {
    const seconds = (rounded / 1000).toFixed(1).replace('.', ',');
    return `${seconds} s`;
  }

  const totalSeconds = Math.round(rounded / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const remainingSeconds = totalSeconds % 60;
  return remainingSeconds > 0 ? `${minutes}m ${remainingSeconds}s` : `${minutes}m`;
}

/**
 * Resolve o texto principal e secundário de exibição do ator de um evento de auditoria.
 */
export function formatAuditActorDisplay(
  entry: Pick<AuditLogEntry, 'actorDisplayName' | 'actorUsername' | 'actorRole'>
): { primary: string; secondary: string | null } {
  const displayName = entry.actorDisplayName?.trim() || '';
  const username = entry.actorUsername?.trim() || '';

  if (displayName && username) {
    return {
      primary: displayName,
      secondary: `@${username}`,
    };
  }

  if (displayName) {
    return {
      primary: displayName,
      secondary: null,
    };
  }

  if (username) {
    return {
      primary: `@${username}`,
      secondary: null,
    };
  }

  if (entry.actorRole === 'system') {
    return {
      primary: 'Sistema',
      secondary: null,
    };
  }

  return {
    primary: 'Anônimo',
    secondary: null,
  };
}

function sanitizeFilename(raw: string): string {
  const cleaned = raw
    .replace(/[\r\n\0-\x1f\x7f]/g, '')
    .trim();

  if (!cleaned) return '';

  const parts = cleaned.split(/[\\/]/);
  const base = (parts[parts.length - 1] || '').trim();

  if (!base || base === '.' || base === '..') {
    return '';
  }

  return base;
}

/**
 * Extrai com segurança o nome do arquivo de um header Content-Disposition,
 * suportando RFC 5987 (filename*=UTF-8''...) e filename="..." / filename=...
 */
export function parseContentDispositionFilename(
  header: string | null,
  fallback: string
): string {
  if (!header || typeof header !== 'string') {
    return fallback;
  }

  // Prioriza filename*=charset'lang'encoded (RFC 5987 / RFC 6266)
  const extMatch = /filename\*\s*=\s*(?:UTF-8|utf-8)'[^']*'([^;]+)/i.exec(header);
  if (extMatch && extMatch[1]) {
    const rawValue = extMatch[1].trim().replace(/^["']|["']$/g, '');
    try {
      const decoded = decodeURIComponent(rawValue);
      const safe = sanitizeFilename(decoded);
      if (safe) return safe;
    } catch {
      // Fallback para filename ASCII abaixo caso percent-encoding seja inválido
    }
  }

  // Fallback: filename="valor" (com suporte a aspas escapadas) ou filename=valor
  const quotedMatch = /filename\s*=\s*"((?:\\.|[^"\\])*)"/i.exec(header);
  if (quotedMatch && quotedMatch[1]) {
    const unescaped = quotedMatch[1].replace(/\\(.)/g, '$1');
    const safe = sanitizeFilename(unescaped);
    if (safe) return safe;
  }

  const unquotedMatch = /filename\s*=\s*([^;\s]+)/i.exec(header);
  if (unquotedMatch && unquotedMatch[1]) {
    const safe = sanitizeFilename(unquotedMatch[1].replace(/^["']|["']$/g, ''));
    if (safe) return safe;
  }

  return fallback;
}

/**
 * Formata metadados sanitizados em JSON legível (pretty-printed),
 * protegido contra valores nulos, BigInt ou referências circulares.
 */
export function formatMetadataPreview(
  metadata: Record<string, unknown>
): string {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return '{}';
  }

  try {
    const serialized = JSON.stringify(
      metadata,
      (_key, value: unknown) =>
        typeof value === 'bigint' ? value.toString() : value,
      2
    );
    return serialized || '{}';
  } catch {
    // Fallback com detecção de ciclos reais por pilha de ancestrais
    const ancestors: object[] = [];
    try {
      const serialized = JSON.stringify(
        metadata,
        function (this: unknown, _key: string, value: unknown) {
          if (typeof value === 'bigint') {
            return value.toString();
          }
          if (value !== null && typeof value === 'object') {
            while (ancestors.length > 0 && ancestors[ancestors.length - 1] !== this) {
              ancestors.pop();
            }
            if (ancestors.includes(value)) {
              return '[Circular]';
            }
            ancestors.push(value);
          }
          return value;
        },
        2
      );
      return serialized || '{}';
    } catch {
      return '{}';
    }
  }
}
