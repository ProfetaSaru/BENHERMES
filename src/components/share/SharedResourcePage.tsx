import React, { useState, useEffect, useCallback } from 'react';
import {
  ShieldCheck,
  Sun,
  Moon,
  ArrowLeft,
  Flame,
  Lock,
  Eye,
  EyeOff,
  Copy,
  Check,
  Download,
  FileText,
  Folder,
  FolderOpen,
  ChevronRight,
  StickyNote,
  Calendar,
  Clock,
  User,
  AlertTriangle,
  Loader2,
  ShieldAlert,
  Info,
  X,
} from 'lucide-react';
import {
  SHARE_MODE_LABELS,
  isValidShareTokenFormat,
} from '../../types/shareLinks';
import type {
  ShareErrorCode,
  SharedFilePayload,
  SharedFolderPayload,
  ShareMetaResponse,
  SharePermissions,
  ShareResourceType,
  ShareUnlockResponse,
} from '../../types/shareLinks';
import { NOTE_COLORS } from '../../types/notes';
import {
  ShareApiError,
  copyTextToClipboard,
  fetchShareBlob,
  fetchSharedFolder,
  fetchShareMeta,
  unlockShareLink,
} from '../../utils/shareApi';

interface SharedResourcePageProps {
  token: string;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onGoHome: () => void;
}

type PagePhase = 'loading' | 'error' | 'ready_one_time' | 'needs_password' | 'unlocked';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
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

function getFriendlyErrorInfo(
  code?: ShareErrorCode,
  status?: number,
  fallbackMessage?: string
): { title: string; description: string } {
  switch (code) {
    case 'used':
      return {
        title: 'Link de uso único já utilizado',
        description: 'Este link de uso único já foi utilizado e não pode mais ser aberto.',
      };
    case 'revoked':
      return {
        title: 'Link revogado',
        description: 'O autor ou um administrador revogou este link de compartilhamento.',
      };
    case 'expired':
      return {
        title: 'Link expirado',
        description: 'O prazo de validade deste link expirou.',
      };
    case 'resource_deleted':
      return {
        title: 'Conteúdo indisponível',
        description: 'O conteúdo original não está mais disponível.',
      };
    case 'not_found':
      return {
        title: 'Link não encontrado',
        description: 'O endereço acessado não corresponde a um link de compartilhamento válido.',
      };
    default:
      if (status === 403) {
        return {
          title: 'Acesso bloqueado',
          description:
            fallbackMessage ||
            'Acesso não autorizado para este endereço de rede ou permissão insuficiente.',
        };
      }
      return {
        title: 'Não foi possível abrir o link',
        description:
          fallbackMessage || 'Ocorreu um erro ao carregar este conteúdo compartilhado.',
      };
  }
}

function renderPermissionsChips(
  resourceType: ShareResourceType,
  permissions: SharePermissions
): React.ReactNode {
  return (
    <div className="share-meta-chips-row">
      {permissions.allowRead && (
        <span className="share-perm-chip">
          {resourceType === 'note' ? 'Leitura' : 'Visualização'}
        </span>
      )}
      {resourceType === 'note' && permissions.allowCopy && (
        <span className="share-perm-chip">Copiar texto</span>
      )}
      {permissions.allowDownload && (
        <span className="share-perm-chip">
          {resourceType === 'note' ? 'Baixar (.txt)' : 'Download'}
        </span>
      )}
    </div>
  );
}

async function fetchSafePreviewObjectUrl(
  token: string,
  grantToken: string,
  previewType: 'pdf' | 'image' | 'text' | null,
  fileId?: string
): Promise<string> {
  const { blob, contentType } = await fetchShareBlob(token, grantToken, 'view', fileId);
  let safeBlob = blob;
  if (previewType === 'pdf') {
    const mimeEssence = (contentType || blob.type || '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    if (mimeEssence !== 'application/pdf' && mimeEssence !== 'application/octet-stream') {
      throw new Error('Pré-visualização bloqueada: tipo de arquivo incompatível com PDF.');
    }
    safeBlob = new Blob([blob], { type: 'application/pdf' });
  }
  return URL.createObjectURL(safeBlob);
}

export const SharedResourcePage: React.FC<SharedResourcePageProps> = ({
  token,
  theme,
  onToggleTheme,
  onGoHome,
}) => {
  const [phase, setPhase] = useState<PagePhase>('loading');
  const [meta, setMeta] = useState<ShareMetaResponse | null>(null);
  const [grantToken, setGrantToken] = useState<string | null>(null);
  const [unlocked, setUnlocked] = useState<ShareUnlockResponse | null>(null);

  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [rateLimitSeconds, setRateLimitSeconds] = useState<number>(0);

  const [pageError, setPageError] = useState<{
    title: string;
    description: string;
    isWarning?: boolean;
  } | null>(null);

  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);
  const [previewTextContent, setPreviewTextContent] = useState<string | null>(null);
  const [isLoadingPreview, setIsLoadingPreview] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [copiedSha256, setCopiedSha256] = useState(false);

  const [folderView, setFolderView] = useState<SharedFolderPayload | null>(null);
  const [isLoadingFolder, setIsLoadingFolder] = useState(false);
  const [folderError, setFolderError] = useState<string | null>(null);
  const [activePreviewFile, setActivePreviewFile] = useState<SharedFilePayload | null>(null);
  const [downloadingFileId, setDownloadingFileId] = useState<string | null>(null);
  const [pendingQuarantineDownload, setPendingQuarantineDownload] = useState<{
    file: SharedFilePayload;
    isFolderFile: boolean;
  } | null>(null);

  const [isDownloading, setIsDownloading] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [copiedNote, setCopiedNote] = useState(false);

  const [reloadNonce, setReloadNonce] = useState(0);

  const clearSensitiveState = useCallback(() => {
    setMeta(null);
    setGrantToken(null);
    setUnlocked(null);
    setPassword('');
    setShowPassword(false);
    setUnlockError(null);
    setRateLimitSeconds(0);
    setPageError(null);
    setPreviewError(null);
    setPreviewTextContent(null);
    setCopiedSha256(false);
    setIsLoadingPreview(false);
    setFolderView(null);
    setIsLoadingFolder(false);
    setFolderError(null);
    setActivePreviewFile(null);
    setDownloadingFileId(null);
    setPendingQuarantineDownload(null);
    setActionFeedback(null);
    setCopiedNote(false);
    setPreviewBlobUrl((prev) => {
      if (prev) {
        URL.revokeObjectURL(prev);
      }
      return null;
    });
  }, []);

  const closeFilePreview = useCallback(() => {
    setActivePreviewFile(null);
    setPreviewError(null);
    setPreviewTextContent(null);
    setIsLoadingPreview(false);
    setPreviewBlobUrl((prev) => {
      if (prev) {
        URL.revokeObjectURL(prev);
      }
      return null;
    });
  }, []);

  // Proteção contra restauração via bfcache (pageshow persisted)
  useEffect(() => {
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        clearSensitiveState();
        setPhase('loading');
        setReloadNonce((n) => n + 1);
      }
    };
    window.addEventListener('pageshow', handlePageShow);
    return () => {
      window.removeEventListener('pageshow', handlePageShow);
    };
  }, [clearSensitiveState]);

  // Revoga blob URL sempre que mudar ou ao desmontar
  useEffect(() => {
    return () => {
      if (previewBlobUrl) {
        URL.revokeObjectURL(previewBlobUrl);
      }
    };
  }, [previewBlobUrl]);

  // Carrega metadados read-only (anti-pré-carregamento)
  useEffect(() => {
    let active = true;
    clearSensitiveState();
    setPhase('loading');

    if (!isValidShareTokenFormat(token)) {
      const info = getFriendlyErrorInfo('not_found', 404);
      setPageError(info);
      setPhase('error');
      return;
    }

    fetchShareMeta(token)
      .then((res) => {
        if (!active) return;
        setMeta(res);
        setPhase(res.mode === 'one_time' ? 'ready_one_time' : 'needs_password');
      })
      .catch((err) => {
        if (!active) return;
        if (err instanceof ShareApiError) {
          const info = getFriendlyErrorInfo(err.code, err.status, err.message);
          setPageError({
            ...info,
            isWarning: err.code === 'used' || err.code === 'expired',
          });
        } else {
          setPageError(getFriendlyErrorInfo(undefined, undefined, err?.message));
        }
        setPhase('error');
      });

    return () => {
      active = false;
    };
  }, [token, reloadNonce, clearSensitiveState]);

  // Contador regressivo de rate limit (429)
  useEffect(() => {
    if (rateLimitSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setRateLimitSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [rateLimitSeconds]);

  const handleGrantOrExpiryError = useCallback(
    (err: unknown): boolean => {
      if (!(err instanceof ShareApiError)) return false;

      if (err.status === 401 || err.code === 'grant_required' || err.code === 'grant_invalid') {
        const currentMode = unlocked?.mode || meta?.mode;
        if (currentMode === 'password') {
          setGrantToken(null);
          setUnlocked(null);
          setFolderView(null);
          setFolderError(null);
          closeFilePreview();
          setPassword('');
          setShowPassword(false);
          setActionFeedback(null);
          setUnlockError('Sua sessão expirou. Informe a senha novamente para continuar.');
          setPhase('needs_password');
          return true;
        }
        const info = getFriendlyErrorInfo(err.code, err.status, err.message);
        clearSensitiveState();
        setPageError(info);
        setPhase('error');
        return true;
      }

      if (
        err.status === 410 ||
        err.code === 'expired' ||
        err.code === 'revoked' ||
        err.code === 'used' ||
        err.code === 'resource_deleted'
      ) {
        const info = getFriendlyErrorInfo(err.code, err.status, err.message);
        const isWarning = err.code === 'used' || err.code === 'expired';
        clearSensitiveState();
        setPageError({ ...info, isWarning });
        setPhase('error');
        return true;
      }

      return false;
    },
    [unlocked?.mode, meta?.mode, closeFilePreview, clearSensitiveState]
  );

  // Carrega pré-visualização inline de arquivo único ou de arquivo selecionado dentro da pasta
  useEffect(() => {
    if (phase !== 'unlocked' || !unlocked || !grantToken) {
      return;
    }

    const targetFile =
      unlocked.resourceType === 'file'
        ? unlocked.file
        : unlocked.resourceType === 'folder'
          ? activePreviewFile
          : null;

    if (!targetFile || !unlocked.permissions.allowRead || !targetFile.previewable) {
      return;
    }

    const fileIdParam = unlocked.resourceType === 'folder' ? targetFile.id : undefined;
    let active = true;
    setIsLoadingPreview(true);
    setPreviewError(null);
    setPreviewTextContent(null);
    setPreviewBlobUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });

    if (targetFile.isQuarantined || targetFile.previewType === 'text') {
      fetchShareBlob(token, grantToken, 'view', fileIdParam)
        .then(async ({ blob }) => {
          const text = await blob.text();
          if (!active) return;
          setPreviewTextContent(text);
        })
        .catch((err) => {
          if (!active) return;
          if (handleGrantOrExpiryError(err)) return;
          setPreviewError(
            err?.message || 'Não foi possível carregar a inspeção segura de texto.'
          );
        })
        .finally(() => {
          if (active) {
            setIsLoadingPreview(false);
          }
        });
    } else {
      fetchSafePreviewObjectUrl(token, grantToken, targetFile.previewType, fileIdParam)
        .then((objectUrl) => {
          if (!active) {
            URL.revokeObjectURL(objectUrl);
            return;
          }
          setPreviewBlobUrl((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return objectUrl;
          });
        })
        .catch((err) => {
          if (!active) return;
          if (handleGrantOrExpiryError(err)) return;
          setPreviewError(
            err?.message || 'Não foi possível carregar a pré-visualização do arquivo.'
          );
        })
        .finally(() => {
          if (active) {
            setIsLoadingPreview(false);
          }
        });
    }

    return () => {
      active = false;
    };
  }, [phase, unlocked, activePreviewFile, grantToken, token, handleGrantOrExpiryError]);

  // Fecha o modal de preview inline da pasta ou de confirmação de quarentena com ESC
  useEffect(() => {
    if (!activePreviewFile && !pendingQuarantineDownload) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (pendingQuarantineDownload) {
          setPendingQuarantineDownload(null);
        } else if (activePreviewFile) {
          closeFilePreview();
        }
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [activePreviewFile, pendingQuarantineDownload, closeFilePreview]);

  const handleUnlockOneTime = async () => {
    setIsUnlocking(true);
    setUnlockError(null);
    try {
      const res = await unlockShareLink(token);
      setGrantToken(res.grantToken);
      setUnlocked(res);
      setFolderView(res.resourceType === 'folder' ? res.folder ?? null : null);
      setFolderError(null);
      setActivePreviewFile(null);
      setPhase('unlocked');
    } catch (err) {
      if (err instanceof ShareApiError) {
        const info = getFriendlyErrorInfo(err.code, err.status, err.message);
        setPageError({
          ...info,
          isWarning: err.code === 'used' || err.code === 'expired',
        });
      } else {
        setPageError(getFriendlyErrorInfo(undefined, undefined, (err as Error)?.message));
      }
      setPhase('error');
    } finally {
      setIsUnlocking(false);
    }
  };

  const handleUnlockPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (rateLimitSeconds > 0 || isUnlocking) return;

    const submittedPassword = password;
    setPassword('');
    setUnlockError(null);

    if (!submittedPassword.trim()) {
      setUnlockError('Informe a senha para acessar este conteúdo.');
      return;
    }

    setIsUnlocking(true);
    try {
      const res = await unlockShareLink(token, submittedPassword);
      setGrantToken(res.grantToken);
      setUnlocked(res);
      setFolderView(res.resourceType === 'folder' ? res.folder ?? null : null);
      setFolderError(null);
      setActivePreviewFile(null);
      setRateLimitSeconds(0);
      setPhase('unlocked');
    } catch (err) {
      if (err instanceof ShareApiError) {
        if (err.status === 429 || err.code === 'rate_limited') {
          const secs = err.retryAfterSeconds && err.retryAfterSeconds > 0 ? err.retryAfterSeconds : 60;
          setRateLimitSeconds(secs);
          setUnlockError(err.message || 'Muitas tentativas incorretas. Aguarde para tentar novamente.');
          return;
        }
        if (
          err.status === 401 ||
          err.status === 400 ||
          err.code === 'invalid_password' ||
          err.code === 'password_required'
        ) {
          setUnlockError(err.message || 'Senha incorreta. Tente novamente.');
          return;
        }
        const info = getFriendlyErrorInfo(err.code, err.status, err.message);
        setPageError({
          ...info,
          isWarning: err.code === 'used' || err.code === 'expired',
        });
        setPhase('error');
        return;
      }

      setUnlockError((err as Error)?.message || 'Erro ao validar a senha.');
    } finally {
      setIsUnlocking(false);
    }
  };

  const handleCopyNoteContent = async () => {
    if (!unlocked?.note || !unlocked.permissions.allowCopy) return;
    const ok = await copyTextToClipboard(unlocked.note.content);
    if (ok) {
      setCopiedNote(true);
      setActionFeedback({ type: 'success', message: 'Texto da anotação copiado!' });
      window.setTimeout(() => setCopiedNote(false), 2200);
    } else {
      setActionFeedback({
        type: 'error',
        message: 'Não foi possível copiar automaticamente.',
      });
    }
  };

  const handleCopySha256 = async (hash: string) => {
    const ok = await copyTextToClipboard(hash);
    if (ok) {
      setCopiedSha256(true);
      setActionFeedback({ type: 'success', message: 'Hash SHA-256 copiado!' });
      window.setTimeout(() => setCopiedSha256(false), 2200);
    } else {
      setActionFeedback({ type: 'error', message: 'Não foi possível copiar o SHA-256.' });
    }
  };

  const triggerBlobDownload = async (
    fileId?: string,
    fallbackName?: string,
    confirmQuarantine?: boolean
  ) => {
    if (!grantToken || !unlocked?.permissions.allowDownload) return;
    const { blob, filename } = await fetchShareBlob(token, grantToken, 'download', fileId, {
      confirmQuarantine,
    });
    const blobUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = blobUrl;
    anchor.download = filename || fallbackName || 'arquivo-compartilhado';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
  };

  const handleDownload = async (confirmedQuarantine = false) => {
    if (!grantToken || !unlocked?.permissions.allowDownload || isDownloading) return;
    if (unlocked.file?.isQuarantined && !confirmedQuarantine) {
      setPendingQuarantineDownload({ file: unlocked.file, isFolderFile: false });
      return;
    }
    setIsDownloading(true);
    setActionFeedback(null);
    try {
      await triggerBlobDownload(undefined, unlocked.file?.name, confirmedQuarantine);
    } catch (err: any) {
      if (handleGrantOrExpiryError(err)) return;
      setActionFeedback({
        type: 'error',
        message: err?.message || 'Erro ao baixar conteúdo compartilhado.',
      });
    } finally {
      setIsDownloading(false);
    }
  };

  const handleOpenFolder = async (targetFolderId: string) => {
    if (!grantToken || isLoadingFolder) return;
    closeFilePreview();
    setIsLoadingFolder(true);
    setFolderError(null);
    setActionFeedback(null);
    try {
      const nextFolder = await fetchSharedFolder(token, grantToken, targetFolderId);
      setFolderView(nextFolder);
    } catch (err: any) {
      if (handleGrantOrExpiryError(err)) return;
      setFolderError(err?.message || 'Não foi possível abrir a pasta solicitada.');
    } finally {
      setIsLoadingFolder(false);
    }
  };

  const handleDownloadFolderFile = async (
    file: SharedFilePayload,
    confirmedQuarantine = false
  ) => {
    if (!grantToken || !unlocked?.permissions.allowDownload || downloadingFileId) return;
    if (file.isQuarantined && !confirmedQuarantine) {
      setPendingQuarantineDownload({ file, isFolderFile: true });
      return;
    }
    setDownloadingFileId(file.id);
    setActionFeedback(null);
    try {
      await triggerBlobDownload(file.id, file.name, confirmedQuarantine);
    } catch (err: any) {
      if (handleGrantOrExpiryError(err)) return;
      setActionFeedback({
        type: 'error',
        message: err?.message || `Erro ao baixar "${file.name}".`,
      });
    } finally {
      setDownloadingFileId(null);
    }
  };

  const handleConfirmQuarantineDownload = async () => {
    if (!pendingQuarantineDownload) return;
    const target = pendingQuarantineDownload;
    setPendingQuarantineDownload(null);
    if (target.isFolderFile) {
      await handleDownloadFolderFile(target.file, true);
    } else {
      await handleDownload(true);
    }
  };

  const blockCopyIfRestricted = (e: React.SyntheticEvent) => {
    if (unlocked && !unlocked.permissions.allowCopy) {
      e.preventDefault();
    }
  };

  const handleReaderKeyDown = (e: React.KeyboardEvent) => {
    if (
      unlocked &&
      !unlocked.permissions.allowCopy &&
      (e.ctrlKey || e.metaKey) &&
      e.key.toLowerCase() === 'c'
    ) {
      e.preventDefault();
    }
  };

  const noteColorMeta = unlocked?.note
    ? NOTE_COLORS.find((c) => c.id === unlocked.note?.color) || NOTE_COLORS[0]
    : null;

  return (
    <div className="share-page-shell">
      <header className="share-page-header">
        <div className="share-brand-group">
          <div className="share-brand-logo">
            <ShieldCheck size={19} />
          </div>
          <div className="share-brand-text">
            <span className="share-brand-name">BENHERMES</span>
            <span className="share-brand-tag">Conteúdo Compartilhado</span>
          </div>
        </div>

        <div className="share-header-actions">
          <button
            type="button"
            className="share-btn-outline"
            onClick={onToggleTheme}
            title={theme === 'dark' ? 'Mudar para tema claro' : 'Mudar para tema escuro'}
          >
            {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
            <span>{theme === 'dark' ? 'Claro' : 'Escuro'}</span>
          </button>

          <button type="button" className="share-btn-primary" onClick={onGoHome}>
            <ArrowLeft size={15} />
            <span>Ir para o BENHERMES</span>
          </button>
        </div>
      </header>

      <main className="share-page-main">
        {phase === 'loading' && (
          <section className="share-center-card" style={{ alignItems: 'center', textAlign: 'center' }}>
            <div className="share-state-icon-box is-primary">
              <Loader2 size={26} className="share-spin" />
            </div>
            <h1 className="share-center-heading">Verificando link de compartilhamento...</h1>
            <p className="share-center-desc">
              Aguarde um instante enquanto validamos a disponibilidade do link.
            </p>
          </section>
        )}

        {phase === 'error' && pageError && (
          <section className="share-center-card" style={{ alignItems: 'center', textAlign: 'center' }}>
            <div
              className={`share-state-icon-box ${pageError.isWarning ? 'is-warning' : 'is-error'}`}
            >
              <AlertTriangle size={26} />
            </div>
            <h1 className="share-center-heading">{pageError.title}</h1>
            <p className="share-center-desc">{pageError.description}</p>
            <button type="button" className="share-btn-primary" onClick={onGoHome}>
              <ArrowLeft size={15} />
              <span>Ir para o BENHERMES</span>
            </button>
          </section>
        )}

        {phase === 'ready_one_time' && meta && (
          <section className="share-center-card">
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
              <div className="share-state-icon-box is-warning">
                {meta.resourceType === 'folder' ? <Folder size={26} /> : <Flame size={26} />}
              </div>
              <div>
                <span className="share-badge share-badge-mode-one_time">
                  <Flame size={11} />
                  <span>{SHARE_MODE_LABELS.one_time}</span>
                </span>
                <h1 className="share-center-heading" style={{ marginTop: '0.35rem' }}>
                  {meta.resourceType === 'note'
                    ? 'Anotação compartilhada'
                    : meta.resourceType === 'folder'
                      ? 'Pasta compartilhada'
                      : 'Arquivo compartilhado'}
                </h1>
              </div>
            </div>

            <p className="share-center-desc">
              Você recebeu um link de acesso único no BENHERMES. Para proteger o conteúdo contra
              aberturas automáticas, ele só será liberado após sua confirmação abaixo.
            </p>

            <div>
              <span className="share-field-label">Permissões liberadas</span>
              {renderPermissionsChips(meta.resourceType, meta.permissions)}
            </div>

            <div className="share-link-meta">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <Clock size={13} />
                Validade: {meta.expiresAt ? formatDateTime(meta.expiresAt) : 'Sem expiração'}
              </span>
            </div>

            <div className="share-alert share-alert-warning">
              <ShieldAlert size={17} className="share-alert-icon" />
              <span>
                <strong>Atenção:</strong> ao abrir, o link será{' '}
                <strong>consumido permanentemente</strong> e não poderá ser reaberto após recarregar
                a página.
              </span>
            </div>

            <button
              type="button"
              className="share-btn-primary"
              onClick={() => void handleUnlockOneTime()}
              disabled={isUnlocking}
              style={{ width: '100%', padding: '0.78rem 1rem' }}
            >
              {isUnlocking ? (
                <>
                  <Loader2 size={16} className="share-spin" />
                  <span>Abrindo conteúdo...</span>
                </>
              ) : (
                <>
                  {meta.resourceType === 'note' ? (
                    <StickyNote size={16} />
                  ) : meta.resourceType === 'folder' ? (
                    <Folder size={16} />
                  ) : (
                    <FileText size={16} />
                  )}
                  <span>Abrir conteúdo</span>
                </>
              )}
            </button>
          </section>
        )}

        {phase === 'needs_password' && meta && (
          <section className="share-center-card">
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
              <div className="share-state-icon-box is-primary">
                {meta.resourceType === 'folder' ? <Folder size={25} /> : <Lock size={25} />}
              </div>
              <div>
                <span className="share-badge share-badge-mode-password">
                  <Lock size={11} />
                  <span>{SHARE_MODE_LABELS.password}</span>
                </span>
                <h1 className="share-center-heading" style={{ marginTop: '0.35rem' }}>
                  {meta.resourceType === 'note'
                    ? 'Anotação protegida por senha'
                    : meta.resourceType === 'folder'
                      ? 'Pasta protegida por senha'
                      : 'Arquivo protegido por senha'}
                </h1>
              </div>
            </div>

            <p className="share-center-desc">
              Informe a senha fornecida pelo remetente para desbloquear e visualizar este item.
            </p>

            <div>
              <span className="share-field-label">Permissões liberadas</span>
              {renderPermissionsChips(meta.resourceType, meta.permissions)}
            </div>

            <div className="share-link-meta">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <Clock size={13} />
                Validade: {meta.expiresAt ? formatDateTime(meta.expiresAt) : 'Sem expiração'}
              </span>
            </div>

            {unlockError && (
              <div className="share-alert share-alert-error" role="alert">
                <AlertTriangle size={16} className="share-alert-icon" />
                <div>
                  <div>{unlockError}</div>
                  {rateLimitSeconds > 0 && (
                    <div style={{ marginTop: '0.25rem', fontWeight: 700 }}>
                      Tente novamente em {rateLimitSeconds}s
                    </div>
                  )}
                </div>
              </div>
            )}

            <form
              onSubmit={handleUnlockPassword}
              style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}
            >
              <div>
                <label className="share-field-label" htmlFor="shared-unlock-password">
                  Senha do link
                </label>
                <div className="share-password-input-wrap">
                  <input
                    id="shared-unlock-password"
                    type={showPassword ? 'text' : 'password'}
                    className="share-input has-trailing-btn"
                    placeholder="Digite a senha de acesso..."
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="new-password"
                    disabled={isUnlocking || rateLimitSeconds > 0}
                    autoFocus
                  />
                  <button
                    type="button"
                    className="share-input-trailing-btn"
                    onClick={() => setShowPassword((prev) => !prev)}
                    title={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                className="share-btn-primary"
                disabled={isUnlocking || rateLimitSeconds > 0}
                style={{ width: '100%', padding: '0.78rem 1rem' }}
              >
                {isUnlocking ? (
                  <>
                    <Loader2 size={16} className="share-spin" />
                    <span>Verificando senha...</span>
                  </>
                ) : rateLimitSeconds > 0 ? (
                  <span>Aguarde {rateLimitSeconds}s para tentar novamente</span>
                ) : (
                  <>
                    <Lock size={16} />
                    <span>Desbloquear</span>
                  </>
                )}
              </button>
            </form>
          </section>
        )}

        {phase === 'unlocked' && unlocked && unlocked.resourceType === 'note' && unlocked.note && (
          <article
            className={`share-resource-card ${!unlocked.permissions.allowCopy ? 'share-no-select' : ''}`}
            onCopy={blockCopyIfRestricted}
            onCut={blockCopyIfRestricted}
            onContextMenu={blockCopyIfRestricted}
            onDragStart={blockCopyIfRestricted}
            onKeyDown={handleReaderKeyDown}
          >
            <div
              className="share-resource-accent"
              style={{ background: noteColorMeta?.accentColor || 'var(--blue)' }}
            />

            <div className="share-resource-header">
              <div className="share-resource-title-block">
                <div className="share-resource-badges">
                  <span className="share-perm-chip">
                    <StickyNote size={12} />
                    <span>{unlocked.note.category || 'Geral'}</span>
                  </span>
                  {noteColorMeta && (
                    <span className="share-perm-chip">
                      <span
                        style={{
                          width: 8,
                          height: 8,
                          borderRadius: '50%',
                          background: noteColorMeta.accentColor,
                          display: 'inline-block',
                        }}
                      />
                      <span>{noteColorMeta.label}</span>
                    </span>
                  )}
                  <span className={`share-badge share-badge-mode-${unlocked.mode}`}>
                    {SHARE_MODE_LABELS[unlocked.mode]}
                  </span>
                </div>
                <h1 className="share-resource-title">{unlocked.note.title}</h1>
              </div>

              <div className="share-resource-actions">
                {unlocked.permissions.allowCopy && (
                  <button
                    type="button"
                    className="share-btn-outline"
                    onClick={() => void handleCopyNoteContent()}
                  >
                    {copiedNote ? <Check size={15} /> : <Copy size={15} />}
                    <span>{copiedNote ? 'Copiado!' : 'Copiar conteúdo'}</span>
                  </button>
                )}

                {unlocked.permissions.allowDownload && (
                  <button
                    type="button"
                    className="share-btn-primary"
                    onClick={() => void handleDownload()}
                    disabled={isDownloading}
                  >
                    {isDownloading ? (
                      <Loader2 size={15} className="share-spin" />
                    ) : (
                      <Download size={15} />
                    )}
                    <span>{isDownloading ? 'Baixando...' : 'Baixar (.txt)'}</span>
                  </button>
                )}
              </div>
            </div>

            <div className="share-resource-meta-bar">
              <span className="share-meta-item">
                <User size={13} />
                Autor: <strong>{unlocked.note.authorName}</strong>
              </span>
              <span className="share-meta-item">
                <Calendar size={13} />
                Criado em: {formatDateTime(unlocked.note.createdAt)}
              </span>
              {unlocked.note.updatedAt !== unlocked.note.createdAt && (
                <span className="share-meta-item">
                  <Clock size={13} />
                  Atualizado em: {formatDateTime(unlocked.note.updatedAt)}
                </span>
              )}
            </div>

            <div className="share-resource-body">
              {actionFeedback && (
                <div
                  className={`share-alert ${
                    actionFeedback.type === 'error' ? 'share-alert-error' : 'share-alert-success'
                  }`}
                >
                  <Info size={16} className="share-alert-icon" />
                  <span>{actionFeedback.message}</span>
                </div>
              )}

              {!unlocked.permissions.allowCopy && (
                <div className="share-alert share-alert-info">
                  <ShieldAlert size={16} className="share-alert-icon" />
                  <span>
                    A cópia de texto foi desabilitada pelo autor para este compartilhamento.
                  </span>
                </div>
              )}

              <div className="share-note-content-box">{unlocked.note.content}</div>
            </div>
          </article>
        )}

        {phase === 'unlocked' && unlocked && unlocked.resourceType === 'file' && unlocked.file && (
          <article className={`share-resource-card ${unlocked.file.isQuarantined ? 'is-quarantine' : ''}`}>
            <div className={`share-resource-accent ${unlocked.file.isQuarantined ? 'is-quarantine' : ''}`} />

            <div className="share-resource-header">
              <div className="share-resource-title-block">
                <div className="share-resource-badges">
                  {unlocked.file.isQuarantined && (
                    <span className="share-badge share-badge-quarantine">
                      <ShieldAlert size={12} />
                      <span>Quarentena</span>
                    </span>
                  )}
                  {unlocked.file.isQuarantined && unlocked.file.originalExtension && (
                    <span className="share-badge share-badge-ext">
                      {unlocked.file.originalExtension.toUpperCase()}
                    </span>
                  )}
                  <span className="share-perm-chip">
                    <FileText size={12} />
                    <span>{unlocked.file.mimeType || 'Arquivo'}</span>
                  </span>
                  <span className="share-perm-chip">{formatBytes(unlocked.file.sizeBytes)}</span>
                  <span className={`share-badge share-badge-mode-${unlocked.mode}`}>
                    {SHARE_MODE_LABELS[unlocked.mode]}
                  </span>
                </div>
                <h1 className="share-resource-title">{unlocked.file.name}</h1>
              </div>

              <div className="share-resource-actions">
                {unlocked.permissions.allowDownload && (
                  <button
                    type="button"
                    className={unlocked.file.isQuarantined ? 'share-btn-danger' : 'share-btn-primary'}
                    onClick={() => void handleDownload()}
                    disabled={isDownloading}
                  >
                    {isDownloading ? (
                      <Loader2 size={15} className="share-spin" />
                    ) : (
                      <Download size={15} />
                    )}
                    <span>
                      {isDownloading
                        ? 'Baixando...'
                        : unlocked.file.isQuarantined
                          ? 'Baixar (risco)'
                          : 'Baixar arquivo'}
                    </span>
                  </button>
                )}
              </div>
            </div>

            <div className="share-resource-meta-bar">
              <span className="share-meta-item">
                <User size={13} />
                Enviado por: <strong>{unlocked.file.authorName}</strong>
              </span>
              <span className="share-meta-item">
                <Calendar size={13} />
                Data: {formatDateTime(unlocked.file.createdAt)}
              </span>
            </div>

            <div className="share-resource-body">
              {unlocked.file.isQuarantined && (
                <div className="share-alert share-alert-quarantine" role="note">
                  <ShieldAlert size={17} className="share-alert-icon" />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <strong>Arquivo isolado em Quarentena (não executável no servidor):</strong>{' '}
                    este item pode conter scripts ou executáveis potencialmente perigosos. Scripts
                    compatíveis são exibidos abaixo somente como texto puro.
                    {unlocked.file.sha256 && (
                      <div className="share-sha256-row">
                        <span className="share-sha256-label">SHA-256:</span>
                        <code className="share-sha256-code">{unlocked.file.sha256}</code>
                        <button
                          type="button"
                          className="share-btn-outline"
                          style={{ padding: '0.2rem 0.5rem', fontSize: '0.73rem' }}
                          onClick={() => void handleCopySha256(unlocked.file!.sha256!)}
                        >
                          {copiedSha256 ? <Check size={12} /> : <Copy size={12} />}
                          <span>{copiedSha256 ? 'Copiado' : 'Copiar'}</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {actionFeedback && (
                <div
                  className={`share-alert ${
                    actionFeedback.type === 'error' ? 'share-alert-error' : 'share-alert-success'
                  }`}
                >
                  <Info size={16} className="share-alert-icon" />
                  <span>{actionFeedback.message}</span>
                </div>
              )}

              {unlocked.file.note && (
                <div className="share-alert share-alert-info">
                  <Info size={16} className="share-alert-icon" />
                  <span>{unlocked.file.note}</span>
                </div>
              )}

              {unlocked.permissions.allowRead ? (
                unlocked.file.previewable ? (
                  <div className={`share-file-preview-box ${unlocked.file.isQuarantined ? 'is-text' : ''}`}>
                    {isLoadingPreview ? (
                      <div
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          gap: '0.65rem',
                          color: 'var(--muted)',
                        }}
                      >
                        <Loader2 size={28} className="share-spin" />
                        <span>Carregando pré-visualização...</span>
                      </div>
                    ) : previewError ? (
                      <div className="share-alert share-alert-error">
                        <AlertTriangle size={16} className="share-alert-icon" />
                        <span>{previewError}</span>
                      </div>
                    ) : unlocked.file.isQuarantined || unlocked.file.previewType === 'text' ? (
                      previewTextContent !== null ? (
                        <pre className="share-quarantine-code-pre">{previewTextContent}</pre>
                      ) : null
                    ) : previewBlobUrl ? (
                      unlocked.file.previewType === 'image' ? (
                        <img
                          src={previewBlobUrl}
                          alt={unlocked.file.name}
                          className="share-file-preview-image"
                        />
                      ) : (
                        <iframe
                          src={
                            unlocked.permissions.allowDownload
                              ? previewBlobUrl
                              : `${previewBlobUrl}#toolbar=0`
                          }
                          title={unlocked.file.name}
                          className="share-file-preview-iframe"
                        />
                      )
                    ) : null}
                  </div>
                ) : (
                  <div className="share-alert share-alert-info">
                    <Info size={16} className="share-alert-icon" />
                    <span>
                      {unlocked.file.isQuarantined
                        ? 'Arquivo binário ou acima de 512 KB em quarentena: a inspeção inline de texto está bloqueada por segurança.'
                        : 'Este formato de arquivo não possui pré-visualização inline no navegador.'}
                      {unlocked.permissions.allowDownload
                        ? ' Utilize o botão de download acima se desejar baixá-lo.'
                        : ''}
                    </span>
                  </div>
                )
              ) : (
                <div className="share-alert share-alert-info">
                  <Info size={16} className="share-alert-icon" />
                  <span>
                    A pré-visualização não foi habilitada para este link. Utilize o botão de
                    download acima para baixar o arquivo.
                  </span>
                </div>
              )}
            </div>
          </article>
        )}
        {phase === 'unlocked' &&
          unlocked &&
          unlocked.resourceType === 'folder' &&
          folderView && (
            <article className={`share-resource-card is-folder ${folderView.rootFolder.isQuarantine ? 'is-quarantine' : ''}`}>
              <div className={`share-resource-accent ${folderView.rootFolder.isQuarantine ? 'is-quarantine' : ''}`} />

              <div className="share-resource-header">
                <div className="share-resource-title-block">
                  <div className="share-resource-badges">
                    {folderView.rootFolder.isQuarantine && (
                      <span className="share-badge share-badge-quarantine">
                        <ShieldAlert size={12} />
                        <span>Pasta de Quarentena</span>
                      </span>
                    )}
                    <span className="share-perm-chip">
                      <Folder size={12} />
                      <span>Pasta compartilhada</span>
                    </span>
                    <span className={`share-badge share-badge-mode-${unlocked.mode}`}>
                      {SHARE_MODE_LABELS[unlocked.mode]}
                    </span>
                    {renderPermissionsChips('folder', unlocked.permissions)}
                  </div>
                  <h1 className="share-resource-title">{folderView.rootFolder.name}</h1>
                </div>
              </div>

              <div className="share-resource-meta-bar">
                <span className="share-meta-item">
                  <User size={13} />
                  Autor: <strong>{folderView.rootFolder.authorName}</strong>
                </span>
                <span className="share-meta-item">
                  <Calendar size={13} />
                  Criado em: {formatDateTime(folderView.rootFolder.createdAt)}
                </span>
                <span className="share-meta-item">
                  <FolderOpen size={13} />
                  {folderView.folders.length}{' '}
                  {folderView.folders.length === 1 ? 'subpasta' : 'subpastas'} •{' '}
                  {folderView.files.length}{' '}
                  {folderView.files.length === 1 ? 'arquivo' : 'arquivos'}
                </span>
              </div>

              <div className="share-resource-body">
                {folderView.rootFolder.isQuarantine && (
                  <div className="share-alert share-alert-quarantine" role="note">
                    <ShieldAlert size={17} className="share-alert-icon" />
                    <span>
                      <strong>Pasta de Quarentena:</strong> os arquivos aqui armazenados podem ser
                      executáveis ou scripts potencialmente perigosos e são mantidos isolados e
                      inertes no servidor. Scripts podem ser inspecionados apenas como texto puro;
                      downloads exigem confirmação explícita de risco.
                    </span>
                  </div>
                )}

                {actionFeedback && (
                  <div
                    className={`share-alert ${
                      actionFeedback.type === 'error' ? 'share-alert-error' : 'share-alert-success'
                    }`}
                  >
                    <Info size={16} className="share-alert-icon" />
                    <span>{actionFeedback.message}</span>
                  </div>
                )}

                {folderError && (
                  <div className="share-alert share-alert-error" role="alert">
                    <AlertTriangle size={16} className="share-alert-icon" />
                    <span>{folderError}</span>
                  </div>
                )}

                {!unlocked.permissions.allowRead && unlocked.permissions.allowDownload && (
                  <div className="share-alert share-alert-info">
                    <Info size={16} className="share-alert-icon" />
                    <span>
                      A pré-visualização inline não foi habilitada para este link. Navegue pelas
                      pastas e utilize o botão de download em cada arquivo.
                    </span>
                  </div>
                )}

                <nav className="share-folder-breadcrumbs" aria-label="Navegação na pasta compartilhada">
                  {folderView.breadcrumbs.length > 1 && (
                    <button
                      type="button"
                      className="share-crumb-back-btn"
                      onClick={() => {
                        const parentCrumb =
                          folderView.breadcrumbs[folderView.breadcrumbs.length - 2];
                        if (parentCrumb) {
                          void handleOpenFolder(parentCrumb.id);
                        }
                      }}
                      disabled={isLoadingFolder}
                      title="Voltar um nível"
                    >
                      <ArrowLeft size={14} />
                      <span>Voltar</span>
                    </button>
                  )}

                  {folderView.breadcrumbs.map((crumb, idx) => {
                    const isLast = idx === folderView.breadcrumbs.length - 1;
                    return (
                      <React.Fragment key={crumb.id}>
                        {idx > 0 && (
                          <ChevronRight size={14} className="share-crumb-separator" />
                        )}
                        <button
                          type="button"
                          className={`share-crumb-btn ${isLast ? 'is-active' : ''}`}
                          onClick={() => {
                            if (!isLast) {
                              void handleOpenFolder(crumb.id);
                            }
                          }}
                          disabled={isLast || isLoadingFolder}
                        >
                          {idx === 0 && <Folder size={14} />}
                          <span>{crumb.name}</span>
                        </button>
                      </React.Fragment>
                    );
                  })}

                  {isLoadingFolder && (
                    <span className="share-crumb-loading">
                      <Loader2 size={14} className="share-spin" />
                    </span>
                  )}
                </nav>

                {isLoadingFolder &&
                folderView.folders.length === 0 &&
                folderView.files.length === 0 ? (
                  <div className="share-folder-empty">
                    <Loader2 size={30} className="share-spin" />
                    <span>Carregando conteúdo da pasta...</span>
                  </div>
                ) : folderView.folders.length === 0 && folderView.files.length === 0 ? (
                  <div className="share-folder-empty">
                    <FolderOpen size={38} />
                    <strong>Esta pasta está vazia</strong>
                    <span>Não há subpastas ou arquivos disponíveis neste diretório.</span>
                  </div>
                ) : (
                  <>
                    {folderView.folders.length > 0 && (
                      <section className="share-folder-section">
                        <span className="share-field-label" style={{ marginBottom: 0 }}>
                          Subpastas ({folderView.folders.length})
                        </span>
                        <div className="share-subfolders-grid">
                          {folderView.folders.map((sub) => (
                            <button
                              key={sub.id}
                              type="button"
                              className="share-subfolder-card"
                              onClick={() => void handleOpenFolder(sub.id)}
                              disabled={isLoadingFolder}
                              title={`Abrir pasta ${sub.name}`}
                            >
                              <div className="share-subfolder-icon">
                                <Folder size={20} />
                              </div>
                              <div className="share-subfolder-info">
                                <span className="share-subfolder-name">{sub.name}</span>
                                <span className="share-subfolder-meta">
                                  {sub.subfolderCount}{' '}
                                  {sub.subfolderCount === 1 ? 'subpasta' : 'subpastas'} •{' '}
                                  {sub.fileCount} {sub.fileCount === 1 ? 'arquivo' : 'arquivos'}
                                </span>
                              </div>
                              <ChevronRight size={15} className="share-subfolder-arrow" />
                            </button>
                          ))}
                        </div>
                      </section>
                    )}

                    {folderView.files.length > 0 && (
                      <section className="share-folder-section">
                        <span className="share-field-label" style={{ marginBottom: 0 }}>
                          Arquivos ({folderView.files.length})
                        </span>
                        <div className="share-folder-files-list">
                          {folderView.files.map((file) => (
                            <div key={file.id} className="share-folder-file-row">
                              <div className="share-folder-file-main">
                                <div className={`share-folder-file-icon ${file.isQuarantined ? 'is-quarantine' : ''}`}>
                                  {file.isQuarantined ? <ShieldAlert size={18} /> : <FileText size={18} />}
                                </div>
                                <div className="share-folder-file-info">
                                  <span className="share-folder-file-name" title={file.name}>
                                    {file.name}
                                  </span>
                                  <span className="share-folder-file-meta">
                                    {formatBytes(file.sizeBytes)} • {formatDateTime(file.createdAt)}
                                    {file.isQuarantined && file.sha256
                                      ? ` • SHA-256: ${file.sha256.slice(0, 12)}…`
                                      : ''}
                                  </span>
                                </div>
                              </div>

                              <div className="share-folder-file-actions">
                                {unlocked.permissions.allowRead && file.previewable && (
                                  <button
                                    type="button"
                                    className="share-btn-outline"
                                    onClick={() => setActivePreviewFile(file)}
                                    title={file.isQuarantined ? 'Inspecionar texto com segurança' : 'Pré-visualizar arquivo'}
                                  >
                                    <Eye size={15} />
                                    <span>{file.isQuarantined ? 'Inspecionar' : 'Visualizar'}</span>
                                  </button>
                                )}
                                {unlocked.permissions.allowDownload && (
                                  <button
                                    type="button"
                                    className={file.isQuarantined ? 'share-btn-danger' : 'share-btn-primary'}
                                    onClick={() => void handleDownloadFolderFile(file)}
                                    disabled={downloadingFileId === file.id}
                                    title="Baixar arquivo"
                                  >
                                    {downloadingFileId === file.id ? (
                                      <Loader2 size={15} className="share-spin" />
                                    ) : (
                                      <Download size={15} />
                                    )}
                                    <span>
                                      {downloadingFileId === file.id ? 'Baixando...' : 'Baixar'}
                                    </span>
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </section>
                    )}
                  </>
                )}
              </div>
            </article>
          )}
      </main>

      {phase === 'unlocked' &&
        unlocked?.resourceType === 'folder' &&
        activePreviewFile && (
          <div
            className="share-preview-modal-backdrop"
            onClick={closeFilePreview}
            role="dialog"
            aria-modal="true"
            aria-label={`Pré-visualização de ${activePreviewFile.name}`}
          >
            <div
              className="share-preview-modal-card"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="share-preview-modal-header">
                <div className="share-preview-modal-title-wrap">
                  <Eye size={18} style={{ color: 'var(--blue)', flexShrink: 0 }} />
                  <span className="share-preview-modal-title" title={activePreviewFile.name}>
                    {activePreviewFile.name}
                  </span>
                </div>

                <div className="share-preview-modal-actions">
                  {unlocked.permissions.allowDownload && (
                    <button
                      type="button"
                      className="share-btn-primary"
                      onClick={() => void handleDownloadFolderFile(activePreviewFile)}
                      disabled={downloadingFileId === activePreviewFile.id}
                    >
                      {downloadingFileId === activePreviewFile.id ? (
                        <Loader2 size={15} className="share-spin" />
                      ) : (
                        <Download size={15} />
                      )}
                      <span>
                        {downloadingFileId === activePreviewFile.id ? 'Baixando...' : 'Baixar'}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="share-btn-outline"
                    onClick={closeFilePreview}
                    aria-label="Fechar pré-visualização"
                    title="Fechar"
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>

              <div className={`share-preview-modal-body ${activePreviewFile.isQuarantined ? 'is-text' : ''}`}>
                {activePreviewFile.isQuarantined && activePreviewFile.sha256 && (
                  <div className="share-sha256-row" style={{ width: '100%', marginBottom: '0.75rem' }}>
                    <span className="share-badge share-badge-quarantine">
                      <ShieldAlert size={11} />
                      <span>Somente Leitura</span>
                    </span>
                    <span className="share-sha256-label">SHA-256:</span>
                    <code className="share-sha256-code">{activePreviewFile.sha256}</code>
                    <button
                      type="button"
                      className="share-btn-outline"
                      style={{ padding: '0.2rem 0.5rem', fontSize: '0.73rem' }}
                      onClick={() => void handleCopySha256(activePreviewFile.sha256!)}
                    >
                      {copiedSha256 ? <Check size={12} /> : <Copy size={12} />}
                      <span>{copiedSha256 ? 'Copiado' : 'Copiar'}</span>
                    </button>
                  </div>
                )}
                {isLoadingPreview ? (
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: '0.65rem',
                      color: 'var(--muted)',
                    }}
                  >
                    <Loader2 size={28} className="share-spin" />
                    <span>Carregando pré-visualização...</span>
                  </div>
                ) : previewError ? (
                  <div className="share-alert share-alert-error">
                    <AlertTriangle size={16} className="share-alert-icon" />
                    <span>{previewError}</span>
                  </div>
                ) : activePreviewFile.isQuarantined || activePreviewFile.previewType === 'text' ? (
                  previewTextContent !== null ? (
                    <pre className="share-quarantine-code-pre">{previewTextContent}</pre>
                  ) : null
                ) : previewBlobUrl ? (
                  activePreviewFile.previewType === 'image' ? (
                    <img
                      src={previewBlobUrl}
                      alt={activePreviewFile.name}
                      className="share-file-preview-image"
                    />
                  ) : (
                    <iframe
                      src={
                        unlocked.permissions.allowDownload
                          ? previewBlobUrl
                          : `${previewBlobUrl}#toolbar=0`
                      }
                      title={activePreviewFile.name}
                      className="share-file-preview-iframe"
                    />
                  )
                ) : null}
              </div>
            </div>
          </div>
        )}

      {pendingQuarantineDownload && (
        <div
          className="share-preview-modal-backdrop"
          onClick={() => setPendingQuarantineDownload(null)}
          role="dialog"
          aria-modal="true"
          aria-label="Confirmação de risco para download em quarentena"
        >
          <div
            className="share-center-card"
            style={{ maxWidth: 520 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
              <div className="share-state-icon-box is-error">
                <ShieldAlert size={26} />
              </div>
              <div>
                <span className="share-badge share-badge-quarantine">
                  <AlertTriangle size={11} />
                  <span>Aviso de Segurança</span>
                </span>
                <h2 className="share-center-heading" style={{ marginTop: '0.3rem', fontSize: '1.08rem' }}>
                  Baixar arquivo em quarentena?
                </h2>
              </div>
            </div>

            <p className="share-center-desc">
              O arquivo <strong>{pendingQuarantineDownload.file.name}</strong> está isolado em uma{' '}
              <strong>Pasta de Quarentena</strong> e pode conter código executável ou script
              potencialmente perigoso. Ao baixar, ele manterá a extensão original (
              <strong>{pendingQuarantineDownload.file.originalExtension || 'original'}</strong>)
              fora do ambiente não executável do BENHERMES.
            </p>

            <div className="share-alert share-alert-quarantine">
              <AlertTriangle size={16} className="share-alert-icon" />
              <div style={{ minWidth: 0, flex: 1 }}>
                <div>
                  Tamanho: <strong>{formatBytes(pendingQuarantineDownload.file.sizeBytes)}</strong>
                </div>
                {pendingQuarantineDownload.file.sha256 && (
                  <div className="share-sha256-row" style={{ marginTop: '0.35rem' }}>
                    <span className="share-sha256-label">SHA-256:</span>
                    <code className="share-sha256-code">
                      {pendingQuarantineDownload.file.sha256}
                    </code>
                  </div>
                )}
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="share-btn-outline"
                onClick={() => setPendingQuarantineDownload(null)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="share-btn-danger"
                onClick={() => void handleConfirmQuarantineDownload()}
              >
                <Download size={15} />
                <span>Entendo os riscos — Baixar</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
