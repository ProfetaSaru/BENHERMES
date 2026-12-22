import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Folder,
  FolderOpen,
  Loader2,
  StickyNote,
  X,
} from 'lucide-react';
import { ROLE_LABELS, type UserRole } from '../../types/auth';
import { NOTE_COLORS, type NoteColor } from '../../types/notes';
import type {
  OnOpenResourceOrigin,
  ResourceLinkFilePreview,
  ResourceLinkPreviewResponse,
  ResourceLinkSummary,
} from '../../types/resourceLinks';
import type { NotificationType } from '../../types/task';
import {
  downloadResourceLinkFile,
  fetchResourceLinkFileBlob,
  fetchResourceLinkPreview,
} from '../../utils/resourceLinksApi';

export interface ResourceLinkPreviewModalProps {
  isOpen: boolean;
  link: ResourceLinkSummary | null;
  onClose: () => void;
  onOpenOrigin?: OnOpenResourceOrigin;
  onNotify?: (message: string, type?: NotificationType) => void;
}

const TEXT_PREVIEW_MAX_BYTES = 512 * 1024;

function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

async function copyTextWithFallback(text: string): Promise<boolean> {
  if (!text) return false;

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback for non-HTTPS contexts
    }
  }

  if (typeof document === 'undefined') return false;

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.top = '-9999px';
  textarea.style.left = '-9999px';
  textarea.style.opacity = '0';

  document.body.appendChild(textarea);
  try {
    textarea.focus();
    textarea.select();
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    document.body.removeChild(textarea);
  }
}

export const ResourceLinkPreviewModal: React.FC<ResourceLinkPreviewModalProps> = ({
  isOpen,
  link,
  onClose,
  onOpenOrigin,
  onNotify,
}) => {
  const [preview, setPreview] = useState<ResourceLinkPreviewResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [subFolderId, setSubFolderId] = useState<string | null>(null);
  const [activeFolderFile, setActiveFolderFile] = useState<ResourceLinkFilePreview | null>(null);

  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [textPreview, setTextPreview] = useState<string | null>(null);
  const [textTruncated, setTextTruncated] = useState(false);
  const [isLoadingMedia, setIsLoadingMedia] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);

  const [isDownloading, setIsDownloading] = useState(false);
  const [copiedNote, setCopiedNote] = useState(false);

  const revokeCurrentBlobUrl = useCallback(() => {
    setBlobUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
  }, []);

  useEffect(() => {
    if (!isOpen || !link) {
      setPreview(null);
      setErrorMsg(null);
      setSubFolderId(null);
      setActiveFolderFile(null);
      setTextPreview(null);
      setTextTruncated(false);
      setMediaError(null);
      setCopiedNote(false);
      revokeCurrentBlobUrl();
      return;
    }

    setSubFolderId(null);
    setActiveFolderFile(null);
    setCopiedNote(false);
  }, [isOpen, link?.id, revokeCurrentBlobUrl]);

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

  useEffect(() => {
    if (!isOpen || !link) return;

    let cancelled = false;
    setIsLoading(true);
    setErrorMsg(null);
    setActiveFolderFile(null);

    fetchResourceLinkPreview(link.id, subFolderId)
      .then((res) => {
        if (cancelled) return;
        setPreview(res);
      })
      .catch((err) => {
        if (cancelled) return;
        setErrorMsg(
          err instanceof Error ? err.message : 'Não foi possível carregar a visualização.'
        );
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, link?.id, subFolderId]);

  const displayedFile: ResourceLinkFilePreview | null =
    activeFolderFile ?? preview?.file ?? null;

  useEffect(() => {
    revokeCurrentBlobUrl();
    setTextPreview(null);
    setTextTruncated(false);
    setMediaError(null);

    if (!isOpen || !link || !displayedFile || !displayedFile.previewable || !displayedFile.previewType) {
      setIsLoadingMedia(false);
      return;
    }

    let cancelled = false;
    let createdUrl: string | null = null;
    setIsLoadingMedia(true);

    const fileIdParam =
      link.resourceType === 'folder' ? displayedFile.id : undefined;

    fetchResourceLinkFileBlob(link.id, 'view', fileIdParam)
      .then(async ({ blob, contentType }) => {
        if (cancelled) return;

        if (displayedFile.previewType === 'text') {
          const isOverLimit = blob.size > TEXT_PREVIEW_MAX_BYTES;
          const sliced = isOverLimit ? blob.slice(0, TEXT_PREVIEW_MAX_BYTES) : blob;
          const decoded = await sliced.text();
          if (cancelled) return;
          setTextPreview(decoded);
          setTextTruncated(isOverLimit);
          return;
        }

        let safeBlob = blob;
        if (displayedFile.previewType === 'pdf') {
          const mimeEssence = (contentType || blob.type || '')
            .split(';')[0]
            .trim()
            .toLowerCase();
          if (mimeEssence !== 'application/pdf' && mimeEssence !== 'application/octet-stream') {
            throw new Error('Pré-visualização bloqueada: tipo incompatível com PDF.');
          }
          safeBlob = new Blob([blob], { type: 'application/pdf' });
        }

        createdUrl = URL.createObjectURL(safeBlob);
        if (cancelled) {
          URL.revokeObjectURL(createdUrl);
          return;
        }
        setBlobUrl(createdUrl);
      })
      .catch((err) => {
        if (cancelled) return;
        setMediaError(
          err instanceof Error ? err.message : 'Erro ao carregar visualização do arquivo.'
        );
      })
      .finally(() => {
        if (!cancelled) setIsLoadingMedia(false);
      });

    return () => {
      cancelled = true;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [isOpen, link?.id, link?.resourceType, displayedFile?.id, displayedFile?.previewable, displayedFile?.previewType, revokeCurrentBlobUrl]);

  if (!isOpen || !link) {
    return null;
  }

  const canOpenInOrigin = Boolean(
    (preview ? preview.canOpenInOriginTab : link.canOpenInOriginTab) && onOpenOrigin
  );

  const handleBackdropClick = (event: React.MouseEvent<HTMLDivElement>) => {
    event.stopPropagation();
    if (event.target === event.currentTarget) {
      onClose();
    }
  };

  const handleOpenOriginClick = () => {
    if (!onOpenOrigin) return;
    onOpenOrigin({
      resourceType: link.resourceType,
      resourceId: link.resourceId,
      folderId:
        link.resourceType === 'folder'
          ? subFolderId || link.resourceId
          : link.folderId ?? null,
    });
    onClose();
  };

  const handleCopyNote = async () => {
    const content = preview?.note?.content;
    if (!content) return;
    const ok = await copyTextWithFallback(content);
    if (ok) {
      setCopiedNote(true);
      onNotify?.('Conteúdo da anotação copiado!', 'success');
      window.setTimeout(() => setCopiedNote(false), 2000);
    } else {
      onNotify?.('Não foi possível copiar o conteúdo da anotação.', 'error');
    }
  };

  const handleDownloadFile = async (file: ResourceLinkFilePreview) => {
    if (isDownloading) return;
    setIsDownloading(true);
    try {
      const fileIdParam = link.resourceType === 'folder' ? file.id : undefined;
      await downloadResourceLinkFile(link.id, file.originalName || file.name, fileIdParam);
    } catch (err) {
      onNotify?.(
        err instanceof Error ? err.message : 'Erro ao baixar arquivo vinculado.',
        'error'
      );
    } finally {
      setIsDownloading(false);
    }
  };

  const renderIcon = () => {
    if (link.resourceType === 'note') return <StickyNote size={18} />;
    if (link.resourceType === 'folder') return <Folder size={18} />;
    return <FileText size={18} />;
  };

  const noteData = preview?.note ?? null;
  const noteColorInfo = noteData
    ? NOTE_COLORS.find((c) => c.id === (noteData.color as NoteColor)) ?? NOTE_COLORS[0]
    : NOTE_COLORS[0];

  const folderData = preview?.folder ?? null;

  return (
    <div
      className="rl-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="rl-preview-title"
      onClick={handleBackdropClick}
    >
      <div className="rl-modal-card rl-modal-card-wide" onClick={(e) => e.stopPropagation()}>
        <div className="rl-modal-header">
          <div className="rl-modal-title-group">
            {renderIcon()}
            <h2 id="rl-preview-title" className="rl-modal-title">
              {displayedFile ? displayedFile.name : link.title}
            </h2>
          </div>

          <div className="rl-modal-header-actions">
            {canOpenInOrigin && (
              <button
                type="button"
                className="rl-btn rl-btn-primary"
                onClick={handleOpenOriginClick}
              >
                <ExternalLink size={14} />
                Abrir na aba
              </button>
            )}
            <button
              type="button"
              className="rl-modal-close"
              aria-label="Fechar visualização"
              onClick={onClose}
            >
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="rl-modal-body">
          {isLoading ? (
            <div className="rl-state-box">
              <Loader2 size={22} className="rl-spin" />
              <span>Carregando visualização...</span>
            </div>
          ) : errorMsg ? (
            <div className="rl-error-banner" role="alert">
              <AlertCircle size={16} />
              <span>{errorMsg}</span>
            </div>
          ) : noteData ? (
            <div
              className="rl-preview-note-card"
              style={{ borderLeftColor: noteColorInfo.accentColor }}
            >
              <div className="rl-preview-meta-row">
                <span className="rl-badge">{noteData.category || 'Geral'}</span>
                <span>
                  Autor: <strong>{noteData.authorName}</strong> (
                  {ROLE_LABELS[noteData.authorRole as UserRole] || noteData.authorRole})
                </span>
                <span>Atualizado em {formatDateTime(noteData.updatedAt || noteData.createdAt)}</span>
              </div>

              <pre className="rl-preview-note-content">
                {noteData.content || 'Anotação sem conteúdo.'}
              </pre>

              <div>
                <button
                  type="button"
                  className="rl-btn"
                  onClick={handleCopyNote}
                  disabled={!noteData.content}
                >
                  {copiedNote ? <Check size={14} /> : <Copy size={14} />}
                  {copiedNote ? 'Copiado!' : 'Copiar conteúdo'}
                </button>
              </div>
            </div>
          ) : displayedFile ? (
            <>
              <div className="rl-preview-meta-row">
                {activeFolderFile && (
                  <button
                    type="button"
                    className="rl-btn"
                    onClick={() => setActiveFolderFile(null)}
                  >
                    <ArrowLeft size={14} />
                    Voltar para a pasta
                  </button>
                )}
                <span className="rl-badge">{formatBytes(displayedFile.sizeBytes)}</span>
                <span className="rl-badge">{displayedFile.mimeType}</span>
                <span>
                  Por <strong>{displayedFile.authorName}</strong> em{' '}
                  {formatDateTime(displayedFile.updatedAt || displayedFile.createdAt)}
                </span>
              </div>

              {displayedFile.note && (
                <p className="rl-empty">{displayedFile.note}</p>
              )}

              <div className="rl-preview-media-box">
                {isLoadingMedia ? (
                  <div className="rl-state-box">
                    <Loader2 size={22} className="rl-spin" />
                    <span>Carregando arquivo...</span>
                  </div>
                ) : mediaError ? (
                  <div className="rl-error-banner" role="alert">
                    <AlertCircle size={16} />
                    <span>{mediaError}</span>
                  </div>
                ) : displayedFile.previewType === 'image' && blobUrl ? (
                  <img
                    src={blobUrl}
                    alt={displayedFile.name}
                    className="rl-preview-image"
                  />
                ) : displayedFile.previewType === 'pdf' && blobUrl ? (
                  <iframe
                    src={blobUrl}
                    title={displayedFile.name}
                    className="rl-preview-pdf"
                  />
                ) : displayedFile.previewType === 'text' && textPreview !== null ? (
                  <>
                    <pre className="rl-preview-text">{textPreview}</pre>
                    {textTruncated && (
                      <p className="rl-empty">
                        Pré-visualização limitada aos primeiros 512 KB. Baixe o arquivo para ver o conteúdo completo.
                      </p>
                    )}
                  </>
                ) : displayedFile.previewType === 'audio' && blobUrl ? (
                  <audio controls src={blobUrl} className="rl-preview-audio" />
                ) : displayedFile.previewType === 'video' && blobUrl ? (
                  <video controls src={blobUrl} className="rl-preview-video" />
                ) : (
                  <div className="rl-preview-fallback">
                    <FileText size={32} />
                    <strong>{displayedFile.originalName || displayedFile.name}</strong>
                    <span>
                      Pré-visualização inline indisponível para este formato ({displayedFile.mimeType}).
                    </span>
                  </div>
                )}
              </div>

              <div>
                <button
                  type="button"
                  className="rl-btn rl-btn-primary"
                  disabled={isDownloading}
                  onClick={() => void handleDownloadFile(displayedFile)}
                >
                  <Download size={14} />
                  {isDownloading ? 'Baixando...' : 'Baixar arquivo'}
                </button>
              </div>
            </>
          ) : folderData ? (
            <>
              <div className="rl-breadcrumbs">
                <div className="rl-breadcrumb-trail">
                  {folderData.breadcrumbs.map((crumb, index) => {
                    const isLast = index === folderData.breadcrumbs.length - 1;
                    return (
                      <React.Fragment key={crumb.id}>
                        {index > 0 && <ChevronRight size={14} className="rl-breadcrumb-sep" />}
                        <button
                          type="button"
                          className={`rl-breadcrumb-btn ${isLast ? 'rl-breadcrumb-current' : ''}`}
                          onClick={() =>
                            setSubFolderId(
                              crumb.id === folderData.rootFolder.id ? null : crumb.id
                            )
                          }
                        >
                          {crumb.name}
                        </button>
                      </React.Fragment>
                    );
                  })}
                </div>
              </div>

              {folderData.folders.length === 0 && folderData.files.length === 0 ? (
                <div className="rl-state-box">
                  <FolderOpen size={22} />
                  <span>Esta pasta está vazia.</span>
                </div>
              ) : (
                <div className="rl-catalog-list">
                  {folderData.folders.map((child) => (
                    <div key={child.id} className="rl-catalog-item">
                      <button
                        type="button"
                        className="rl-catalog-item-nav"
                        onClick={() => setSubFolderId(child.id)}
                      >
                        <Folder size={18} />
                        <div className="rl-catalog-item-info">
                          <span className="rl-catalog-item-title">{child.name}</span>
                          <div className="rl-catalog-item-meta">
                            <span>
                              {child.subfolderCount} subpasta(s) · {child.fileCount} arquivo(s)
                            </span>
                          </div>
                        </div>
                      </button>
                    </div>
                  ))}

                  {folderData.files.map((file) => (
                    <div key={file.id} className="rl-catalog-item">
                      <button
                        type="button"
                        className="rl-catalog-item-nav"
                        onClick={() => setActiveFolderFile(file)}
                      >
                        <FileText size={18} />
                        <div className="rl-catalog-item-info">
                          <span className="rl-catalog-item-title">
                            {file.name || file.originalName}
                          </span>
                          <div className="rl-catalog-item-meta">
                            <span className="rl-badge">{formatBytes(file.sizeBytes)}</span>
                            <span>Por {file.authorName}</span>
                          </div>
                        </div>
                      </button>

                      <button
                        type="button"
                        className="rl-btn"
                        aria-label={`Baixar ${file.name}`}
                        disabled={isDownloading}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDownloadFile(file);
                        }}
                      >
                        <Download size={14} />
                        Baixar
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : null}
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
