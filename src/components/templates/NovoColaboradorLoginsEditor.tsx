import React, { useState } from 'react';
import {
  Plus,
  Settings2,
  Trash2,
  Power,
  PowerOff,
  KeyRound,
  Link2,
  Check,
  X,
  Undo2,
  Redo2,
  ChevronsDownUp,
  ChevronsUpDown,
  Sparkles,
  RotateCcw,
  GripVertical,
  ChevronUp,
  ChevronDown,
  ChevronRight,
  CopyPlus,
  RefreshCw,
} from 'lucide-react';
import { UserRole } from '../../types/auth';
import {
  NovoColaboradorLoginItem,
  NovoColaboradorNamePart,
  NovoColaboradorUserAutoFillFormat,
  NovoColaboradorUserLabel,
  createSlugSystemId,
  sanitizeEmailDomain,
} from '../../utils/novoColaboradorItems';
import {
  applyFullNameAutoFillToItems,
  formatCollaboratorNameForCard,
  generateUserLoginForCard,
} from '../../utils/templateHelpers';

export interface NovoColaboradorLoginsEditorProps {
  items: NovoColaboradorLoginItem[];
  fullName?: string;
  userRole?: UserRole;
  onGeneratePassword: (itemId: string) => void;
  onGenerateAllPasswords?: () => void;
  onItemsChange: (
    nextItems: NovoColaboradorLoginItem[],
    options?: { syncCatalog?: boolean }
  ) => void;
  onRecordStructuralChange?: (
    nextItems: NovoColaboradorLoginItem[],
    label: string,
    syncCatalog?: boolean
  ) => void;
  onManualFieldEdit?: (itemId: string, field: 'nome' | 'login', value: string) => void;
  onResyncItemAutoFill?: (itemId: string) => void;
  customAutoFillMap?: Record<string, { nome?: boolean; login?: boolean }>;
  canUndo?: boolean;
  canRedo?: boolean;
  lastHistoryLabel?: string;
  nextRedoLabel?: string;
  showUndoBanner?: boolean;
  onDismissUndoBanner?: () => void;
  onUndo?: () => void;
  onRedo?: () => void;
  onRestoreDefaultSystems?: () => void;
  isSyncingCatalog?: boolean;
}

interface ConfigDraft {
  systemName: string;
  defaultLink: string;
  emailDomain: string;
}

function getUserLabelWord(label: NovoColaboradorUserLabel): string {
  if (label === 'email') return 'E-mail';
  if (label === 'usuario') return 'Usuário';
  return 'Login';
}

function getUserPlaceholder(item: NovoColaboradorLoginItem): string {
  if (item.userFieldLabel === 'email') {
    return `E-mail corporativo ${item.systemName}...`;
  }
  if (item.userFieldLabel === 'usuario') {
    return `Informe o usuário ${item.systemName}...`;
  }
  return `Informe o login ${item.systemName}...`;
}

export const NovoColaboradorLoginsEditor: React.FC<NovoColaboradorLoginsEditorProps> = ({
  items,
  fullName = '',
  userRole,
  onGeneratePassword,
  onGenerateAllPasswords,
  onItemsChange,
  onRecordStructuralChange,
  onManualFieldEdit,
  onResyncItemAutoFill,
  customAutoFillMap,
  canUndo = false,
  canRedo = false,
  lastHistoryLabel = '',
  nextRedoLabel = '',
  showUndoBanner = false,
  onDismissUndoBanner,
  onUndo,
  onRedo,
  onRestoreDefaultSystems,
  isSyncingCatalog = false,
}) => {
  const [isAdding, setIsAdding] = useState(false);
  const [newSystemName, setNewSystemName] = useState('');
  const [newAllowGen, setNewAllowGen] = useState(true);
  const [newHasLink, setNewHasLink] = useState(false);
  const [newDefaultLink, setNewDefaultLink] = useState('');
  const [newIncludeNameField, setNewIncludeNameField] = useState(false);
  const [newNamePart, setNewNamePart] = useState<NovoColaboradorNamePart>('full');
  const [newNameFormatted, setNewNameFormatted] = useState(true);
  const [newUserFieldLabel, setNewUserFieldLabel] = useState<NovoColaboradorUserLabel>('usuario');
  const [newUserAutoFillFormat, setNewUserAutoFillFormat] =
    useState<NovoColaboradorUserAutoFillFormat>('none');
  const [newEmailDomain, setNewEmailDomain] = useState('benconsig.com');
  const [newEmailChatComp, setNewEmailChatComp] = useState(false);
  const [addError, setAddError] = useState('');

  const [openConfigIds, setOpenConfigIds] = useState<Record<string, boolean>>({});
  const [configDrafts, setConfigDrafts] = useState<Record<string, ConfigDraft>>({});
  const [configErrors, setConfigErrors] = useState<Record<string, string>>({});

  const [collapsedIds, setCollapsedIds] = useState<Record<string, boolean>>({});
  const [dragArmedItemId, setDragArmedItemId] = useState<string | null>(null);
  const [draggingItemId, setDraggingItemId] = useState<string | null>(null);
  const [dragOverItemId, setDragOverItemId] = useState<string | null>(null);

  const activeCount = items.filter((item) => item.active).length;
  const allCollapsed = items.length > 0 && items.every((item) => Boolean(collapsedIds[item.id]));
  const hasEligibleAutoPasswords =
    userRole === 'admin' && items.some((item) => item.active && item.allowGeneratePassword);

  const recordStructural = (
    nextItems: NovoColaboradorLoginItem[],
    label: string,
    syncCatalog = true
  ) => {
    if (onRecordStructuralChange) {
      onRecordStructuralChange(nextItems, label, syncCatalog);
    } else {
      onItemsChange(nextItems, { syncCatalog });
    }
  };

  const updateItem = (
    itemId: string,
    updater: (current: NovoColaboradorLoginItem) => NovoColaboradorLoginItem,
    syncCatalog = false,
    resyncAutoFill = false
  ) => {
    let next = items.map((item) => (item.id === itemId ? updater(item) : item));
    if (resyncAutoFill && fullName.trim()) {
      next = applyFullNameAutoFillToItems(next, fullName, customAutoFillMap, itemId);
    }
    onItemsChange(next, { syncCatalog });
  };

  const handleOpenAddForm = () => {
    setIsAdding(true);
    setNewSystemName('');
    setNewAllowGen(true);
    setNewHasLink(false);
    setNewDefaultLink('');
    setNewIncludeNameField(false);
    setNewNamePart('full');
    setNewNameFormatted(true);
    setNewUserFieldLabel('usuario');
    setNewUserAutoFillFormat('none');
    setNewEmailDomain('benconsig.com');
    setNewEmailChatComp(false);
    setAddError('');
  };

  const handleConfirmAdd = () => {
    const trimmedName = newSystemName.trim();
    if (!trimmedName) {
      setAddError('Informe o nome do sistema.');
      return;
    }

    const id = createSlugSystemId(
      trimmedName,
      items.map((i) => i.id)
    );
    const trimmedDefaultLink = newHasLink ? newDefaultLink.trim() : '';
    const resolvedDomain =
      newUserAutoFillFormat === 'first.last@domain'
        ? sanitizeEmailDomain(newEmailDomain, 'benconsig.com')
        : '';

    let created: NovoColaboradorLoginItem = {
      id,
      systemName: trimmedName,
      active: true,
      allowGeneratePassword: newAllowGen,
      hasLink: newHasLink,
      defaultLink: trimmedDefaultLink,
      includeNameField: newIncludeNameField,
      namePart: newNamePart,
      nameFormatted: newNameFormatted,
      userFieldLabel: newUserFieldLabel,
      userAutoFillFormat: newUserAutoFillFormat,
      emailDomain: resolvedDomain,
      emailChatLineCompensation: newEmailChatComp,
      login: '',
      password: '',
      link: trimmedDefaultLink,
      ...(newIncludeNameField ? { benhubName: '' } : {}),
    };

    if (fullName.trim()) {
      created = applyFullNameAutoFillToItems([created], fullName, undefined, created.id)[0];
    }

    recordStructural([...items, created], `Sistema "${trimmedName}" adicionado`, true);
    setIsAdding(false);
    setNewSystemName('');
    setNewDefaultLink('');
    setAddError('');
  };

  const handleToggleConfig = (item: NovoColaboradorLoginItem) => {
    const isCurrentlyOpen = Boolean(openConfigIds[item.id]);
    if (isCurrentlyOpen) {
      commitConfigDraft(item);
      setOpenConfigIds((prev) => ({ ...prev, [item.id]: false }));
      return;
    }

    setConfigDrafts((prev) => ({
      ...prev,
      [item.id]: {
        systemName: item.systemName,
        defaultLink: item.defaultLink,
        emailDomain: item.emailDomain || 'benconsig.com',
      },
    }));
    setConfigErrors((prev) => ({ ...prev, [item.id]: '' }));
    setOpenConfigIds((prev) => ({ ...prev, [item.id]: true }));
  };

  const commitConfigDraft = (item: NovoColaboradorLoginItem) => {
    const draft = configDrafts[item.id];
    if (!draft) return;

    const trimmedName = draft.systemName.trim();
    if (!trimmedName) {
      setConfigErrors((prev) => ({
        ...prev,
        [item.id]: 'O nome do sistema não pode ficar vazio.',
      }));
      return;
    }

    setConfigErrors((prev) => ({ ...prev, [item.id]: '' }));
    const trimmedLink = item.hasLink ? draft.defaultLink.trim() : '';
    const sanitizedDomain =
      item.userAutoFillFormat === 'first.last@domain'
        ? sanitizeEmailDomain(draft.emailDomain, 'benconsig.com')
        : item.emailDomain;

    if (
      trimmedName === item.systemName &&
      trimmedLink === item.defaultLink &&
      sanitizedDomain === item.emailDomain
    ) {
      return;
    }

    setConfigDrafts((prev) => ({
      ...prev,
      [item.id]: {
        ...draft,
        emailDomain: sanitizedDomain || draft.emailDomain,
      },
    }));

    updateItem(
      item.id,
      (current) => {
        const shouldUpdateCurrentLink =
          current.hasLink &&
          (current.link.trim() === '' || current.link === current.defaultLink);
        return {
          ...current,
          systemName: trimmedName,
          defaultLink: current.hasLink ? trimmedLink : '',
          link: shouldUpdateCurrentLink ? trimmedLink : current.link,
          emailDomain:
            current.userAutoFillFormat === 'first.last@domain'
              ? sanitizeEmailDomain(draft.emailDomain, 'benconsig.com')
              : current.emailDomain,
        };
      },
      true,
      sanitizedDomain !== item.emailDomain
    );
  };

  const handleRemoveItem = (item: NovoColaboradorLoginItem) => {
    const next = items.filter((entry) => entry.id !== item.id);
    recordStructural(next, `Sistema "${item.systemName}" removido`, true);
  };

  const handleDuplicateItem = (item: NovoColaboradorLoginItem, index: number) => {
    const copyName = `${item.systemName} (Cópia)`;
    const copyId = createSlugSystemId(
      copyName,
      items.map((i) => i.id)
    );
    const duplicated: NovoColaboradorLoginItem = {
      ...item,
      id: copyId,
      systemName: copyName,
      login: '',
      password: '',
      link: item.hasLink ? item.defaultLink : '',
      ...(item.includeNameField ? { benhubName: '' } : {}),
    };

    const next = [...items];
    next.splice(index + 1, 0, duplicated);
    recordStructural(next, `Sistema "${item.systemName}" duplicado`, true);
  };

  const handleMoveItem = (fromIndex: number, toIndex: number) => {
    if (
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= items.length ||
      toIndex >= items.length ||
      fromIndex === toIndex
    ) {
      return;
    }

    const reordered = [...items];
    const [moved] = reordered.splice(fromIndex, 1);
    reordered.splice(toIndex, 0, moved);
    recordStructural(reordered, 'Ordem dos sistemas alterada', true);
  };

  const handleMoveToTarget = (sourceId: string, targetId: string) => {
    const fromIndex = items.findIndex((i) => i.id === sourceId);
    const toIndex = items.findIndex((i) => i.id === targetId);
    handleMoveItem(fromIndex, toIndex);
  };

  const handleToggleActive = (itemId: string) => {
    updateItem(
      itemId,
      (current) => ({
        ...current,
        active: !current.active,
      }),
      true
    );
  };

  const handleToggleCollapseAll = () => {
    if (allCollapsed) {
      setCollapsedIds({});
      return;
    }
    const next: Record<string, boolean> = {};
    for (const item of items) {
      next[item.id] = true;
    }
    setCollapsedIds(next);
  };

  const previewSampleName = fullName.trim() || 'Carlos Eduardo Souza';
  const previewSampleLabel = fullName.trim()
    ? 'Prévia (nome atual)'
    : 'Prévia (exemplo: Carlos Eduardo Souza)';

  const renderLiveConfigPreview = (cfg: {
    includeNameField: boolean;
    namePart: NovoColaboradorNamePart;
    nameFormatted: boolean;
    userFieldLabel: NovoColaboradorUserLabel;
    userAutoFillFormat: NovoColaboradorUserAutoFillFormat;
    emailDomain: string;
  }) => {
    const labelWord = getUserLabelWord(cfg.userFieldLabel);
    const previewName = cfg.includeNameField
      ? formatCollaboratorNameForCard(previewSampleName, cfg.namePart, cfg.nameFormatted)
      : null;
    const previewUser =
      cfg.userAutoFillFormat !== 'none'
        ? generateUserLoginForCard(
            previewSampleName,
            cfg.userAutoFillFormat,
            sanitizeEmailDomain(cfg.emailDomain, 'benconsig.com')
          )
        : '(preenchimento manual)';

    return (
      <div className="nc-config-preview">
        <span className="nc-config-preview-label">{previewSampleLabel}:</span>
        <span className="nc-config-preview-values">
          {previewName !== null && (
            <>
              <strong>Nome:</strong> &ldquo;{previewName}&rdquo; &middot;{' '}
            </>
          )}
          <strong>{labelWord}:</strong> &ldquo;{previewUser}&rdquo;
        </span>
      </div>
    );
  };

  return (
    <div className="nc-systems-section">
      <div className="nc-systems-header">
        <div className="nc-systems-title-wrap">
          <span className="nc-systems-title">Sistemas e Credenciais de Acesso</span>
          <span className="nc-systems-count-pill">
            {activeCount}/{items.length} ativos
          </span>
          {isSyncingCatalog && (
            <span className="nc-systems-sync-pill">Sincronizando catálogo...</span>
          )}
        </div>

        <div className="nc-toolbar-actions">
          {onUndo && (
            <button
              type="button"
              className="nc-toolbar-btn"
              disabled={!canUndo}
              onClick={onUndo}
              title={
                canUndo && lastHistoryLabel
                  ? `Desfazer: ${lastHistoryLabel} (Ctrl+Z)`
                  : 'Desfazer (Ctrl+Z)'
              }
            >
              <Undo2 size={13} />
              <span>Desfazer</span>
            </button>
          )}

          {onRedo && (
            <button
              type="button"
              className="nc-toolbar-btn"
              disabled={!canRedo}
              onClick={onRedo}
              title={
                canRedo && nextRedoLabel
                  ? `Refazer: ${nextRedoLabel} (Ctrl+Shift+Z)`
                  : 'Refazer (Ctrl+Shift+Z)'
              }
            >
              <Redo2 size={13} />
              <span>Refazer</span>
            </button>
          )}

          {items.length > 0 && (
            <button
              type="button"
              className="nc-toolbar-btn"
              onClick={handleToggleCollapseAll}
              title={allCollapsed ? 'Expandir todos os cards' : 'Recolher todos os cards'}
            >
              {allCollapsed ? <ChevronsUpDown size={13} /> : <ChevronsDownUp size={13} />}
              <span>{allCollapsed ? 'Expandir todos' : 'Recolher todos'}</span>
            </button>
          )}

          {hasEligibleAutoPasswords && onGenerateAllPasswords && (
            <button
              type="button"
              className="nc-toolbar-btn nc-toolbar-btn-accent"
              onClick={onGenerateAllPasswords}
              title="Gerar senhas únicas para todos os sistemas ativos habilitados"
            >
              <Sparkles size={13} />
              <span>Gerar todas as senhas</span>
            </button>
          )}

          {onRestoreDefaultSystems && (
            <button
              type="button"
              className="nc-toolbar-btn"
              onClick={() => {
                setCollapsedIds({});
                setOpenConfigIds({});
                onRestoreDefaultSystems();
              }}
              title="Restaurar os 4 sistemas padrão (reversível via Desfazer)"
            >
              <RotateCcw size={13} />
              <span>Restaurar padrão</span>
            </button>
          )}

          {!isAdding && (
            <button
              type="button"
              className="nc-add-system-btn"
              onClick={handleOpenAddForm}
            >
              <Plus size={14} />
              Adicionar Sistema
            </button>
          )}
        </div>
      </div>

      {showUndoBanner && canUndo && lastHistoryLabel && (
        <div className="nc-undo-banner" role="status">
          <span className="nc-undo-banner-text">{lastHistoryLabel}</span>
          <div className="nc-undo-banner-actions">
            {onUndo && (
              <button type="button" className="nc-undo-banner-btn" onClick={onUndo}>
                <Undo2 size={12} />
                Desfazer (Ctrl+Z)
              </button>
            )}
            {onDismissUndoBanner && (
              <button
                type="button"
                className="nc-undo-banner-close"
                onClick={onDismissUndoBanner}
                aria-label="Fechar aviso"
              >
                <X size={13} />
              </button>
            )}
          </div>
        </div>
      )}

      {isAdding && (
        <div className="nc-add-system-card">
          <div className="nc-add-system-title">Novo Sistema de Acesso</div>
          <div className="nc-add-system-grid">
            <div className="form-group runner-form-group" style={{ marginBottom: 0 }}>
              <label className="form-label" htmlFor="nc-new-system-name">
                Nome do Sistema
              </label>
              <input
                id="nc-new-system-name"
                type="text"
                className="input-field"
                value={newSystemName}
                onChange={(e) => {
                  setNewSystemName(e.target.value);
                  if (addError) setAddError('');
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleConfirmAdd();
                  }
                }}
                placeholder="Ex.: CRM Vendas, Jira, Slack..."
                autoFocus
              />
            </div>

            <div className="nc-config-toggles">
              <label className="nc-toggle-label">
                <input
                  type="checkbox"
                  checked={newAllowGen}
                  onChange={(e) => setNewAllowGen(e.target.checked)}
                />
                <span>Permitir gerar senha (Admin)</span>
              </label>
              <label className="nc-toggle-label">
                <input
                  type="checkbox"
                  checked={newHasLink}
                  onChange={(e) => setNewHasLink(e.target.checked)}
                />
                <span>Incluir campo Link</span>
              </label>
            </div>

            {newHasLink && (
              <div className="form-group runner-form-group" style={{ marginBottom: 0 }}>
                <label className="form-label" htmlFor="nc-new-system-link">
                  Link Padrão
                </label>
                <input
                  id="nc-new-system-link"
                  type="text"
                  className="input-field"
                  value={newDefaultLink}
                  onChange={(e) => setNewDefaultLink(e.target.value)}
                  placeholder="https://sistema.empresa.com.br"
                />
              </div>
            )}

            <div className="nc-config-subsection">
              <div className="nc-config-subsection-title">Nome do Colaborador no Card</div>
              <label className="nc-toggle-label">
                <input
                  type="checkbox"
                  checked={newIncludeNameField}
                  onChange={(e) => setNewIncludeNameField(e.target.checked)}
                />
                <span>Incluir campo Nome do Colaborador</span>
              </label>

              {newIncludeNameField && (
                <div className="nc-config-row-2">
                  <div className="form-group runner-form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label" htmlFor="nc-new-name-part">
                      Parte do nome
                    </label>
                    <select
                      id="nc-new-name-part"
                      className="input-field"
                      value={newNamePart}
                      onChange={(e) => setNewNamePart(e.target.value as NovoColaboradorNamePart)}
                    >
                      <option value="full">Nome completo</option>
                      <option value="first">Somente primeiro nome</option>
                      <option value="last">Somente último nome</option>
                      <option value="first_last">Primeiro e último nome</option>
                    </select>
                  </div>

                  <div className="nc-config-checkbox-cell">
                    <label className="nc-toggle-label">
                      <input
                        type="checkbox"
                        checked={newNameFormatted}
                        onChange={(e) => setNewNameFormatted(e.target.checked)}
                      />
                      <span>Formatar nome (Primeira Letra Maiúscula)</span>
                    </label>
                  </div>
                </div>
              )}
            </div>

            <div className="nc-config-subsection">
              <div className="nc-config-subsection-title">Campo de Usuário / Acesso</div>
              <div className="nc-config-row-2">
                <div className="form-group runner-form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label" htmlFor="nc-new-user-label">
                    Rótulo do campo
                  </label>
                  <select
                    id="nc-new-user-label"
                    className="input-field"
                    value={newUserFieldLabel}
                    onChange={(e) => {
                      const val = e.target.value as NovoColaboradorUserLabel;
                      setNewUserFieldLabel(val);
                      if (val === 'email') setNewEmailChatComp(true);
                    }}
                  >
                    <option value="usuario">Usuário</option>
                    <option value="login">Login</option>
                    <option value="email">E-mail</option>
                  </select>
                </div>

                <div className="form-group runner-form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label" htmlFor="nc-new-user-autofill">
                    Auto-preenchimento do Usuário
                  </label>
                  <select
                    id="nc-new-user-autofill"
                    className="input-field"
                    value={newUserAutoFillFormat}
                    onChange={(e) => {
                      const fmt = e.target.value as NovoColaboradorUserAutoFillFormat;
                      setNewUserAutoFillFormat(fmt);
                      if (fmt === 'first.last@domain') {
                        if (!newEmailDomain.trim()) setNewEmailDomain('benconsig.com');
                        setNewEmailChatComp(true);
                      }
                    }}
                  >
                    <option value="none">Manual (desativado)</option>
                    <option value="first.last@domain">nome.sobrenome@dominio</option>
                    <option value="first.last">nome.sobrenome</option>
                    <option value="FIRST.LAST">NOME.SOBRENOME</option>
                  </select>
                </div>
              </div>

              {newUserAutoFillFormat === 'first.last@domain' && (
                <div className="form-group runner-form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label" htmlFor="nc-new-email-domain">
                    Domínio
                  </label>
                  <input
                    id="nc-new-email-domain"
                    type="text"
                    className="input-field"
                    value={newEmailDomain}
                    onChange={(e) => setNewEmailDomain(e.target.value)}
                    placeholder="benconsig.com"
                  />
                </div>
              )}

              {(newUserAutoFillFormat === 'first.last@domain' ||
                newUserFieldLabel === 'email') && (
                <label className="nc-toggle-label">
                  <input
                    type="checkbox"
                    checked={newEmailChatComp}
                    onChange={(e) => setNewEmailChatComp(e.target.checked)}
                  />
                  <span>Compensar linhas de e-mail no chat (mailto:)</span>
                </label>
              )}
            </div>

            {renderLiveConfigPreview({
              includeNameField: newIncludeNameField,
              namePart: newNamePart,
              nameFormatted: newNameFormatted,
              userFieldLabel: newUserFieldLabel,
              userAutoFillFormat: newUserAutoFillFormat,
              emailDomain: newEmailDomain,
            })}

            {addError && <div className="nc-inline-error">{addError}</div>}

            <div className="nc-add-system-actions">
              <button
                type="button"
                className="btn btn-primary nc-mini-btn"
                onClick={handleConfirmAdd}
              >
                <Check size={14} />
                Adicionar
              </button>
              <button
                type="button"
                className="btn btn-secondary nc-mini-btn"
                onClick={() => setIsAdding(false)}
              >
                <X size={14} />
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {items.length === 0 ? (
        <div className="nc-empty-systems">
          Nenhum sistema cadastrado. Clique em <strong>Adicionar Sistema</strong> para criar um item de login.
        </div>
      ) : (
        <div className="nc-systems-list">
          {items.map((item, index) => {
            const isConfigOpen = Boolean(openConfigIds[item.id]);
            const isCollapsed = Boolean(collapsedIds[item.id]);
            const draft = configDrafts[item.id] ?? {
              systemName: item.systemName,
              defaultLink: item.defaultLink,
              emailDomain: item.emailDomain || 'benconsig.com',
            };
            const hasSavedData = Boolean(
              item.login.trim() || item.password.trim() || item.benhubName?.trim()
            );
            const userLabelWord = getUserLabelWord(item.userFieldLabel);
            const isAutoFillEnabled =
              item.includeNameField || item.userAutoFillFormat !== 'none';
            const hasManualOverride = Boolean(
              customAutoFillMap?.[item.id]?.nome || customAutoFillMap?.[item.id]?.login
            );

            return (
              <div
                key={item.id}
                draggable={dragArmedItemId === item.id}
                onDragStart={(e) => {
                  if (dragArmedItemId !== item.id) {
                    e.preventDefault();
                    return;
                  }
                  setDraggingItemId(item.id);
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', item.id);
                }}
                onDragOver={(e) => {
                  if (!draggingItemId) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (dragOverItemId !== item.id) {
                    setDragOverItemId(item.id);
                  }
                }}
                onDragLeave={() => {
                  if (dragOverItemId === item.id) {
                    setDragOverItemId(null);
                  }
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  const sourceId = draggingItemId || e.dataTransfer.getData('text/plain');
                  setDraggingItemId(null);
                  setDragOverItemId(null);
                  setDragArmedItemId(null);
                  if (!sourceId || sourceId === item.id) return;
                  handleMoveToTarget(sourceId, item.id);
                }}
                onDragEnd={() => {
                  setDraggingItemId(null);
                  setDragOverItemId(null);
                  setDragArmedItemId(null);
                }}
                className={`nc-system-card ${item.active ? 'is-active' : 'is-inactive'}${
                  draggingItemId === item.id ? ' is-dragging' : ''
                }${
                  dragOverItemId === item.id && draggingItemId !== item.id
                    ? ' is-drag-over'
                    : ''
                }`}
              >
                <div className="nc-system-card-header">
                  <div className="nc-system-card-title-group">
                    <span
                      className="nc-drag-handle"
                      onPointerDown={() => setDragArmedItemId(item.id)}
                      onPointerUp={() => setDragArmedItemId(null)}
                      onMouseDown={() => setDragArmedItemId(item.id)}
                      onMouseUp={() => setDragArmedItemId(null)}
                      title="Arrastar para reordenar"
                      aria-label={`Arrastar ${item.systemName}`}
                    >
                      <GripVertical size={14} />
                    </span>

                    <div className="nc-order-btns">
                      <button
                        type="button"
                        className="nc-order-btn"
                        disabled={index === 0}
                        onClick={() => handleMoveItem(index, index - 1)}
                        title="Mover para cima"
                        aria-label={`Mover ${item.systemName} para cima`}
                      >
                        <ChevronUp size={12} />
                      </button>
                      <button
                        type="button"
                        className="nc-order-btn"
                        disabled={index === items.length - 1}
                        onClick={() => handleMoveItem(index, index + 1)}
                        title="Mover para baixo"
                        aria-label={`Mover ${item.systemName} para baixo`}
                      >
                        <ChevronDown size={12} />
                      </button>
                    </div>

                    <button
                      type="button"
                      className="nc-card-collapse-btn"
                      onClick={() =>
                        setCollapsedIds((prev) => ({ ...prev, [item.id]: !isCollapsed }))
                      }
                      title={isCollapsed ? 'Expandir card' : 'Recolher card'}
                      aria-label={
                        isCollapsed
                          ? `Expandir ${item.systemName}`
                          : `Recolher ${item.systemName}`
                      }
                    >
                      {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                    </button>

                    <span
                      className={`nc-status-badge ${item.active ? 'active' : 'inactive'}`}
                    >
                      {item.active ? 'Ativo' : 'Desativado'}
                    </span>
                    <strong className="nc-system-name">{item.systemName}</strong>
                    {isCollapsed && (
                      <span
                        className={`nc-collapsed-fill-pill ${
                          hasSavedData ? 'filled' : 'empty'
                        }`}
                      >
                        {hasSavedData ? 'Preenchido' : 'Vazio'}
                      </span>
                    )}
                    {!item.active && hasSavedData && (
                      <span
                        className="nc-preserved-pill"
                        title="Os dados digitados foram preservados e serão restaurados ao reativar"
                      >
                        Dados preservados
                      </span>
                    )}
                  </div>

                  <div className="nc-system-card-actions">
                    <button
                      type="button"
                      className="nc-icon-action-btn"
                      onClick={() => handleDuplicateItem(item, index)}
                      title={`Duplicar ${item.systemName}`}
                      aria-label={`Duplicar ${item.systemName}`}
                    >
                      <CopyPlus size={13} />
                    </button>

                    <button
                      type="button"
                      className={`nc-icon-action-btn ${item.active ? 'deactivate' : 'activate'}`}
                      onClick={() => handleToggleActive(item.id)}
                      title={
                        item.active
                          ? 'Desativar sistema (oculta da prévia e do texto mantendo os dados)'
                          : 'Reativar sistema'
                      }
                    >
                      {item.active ? <PowerOff size={13} /> : <Power size={13} />}
                      <span>{item.active ? 'Desativar' : 'Reativar'}</span>
                    </button>

                    <button
                      type="button"
                      className={`nc-icon-action-btn config ${isConfigOpen ? 'open' : ''}`}
                      onClick={() => handleToggleConfig(item)}
                      title="Configurar nome, usuário, geração de senha e link padrão"
                    >
                      <Settings2 size={13} />
                      <span>Configurar</span>
                    </button>

                    <button
                      type="button"
                      className="nc-icon-action-btn danger"
                      onClick={() => handleRemoveItem(item)}
                      title={`Remover ${item.systemName}`}
                      aria-label={`Remover ${item.systemName}`}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>

                {!isCollapsed && isConfigOpen && (
                  <div className="nc-system-config-panel">
                    <div className="form-group runner-form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label" htmlFor={`nc-cfg-name-${item.id}`}>
                        Nome do Sistema
                      </label>
                      <input
                        id={`nc-cfg-name-${item.id}`}
                        type="text"
                        className="input-field"
                        value={draft.systemName}
                        onChange={(e) => {
                          const val = e.target.value;
                          setConfigDrafts((prev) => ({
                            ...prev,
                            [item.id]: { ...draft, systemName: val },
                          }));
                          if (val.trim()) {
                            setConfigErrors((prev) => ({ ...prev, [item.id]: '' }));
                          }
                        }}
                        onBlur={() => commitConfigDraft(item)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            commitConfigDraft(item);
                          }
                        }}
                        placeholder="Nome do sistema..."
                      />
                    </div>

                    <div className="nc-config-toggles">
                      <label className="nc-toggle-label">
                        <input
                          type="checkbox"
                          checked={item.allowGeneratePassword}
                          onChange={(e) =>
                            updateItem(
                              item.id,
                              (current) => ({
                                ...current,
                                allowGeneratePassword: e.target.checked,
                              }),
                              true
                            )
                          }
                        />
                        <span>Permitir gerar senha (Admin)</span>
                      </label>

                      <label className="nc-toggle-label">
                        <input
                          type="checkbox"
                          checked={item.hasLink}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            updateItem(
                              item.id,
                              (current) => ({
                                ...current,
                                hasLink: checked,
                                defaultLink: checked ? current.defaultLink : '',
                                link: checked ? current.link || current.defaultLink : '',
                              }),
                              true
                            );
                          }}
                        />
                        <span>Incluir campo Link</span>
                      </label>
                    </div>

                    {item.hasLink && (
                      <div className="form-group runner-form-group" style={{ marginBottom: 0 }}>
                        <label className="form-label" htmlFor={`nc-cfg-link-${item.id}`}>
                          Link Padrão
                        </label>
                        <input
                          id={`nc-cfg-link-${item.id}`}
                          type="text"
                          className="input-field"
                          value={draft.defaultLink}
                          onChange={(e) => {
                            const val = e.target.value;
                            setConfigDrafts((prev) => ({
                              ...prev,
                              [item.id]: { ...draft, defaultLink: val },
                            }));
                          }}
                          onBlur={() => commitConfigDraft(item)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              commitConfigDraft(item);
                            }
                          }}
                          placeholder="https://..."
                        />
                      </div>
                    )}

                    <div className="nc-config-subsection">
                      <div className="nc-config-subsection-title">
                        Nome do Colaborador no Card
                      </div>
                      <label className="nc-toggle-label">
                        <input
                          type="checkbox"
                          checked={item.includeNameField}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            updateItem(
                              item.id,
                              (current) => ({
                                ...current,
                                includeNameField: checked,
                                benhubName: checked ? current.benhubName ?? '' : '',
                              }),
                              true,
                              checked
                            );
                          }}
                        />
                        <span>Incluir campo Nome do Colaborador</span>
                      </label>

                      {item.includeNameField && (
                        <div className="nc-config-row-2">
                          <div className="form-group runner-form-group" style={{ marginBottom: 0 }}>
                            <label className="form-label" htmlFor={`nc-cfg-name-part-${item.id}`}>
                              Parte do nome
                            </label>
                            <select
                              id={`nc-cfg-name-part-${item.id}`}
                              className="input-field"
                              value={item.namePart}
                              onChange={(e) => {
                                const part = e.target.value as NovoColaboradorNamePart;
                                updateItem(
                                  item.id,
                                  (current) => ({ ...current, namePart: part }),
                                  true,
                                  true
                                );
                              }}
                            >
                              <option value="full">Nome completo</option>
                              <option value="first">Somente primeiro nome</option>
                              <option value="last">Somente último nome</option>
                              <option value="first_last">Primeiro e último nome</option>
                            </select>
                          </div>

                          <div className="nc-config-checkbox-cell">
                            <label className="nc-toggle-label">
                              <input
                                type="checkbox"
                                checked={item.nameFormatted}
                                onChange={(e) => {
                                  const checked = e.target.checked;
                                  updateItem(
                                    item.id,
                                    (current) => ({ ...current, nameFormatted: checked }),
                                    true,
                                    true
                                  );
                                }}
                              />
                              <span>Formatar nome (Primeira Letra Maiúscula)</span>
                            </label>
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="nc-config-subsection">
                      <div className="nc-config-subsection-title">
                        Campo de Usuário / Acesso
                      </div>
                      <div className="nc-config-row-2">
                        <div className="form-group runner-form-group" style={{ marginBottom: 0 }}>
                          <label className="form-label" htmlFor={`nc-cfg-user-label-${item.id}`}>
                            Rótulo do campo
                          </label>
                          <select
                            id={`nc-cfg-user-label-${item.id}`}
                            className="input-field"
                            value={item.userFieldLabel}
                            onChange={(e) => {
                              const label = e.target.value as NovoColaboradorUserLabel;
                              updateItem(
                                item.id,
                                (current) => ({
                                  ...current,
                                  userFieldLabel: label,
                                  emailChatLineCompensation:
                                    label === 'email'
                                      ? true
                                      : current.emailChatLineCompensation,
                                }),
                                true
                              );
                            }}
                          >
                            <option value="usuario">Usuário</option>
                            <option value="login">Login</option>
                            <option value="email">E-mail</option>
                          </select>
                        </div>

                        <div className="form-group runner-form-group" style={{ marginBottom: 0 }}>
                          <label className="form-label" htmlFor={`nc-cfg-user-autofill-${item.id}`}>
                            Auto-preenchimento do Usuário
                          </label>
                          <select
                            id={`nc-cfg-user-autofill-${item.id}`}
                            className="input-field"
                            value={item.userAutoFillFormat}
                            onChange={(e) => {
                              const fmt = e.target.value as NovoColaboradorUserAutoFillFormat;
                              if (fmt === 'first.last@domain' && !draft.emailDomain.trim()) {
                                setConfigDrafts((prev) => ({
                                  ...prev,
                                  [item.id]: { ...draft, emailDomain: 'benconsig.com' },
                                }));
                              }
                              updateItem(
                                item.id,
                                (current) => ({
                                  ...current,
                                  userAutoFillFormat: fmt,
                                  emailDomain:
                                    fmt === 'first.last@domain'
                                      ? sanitizeEmailDomain(
                                          draft.emailDomain || current.emailDomain,
                                          'benconsig.com'
                                        )
                                      : current.emailDomain,
                                  emailChatLineCompensation:
                                    fmt === 'first.last@domain'
                                      ? true
                                      : current.emailChatLineCompensation,
                                }),
                                true,
                                fmt !== 'none'
                              );
                            }}
                          >
                            <option value="none">Manual (desativado)</option>
                            <option value="first.last@domain">nome.sobrenome@dominio</option>
                            <option value="first.last">nome.sobrenome</option>
                            <option value="FIRST.LAST">NOME.SOBRENOME</option>
                          </select>
                        </div>
                      </div>

                      {item.userAutoFillFormat === 'first.last@domain' && (
                        <div className="form-group runner-form-group" style={{ marginBottom: 0 }}>
                          <label className="form-label" htmlFor={`nc-cfg-domain-${item.id}`}>
                            Domínio
                          </label>
                          <input
                            id={`nc-cfg-domain-${item.id}`}
                            type="text"
                            className="input-field"
                            value={draft.emailDomain}
                            onChange={(e) => {
                              const val = e.target.value;
                              setConfigDrafts((prev) => ({
                                ...prev,
                                [item.id]: { ...draft, emailDomain: val },
                              }));
                            }}
                            onBlur={() => commitConfigDraft(item)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                commitConfigDraft(item);
                              }
                            }}
                            placeholder="benconsig.com"
                          />
                        </div>
                      )}

                      {(item.userAutoFillFormat === 'first.last@domain' ||
                        item.userFieldLabel === 'email') && (
                        <label className="nc-toggle-label">
                          <input
                            type="checkbox"
                            checked={item.emailChatLineCompensation}
                            onChange={(e) =>
                              updateItem(
                                item.id,
                                (current) => ({
                                  ...current,
                                  emailChatLineCompensation: e.target.checked,
                                }),
                                true
                              )
                            }
                          />
                          <span>Compensar linhas de e-mail no chat (mailto:)</span>
                        </label>
                      )}
                    </div>

                    {renderLiveConfigPreview({
                      includeNameField: item.includeNameField,
                      namePart: item.namePart,
                      nameFormatted: item.nameFormatted,
                      userFieldLabel: item.userFieldLabel,
                      userAutoFillFormat: item.userAutoFillFormat,
                      emailDomain: draft.emailDomain || item.emailDomain || 'benconsig.com',
                    })}

                    {configErrors[item.id] && (
                      <div className="nc-inline-error">{configErrors[item.id]}</div>
                    )}

                    <div className="nc-config-footer">
                      <button
                        type="button"
                        className="btn btn-secondary nc-mini-btn"
                        onClick={() => handleToggleConfig(item)}
                      >
                        <Check size={13} />
                        Concluir
                      </button>
                    </div>
                  </div>
                )}

                {!isCollapsed && item.active && (
                  <div className="nc-system-card-fields">
                    {isAutoFillEnabled && hasManualOverride && onResyncItemAutoFill && (
                      <div className="nc-resync-row">
                        <span className="nc-resync-hint">
                          Preenchimento editado manualmente
                        </span>
                        <button
                          type="button"
                          className="nc-resync-btn"
                          onClick={() => onResyncItemAutoFill(item.id)}
                          title="Recalcular Nome e Usuário automaticamente a partir do Nome Completo"
                        >
                          <RefreshCw size={12} />
                          Ressincronizar
                        </button>
                      </div>
                    )}

                    {item.includeNameField && (
                      <div className="form-group runner-form-group">
                        <label className="form-label" htmlFor={`nc-benhub-nome-${item.id}`}>
                          Nome {item.systemName}
                        </label>
                        <input
                          id={`nc-benhub-nome-${item.id}`}
                          type="text"
                          className="input-field"
                          value={item.benhubName ?? ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateItem(
                              item.id,
                              (current) => ({ ...current, benhubName: val }),
                              false
                            );
                            onManualFieldEdit?.(item.id, 'nome', val);
                          }}
                          placeholder={`Nome formatado em ${item.systemName}...`}
                        />
                      </div>
                    )}

                    <div className="form-group runner-form-group">
                      <label className="form-label" htmlFor={`nc-login-${item.id}`}>
                        {userLabelWord} {item.systemName}
                      </label>
                      <input
                        id={`nc-login-${item.id}`}
                        type="text"
                        className="input-field"
                        value={item.login}
                        onChange={(e) => {
                          const val = e.target.value;
                          updateItem(
                            item.id,
                            (current) => ({ ...current, login: val }),
                            false
                          );
                          if (item.userAutoFillFormat !== 'none') {
                            onManualFieldEdit?.(item.id, 'login', val);
                          }
                        }}
                        placeholder={getUserPlaceholder(item)}
                      />
                    </div>

                    <div className="form-group runner-form-group">
                      <label className="form-label" htmlFor={`nc-senha-${item.id}`}>
                        Senha {item.systemName}
                      </label>
                      <div
                        className="password-input-wrapper"
                        style={{ display: 'flex', alignItems: 'center', gap: '8px' }}
                      >
                        <input
                          id={`nc-senha-${item.id}`}
                          type="text"
                          className="input-field"
                          style={{ flex: 1, minWidth: 0 }}
                          value={item.password}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateItem(
                              item.id,
                              (current) => ({ ...current, password: val }),
                              false
                            );
                          }}
                          placeholder={`Informe a senha ${item.systemName}...`}
                        />

                        {userRole === 'admin' && item.allowGeneratePassword && (
                          <button
                            type="button"
                            className="btn btn-secondary senha-gerar-btn"
                            onClick={() => onGeneratePassword(item.id)}
                            title="Gerar uma senha nova e aleatória pela regra (a partir do Nome Completo)"
                          >
                            <KeyRound size={14} />
                            Gerar
                          </button>
                        )}
                      </div>
                    </div>

                    {item.hasLink && (
                      <div className="form-group runner-form-group">
                        <label className="form-label" htmlFor={`nc-link-${item.id}`}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                            <Link2 size={13} />
                            Link {item.systemName}
                          </span>
                        </label>
                        <input
                          id={`nc-link-${item.id}`}
                          type="text"
                          className="input-field"
                          value={item.link}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateItem(
                              item.id,
                              (current) => ({ ...current, link: val }),
                              false
                            );
                          }}
                          placeholder={item.defaultLink || 'https://...'}
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
