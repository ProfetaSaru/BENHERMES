import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  IdCard,
  UploadCloud,
  Image as ImageIcon,
  RefreshCw,
  Trash2,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  User,
  Save,
  Download,
  FolderOpen,
  CheckCircle2,
  Loader2,
  Move,
  FileImage,
} from 'lucide-react';
import { AuthUser } from '../../types/auth';
import {
  BADGE_CANVAS_HEIGHT,
  BADGE_CANVAS_WIDTH,
  BADGE_ROLE_OPTIONS,
  BadgeConfig,
  BadgeGender,
  BadgePhotoTransform,
  BadgeRolePreset,
  DEFAULT_BADGE_TRANSFORM,
  SaveBadgeResponse,
} from '../../types/badges';
import {
  exportBadgeCanvasToPngDataUrl,
  formatBadgeRole,
  renderBadgeToCanvas,
  sanitizeBadgeFileBaseName,
} from '../../utils/badgeGenerator';
import { apiRequest } from '../../utils/apiClient';

export interface BadgesHubProps {
  currentUser: AuthUser;
  onNotify: (message: string, type?: 'success' | 'error' | 'info' | '') => void;
  onOpenFilesTab?: (folderId?: string) => void;
}

const ALLOWED_IMAGE_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const ALLOWED_IMAGE_EXTENSIONS = /\.(png|jpe?g|webp)$/i;
const MIN_ZOOM = 1;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.02;
const MIN_PAN = -350;
const MAX_PAN = 350;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundZoom(value: number): number {
  return Math.round(clamp(value, MIN_ZOOM, MAX_ZOOM) * 100) / 100;
}

export const BadgesHub: React.FC<BadgesHubProps> = ({
  currentUser: _currentUser,
  onNotify,
  onOpenFilesTab,
}) => {
  const [name, setName] = useState('');
  const [gender, setGender] = useState<BadgeGender>('feminino');
  const [rolePreset, setRolePreset] = useState<BadgeRolePreset>('operador_digital');
  const [customRole, setCustomRole] = useState('');
  const [transform, setTransform] = useState<BadgePhotoTransform>(DEFAULT_BADGE_TRANSFORM);

  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [photoFileName, setPhotoFileName] = useState<string | null>(null);
  const [photoImage, setPhotoImage] = useState<HTMLImageElement | null>(null);
  const [isDragActive, setIsDragActive] = useState(false);

  const [fontsVersion, setFontsVersion] = useState(0);
  const [isPanning, setIsPanning] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [lastSaved, setLastSaved] = useState<SaveBadgeResponse | null>(null);

  const photoInputRef = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragPanRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startOffsetX: number;
    startOffsetY: number;
  } | null>(null);

  useEffect(() => {
    return () => {
      if (photoUrl) {
        URL.revokeObjectURL(photoUrl);
      }
    };
  }, [photoUrl]);

  useEffect(() => {
    let active = true;
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (active) {
          setFontsVersion((prev) => prev + 1);
        }
      });
    }
    return () => {
      active = false;
    };
  }, []);

  const badgeConfig: BadgeConfig = useMemo(
    () => ({
      name,
      rolePreset,
      customRole,
      gender,
      transform,
    }),
    [name, rolePreset, customRole, gender, transform]
  );

  const resolvedRoleLabel = useMemo(
    () => formatBadgeRole(rolePreset, gender, customRole),
    [rolePreset, gender, customRole]
  );

  const previewFileBaseName = useMemo(
    () => sanitizeBadgeFileBaseName(name) || 'NOME',
    [name]
  );

  const downloadFileBaseName = useMemo(
    () => sanitizeBadgeFileBaseName(name) || 'CRACHA',
    [name]
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    renderBadgeToCanvas(canvas, badgeConfig, photoImage);
  }, [badgeConfig, photoImage, fontsVersion]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !photoImage) return;

    const handleNativeWheel = (event: WheelEvent) => {
      event.preventDefault();
      const delta = event.deltaY < 0 ? 0.08 : -0.08;
      setTransform((prev) => ({
        ...prev,
        zoom: roundZoom(prev.zoom + delta),
      }));
    };

    canvas.addEventListener('wheel', handleNativeWheel, { passive: false });
    return () => {
      canvas.removeEventListener('wheel', handleNativeWheel);
    };
  }, [photoImage]);

  const loadPhotoFile = useCallback(
    (file: File) => {
      const hasValidMime = ALLOWED_IMAGE_MIME_TYPES.has(file.type.toLowerCase());
      const hasValidExt = ALLOWED_IMAGE_EXTENSIONS.test(file.name);
      if (!hasValidMime && !hasValidExt) {
        onNotify('Formato inválido. Envie uma imagem PNG, JPG ou WebP.', 'error');
        return;
      }

      const nextUrl = URL.createObjectURL(file);
      const img = new window.Image();
      img.onload = () => {
        setPhotoUrl(nextUrl);
        setPhotoFileName(file.name);
        setPhotoImage(img);
        setTransform(DEFAULT_BADGE_TRANSFORM);
        setLastSaved(null);
      };
      img.onerror = () => {
        URL.revokeObjectURL(nextUrl);
        onNotify('Não foi possível carregar a imagem selecionada.', 'error');
      };
      img.src = nextUrl;
    },
    [onNotify]
  );

  const handlePhotoInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      loadPhotoFile(file);
    }
    e.target.value = '';
  };

  const handlePhotoDropZoneDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragActive(true);
  };

  const handlePhotoDropZoneDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragActive(false);
  };

  const handlePhotoDropZoneDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      loadPhotoFile(file);
    }
  };

  const handleRemovePhoto = () => {
    setPhotoUrl(null);
    setPhotoFileName(null);
    setPhotoImage(null);
    setTransform(DEFAULT_BADGE_TRANSFORM);
    if (photoInputRef.current) {
      photoInputRef.current.value = '';
    }
  };

  const handleResetAll = () => {
    handleRemovePhoto();
    setName('');
    setCustomRole('');
    setLastSaved(null);
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!photoImage || !canvasRef.current) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragPanRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startOffsetX: transform.offsetX,
      startOffsetY: transform.offsetY,
    };
    setIsPanning(true);
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pan = dragPanRef.current;
    const canvas = canvasRef.current;
    if (!pan || pan.pointerId !== e.pointerId || !canvas) return;

    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width > 0 ? BADGE_CANVAS_WIDTH / rect.width : 1;
    const scaleY = rect.height > 0 ? BADGE_CANVAS_HEIGHT / rect.height : 1;

    const deltaX = (e.clientX - pan.startClientX) * scaleX;
    const deltaY = (e.clientY - pan.startClientY) * scaleY;

    setTransform((prev) => ({
      ...prev,
      offsetX: Math.round(clamp(pan.startOffsetX + deltaX, MIN_PAN, MAX_PAN)),
      offsetY: Math.round(clamp(pan.startOffsetY + deltaY, MIN_PAN, MAX_PAN)),
    }));
  };

  const endCanvasPan = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pan = dragPanRef.current;
    if (!pan || pan.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragPanRef.current = null;
    setIsPanning(false);
  };

  const renderAndExportCanvas = async (): Promise<string> => {
    const canvas = canvasRef.current;
    if (!canvas) {
      throw new Error('Pré-visualização do crachá indisponível.');
    }
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      await document.fonts.ready;
    }
    renderBadgeToCanvas(canvas, badgeConfig, photoImage);
    return exportBadgeCanvasToPngDataUrl(canvas);
  };

  const handleSaveToCrachas = async () => {
    if (isSaving) return;

    if (!photoImage) {
      onNotify('Adicione a foto do colaborador antes de salvar o crachá.', 'error');
      return;
    }
    if (!name.trim()) {
      onNotify('Informe o nome do colaborador.', 'error');
      return;
    }
    if (rolePreset === 'customizado' && !customRole.trim()) {
      onNotify('Informe o cargo customizado.', 'error');
      return;
    }

    setIsSaving(true);
    try {
      const imageBase64 = await renderAndExportCanvas();
      const response = await apiRequest<SaveBadgeResponse>('/api/crachas/save', {
        method: 'POST',
        body: {
          name: name.trim(),
          roleLabel: resolvedRoleLabel,
          gender,
          imageBase64,
        },
      });
      setLastSaved(response);
      onNotify(`Crachá "${response.file.name}" salvo na pasta Crachás!`, 'success');
    } catch (err: any) {
      onNotify(err?.message || 'Erro ao salvar crachá na pasta Crachás.', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDownloadPng = async () => {
    try {
      const dataUrl = await renderAndExportCanvas();
      const anchor = document.createElement('a');
      anchor.href = dataUrl;
      anchor.download = `${downloadFileBaseName}.png`;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
    } catch (err: any) {
      onNotify(err?.message || 'Erro ao exportar PNG do crachá.', 'error');
    }
  };

  return (
    <div className="badges-hub-root">
      <header className="formatter-header">
        <div className="formatter-header-info">
          <p className="eyebrow">IDENTIDADE VISUAL • BENCONSIG</p>
          <h1>
            <IdCard size={32} />
            Gerador de Crachás
          </h1>
          <p>
            Configure a foto, o nome e o cargo do colaborador com pré-visualização em tempo real e
            salve diretamente em PNG na pasta exclusiva <strong>Crachás</strong>.
          </p>
        </div>
      </header>

      <input
        ref={photoInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        style={{ display: 'none' }}
        onChange={handlePhotoInputChange}
      />

      <div className="badges-workspace">
        {/* Coluna Esquerda: Formulário e Controles */}
        <div className="badges-controls-column">
          {/* 1. Upload de Foto */}
          <section className="badges-card" aria-label="Upload de Foto">
            <div className="badges-card-header">
              <h2 className="badges-card-title">
                <ImageIcon size={18} />
                Upload de Foto
              </h2>
              <span className="badges-card-step">Passo 1</span>
            </div>

            {!photoUrl ? (
              <div
                role="button"
                tabIndex={0}
                className={`badges-photo-dropzone ${isDragActive ? 'is-drag-active' : ''}`}
                onClick={() => photoInputRef.current?.click()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    photoInputRef.current?.click();
                  }
                }}
                onDragOver={handlePhotoDropZoneDragOver}
                onDragLeave={handlePhotoDropZoneDragLeave}
                onDrop={handlePhotoDropZoneDrop}
              >
                <div className="badges-photo-dropzone-icon">
                  <UploadCloud size={26} />
                </div>
                <span className="badges-photo-dropzone-title">
                  Clique para escolher ou arraste a foto aqui
                </span>
                <span className="badges-photo-dropzone-sub">
                  Formatos aceitos: PNG, JPG ou WebP
                </span>
              </div>
            ) : (
              <div
                className={`badges-photo-selected ${isDragActive ? 'is-drag-active' : ''}`}
                onDragOver={handlePhotoDropZoneDragOver}
                onDragLeave={handlePhotoDropZoneDragLeave}
                onDrop={handlePhotoDropZoneDrop}
              >
                <div className="badges-photo-selected-info">
                  <img
                    src={photoUrl}
                    alt={photoFileName || 'Foto selecionada'}
                    className="badges-photo-thumb"
                  />
                  <div className="badges-photo-meta">
                    <span className="badges-photo-filename" title={photoFileName || undefined}>
                      {photoFileName || 'Foto carregada'}
                    </span>
                    {photoImage && (
                      <span className="badges-photo-dims">
                        {photoImage.naturalWidth} × {photoImage.naturalHeight} px
                      </span>
                    )}
                  </div>
                </div>
                <div className="badges-photo-actions">
                  <button
                    type="button"
                    className="badges-btn badges-btn-secondary badges-btn-sm"
                    onClick={() => photoInputRef.current?.click()}
                  >
                    <RefreshCw size={14} />
                    Trocar Foto
                  </button>
                  <button
                    type="button"
                    className="badges-btn badges-btn-danger-outline badges-btn-sm"
                    onClick={handleRemovePhoto}
                  >
                    <Trash2 size={14} />
                    Remover
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* 2. Enquadramento da Foto */}
          <section className="badges-card" aria-label="Enquadramento da Foto">
            <div className="badges-card-header">
              <h2 className="badges-card-title">
                <Move size={18} />
                Enquadramento da Foto
              </h2>
              <span className="badges-card-step">Passo 2</span>
            </div>

            <div className={`badges-framing-controls ${!photoImage ? 'is-disabled' : ''}`}>
              <div className="badges-slider-group">
                <div className="badges-slider-header">
                  <label className="badges-slider-label" htmlFor="badge-zoom-slider">
                    Zoom
                  </label>
                  <span className="badges-slider-value">{Math.round(transform.zoom * 100)}%</span>
                </div>
                <div className="badges-zoom-control">
                  <button
                    type="button"
                    className="badges-step-btn"
                    title="Diminuir zoom"
                    aria-label="Diminuir zoom"
                    disabled={!photoImage || transform.zoom <= MIN_ZOOM}
                    onClick={() =>
                      setTransform((prev) => ({
                        ...prev,
                        zoom: roundZoom(prev.zoom - 0.1),
                      }))
                    }
                  >
                    <ZoomOut size={15} />
                  </button>
                  <input
                    id="badge-zoom-slider"
                    type="range"
                    className="badges-range-input"
                    min={MIN_ZOOM}
                    max={MAX_ZOOM}
                    step={ZOOM_STEP}
                    disabled={!photoImage}
                    value={transform.zoom}
                    onChange={(e) =>
                      setTransform((prev) => ({
                        ...prev,
                        zoom: roundZoom(parseFloat(e.target.value)),
                      }))
                    }
                  />
                  <button
                    type="button"
                    className="badges-step-btn"
                    title="Aumentar zoom"
                    aria-label="Aumentar zoom"
                    disabled={!photoImage || transform.zoom >= MAX_ZOOM}
                    onClick={() =>
                      setTransform((prev) => ({
                        ...prev,
                        zoom: roundZoom(prev.zoom + 0.1),
                      }))
                    }
                  >
                    <ZoomIn size={15} />
                  </button>
                </div>
              </div>

              <div className="badges-slider-row">
                <div className="badges-slider-group">
                  <div className="badges-slider-header">
                    <label className="badges-slider-label" htmlFor="badge-offset-x">
                      Posição Horizontal (X)
                    </label>
                    <span className="badges-slider-value">{transform.offsetX} px</span>
                  </div>
                  <input
                    id="badge-offset-x"
                    type="range"
                    className="badges-range-input"
                    min={MIN_PAN}
                    max={MAX_PAN}
                    step={1}
                    disabled={!photoImage}
                    value={transform.offsetX}
                    onChange={(e) =>
                      setTransform((prev) => ({
                        ...prev,
                        offsetX: parseInt(e.target.value, 10),
                      }))
                    }
                  />
                </div>

                <div className="badges-slider-group">
                  <div className="badges-slider-header">
                    <label className="badges-slider-label" htmlFor="badge-offset-y">
                      Posição Vertical (Y)
                    </label>
                    <span className="badges-slider-value">{transform.offsetY} px</span>
                  </div>
                  <input
                    id="badge-offset-y"
                    type="range"
                    className="badges-range-input"
                    min={MIN_PAN}
                    max={MAX_PAN}
                    step={1}
                    disabled={!photoImage}
                    value={transform.offsetY}
                    onChange={(e) =>
                      setTransform((prev) => ({
                        ...prev,
                        offsetY: parseInt(e.target.value, 10),
                      }))
                    }
                  />
                </div>
              </div>

              <div className="badges-framing-footer">
                <p className="badges-helper-tip">
                  Você também pode arrastar a foto ou usar o scroll diretamente sobre a pré-visualização.
                </p>
                <button
                  type="button"
                  className="badges-btn badges-btn-secondary badges-btn-sm"
                  disabled={!photoImage}
                  onClick={() => setTransform(DEFAULT_BADGE_TRANSFORM)}
                >
                  <RotateCcw size={14} />
                  Centralizar Foto
                </button>
              </div>
            </div>
          </section>

          {/* 3. Dados do Colaborador */}
          <section className="badges-card" aria-label="Dados do Colaborador">
            <div className="badges-card-header">
              <h2 className="badges-card-title">
                <User size={18} />
                Dados do Colaborador
              </h2>
              <span className="badges-card-step">Passo 3</span>
            </div>

            <div className="badges-form-grid">
              <div className="badges-field">
                <label className="badges-field-label" htmlFor="badge-collaborator-name">
                  <span>
                    Nome da pessoa <span className="badges-required-mark">*</span>
                  </span>
                </label>
                <input
                  id="badge-collaborator-name"
                  type="text"
                  className="badges-input"
                  placeholder="Ex: Ana Silva"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={80}
                />
                <div className="badges-filename-chip">
                  <FileImage size={13} />
                  <span>
                    Arquivo em Arquivos › Crachás:{' '}
                    <strong>{previewFileBaseName}.png</strong>
                  </span>
                </div>
              </div>

              <div className="badges-field">
                <span className="badges-field-label">Gênero</span>
                <div className="badges-segmented" role="group" aria-label="Gênero">
                  <button
                    type="button"
                    className={`badges-segmented-btn ${gender === 'feminino' ? 'is-active' : ''}`}
                    aria-pressed={gender === 'feminino'}
                    onClick={() => setGender('feminino')}
                  >
                    Feminino
                  </button>
                  <button
                    type="button"
                    className={`badges-segmented-btn ${gender === 'masculino' ? 'is-active' : ''}`}
                    aria-pressed={gender === 'masculino'}
                    onClick={() => setGender('masculino')}
                  >
                    Masculino
                  </button>
                </div>
              </div>

              <div className="badges-field">
                <span className="badges-field-label">Setor / Cargo</span>
                <div className="badges-role-grid" role="group" aria-label="Setor ou Cargo">
                  {BADGE_ROLE_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`badges-role-option ${rolePreset === opt.id ? 'is-active' : ''}`}
                      aria-pressed={rolePreset === opt.id}
                      onClick={() => setRolePreset(opt.id)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div className="badges-resolved-role-row">
                  <span className="badges-resolved-role-label">Cargo no crachá:</span>
                  <span className="badges-resolved-role-pill">
                    {resolvedRoleLabel || 'CARGO CUSTOMIZADO'}
                  </span>
                </div>
              </div>

              {rolePreset === 'customizado' && (
                <div className="badges-field">
                  <label className="badges-field-label" htmlFor="badge-custom-role">
                    <span>
                      Cargo Customizado <span className="badges-required-mark">*</span>
                    </span>
                  </label>
                  <input
                    id="badge-custom-role"
                    type="text"
                    className="badges-input"
                    placeholder="Ex: Analista Administrativo"
                    value={customRole}
                    onChange={(e) => setCustomRole(e.target.value)}
                    maxLength={60}
                  />
                </div>
              )}
            </div>
          </section>

          {/* 4. Ações e Confirmação */}
          <section className="badges-card badges-actions-card" aria-label="Ações de Exportação">
            <div className="badges-actions-row">
              <button
                type="button"
                className="badges-btn badges-btn-primary"
                disabled={isSaving}
                onClick={() => void handleSaveToCrachas()}
              >
                {isSaving ? (
                  <>
                    <Loader2 size={16} className="badges-spin" />
                    Salvando na pasta Crachás...
                  </>
                ) : (
                  <>
                    <Save size={16} />
                    Salvar na pasta Crachás
                  </>
                )}
              </button>

              <button
                type="button"
                className="badges-btn badges-btn-secondary"
                disabled={isSaving}
                onClick={() => void handleDownloadPng()}
              >
                <Download size={16} />
                Baixar PNG
              </button>

              <button
                type="button"
                className="badges-btn badges-btn-subtle"
                disabled={isSaving}
                onClick={handleResetAll}
              >
                <RotateCcw size={14} />
                Limpar / Novo Crachá
              </button>
            </div>

            {lastSaved && (
              <div className="badges-saved-banner" role="status">
                <div className="badges-saved-banner-header">
                  <CheckCircle2 size={19} className="badges-saved-banner-icon" />
                  <div>
                    <div className="badges-saved-banner-title">
                      Crachá salvo com sucesso em Arquivos › {lastSaved.folder.name}
                    </div>
                    <div className="badges-saved-banner-sub">
                      Arquivo gerado: <strong>{lastSaved.file.name}</strong>
                    </div>
                  </div>
                </div>
                <div className="badges-saved-banner-actions">
                  {onOpenFilesTab && (
                    <button
                      type="button"
                      className="badges-btn badges-btn-secondary badges-btn-sm"
                      onClick={() => onOpenFilesTab(lastSaved.folder.id)}
                    >
                      <FolderOpen size={14} />
                      Abrir pasta Crachás
                    </button>
                  )}
                  <button
                    type="button"
                    className="badges-btn badges-btn-secondary badges-btn-sm"
                    onClick={() => void handleDownloadPng()}
                  >
                    <Download size={14} />
                    Baixar PNG
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>

        {/* Coluna Direita: Pré-visualização Interativa */}
        <aside className="badges-preview-column" aria-label="Pré-visualização do Crachá">
          <div className="badges-preview-card">
            <div className="badges-card-header">
              <h2 className="badges-card-title">
                <IdCard size={18} />
                Pré-visualização em Tempo Real
              </h2>
              <span className="badges-card-step">
                {BADGE_CANVAS_WIDTH} × {BADGE_CANVAS_HEIGHT} px
              </span>
            </div>

            <div className="badges-preview-stage">
              <div className="badges-canvas-wrap">
                <canvas
                  ref={canvasRef}
                  width={BADGE_CANVAS_WIDTH}
                  height={BADGE_CANVAS_HEIGHT}
                  className={`badges-canvas ${photoImage ? 'is-interactive' : ''} ${
                    isPanning ? 'is-panning' : ''
                  }`}
                  onPointerDown={handleCanvasPointerDown}
                  onPointerMove={handleCanvasPointerMove}
                  onPointerUp={endCanvasPan}
                  onPointerCancel={endCanvasPan}
                />
              </div>
            </div>

            <div className="badges-preview-meta">
              <span>
                {photoImage
                  ? 'Arraste para posicionar ou use o scroll para ajustar o zoom.'
                  : 'Adicione uma foto para habilitar o ajuste direto no crachá.'}
              </span>
              <span>PNG Alta Resolução</span>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
};
