export const BASE_DIGITAL_HEADER =
  'CPF;BENEFICIO;NOME;TELEFONE1;TELEFONE2;TELEFONE3;TELEFONE4;TELEFONE5';

export const DEFAULT_BASE_NAME = 'BASE-DIGITAL';

export const MAX_RECENT_BASE_NAMES = 5;

export type CsvDelimiter = ';' | ',' | '\t';

export interface BaseColumnMapping {
  cpf: string;
  beneficio: string;
  nome: string;
}

export interface ParsedCsvSourceFile {
  id: string;
  fileName: string;
  fileSizeBytes: number;
  delimiter: CsvDelimiter;
  headers: string[];
  rows: string[][];
  headerRowIndex: number;
  mapping: BaseColumnMapping;
  isValidMapping: boolean;
}

export interface ConsolidatedBaseRow {
  cpf: string;
  beneficio: string;
  nome: string;
  sourceFileName: string;
}

export interface BaseFilenameConfig {
  baseName: string;
  includeDate?: boolean;
  includeTime?: boolean;
  includeTimestamp?: boolean;
  timestampSuffix?: string | null;
}

export interface ResolvedBaseFilename {
  fileName: string;
  baseName: string;
  includeDate: boolean;
  includeTime: boolean;
  includeTimestamp: boolean;
  timestampSuffix: string | null;
}

export interface StoredGeneratedBase {
  id: string;
  name: string;
  baseName: string;
  includeDate: boolean;
  includeTime: boolean;
  includeTimestamp: boolean;
  timestampSuffix: string | null;
  storagePath: string;
  sizeBytes: number;
  rowCount: number;
  sourceFilesCount: number;
  sourceFileNames: string[];
  userId: string;
  authorName: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateGeneratedBaseMetadata {
  baseName: string;
  includeDate?: boolean;
  includeTime?: boolean;
  includeTimestamp?: boolean;
  timestampSuffix?: string | null;
  rowCount: number;
  sourceFileNames: string[];
}

export interface RenameGeneratedBaseInput {
  baseName: string;
  includeDate?: boolean;
  includeTime?: boolean;
  includeTimestamp?: boolean;
  timestampSuffix?: string | null;
}

export interface BasesListResponse {
  bases: StoredGeneratedBase[];
  recentBaseNames: string[];
}

const VALID_FULL_SUFFIX_RE = /^_?(\d{8})-(\d{2})[:-](\d{2})$/;
const VALID_DATE_SUFFIX_RE = /^_?(\d{8})$/;
const VALID_TIME_SUFFIX_RE = /^_?(\d{2})[:-](\d{2})$/;
const TRAILING_TIMESTAMP_RE = /(?:_\d{8}-\d{2}[:-]\d{2}|_\d{8}|_\d{2}[:-]\d{2})$/;

/**
 * Resolve as flags independentes de data e hora, mantendo compatibilidade com
 * payloads legados que informam apenas includeTimestamp.
 */
export function resolveBaseTimestampFlags(config: {
  includeDate?: boolean;
  includeTime?: boolean;
  includeTimestamp?: boolean;
}): { includeDate: boolean; includeTime: boolean; includeTimestamp: boolean } {
  const hasExplicitDate = typeof config.includeDate === 'boolean';
  const hasExplicitTime = typeof config.includeTime === 'boolean';

  if (!hasExplicitDate && !hasExplicitTime) {
    const legacy = Boolean(config.includeTimestamp);
    return {
      includeDate: legacy,
      includeTime: legacy,
      includeTimestamp: legacy,
    };
  }

  const includeDate = Boolean(config.includeDate);
  const includeTime = Boolean(config.includeTime);
  return {
    includeDate,
    includeTime,
    includeTimestamp: includeDate || includeTime,
  };
}

/**
 * Formata apenas a parte de data no padrão aaaammdd.
 */
export function formatBaseDatePart(date: Date = new Date()): string {
  const yyyy = String(date.getFullYear());
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yyyy}${mm}${dd}`;
}

/**
 * Formata apenas a parte de hora compatível com Windows no padrão hh-mm
 * (substitui ":" por "-" para evitar adaptação silenciosa do sistema operacional).
 */
export function formatBaseTimePart(date: Date = new Date()): string {
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${hh}-${min}`;
}

/**
 * Formata o sufixo de data/hora compatível com Windows:
 * _aaaammdd-hh-mm, _aaaammdd, _hh-mm ou '' conforme opções ativas.
 */
export function formatBaseTimestampSuffix(
  date: Date = new Date(),
  options?: { includeDate?: boolean; includeTime?: boolean }
): string {
  const includeDate = options === undefined ? true : Boolean(options.includeDate);
  const includeTime = options === undefined ? true : Boolean(options.includeTime);

  if (includeDate && includeTime) {
    return `_${formatBaseDatePart(date)}-${formatBaseTimePart(date)}`;
  }
  if (includeDate) {
    return `_${formatBaseDatePart(date)}`;
  }
  if (includeTime) {
    return `_${formatBaseTimePart(date)}`;
  }
  return '';
}

/**
 * Normaliza um sufixo de timestamp preservando partes válidas de data/hora já
 * existentes em `raw` e preenchendo eventuais partes ausentes com `fallbackDate`.
 */
export function normalizeTimestampSuffix(
  raw?: string | null,
  fallbackDate: Date = new Date(),
  options?: { includeDate?: boolean; includeTime?: boolean }
): string {
  const includeDate = options === undefined ? true : Boolean(options.includeDate);
  const includeTime = options === undefined ? true : Boolean(options.includeTime);

  if (!includeDate && !includeTime) {
    return '';
  }

  const trimmed = String(raw || '').trim();
  let extractedDate: string | null = null;
  let extractedTime: string | null = null;

  const fullMatch = VALID_FULL_SUFFIX_RE.exec(trimmed);
  if (fullMatch) {
    extractedDate = fullMatch[1];
    extractedTime = `${fullMatch[2]}-${fullMatch[3]}`;
  } else {
    const dateMatch = VALID_DATE_SUFFIX_RE.exec(trimmed);
    if (dateMatch) {
      extractedDate = dateMatch[1];
    } else {
      const timeMatch = VALID_TIME_SUFFIX_RE.exec(trimmed);
      if (timeMatch) {
        extractedTime = `${timeMatch[1]}-${timeMatch[2]}`;
      }
    }
  }

  const datePart = includeDate ? extractedDate ?? formatBaseDatePart(fallbackDate) : null;
  const timePart = includeTime ? extractedTime ?? formatBaseTimePart(fallbackDate) : null;

  if (datePart && timePart) {
    return `_${datePart}-${timePart}`;
  }
  if (datePart) {
    return `_${datePart}`;
  }
  if (timePart) {
    return `_${timePart}`;
  }
  return '';
}

/**
 * Higieniza o nome base do arquivo CSV para compatibilidade segura no Windows,
 * removendo extensão .csv repetida e eventual sufixo de data/hora duplicado.
 */
export function sanitizeBaseName(raw: string): string {
  let cleaned = String(raw || '').trim();
  cleaned = cleaned.replace(/\.csv$/i, '').trim();
  while (TRAILING_TIMESTAMP_RE.test(cleaned)) {
    cleaned = cleaned.replace(TRAILING_TIMESTAMP_RE, '').trim();
  }
  cleaned = cleaned.replace(/[<>:"/\\|?*\x00-\x1F]+/g, '-');
  cleaned = cleaned.replace(/\s+/g, ' ');
  cleaned = cleaned.replace(/^[.\s]+|[.\s]+$/g, '');
  if (cleaned.length > 120) {
    cleaned = cleaned.slice(0, 120).replace(/[.\s]+$/g, '');
  }
  return cleaned || DEFAULT_BASE_NAME;
}

/**
 * Constrói o nome final do arquivo CSV combinando o nome base e os toggles de data/hora.
 */
export function buildBaseCsvFilename(
  config: BaseFilenameConfig,
  fallbackDate: Date = new Date()
): ResolvedBaseFilename {
  const baseName = sanitizeBaseName(config.baseName);
  const { includeDate, includeTime, includeTimestamp } = resolveBaseTimestampFlags(config);
  const timestampSuffix = includeTimestamp
    ? normalizeTimestampSuffix(config.timestampSuffix, fallbackDate, {
        includeDate,
        includeTime,
      })
    : null;
  const fileName = `${baseName}${timestampSuffix ?? ''}.csv`;

  return {
    fileName,
    baseName,
    includeDate,
    includeTime,
    includeTimestamp,
    timestampSuffix,
  };
}

/**
 * Mantém a lista MRU (mais recente primeiro) com no máximo 5 nomes base,
 * deduplicada de forma case-insensitive.
 */
export function pushRecentBaseName(
  current: readonly string[],
  chosenName: string,
  limit: number = MAX_RECENT_BASE_NAMES
): string[] {
  const clean = sanitizeBaseName(chosenName);
  const cleanLower = clean.toLowerCase();
  const next: string[] = [clean];

  for (const item of current) {
    if (typeof item !== 'string') continue;
    const normalized = sanitizeBaseName(item);
    if (!normalized) continue;
    if (normalized.toLowerCase() === cleanLower) continue;
    if (next.some((existing) => existing.toLowerCase() === normalized.toLowerCase())) continue;
    next.push(normalized);
    if (next.length >= limit) break;
  }

  return next.slice(0, limit);
}
