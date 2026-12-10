import {
  BADGE_CANVAS_HEIGHT,
  BADGE_CANVAS_WIDTH,
  BadgeConfig,
  BadgeGender,
  BadgeRolePreset,
} from '../types/badges';

const LOGO_FONT_FAMILY = "'Playfair Display', Georgia, 'Times New Roman', serif";
const BODY_FONT_FAMILY = "'Plus Jakarta Sans', system-ui, sans-serif";

const COLOR_WHITE = '#FFFFFF';
const COLOR_NAVY_BG = '#021849';
const COLOR_NAVY_BRAND = '#071D49';
const COLOR_GOLD_RING = '#FFD22B';
const COLOR_GOLD_NAME = '#F9C827';
const COLOR_GOLD_LOGO = '#F5C518';
const COLOR_GOLD_LOGO_ACCENT = '#F2C94C';
const COLOR_PLACEHOLDER_BG = '#EEF2F7';
const COLOR_PLACEHOLDER_FG = '#94A3B8';

const HORIZON_Y = 756;
const PHOTO_CENTER_X = 500;
const PHOTO_CENTER_Y = 632;
const PHOTO_OUTER_RING_RADIUS = 368;
const PHOTO_INNER_RING_RADIUS = 350;
const PHOTO_CLIP_RADIUS = 308;

const NAME_Y = 1030;
const ROLE_Y = 1106;
const TEXT_MAX_WIDTH = 860;

export function formatBadgeRole(
  rolePreset: BadgeRolePreset,
  gender: BadgeGender,
  customRole?: string
): string {
  switch (rolePreset) {
    case 'operador_digital':
      return gender === 'feminino' ? 'OPERADORA DIGITAL' : 'OPERADOR DIGITAL';
    case 'operador_comercial':
      return gender === 'feminino' ? 'OPERADORA COMERCIAL' : 'OPERADOR COMERCIAL';
    case 'supervisor_digital':
      return gender === 'feminino' ? 'SUPERVISORA DIGITAL' : 'SUPERVISOR DIGITAL';
    case 'supervisor_comercial':
      return gender === 'feminino' ? 'SUPERVISORA COMERCIAL' : 'SUPERVISOR COMERCIAL';
    case 'gerente':
      return 'GERENTE';
    case 'customizado':
      return (customRole || '').trim().toUpperCase();
  }
}

export function sanitizeBadgeFileBaseName(rawName: string): string {
  return rawName
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

export function resolveUniqueBadgeFileName(
  rawName: string,
  existingFileNames: string[] = []
): string {
  const base = sanitizeBadgeFileBaseName(rawName) || 'CRACHA';
  const taken = new Set(existingFileNames.map((n) => n.toLowerCase()));
  let candidate = `${base}.png`;
  let counter = 2;
  while (taken.has(candidate.toLowerCase())) {
    candidate = `${base} (${counter}).png`;
    counter += 1;
  }
  return candidate;
}

function drawDottedRing(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  dotCount: number,
  dotRadius: number,
  color: string
): void {
  ctx.fillStyle = color;
  for (let i = 0; i < dotCount; i += 1) {
    const angle = (i / dotCount) * Math.PI * 2;
    const dx = cx + Math.cos(angle) * radius;
    const dy = cy + Math.sin(angle) * radius;
    ctx.beginPath();
    ctx.arc(dx, dy, dotRadius, 0, Math.PI * 2);
    ctx.fill();
  }
}

export function drawBenConsigLogo(
  ctx: CanvasRenderingContext2D,
  centerX = 500,
  centerY = 148,
  scale = 1
): void {
  ctx.save();
  ctx.translate(centerX, centerY);
  ctx.scale(scale, scale);

  const emblemRadius = 44;
  const emblemDiameter = emblemRadius * 2;
  const gap = 18;

  ctx.font = `800 66px ${LOGO_FONT_FAMILY}`;
  const benWidth = ctx.measureText('Ben').width;
  const consigWidth = ctx.measureText('Consig').width;
  const wordmarkWidth = benWidth + consigWidth;
  const totalWidth = emblemDiameter + gap + wordmarkWidth;

  const startX = -totalWidth / 2;
  const emblemCenterX = startX + emblemRadius;
  const wordmarkStartX = startX + emblemDiameter + gap;

  // Concentric golden beaded rings + delicate inner circle
  drawDottedRing(ctx, emblemCenterX, 0, emblemRadius, 28, 2.2, COLOR_GOLD_LOGO);
  drawDottedRing(ctx, emblemCenterX, 0, 36, 24, 1.4, COLOR_GOLD_LOGO_ACCENT);

  ctx.strokeStyle = COLOR_GOLD_LOGO_ACCENT;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(emblemCenterX, 0, 30, 0, Math.PI * 2);
  ctx.stroke();

  // Monogram "BC" centered inside the circular emblem
  ctx.font = `800 32px ${LOGO_FONT_FAMILY}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const bWidth = ctx.measureText('B').width;
  const cWidth = ctx.measureText('C').width;
  const monogramStartX = emblemCenterX - (bWidth + cWidth) / 2;

  ctx.fillStyle = COLOR_GOLD_LOGO;
  ctx.fillText('B', monogramStartX, 1);

  ctx.fillStyle = COLOR_NAVY_BRAND;
  ctx.fillText('C', monogramStartX + bWidth, 1);

  // Wordmark "BenConsig"
  ctx.font = `800 66px ${LOGO_FONT_FAMILY}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';

  ctx.fillStyle = COLOR_NAVY_BRAND;
  ctx.fillText('Ben', wordmarkStartX, 0);

  ctx.fillStyle = COLOR_GOLD_LOGO;
  ctx.fillText('Consig', wordmarkStartX + benWidth, 0);

  ctx.restore();
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function getImageDimensions(
  image: HTMLImageElement | ImageBitmap | null
): { width: number; height: number } {
  if (!image) {
    return { width: 0, height: 0 };
  }
  const width = 'naturalWidth' in image ? image.naturalWidth : image.width;
  const height = 'naturalHeight' in image ? image.naturalHeight : image.height;
  return {
    width: Number.isFinite(width) ? width : 0,
    height: Number.isFinite(height) ? height : 0,
  };
}

function fitFontSize(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxFontSize: number,
  minFontSize: number,
  maxWidth: number,
  buildFont: (size: number) => string
): number {
  let size = maxFontSize;
  while (size > minFontSize) {
    ctx.font = buildFont(size);
    if (ctx.measureText(text).width <= maxWidth) {
      break;
    }
    size -= 2;
  }
  const clampedSize = Math.max(minFontSize, size);
  ctx.font = buildFont(clampedSize);
  return clampedSize;
}

function drawPhotoPlaceholder(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = COLOR_PLACEHOLDER_BG;
  ctx.fillRect(
    PHOTO_CENTER_X - PHOTO_CLIP_RADIUS,
    PHOTO_CENTER_Y - PHOTO_CLIP_RADIUS,
    PHOTO_CLIP_RADIUS * 2,
    PHOTO_CLIP_RADIUS * 2
  );

  ctx.fillStyle = COLOR_PLACEHOLDER_FG;
  // Head
  ctx.beginPath();
  ctx.arc(PHOTO_CENTER_X, PHOTO_CENTER_Y - 56, 76, 0, Math.PI * 2);
  ctx.fill();

  // Shoulders
  ctx.beginPath();
  ctx.arc(PHOTO_CENTER_X, PHOTO_CENTER_Y + 248, 185, Math.PI, 0);
  ctx.closePath();
  ctx.fill();
}

function drawBottomWave(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = COLOR_GOLD_RING;
  ctx.beginPath();
  ctx.moveTo(0, 1200);
  ctx.bezierCurveTo(220, 1345, 520, 1340, 790, 1215);
  ctx.bezierCurveTo(895, 1168, 955, 1158, BADGE_CANVAS_WIDTH, 1165);
  ctx.lineTo(BADGE_CANVAS_WIDTH, BADGE_CANVAS_HEIGHT);
  ctx.lineTo(0, BADGE_CANVAS_HEIGHT);
  ctx.closePath();
  ctx.fill();
}

export function renderBadgeToCanvas(
  canvas: HTMLCanvasElement,
  config: BadgeConfig,
  photoImage: HTMLImageElement | ImageBitmap | null
): void {
  canvas.width = BADGE_CANVAS_WIDTH;
  canvas.height = BADGE_CANVAS_HEIGHT;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return;
  }

  // 1. Top white background (y: 0..756)
  ctx.fillStyle = COLOR_WHITE;
  ctx.fillRect(0, 0, BADGE_CANVAS_WIDTH, HORIZON_Y);

  // 2. Outer golden-yellow circle drawn BEFORE the bottom navy band so the
  //    golden halo sits crisp above the navy horizon and disappears cleanly below it.
  ctx.fillStyle = COLOR_GOLD_RING;
  ctx.beginPath();
  ctx.arc(PHOTO_CENTER_X, PHOTO_CENTER_Y, PHOTO_OUTER_RING_RADIUS, 0, Math.PI * 2);
  ctx.fill();

  // 3. Bottom deep navy band (y: 756..1414)
  ctx.fillStyle = COLOR_NAVY_BG;
  ctx.fillRect(0, HORIZON_Y, BADGE_CANVAS_WIDTH, BADGE_CANVAS_HEIGHT - HORIZON_Y);

  // 4. Deep navy inner ring around photo
  ctx.fillStyle = COLOR_NAVY_BG;
  ctx.beginPath();
  ctx.arc(PHOTO_CENTER_X, PHOTO_CENTER_Y, PHOTO_INNER_RING_RADIUS, 0, Math.PI * 2);
  ctx.fill();

  // 5. Brand header logo
  drawBenConsigLogo(ctx, 500, 146, 1);

  // 6. Clipped circular photo or silhouette placeholder
  ctx.save();
  ctx.beginPath();
  ctx.arc(PHOTO_CENTER_X, PHOTO_CENTER_Y, PHOTO_CLIP_RADIUS, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();

  const { width: imgW, height: imgH } = getImageDimensions(photoImage);
  if (photoImage && imgW > 0 && imgH > 0) {
    ctx.fillStyle = COLOR_WHITE;
    ctx.fillRect(
      PHOTO_CENTER_X - PHOTO_CLIP_RADIUS,
      PHOTO_CENTER_Y - PHOTO_CLIP_RADIUS,
      PHOTO_CLIP_RADIUS * 2,
      PHOTO_CLIP_RADIUS * 2
    );

    const zoom = clamp(
      Number.isFinite(config.transform.zoom) ? config.transform.zoom : 1,
      0.5,
      4
    );
    const offsetX = Number.isFinite(config.transform.offsetX) ? config.transform.offsetX : 0;
    const offsetY = Number.isFinite(config.transform.offsetY) ? config.transform.offsetY : 0;

    const diameter = PHOTO_CLIP_RADIUS * 2;
    const coverScale = Math.max(diameter / imgW, diameter / imgH) * zoom;
    const drawW = imgW * coverScale;
    const drawH = imgH * coverScale;
    const drawX = PHOTO_CENTER_X + offsetX - drawW / 2;
    const drawY = PHOTO_CENTER_Y + offsetY - drawH / 2;

    ctx.drawImage(photoImage, drawX, drawY, drawW, drawH);
  } else {
    drawPhotoPlaceholder(ctx);
  }
  ctx.restore();

  // 7. Collaborator Name
  const nameText = config.name.trim() || 'Nome do Colaborador';
  fitFontSize(
    ctx,
    nameText,
    74,
    32,
    TEXT_MAX_WIDTH,
    (size) => `800 ${size}px ${BODY_FONT_FAMILY}`
  );
  ctx.fillStyle = COLOR_GOLD_NAME;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(nameText, PHOTO_CENTER_X, NAME_Y);

  // 8. Inflected Role / Sector
  const roleText =
    formatBadgeRole(config.rolePreset, config.gender, config.customRole) || 'SETOR / CARGO';
  fitFontSize(
    ctx,
    roleText,
    40,
    20,
    TEXT_MAX_WIDTH,
    (size) => `700 ${size}px ${BODY_FONT_FAMILY}`
  );
  ctx.fillStyle = COLOR_WHITE;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(roleText, PHOTO_CENTER_X, ROLE_Y);

  // 9. Bottom golden S-wave
  drawBottomWave(ctx);
}

export async function exportBadgeCanvasToPngDataUrl(
  canvas: HTMLCanvasElement
): Promise<string> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await document.fonts.ready;
  }
  return canvas.toDataURL('image/png');
}
