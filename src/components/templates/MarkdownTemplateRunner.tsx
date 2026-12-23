import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import {
  Copy,
  Check,
  Bookmark,
  BookmarkPlus,
  RotateCcw,
  Eye,
  EyeOff,
  FolderKanban,
  LayoutGrid,
  Terminal,
  FileSpreadsheet,
  FilePlus2,
  KeyRound,
} from 'lucide-react';
import { Task, SaveReportParams } from '../../types/task';
import { ParsedMarkdownTemplate } from '../../types/markdownTemplate';
import { UserRole } from '../../types/auth';
import { Button } from '../common/Button';
import { Panel } from '../common/Panel';
import { SectionHeading } from '../common/SectionHeading';
import { SaveReportModal } from '../common/SaveReportModal';
import { renderTemplate } from '../../utils/markdownTemplateParser';
import {
  applyFullNameAutoFillToItems,
  generateBenhubEmail,
  formatToTitleCase,
} from '../../utils/templateHelpers';
import { ReportVisualRenderer, ReportVisualMode } from '../task/ReportVisualRenderer';
import { campoGeraSenha, gerarSenhaParaCampo } from '../../utils/senhas/gerarNoNavegador';
import { apiRequest } from '../../utils/apiClient';
import { copyTextToClipboard } from '../../utils/clipboard';
import { useConfirm } from '../common/ConfirmDialogProvider';
import { NovoColaboradorLoginsEditor } from './NovoColaboradorLoginsEditor';
import {
  NOVO_COLABORADOR_ITEMS_KEY,
  NovoColaboradorCatalogItem,
  NovoColaboradorLoginItem,
  buildNovoColaboradorFieldUpdates,
  createLoginItemsFromCatalog,
  getDefaultNovoColaboradorCatalog,
  hasLegacyNovoColaboradorCredentials,
  resetNovoColaboradorItems,
  resolveNovoColaboradorItems,
  sanitizeNovoColaboradorCatalog,
  serializeNovoColaboradorItems,
  toCatalogItems,
} from '../../utils/novoColaboradorItems';
import {
  NovoColaboradorHistoryState,
  createEmptyHistoryState,
  pushHistorySnapshot,
  redoHistory,
  undoHistory,
} from '../../utils/novoColaboradorHistory';

const PERIOD_SHORTCUTS = [
  '08:00 - 17:00',
  '09:00 - 18:00',
  '08:30 - 17:30',
  '08:00 - 14:20',
  '14:00 - 20:20',
] as const;

interface Props {
  template: ParsedMarkdownTemplate;
  tasks: Task[];
  fieldValues: Record<string, string>;
  onFieldChange: (fieldId: string, value: string) => void;
  onResetFields: () => void;
  onOpenSelector?: () => void;
  onStartNewReport?: () => void;
  onSaveQuick: (params: SaveReportParams) => void | Promise<void>;
  onSaveCustom: (params: SaveReportParams) => void | Promise<void>;
  onNotify: (message: string, type?: 'success' | 'error' | '') => void;
  userRole?: UserRole;
}

export const MarkdownTemplateRunner: React.FC<Props> = ({
  template,
  tasks,
  fieldValues,
  onFieldChange,
  onResetFields,
  onOpenSelector,
  onStartNewReport,
  onSaveQuick,
  onSaveCustom,
  onNotify,
  userRole,
}) => {
  const confirm = useConfirm();
  const [copied, setCopied] = useState(false);
  const [visualMode, setVisualMode] = useState<ReportVisualMode>('terminal');
  const [visiblePasswords, setVisiblePasswords] = useState<Record<string, boolean>>({});
  const [isNomeBenhubCustom, setIsNomeBenhubCustom] = useState(false);
  const [isEmailBenhubCustom, setIsEmailBenhubCustom] = useState(false);
  const [customAutoFillMap, setCustomAutoFillMap] = useState<
    Record<string, { nome?: boolean; login?: boolean }>
  >({});
  const [historyState, setHistoryState] = useState<NovoColaboradorHistoryState>(() =>
    createEmptyHistoryState()
  );
  const [showUndoBanner, setShowUndoBanner] = useState(false);
  const [isSaveAsModalOpen, setIsSaveAsModalOpen] = useState(false);
  const [serverCatalog, setServerCatalog] = useState<NovoColaboradorCatalogItem[] | undefined>(
    undefined
  );
  const [isSyncingCatalog, setIsSyncingCatalog] = useState(false);
  const catalogSyncSeqRef = useRef(0);
  const isOperator = userRole === 'operador';
  const isNovoColaborador = template.meta.id === 'novo-colaborador';
  const canSaveAs = true;

  useEffect(() => {
    setIsNomeBenhubCustom(false);
    setIsEmailBenhubCustom(false);
    setCustomAutoFillMap({});
    setHistoryState(createEmptyHistoryState());
    setShowUndoBanner(false);
    setVisiblePasswords({});
  }, [template.meta.id]);

  useEffect(() => {
    if (!isNovoColaborador || isOperator) return;
    let cancelled = false;
    apiRequest<{ sistemas?: unknown }>('/api/novo-colaborador/sistemas')
      .then((res) => {
        if (!cancelled && Array.isArray(res?.sistemas)) {
          setServerCatalog(sanitizeNovoColaboradorCatalog(res.sistemas));
        }
      })
      .catch(() => {
        // Fallback silencioso para catálogo padrão em ambientes offline/de teste
      });
    return () => {
      cancelled = true;
    };
  }, [isNovoColaborador, isOperator]);

  const novoColaboradorItems = useMemo<NovoColaboradorLoginItem[]>(() => {
    if (!isNovoColaborador) return [];
    return resolveNovoColaboradorItems(fieldValues, serverCatalog);
  }, [isNovoColaborador, fieldValues, serverCatalog]);

  const effectiveFieldValues = useMemo<Record<string, string>>(() => {
    if (
      !isNovoColaborador ||
      fieldValues[NOVO_COLABORADOR_ITEMS_KEY] ||
      hasLegacyNovoColaboradorCredentials(fieldValues) ||
      !serverCatalog
    ) {
      return fieldValues;
    }
    return {
      ...fieldValues,
      [NOVO_COLABORADOR_ITEMS_KEY]: serializeNovoColaboradorItems(novoColaboradorItems),
    };
  }, [isNovoColaborador, fieldValues, serverCatalog, novoColaboradorItems]);

  const applyNovoColaboradorItems = useCallback(
    (nextItems: NovoColaboradorLoginItem[], options?: { syncCatalog?: boolean }) => {
      const updates = buildNovoColaboradorFieldUpdates(nextItems);
      for (const [key, val] of Object.entries(updates)) {
        onFieldChange(key, val);
      }

      if (options?.syncCatalog) {
        const syncSeq = ++catalogSyncSeqRef.current;
        const catalogPayload = toCatalogItems(nextItems);
        setServerCatalog(catalogPayload);
        setIsSyncingCatalog(true);
        apiRequest<{ sistemas?: unknown }>('/api/novo-colaborador/sistemas', {
          method: 'PUT',
          body: { sistemas: catalogPayload },
        })
          .then((res) => {
            if (syncSeq === catalogSyncSeqRef.current && Array.isArray(res?.sistemas)) {
              setServerCatalog(sanitizeNovoColaboradorCatalog(res.sistemas));
            }
          })
          .catch((err: any) => {
            if (syncSeq === catalogSyncSeqRef.current) {
              onNotify(
                err?.message || 'Não foi possível salvar o catálogo de sistemas no servidor.',
                'error'
              );
            }
          })
          .finally(() => {
            if (syncSeq === catalogSyncSeqRef.current) {
              setIsSyncingCatalog(false);
            }
          });
      }
    },
    [onFieldChange, onNotify]
  );

  const handleRecordStructuralChange = useCallback(
    (nextItems: NovoColaboradorLoginItem[], label: string, syncCatalog = true) => {
      setHistoryState((prev) => pushHistorySnapshot(prev, novoColaboradorItems, label));
      setShowUndoBanner(true);
      applyNovoColaboradorItems(nextItems, { syncCatalog });
    },
    [novoColaboradorItems, applyNovoColaboradorItems]
  );

  const handleUndo = useCallback(() => {
    const result = undoHistory(historyState, novoColaboradorItems);
    if (!result) return;
    setHistoryState(result.state);
    if (result.state.past.length === 0) {
      setShowUndoBanner(false);
    }
    applyNovoColaboradorItems(result.items, { syncCatalog: true });
    onNotify(`Desfeito: ${result.label}`, 'success');
  }, [historyState, novoColaboradorItems, applyNovoColaboradorItems, onNotify]);

  const handleRedo = useCallback(() => {
    const result = redoHistory(historyState, novoColaboradorItems);
    if (!result) return;
    setHistoryState(result.state);
    applyNovoColaboradorItems(result.items, { syncCatalog: true });
    onNotify(`Refeito: ${result.label}`, 'success');
  }, [historyState, novoColaboradorItems, applyNovoColaboradorItems, onNotify]);

  const handleRestoreDefaultSystems = () => {
    const defaultItems = createLoginItemsFromCatalog(getDefaultNovoColaboradorCatalog());
    const nextItems = fieldValues.nome_completo?.trim()
      ? applyFullNameAutoFillToItems(defaultItems, fieldValues.nome_completo, {})
      : defaultItems;
    setCustomAutoFillMap({});
    handleRecordStructuralChange(nextItems, 'Sistemas padrão restaurados', true);
  };

  useEffect(() => {
    if (!isNovoColaborador) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      const isMod = e.ctrlKey || e.metaKey;
      if (!isMod) return;

      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        if (historyState.past.length > 0) {
          e.preventDefault();
          handleUndo();
        }
      } else if ((key === 'z' && e.shiftKey) || (key === 'y' && !e.shiftKey)) {
        if (historyState.future.length > 0) {
          e.preventDefault();
          handleRedo();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isNovoColaborador, historyState.past.length, historyState.future.length, handleUndo, handleRedo]);

  const togglePasswordVisibility = (fieldId: string) => {
    setVisiblePasswords((prev) => ({
      ...prev,
      [fieldId]: !prev[fieldId],
    }));
  };

  // Gerador de senhas (só o Admin): no modelo que tem "Nome Completo", cada campo de senha ganha o botão Gerar
  const podeGerarSenha = userRole === 'admin' && template.fields.some((f) => f.id === 'nome_completo');
  const gerarSenha = (fieldId: string) => {
    const outras = template.fields.filter((f) => f.type === 'password' && f.id !== fieldId).map((f) => fieldValues[f.id] || '');
    try {
      const senha = gerarSenhaParaCampo(fieldValues.nome_completo || '', outras);
      onFieldChange(fieldId, senha);
      setVisiblePasswords((prev) => ({ ...prev, [fieldId]: true }));
      // Auditoria: só quem gerou e para qual campo, nunca a senha
      apiRequest('/api/senhas/modelo/gerou', { method: 'POST', body: { campo: fieldId } }).catch(() => undefined);
    } catch (e: any) {
      onNotify(e?.message || 'Não foi possível gerar a senha.', 'error');
    }
  };

  const handleGenerateItemPassword = (itemId: string) => {
    if (userRole !== 'admin') return;
    const targetItem = novoColaboradorItems.find((item) => item.id === itemId);
    if (!targetItem || !targetItem.allowGeneratePassword) return;

    const outras = novoColaboradorItems
      .filter((item) => item.id !== itemId)
      .map((item) => item.password || '');

    try {
      const senha = gerarSenhaParaCampo(fieldValues.nome_completo || '', outras);
      const nextItems = novoColaboradorItems.map((item) =>
        item.id === itemId ? { ...item, password: senha } : item
      );
      applyNovoColaboradorItems(nextItems, { syncCatalog: false });
      // Auditoria: só quem gerou e para qual campo, nunca a senha
      apiRequest('/api/senhas/modelo/gerou', {
        method: 'POST',
        body: { campo: `senha_${itemId}` },
      }).catch(() => undefined);
    } catch (e: any) {
      onNotify(e?.message || 'Não foi possível gerar a senha.', 'error');
    }
  };

  const handleGenerateAllPasswords = () => {
    if (userRole !== 'admin') return;
    const eligible = novoColaboradorItems.filter(
      (item) => item.active && item.allowGeneratePassword
    );
    if (eligible.length === 0) return;

    const emptyEligible = eligible.filter((item) => !item.password.trim());
    const targetIds = new Set(
      (emptyEligible.length > 0 ? emptyEligible : eligible).map((item) => item.id)
    );

    const outras = novoColaboradorItems
      .filter((item) => !targetIds.has(item.id))
      .map((item) => item.password || '');

    const generatedFields: string[] = [];
    let nextItems: NovoColaboradorLoginItem[];
    try {
      nextItems = novoColaboradorItems.map((item) => {
        if (!targetIds.has(item.id)) return item;
        const senha = gerarSenhaParaCampo(fieldValues.nome_completo || '', outras);
        outras.push(senha);
        generatedFields.push(`senha_${item.id}`);
        return { ...item, password: senha };
      });
    } catch (e: any) {
      onNotify(e?.message || 'Não foi possível gerar as senhas.', 'error');
      return;
    }

    applyNovoColaboradorItems(nextItems, { syncCatalog: false });
    for (const campo of generatedFields) {
      apiRequest('/api/senhas/modelo/gerou', {
        method: 'POST',
        body: { campo },
      }).catch(() => undefined);
    }
    onNotify(`${generatedFields.length} senha(s) gerada(s) com sucesso!`, 'success');
  };

  const handleManualItemFieldEdit = (
    itemId: string,
    field: 'nome' | 'login',
    value: string
  ) => {
    const isCustom = value.trim().length > 0;
    setCustomAutoFillMap((prev) => ({
      ...prev,
      [itemId]: {
        ...prev[itemId],
        [field]: isCustom,
      },
    }));
  };

  const handleResyncItemAutoFill = (itemId: string) => {
    const nextCustomMap: Record<string, { nome?: boolean; login?: boolean }> = {
      ...customAutoFillMap,
      [itemId]: { nome: false, login: false },
    };
    setCustomAutoFillMap(nextCustomMap);
    const nextItems = applyFullNameAutoFillToItems(
      novoColaboradorItems,
      fieldValues.nome_completo || '',
      nextCustomMap,
      itemId
    );
    applyNovoColaboradorItems(nextItems, { syncCatalog: false });
  };

  const handleSmartFieldChange = (fieldId: string, rawValue: string) => {
    const isNameField = fieldId === 'nome_completo' || fieldId === 'nome_colaborador';
    const value = isNameField ? rawValue.toUpperCase() : rawValue;

    onFieldChange(fieldId, value);

    if (fieldId === 'nome_benhub') {
      setIsNomeBenhubCustom(value.trim().length > 0);
      return;
    }

    if (fieldId === 'email_benhub') {
      setIsEmailBenhubCustom(value.trim().length > 0);
      return;
    }

    if (isNameField) {
      if (isNovoColaborador) {
        const nextItems = applyFullNameAutoFillToItems(
          novoColaboradorItems,
          rawValue,
          customAutoFillMap
        );
        applyNovoColaboradorItems(nextItems, { syncCatalog: false });
        return;
      }

      const suggestedEmail = generateBenhubEmail(rawValue);
      const titleCased = formatToTitleCase(rawValue);

      if (template.fields.some((f) => f.id === 'nome_benhub') && !isNomeBenhubCustom) {
        onFieldChange('nome_benhub', titleCased);
      }

      if (template.fields.some((f) => f.id === 'email_benhub') && !isEmailBenhubCustom) {
        onFieldChange('email_benhub', suggestedEmail);
      }
    }
  };

  const handleReset = async () => {
    const hasContent = template.fields.some(
      (f) => !f.isSystemAuto && (fieldValues[f.id] || '').trim().length > 0
    );
    if (hasContent) {
      const confirmed = await confirm({
        title: 'Limpar campos?',
        kicker: 'Atenção',
        message: 'Os campos preenchidos deste modelo serão apagados.',
        confirmLabel: 'Limpar campos',
        cancelLabel: 'Cancelar',
        variant: 'danger',
      });
      if (!confirmed) return;
    }

    setIsNomeBenhubCustom(false);
    setIsEmailBenhubCustom(false);
    setCustomAutoFillMap({});
    setVisiblePasswords({});

    if (isNovoColaborador) {
      onFieldChange('nome_completo', '');
      onFieldChange('setor', '');
      onFieldChange('periodo', '');
      onFieldChange('equipe', '');
      const resetItems = resetNovoColaboradorItems(novoColaboradorItems);
      applyNovoColaboradorItems(resetItems, { syncCatalog: false });
      return;
    }

    onResetFields();
  };

  // Gera o texto substituindo as variáveis para cópia fiel no chat
  const renderedText = useMemo(() => {
    return renderTemplate(template.templateBody, effectiveFieldValues, tasks, template.meta.id);
  }, [template.templateBody, template.meta.id, effectiveFieldValues, tasks]);

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(renderedText);
    if (ok) {
      setCopied(true);
      onNotify('Relatório copiado para o chat da empresa com sucesso!', 'success');
      setTimeout(() => setCopied(false), 2000);
    } else {
      onNotify('Erro ao copiar relatório.', 'error');
    }
  };

  const handleQuickSave = () => {
    onSaveQuick({
      templateId: template.meta.id,
      templateTitle: template.meta.title,
      templateCategory: template.meta.category,
      isExpandable: false,
      fieldValues: effectiveFieldValues,
      tasks: [],
      reportText: renderedText,
    });
  };

  const handleOpenSaveAs = () => {
    setIsSaveAsModalOpen(true);
  };

  const handleConfirmSaveAs = (data: {
    title: string;
    date: string;
    time: string;
    note?: string;
  }) => {
    onSaveCustom({
      templateId: template.meta.id,
      templateTitle: template.meta.title,
      templateCategory: template.meta.category,
      isExpandable: false,
      fieldValues: effectiveFieldValues,
      tasks: [],
      reportText: renderedText,
      title: data.title,
      date: data.date,
      time: data.time,
      note: data.note,
    });
  };

  const defaultSaveTitle = useMemo(() => {
    const now = new Date();
    const dd = String(now.getDate()).padStart(2, '0');
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const hh = String(now.getHours()).padStart(2, '0');
    const min = String(now.getMinutes()).padStart(2, '0');
    return `${template.meta.title} - ${dd}/${mm} às ${hh}:${min}`;
  }, [template.meta.title]);

  const manualFields = template.fields.filter((f) => !f.isSystemAuto);

  return (
    <div className="markdown-template-runner">
      {/* Barra de Título e Mudar Modelo */}
      <div className="runner-header-card">
        <div className="runner-header-info">
          <span className="runner-category-pill">{template.meta.category.toUpperCase()}</span>
          <h2 className="runner-title">{template.meta.title}</h2>
          <p className="runner-description">{template.meta.description}</p>
        </div>

        <div className="runner-header-actions" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          {onStartNewReport && (
            <Button
              variant="secondary"
              onClick={onStartNewReport}
              title="Iniciar um novo relatório (mantendo o atual salvo no Histórico)"
              style={{ padding: '6px 12px', fontSize: '0.82rem' }}
            >
              <FilePlus2 size={14} />
              Novo Relatório
            </Button>
          )}
          {onOpenSelector && (
            <Button
              variant="primary"
              onClick={onOpenSelector}
              title="Abrir catálogo para escolher outro relatório"
              style={{ padding: '6px 14px', fontSize: '0.85rem' }}
            >
              <FolderKanban size={15} />
              Mudar Relatório
            </Button>
          )}
        </div>
      </div>

      <div className="runner-grid-layout">
        {/* Coluna 1: Formulário Dinâmico */}
        <div className="runner-form-column">
          <Panel>
            <div className="runner-panel-header">
              <SectionHeading title="Preenchimento dos Dados" />
              {manualFields.length > 0 && (
                <button
                  type="button"
                  className="runner-reset-btn"
                  onClick={handleReset}
                  title="Limpar todos os campos digitados"
                >
                  <RotateCcw size={13} />
                  Limpar
                </button>
              )}
            </div>

            {isNovoColaborador ? (
              <div className="runner-fields-list">
                {manualFields
                  .filter((f) => ['nome_completo', 'setor', 'periodo'].includes(f.id))
                  .map((field) => (
                    <div key={field.id} className="form-group runner-form-group">
                      <label className="form-label" htmlFor={`field-${field.id}`}>
                        {field.label}
                      </label>
                      <input
                        id={`field-${field.id}`}
                        type="text"
                        className="input-field"
                        value={fieldValues[field.id] || ''}
                        onChange={(e) => handleSmartFieldChange(field.id, e.target.value)}
                        placeholder={field.placeholder || `Digite ${field.label.toLowerCase()}...`}
                      />
                      {field.id === 'periodo' && (
                        <div className="period-shortcuts-wrapper">
                          <div className="period-chips-list">
                            {PERIOD_SHORTCUTS.map((preset) => (
                              <button
                                key={preset}
                                type="button"
                                className={`period-chip ${
                                  (fieldValues.periodo || '').trim() === preset ? 'active' : ''
                                }`}
                                onClick={() => handleSmartFieldChange('periodo', preset)}
                              >
                                {preset}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  ))}

                <NovoColaboradorLoginsEditor
                  items={novoColaboradorItems}
                  fullName={fieldValues.nome_completo || ''}
                  userRole={userRole}
                  onGeneratePassword={handleGenerateItemPassword}
                  onGenerateAllPasswords={handleGenerateAllPasswords}
                  onItemsChange={applyNovoColaboradorItems}
                  onRecordStructuralChange={handleRecordStructuralChange}
                  onManualFieldEdit={handleManualItemFieldEdit}
                  onResyncItemAutoFill={handleResyncItemAutoFill}
                  customAutoFillMap={customAutoFillMap}
                  canUndo={historyState.past.length > 0}
                  canRedo={historyState.future.length > 0}
                  lastHistoryLabel={
                    historyState.past[historyState.past.length - 1]?.label || ''
                  }
                  nextRedoLabel={historyState.future[0]?.label || ''}
                  showUndoBanner={showUndoBanner}
                  onDismissUndoBanner={() => setShowUndoBanner(false)}
                  onUndo={handleUndo}
                  onRedo={handleRedo}
                  onRestoreDefaultSystems={handleRestoreDefaultSystems}
                  isSyncingCatalog={isSyncingCatalog}
                />

                {manualFields
                  .filter((f) => f.id === 'equipe')
                  .map((field) => (
                    <div key={field.id} className="form-group runner-form-group">
                      <label className="form-label" htmlFor={`field-${field.id}`}>
                        {field.label}
                      </label>
                      <input
                        id={`field-${field.id}`}
                        type="text"
                        className="input-field"
                        value={fieldValues[field.id] || ''}
                        onChange={(e) => handleSmartFieldChange(field.id, e.target.value)}
                        placeholder={field.placeholder || `Digite ${field.label.toLowerCase()}...`}
                      />
                    </div>
                  ))}
              </div>
            ) : manualFields.length === 0 ? (
              <div className="empty-fields-note">
                <p>Este relatório utiliza apenas dados fixos ou calculados automaticamente.</p>
                <small>Não há campos manuais necessários para preencher.</small>
              </div>
            ) : (
              <div className="runner-fields-list">
                {manualFields.map((field) => (
                  <div key={field.id} className="form-group runner-form-group">
                    <label className="form-label" htmlFor={`field-${field.id}`}>
                      {field.label}
                    </label>
                    {field.type === 'textarea' ? (
                      <textarea
                        id={`field-${field.id}`}
                        className="textarea-field"
                        rows={3}
                        value={fieldValues[field.id] || ''}
                        onChange={(e) => handleSmartFieldChange(field.id, e.target.value)}
                        placeholder={field.placeholder || `Digite ${field.label.toLowerCase()}...`}
                      />
                    ) : field.type === 'password' ? (
                      <div className="password-input-wrapper" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <div style={{ position: 'relative', display: 'flex', alignItems: 'center', flex: 1, minWidth: 0 }}>
                        <input
                          id={`field-${field.id}`}
                          type={visiblePasswords[field.id] ? 'text' : 'password'}
                          className="input-field"
                          style={{ paddingRight: '40px' }}
                          value={fieldValues[field.id] || ''}
                          onChange={(e) => handleSmartFieldChange(field.id, e.target.value)}
                          placeholder={field.placeholder || `Digite ${field.label.toLowerCase()}...`}
                        />
                        <button
                          type="button"
                          className="password-toggle-btn"
                          onClick={() => togglePasswordVisibility(field.id)}
                          style={{
                            position: 'absolute',
                            right: '8px',
                            background: 'none',
                            border: 'none',
                            color: 'var(--muted)',
                            cursor: 'pointer',
                            padding: '4px',
                            display: 'flex',
                            alignItems: 'center',
                          }}
                          title={visiblePasswords[field.id] ? 'Ocultar senha' : 'Ver senha'}
                        >
                          {visiblePasswords[field.id] ? <EyeOff size={16} /> : <Eye size={16} />}
                        </button>
                        </div>
                        {podeGerarSenha && campoGeraSenha(field) && (
                          <button
                            type="button"
                            className="btn btn-secondary senha-gerar-btn"
                            onClick={() => gerarSenha(field.id)}
                            title="Gerar uma senha nova e aleatória pela regra (a partir do Nome Completo)"
                          >
                            <KeyRound size={14} />
                            Gerar
                          </button>
                        )}
                      </div>
                    ) : (
                      <input
                        id={`field-${field.id}`}
                        type="text"
                        className="input-field"
                        value={fieldValues[field.id] || ''}
                        onChange={(e) => handleSmartFieldChange(field.id, e.target.value)}
                        placeholder={field.placeholder || `Digite ${field.label.toLowerCase()}...`}
                      />
                    )}
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </div>

        {/* Coluna 2: Preview Visual & Ações */}
        <div className="runner-preview-column">
          <Panel>
            <div className="runner-panel-header">
              <SectionHeading title="Pré-Visualização do Relatório" />
              <div className="preview-format-toggles">
                <button
                  type="button"
                  className={`preview-format-btn ${visualMode === 'terminal' ? 'active' : ''}`}
                  onClick={() => setVisualMode('terminal')}
                  title="Console Benzaiten clássico"
                >
                  <Terminal size={13} />
                  Console Benzaiten
                </button>
                <button
                  type="button"
                  className={`preview-format-btn ${visualMode === 'cards' ? 'active' : ''}`}
                  onClick={() => setVisualMode('cards')}
                  title="Interface visual em cartões e métricas"
                >
                  <LayoutGrid size={13} />
                  Cartões &amp; KPIs
                </button>
                <button
                  type="button"
                  className={`preview-format-btn ${visualMode === 'executive' ? 'active' : ''}`}
                  onClick={() => setVisualMode('executive')}
                  title="Ficha executiva corporativa"
                >
                  <FileSpreadsheet size={13} />
                  Ficha Executiva
                </button>
              </div>
            </div>

            <div className="runner-preview-content-box" style={{ padding: '4px', background: 'transparent', border: 'none' }}>
              <ReportVisualRenderer
                templateId={template.meta.id}
                visualMode={visualMode}
                tasks={tasks}
                fieldValues={effectiveFieldValues}
                rawReportText={renderedText}
                title={template.meta.title}
                onNotify={onNotify}
              />
            </div>

            <div className="runner-footer-actions">
              <Button
                variant="primary"
                onClick={handleCopy}
                style={{ flex: 1, justifyContent: 'center' }}
              >
                {copied ? <Check size={18} /> : <Copy size={18} />}
                {copied ? 'Copiado para o Chat!' : 'Copiar Relatório'}
              </Button>

              <Button
                variant="secondary"
                icon={<Bookmark size={15} />}
                onClick={handleQuickSave}
                title="Salvar rapidamente no Histórico com data e hora atuais"
              >
                Salvar
              </Button>

              {canSaveAs && (
                <Button
                  variant="secondary"
                  icon={<BookmarkPlus size={15} />}
                  onClick={handleOpenSaveAs}
                  title="Salvar no Histórico personalizando título, data e notas"
                >
                  Salvar como...
                </Button>
              )}
            </div>
          </Panel>
        </div>
      </div>

      <SaveReportModal
        isOpen={isSaveAsModalOpen}
        defaultTitle={defaultSaveTitle}
        isOperator={isOperator}
        onClose={() => setIsSaveAsModalOpen(false)}
        onSave={handleConfirmSaveAs}
      />
    </div>
  );
};
