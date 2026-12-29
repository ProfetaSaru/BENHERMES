import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronRight,
  FileText,
  Folder,
  FolderOpen,
  Link2,
  Loader2,
  Search,
  ShieldAlert,
  StickyNote,
  X,
} from 'lucide-react';
import type { AuthUser } from '../../types/auth';
import {
  buildResourceLinkKey,
  type CatalogFileItem,
  type CatalogFolderItem,
  type CatalogNoteItem,
  type PendingResourceLinkDraft,
  type ResourceLinksCatalogResponse,
} from '../../types/resourceLinks';
import { fetchResourceLinksCatalog } from '../../utils/resourceLinksApi';

export interface ResourceLinkPickerModalProps {
  isOpen: boolean;
  currentUser: AuthUser;
  existingKeys: Set<string>;
  onSelect: (item: PendingResourceLinkDraft) => Promise<void> | void;
  onClose: () => void;
}

type PickerTab = 'notes' | 'files';

function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

export const ResourceLinkPickerModal: React.FC<ResourceLinkPickerModalProps> = ({
  isOpen,
  currentUser,
  existingKeys,
  onSelect,
  onClose,
}) => {
  const isOperator = currentUser.role === 'operador';
  const [activeTab, setActiveTab] = useState<PickerTab>('notes');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);

  const [catalog, setCatalog] = useState<ResourceLinksCatalogResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submittingKey, setSubmittingKey] = useState<string | null>(null);

  useEffect(() => {
    if (isOperator && activeTab !== 'notes') {
      setActiveTab('notes');
    }
  }, [isOperator, activeTab]);

  useEffect(() => {
    if (!isOpen) return;
    setSearchInput('');
    setDebouncedSearch('');
    setCurrentFolderId(null);
    setErrorMsg(null);
    setSubmittingKey(null);
    if (isOperator) {
      setActiveTab('notes');
    }
  }, [isOpen, isOperator]);

  useEffect(() => {
    if (!isOpen) return;
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [isOpen, searchInput]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const loadCatalog = useCallback(async () => {
    if (!isOpen) return;
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const effectiveTab: PickerTab = isOperator ? 'notes' : activeTab;
      const response = await fetchResourceLinksCatalog({
        type: effectiveTab === 'notes' ? 'note' : 'all',
        search: debouncedSearch || undefined,
        folderId: effectiveTab === 'files' ? currentFolderId : null,
      });
      setCatalog(response);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Não foi possível carregar o catálogo de referências.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [isOpen, isOperator, activeTab, debouncedSearch, currentFolderId]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  if (!isOpen) {
    return null;
  }

  const effectiveTab: PickerTab = isOperator ? 'notes' : activeTab;

  const handleBackdropClick = (event: React.MouseEvent<HTMLDivElement>) => {
    event.stopPropagation();
    if (event.target === event.currentTarget) {
      onClose();
    }
  };

  const handlePickItem = async (item: PendingResourceLinkDraft) => {
    const key = buildResourceLinkKey(item.resourceType, item.resourceId);
    if (existingKeys.has(key) || submittingKey) return;

    setSubmittingKey(key);
    setErrorMsg(null);
    try {
      await onSelect(item);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao vincular referência.');
    } finally {
      setSubmittingKey(null);
    }
  };

  const handleSelectNote = (note: CatalogNoteItem) => {
    void handlePickItem({
      resourceType: 'note',
      resourceId: note.id,
      title: note.title,
      category: note.category,
      color: note.color,
      subtitle: note.authorName,
    });
  };

  const handleSelectFolder = (folder: CatalogFolderItem) => {
    void handlePickItem({
      resourceType: 'folder',
      resourceId: folder.id,
      title: folder.name,
      subtitle: folder.authorName,
      folderId: folder.id,
    });
  };

  const handleSelectFile = (file: CatalogFileItem) => {
    void handlePickItem({
      resourceType: 'file',
      resourceId: file.id,
      title: file.name || file.originalName,
      subtitle: file.authorName,
      mimeType: file.mimeType,
      sizeBytes: file.sizeBytes,
      folderId: file.folderId,
    });
  };

  const notes = catalog?.notes ?? [];
  const folders = catalog?.folders ?? [];
  const files = catalog?.files ?? [];
  const currentFolder = catalog?.currentFolder ?? null;
  const breadcrumbs = catalog?.breadcrumbs ?? [];
  const currentFolderKey = currentFolder
    ? buildResourceLinkKey('folder', currentFolder.id)
    : null;
  const isCurrentFolderLinked = currentFolderKey ? existingKeys.has(currentFolderKey) : false;

  return (
    <div
      className="rl-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="rl-picker-title"
      onClick={handleBackdropClick}
    >
      <div className="rl-modal-card" tabIndex={-1} onClick={(e) => e.stopPropagation()}>
        <div className="rl-modal-header">
          <div className="rl-modal-title-group">
            <Link2 size={18} />
            <h2 id="rl-picker-title" className="rl-modal-title">
              Vincular referência
            </h2>
          </div>
          <button
            type="button"
            className="rl-modal-close"
            aria-label="Fechar seletor"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>

        <div className="rl-modal-body">
          <div className="rl-tabs" role="tablist" aria-label="Tipos de referência">
            <button
              type="button"
              role="tab"
              aria-selected={effectiveTab === 'notes'}
              className={`rl-tab ${effectiveTab === 'notes' ? 'rl-tab-active' : ''}`}
              onClick={() => setActiveTab('notes')}
            >
              <StickyNote size={15} />
              Anotações
            </button>

            {!isOperator && (
              <button
                type="button"
                role="tab"
                aria-selected={effectiveTab === 'files'}
                className={`rl-tab ${effectiveTab === 'files' ? 'rl-tab-active' : ''}`}
                onClick={() => setActiveTab('files')}
              >
                <FolderOpen size={15} />
                Arquivos &amp; Pastas
              </button>
            )}
          </div>

          <div className="rl-search-row">
            <div className="rl-search-box">
              <Search size={15} className="rl-search-icon" />
              <input
                type="search"
                className="rl-search-input"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                  }
                }}
                placeholder={
                  effectiveTab === 'notes'
                    ? 'Buscar anotações por título ou conteúdo...'
                    : 'Buscar arquivos e pastas...'
                }
                aria-label="Buscar referências"
              />
            </div>
          </div>

          {effectiveTab === 'files' && !isOperator && (
            <div className="rl-breadcrumbs">
              <div className="rl-breadcrumb-trail">
                {breadcrumbs.length === 0 ? (
                  <button
                    type="button"
                    className={`rl-breadcrumb-btn ${!currentFolder ? 'rl-breadcrumb-current' : ''}`}
                    onClick={() => setCurrentFolderId(null)}
                  >
                    Início
                  </button>
                ) : (
                  <>
                    {breadcrumbs[0]?.id !== null && (
                      <button
                        type="button"
                        className="rl-breadcrumb-btn"
                        onClick={() => setCurrentFolderId(null)}
                      >
                        Início
                      </button>
                    )}
                    {breadcrumbs.map((crumb, index) => {
                      const isLast = index === breadcrumbs.length - 1;
                      const showSep = index > 0 || breadcrumbs[0]?.id !== null;
                      return (
                        <React.Fragment key={crumb.id ?? `root-${index}`}>
                          {showSep && <ChevronRight size={14} className="rl-breadcrumb-sep" />}
                          <button
                            type="button"
                            className={`rl-breadcrumb-btn ${isLast ? 'rl-breadcrumb-current' : ''}`}
                            onClick={() => setCurrentFolderId(crumb.id)}
                          >
                            {crumb.name}
                          </button>
                        </React.Fragment>
                      );
                    })}
                  </>
                )}
              </div>

              {currentFolder && (
                <button
                  type="button"
                  className="rl-btn rl-btn-primary"
                  disabled={
                    isCurrentFolderLinked ||
                    submittingKey === currentFolderKey
                  }
                  onClick={() => handleSelectFolder(currentFolder)}
                >
                  {isCurrentFolderLinked ? (
                    <>
                      <Check size={14} />
                      Já vinculado
                    </>
                  ) : (
                    <>
                      <Folder size={14} />
                      Vincular esta pasta
                    </>
                  )}
                </button>
              )}
            </div>
          )}

          {errorMsg && (
            <div className="rl-error-banner" role="alert">
              <AlertCircle size={16} />
              <span>{errorMsg}</span>
            </div>
          )}

          {isLoading ? (
            <div className="rl-state-box">
              <Loader2 size={22} className="rl-spin" />
              <span>Carregando catálogo...</span>
            </div>
          ) : effectiveTab === 'notes' ? (
            notes.length === 0 ? (
              <div className="rl-state-box">
                <StickyNote size={22} />
                <span>Nenhuma anotação disponível encontrada.</span>
              </div>
            ) : (
              <div className="rl-catalog-list">
                {notes.map((note) => {
                  const key = buildResourceLinkKey('note', note.id);
                  const isLinked = existingKeys.has(key);
                  const isSubmitting = submittingKey === key;

                  return (
                    <div key={note.id} className="rl-catalog-item">
                      <div className="rl-catalog-item-main">
                        <StickyNote size={18} />
                        <div className="rl-catalog-item-info">
                          <span className="rl-catalog-item-title">{note.title}</span>
                          <div className="rl-catalog-item-meta">
                            {note.category && <span className="rl-badge">{note.category}</span>}
                            <span>Por {note.authorName}</span>
                          </div>
                        </div>
                      </div>

                      {isLinked ? (
                        <span className="rl-badge rl-badge-linked" aria-disabled="true">
                          <Check size={13} />
                          Já vinculado
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="rl-btn"
                          disabled={Boolean(submittingKey)}
                          onClick={() => handleSelectNote(note)}
                        >
                          {isSubmitting ? 'Vinculando...' : 'Vincular'}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )
          ) : folders.length === 0 && files.length === 0 ? (
            <div className="rl-state-box">
              <FolderOpen size={22} />
              <span>Nenhum arquivo ou pasta encontrado nesta visualização.</span>
            </div>
          ) : (
            <div className="rl-catalog-list">
              {folders.map((folder) => {
                const key = buildResourceLinkKey('folder', folder.id);
                const isLinked = existingKeys.has(key);
                const isSubmitting = submittingKey === key;

                return (
                  <div key={folder.id} className="rl-catalog-item">
                    <button
                      type="button"
                      className="rl-catalog-item-nav"
                      onClick={() => setCurrentFolderId(folder.id)}
                      title={`Abrir pasta ${folder.name}`}
                    >
                      {folder.isQuarantine ? (
                        <ShieldAlert size={18} className="rl-quarantine-icon" />
                      ) : (
                        <Folder size={18} />
                      )}
                      <div className="rl-catalog-item-info">
                        <span className="rl-catalog-item-title">{folder.name}</span>
                        <div className="rl-catalog-item-meta">
                          <span className="rl-badge">Pasta</span>
                          {folder.isQuarantine && (
                            <span className="rl-badge rl-badge-quarantine">
                              <ShieldAlert size={11} />
                              Quarentena
                            </span>
                          )}
                          <span>Por {folder.authorName}</span>
                        </div>
                      </div>
                    </button>

                    {isLinked ? (
                      <span className="rl-badge rl-badge-linked" aria-disabled="true">
                        <Check size={13} />
                        Já vinculado
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="rl-btn"
                        disabled={Boolean(submittingKey)}
                        onClick={() => handleSelectFolder(folder)}
                      >
                        {isSubmitting ? 'Vinculando...' : 'Vincular'}
                      </button>
                    )}
                  </div>
                );
              })}

              {files.map((file) => {
                const key = buildResourceLinkKey('file', file.id);
                const isLinked = existingKeys.has(key);
                const isSubmitting = submittingKey === key;

                return (
                  <div key={file.id} className="rl-catalog-item">
                    <div className="rl-catalog-item-main">
                      {file.isQuarantined ? (
                        <ShieldAlert size={18} className="rl-quarantine-icon" />
                      ) : (
                        <FileText size={18} />
                      )}
                      <div className="rl-catalog-item-info">
                        <span className="rl-catalog-item-title">
                          {file.name || file.originalName}
                        </span>
                        <div className="rl-catalog-item-meta">
                          <span className="rl-badge">{formatBytesCompact(file.sizeBytes)}</span>
                          {file.isQuarantined && (
                            <span className="rl-badge rl-badge-quarantine">
                              <ShieldAlert size={11} />
                              Quarentena
                            </span>
                          )}
                          <span>Por {file.authorName}</span>
                        </div>
                      </div>
                    </div>

                    {isLinked ? (
                      <span className="rl-badge rl-badge-linked" aria-disabled="true">
                        <Check size={13} />
                        Já vinculado
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="rl-btn"
                        disabled={Boolean(submittingKey)}
                        onClick={() => handleSelectFile(file)}
                      >
                        {isSubmitting ? 'Vinculando...' : 'Vincular'}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="rl-modal-footer">
          <button type="button" className="rl-btn" onClick={onClose}>
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
};
