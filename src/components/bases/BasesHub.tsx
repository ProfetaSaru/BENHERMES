import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  Database,
  Download,
  Eye,
  FileSpreadsheet,
  FileUp,
  History,
  Loader2,
  RotateCcw,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import type {
  CsvColumnMapping,
  GeneratedBaseItem,
  ParsedSourceCsv,
  TemplateStructure,
} from '../../types/bases';
import type { NotificationType } from '../../types/task';
import { apiRequest, getStoredAuthToken } from '../../utils/apiClient';
import {
  buildBaseDigitalCsv,
  DEFAULT_TEMPLATE_STRUCTURE,
  isBaseDigitalTemplateCandidate,
  parseBaseDigitalTemplate,
  parseSourceCsvBytes,
} from '../../utils/baseDigital';
import { hojeIso } from '../../utils/calendario';

interface BasesHubProps {
  onNotify: (message: string, type?: NotificationType) => void;
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

function formatDateTimePtBr(isoString: string): string {
  try {
    const d = new Date(isoString);
    return d.toLocaleString('pt-BR', {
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

function formatDelimiterLabel(delimiter: string): string {
  if (delimiter === '\t') return 'TAB (\\t)';
  if (delimiter === ',') return 'Vírgula (,)';
  if (delimiter === '|') return 'Pipe (|)';
  return 'Ponto e vírgula (;)';
}

function triggerBrowserBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const BasesHub: React.FC<BasesHubProps> = ({ onNotify }) => {
  const [dateIso, setDateIso] = useState<string>(() => hojeIso());
  const [template, setTemplate] = useState<TemplateStructure>(DEFAULT_TEMPLATE_STRUCTURE);
  const [sources, setSources] = useState<ParsedSourceCsv[]>([]);
  const [savedBases, setSavedBases] = useState<GeneratedBaseItem[]>([]);
  const [loadingList, setLoadingList] = useState<boolean>(true);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  const sourceInputRef = useRef<HTMLInputElement>(null);
  const templateInputRef = useRef<HTMLInputElement>(null);
  const dragCounterRef = useRef<number>(0);

  const dateStamp = useMemo(() => {
    const clean = (dateIso || '').replace(/\D/g, '');
    return /^\d{8}$/.test(clean) ? clean : hojeIso().replace(/-/g, '');
  }, [dateIso]);

  const outputFileName = `BASE-DIGITAL_${dateStamp}.csv`;

  const loadSavedBases = useCallback(async () => {
    setLoadingList(true);
    try {
      const res = await apiRequest<{ bases: GeneratedBaseItem[] }>('/api/bases');
      setSavedBases(res.bases || []);
    } catch (err: any) {
      onNotify(err.message || 'Erro ao carregar histórico de bases.', 'error');
    } finally {
      setLoadingList(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void loadSavedBases();
  }, [loadSavedBases]);

  const builtPreview = useMemo(
    () =>
      buildBaseDigitalCsv(sources, {
        dateStamp,
        template,
      }),
    [sources, dateStamp, template]
  );

  const handleLoadTemplateFile = async (file: File) => {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const parsedTemplate = parseBaseDigitalTemplate(bytes, file.name);
      setTemplate(parsedTemplate);
      onNotify(
        `Molde "${file.name}" carregado (${parsedTemplate.columnCount} colunas, ${parsedTemplate.hasBom ? 'com BOM' : 'sem BOM'}).`,
        'success'
      );
    } catch (err: any) {
      onNotify(err.message || 'Não foi possível ler o molde CSV.', 'error');
    }
  };

  const handleAddSourceFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    const added: ParsedSourceCsv[] = [];
    const errors: string[] = [];
    let templateUpdated: string | null = null;

    for (const file of files) {
      if (!file.name.toLowerCase().endsWith('.csv')) {
        errors.push(`${file.name} (apenas arquivos .csv são aceitos)`);
        continue;
      }

      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (isBaseDigitalTemplateCandidate(file.name, bytes)) {
          const parsedTemplate = parseBaseDigitalTemplate(bytes, file.name);
          setTemplate(parsedTemplate);
          templateUpdated = file.name;
          continue;
        }

        const parsed = parseSourceCsvBytes(bytes, file.name);
        if (parsed.rows.length === 0) {
          errors.push(`${file.name} (nenhuma linha de dados encontrada)`);
          continue;
        }
        added.push(parsed);
      } catch (err: any) {
        errors.push(`${file.name} (${err.message || 'erro ao ler CSV'})`);
      }
    }

    if (added.length > 0) {
      setSources((prev) => [...prev, ...added]);
      onNotify(
        added.length === 1
          ? `"${added[0].fileName}" adicionado (${added[0].rows.length} linhas).`
          : `${added.length} arquivos CSV adicionados à fila.`,
        'success'
      );
    }

    if (templateUpdated) {
      onNotify(`"${templateUpdated}" reconhecido e definido como molde de saída.`, 'success');
    }

    if (errors.length > 0) {
      onNotify(`Não foi possível importar: ${errors.join('; ')}.`, 'error');
    }
  };

  const handleUpdateMapping = (
    sourceId: string,
    field: keyof CsvColumnMapping,
    rawValue: string
  ) => {
    const nextIdx = rawValue === '' ? null : Number(rawValue);
    setSources((prev) =>
      prev.map((src) => {
        if (src.id !== sourceId) return src;
        const nextMapping: CsvColumnMapping = {
          ...src.mapping,
          [field]: Number.isNaN(nextIdx) ? null : nextIdx,
        };
        const warnings: string[] = [];
        if (nextMapping.cpf === null) warnings.push('Coluna CPF não identificada automaticamente.');
        if (nextMapping.beneficio === null) warnings.push('Coluna BENEFICIO não identificada automaticamente.');
        if (nextMapping.nome === null) warnings.push('Coluna NOME não identificada automaticamente.');
        return { ...src, mapping: nextMapping, warnings };
      })
    );
  };

  const handleRemoveSource = (sourceId: string) => {
    setSources((prev) => prev.filter((s) => s.id !== sourceId));
  };

  const handleClearSources = () => {
    setSources([]);
  };

  const handleDownloadFromServer = async (item: GeneratedBaseItem) => {
    setDownloadingId(item.id);
    try {
      const token = getStoredAuthToken();
      const headers: Record<string, string> = {};
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }

      const res = await fetch(`/api/bases/${encodeURIComponent(item.id)}/download`, {
        method: 'GET',
        headers,
        credentials: 'same-origin',
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData?.erro || `Erro HTTP ${res.status}`);
      }
      const blob = await res.blob();
      triggerBrowserBlobDownload(blob, item.name);
    } catch (err: any) {
      onNotify(err.message || 'Erro ao baixar o arquivo CSV.', 'error');
    } finally {
      setDownloadingId(null);
    }
  };

  const handleGenerateAndSave = async () => {
    if (sources.length === 0 || builtPreview.rowCount === 0) {
      onNotify('Adicione ao menos um CSV com registros válidos antes de gerar.', 'error');
      return;
    }

    setIsGenerating(true);
    try {
      const token = getStoredAuthToken();
      const metaHeader = encodeURIComponent(
        JSON.stringify({
          name: builtPreview.fileName,
          dateStamp: builtPreview.dateStamp,
          rowCount: builtPreview.rowCount,
          sourceFiles: builtPreview.sourceFiles,
        })
      );

      const headers: Record<string, string> = {
        'Content-Type': 'text/csv; charset=utf-8',
        'x-base-meta': metaHeader,
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }

      const exactBuffer = builtPreview.bytes.buffer.slice(
        builtPreview.bytes.byteOffset,
        builtPreview.bytes.byteOffset + builtPreview.bytes.byteLength
      ) as ArrayBuffer;

      const res = await fetch('/api/bases', {
        method: 'POST',
        headers,
        credentials: 'same-origin',
        body: new Blob([exactBuffer], { type: 'text/csv; charset=utf-8' }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.erro || `Erro HTTP ${res.status}`);
      }

      onNotify(
        `${builtPreview.fileName} gerado e salvo (${builtPreview.rowCount.toLocaleString('pt-BR')} linhas)!`,
        'success'
      );

      await loadSavedBases();
      if (data?.base) {
        await handleDownloadFromServer(data.base as GeneratedBaseItem);
      }
    } catch (err: any) {
      onNotify(err.message || 'Erro ao gerar e salvar a base consolidada.', 'error');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleDeleteSavedBase = async (item: GeneratedBaseItem) => {
    const confirmed = window.confirm(
      `Excluir "${item.name}" (${item.rowCount.toLocaleString('pt-BR')} linhas, gerado em ${formatDateTimePtBr(item.createdAt)}) do servidor?`
    );
    if (!confirmed) return;

    setDeletingId(item.id);
    try {
      await apiRequest(`/api/bases/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
      onNotify(`Base "${item.name}" excluída.`, 'success');
      await loadSavedBases();
    } catch (err: any) {
      onNotify(err.message || 'Erro ao excluir base.', 'error');
    } finally {
      setDeletingId(null);
    }
  };

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current += 1;
    if (e.dataTransfer.items && e.dataTransfer.items.length > 0) {
      setIsDragging(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setIsDragging(false);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = 0;
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void handleAddSourceFiles(e.dataTransfer.files);
    }
  };

  const hasAnyUnmappedWarning = sources.some(
    (s) => s.mapping.cpf === null || s.mapping.beneficio === null || s.mapping.nome === null
  );

  return (
    <div className="formatter-root">
      {/* Cabeçalho */}
      <header className="formatter-header">
        <div className="formatter-header-info">
          <p className="eyebrow">AUTOMAÇÕES &amp; DADOS</p>
          <h1>
            <Database size={32} />
            Consolidador de Bases Digitais
          </h1>
          <p>
            Envie um ou mais arquivos CSV de origens diferentes. O sistema identifica automaticamente as colunas
            de <strong>CPF</strong>, <strong>BENEFICIO</strong> e <strong>NOME</strong>, preserva todas as
            linhas (incluindo duplicatas) e gera o arquivo exato <strong>{outputFileName}</strong> sem BOM,
            delimitado por <code>;</code> e com quebras de linha CRLF.
          </p>
        </div>

        <div className="task-count">
          <span className="task-count-number">{savedBases.length}</span>
          <span className="task-count-label">bases salvas</span>
        </div>
      </header>

      <input
        ref={sourceInputRef}
        type="file"
        accept=".csv,text/csv"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => {
          if (e.target.files) {
            void handleAddSourceFiles(e.target.files);
          }
          if (sourceInputRef.current) sourceInputRef.current.value = '';
        }}
      />

      <input
        ref={templateInputRef}
        type="file"
        accept=".csv,text/csv"
        style={{ display: 'none' }}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            void handleLoadTemplateFile(file);
          }
          if (templateInputRef.current) templateInputRef.current.value = '';
        }}
      />

      {/* Configuração de Data e Molde */}
      <div className="formatter-card">
        <div className="formatter-card-header">
          <h2 className="formatter-card-title">
            <CalendarDays size={20} />
            Configuração da Saída &amp; Molde
          </h2>
          <div className="badge-wrapper">
            <span className={`badge ${template.isDefault ? 'badge-success' : 'badge-primary'}`}>
              {template.isDefault
                ? 'Molde padrão ativo (sem BOM • 8 colunas • CRLF)'
                : `Molde customizado: ${template.fileName}`}
            </span>
          </div>
        </div>

        <div className="formatter-mapping-grid">
          <div className="formatter-mapping-field mapped">
            <label htmlFor="bases-date-picker" className="formatter-field-label">
              Data do arquivo ({outputFileName})
            </label>
            <input
              id="bases-date-picker"
              type="date"
              className="formatter-select"
              value={dateIso}
              onChange={(e) => setDateIso(e.target.value)}
            />
            <div className="formatter-field-sample">
              Nome final: <span>{outputFileName}</span>
            </div>
          </div>

          <div className="formatter-mapping-field mapped">
            <div className="formatter-field-header">
              <span className="formatter-field-label">Estrutura do Molde</span>
              <span className="formatter-field-required">
                {template.columnCount} colunas
              </span>
            </div>
            <div className="formatter-field-sample" style={{ whiteSpace: 'normal' }}>
              Cabeçalho: <span>{template.headerLine}</span>
            </div>
            <div className="formatter-actions-buttons" style={{ marginTop: 4 }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => templateInputRef.current?.click()}
              >
                <FileUp size={16} />
                Usar molde customizado
              </button>
              {!template.isDefault && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setTemplate(DEFAULT_TEMPLATE_STRUCTURE);
                    onNotify('Molde padrão BASE-DIGITAL.csv restaurado.', 'info');
                  }}
                >
                  <RotateCcw size={16} />
                  Restaurar padrão
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Dropzone múltipla */}
      <div
        className={`formatter-dropzone ${isDragging ? 'drag-active' : ''}`}
        onClick={() => sourceInputRef.current?.click()}
        onDragEnter={handleDragEnter}
        onDragLeave={handleDragLeave}
        onDragOver={handleDragOver}
        onDrop={handleDrop}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            sourceInputRef.current?.click();
          }
        }}
      >
        <div className="formatter-dropzone-icon-box">
          <UploadCloud size={36} />
        </div>
        <div className="formatter-dropzone-title">
          Arraste e solte os arquivos CSV aqui ou clique para selecionar
        </div>
        <div className="formatter-dropzone-subtitle">
          Suporta múltiplos arquivos em UTF-8 (com ou sem BOM) e ANSI / Windows-1252, com qualquer delimitador
          (<code>;</code>, <code>,</code>, <code>TAB</code>, <code>|</code>).
        </div>
        <div className="formatter-dropzone-tags">
          <span className="formatter-format-tag">.CSV Múltiplo</span>
          <span className="formatter-format-tag">Detecção automática de CPF / BENEFICIO / NOME</span>
          <span className="formatter-format-tag">Preserva zeros à esquerda</span>
        </div>
      </div>

      {/* Fila de arquivos carregados */}
      {sources.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="formatter-actions-card">
            <div className="formatter-actions-stats">
              <span className="formatter-stat-pill">
                <FileSpreadsheet size={18} style={{ color: 'var(--blue)' }} />
                {sources.length} arquivo(s) na fila
              </span>
              <span className="formatter-stat-pill">
                {builtPreview.rowCount.toLocaleString('pt-BR')} registro(s) pronto(s) para consolidação
              </span>
            </div>
            <div className="formatter-actions-buttons">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => sourceInputRef.current?.click()}
              >
                <FileUp size={16} />
                Adicionar mais CSVs
              </button>
              <button type="button" className="btn btn-danger" onClick={handleClearSources}>
                <Trash2 size={16} />
                Limpar fila
              </button>
            </div>
          </div>

          {sources.map((src) => {
            const missingAny =
              src.mapping.cpf === null ||
              src.mapping.beneficio === null ||
              src.mapping.nome === null;

            const sampleForCol = (colIdx: number | null): string => {
              if (colIdx === null) return 'Nenhuma coluna selecionada';
              const firstNonEmpty = src.rows.find((r) => (r[colIdx] ?? '').trim().length > 0);
              return firstNonEmpty ? firstNonEmpty[colIdx] : '(vazio nas primeiras linhas)';
            };

            return (
              <div key={src.id} className="formatter-card">
                <div className="formatter-card-header">
                  <div className="formatter-file-info">
                    <div className="formatter-file-icon">
                      <FileSpreadsheet size={22} />
                    </div>
                    <div>
                      <div className="formatter-file-name">{src.fileName}</div>
                      <div className="formatter-file-meta">
                        <span>{src.rows.length.toLocaleString('pt-BR')} linhas</span>
                        <span>•</span>
                        <span>Delimitador: {formatDelimiterLabel(src.delimiter)}</span>
                        <span>•</span>
                        <span>Codificação: {src.encoding.toUpperCase()}</span>
                        {!src.hasHeader && (
                          <>
                            <span>•</span>
                            <span>Sem cabeçalho detectado</span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    className="btn btn-danger"
                    onClick={() => handleRemoveSource(src.id)}
                    title="Remover arquivo da fila"
                  >
                    <X size={16} />
                    Remover
                  </button>
                </div>

                {missingAny && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '10px 14px',
                      borderRadius: 'var(--radius-sm)',
                      background: 'var(--amber-soft)',
                      color: 'var(--ink)',
                      border: '1px solid var(--amber)',
                      fontSize: '0.88rem',
                      fontWeight: 600,
                    }}
                  >
                    <AlertTriangle size={18} style={{ color: 'var(--amber)', flexShrink: 0 }} />
                    <span>
                      Alguma coluna não foi identificada automaticamente. Selecione manualmente abaixo antes
                      de gerar.
                    </span>
                  </div>
                )}

                <div className="formatter-mapping-grid">
                  {(
                    [
                      { key: 'cpf', label: 'CPF' },
                      { key: 'beneficio', label: 'BENEFICIO' },
                      { key: 'nome', label: 'NOME' },
                    ] as const
                  ).map(({ key, label }) => {
                    const selectedIdx = src.mapping[key];
                    const isMapped = selectedIdx !== null;
                    return (
                      <div
                        key={key}
                        className={`formatter-mapping-field ${isMapped ? 'mapped' : 'missing'}`}
                      >
                        <div className="formatter-field-header">
                          <label
                            htmlFor={`map-${src.id}-${key}`}
                            className="formatter-field-label"
                          >
                            {isMapped ? (
                              <CheckCircle2 size={16} style={{ color: 'var(--green)' }} />
                            ) : (
                              <AlertTriangle size={16} style={{ color: 'var(--amber)' }} />
                            )}
                            {label}
                          </label>
                          <span className="formatter-field-required">
                            {isMapped ? 'Mapeado' : 'Selecionar'}
                          </span>
                        </div>

                        <select
                          id={`map-${src.id}-${key}`}
                          className="formatter-select"
                          value={selectedIdx === null ? '' : String(selectedIdx)}
                          onChange={(e) => handleUpdateMapping(src.id, key, e.target.value)}
                        >
                          <option value="">-- Não mapear --</option>
                          {src.headers.map((header, idx) => (
                            <option key={`${header}-${idx}`} value={String(idx)}>
                              {header} (Coluna {idx + 1})
                            </option>
                          ))}
                        </select>

                        <div className="formatter-field-sample">
                          Exemplo: <span>{sampleForCol(selectedIdx)}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {/* Prévia + Botão Gerar */}
          <div className="formatter-card">
            <div className="formatter-card-header">
              <h2 className="formatter-card-title">
                <Eye size={20} />
                Prévia de {builtPreview.fileName} (primeiras 5 linhas)
              </h2>
              <div className="formatter-actions-buttons">
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ width: 'auto', minWidth: 260 }}
                  disabled={isGenerating || builtPreview.rowCount === 0}
                  onClick={() => void handleGenerateAndSave()}
                >
                  {isGenerating ? (
                    <>
                      <Loader2 size={16} className="spin" />
                      Gerando e salvando...
                    </>
                  ) : (
                    <>
                      <Download size={16} />
                      Gerar {builtPreview.fileName}
                    </>
                  )}
                </button>
              </div>
            </div>

            {hasAnyUnmappedWarning && (
              <div style={{ fontSize: '0.85rem', color: 'var(--amber)', fontWeight: 600 }}>
                Atenção: há arquivo(s) na fila com coluna(s) sem mapeamento definido. Confira os cards acima
                para evitar campos vazios no arquivo final.
              </div>
            )}

            <div
              style={{
                background: 'var(--paper-surface)',
                border: '1px solid var(--line)',
                borderRadius: 'var(--radius-sm)',
                padding: '14px 16px',
                overflowX: 'auto',
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                fontSize: '0.82rem',
                lineHeight: 1.6,
                color: 'var(--ink)',
              }}
            >
              <div style={{ fontWeight: 700, color: 'var(--blue)' }}>{builtPreview.headerLine}</div>
              {builtPreview.previewLines.length === 0 ? (
                <div style={{ color: 'var(--muted)', fontStyle: 'italic' }}>
                  Nenhuma linha válida para pré-visualizar.
                </div>
              ) : (
                builtPreview.previewLines.map((line, i) => (
                  <div key={i} style={{ whiteSpace: 'pre' }}>
                    {line}
                  </div>
                ))
              )}
            </div>

            <div className="formatter-table-footer-note">
              <span>
                Tamanho estimado: {formatBytes(builtPreview.bytes.length)} •{' '}
                {builtPreview.rowCount.toLocaleString('pt-BR')} linha(s) de dados
              </span>
              <span>
                {template.hasBom ? 'UTF-8 com BOM' : 'UTF-8 sem BOM'} •{' '}
                {template.lineEnding === '\r\n' ? 'CRLF (\\r\\n)' : 'LF (\\n)'} • Delimitador{' '}
                <code>{template.delimiter}</code>
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Lista persistente de bases geradas */}
      <div className="formatter-table-wrapper">
        <div className="formatter-table-header-bar">
          <div className="formatter-table-header-title">
            <History size={18} />
            <span>Bases Geradas Salvas no Servidor</span>
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void loadSavedBases()}
            disabled={loadingList}
          >
            Atualizar lista
          </button>
        </div>

        {loadingList ? (
          <div className="formatter-loading-box">
            <div className="formatter-spinner" />
            <span style={{ color: 'var(--muted)' }}>Carregando bases geradas...</span>
          </div>
        ) : savedBases.length === 0 ? (
          <div className="formatter-table-footer-note">
            <span>Nenhuma base gerada salva ainda. Envie os CSVs acima para gerar a primeira.</span>
          </div>
        ) : (
          <div className="formatter-table-scroll">
            <table className="formatter-table">
              <thead>
                <tr>
                  <th>Arquivo</th>
                  <th>Gerado em</th>
                  <th>Registros</th>
                  <th>Tamanho</th>
                  <th>CSVs de Origem</th>
                  <th>Autor</th>
                  <th style={{ textAlign: 'right' }}>Ações</th>
                </tr>
              </thead>
              <tbody>
                {savedBases.map((item) => (
                  <tr key={item.id}>
                    <td style={{ fontWeight: 700 }}>{item.name}</td>
                    <td>{formatDateTimePtBr(item.createdAt)}</td>
                    <td>{item.rowCount.toLocaleString('pt-BR')}</td>
                    <td>{formatBytes(item.sizeBytes)}</td>
                    <td
                      title={item.sourceFiles.join(', ')}
                      style={{ maxWidth: 320 }}
                    >
                      {item.sourceFiles.length > 0 ? (
                        item.sourceFiles.join(', ')
                      ) : (
                        <span className="formatter-cell-empty">-</span>
                      )}
                    </td>
                    <td>{item.authorName}</td>
                    <td style={{ textAlign: 'right' }}>
                      <div
                        className="formatter-actions-buttons"
                        style={{ justifyContent: 'flex-end', flexWrap: 'nowrap' }}
                      >
                        <button
                          type="button"
                          className="btn btn-secondary"
                          style={{ padding: '6px 12px' }}
                          disabled={downloadingId === item.id}
                          onClick={() => void handleDownloadFromServer(item)}
                        >
                          <Download size={15} />
                          {downloadingId === item.id ? 'Baixando...' : 'Baixar CSV'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger"
                          style={{ padding: '6px 12px' }}
                          disabled={deletingId === item.id}
                          onClick={() => void handleDeleteSavedBase(item)}
                        >
                          <Trash2 size={15} />
                          Excluir
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
