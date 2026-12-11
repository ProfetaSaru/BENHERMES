import React, { useState, useRef, useMemo, useEffect } from 'react';
import {
  Database,
  UploadCloud,
  FileSpreadsheet,
  CheckCircle2,
  AlertTriangle,
  Download,
  Trash2,
  SlidersHorizontal,
  RefreshCw,
  Search,
  ChevronDown,
  ChevronUp,
  X,
  Clock,
  Layers,
  Plus,
  Loader2,
  FileText,
  User,
  Calendar,
} from 'lucide-react';
import {
  BaseColumnMapping,
  ConsolidatedBaseRow,
  CsvDelimiter,
  DEFAULT_BASE_NAME,
  MAX_RECENT_BASE_NAMES,
  ParsedCsvSourceFile,
  StoredGeneratedBase,
  buildBaseCsvFilename,
  formatBaseTimestampSuffix,
  normalizeTimestampSuffix,
  sanitizeBaseName,
} from '../../types/bases';
import {
  consolidateSourceFiles,
  extractRowsFromSourceFile,
  isMappingComplete,
  parseCsvBuffer,
  reparseCsvWithDelimiter,
} from '../../utils/basesCsv';
import { NotificationType } from '../../types/task';
import { useBases } from '../../hooks/useBases';
import { Modal } from '../common/Modal';
import '../../styles/bases.css';

interface BasesHubProps {
  onNotify: (message: string, type?: NotificationType) => void;
}

const PREVIEW_ROW_LIMIT = 15;
const ACCEPTED_EXTENSIONS = ['.csv'];

const MAPPING_FIELDS: Array<{
  key: keyof BaseColumnMapping;
  label: string;
  description: string;
}> = [
  { key: 'cpf', label: 'CPF', description: 'Coluna de CPF / documento' },
  { key: 'beneficio', label: 'BENEFICIO', description: 'Coluna de NB / matrícula' },
  { key: 'nome', label: 'NOME', description: 'Coluna de nome do titular' },
];

function isSupportedCsvFile(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return ACCEPTED_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1).replace('.', ',')} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(2).replace('.', ',')} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2).replace('.', ',')} GB`;
}

function formatDateTimePtBr(isoString: string): string {
  try {
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) return isoString;
    return date.toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return isoString;
  }
}

function getColumnSampleValue(source: ParsedCsvSourceFile, headerName: string): string {
  if (!headerName) return '';
  const colIdx = source.headers.indexOf(headerName);
  if (colIdx < 0) return '';
  for (let i = 0; i < Math.min(source.rows.length, 10); i++) {
    const val = source.rows[i]?.[colIdx];
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return String(val);
    }
  }
  return '';
}

interface FilenameCustomizationMenuProps {
  idPrefix: string;
  baseName: string;
  includeDate: boolean;
  includeTime: boolean;
  timestampSuffix?: string | null;
  recentBaseNames: string[];
  previewDate: Date;
  onBaseNameChange: (value: string) => void;
  onIncludeDateChange: (checked: boolean) => void;
  onIncludeTimeChange: (checked: boolean) => void;
  disabled?: boolean;
}

const FilenameCustomizationMenu: React.FC<FilenameCustomizationMenuProps> = ({
  idPrefix,
  baseName,
  includeDate,
  includeTime,
  timestampSuffix,
  recentBaseNames,
  previewDate,
  onBaseNameChange,
  onIncludeDateChange,
  onIncludeTimeChange,
  disabled = false,
}) => {
  const resolved = useMemo(
    () =>
      buildBaseCsvFilename(
        {
          baseName,
          includeDate,
          includeTime,
          timestampSuffix,
        },
        previewDate
      ),
    [baseName, includeDate, includeTime, timestampSuffix, previewDate]
  );

  const sanitizedCurrentLower = baseName.trim()
    ? sanitizeBaseName(baseName).toLowerCase()
    : '';
  const visibleRecents = recentBaseNames.slice(0, MAX_RECENT_BASE_NAMES);

  return (
    <div className="bases-filename-menu">
      <div className="bases-filename-menu-header">
        <div className="bases-filename-menu-title">
          <SlidersHorizontal size={17} />
          <span>Menu de Nome do Arquivo</span>
        </div>
        <span className="bases-filename-preview-pill" title="Nome exato que será salvo e baixado">
          <FileText size={14} />
          <span>Final:</span>
          <code>{resolved.fileName}</code>
        </span>
      </div>

      <div className="bases-filename-menu-grid">
        <div className="bases-filename-input-group">
          <label htmlFor={`${idPrefix}-base-name`} className="bases-field-label">
            Nome base do arquivo
          </label>
          <div className="bases-input-with-reset">
            <input
              id={`${idPrefix}-base-name`}
              type="text"
              className="bases-text-input"
              value={baseName}
              onChange={(e) => onBaseNameChange(e.target.value)}
              placeholder={DEFAULT_BASE_NAME}
              maxLength={120}
              disabled={disabled}
            />
            {baseName !== DEFAULT_BASE_NAME && (
              <button
                type="button"
                className="bases-btn-inline-reset"
                onClick={() => onBaseNameChange(DEFAULT_BASE_NAME)}
                disabled={disabled}
                title={`Restaurar padrão (${DEFAULT_BASE_NAME})`}
              >
                Padrão
              </button>
            )}
          </div>
        </div>

        <div className="bases-recent-names-group">
          <span className="bases-field-label">5 últimos nomes escolhidos</span>
          {visibleRecents.length > 0 ? (
            <div className="bases-recent-chips" role="group" aria-label="5 últimos nomes escolhidos">
              {visibleRecents.map((name) => {
                const isSelected = sanitizedCurrentLower === name.toLowerCase();
                return (
                  <button
                    key={name}
                    type="button"
                    className={`bases-recent-chip ${isSelected ? 'active' : ''}`}
                    onClick={() => onBaseNameChange(name)}
                    disabled={disabled}
                    title={`Usar nome "${name}"`}
                  >
                    {name}
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="bases-recent-empty">
              Nenhum nome recente salvo ainda. Os 5 últimos nomes escolhidos aparecerão aqui para seleção em 1 clique.
            </p>
          )}
        </div>
      </div>

      <div className="bases-timestamp-option">
        <div className="bases-timestamp-toggles">
          <label className="bases-checkbox-label" htmlFor={`${idPrefix}-include-date`}>
            <input
              id={`${idPrefix}-include-date`}
              type="checkbox"
              checked={includeDate}
              onChange={(e) => onIncludeDateChange(e.target.checked)}
              disabled={disabled}
            />
            <span className="bases-checkbox-text">
              <strong>Incluir data no final</strong> (<code>_aaaammdd</code>)
            </span>
          </label>

          <label className="bases-checkbox-label" htmlFor={`${idPrefix}-include-time`}>
            <input
              id={`${idPrefix}-include-time`}
              type="checkbox"
              checked={includeTime}
              onChange={(e) => onIncludeTimeChange(e.target.checked)}
              disabled={disabled}
            />
            <span className="bases-checkbox-text">
              <strong>Incluir hora no final</strong> (<code>_hh-mm</code>)
            </span>
          </label>
        </div>

        <p className="bases-timestamp-hint">
          <Clock size={13} />
          <span>
            Ative data (<code>_aaaammdd</code>) e hora (<code>_hh-mm</code>) de forma isolada ou combinada (
            <code>_aaaammdd-hh-mm</code>). No Windows, o caractere <code>:</code> é salvo como <code>-</code>{' '}
            para compatibilidade segura (ex.: <code>BASE-DIGITAL_20261210-16-39.csv</code>).
          </span>
        </p>
      </div>
    </div>
  );
};

export const BasesHub: React.FC<BasesHubProps> = ({ onNotify }) => {
  const {
    bases,
    recentBaseNames,
    loading,
    saving,
    error,
    refreshBases,
    createBase,
    renameBase,
    deleteBase,
    downloadBase,
  } = useBases();

  // Staging queue
  const [sourceFiles, setSourceFiles] = useState<ParsedCsvSourceFile[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [isParsingFiles, setIsParsingFiles] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fileBuffersRef = useRef<Map<string, ArrayBuffer>>(new Map());

  // Generation filename configuration
  const [baseName, setBaseName] = useState<string>(DEFAULT_BASE_NAME);
  const [includeDate, setIncludeDate] = useState<boolean>(true);
  const [includeTime, setIncludeTime] = useState<boolean>(true);
  const [previewDate, setPreviewDate] = useState<Date>(() => new Date());
  const [showPreview, setShowPreview] = useState<boolean>(false);

  // Saved list controls
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [expandedSourcesId, setExpandedSourcesId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  // Rename modal state
  const [editingBase, setEditingBase] = useState<StoredGeneratedBase | null>(null);
  const [renameBaseName, setRenameBaseName] = useState<string>(DEFAULT_BASE_NAME);
  const [renameIncludeDate, setRenameIncludeDate] = useState<boolean>(false);
  const [renameIncludeTime, setRenameIncludeTime] = useState<boolean>(false);
  const [renamePreviewDate, setRenamePreviewDate] = useState<Date>(() => new Date());

  // Delete confirmation modal state
  const [deletingBase, setDeletingBase] = useState<StoredGeneratedBase | null>(null);

  // Keep live filename preview clock fresh every 15s
  useEffect(() => {
    const timer = window.setInterval(() => {
      setPreviewDate(new Date());
    }, 15000);
    return () => window.clearInterval(timer);
  }, []);

  // Close Rename Modal on Escape
  useEffect(() => {
    if (!editingBase) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) {
        setEditingBase(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [editingBase, saving]);

  const handleAddFiles = async (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;

    const validFiles: File[] = [];
    const rejectedNames: string[] = [];

    for (const file of incoming) {
      if (isSupportedCsvFile(file.name)) {
        validFiles.push(file);
      } else {
        rejectedNames.push(file.name);
      }
    }

    if (rejectedNames.length > 0) {
      onNotify(
        rejectedNames.length === 1
          ? `Formato não suportado: "${rejectedNames[0]}". Envie apenas arquivos .csv.`
          : `${rejectedNames.length} arquivo(s) ignorado(s) por formato inválido (${rejectedNames.join(', ')}). Envie apenas arquivos .csv.`,
        'error'
      );
    }

    if (validFiles.length === 0) return;

    setIsParsingFiles(true);
    try {
      const parsedList: ParsedCsvSourceFile[] = [];
      const failedNames: string[] = [];
      let emptyCount = 0;

      for (const file of validFiles) {
        try {
          const buffer = await file.arrayBuffer();
          const parsed = parseCsvBuffer(buffer, file.name, file.size);
          if (parsed.headers.length === 0) {
            emptyCount++;
            continue;
          }
          fileBuffersRef.current.set(parsed.id, buffer);
          parsedList.push(parsed);
        } catch {
          failedNames.push(file.name);
        }
      }

      if (parsedList.length > 0) {
        setSourceFiles((prev) => [...prev, ...parsedList]);
        const pendingMappingCount = parsedList.filter((item) => !item.isValidMapping).length;
        if (pendingMappingCount === 0) {
          onNotify(
            parsedList.length === 1
              ? `CSV "${parsedList[0].fileName}" adicionado à fila com todas as colunas mapeadas.`
              : `${parsedList.length} CSVs adicionados à fila com colunas mapeadas automaticamente.`,
            'success'
          );
        } else {
          onNotify(
            `${parsedList.length} arquivo(s) adicionado(s), mas ${pendingMappingCount} precisa(m) de ajuste manual no mapeamento de colunas.`,
            'info'
          );
        }
      }

      if (emptyCount > 0) {
        onNotify(
          `${emptyCount} arquivo(s) CSV parecem estar vazios ou sem cabeçalho legível.`,
          'error'
        );
      }

      if (failedNames.length > 0) {
        onNotify(`Não foi possível ler: ${failedNames.join(', ')}.`, 'error');
      }
    } finally {
      setIsParsingFiles(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void handleAddFiles(e.dataTransfer.files);
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      void handleAddFiles(e.target.files);
    }
  };

  const handleOpenFilePicker = () => {
    fileInputRef.current?.click();
  };

  const handleUpdateFileMapping = (
    fileId: string,
    field: keyof BaseColumnMapping,
    headerValue: string
  ) => {
    setSourceFiles((prev) =>
      prev.map((file) => {
        if (file.id !== fileId) return file;
        const nextMapping: BaseColumnMapping = {
          ...file.mapping,
          [field]: headerValue,
        };
        return {
          ...file,
          mapping: nextMapping,
          isValidMapping: isMappingComplete(nextMapping),
        };
      })
    );
  };

  const handleChangeFileDelimiter = (fileId: string, nextDelimiter: CsvDelimiter) => {
    const buffer = fileBuffersRef.current.get(fileId);
    if (!buffer) return;

    setSourceFiles((prev) =>
      prev.map((file) => {
        if (file.id !== fileId || file.delimiter === nextDelimiter) return file;
        return reparseCsvWithDelimiter(
          buffer,
          file.fileName,
          nextDelimiter,
          file.fileSizeBytes,
          file.id
        );
      })
    );
  };

  const handleRemoveSourceFile = (fileId: string) => {
    fileBuffersRef.current.delete(fileId);
    setSourceFiles((prev) => prev.filter((item) => item.id !== fileId));
  };

  const handleClearQueue = () => {
    fileBuffersRef.current.clear();
    setSourceFiles([]);
    setShowPreview(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  // Compute consolidated preview (first 15 rows) and total row count across staged files
  const stagingStats = useMemo(() => {
    let totalRows = 0;
    const previewRows: ConsolidatedBaseRow[] = [];
    let invalidFilesCount = 0;

    for (const file of sourceFiles) {
      if (!file.isValidMapping) {
        invalidFilesCount++;
        continue;
      }
      const extracted = extractRowsFromSourceFile(file);
      totalRows += extracted.length;
      if (previewRows.length < PREVIEW_ROW_LIMIT) {
        const remaining = PREVIEW_ROW_LIMIT - previewRows.length;
        previewRows.push(...extracted.slice(0, remaining));
      }
    }

    return {
      totalRows,
      previewRows,
      invalidFilesCount,
      allMappingsValid: sourceFiles.length > 0 && invalidFilesCount === 0,
    };
  }, [sourceFiles]);

  const canGenerate =
    sourceFiles.length > 0 &&
    stagingStats.allMappingsValid &&
    stagingStats.totalRows > 0 &&
    !saving &&
    !isParsingFiles;

  const handleGenerateAndSave = async () => {
    if (!canGenerate) return;

    try {
      const consolidated = consolidateSourceFiles(sourceFiles);
      if (consolidated.rows.length === 0) {
        onNotify('Nenhuma linha válida encontrada para gerar a base.', 'error');
        return;
      }

      const now = new Date();
      setPreviewDate(now);
      const includeTimestamp = includeDate || includeTime;
      const timestampSuffix = includeTimestamp
        ? formatBaseTimestampSuffix(now, { includeDate, includeTime })
        : null;

      const created = await createBase({
        csvBytes: consolidated.csvBytes,
        baseName: baseName.trim() || DEFAULT_BASE_NAME,
        includeDate,
        includeTime,
        includeTimestamp,
        timestampSuffix,
        rowCount: consolidated.rows.length,
        sourceFileNames: consolidated.sourceFileNames,
      });

      fileBuffersRef.current.clear();
      setSourceFiles([]);
      setShowPreview(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      onNotify(
        `Base "${created.name}" gerada e salva com ${created.rowCount.toLocaleString('pt-BR')} linhas!`,
        'success'
      );
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Erro ao gerar e salvar a base.';
      onNotify(message, 'error');
    }
  };

  const handleDownload = async (base: StoredGeneratedBase) => {
    setDownloadingId(base.id);
    try {
      await downloadBase(base);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Erro ao baixar a base CSV.';
      onNotify(message, 'error');
    } finally {
      setDownloadingId(null);
    }
  };

  const handleOpenRenameModal = (base: StoredGeneratedBase) => {
    setEditingBase(base);
    setRenameBaseName(base.baseName || DEFAULT_BASE_NAME);
    setRenameIncludeDate(Boolean(base.includeDate));
    setRenameIncludeTime(Boolean(base.includeTime));
    setRenamePreviewDate(new Date());
  };

  const handleConfirmRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBase || saving) return;

    try {
      const includeTimestamp = renameIncludeDate || renameIncludeTime;
      const timestampSuffix = includeTimestamp
        ? normalizeTimestampSuffix(editingBase.timestampSuffix, renamePreviewDate, {
            includeDate: renameIncludeDate,
            includeTime: renameIncludeTime,
          })
        : null;

      const updated = await renameBase(editingBase.id, {
        baseName: renameBaseName.trim() || DEFAULT_BASE_NAME,
        includeDate: renameIncludeDate,
        includeTime: renameIncludeTime,
        includeTimestamp,
        timestampSuffix,
      });

      setEditingBase(null);
      onNotify(`Base renomeada para "${updated.name}".`, 'success');
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Erro ao renomear a base.';
      onNotify(message, 'error');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingBase || saving) return;
    const target = deletingBase;
    try {
      await deleteBase(target.id);
      setDeletingBase(null);
      onNotify(`Base "${target.name}" excluída.`, 'success');
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Erro ao excluir a base.';
      onNotify(message, 'error');
    }
  };

  const filteredBases = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return bases;
    return bases.filter((item) => {
      if (item.name.toLowerCase().includes(query)) return true;
      if (item.baseName.toLowerCase().includes(query)) return true;
      if (item.authorName.toLowerCase().includes(query)) return true;
      return item.sourceFileNames.some((src) => src.toLowerCase().includes(query));
    });
  }, [bases, searchQuery]);

  return (
    <div className="bases-root">
      {/* Header */}
      <header className="bases-header">
        <div className="bases-header-info">
          <h1>
            <Database size={30} />
            <span>Bases — Consolidador BASE-DIGITAL</span>
          </h1>
          <p>
            Importe múltiplos arquivos CSV e consolide em um clone exato de{' '}
            <code>BASE-DIGITAL.csv</code> (<code>CPF;BENEFICIO;NOME;TELEFONE1..5</code>), sem
            modificar os dados originais.
          </p>
        </div>

        <button
          type="button"
          className="bases-refresh-btn"
          onClick={() => void refreshBases()}
          disabled={loading}
          title="Recarregar lista de bases salvas no servidor"
        >
          <RefreshCw size={16} className={loading ? 'bases-spin' : ''} />
          <span>Atualizar</span>
        </button>
      </header>

      {/* Section 1 — Importação de CSVs (Multi-file Drag & Drop) */}
      <section className="bases-section">
        <div className="bases-section-header">
          <div>
            <h2 className="bases-section-title">1. Importação de CSVs</h2>
            <p className="bases-section-subtitle">
              Arraste um ou mais arquivos <code>.csv</code> de uma só vez ou adicione à fila abaixo.
            </p>
          </div>

          {sourceFiles.length > 0 && (
            <div className="bases-queue-actions">
              <button
                type="button"
                className="bases-btn-secondary"
                onClick={handleOpenFilePicker}
                disabled={isParsingFiles || saving}
              >
                <Plus size={15} />
                <span>Adicionar mais CSVs</span>
              </button>
              <button
                type="button"
                className="bases-btn-ghost-danger"
                onClick={handleClearQueue}
                disabled={isParsingFiles || saving}
              >
                <Trash2 size={15} />
                <span>Limpar fila</span>
              </button>
            </div>
          )}
        </div>

        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".csv,text/csv"
          onChange={handleFileInputChange}
          style={{ display: 'none' }}
        />

        <div
          className={`bases-dropzone ${sourceFiles.length > 0 ? 'compact' : ''} ${isDragging ? 'drag-active' : ''}`}
          role="button"
          tabIndex={0}
          aria-label="Selecionar ou arrastar múltiplos arquivos CSV"
          onClick={handleOpenFilePicker}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              handleOpenFilePicker();
            }
          }}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          <div className="bases-dropzone-icon">
            {isParsingFiles ? <Loader2 size={28} className="bases-spin" /> : <UploadCloud size={28} />}
          </div>
          <div className="bases-dropzone-content">
            <div className="bases-dropzone-title">
              {isParsingFiles
                ? 'Analisando arquivos CSV...'
                : sourceFiles.length > 0
                  ? 'Solte mais CSVs aqui ou clique para adicionar à fila'
                  : 'Arraste e solte múltiplos arquivos CSV aqui'}
            </div>
            <div className="bases-dropzone-subtitle">
              Detecção automática de UTF-8 / Windows-1252, delimitador (<code>;</code>, <code>,</code>,{' '}
              <code>TAB</code>) e cabeçalho de <code>CPF</code>, <code>BENEFICIO</code> e <code>NOME</code>.
            </div>
          </div>
          <div className="bases-dropzone-tags">
            <span className="bases-format-tag">.CSV</span>
            <span className="bases-format-tag">Múltiplos arquivos</span>
          </div>
        </div>

        {/* Staging Queue */}
        {sourceFiles.length > 0 && (
          <div className="bases-queue-list">
            {sourceFiles.map((file, index) => (
              <div
                key={file.id}
                className={`bases-source-card ${!file.isValidMapping ? 'has-warning' : ''}`}
              >
                <div className="bases-source-card-header">
                  <div className="bases-source-file-main">
                    <div className={`bases-source-file-icon ${file.isValidMapping ? 'ok' : 'warn'}`}>
                      <FileSpreadsheet size={20} />
                    </div>
                    <div className="bases-source-file-info">
                      <div className="bases-source-file-title">
                        <span className="bases-source-order">#{index + 1}</span>
                        <span className="bases-source-name" title={file.fileName}>
                          {file.fileName}
                        </span>
                      </div>
                      <div className="bases-source-meta">
                        <span>{formatBytes(file.fileSizeBytes)}</span>
                        <span>•</span>
                        <label className="bases-delimiter-inline" htmlFor={`delim-${file.id}`}>
                          <span>Delimitador:</span>
                          <select
                            id={`delim-${file.id}`}
                            className="bases-delimiter-select"
                            value={file.delimiter}
                            onChange={(e) =>
                              handleChangeFileDelimiter(file.id, e.target.value as CsvDelimiter)
                            }
                            disabled={saving}
                            aria-label={`Delimitador de ${file.fileName}`}
                          >
                            <option value=";">Ponto e vírgula (;)</option>
                            <option value=",">Vírgula (,)</option>
                            <option value={'\t'}>Tabulação (TAB)</option>
                          </select>
                        </label>
                        <span>•</span>
                        <span>{file.rows.length.toLocaleString('pt-BR')} linhas</span>
                        <span>•</span>
                        <span>Cabeçalho: linha {file.headerRowIndex + 1}</span>
                      </div>
                    </div>
                  </div>

                  <div className="bases-source-card-right">
                    {file.isValidMapping ? (
                      <span className="bases-status-pill ok">
                        <CheckCircle2 size={14} />
                        <span>Colunas mapeadas</span>
                      </span>
                    ) : (
                      <span className="bases-status-pill warn">
                        <AlertTriangle size={14} />
                        <span>Mapeamento pendente</span>
                      </span>
                    )}
                    <button
                      type="button"
                      className="bases-icon-btn danger"
                      onClick={() => handleRemoveSourceFile(file.id)}
                      disabled={saving}
                      title={`Remover "${file.fileName}" da fila`}
                      aria-label={`Remover ${file.fileName}`}
                    >
                      <X size={16} />
                    </button>
                  </div>
                </div>

                <div className="bases-mapping-grid">
                  {MAPPING_FIELDS.map(({ key, label }) => {
                    const selectedHeader = file.mapping[key];
                    const isMissing = !selectedHeader;
                    const sampleValue = getColumnSampleValue(file, selectedHeader);

                    return (
                      <div
                        key={key}
                        className={`bases-mapping-field ${isMissing ? 'missing' : 'mapped'}`}
                      >
                        <div className="bases-mapping-field-header">
                          <label
                            htmlFor={`map-${file.id}-${key}`}
                            className="bases-mapping-field-label"
                          >
                            {label}
                          </label>
                          <span className={`bases-mapping-badge ${isMissing ? 'missing' : 'ok'}`}>
                            {isMissing ? 'Não identificado' : 'Mapeado'}
                          </span>
                        </div>

                        <select
                          id={`map-${file.id}-${key}`}
                          className="bases-select"
                          value={selectedHeader}
                          onChange={(e) => handleUpdateFileMapping(file.id, key, e.target.value)}
                          disabled={saving}
                        >
                          <option value="">— Selecione a coluna —</option>
                          {file.headers.map((header) => (
                            <option key={header} value={header}>
                              {header}
                            </option>
                          ))}
                        </select>

                        <div className="bases-mapping-sample">
                          {selectedHeader ? (
                            sampleValue ? (
                              <>
                                Exemplo: <span>{sampleValue}</span>
                              </>
                            ) : (
                              'Sem amostra nas primeiras linhas'
                            )
                          ) : (
                            'Escolha a coluna correspondente acima'
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Section 2 — Menu de Personalização do Nome do Arquivo & Geração */}
      <section className="bases-section">
        <div className="bases-section-header">
          <div>
            <h2 className="bases-section-title">2. Personalização do Nome &amp; Geração</h2>
            <p className="bases-section-subtitle">
              Defina o nome da base consolidada, escolha um dos últimos nomes ou ative data (<code>_aaaammdd</code>) e/ou hora (<code>_hh-mm</code>).
            </p>
          </div>
        </div>

        <FilenameCustomizationMenu
          idPrefix="generate"
          baseName={baseName}
          includeDate={includeDate}
          includeTime={includeTime}
          recentBaseNames={recentBaseNames}
          previewDate={previewDate}
          onBaseNameChange={setBaseName}
          onIncludeDateChange={setIncludeDate}
          onIncludeTimeChange={setIncludeTime}
          disabled={saving}
        />

        {/* Compact Summary Bar + Action */}
        <div className="bases-summary-bar">
          <div className="bases-summary-stats">
            <div className="bases-summary-stat">
              <Layers size={16} />
              <span>
                <strong>{sourceFiles.length}</strong>{' '}
                {sourceFiles.length === 1 ? 'arquivo na fila' : 'arquivos na fila'}
              </span>
            </div>

            <div className="bases-summary-stat">
              <FileSpreadsheet size={16} />
              <span>
                <strong>{stagingStats.totalRows.toLocaleString('pt-BR')}</strong> linhas consolidadas
              </span>
            </div>

            {stagingStats.invalidFilesCount > 0 && (
              <div className="bases-summary-stat warning">
                <AlertTriangle size={16} />
                <span>
                  {stagingStats.invalidFilesCount}{' '}
                  {stagingStats.invalidFilesCount === 1
                    ? 'arquivo com coluna pendente'
                    : 'arquivos com colunas pendentes'}
                </span>
              </div>
            )}
          </div>

          <div className="bases-summary-actions">
            {stagingStats.previewRows.length > 0 && (
              <button
                type="button"
                className="bases-btn-secondary"
                onClick={() => setShowPreview((prev) => !prev)}
              >
                {showPreview ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                <span>
                  {showPreview
                    ? 'Ocultar prévia'
                    : `Pré-visualizar ${Math.min(PREVIEW_ROW_LIMIT, stagingStats.totalRows)} primeiras linhas`}
                </span>
              </button>
            )}

            <button
              type="button"
              className="bases-btn-primary"
              onClick={() => void handleGenerateAndSave()}
              disabled={!canGenerate}
            >
              {saving ? (
                <>
                  <Loader2 size={17} className="bases-spin" />
                  <span>Gerando e salvando...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 size={17} />
                  <span>Gerar e adicionar à lista</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Collapsible Preview of first 15 rows */}
        {showPreview && stagingStats.previewRows.length > 0 && (
          <div className="bases-preview-card">
            <div className="bases-preview-header">
              <span>
                Pré-visualização exata (primeiras {stagingStats.previewRows.length} de{' '}
                {stagingStats.totalRows.toLocaleString('pt-BR')} linhas)
              </span>
              <span className="bases-preview-schema">
                Saída: <code>CPF;BENEFICIO;NOME;TELEFONE1..5</code> (CRLF, sem BOM)
              </span>
            </div>

            <div className="bases-table-scroll">
              <table className="bases-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>CPF</th>
                    <th>BENEFICIO</th>
                    <th>NOME</th>
                    <th>Arquivo de origem</th>
                  </tr>
                </thead>
                <tbody>
                  {stagingStats.previewRows.map((row, idx) => (
                    <tr key={`${row.sourceFileName}-${idx}`}>
                      <td className="bases-td-index">{idx + 1}</td>
                      <td className="bases-td-mono">{row.cpf || <em className="bases-cell-empty">—</em>}</td>
                      <td className="bases-td-mono">
                        {row.beneficio || <em className="bases-cell-empty">—</em>}
                      </td>
                      <td>{row.nome || <em className="bases-cell-empty">—</em>}</td>
                      <td>
                        <span className="bases-origin-badge">{row.sourceFileName}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* Section 3 — Lista de Bases Geradas (Salvas no Servidor) */}
      <section className="bases-section">
        <div className="bases-section-header">
          <div className="bases-list-title-row">
            <h2 className="bases-section-title">3. Bases Geradas (Salvas no Servidor)</h2>
            <span className="bases-count-badge">{bases.length}</span>
          </div>

          <div className="bases-search-box">
            <Search size={16} className="bases-search-icon" />
            <input
              type="text"
              className="bases-search-input"
              placeholder="Filtrar por nome do arquivo ou CSV de origem..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {searchQuery && (
              <button
                type="button"
                className="bases-search-clear"
                onClick={() => setSearchQuery('')}
                aria-label="Limpar busca"
              >
                <X size={14} />
              </button>
            )}
          </div>
        </div>

        {loading && bases.length === 0 ? (
          <div className="bases-empty-state">
            <Loader2 size={32} className="bases-spin bases-accent-icon" />
            <p>Carregando bases salvas no servidor...</p>
          </div>
        ) : error && bases.length === 0 ? (
          <div className="bases-empty-state error">
            <AlertTriangle size={32} />
            <p>{error}</p>
            <button
              type="button"
              className="bases-btn-secondary"
              onClick={() => void refreshBases()}
            >
              <RefreshCw size={15} />
              <span>Tentar novamente</span>
            </button>
          </div>
        ) : filteredBases.length === 0 ? (
          <div className="bases-empty-state">
            <Database size={32} className="bases-muted-icon" />
            <p>
              {bases.length === 0
                ? 'Nenhuma base gerada ainda. Importe seus CSVs acima para consolidar a primeira base.'
                : 'Nenhuma base encontrada para o filtro informado.'}
            </p>
          </div>
        ) : (
          <div className="bases-saved-list">
            {filteredBases.map((base) => {
              const isExpanded = expandedSourcesId === base.id;
              const isDownloading = downloadingId === base.id;

              return (
                <article key={base.id} className="bases-saved-card">
                  <div className="bases-saved-main">
                    <div className="bases-saved-title-row">
                      <FileSpreadsheet size={19} className="bases-saved-icon" />
                      <h3 className="bases-saved-name" title={base.name}>
                        {base.name}
                      </h3>
                      {(base.includeDate || base.includeTime) && (
                        <span
                          className="bases-timestamp-badge"
                          title={
                            base.includeDate && base.includeTime
                              ? 'Arquivo com sufixo de data e hora'
                              : base.includeDate
                                ? 'Arquivo com sufixo de data'
                                : 'Arquivo com sufixo de hora'
                          }
                        >
                          {base.includeDate && !base.includeTime ? (
                            <Calendar size={12} />
                          ) : (
                            <Clock size={12} />
                          )}
                          <span>
                            {base.includeDate && base.includeTime
                              ? 'Data e hora'
                              : base.includeDate
                                ? 'Data'
                                : 'Hora'}
                          </span>
                        </span>
                      )}
                    </div>

                    <div className="bases-saved-meta-row">
                      <span className="bases-meta-item">
                        <strong>{base.rowCount.toLocaleString('pt-BR')}</strong> linhas
                      </span>
                      <span className="bases-meta-sep">•</span>
                      <span className="bases-meta-item">{formatBytes(base.sizeBytes)}</span>
                      <span className="bases-meta-sep">•</span>
                      <button
                        type="button"
                        className="bases-sources-toggle"
                        onClick={() =>
                          setExpandedSourcesId((prev) => (prev === base.id ? null : base.id))
                        }
                        title={
                          base.sourceFileNames.length > 0
                            ? `Origens:\n${base.sourceFileNames.join('\n')}`
                            : 'Sem lista de arquivos de origem'
                        }
                      >
                        <Layers size={13} />
                        <span>
                          {base.sourceFilesCount}{' '}
                          {base.sourceFilesCount === 1 ? 'CSV de origem' : 'CSVs de origem'}
                        </span>
                        {base.sourceFileNames.length > 0 &&
                          (isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />)}
                      </button>
                      <span className="bases-meta-sep">•</span>
                      <span className="bases-meta-item" title="Data de criação">
                        <Calendar size={13} />
                        <span>{formatDateTimePtBr(base.createdAt)}</span>
                      </span>
                      <span className="bases-meta-sep">•</span>
                      <span className="bases-meta-item" title="Autor">
                        <User size={13} />
                        <span>{base.authorName || 'Administrador'}</span>
                      </span>
                    </div>

                    {isExpanded && base.sourceFileNames.length > 0 && (
                      <div className="bases-sources-drawer">
                        <span className="bases-sources-drawer-label">CSVs consolidados:</span>
                        <div className="bases-sources-chips">
                          {base.sourceFileNames.map((fileName, idx) => (
                            <span key={`${base.id}-src-${idx}`} className="bases-origin-badge">
                              {fileName}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="bases-saved-actions">
                    <button
                      type="button"
                      className="bases-btn-download"
                      onClick={() => void handleDownload(base)}
                      disabled={isDownloading || saving}
                      title={`Baixar ${base.name}`}
                    >
                      {isDownloading ? (
                        <Loader2 size={15} className="bases-spin" />
                      ) : (
                        <Download size={15} />
                      )}
                      <span>Baixar CSV</span>
                    </button>

                    <button
                      type="button"
                      className="bases-btn-action-edit"
                      onClick={() => handleOpenRenameModal(base)}
                      disabled={saving}
                      title="Renomear / Nome e Data-Hora"
                      aria-label={`Renomear ${base.name}`}
                    >
                      <SlidersHorizontal size={15} />
                      <span>Renomear</span>
                    </button>

                    <button
                      type="button"
                      className="bases-btn-action-delete"
                      onClick={() => setDeletingBase(base)}
                      disabled={saving}
                      title="Excluir base"
                      aria-label={`Excluir ${base.name}`}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Rename / Filename & Timestamp Modal */}
      {editingBase && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="bases-rename-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !saving) {
              setEditingBase(null);
            }
          }}
        >
          <div className="modal-card bases-rename-modal">
            <div className="modal-header">
              <div className="modal-title-group">
                <p className="modal-kicker">Renomear Base CSV</p>
                <h2 id="bases-rename-modal-title" className="modal-title">
                  Nome e Data-Hora
                </h2>
              </div>
              <button
                type="button"
                className="modal-close-btn"
                onClick={() => !saving && setEditingBase(null)}
                aria-label="Fechar modal"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={(e) => void handleConfirmRename(e)}>
              <div className="modal-body">
                <p className="bases-rename-current">
                  Arquivo atual: <code>{editingBase.name}</code>
                </p>

                <FilenameCustomizationMenu
                  idPrefix="rename"
                  baseName={renameBaseName}
                  includeDate={renameIncludeDate}
                  includeTime={renameIncludeTime}
                  timestampSuffix={editingBase.timestampSuffix}
                  recentBaseNames={recentBaseNames}
                  previewDate={renamePreviewDate}
                  onBaseNameChange={setRenameBaseName}
                  onIncludeDateChange={setRenameIncludeDate}
                  onIncludeTimeChange={setRenameIncludeTime}
                  disabled={saving}
                />
              </div>

              <div className="modal-footer">
                <button
                  type="button"
                  className="bases-btn-secondary"
                  onClick={() => setEditingBase(null)}
                  disabled={saving}
                >
                  Cancelar
                </button>
                <button type="submit" className="bases-btn-primary" disabled={saving}>
                  {saving ? (
                    <>
                      <Loader2 size={15} className="bases-spin" />
                      <span>Salvando...</span>
                    </>
                  ) : (
                    <span>Salvar novo nome</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      <Modal
        isOpen={Boolean(deletingBase)}
        kicker="Confirmar exclusão"
        title="Excluir base gerada?"
        message={
          deletingBase
            ? `Deseja excluir permanentemente "${deletingBase.name}" (${deletingBase.rowCount.toLocaleString('pt-BR')} linhas) do servidor? Esta ação não pode ser desfeita.`
            : ''
        }
        confirmLabel={saving ? 'Excluindo...' : 'Excluir'}
        cancelLabel="Cancelar"
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => {
          if (!saving) setDeletingBase(null);
        }}
      />
    </div>
  );
};
