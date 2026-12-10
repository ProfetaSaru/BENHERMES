export interface GeneratedBaseItem {
  id: string;
  name: string;
  dateStamp: string;
  sizeBytes: number;
  rowCount: number;
  sourceFiles: string[];
  userId: string;
  authorName: string;
  createdAt: string;
}

export type CsvDelimiter = ';' | ',' | '\t' | '|';

export interface CsvColumnMapping {
  cpf: number | null;
  beneficio: number | null;
  nome: number | null;
}

export interface ParsedSourceCsv {
  id: string;
  fileName: string;
  delimiter: CsvDelimiter;
  encoding: 'utf-8' | 'windows-1252';
  hasHeader: boolean;
  headers: string[];
  rows: string[][];
  mapping: CsvColumnMapping;
  warnings: string[];
}

export interface TemplateStructure {
  isDefault: boolean;
  fileName: string;
  hasBom: boolean;
  lineEnding: '\r\n' | '\n';
  delimiter: CsvDelimiter;
  headerLine: string;
  columnCount: number;
  cpfIndex: number;
  beneficioIndex: number;
  nomeIndex: number;
}

export interface BuildBaseDigitalResult {
  fileName: string;
  dateStamp: string;
  bytes: Uint8Array;
  rowCount: number;
  headerLine: string;
  previewLines: string[];
  sourceFiles: string[];
}
