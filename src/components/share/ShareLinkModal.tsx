import React, { useState, useEffect, useCallback } from 'react';
import {
  Share2,
  X,
  Link2,
  Lock,
  Flame,
  Eye,
  EyeOff,
  RefreshCw,
  Copy,
  Check,
  ShieldAlert,
  AlertTriangle,
  Trash2,
  Clock,
  FileText,
  Folder,
  StickyNote,
  Loader2,
  User,
  Globe,
  Info,
  Sparkles,
} from 'lucide-react';
import {
  SHARE_CUSTOM_SLUG_MAX_LENGTH,
  SHARE_CUSTOM_SLUG_MIN_LENGTH,
  SHARE_CUSTOM_SLUG_RE,
  SHARE_EXPIRATION_LABELS,
  SHARE_EXPIRATION_PRESETS,
  SHARE_MODE_LABELS,
  SHARE_PASSWORD_MAX_LENGTH,
  SHARE_PASSWORD_MIN_LENGTH,
  SHARE_RESERVED_SLUGS,
  SHARE_STATUS_LABELS,
  isValidCustomShareSlug,
  normalizeCustomShareSlug,
  suggestCustomShareSlug,
  validateCreateShareLinkInput,
} from '../../types/shareLinks';
import type {
  ShareExpirationPreset,
  ShareLinkMode,
  ShareLinkSummary,
  ShareResourceType,
} from '../../types/shareLinks';
import {
  copyTextToClipboard,
  createShareLink,
  listShareLinks,
  revokeShareLink,
} from '../../utils/shareApi';

interface ShareLinkModalProps {
  isOpen: boolean;
  resourceType: ShareResourceType;
  resourceId: string;
  resourceTitle: string;
  resourcePreviewable?: boolean;
  isQuarantine?: boolean;
  onClose: () => void;
  onNotify?: (message: string, type?: 'success' | 'error' | 'info') => void;
}

const READABLE_PASSWORD_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';

function generateReadablePassword(length = 10): string {
  const chars = READABLE_PASSWORD_CHARS;
  const result: string[] = [];
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    const bytes = new Uint32Array(length);
    window.crypto.getRandomValues(bytes);
    for (let i = 0; i < length; i++) {
      result.push(chars[bytes[i] % chars.length]);
    }
    return result.join('');
  }
  for (let i = 0; i < length; i++) {
    result.push(chars[Math.floor(Math.random() * chars.length)]);
  }
  return result.join('');
}

function formatDateTime(iso: string | null): string {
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

export const ShareLinkModal: React.FC<ShareLinkModalProps> = ({
  isOpen,
  resourceType,
  resourceId,
  resourceTitle,
  resourcePreviewable = false,
  isQuarantine = false,
  onClose,
  onNotify,
}) => {
  const [mode, setMode] = useState<ShareLinkMode>(isQuarantine ? 'password' : 'one_time');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [customSlug, setCustomSlug] = useState('');

  const [allowRead, setAllowRead] = useState(true);
  const [allowCopy, setAllowCopy] = useState(true);
  const [allowDownload, setAllowDownload] = useState(!isQuarantine);
  const [expiresIn, setExpiresIn] = useState<ShareExpirationPreset>('24h');

  const [links, setLinks] = useState<ShareLinkSummary[]>([]);
  const [isLoadingLinks, setIsLoadingLinks] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [lastCreatedLinkId, setLastCreatedLinkId] = useState<string | null>(null);
  const [sessionShareUrls, setSessionShareUrls] = useState<Record<string, string>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const resetDefaults = useCallback(() => {
    setMode(isQuarantine ? 'password' : 'one_time');
    setPassword('');
    setShowPassword(false);
    setCustomSlug('');
    setAllowRead(true);
    setAllowCopy(resourceType === 'note');
    setAllowDownload(!isQuarantine);
    setExpiresIn('24h');
    setErrorMsg(null);
    setLastCreatedLinkId(null);
    setSessionShareUrls({});
    setCopiedKey(null);
  }, [resourceType, isQuarantine]);

  const loadLinks = useCallback(async () => {
    if (!isOpen || !resourceId) return;
    setIsLoadingLinks(true);
    try {
      const items = await listShareLinks(resourceType, resourceId);
      setLinks(items);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Não foi possível carregar os links existentes.');
    } finally {
      setIsLoadingLinks(false);
    }
  }, [isOpen, resourceType, resourceId]);

  useEffect(() => {
    if (isOpen && resourceId) {
      resetDefaults();
      void loadLinks();
    } else {
      setLinks([]);
      setSessionShareUrls({});
      setLastCreatedLinkId(null);
      setPassword('');
      setCustomSlug('');
      setErrorMsg(null);
    }
  }, [isOpen, resourceId, resourceType, resetDefaults, loadLinks]);

  useEffect(() => {
    if (!isOpen) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [isOpen, onClose]);

  if (!isOpen || !resourceId) return null;

  const handleCopyUrl = async (url: string, key: string) => {
    const ok = await copyTextToClipboard(url);
    if (ok) {
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 2200);
      if (onNotify) {
        onNotify('Link copiado para a área de transferência!', 'success');
      }
    } else if (onNotify) {
      onNotify('Não foi possível copiar automaticamente. Selecione e copie o link.', 'info');
    }
  };

  const handleGeneratePassword = () => {
    const generated = generateReadablePassword(10);
    setPassword(generated);
    setShowPassword(true);
    setErrorMsg(null);
  };

  const effectiveMode: ShareLinkMode = isQuarantine ? 'password' : mode;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const payload = {
      resourceType,
      resourceId,
      mode: effectiveMode,
      password: effectiveMode === 'password' ? password : undefined,
      customSlug: customSlug.trim() ? customSlug : undefined,
      permissions: {
        allowRead: resourceType === 'note' ? true : allowRead,
        allowCopy: resourceType === 'note' ? allowCopy : false,
        allowDownload,
      },
      expiresIn,
    };

    const validation = validateCreateShareLinkInput(payload);
    if (!validation.valid) {
      setErrorMsg(validation.error);
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await createShareLink(validation.sanitized);
      const fullUrl = `${window.location.origin}${res.sharePath}`;
      setSessionShareUrls((prev) => ({
        ...prev,
        [res.link.id]: fullUrl,
      }));
      setLastCreatedLinkId(res.link.id);
      setLinks((prev) => [res.link, ...prev.filter((item) => item.id !== res.link.id)]);
      setPassword('');
      setShowPassword(false);
      setCustomSlug('');

      if (onNotify) {
        onNotify('Link de compartilhamento criado com sucesso!', 'success');
      }
    } catch (err: any) {
      const msg = err?.message || 'Erro ao criar link de compartilhamento.';
      setErrorMsg(msg);
      if (onNotify) {
        onNotify(msg, 'error');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRevoke = async (linkId: string) => {
    setRevokingId(linkId);
    setErrorMsg(null);
    try {
      const updated = await revokeShareLink(linkId);
      setLinks((prev) => prev.map((item) => (item.id === linkId ? updated : item)));
      if (onNotify) {
        onNotify('Link revogado com sucesso.', 'info');
      }
    } catch (err: any) {
      const msg = err?.message || 'Erro ao revogar link.';
      setErrorMsg(msg);
      if (onNotify) {
        onNotify(msg, 'error');
      }
    } finally {
      setRevokingId(null);
    }
  };

  const lastCreatedUrl = lastCreatedLinkId ? sessionShareUrls[lastCreatedLinkId] : undefined;
  const lastCreatedLink = lastCreatedLinkId
    ? links.find((item) => item.id === lastCreatedLinkId)
    : undefined;
  const suggestedSlug = suggestCustomShareSlug(resourceTitle);
  const trimmedCustomSlug = customSlug.trim();
  const normalizedSlugPreview = trimmedCustomSlug ? normalizeCustomShareSlug(customSlug) : '';
  const isCustomSlugPreviewValid =
    normalizedSlugPreview.length > 0 && isValidCustomShareSlug(normalizedSlugPreview);
  const customSlugHint = (() => {
    if (!trimmedCustomSlug) return null;
    if (normalizedSlugPreview.length < SHARE_CUSTOM_SLUG_MIN_LENGTH) {
      return `Informe pelo menos ${SHARE_CUSTOM_SLUG_MIN_LENGTH} caracteres (letras, números e hífen).`;
    }
    if (normalizedSlugPreview.length > SHARE_CUSTOM_SLUG_MAX_LENGTH) {
      return `Máximo de ${SHARE_CUSTOM_SLUG_MAX_LENGTH} caracteres.`;
    }
    if (!SHARE_CUSTOM_SLUG_RE.test(normalizedSlugPreview)) {
      return 'Use apenas letras, números e hífen (sem símbolos, espaços duplos ou hífen nas pontas).';
    }
    if (SHARE_RESERVED_SLUGS.has(normalizedSlugPreview)) {
      return 'Este endereço é reservado pelo sistema. Escolha outro nome.';
    }
    return null;
  })();

  const handleUseTitleSlug = () => {
    if (!suggestedSlug) return;
    setCustomSlug(suggestedSlug);
    setErrorMsg(null);
  };

  const showNonPreviewableWarning =
    resourceType === 'file' && allowRead && !allowDownload && !resourcePreviewable;
  const showFolderDownloadOnlyHint =
    resourceType === 'folder' && allowDownload && !allowRead;

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true">
      <div className="share-modal-card" tabIndex={-1} onClick={(e) => e.stopPropagation()}>
        <div className="share-modal-header">
          <div className="share-modal-title-wrap">
            <div className="share-modal-icon-badge">
              {resourceType === 'folder' ? <Folder size={20} /> : <Share2 size={20} />}
            </div>
            <div className="share-modal-title-text">
              <h2>
                Compartilhar{' '}
                {resourceType === 'note'
                  ? 'Anotação'
                  : resourceType === 'folder'
                    ? 'Pasta'
                    : 'Arquivo'}
              </h2>
              <p className="share-modal-subtitle" title={resourceTitle}>
                {resourceType === 'note' ? (
                  <StickyNote size={12} style={{ verticalAlign: 'middle', marginRight: 5 }} />
                ) : resourceType === 'folder' ? (
                  <Folder size={12} style={{ verticalAlign: 'middle', marginRight: 5 }} />
                ) : (
                  <FileText size={12} style={{ verticalAlign: 'middle', marginRight: 5 }} />
                )}
                {resourceTitle}
              </p>
            </div>
          </div>

          <button
            type="button"
            className="modal-close-btn"
            onClick={onClose}
            aria-label="Fechar modal de compartilhamento"
          >
            <X size={18} />
          </button>
        </div>

        <div className="share-modal-body">
          {errorMsg && (
            <div className="share-alert share-alert-error" role="alert">
              <AlertTriangle size={16} className="share-alert-icon" />
              <span>{errorMsg}</span>
            </div>
          )}

          {lastCreatedUrl && lastCreatedLinkId && (
            <div className="share-created-banner">
              <div className="share-created-banner-title">
                <Check size={16} />
                <span>Link criado e pronto para envio</span>
              </div>
              <div className="share-url-copy-box">
                <input
                  type="text"
                  readOnly
                  value={lastCreatedUrl}
                  className="share-url-input"
                  aria-label="URL do link compartilhado"
                  onFocus={(e) => e.target.select()}
                />
                <button
                  type="button"
                  className="share-btn-primary"
                  onClick={() => void handleCopyUrl(lastCreatedUrl, 'banner')}
                >
                  {copiedKey === 'banner' ? <Check size={15} /> : <Copy size={15} />}
                  <span>{copiedKey === 'banner' ? 'Copiado!' : 'Copiar link'}</span>
                </button>
              </div>
              <p className="share-created-warning">
                {lastCreatedLink?.customSlug
                  ? 'Link com endereço personalizado: este link permanece disponível para cópia na lista abaixo enquanto estiver ativo.'
                  : 'Por segurança (armazenamento hash-only), o endereço completo do link é exibido apenas agora enquanto esta janela permanecer aberta.'}
              </p>
            </div>
          )}

          {/* Seção: Criar Novo Link */}
          <form className="share-section-card" onSubmit={handleCreate}>
            <div className="share-section-heading">
              <h3>
                <Link2 size={16} />
                <span>Criar novo link</span>
              </h3>
              {isQuarantine && (
                <span className="share-badge share-badge-quarantine">
                  <ShieldAlert size={11} />
                  <span>Quarentena</span>
                </span>
              )}
            </div>

            {isQuarantine && (
              <div className="share-alert share-alert-quarantine" role="note">
                <ShieldAlert size={16} className="share-alert-icon" />
                <span>
                  <strong>Item em Quarentena:</strong> o compartilhamento externo exige proteção por{' '}
                  <strong>senha</strong> (modo uso único desabilitado). O download inicia
                  desmarcado por padrão e exigirá confirmação explícita de risco ao destinatário.
                </span>
              </div>
            )}

            <div>
              <span className="share-field-label">Modo de acesso</span>
              <div className="share-mode-grid">
                <button
                  type="button"
                  disabled={isQuarantine}
                  className={`share-mode-option ${effectiveMode === 'one_time' ? 'active' : ''} ${isQuarantine ? 'is-locked' : ''}`}
                  onClick={() => {
                    if (isQuarantine) return;
                    setMode('one_time');
                    setErrorMsg(null);
                  }}
                >
                  <Flame size={17} className="share-mode-option-icon" />
                  <div>
                    <span className="share-mode-option-title">Uso único</span>
                    <span className="share-mode-option-desc">
                      {isQuarantine
                        ? 'Indisponível para itens em quarentena.'
                        : 'Sem login; consumido permanentemente em 1 único acesso.'}
                    </span>
                  </div>
                </button>

                <button
                  type="button"
                  className={`share-mode-option ${effectiveMode === 'password' ? 'active' : ''}`}
                  onClick={() => {
                    setMode('password');
                    setErrorMsg(null);
                  }}
                >
                  <Lock size={17} className="share-mode-option-icon" />
                  <div>
                    <span className="share-mode-option-title">Com senha</span>
                    <span className="share-mode-option-desc">
                      {isQuarantine
                        ? 'Obrigatório para quarentena; exige a senha a cada acesso.'
                        : 'Múltiplos usos; exige a senha a cada acesso ou reload.'}
                    </span>
                  </div>
                </button>
              </div>
            </div>

            {effectiveMode === 'password' && (
              <div>
                <label className="share-field-label" htmlFor="share-link-password-input">
                  Senha de proteção ({SHARE_PASSWORD_MIN_LENGTH}–{SHARE_PASSWORD_MAX_LENGTH}{' '}
                  caracteres)
                </label>
                <div className="share-password-row">
                  <div className="share-password-input-wrap">
                    <input
                      id="share-link-password-input"
                      type={showPassword ? 'text' : 'password'}
                      className="share-input has-trailing-btn"
                      placeholder="Digite ou gere uma senha..."
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      minLength={SHARE_PASSWORD_MIN_LENGTH}
                      maxLength={SHARE_PASSWORD_MAX_LENGTH}
                      autoComplete="new-password"
                    />
                    <button
                      type="button"
                      className="share-input-trailing-btn"
                      onClick={() => setShowPassword((prev) => !prev)}
                      title={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                    >
                      {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                  <button
                    type="button"
                    className="share-btn-outline"
                    onClick={handleGeneratePassword}
                  >
                    <RefreshCw size={14} />
                    <span>Gerar senha</span>
                  </button>
                </div>
              </div>
            )}

            <div>
              <label className="share-field-label" htmlFor="share-link-custom-slug-input">
                Endereço personalizado (opcional)
              </label>
              <div className="share-slug-row">
                <div className="share-slug-input-group">
                  <span className="share-slug-prefix">/compartilhar/</span>
                  <input
                    id="share-link-custom-slug-input"
                    type="text"
                    className="share-slug-input"
                    placeholder="ex: manual-operacao"
                    value={customSlug}
                    onChange={(e) => {
                      setCustomSlug(e.target.value);
                      setErrorMsg(null);
                    }}
                    maxLength={SHARE_CUSTOM_SLUG_MAX_LENGTH}
                    autoComplete="off"
                    spellCheck={false}
                  />
                </div>
                <button
                  type="button"
                  className="share-btn-outline"
                  onClick={handleUseTitleSlug}
                  disabled={!suggestedSlug}
                  title={
                    suggestedSlug
                      ? `Usar "${suggestedSlug}"`
                      : 'Título sem caracteres suficientes para gerar endereço'
                  }
                >
                  <Sparkles size={14} />
                  <span>Usar título</span>
                </button>
              </div>

              {trimmedCustomSlug && (
                <p
                  className={`share-slug-preview ${isCustomSlugPreviewValid ? '' : 'is-invalid'}`}
                >
                  {isCustomSlugPreviewValid
                    ? `Prévia: ${window.location.origin}/compartilhar/${normalizedSlugPreview}`
                    : customSlugHint}
                </p>
              )}

              {effectiveMode === 'one_time' && trimmedCustomSlug.length > 0 && (
                <div className="share-alert share-alert-warning" style={{ marginTop: '0.55rem' }}>
                  <ShieldAlert size={16} className="share-alert-icon" />
                  <span>
                    Atenção: links de uso único não exigem senha. Um endereço previsível pode ser
                    aberto e consumido por outra pessoa na rede antes do destinatário. Para
                    conteúdos sensíveis, prefira link aleatório ou proteja com senha.
                  </span>
                </div>
              )}
            </div>

            <div>
              <span className="share-field-label">Permissões do link</span>
              <div className="share-permissions-list">
                {resourceType === 'note' ? (
                  <>
                    <label className="share-checkbox-row is-disabled">
                      <input type="checkbox" checked disabled readOnly />
                      <div>
                        <span>Ler conteúdo</span>
                        <span className="share-checkbox-hint">
                          Obrigatório para que o destinatário visualize a anotação (sem comentários).
                        </span>
                      </div>
                    </label>
                    <label className="share-checkbox-row">
                      <input
                        type="checkbox"
                        checked={allowCopy}
                        onChange={(e) => setAllowCopy(e.target.checked)}
                      />
                      <div>
                        <span>Permitir copiar texto</span>
                        <span className="share-checkbox-hint">
                          Quando desmarcado, bloqueia seleção e atalhos de cópia na visualização.
                        </span>
                      </div>
                    </label>
                    <label className="share-checkbox-row">
                      <input
                        type="checkbox"
                        checked={allowDownload}
                        onChange={(e) => setAllowDownload(e.target.checked)}
                      />
                      <div>
                        <span>Permitir baixar (.txt)</span>
                      </div>
                    </label>
                  </>
                ) : (
                  <>
                    <label className="share-checkbox-row">
                      <input
                        type="checkbox"
                        checked={allowRead}
                        onChange={(e) => setAllowRead(e.target.checked)}
                      />
                      <div>
                        <span>
                          {resourceType === 'folder'
                            ? 'Permitir visualizar arquivos'
                            : 'Permitir visualizar'}
                        </span>
                        <span className="share-checkbox-hint">
                          {isQuarantine
                            ? 'Inspeção segura somente leitura em texto puro (<pre>) para scripts/textos até 512 KB (binários ficam bloqueados).'
                            : resourceType === 'folder'
                              ? 'Exibe pré-visualização inline (PDF e imagens) dos arquivos compatíveis.'
                              : 'Exibe pré-visualização inline (PDF e imagens) e informações do arquivo.'}
                        </span>
                      </div>
                    </label>
                    <label className="share-checkbox-row">
                      <input
                        type="checkbox"
                        checked={allowDownload}
                        onChange={(e) => setAllowDownload(e.target.checked)}
                      />
                      <div>
                        <span>
                          {resourceType === 'folder'
                            ? 'Permitir baixar arquivos'
                            : 'Permitir baixar arquivo'}
                        </span>
                        {isQuarantine && (
                          <span className="share-checkbox-hint">
                            Mantém a extensão original e exige confirmação explícita de risco antes do download.
                          </span>
                        )}
                      </div>
                    </label>
                  </>
                )}
              </div>

              {showNonPreviewableWarning && (
                <div className="share-alert share-alert-warning" style={{ marginTop: '0.6rem' }}>
                  <ShieldAlert size={16} className="share-alert-icon" />
                  <span>
                    Este formato de arquivo não possui pré-visualização inline no navegador. Sem a
                    permissão de download, o destinatário verá apenas os detalhes do arquivo.
                  </span>
                </div>
              )}

              {showFolderDownloadOnlyHint && (
                <div className="share-alert share-alert-info" style={{ marginTop: '0.6rem' }}>
                  <Info size={16} className="share-alert-icon" />
                  <span>
                    O visitante poderá navegar na pasta para escolher os arquivos a baixar, mas a
                    pré-visualização inline ficará bloqueada.
                  </span>
                </div>
              )}
            </div>

            <div>
              <span className="share-field-label">Validade</span>
              <div className="share-expiration-pills" role="group" aria-label="Validade do link">
                {SHARE_EXPIRATION_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className={`share-exp-pill ${expiresIn === preset ? 'active' : ''}`}
                    onClick={() => setExpiresIn(preset)}
                  >
                    {SHARE_EXPIRATION_LABELS[preset]}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="submit"
                className="share-btn-primary"
                disabled={isSubmitting || (resourceType !== 'note' && !allowRead && !allowDownload)}
              >
                {isSubmitting ? (
                  <>
                    <Loader2 size={15} className="share-spin" />
                    <span>Gerando link...</span>
                  </>
                ) : (
                  <>
                    <Share2 size={15} />
                    <span>Gerar link de compartilhamento</span>
                  </>
                )}
              </button>
            </div>
          </form>

          {/* Seção: Links Existentes */}
          <div className="share-section-card">
            <div className="share-section-heading">
              <h3>
                <Clock size={16} />
                <span>Links gerados ({links.length})</span>
              </h3>
              <button
                type="button"
                className="share-btn-outline"
                onClick={() => void loadLinks()}
                disabled={isLoadingLinks}
                title="Atualizar lista de links"
              >
                <RefreshCw size={13} className={isLoadingLinks ? 'share-spin' : ''} />
                <span>Atualizar</span>
              </button>
            </div>

            {isLoadingLinks && links.length === 0 ? (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.5rem',
                  color: 'var(--muted)',
                  fontSize: '0.85rem',
                  padding: '0.5rem 0',
                }}
              >
                <Loader2 size={15} className="share-spin" />
                <span>Carregando links...</span>
              </div>
            ) : links.length === 0 ? (
              <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--muted)' }}>
                Nenhum link foi criado para este item ainda.
              </p>
            ) : (
              <div className="share-links-list">
                {links.map((link) => {
                  const copyUrl = link.customSlug
                    ? `${window.location.origin}/compartilhar/${link.customSlug}`
                    : sessionShareUrls[link.id];
                  const copyKey = `item-${link.id}`;

                  return (
                    <div key={link.id} className="share-link-item">
                      <div className="share-link-item-top">
                        <div className="share-link-badges">
                          {link.customSlug ? (
                            <span
                              className="share-custom-slug-chip"
                              title={`/compartilhar/${link.customSlug}`}
                            >
                              <span className="share-custom-slug-badge">Personalizado</span>
                              <span>/compartilhar/{link.customSlug}</span>
                            </span>
                          ) : (
                            <span className="share-token-prefix">{link.tokenPrefix}...</span>
                          )}
                          <span className={`share-badge share-badge-mode-${link.mode}`}>
                            {link.mode === 'one_time' ? <Flame size={11} /> : <Lock size={11} />}
                            <span>{SHARE_MODE_LABELS[link.mode]}</span>
                          </span>
                          <span className={`share-badge share-badge-status-${link.status}`}>
                            {SHARE_STATUS_LABELS[link.status]}
                          </span>
                        </div>

                        <div className="share-link-actions-row">
                          {copyUrl && link.status === 'active' && (
                            <button
                              type="button"
                              className="share-btn-outline"
                              style={{ padding: '0.28rem 0.6rem', fontSize: '0.75rem' }}
                              onClick={() => void handleCopyUrl(copyUrl, copyKey)}
                            >
                              {copiedKey === copyKey ? <Check size={12} /> : <Copy size={12} />}
                              <span>{copiedKey === copyKey ? 'Copiado!' : 'Copiar'}</span>
                            </button>
                          )}
                          {link.status === 'active' && (
                            <button
                              type="button"
                              className="share-btn-danger-ghost"
                              onClick={() => void handleRevoke(link.id)}
                              disabled={revokingId === link.id}
                            >
                              {revokingId === link.id ? (
                                <Loader2 size={12} className="share-spin" />
                              ) : (
                                <Trash2 size={12} />
                              )}
                              <span>Revogar</span>
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="share-link-badges">
                        {link.permissions.allowRead && (
                          <span className="share-perm-chip">
                            {resourceType === 'note' ? 'Leitura' : 'Visualização'}
                          </span>
                        )}
                        {resourceType === 'note' && link.permissions.allowCopy && (
                          <span className="share-perm-chip">Copiar</span>
                        )}
                        {link.permissions.allowDownload && (
                          <span className="share-perm-chip">Download</span>
                        )}
                      </div>

                      <div className="share-link-meta">
                        <span>Criado: {formatDateTime(link.createdAt)}</span>
                        <span>
                          Validade:{' '}
                          {link.expiresAt ? formatDateTime(link.expiresAt) : 'Sem expiração'}
                        </span>
                        <span>Acessos: {link.accessCount}</span>
                      </div>

                      {(link.usedAt || link.usedByName || link.usedByIp) && (
                        <div className="share-link-meta">
                          {link.usedAt && <span>Usado em: {formatDateTime(link.usedAt)}</span>}
                          {link.usedByName && (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              <User size={11} />
                              {link.usedByName}
                            </span>
                          )}
                          {link.usedByIp && (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              <Globe size={11} />
                              IP: {link.usedByIp}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
