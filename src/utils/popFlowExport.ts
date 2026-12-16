import {
  POP_STEP_TYPE_LABELS,
  type GestaoPop,
  type PopStep,
  type PopStepType,
} from '../types/gestao';
import { buildPopFlowGraph, type PopFlowEdge, type PopFlowGraph } from './popFlowGraph';
import type { PopFlowLayoutResult, PopLayoutNode } from './popFlowLayout';
import { formatDurationMinutes } from './gestao';

export type PopFlowExportTheme = 'light' | 'dark';

export interface PopFlowMermaidOptions {
  direction?: 'TD' | 'LR';
  title?: string;
}

export type MermaidExportOptions = PopFlowMermaidOptions;

export interface PopFlow2dSvgOptions {
  title?: string;
  compact?: boolean;
  theme: PopFlowExportTheme;
  availablePopMap?: ReadonlyMap<string, Pick<GestaoPop, 'id' | 'code' | 'title'>>;
}

const LIGHT_THEME_TOKENS: Readonly<Record<string, string>> = {
  '--bg-page': '#f4f7fc',
  '--paper': '#ffffff',
  '--paper-surface': '#f8fafc',
  '--ink': '#0f172a',
  '--ink-secondary': '#334155',
  '--muted': '#64748b',
  '--line': '#e2e8f0',
  '--line-strong': '#cbd5e1',
  '--surface': '#ffffff',
  '--border': '#e2e8f0',
  '--bg': '#f8fafc',
  '--blue': '#1d4ed8',
  '--blue-dark': '#1e40af',
  '--blue-soft': '#eff6ff',
  '--blue-hover': '#2563eb',
  '--yellow': '#eab308',
  '--yellow-hover': '#ca8a04',
  '--yellow-soft': '#fefce8',
  '--red': '#ef4444',
  '--red-soft': '#fef2f2',
  '--green': '#10b981',
  '--green-soft': '#ecfdf5',
  '--amber': '#f59e0b',
  '--amber-soft': '#fffbeb',
};

const DARK_THEME_TOKENS: Readonly<Record<string, string>> = {
  '--bg-page': '#000000',
  '--paper': '#0b1329',
  '--paper-surface': '#0f1b3b',
  '--ink': '#f8fafc',
  '--ink-secondary': '#cbd5e1',
  '--muted': '#94a3b8',
  '--line': '#172554',
  '--line-strong': '#1e3a8a',
  '--surface': '#0b1329',
  '--border': '#172554',
  '--bg': '#0f1b3b',
  '--blue': '#3b82f6',
  '--blue-dark': '#1d4ed8',
  '--blue-soft': 'rgba(59, 130, 246, 0.18)',
  '--blue-hover': '#60a5fa',
  '--yellow': '#facc15',
  '--yellow-hover': '#eab308',
  '--yellow-soft': 'rgba(250, 204, 21, 0.15)',
  '--red': '#f87171',
  '--red-soft': 'rgba(239, 68, 68, 0.15)',
  '--green': '#34d399',
  '--green-soft': 'rgba(16, 185, 129, 0.15)',
  '--amber': '#fbbf24',
  '--amber-soft': 'rgba(245, 158, 11, 0.15)',
};

const MERMAID_CLASS_DEFS: Readonly<Record<PopStepType, string>> = {
  inicio: 'fill:#ecfdf5,stroke:#10b981,color:#065f46,stroke-width:2px',
  acao: 'fill:#eff6ff,stroke:#1d4ed8,color:#1e3a8a,stroke-width:1.5px',
  decisao: 'fill:#fffbeb,stroke:#f59e0b,color:#92400e,stroke-width:2px',
  espera: 'fill:#f0f9ff,stroke:#0284c7,color:#075985,stroke-width:1.5px',
  alerta: 'fill:#fef2f2,stroke:#ef4444,color:#991b1b,stroke-width:2px',
  documento: 'fill:#f5f3ff,stroke:#7c3aed,color:#4c1d95,stroke-width:1.5px',
  subpop: 'fill:#eef2ff,stroke:#4f46e5,color:#312e81,stroke-width:2px',
  fim: 'fill:#f1f5f9,stroke:#334155,color:#0f172a,stroke-width:2px',
};

function escapeMermaidText(raw: string): string {
  return raw
    .replace(/\r\n|\r|\n/g, ' ')
    .replace(/"/g, "'")
    .replace(/\|/g, '/')
    .replace(/[[\]{}()<>`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatMermaidNode(nodeId: string, step: PopStep, stepNumber: number): string {
  const fallbackTitle = POP_STEP_TYPE_LABELS[step.type] ?? `Etapa ${stepNumber}`;
  const cleanTitle = escapeMermaidText(step.title.trim() || fallbackTitle);
  const minutesSuffix =
    typeof step.estimatedMinutes === 'number' &&
    Number.isFinite(step.estimatedMinutes) &&
    step.estimatedMinutes > 0
      ? ` (${step.estimatedMinutes} min)`
      : '';
  const label = `#${stepNumber} ${cleanTitle}${minutesSuffix}`;

  switch (step.type) {
    case 'inicio':
    case 'fim':
    case 'espera':
      return `${nodeId}(["${label}"])`;
    case 'decisao':
      return `${nodeId}{"${label}"}`;
    case 'alerta':
      return `${nodeId}{{"${label}"}}`;
    case 'documento':
      return `${nodeId}[/"${label}"/]`;
    case 'subpop':
      return `${nodeId}[["${label}"]]`;
    case 'acao':
    default:
      return `${nodeId}["${label}"]`;
  }
}

function formatMermaidEdge(edge: PopFlowEdge): string {
  const src = `S${edge.sourceIndex + 1}`;
  const tgt = `S${edge.targetIndex + 1}`;
  const isDashed = edge.branch === 'no' || edge.kind === 'loop';
  const arrow = isDashed ? '-.->' : '-->';

  let rawLabel = '';
  if (edge.branch === 'yes') {
    const detail = edge.label?.trim();
    rawLabel = !detail || detail.toLowerCase() === 'sim' ? 'Sim' : `Sim: ${detail}`;
  } else if (edge.branch === 'no') {
    const detail = edge.label?.trim();
    rawLabel =
      !detail || detail.toLowerCase() === 'não' || detail.toLowerCase() === 'nao'
        ? 'Não'
        : `Não: ${detail}`;
  } else if (edge.kind === 'loop') {
    rawLabel = 'Retorno';
  } else if (edge.kind === 'skip') {
    rawLabel = 'Salto';
  }

  const escapedLabel = escapeMermaidText(rawLabel);
  if (escapedLabel) {
    return `  ${src} ${arrow}|"${escapedLabel}"| ${tgt}`;
  }
  return `  ${src} ${arrow} ${tgt}`;
}

/**
 * Gera código Mermaid (`flowchart TD` ou `flowchart LR`) para as etapas do POP.
 */
export function buildPopFlowMermaid(
  steps: readonly PopStep[],
  options: PopFlowMermaidOptions = {}
): string {
  const direction = options.direction ?? 'TD';
  const graph = buildPopFlowGraph(steps);
  const lines: string[] = [];

  if (options.title?.trim()) {
    lines.push(`%% ${escapeMermaidText(options.title.trim())}`);
  }

  lines.push(`flowchart ${direction}`);

  if (graph.orderedSteps.length === 0) {
    lines.push('  empty(["Nenhuma etapa cadastrada"])');
    return lines.join('\n');
  }

  const nodesByType = new Map<PopStepType, string[]>();

  graph.orderedSteps.forEach((step, index) => {
    const nodeId = `S${index + 1}`;
    lines.push(`  ${formatMermaidNode(nodeId, step, index + 1)}`);
    const bucket = nodesByType.get(step.type) ?? [];
    bucket.push(nodeId);
    nodesByType.set(step.type, bucket);
  });

  if (graph.edges.length > 0) {
    lines.push('');
    for (const edge of graph.edges) {
      lines.push(formatMermaidEdge(edge));
    }
  }

  lines.push('');
  for (const [stepType, nodeIds] of nodesByType.entries()) {
    lines.push(`  classDef ${stepType} ${MERMAID_CLASS_DEFS[stepType]}`);
    lines.push(`  class ${nodeIds.join(',')} ${stepType}`);
  }

  return lines.join('\n');
}

function resolveCssToken(
  tokenName: string,
  fallback: string | undefined,
  theme: PopFlowExportTheme
): string {
  const tokenMap = theme === 'dark' ? DARK_THEME_TOKENS : LIGHT_THEME_TOKENS;

  if (typeof document !== 'undefined' && typeof getComputedStyle === 'function') {
    const docTheme =
      document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    if (docTheme === theme) {
      const computed = getComputedStyle(document.documentElement)
        .getPropertyValue(tokenName)
        .trim();
      if (computed) {
        return computed;
      }
    }
  }

  if (tokenMap[tokenName]) {
    return tokenMap[tokenName];
  }

  return fallback?.trim() || (theme === 'dark' ? '#f8fafc' : '#0f172a');
}

function replaceCssVarsInString(value: string, theme: PopFlowExportTheme): string {
  if (!value.includes('var(')) return value;
  const pattern = /var\(\s*(--[a-zA-Z0-9-_]+)\s*(?:,\s*([^)]+))?\)/g;
  let result = value;
  for (let pass = 0; pass < 3 && result.includes('var('); pass += 1) {
    result = result.replace(pattern, (_match, tokenName: string, fallback?: string) =>
      resolveCssToken(tokenName, fallback, theme)
    );
  }
  return result;
}

function parseSvgDimensions(svgElement: SVGSVGElement): {
  width: number;
  height: number;
  viewBox: string;
} {
  const rawViewBox = svgElement.getAttribute('viewBox')?.trim() || '';
  const vbParts = rawViewBox
    .split(/[\s,]+/)
    .map(Number)
    .filter((n) => Number.isFinite(n));

  const attrWidth = Number.parseFloat(svgElement.getAttribute('width') || '');
  const attrHeight = Number.parseFloat(svgElement.getAttribute('height') || '');

  const rect =
    typeof svgElement.getBoundingClientRect === 'function'
      ? svgElement.getBoundingClientRect()
      : { width: 0, height: 0 };

  const width =
    (Number.isFinite(attrWidth) && attrWidth > 0 ? attrWidth : 0) ||
    (vbParts.length === 4 && vbParts[2] > 0 ? vbParts[2] : 0) ||
    (rect.width > 0 ? Math.ceil(rect.width) : 800);

  const height =
    (Number.isFinite(attrHeight) && attrHeight > 0 ? attrHeight : 0) ||
    (vbParts.length === 4 && vbParts[3] > 0 ? vbParts[3] : 0) ||
    (rect.height > 0 ? Math.ceil(rect.height) : 600);

  const viewBox = rawViewBox || `0 0 ${width} ${height}`;
  return { width, height, viewBox };
}

/**
 * Serializa um `<svg>` do fluxograma em SVG standalone compatível com tema claro/escuro,
 * resolvendo `var(--token)` para cores concretas e adicionando fundo explícito.
 */
export function serializePopFlowSvgStandalone(
  svgElement: SVGSVGElement,
  theme: PopFlowExportTheme
): string {
  const clone = svgElement.cloneNode(true) as SVGSVGElement;
  const { width, height, viewBox } = parseSvgDimensions(svgElement);

  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
  clone.setAttribute('width', String(width));
  clone.setAttribute('height', String(height));
  clone.setAttribute('viewBox', viewBox);

  const elements: Element[] = [clone, ...Array.from(clone.querySelectorAll('*'))];
  for (const el of elements) {
    for (const attr of Array.from(el.attributes)) {
      if (attr.value.includes('var(')) {
        el.setAttribute(attr.name, replaceCssVarsInString(attr.value, theme));
      }
    }
    if (el.tagName.toLowerCase() === 'style' && el.textContent?.includes('var(')) {
      el.textContent = replaceCssVarsInString(el.textContent, theme);
    }
  }

  const bgFill = resolveCssToken('--paper', theme === 'dark' ? '#0b1329' : '#ffffff', theme);
  const ownerDoc = clone.ownerDocument ?? document;
  const bgRect = ownerDoc.createElementNS('http://www.w3.org/2000/svg', 'rect');
  bgRect.setAttribute('data-export-bg', 'true');
  bgRect.setAttribute('x', '0');
  bgRect.setAttribute('y', '0');
  bgRect.setAttribute('width', '100%');
  bgRect.setAttribute('height', '100%');
  bgRect.setAttribute('fill', bgFill);

  const defs = clone.querySelector('defs');
  if (defs && defs.parentNode === clone) {
    clone.insertBefore(bgRect, defs.nextSibling);
  } else {
    clone.insertBefore(bgRect, clone.firstChild);
  }

  if (typeof XMLSerializer !== 'undefined') {
    return new XMLSerializer().serializeToString(clone);
  }
  return clone.outerHTML;
}

function ensureFileExtension(filename: string, ext: '.svg' | '.png'): string {
  const trimmed = filename.trim() || `fluxograma-pop${ext}`;
  return trimmed.toLowerCase().endsWith(ext) ? trimmed : `${trimmed}${ext}`;
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Faz o download do fluxograma como arquivo `.svg` standalone.
 */
export function downloadPopFlowSvg(
  svgElement: SVGSVGElement,
  filename: string,
  theme: PopFlowExportTheme
): void {
  const markup = serializePopFlowSvgStandalone(svgElement, theme);
  const blob = new Blob([markup], { type: 'image/svg+xml;charset=utf-8' });
  triggerBlobDownload(blob, ensureFileExtension(filename, '.svg'));
}

/**
 * Renderiza o SVG standalone em um `<canvas>` (escala 2x) e faz download como `.png`.
 */
export function downloadPopFlowPng(
  svgElement: SVGSVGElement,
  filename: string,
  theme: PopFlowExportTheme,
  scale = 2
): Promise<void> {
  return new Promise((resolve, reject) => {
    const markup = serializePopFlowSvgStandalone(svgElement, theme);
    const { width, height } = parseSvgDimensions(svgElement);
    const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 2;

    const svgBlob = new Blob([markup], { type: 'image/svg+xml;charset=utf-8' });
    const svgUrl = URL.createObjectURL(svgBlob);
    const img = new Image();

    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(width * safeScale));
        canvas.height = Math.max(1, Math.round(height * safeScale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error('Contexto 2D do canvas indisponível para exportação PNG.');
        }

        const bgFill = resolveCssToken('--paper', theme === 'dark' ? '#0b1329' : '#ffffff', theme);
        ctx.fillStyle = bgFill;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.scale(safeScale, safeScale);
        ctx.drawImage(img, 0, 0, width, height);

        const safeName = ensureFileExtension(filename, '.png');
        if (typeof canvas.toBlob === 'function') {
          canvas.toBlob((pngBlob) => {
            URL.revokeObjectURL(svgUrl);
            if (!pngBlob) {
              reject(new Error('Falha ao gerar imagem PNG do fluxograma.'));
              return;
            }
            triggerBlobDownload(pngBlob, safeName);
            resolve();
          }, 'image/png');
        } else {
          const dataUrl = canvas.toDataURL('image/png');
          URL.revokeObjectURL(svgUrl);
          const link = document.createElement('a');
          link.href = dataUrl;
          link.download = safeName;
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          resolve();
        }
      } catch (err) {
        URL.revokeObjectURL(svgUrl);
        reject(err);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(svgUrl);
      reject(new Error('Não foi possível carregar o SVG para exportação PNG.'));
    };

    img.src = svgUrl;
  });
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const FONT_FAMILY = 'Inter, system-ui, -apple-system, Segoe UI, Roboto, sans-serif';

interface Svg2dPalette {
  bg: string;
  cardBg: string;
  cardBorder: string;
  ink: string;
  inkSecondary: string;
  muted: string;
  laneBg: string;
  laneHeaderBg: string;
  laneBorder: string;
  chipBg: string;
  chipText: string;
  pillLabelBg: string;
  inicioBg: string;
  inicioText: string;
  fimBg: string;
  fimText: string;
  decisaoBg: string;
  decisaoText: string;
}

const SVG_2D_PALETTES: Record<PopFlowExportTheme, Svg2dPalette> = {
  light: {
    bg: '#f8fafc',
    cardBg: '#ffffff',
    cardBorder: '#cbd5e1',
    ink: '#0f172a',
    inkSecondary: '#334155',
    muted: '#64748b',
    laneBg: '#ffffff',
    laneHeaderBg: '#eff6ff',
    laneBorder: '#cbd5e1',
    chipBg: '#f1f5f9',
    chipText: '#334155',
    pillLabelBg: '#ffffff',
    inicioBg: '#ecfdf5',
    inicioText: '#065f46',
    fimBg: '#f1f5f9',
    fimText: '#0f172a',
    decisaoBg: '#fffbeb',
    decisaoText: '#92400e',
  },
  dark: {
    bg: '#0b1329',
    cardBg: '#0f1b3b',
    cardBorder: '#1e3a8a',
    ink: '#f8fafc',
    inkSecondary: '#cbd5e1',
    muted: '#94a3b8',
    laneBg: '#0f1b3b',
    laneHeaderBg: '#172554',
    laneBorder: '#1e3a8a',
    chipBg: '#172554',
    chipText: '#cbd5e1',
    pillLabelBg: '#0b1329',
    inicioBg: '#064e3b',
    inicioText: '#a7f3d0',
    fimBg: '#1e293b',
    fimText: '#e2e8f0',
    decisaoBg: '#451a03',
    decisaoText: '#fde68a',
  },
};

const STEP_TYPE_ACCENT: Record<PopStepType, string> = {
  inicio: '#10b981',
  acao: '#2563eb',
  decisao: '#f59e0b',
  espera: '#0284c7',
  alerta: '#ef4444',
  documento: '#7c3aed',
  subpop: '#4f46e5',
  fim: '#475569',
};

function createSvgEl<K extends keyof SVGElementTagNameMap>(
  doc: Document,
  tag: K,
  attrs: Record<string, string | number> = {}
): SVGElementTagNameMap[K] {
  const el = doc.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    el.setAttribute(key, String(value));
  }
  return el;
}

function truncateSvgText(text: string, maxChars: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

function formatSvg2dEdgeLabel(edge: PopFlowEdge): string | null {
  if (edge.branch === 'yes') {
    const detail = edge.label?.trim();
    const base =
      !detail || detail.toLowerCase() === 'sim'
        ? 'Sim'
        : `Sim: ${truncateSvgText(detail, 20)}`;
    return edge.kind === 'loop' ? `${base} ↺` : base;
  }
  if (edge.branch === 'no') {
    const detail = edge.label?.trim();
    const lower = detail?.toLowerCase();
    const base =
      !detail || lower === 'não' || lower === 'nao'
        ? 'Não'
        : `Não: ${truncateSvgText(detail, 20)}`;
    return edge.kind === 'loop' ? `${base} ↺` : base;
  }
  if (edge.kind === 'loop') return 'Retorno ↺';
  if (edge.kind === 'skip') return 'Salto';
  return null;
}

function getSvg2dEdgeVisual(edge: PopFlowEdge): {
  color: string;
  markerId: string;
  dashed: boolean;
} {
  if (edge.branch === 'yes') {
    return {
      color: '#10b981',
      markerId: 'pop-arrow-yes',
      dashed: edge.kind === 'loop',
    };
  }
  if (edge.branch === 'no') {
    return {
      color: '#ef4444',
      markerId: 'pop-arrow-no',
      dashed: true,
    };
  }
  if (edge.kind === 'loop') {
    return {
      color: '#f59e0b',
      markerId: 'pop-arrow-loop',
      dashed: true,
    };
  }
  if (edge.kind === 'skip') {
    return {
      color: '#3b82f6',
      markerId: 'pop-arrow-skip',
      dashed: false,
    };
  }
  return {
    color: '#64748b',
    markerId: 'pop-arrow-default',
    dashed: false,
  };
}

function computeSvg2dEdgeGeometry(
  edge: PopFlowEdge,
  src: PopLayoutNode,
  tgt: PopLayoutNode,
  layoutMode: PopFlowLayoutResult['mode'],
  offsetY: number
): {
  d: string;
  labelX: number;
  labelY: number;
  maxX: number;
  maxY: number;
} {
  const sy0 = src.y + offsetY;
  const ty0 = tgt.y + offsetY;

  if (layoutMode === 'horizontal') {
    const sx = src.x + src.width;
    const sy =
      src.step.type === 'decisao'
        ? edge.branch === 'yes'
          ? sy0 + src.height * 0.32
          : edge.branch === 'no'
            ? sy0 + src.height * 0.68
            : sy0 + src.height / 2
        : sy0 + src.height / 2;
    const tx = tgt.x;
    const ty = ty0 + tgt.height / 2;

    if (edge.kind === 'loop' || tx <= sx + 4) {
      const detourY =
        Math.max(sy0 + src.height, ty0 + tgt.height) + 28 + edge.laneIndex * 18;
      const sxOut = sx + 16;
      const txIn = Math.max(8, tx - 16);
      const d = `M ${sx} ${sy} L ${sxOut} ${sy} L ${sxOut} ${detourY} L ${txIn} ${detourY} L ${txIn} ${ty} L ${tx} ${ty}`;
      return {
        d,
        labelX: (sxOut + txIn) / 2,
        labelY: detourY,
        maxX: Math.max(sxOut, tx),
        maxY: detourY + 18,
      };
    }

    if (Math.abs(sy - ty) < 2) {
      return {
        d: `M ${sx} ${sy} L ${tx} ${ty}`,
        labelX: (sx + tx) / 2,
        labelY: sy,
        maxX: Math.max(sx, tx),
        maxY: Math.max(sy, ty),
      };
    }

    const midX = Math.round((sx + tx) / 2);
    const d = `M ${sx} ${sy} L ${midX} ${sy} L ${midX} ${ty} L ${tx} ${ty}`;
    return {
      d,
      labelX: midX,
      labelY: (sy + ty) / 2,
      maxX: Math.max(sx, tx, midX),
      maxY: Math.max(sy, ty),
    };
  }

  // Vertical & Swimlanes: saída na base, entrada no topo
  const sx =
    src.step.type === 'decisao'
      ? edge.branch === 'yes'
        ? src.x + src.width * 0.3
        : edge.branch === 'no'
          ? src.x + src.width * 0.7
          : src.x + src.width / 2
      : src.x + src.width / 2;
  const sy = sy0 + src.height;
  const tx = tgt.x + tgt.width / 2;
  const ty = ty0;

  if (edge.kind === 'loop' || ty <= sy + 4) {
    const detourX =
      Math.max(src.x + src.width, tgt.x + tgt.width) + 28 + edge.laneIndex * 18;
    const syOut = sy + 16;
    const tyIn = Math.max(offsetY + 8, ty - 16);
    const d = `M ${sx} ${sy} L ${sx} ${syOut} L ${detourX} ${syOut} L ${detourX} ${tyIn} L ${tx} ${tyIn} L ${tx} ${ty}`;
    return {
      d,
      labelX: detourX,
      labelY: (syOut + tyIn) / 2,
      maxX: detourX + 48,
      maxY: Math.max(syOut, ty),
    };
  }

  if (Math.abs(sx - tx) < 2) {
    return {
      d: `M ${sx} ${sy} L ${tx} ${ty}`,
      labelX: sx,
      labelY: (sy + ty) / 2,
      maxX: Math.max(sx, tx),
      maxY: Math.max(sy, ty),
    };
  }

  const midY = Math.round((sy + ty) / 2);
  const d = `M ${sx} ${sy} L ${sx} ${midY} L ${tx} ${midY} L ${tx} ${ty}`;
  return {
    d,
    labelX: (sx + tx) / 2,
    labelY: midY,
    maxX: Math.max(sx, tx),
    maxY: Math.max(sy, ty, midY),
  };
}

/**
 * Constrói um `<svg>` vetorial 2D fiel às coordenadas reais de `PopFlowLayoutResult`
 * (suportando Vertical, Horizontal e Raias com faixas de fundo e setas reais)
 * nos temas claro e escuro.
 */
export function buildPopFlow2dSvg(
  doc: Document,
  graph: PopFlowGraph,
  layout: PopFlowLayoutResult,
  options: PopFlow2dSvgOptions
): SVGSVGElement {
  const palette = SVG_2D_PALETTES[options.theme];
  const titleText = options.title?.trim() || '';
  const titleOffsetY = titleText ? 48 : 0;

  if (layout.nodes.length === 0) {
    const emptyWidth = 420;
    const emptyHeight = 120 + titleOffsetY;
    const svg = createSvgEl(doc, 'svg', {
      xmlns: SVG_NS,
      width: emptyWidth,
      height: emptyHeight,
      viewBox: `0 0 ${emptyWidth} ${emptyHeight}`,
      'data-layout-mode': layout.mode,
      'data-theme': options.theme,
    });
    svg.appendChild(
      createSvgEl(doc, 'rect', {
        x: 0,
        y: 0,
        width: emptyWidth,
        height: emptyHeight,
        fill: palette.bg,
      })
    );
    if (titleText) {
      const titleEl = createSvgEl(doc, 'text', {
        x: 24,
        y: 30,
        fill: palette.ink,
        'font-family': FONT_FAMILY,
        'font-size': 16,
        'font-weight': 700,
      });
      titleEl.textContent = truncateSvgText(titleText, 64);
      svg.appendChild(titleEl);
    }
    const emptyLabel = createSvgEl(doc, 'text', {
      x: emptyWidth / 2,
      y: titleOffsetY + 66,
      'text-anchor': 'middle',
      fill: palette.muted,
      'font-family': FONT_FAMILY,
      'font-size': 13,
    });
    emptyLabel.textContent = 'Nenhuma etapa cadastrada';
    svg.appendChild(emptyLabel);
    return svg;
  }

  // Pré-calcula geometria das arestas para garantir que detours de loop caibam no viewBox
  const edgeDrawItems: Array<{
    edge: PopFlowEdge;
    visual: ReturnType<typeof getSvg2dEdgeVisual>;
    geom: ReturnType<typeof computeSvg2dEdgeGeometry>;
    label: string | null;
  }> = [];

  let svgWidth = Math.max(320, layout.bounds.width);
  let svgHeight = Math.max(180, layout.bounds.height + titleOffsetY);

  for (const edge of graph.edges) {
    const src = layout.nodeById.get(edge.sourceId);
    const tgt = layout.nodeById.get(edge.targetId);
    if (!src || !tgt) continue;

    const visual = getSvg2dEdgeVisual(edge);
    const geom = computeSvg2dEdgeGeometry(edge, src, tgt, layout.mode, titleOffsetY);
    const label = formatSvg2dEdgeLabel(edge);

    if (geom.maxX + 24 > svgWidth) svgWidth = Math.ceil(geom.maxX + 24);
    if (geom.maxY + 24 > svgHeight) svgHeight = Math.ceil(geom.maxY + 24);

    edgeDrawItems.push({ edge, visual, geom, label });
  }

  const svg = createSvgEl(doc, 'svg', {
    xmlns: SVG_NS,
    width: svgWidth,
    height: svgHeight,
    viewBox: `0 0 ${svgWidth} ${svgHeight}`,
    'data-layout-mode': layout.mode,
    'data-theme': options.theme,
  });

  // Defs: marcadores de seta por cor
  const defs = createSvgEl(doc, 'defs');
  const markers: Array<{ id: string; color: string }> = [
    { id: 'pop-arrow-yes', color: '#10b981' },
    { id: 'pop-arrow-no', color: '#ef4444' },
    { id: 'pop-arrow-loop', color: '#f59e0b' },
    { id: 'pop-arrow-skip', color: '#3b82f6' },
    { id: 'pop-arrow-default', color: '#64748b' },
  ];
  for (const m of markers) {
    const marker = createSvgEl(doc, 'marker', {
      id: m.id,
      viewBox: '0 0 10 10',
      refX: 8,
      refY: 5,
      markerWidth: 7,
      markerHeight: 7,
      orient: 'auto-start-reverse',
    });
    marker.appendChild(
      createSvgEl(doc, 'path', {
        d: 'M 0 1.5 L 9 5 L 0 8.5 z',
        fill: m.color,
      })
    );
    defs.appendChild(marker);
  }
  svg.appendChild(defs);

  // Fundo principal
  svg.appendChild(
    createSvgEl(doc, 'rect', {
      x: 0,
      y: 0,
      width: svgWidth,
      height: svgHeight,
      fill: palette.bg,
    })
  );

  // Cabeçalho opcional de título
  if (titleText) {
    const titleGroup = createSvgEl(doc, 'g', { 'data-layer': 'title' });
    const titleEl = createSvgEl(doc, 'text', {
      x: 24,
      y: 31,
      fill: palette.ink,
      'font-family': FONT_FAMILY,
      'font-size': 16,
      'font-weight': 700,
    });
    titleEl.textContent = truncateSvgText(titleText, 90);
    titleGroup.appendChild(titleEl);
    svg.appendChild(titleGroup);
  }

  // Faixas de Raias (Swimlanes)
  if (layout.mode === 'swimlanes' && layout.swimlaneBands.length > 0) {
    const bandsGroup = createSvgEl(doc, 'g', { 'data-layer': 'swimlanes' });
    for (const band of layout.swimlaneBands) {
      const bandY = band.y + titleOffsetY;
      const bandG = createSvgEl(doc, 'g', { 'data-swimlane-key': band.roleKey });

      bandG.appendChild(
        createSvgEl(doc, 'rect', {
          x: band.x,
          y: bandY,
          width: band.width,
          height: band.height,
          rx: 12,
          fill: palette.laneBg,
          stroke: palette.laneBorder,
          'stroke-width': 1.25,
        })
      );

      bandG.appendChild(
        createSvgEl(doc, 'rect', {
          x: band.x,
          y: bandY,
          width: band.width,
          height: 52,
          rx: 12,
          fill: palette.laneHeaderBg,
        })
      );

      const roleText = createSvgEl(doc, 'text', {
        x: band.x + 14,
        y: bandY + 23,
        fill: palette.ink,
        'font-family': FONT_FAMILY,
        'font-size': 13,
        'font-weight': 700,
      });
      roleText.textContent = truncateSvgText(band.roleLabel, 32);
      bandG.appendChild(roleText);

      const statsLabel =
        band.totalMinutes > 0
          ? `${band.stepCount} ${band.stepCount === 1 ? 'etapa' : 'etapas'} · ${formatDurationMinutes(band.totalMinutes)}`
          : `${band.stepCount} ${band.stepCount === 1 ? 'etapa' : 'etapas'}`;

      const statsText = createSvgEl(doc, 'text', {
        x: band.x + 14,
        y: bandY + 41,
        fill: palette.muted,
        'font-family': FONT_FAMILY,
        'font-size': 11,
        'font-weight': 500,
      });
      statsText.textContent = statsLabel;
      bandG.appendChild(statsText);

      bandsGroup.appendChild(bandG);
    }
    svg.appendChild(bandsGroup);
  }

  // Arestas 2D
  const edgesGroup = createSvgEl(doc, 'g', { 'data-layer': 'edges' });
  for (const item of edgeDrawItems) {
    const pathAttrs: Record<string, string | number> = {
      d: item.geom.d,
      fill: 'none',
      stroke: item.visual.color,
      'stroke-width': item.edge.branch === 'default' ? 1.8 : 2,
      'stroke-linejoin': 'round',
      'stroke-linecap': 'round',
      'marker-end': `url(#${item.visual.markerId})`,
      'data-edge-id': item.edge.id,
      'data-edge-branch': item.edge.branch,
      'data-edge-kind': item.edge.kind,
    };
    if (item.visual.dashed) {
      pathAttrs['stroke-dasharray'] = '6 4';
    }
    edgesGroup.appendChild(createSvgEl(doc, 'path', pathAttrs));

    if (item.label) {
      const pillWidth = Math.max(36, item.label.length * 6.4 + 14);
      const pillHeight = 20;
      const pillX = Math.round(item.geom.labelX - pillWidth / 2);
      const pillY = Math.round(item.geom.labelY - pillHeight / 2);

      edgesGroup.appendChild(
        createSvgEl(doc, 'rect', {
          x: pillX,
          y: pillY,
          width: Math.round(pillWidth),
          height: pillHeight,
          rx: 6,
          fill: palette.pillLabelBg,
          stroke: item.visual.color,
          'stroke-width': 1,
        })
      );

      const labelEl = createSvgEl(doc, 'text', {
        x: Math.round(item.geom.labelX),
        y: Math.round(item.geom.labelY + 4),
        'text-anchor': 'middle',
        fill: item.visual.color,
        'font-family': FONT_FAMILY,
        'font-size': 10.5,
        'font-weight': 600,
      });
      labelEl.textContent = item.label;
      edgesGroup.appendChild(labelEl);
    }
  }
  svg.appendChild(edgesGroup);

  // Nós 2D
  const nodesGroup = createSvgEl(doc, 'g', { 'data-layer': 'nodes' });
  for (const layoutNode of layout.nodes) {
    const { step, stepIndex, x, width, height } = layoutNode;
    const y = layoutNode.y + titleOffsetY;
    const stepNumber = stepIndex + 1;
    const accent = STEP_TYPE_ACCENT[step.type];
    const title = truncateSvgText(
      step.title.trim() || POP_STEP_TYPE_LABELS[step.type] || `Etapa ${stepNumber}`,
      options.compact ? 26 : 30
    );

    const nodeG = createSvgEl(doc, 'g', {
      'data-step-id': step.id,
      'data-step-type': step.type,
    });

    if (step.type === 'inicio' || step.type === 'fim') {
      const fill = step.type === 'inicio' ? palette.inicioBg : palette.fimBg;
      const textFill = step.type === 'inicio' ? palette.inicioText : palette.fimText;

      nodeG.appendChild(
        createSvgEl(doc, 'rect', {
          x,
          y,
          width,
          height,
          rx: Math.round(height / 2),
          fill,
          stroke: accent,
          'stroke-width': 2,
        })
      );

      const textEl = createSvgEl(doc, 'text', {
        x: x + width / 2,
        y: y + height / 2 + 4,
        'text-anchor': 'middle',
        fill: textFill,
        'font-family': FONT_FAMILY,
        'font-size': 12.5,
        'font-weight': 700,
      });
      textEl.textContent = `#${stepNumber} ${truncateSvgText(title, 22)}`;
      nodeG.appendChild(textEl);
    } else if (step.type === 'decisao') {
      nodeG.appendChild(
        createSvgEl(doc, 'rect', {
          x,
          y,
          width,
          height,
          rx: 12,
          fill: palette.decisaoBg,
          stroke: accent,
          'stroke-width': 2,
        })
      );

      const headerEl = createSvgEl(doc, 'text', {
        x: x + 14,
        y: y + 22,
        fill: accent,
        'font-family': FONT_FAMILY,
        'font-size': 10.5,
        'font-weight': 700,
      });
      headerEl.textContent = `◆ DECISÃO · #${stepNumber}`;
      nodeG.appendChild(headerEl);

      const titleEl = createSvgEl(doc, 'text', {
        x: x + 14,
        y: y + 44,
        fill: palette.decisaoText,
        'font-family': FONT_FAMILY,
        'font-size': 12.5,
        'font-weight': 700,
      });
      titleEl.textContent = title;
      nodeG.appendChild(titleEl);

      // Tags Sim / Não na base do card de decisão
      const tagY = y + height - 28;
      nodeG.appendChild(
        createSvgEl(doc, 'rect', {
          x: x + 14,
          y: tagY,
          width: 48,
          height: 18,
          rx: 5,
          fill: '#10b981',
        })
      );
      const yesTag = createSvgEl(doc, 'text', {
        x: x + 38,
        y: tagY + 12.5,
        'text-anchor': 'middle',
        fill: '#ffffff',
        'font-family': FONT_FAMILY,
        'font-size': 10,
        'font-weight': 700,
      });
      yesTag.textContent = 'Sim';
      nodeG.appendChild(yesTag);

      nodeG.appendChild(
        createSvgEl(doc, 'rect', {
          x: x + width - 62,
          y: tagY,
          width: 48,
          height: 18,
          rx: 5,
          fill: '#ef4444',
        })
      );
      const noTag = createSvgEl(doc, 'text', {
        x: x + width - 38,
        y: tagY + 12.5,
        'text-anchor': 'middle',
        fill: '#ffffff',
        'font-family': FONT_FAMILY,
        'font-size': 10,
        'font-weight': 700,
      });
      noTag.textContent = 'Não';
      nodeG.appendChild(noTag);
    } else {
      // Cartões padrão com faixa lateral colorida
      nodeG.appendChild(
        createSvgEl(doc, 'rect', {
          x,
          y,
          width,
          height,
          rx: 10,
          fill: palette.cardBg,
          stroke: palette.cardBorder,
          'stroke-width': 1.5,
        })
      );

      // Barra lateral esquerda de acento
      nodeG.appendChild(
        createSvgEl(doc, 'rect', {
          x,
          y,
          width: 6,
          height,
          rx: 3,
          fill: accent,
        })
      );

      const typeLabel = POP_STEP_TYPE_LABELS[step.type] ?? step.type;
      const headerEl = createSvgEl(doc, 'text', {
        x: x + 16,
        y: y + 21,
        fill: accent,
        'font-family': FONT_FAMILY,
        'font-size': 10,
        'font-weight': 700,
      });
      headerEl.textContent = `#${stepNumber} · ${typeLabel.toUpperCase()}`;
      nodeG.appendChild(headerEl);

      const titleEl = createSvgEl(doc, 'text', {
        x: x + 16,
        y: y + 42,
        fill: palette.ink,
        'font-family': FONT_FAMILY,
        'font-size': 12.5,
        'font-weight': 700,
      });
      titleEl.textContent = title;
      nodeG.appendChild(titleEl);

      const metaParts: string[] = [];
      if (step.responsibleRole.trim()) {
        metaParts.push(truncateSvgText(step.responsibleRole.trim(), 18));
      }
      if (
        typeof step.estimatedMinutes === 'number' &&
        Number.isFinite(step.estimatedMinutes) &&
        step.estimatedMinutes > 0
      ) {
        metaParts.push(formatDurationMinutes(step.estimatedMinutes));
      }
      if (step.type === 'subpop' && step.subPopId) {
        const linked = options.availablePopMap?.get(step.subPopId);
        metaParts.push(linked ? `POP ${linked.code}` : 'Sub-POP');
      }

      if (metaParts.length > 0) {
        const metaEl = createSvgEl(doc, 'text', {
          x: x + 16,
          y: y + height - 16,
          fill: palette.muted,
          'font-family': FONT_FAMILY,
          'font-size': 10.5,
          'font-weight': 500,
        });
        metaEl.textContent = truncateSvgText(metaParts.join(' · '), 34);
        nodeG.appendChild(metaEl);
      }
    }

    nodesGroup.appendChild(nodeG);
  }
  svg.appendChild(nodesGroup);

  return svg;
}
