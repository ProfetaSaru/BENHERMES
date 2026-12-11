import {
  BASE_DIGITAL_HEADER,
  BaseColumnMapping,
  ConsolidatedBaseRow,
  CsvDelimiter,
  ParsedCsvSourceFile,
  buildBaseCsvFilename,
  formatBaseDatePart,
  formatBaseTimePart,
  formatBaseTimestampSuffix,
  normalizeTimestampSuffix,
  pushRecentBaseName,
  resolveBaseTimestampFlags,
  sanitizeBaseName,
} from '../types/bases';

export {
  formatBaseDatePart,
  formatBaseTimePart,
  formatBaseTimestampSuffix,
  normalizeTimestampSuffix,
  resolveBaseTimestampFlags,
  sanitizeBaseName,
  buildBaseCsvFilename,
  pushRecentBaseName,
};

const CANDIDATE_DELIMITERS: readonly CsvDelimiter[] = [';', ',', '\t'];

const CORE_EXACT_PATTERNS: Record<keyof BaseColumnMapping, readonly string[]> = {
  cpf: ['cpf'],
  beneficio: ['beneficio', 'nb'],
  nome: ['nome'],
};

const EXTENDED_EXACT_PATTERNS: Record<keyof BaseColumnMapping, readonly string[]> = {
  cpf: [
    'nucpf',
    'nrcpf',
    'numcpf',
    'numerocpf',
    'cpfcliente',
    'cpftitular',
    'cpfsegurado',
    'cpfbeneficiario',
    'documento',
    'nrdocumento',
    'numdocumento',
    'doc',
  ],
  beneficio: [
    'nubeneficio',
    'nrbeneficio',
    'numbeneficio',
    'numerobeneficio',
    'numdocbeneficio',
    'beneficioinss',
    'numeronb',
    'nrnb',
    'nunb',
    'numnb',
    'benef',
    'matricula',
  ],
  nome: [
    'nomecompleto',
    'nomecliente',
    'nometitular',
    'nomesegurado',
    'nomebeneficiario',
    'nmcliente',
    'nmtitular',
    'nmsegurado',
    'nmbeneficiario',
    'cliente',
    'titular',
    'segurado',
    'razaosocial',
  ],
};

const PARTIAL_PATTERNS: Record<keyof BaseColumnMapping, readonly string[]> = {
  cpf: ['cpf', 'documento'],
  beneficio: ['beneficio', 'benef'],
  nome: ['nome', 'cliente', 'titular', 'segurado', 'razaosocial'],
};

const FALSE_POSITIVE_EXACT: Record<keyof BaseColumnMapping, readonly string[]> = {
  cpf: [
    'cpfrepresentante',
    'cpfprocurador',
    'cpfmae',
    'cpfpai',
    'cpfconjuge',
    'cpfoperador',
    'cpfsupervisor',
    'cpfgerente',
  ],
  beneficio: [
    'desbloqueionb',
    'tipobeneficio',
    'especiebeneficio',
    'situacaobeneficio',
    'statusbeneficio',
    'valorbeneficio',
    'databeneficio',
    'dibbeneficio',
    'ddb',
  ],
  nome: [
    'nomemae',
    'nomepai',
    'nomeconjuge',
    'nomerepresentante',
    'nomeprocurador',
    'nomebanco',
    'nomeagencia',
    'nomeoperador',
    'nomesupervisor',
    'nomegerente',
    'nomeagente',
    'nomeequipe',
    'nomeproduto',
    'nomeconvenio',
    'nomeespecie',
  ],
};

const FALSE_POSITIVE_SUBSTRINGS: Record<keyof BaseColumnMapping, readonly string[]> = {
  cpf: [
    'representante',
    'procurador',
    'operador',
    'supervisor',
    'gerente',
    'status',
    'situacao',
    'validacao',
    'consulta',
    'data',
    'tipo',
  ],
  beneficio: [
    'desbloqueio',
    'especie',
    'situacao',
    'status',
    'valor',
    'tipo',
    'data',
    'concessao',
    'dt',
    'dib',
    'ddb',
    'inicio',
    'fim',
    'cessacao',
  ],
  nome: [
    'mae',
    'pai',
    'conjuge',
    'representante',
    'procurador',
    'banco',
    'operador',
    'supervisor',
    'gerente',
    'agente',
    'equipe',
    'produto',
    'convenio',
    'id',
    'codigo',
    'cod',
    'email',
    'telefone',
    'celular',
    'fone',
    'contato',
    'endereco',
    'cidade',
    'estado',
    'uf',
    'cep',
    'status',
    'tipo',
    'data',
  ],
};

function normalizeHeaderText(text: string): string {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function tokenizeHeaderText(text: string): string[] {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function isFalsePositiveHeader(
  field: keyof BaseColumnMapping,
  normalized: string,
  tokens: readonly string[]
): boolean {
  if (FALSE_POSITIVE_EXACT[field].includes(normalized)) {
    return true;
  }
  const badSubstrings = FALSE_POSITIVE_SUBSTRINGS[field];
  return tokens.some((token) => badSubstrings.includes(token));
}

function matchesPartialPattern(
  field: keyof BaseColumnMapping,
  normalized: string,
  tokens: readonly string[]
): boolean {
  if (!normalized || isFalsePositiveHeader(field, normalized, tokens)) {
    return false;
  }
  if (PARTIAL_PATTERNS[field].some((p) => normalized.includes(p))) {
    return true;
  }
  if (field === 'beneficio' && tokens.includes('nb')) {
    return true;
  }
  if (field === 'nome' && tokens.includes('nm')) {
    return true;
  }
  return false;
}

/**
 * Decodifica bytes de CSV removendo UTF-8 BOM (0xEF 0xBB 0xBF) se presente.
 * Tenta UTF-8 estrito e faz fallback para Windows-1252 para preservar acentos brasileiros.
 */
export function decodeCsvBuffer(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const hasUtf8Bom =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const contentBytes = hasUtf8Bom ? bytes.subarray(3) : bytes;

  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(contentBytes);
  } catch {
    return new TextDecoder('windows-1252').decode(contentBytes);
  }
}

/**
 * Conta ocorrências de um único delimitador fora de aspas nas primeiras linhas não vazias,
 * mantendo o estado de aspas completamente isolado por delimitador candidato.
 */
function countDelimiterPerLine(
  cleanText: string,
  delimiter: CsvDelimiter,
  maxLines = 20
): number[] {
  const counts: number[] = [];
  let inQuotes = false;
  let fieldStarted = false;
  let lineHasContent = false;
  let currentCount = 0;

  const flushLine = () => {
    if (lineHasContent) {
      counts.push(currentCount);
    }
    inQuotes = false;
    fieldStarted = false;
    lineHasContent = false;
    currentCount = 0;
  };

  for (let i = 0; i < cleanText.length && counts.length < maxLines; i++) {
    const ch = cleanText[i];

    if (inQuotes) {
      if (ch === '"') {
        if (cleanText[i + 1] === '"') {
          i++;
        } else {
          inQuotes = false;
        }
      }
      continue;
    }

    if (ch === '"' && !fieldStarted) {
      inQuotes = true;
      fieldStarted = true;
      lineHasContent = true;
      continue;
    }

    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && cleanText[i + 1] === '\n') {
        i++;
      }
      flushLine();
      continue;
    }

    if (ch === delimiter) {
      currentCount++;
      fieldStarted = false;
      lineHasContent = true;
      continue;
    }

    fieldStarted = true;
    if (ch.trim() !== '') {
      lineHasContent = true;
    }
  }

  if (counts.length < maxLines && lineHasContent) {
    flushLine();
  }

  return counts;
}

/**
 * Detecta automaticamente o delimitador (';', ',', '\t') avaliando cada candidato
 * de forma independente nas primeiras linhas não vazias sem descartar linhas zeradas.
 * Evita que vírgulas decimais brasileiras (ex.: 150,00) vençam ponto-e-vírgula quando
 * o cabeçalho não contém vírgulas. Prioridade em empate: ';' > ',' > '\t'.
 */
export function detectCsvDelimiter(text: string): CsvDelimiter {
  const cleanText = text.startsWith('\uFEFF') ? text.slice(1) : text;
  if (!cleanText.trim()) {
    return ';';
  }

  interface DelimiterScore {
    delimiter: CsvDelimiter;
    headerSplits: number;
    negZeroLines: number;
    modeLines: number;
    negSpread: number;
    posLines: number;
    totalCount: number;
  }

  let best: DelimiterScore | null = null;

  for (const delimiter of CANDIDATE_DELIMITERS) {
    const lineCounts = countDelimiterPerLine(cleanText, delimiter, 20);
    if (lineCounts.length === 0) continue;

    let posLines = 0;
    let zeroLines = 0;
    let min = Infinity;
    let max = -Infinity;
    let totalCount = 0;
    const posFreq = new Map<number, number>();

    for (const c of lineCounts) {
      if (c < min) min = c;
      if (c > max) max = c;
      totalCount += c;
      if (c > 0) {
        posLines++;
        posFreq.set(c, (posFreq.get(c) ?? 0) + 1);
      } else {
        zeroLines++;
      }
    }

    if (posLines === 0) continue;

    let modeLines = 0;
    for (const f of posFreq.values()) {
      if (f > modeLines) {
        modeLines = f;
      }
    }

    const candidate: DelimiterScore = {
      delimiter,
      headerSplits: lineCounts[0] > 0 ? 1 : 0,
      negZeroLines: -zeroLines,
      modeLines,
      negSpread: -(max - min),
      posLines,
      totalCount,
    };

    const isBetter =
      best === null ||
      candidate.headerSplits > best.headerSplits ||
      (candidate.headerSplits === best.headerSplits &&
        (candidate.negZeroLines > best.negZeroLines ||
          (candidate.negZeroLines === best.negZeroLines &&
            (candidate.modeLines > best.modeLines ||
              (candidate.modeLines === best.modeLines &&
                (candidate.negSpread > best.negSpread ||
                  (candidate.negSpread === best.negSpread &&
                    (candidate.posLines > best.posLines ||
                      (candidate.posLines === best.posLines &&
                        candidate.totalCount > best.totalCount)))))))));

    if (isBetter) {
      best = candidate;
    }
  }

  return best ? best.delimiter : ';';
}

/**
 * Parser RFC 4180 completo preservando conteúdo bruto das células.
 */
export function parseRawCsvText(
  text: string,
  delimiter?: CsvDelimiter
): { delimiter: CsvDelimiter; rows: string[][] } {
  const cleanText = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const resolvedDelimiter = delimiter ?? detectCsvDelimiter(cleanText);
  const rows: string[][] = [];

  if (cleanText.length === 0) {
    return { delimiter: resolvedDelimiter, rows };
  }

  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;
  let fieldStarted = false;

  for (let i = 0; i < cleanText.length; i++) {
    const ch = cleanText[i];

    if (inQuotes) {
      if (ch === '"') {
        if (cleanText[i + 1] === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"' && !fieldStarted) {
      inQuotes = true;
      fieldStarted = true;
      continue;
    }

    if (ch === resolvedDelimiter) {
      currentRow.push(currentField);
      currentField = '';
      fieldStarted = false;
      continue;
    }

    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && cleanText[i + 1] === '\n') {
        i++;
      }
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = '';
      fieldStarted = false;
      continue;
    }

    currentField += ch;
    fieldStarted = true;
  }

  if (fieldStarted || currentRow.length > 0) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }

  while (
    rows.length > 0 &&
    rows[rows.length - 1].every((cell) => cell.trim() === '')
  ) {
    rows.pop();
  }

  return { delimiter: resolvedDelimiter, rows };
}

/**
 * Inspeciona as primeiras 10 linhas para localizar a linha de cabeçalho.
 */
export function findCsvHeaderRowIndex(rawRows: string[][]): number {
  const maxRowsToCheck = Math.min(rawRows.length, 10);
  let bestRowIndex = 0;
  let maxScore = 0;

  const fields: (keyof BaseColumnMapping)[] = ['cpf', 'beneficio', 'nome'];

  for (let r = 0; r < maxRowsToCheck; r++) {
    const row = rawRows[r];
    if (!Array.isArray(row) || row.length === 0) continue;

    let rowScore = 0;
    const matchedFields = new Set<keyof BaseColumnMapping>();

    for (const cell of row) {
      const normalized = normalizeHeaderText(cell);
      if (!normalized) continue;
      const tokens = tokenizeHeaderText(cell);

      for (const field of fields) {
        if (matchedFields.has(field)) continue;

        if (CORE_EXACT_PATTERNS[field].includes(normalized)) {
          rowScore += 10;
          matchedFields.add(field);
          break;
        }
        if (EXTENDED_EXACT_PATTERNS[field].includes(normalized)) {
          rowScore += 7;
          matchedFields.add(field);
          break;
        }
        if (matchesPartialPattern(field, normalized, tokens)) {
          rowScore += 3;
          matchedFields.add(field);
          break;
        }
      }
    }

    if (rowScore > maxScore) {
      maxScore = rowScore;
      bestRowIndex = r;
    }
  }

  return maxScore > 0 ? bestRowIndex : 0;
}

/**
 * Detecta automaticamente os cabeçalhos para CPF, BENEFICIO e NOME.
 * Prioriza correspondência exata antes de parcial e nunca atribui o mesmo cabeçalho a dois campos.
 */
export function autoDetectBaseColumns(headers: string[]): BaseColumnMapping {
  const mapping: BaseColumnMapping = {
    cpf: '',
    beneficio: '',
    nome: '',
  };

  const candidates = headers.map((original) => ({
    original,
    normalized: normalizeHeaderText(original),
    tokens: tokenizeHeaderText(original),
  }));

  const used = new Set<string>();
  const fields: (keyof BaseColumnMapping)[] = ['cpf', 'beneficio', 'nome'];

  const tryAssign = (
    field: keyof BaseColumnMapping,
    predicate: (item: (typeof candidates)[number]) => boolean
  ) => {
    if (mapping[field]) return;
    const match = candidates.find(
      (item) => !used.has(item.original) && item.normalized !== '' && predicate(item)
    );
    if (match) {
      mapping[field] = match.original;
      used.add(match.original);
    }
  };

  // Pass 1: Core exact matches (e.g. "CPF", "BENEFICIO", "NB", "NOME")
  for (const field of fields) {
    tryAssign(field, (item) => CORE_EXACT_PATTERNS[field].includes(item.normalized));
  }

  // Pass 2: Extended exact matches (e.g. "NUM_BENEFICIO", "NOME_CLIENTE", "CPF_TITULAR")
  for (const field of fields) {
    tryAssign(field, (item) => EXTENDED_EXACT_PATTERNS[field].includes(item.normalized));
  }

  // Pass 3: Partial matches (filtering out false positives like NOME_MAE / DESBLOQUEIO_NB)
  for (const field of fields) {
    tryAssign(field, (item) => matchesPartialPattern(field, item.normalized, item.tokens));
  }

  return mapping;
}

/**
 * Retorna true somente se cpf, beneficio e nome estiverem preenchidos.
 */
export function isMappingComplete(mapping: BaseColumnMapping): boolean {
  return (
    mapping.cpf.trim().length > 0 &&
    mapping.beneficio.trim().length > 0 &&
    mapping.nome.trim().length > 0
  );
}

function generateSourceId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `csv_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Decodifica e analisa um buffer CSV completo, detectando delimitador,
 * linha de cabeçalho e mapeamento automático de colunas.
 */
export function parseCsvBuffer(
  buffer: ArrayBuffer | Uint8Array,
  fileName: string,
  fileSizeBytes?: number,
  id?: string,
  forcedDelimiter?: CsvDelimiter
): ParsedCsvSourceFile {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const text = decodeCsvBuffer(bytes);
  const { delimiter, rows: rawRows } = parseRawCsvText(text, forcedDelimiter);
  const resolvedId = id ?? generateSourceId();
  const resolvedSize = fileSizeBytes ?? bytes.byteLength;

  if (rawRows.length === 0) {
    const emptyMapping: BaseColumnMapping = { cpf: '', beneficio: '', nome: '' };
    return {
      id: resolvedId,
      fileName,
      fileSizeBytes: resolvedSize,
      delimiter,
      headers: [],
      rows: [],
      headerRowIndex: 0,
      mapping: emptyMapping,
      isValidMapping: false,
    };
  }

  const headerRowIndex = findCsvHeaderRowIndex(rawRows);
  const headerRaw = rawRows[headerRowIndex] ?? [];
  const seenHeaderCounts = new Map<string, number>();
  const headers = headerRaw.map((col, idx) => {
    const base = String(col ?? '').trim() || `Coluna ${idx + 1}`;
    const count = seenHeaderCounts.get(base) ?? 0;
    seenHeaderCounts.set(base, count + 1);
    return count === 0 ? base : `${base} (${count + 1})`;
  });

  const rows = rawRows
    .slice(headerRowIndex + 1)
    .filter((row) => row.some((cell) => cell.trim() !== ''));

  const mapping = autoDetectBaseColumns(headers);

  return {
    id: resolvedId,
    fileName,
    fileSizeBytes: resolvedSize,
    delimiter,
    headers,
    rows,
    headerRowIndex,
    mapping,
    isValidMapping: isMappingComplete(mapping),
  };
}

/**
 * Reanalisa um buffer CSV forçando um delimitador específico escolhido pelo usuário.
 */
export function reparseCsvWithDelimiter(
  buffer: ArrayBuffer | Uint8Array,
  fileName: string,
  delimiter: CsvDelimiter,
  fileSizeBytes?: number,
  id?: string
): ParsedCsvSourceFile {
  return parseCsvBuffer(buffer, fileName, fileSizeBytes, id, delimiter);
}

/**
 * Lê e analisa um File CSV do navegador.
 */
export async function parseCsvSourceFile(file: File): Promise<ParsedCsvSourceFile> {
  const buffer = await file.arrayBuffer();
  return parseCsvBuffer(buffer, file.name, file.size);
}

/**
 * Extrai CPF, BENEFICIO e NOME exatamente como vêm das células do CSV de origem,
 * sem qualquer modificação de formato, zeros à esquerda, pontuação ou caixa.
 */
export function extractRowsFromSourceFile(source: ParsedCsvSourceFile): ConsolidatedBaseRow[] {
  const cpfIndex = source.mapping.cpf ? source.headers.indexOf(source.mapping.cpf) : -1;
  const beneficioIndex = source.mapping.beneficio
    ? source.headers.indexOf(source.mapping.beneficio)
    : -1;
  const nomeIndex = source.mapping.nome ? source.headers.indexOf(source.mapping.nome) : -1;

  const extracted: ConsolidatedBaseRow[] = [];

  for (const row of source.rows) {
    const cpf = cpfIndex >= 0 && row[cpfIndex] !== undefined && row[cpfIndex] !== null
      ? String(row[cpfIndex])
      : '';
    const beneficio =
      beneficioIndex >= 0 && row[beneficioIndex] !== undefined && row[beneficioIndex] !== null
        ? String(row[beneficioIndex])
        : '';
    const nome = nomeIndex >= 0 && row[nomeIndex] !== undefined && row[nomeIndex] !== null
      ? String(row[nomeIndex])
      : '';

    if (cpf.trim() === '' && beneficio.trim() === '' && nome.trim() === '') {
      continue;
    }

    extracted.push({
      cpf,
      beneficio,
      nome,
      sourceFileName: source.fileName,
    });
  }

  return extracted;
}

/**
 * Aplica escape RFC 4180 somente quando o valor contém ';', '"', '\r' ou '\n'.
 */
export function escapeBaseCsvCell(value: string): string {
  if (/[;"\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/**
 * Consolida todos os arquivos CSV em ordem no formato exato de BASE-DIGITAL.csv:
 * - Sem UTF-8 BOM
 * - Cabeçalho exato de 70 bytes com CRLF
 * - Linhas CPF;BENEFICIO;NOME;;;;;\r\n
 */
export function consolidateSourceFiles(sources: ParsedCsvSourceFile[]): {
  rows: ConsolidatedBaseRow[];
  csvText: string;
  csvBytes: Uint8Array;
  sourceFileNames: string[];
} {
  const rows: ConsolidatedBaseRow[] = [];
  const sourceFileNames: string[] = [];
  const lines: string[] = [BASE_DIGITAL_HEADER];

  for (const source of sources) {
    sourceFileNames.push(source.fileName);
    const extracted = extractRowsFromSourceFile(source);
    for (const item of extracted) {
      rows.push(item);
      lines.push(
        `${escapeBaseCsvCell(item.cpf)};${escapeBaseCsvCell(item.beneficio)};${escapeBaseCsvCell(item.nome)};;;;;`
      );
    }
  }

  const csvText = `${lines.join('\r\n')}\r\n`;
  const csvBytes = new TextEncoder().encode(csvText);

  return {
    rows,
    csvText,
    csvBytes,
    sourceFileNames,
  };
}
