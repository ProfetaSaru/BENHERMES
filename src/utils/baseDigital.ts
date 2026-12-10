import type {
  BuildBaseDigitalResult,
  CsvColumnMapping,
  CsvDelimiter,
  ParsedSourceCsv,
  TemplateStructure,
} from '../types/bases';

export const DEFAULT_TEMPLATE_HEADER =
  'CPF;BENEFICIO;NOME;TELEFONE1;TELEFONE2;TELEFONE3;TELEFONE4;TELEFONE5';

export const DEFAULT_TEMPLATE_STRUCTURE: TemplateStructure = {
  isDefault: true,
  fileName: 'BASE-DIGITAL.csv (padrão)',
  hasBom: false,
  lineEnding: '\r\n',
  delimiter: ';',
  headerLine: DEFAULT_TEMPLATE_HEADER,
  columnCount: 8,
  cpfIndex: 0,
  beneficioIndex: 1,
  nomeIndex: 2,
};

const DELIMITER_CANDIDATES: readonly CsvDelimiter[] = [';', ',', '\t', '|'];

const HEADER_INDICATOR_WORDS = new Set([
  'CPF',
  'BENEFICIO',
  'NB',
  'NOME',
  'CLIENTE',
  'SEGURADO',
  'TITULAR',
  'BENEFICIARIO',
  'MATRICULA',
  'TELEFONE',
  'TELEFONE1',
  'FONE',
  'CELULAR',
  'DOCUMENTO',
  'BANCO',
  'ORGAO',
  'ESPECIE',
  'CONVENIO',
  'DATA',
  'ID',
  'UF',
  'CIDADE',
  'ENDERECO',
  'EMAIL',
]);

const NOME_FALSE_POSITIVE_TERMS = [
  'MAE',
  'PAI',
  'SUPERVISOR',
  'OPERADOR',
  'GERENTE',
  'ATENDENTE',
  'VENDEDOR',
  'AGENTE',
  'CONSULTOR',
  'BANCO',
  'CONVENIO',
  'ORGAO',
  'PRODUTO',
  'CAMPANHA',
  'EQUIPE',
  'EMPRESA',
  'AGENCIA',
  'FANTASIA',
  'RAZAO SOCIAL',
  'FILIAL',
  'LOJA',
  'ESPECIE',
  'TIPO',
  'STATUS',
  'SITUACAO',
  'ARQUIVO',
  'BASE',
  'ORIGEM',
];

const CPF_FALSE_POSITIVE_TERMS = [
  'OPERADOR',
  'SUPERVISOR',
  'GERENTE',
  'ATENDENTE',
  'VENDEDOR',
  'AGENTE',
  'CONSULTOR',
  'CONJUGE',
  'MAE',
  'PAI',
  'INDICADOR',
];

const BENEFICIO_FALSE_POSITIVE_TERMS = [
  'ESPECIE',
  'TIPO',
  'SITUACAO',
  'STATUS',
  'DATA',
  'VALOR',
  'DESCRI',
  'NOME',
  'BANCO',
  'UF',
  'DIB',
  'DDB',
];

/**
 * Decodifica bytes de entrada em UTF-8 estrito, com fallback para Windows-1252.
 * Remove eventual BOM UTF-8 (\uFEFF) do início do texto decodificado.
 */
export function decodeCsvBytes(bytes: Uint8Array): {
  text: string;
  encoding: 'utf-8' | 'windows-1252';
  hasBom: boolean;
} {
  const hasUtf8Bom =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;

  try {
    const raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const text = raw.startsWith('\uFEFF') ? raw.slice(1) : raw;
    return { text, encoding: 'utf-8', hasBom: hasUtf8Bom || raw.startsWith('\uFEFF') };
  } catch {
    const raw = new TextDecoder('windows-1252').decode(bytes);
    const text = raw.startsWith('\uFEFF') ? raw.slice(1) : raw;
    return { text, encoding: 'windows-1252', hasBom: false };
  }
}

/**
 * Extrai até `maxLines` linhas lógicas do texto respeitando campos entre aspas.
 */
function extractSampleLines(text: string, maxLines = 12): string[] {
  const lines: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') {
        current += '""';
        i++;
        continue;
      }
      inQuotes = !inQuotes;
      current += ch;
      continue;
    }

    if (!inQuotes && (ch === '\r' || ch === '\n')) {
      if (ch === '\r' && text[i + 1] === '\n') {
        i++;
      }
      if (current.trim().length > 0) {
        lines.push(current);
        if (lines.length >= maxLines) return lines;
      }
      current = '';
      continue;
    }

    current += ch;
  }

  if (current.trim().length > 0 && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

function countFieldsInLine(line: string, delimiter: string): number {
  let count = 1;
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        i++;
        continue;
      }
      inQuotes = !inQuotes;
    } else if (!inQuotes && ch === delimiter) {
      count++;
    }
  }
  return count;
}

/**
 * Detecta automaticamente o delimitador do CSV (;, ,, \t ou |) analisando a consistência
 * da contagem de colunas nas primeiras linhas.
 */
export function detectCsvDelimiter(text: string): CsvDelimiter {
  const sampleLines = extractSampleLines(text, 12);
  if (sampleLines.length === 0) return ';';

  let bestDelimiter: CsvDelimiter = ';';
  let bestScore = -1;

  for (const candidate of DELIMITER_CANDIDATES) {
    const counts = sampleLines.map((line) => countFieldsInLine(line, candidate));
    const maxCount = Math.max(...counts);
    if (maxCount <= 1) continue;

    const minCount = Math.min(...counts);
    const freq = new Map<number, number>();
    for (const c of counts) {
      freq.set(c, (freq.get(c) || 0) + 1);
    }

    let modeCount = 1;
    let modeFreq = 0;
    for (const [colCount, f] of freq.entries()) {
      if (colCount > 1 && (f > modeFreq || (f === modeFreq && colCount > modeCount))) {
        modeCount = colCount;
        modeFreq = f;
      }
    }

    const consistencyRatio = modeFreq / counts.length;
    const allConsistentBonus = minCount === maxCount && minCount > 1 ? 1000 : 0;
    const score = allConsistentBonus + consistencyRatio * 500 + Math.min(modeCount, 30);

    if (score > bestScore) {
      bestScore = score;
      bestDelimiter = candidate;
    }
  }

  return bestScore > 0 ? bestDelimiter : ';';
}

/**
 * Parser CSV completo conforme RFC 4180 mantendo todos os valores como strings.
 */
export function parseCsvRfc4180(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let fieldStarted = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && !fieldStarted) {
      inQuotes = true;
      fieldStarted = true;
      continue;
    }

    if (ch === delimiter) {
      row.push(field);
      field = '';
      fieldStarted = false;
      continue;
    }

    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') {
        i++;
      }
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      fieldStarted = false;
      continue;
    }

    field += ch;
    fieldStarted = true;
  }

  if (fieldStarted || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  // Remove última linha vazia residual após quebra de linha final
  while (rows.length > 0 && rows[rows.length - 1].every((cell) => cell === '')) {
    rows.pop();
  }

  return rows;
}

/**
 * Normaliza nomes de cabeçalho removendo BOM, acentos e pontuação.
 */
export function normalizeHeaderName(raw: string): string {
  return (raw || '')
    .replace(/^\uFEFF/, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripDecimalZeroSuffix(raw: string): string {
  const trimmed = raw.trim();
  if (/^\d+\.0+$/.test(trimmed)) {
    return trimmed.replace(/\.0+$/, '');
  }
  return trimmed;
}

/**
 * Formata CPF preservando dígitos como string e restaurando zeros à esquerda cortados pelo Excel.
 */
export function formatCpf(raw: string): string {
  const clean = stripDecimalZeroSuffix(raw ?? '');
  const digits = clean.replace(/\D/g, '');
  if (digits.length === 0) return '';
  if (digits.length >= 1 && digits.length <= 10) {
    return digits.padStart(11, '0');
  }
  if (/^0+\d{11}$/.test(digits)) {
    return digits.slice(-11);
  }
  return digits;
}

/**
 * Formata número do benefício mantendo apenas dígitos e preservando zeros à esquerda.
 */
export function formatBeneficio(raw: string): string {
  const clean = stripDecimalZeroSuffix(raw ?? '');
  return clean.replace(/\D/g, '');
}

/**
 * Sanitiza o nome removendo quebras de linha, tabs e o delimitador de saída para não deslocar colunas.
 */
export function formatNome(raw: string, outputDelimiter = ';'): string {
  let value = (raw ?? '').replace(/[\r\n\t]+/g, ' ');
  if (outputDelimiter && outputDelimiter !== ' ') {
    value = value.split(outputDelimiter).join(' ');
  }
  return value.replace(/\s+/g, ' ').trim();
}

function isValidCpfChecksum(digits11: string): boolean {
  if (!/^\d{11}$/.test(digits11)) return false;
  if (/^(\d)\1{10}$/.test(digits11)) return false;

  let sum = 0;
  for (let i = 0; i < 9; i++) {
    sum += Number(digits11[i]) * (10 - i);
  }
  let rev = 11 - (sum % 11);
  if (rev >= 10) rev = 0;
  if (rev !== Number(digits11[9])) return false;

  sum = 0;
  for (let i = 0; i < 10; i++) {
    sum += Number(digits11[i]) * (11 - i);
  }
  rev = 11 - (sum % 11);
  if (rev >= 10) rev = 0;
  return rev === Number(digits11[10]);
}

function detectIfFirstRowIsHeader(rows: string[][]): boolean {
  if (rows.length === 0) return false;
  const firstRow = rows[0];
  const normalizedCells = firstRow.map((c) => normalizeHeaderName(c));

  for (const cell of normalizedCells) {
    if (!cell) continue;
    const tokens = cell.split(' ');
    if (HEADER_INDICATOR_WORDS.has(cell) || tokens.some((t) => HEADER_INDICATOR_WORDS.has(t))) {
      return true;
    }
  }

  // Se alguma célula da primeira linha já parece um CPF ou benefício numérico longo, não é cabeçalho
  const hasNumericIdInFirstRow = firstRow.some((cell) => {
    const digits = cell.replace(/\D/g, '');
    return digits.length >= 8 && !/[A-Za-zÀ-ÿ]{3,}/.test(cell);
  });
  if (hasNumericIdInFirstRow) return false;

  // Se houver segunda linha e a primeira linha for puramente textual enquanto a segunda tem números
  if (rows.length > 1) {
    const firstHasDigits = firstRow.some((c) => /\d/.test(c));
    const secondHasDigits = rows[1].some((c) => /\d{4,}/.test(c));
    if (!firstHasDigits && secondHasDigits) return true;
  }

  return firstRow.some((c) => /^[A-Za-zÀ-ÿ_\-\s]{2,}$/.test(c.trim()));
}

function scoreHeaderForCpf(norm: string): number {
  if (!norm) return 0;
  if (CPF_FALSE_POSITIVE_TERMS.some((term) => norm.includes(term))) return 0;

  if (norm === 'CPF') return 100;
  if (['NR CPF', 'NUM CPF', 'NUMERO CPF', 'NUMERO DO CPF', 'CPF CLIENTE', 'CPF SEGURADO', 'CPF TITULAR', 'CPF BENEFICIARIO', 'DOC CPF'].includes(norm)) {
    return 95;
  }
  if (norm.split(' ').includes('CPF')) return 85;
  if (norm.includes('CPF')) return 70;
  if (norm === 'DOCUMENTO' || norm === 'DOC') return 40;
  return 0;
}

function scoreHeaderForBeneficio(norm: string): number {
  if (!norm) return 0;
  if (BENEFICIO_FALSE_POSITIVE_TERMS.some((term) => norm.includes(term))) return 0;

  if (norm === 'BENEFICIO' || norm === 'NB') return 100;
  if (
    [
      'NR BENEFICIO',
      'NUM BENEFICIO',
      'NUMERO BENEFICIO',
      'NUMERO DO BENEFICIO',
      'COD BENEFICIO',
      'NR NB',
      'NUM NB',
      'NUMERO NB',
      'N B',
      'BENEF',
      'BENEFICIO INSS',
    ].includes(norm)
  ) {
    return 95;
  }
  if (norm.split(' ').includes('BENEFICIO') || norm.split(' ').includes('NB')) return 85;
  if (norm.includes('BENEFICIO') || norm.includes('BENEF')) return 70;
  if (['MATRICULA', 'NR MATRICULA', 'NUM MATRICULA', 'NUMERO MATRICULA'].includes(norm)) return 60;
  if (norm.includes('MATRICULA')) return 50;
  return 0;
}

function scoreHeaderForNome(norm: string): number {
  if (!norm) return 0;
  if (NOME_FALSE_POSITIVE_TERMS.some((term) => norm.includes(term))) return 0;
  if (norm.includes('CPF') || norm.includes('BENEF')) {
    if (norm === 'NOME BENEFICIARIO' || norm === 'NOME DO BENEFICIARIO') return 92;
    return 0;
  }

  if (norm === 'NOME') return 100;
  if (
    [
      'NOME COMPLETO',
      'NOME CLIENTE',
      'NOME DO CLIENTE',
      'NOME SEGURADO',
      'NOME DO SEGURADO',
      'NOME TITULAR',
      'NOME DO TITULAR',
      'NOME PESSOA',
    ].includes(norm)
  ) {
    return 95;
  }
  if (['CLIENTE', 'SEGURADO', 'TITULAR', 'BENEFICIARIO', 'MUTUARIO', 'CORRENTISTA'].includes(norm)) {
    return 80;
  }
  if (norm.split(' ').includes('NOME')) return 75;
  if (norm.includes('NOME')) return 60;
  return 0;
}

/**
 * Detecta as colunas CPF, BENEFICIO e NOME por cabeçalho e por heurística de conteúdo nas primeiras 20 linhas.
 */
export function detectColumnMapping(
  headers: string[],
  dataRows: string[][],
  hasHeader = true
): CsvColumnMapping {
  const mapping: CsvColumnMapping = { cpf: null, beneficio: null, nome: null };
  const colCount = Math.max(
    headers.length,
    ...dataRows.slice(0, 20).map((r) => r.length),
    0
  );

  if (colCount === 0) return mapping;

  const usedCols = new Set<number>();

  if (hasHeader) {
    const normalizedHeaders = headers.map((h) => normalizeHeaderName(h));

    const pickBestHeaderCol = (scorer: (norm: string) => number): number | null => {
      let bestIdx: number | null = null;
      let bestScore = 0;
      for (let i = 0; i < normalizedHeaders.length; i++) {
        if (usedCols.has(i)) continue;
        const score = scorer(normalizedHeaders[i]);
        if (score > bestScore) {
          bestScore = score;
          bestIdx = i;
        }
      }
      return bestScore > 0 ? bestIdx : null;
    };

    mapping.cpf = pickBestHeaderCol(scoreHeaderForCpf);
    if (mapping.cpf !== null) usedCols.add(mapping.cpf);

    mapping.beneficio = pickBestHeaderCol(scoreHeaderForBeneficio);
    if (mapping.beneficio !== null) usedCols.add(mapping.beneficio);

    mapping.nome = pickBestHeaderCol(scoreHeaderForNome);
    if (mapping.nome !== null) usedCols.add(mapping.nome);
  }

  // Fallback heurístico sobre as primeiras 20 linhas de dados para colunas ainda não mapeadas
  const sampleRows = dataRows.slice(0, 20);
  if (sampleRows.length === 0) return mapping;

  const getColumnSample = (colIdx: number): string[] =>
    sampleRows
      .map((r) => (r[colIdx] ?? '').trim())
      .filter((v) => v.length > 0);

  if (mapping.cpf === null) {
    let bestIdx: number | null = null;
    let bestScore = 0;

    for (let c = 0; c < colCount; c++) {
      if (usedCols.has(c)) continue;
      const values = getColumnSample(c);
      if (values.length === 0) continue;

      let scoreSum = 0;
      for (const val of values) {
        const clean = stripDecimalZeroSuffix(val);
        const digits = clean.replace(/\D/g, '');
        if (/^\d{3}\.\d{3}\.\d{3}-\d{2}$/.test(clean)) {
          scoreSum += 10;
        } else if (digits.length >= 9 && digits.length <= 11 && !/[A-Za-zÀ-ÿ]/.test(clean)) {
          const padded = digits.padStart(11, '0');
          if (isValidCpfChecksum(padded)) {
            scoreSum += 9;
          } else if (digits.length === 11) {
            scoreSum += 6;
          } else {
            scoreSum += 3;
          }
        }
      }

      const avgScore = scoreSum / values.length;
      if (avgScore >= 4 && avgScore > bestScore) {
        bestScore = avgScore;
        bestIdx = c;
      }
    }

    if (bestIdx !== null) {
      mapping.cpf = bestIdx;
      usedCols.add(bestIdx);
    }
  }

  if (mapping.beneficio === null) {
    let bestIdx: number | null = null;
    let bestScore = 0;

    for (let c = 0; c < colCount; c++) {
      if (usedCols.has(c)) continue;
      const values = getColumnSample(c);
      if (values.length === 0) continue;

      let scoreSum = 0;
      for (const val of values) {
        const clean = stripDecimalZeroSuffix(val);
        const digits = clean.replace(/\D/g, '');
        if (!/[A-Za-zÀ-ÿ]/.test(clean) && digits.length >= 7 && digits.length <= 14) {
          // Evita confundir com telefone celular brasileiro (11 dígitos começando com DDD + 9)
          const isLikelyPhone = /^\(\d{2}\)/.test(clean) || /^(\d{2})9\d{8}$/.test(digits);
          scoreSum += isLikelyPhone ? 1 : digits.length === 10 ? 10 : 7;
        }
      }

      const avgScore = scoreSum / values.length;
      if (avgScore >= 5 && avgScore > bestScore) {
        bestScore = avgScore;
        bestIdx = c;
      }
    }

    if (bestIdx !== null) {
      mapping.beneficio = bestIdx;
      usedCols.add(bestIdx);
    }
  }

  if (mapping.nome === null) {
    let bestIdx: number | null = null;
    let bestScore = 0;

    for (let c = 0; c < colCount; c++) {
      if (usedCols.has(c)) continue;
      const values = getColumnSample(c);
      if (values.length === 0) continue;

      let scoreSum = 0;
      for (const val of values) {
        if (val.includes('@') || /\d{2}\/\d{2}\/\d{2,4}/.test(val)) continue;
        const lettersOnly = val.replace(/[^A-Za-zÀ-ÿ\s]/g, '').trim();
        const words = lettersOnly.split(/\s+/).filter(Boolean);
        if (lettersOnly.length >= 5 && !/^\d+$/.test(val)) {
          scoreSum += words.length >= 2 ? 10 : 5;
        }
      }

      const avgScore = scoreSum / values.length;
      if (avgScore >= 6 && avgScore > bestScore) {
        bestScore = avgScore;
        bestIdx = c;
      }
    }

    if (bestIdx !== null) {
      mapping.nome = bestIdx;
      usedCols.add(bestIdx);
    }
  }

  return mapping;
}

/**
 * Faz o parse completo de um CSV de entrada a partir dos seus bytes brutos.
 */
export function parseSourceCsvBytes(
  bytes: Uint8Array,
  fileName: string,
  id?: string
): ParsedSourceCsv {
  const { text, encoding } = decodeCsvBytes(bytes);
  const delimiter = detectCsvDelimiter(text);
  const allRows = parseCsvRfc4180(text, delimiter);

  if (allRows.length === 0) {
    return {
      id: id || `${fileName}-${Date.now()}`,
      fileName,
      delimiter,
      encoding,
      hasHeader: false,
      headers: [],
      rows: [],
      mapping: { cpf: null, beneficio: null, nome: null },
      warnings: ['Arquivo CSV vazio ou sem linhas válidas.'],
    };
  }

  const hasHeader = detectIfFirstRowIsHeader(allRows);
  const maxCols = Math.max(...allRows.map((r) => r.length));
  const rawHeaders = hasHeader
    ? allRows[0]
    : Array.from({ length: maxCols }, (_, i) => `Coluna ${i + 1}`);

  const headers = Array.from({ length: maxCols }, (_, i) => {
    const h = (rawHeaders[i] ?? '').replace(/^\uFEFF/, '').trim();
    return h || `Coluna ${i + 1}`;
  });

  const dataRows = hasHeader ? allRows.slice(1) : allRows;
  const mapping = detectColumnMapping(headers, dataRows, hasHeader);

  const warnings: string[] = [];
  if (mapping.cpf === null) warnings.push('Coluna CPF não identificada automaticamente.');
  if (mapping.beneficio === null) warnings.push('Coluna BENEFICIO não identificada automaticamente.');
  if (mapping.nome === null) warnings.push('Coluna NOME não identificada automaticamente.');

  return {
    id: id || `${fileName}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    fileName,
    delimiter,
    encoding,
    hasHeader,
    headers,
    rows: dataRows,
    mapping,
    warnings,
  };
}

/**
 * Verifica se um arquivo enviado corresponde ao molde BASE-DIGITAL.csv (por nome ou cabeçalho vazio).
 */
export function isBaseDigitalTemplateCandidate(
  fileName: string,
  bytes: Uint8Array
): boolean {
  const lower = fileName.trim().toLowerCase();
  if (lower === 'base-digital.csv') return true;

  const { text } = decodeCsvBytes(bytes);
  const delimiter = detectCsvDelimiter(text);
  const rows = parseCsvRfc4180(text, delimiter);
  if (rows.length !== 1) return false;

  const normalized = rows[0].map((h) => normalizeHeaderName(h));
  return (
    normalized.includes('CPF') &&
    normalized.includes('BENEFICIO') &&
    normalized.includes('NOME') &&
    normalized.some((h) => h.startsWith('TELEFONE'))
  );
}

/**
 * Analisa um arquivo molde BASE-DIGITAL.csv customizado preservando exatamente BOM,
 * quebra de linha, delimitador, cabeçalho literal e número total de colunas.
 */
export function parseBaseDigitalTemplate(
  bytes: Uint8Array,
  fileName = 'BASE-DIGITAL.csv'
): TemplateStructure {
  const { text, hasBom } = decodeCsvBytes(bytes);

  const crlfIndex = text.indexOf('\r\n');
  const lfIndex = text.indexOf('\n');
  let lineEnding: '\r\n' | '\n' = '\r\n';
  let firstLineEnd = text.length;

  if (crlfIndex !== -1 && (lfIndex === -1 || crlfIndex < lfIndex)) {
    lineEnding = '\r\n';
    firstLineEnd = crlfIndex;
  } else if (lfIndex !== -1) {
    lineEnding = '\n';
    firstLineEnd = lfIndex;
  }

  const headerLine = text.slice(0, firstLineEnd).replace(/\r$/, '');
  const delimiter = detectCsvDelimiter(headerLine);
  const headerCols = parseCsvRfc4180(headerLine, delimiter)[0] || [];

  if (headerCols.length < 3) {
    throw new Error('Molde inválido: o cabeçalho precisa ter pelo menos 3 colunas (CPF, BENEFICIO, NOME).');
  }

  const detected = detectColumnMapping(headerCols, [], true);
  const cpfIndex = detected.cpf ?? 0;
  const beneficioIndex = detected.beneficio ?? (cpfIndex === 1 ? 0 : 1);
  const nomeIndex =
    detected.nome ??
    ([0, 1, 2].find((i) => i !== cpfIndex && i !== beneficioIndex) ?? 2);

  return {
    isDefault: false,
    fileName,
    hasBom,
    lineEnding,
    delimiter,
    headerLine,
    columnCount: headerCols.length,
    cpfIndex,
    beneficioIndex,
    nomeIndex,
  };
}

/**
 * Retorna a data local atual no formato yyyymmdd.
 */
export function getTodayDateStamp(now = new Date()): string {
  const yyyy = String(now.getFullYear());
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${yyyy}${mm}${dd}`;
}

function isRepeatedHeaderRow(
  rawCpf: string,
  rawBeneficio: string,
  rawNome: string
): boolean {
  const nCpf = normalizeHeaderName(rawCpf);
  const nBen = normalizeHeaderName(rawBeneficio);
  const nNome = normalizeHeaderName(rawNome);

  if (nCpf === 'CPF' && (nBen === 'BENEFICIO' || nBen === 'NB' || nNome === 'NOME')) {
    return true;
  }
  return nCpf === 'CPF' && nBen.startsWith('BENEF') && nNome.startsWith('NOME');
}

/**
 * Consolida múltiplos CSVs de entrada no formato exato de BASE-DIGITAL_yyyymmdd.csv.
 * Preserva duplicatas, descarta apenas linhas totalmente vazias ou cabeçalhos repetidos,
 * e garante fidelidade byte-a-byte ao molde (sem BOM no padrão, `;`, CRLF, 8 colunas).
 */
export function buildBaseDigitalCsv(
  sources: ParsedSourceCsv[],
  options: {
    dateStamp?: string;
    template?: TemplateStructure;
  } = {}
): BuildBaseDigitalResult {
  const rawStamp = (options.dateStamp || '').replace(/\D/g, '');
  const dateStamp = /^\d{8}$/.test(rawStamp) ? rawStamp : getTodayDateStamp();
  const template = options.template || DEFAULT_TEMPLATE_STRUCTURE;
  const fileName = `BASE-DIGITAL_${dateStamp}.csv`;

  const dataLines: string[] = [];
  const sourceFiles: string[] = [];

  for (const source of sources) {
    sourceFiles.push(source.fileName);
    const { mapping } = source;

    for (const row of source.rows) {
      const rawCpf = mapping.cpf !== null ? (row[mapping.cpf] ?? '') : '';
      const rawBeneficio = mapping.beneficio !== null ? (row[mapping.beneficio] ?? '') : '';
      const rawNome = mapping.nome !== null ? (row[mapping.nome] ?? '') : '';

      if (isRepeatedHeaderRow(rawCpf, rawBeneficio, rawNome)) {
        continue;
      }

      const cpf = formatCpf(rawCpf);
      const beneficio = formatBeneficio(rawBeneficio);
      const nome = formatNome(rawNome, template.delimiter);

      if (!cpf && !beneficio && !nome) {
        continue;
      }

      const outCells = new Array<string>(template.columnCount).fill('');
      outCells[template.cpfIndex] = cpf;
      outCells[template.beneficioIndex] = beneficio;
      outCells[template.nomeIndex] = nome;
      dataLines.push(outCells.join(template.delimiter));
    }
  }

  const allLines = [template.headerLine, ...dataLines];
  const outputText = allLines.join(template.lineEnding) + template.lineEnding;
  const bodyBytes = new TextEncoder().encode(outputText);

  let bytes: Uint8Array;
  if (template.hasBom) {
    bytes = new Uint8Array(3 + bodyBytes.length);
    bytes[0] = 0xef;
    bytes[1] = 0xbb;
    bytes[2] = 0xbf;
    bytes.set(bodyBytes, 3);
  } else {
    bytes = bodyBytes;
  }

  return {
    fileName,
    dateStamp,
    bytes,
    rowCount: dataLines.length,
    headerLine: template.headerLine,
    previewLines: dataLines.slice(0, 5),
    sourceFiles,
  };
}
