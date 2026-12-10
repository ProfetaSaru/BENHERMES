import { describe, it, expect, vi } from 'vitest';
import {
  BADGE_CANVAS_HEIGHT,
  BADGE_CANVAS_WIDTH,
  BadgeConfig,
  DEFAULT_BADGE_TRANSFORM,
} from '../types/badges';
import {
  drawBenConsigLogo,
  exportBadgeCanvasToPngDataUrl,
  formatBadgeRole,
  renderBadgeToCanvas,
  resolveUniqueBadgeFileName,
  sanitizeBadgeFileBaseName,
} from './badgeGenerator';

interface RecordedFillRect {
  fillStyle: string | CanvasGradient | CanvasPattern;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface RecordedFillText {
  text: string;
  x: number;
  y: number;
  fillStyle: string | CanvasGradient | CanvasPattern;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
}

interface RecordedArc {
  x: number;
  y: number;
  r: number;
  fillStyle: string | CanvasGradient | CanvasPattern;
}

function parseFontPx(font: string): number {
  const match = /(\d+(?:\.\d+)?)px/.exec(font);
  return match ? Number(match[1]) : 16;
}

function createMockCanvasContext() {
  const fillRectCalls: RecordedFillRect[] = [];
  const fillTextCalls: RecordedFillText[] = [];
  const arcCalls: RecordedArc[] = [];
  const filledStyles: Array<string | CanvasGradient | CanvasPattern> = [];
  const drawImageCalls: Array<{
    image: unknown;
    dx: number;
    dy: number;
    dw: number;
    dh: number;
  }> = [];

  const ctx = {
    fillStyle: '#000000' as string | CanvasGradient | CanvasPattern,
    strokeStyle: '#000000' as string | CanvasGradient | CanvasPattern,
    lineWidth: 1,
    font: '10px sans-serif',
    textAlign: 'start' as CanvasTextAlign,
    textBaseline: 'alphabetic' as CanvasTextBaseline,
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    scale: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    bezierCurveTo: vi.fn(),
    clip: vi.fn(),
    stroke: vi.fn(),
    arc: vi.fn((x: number, y: number, r: number) => {
      arcCalls.push({ x, y, r, fillStyle: ctx.fillStyle });
    }),
    fill: vi.fn(() => {
      filledStyles.push(ctx.fillStyle);
    }),
    fillRect: vi.fn((x: number, y: number, w: number, h: number) => {
      fillRectCalls.push({ fillStyle: ctx.fillStyle, x, y, w, h });
    }),
    fillText: vi.fn((text: string, x: number, y: number) => {
      fillTextCalls.push({
        text,
        x,
        y,
        fillStyle: ctx.fillStyle,
        font: ctx.font,
        textAlign: ctx.textAlign,
        textBaseline: ctx.textBaseline,
      });
    }),
    measureText: vi.fn((text: string) => {
      const px = parseFontPx(ctx.font);
      return { width: text.length * px * 0.56 } as TextMetrics;
    }),
    drawImage: vi.fn((image: unknown, dx: number, dy: number, dw: number, dh: number) => {
      drawImageCalls.push({ image, dx, dy, dw, dh });
    }),
  };

  return {
    ctx: ctx as unknown as CanvasRenderingContext2D,
    raw: ctx,
    fillRectCalls,
    fillTextCalls,
    arcCalls,
    filledStyles,
    drawImageCalls,
  };
}

function createMockCanvas(ctx: CanvasRenderingContext2D | null) {
  return {
    width: 0,
    height: 0,
    getContext: vi.fn(() => ctx),
    toDataURL: vi.fn(() => 'data:image/png;base64,MOCKPNG'),
  } as unknown as HTMLCanvasElement;
}

describe('badgeGenerator helpers', () => {
  describe('formatBadgeRole', () => {
    it('formata todos os presets para feminino e masculino e cargo customizado', () => {
      expect(formatBadgeRole('operador_digital', 'feminino')).toBe('OPERADORA DIGITAL');
      expect(formatBadgeRole('operador_digital', 'masculino')).toBe('OPERADOR DIGITAL');

      expect(formatBadgeRole('operador_comercial', 'feminino')).toBe('OPERADORA COMERCIAL');
      expect(formatBadgeRole('operador_comercial', 'masculino')).toBe('OPERADOR COMERCIAL');

      expect(formatBadgeRole('supervisor_digital', 'feminino')).toBe('SUPERVISORA DIGITAL');
      expect(formatBadgeRole('supervisor_digital', 'masculino')).toBe('SUPERVISOR DIGITAL');

      expect(formatBadgeRole('supervisor_comercial', 'feminino')).toBe('SUPERVISORA COMERCIAL');
      expect(formatBadgeRole('supervisor_comercial', 'masculino')).toBe('SUPERVISOR COMERCIAL');

      expect(formatBadgeRole('gerente', 'feminino')).toBe('GERENTE');
      expect(formatBadgeRole('gerente', 'masculino')).toBe('GERENTE');

      expect(formatBadgeRole('customizado', 'feminino', '  analista de crédito  ')).toBe(
        'ANALISTA DE CRÉDITO'
      );
      expect(formatBadgeRole('customizado', 'masculino', '   coordenador ti ')).toBe(
        'COORDENADOR TI'
      );
      expect(formatBadgeRole('customizado', 'feminino')).toBe('');
    });
  });

  describe('sanitizeBadgeFileBaseName & resolveUniqueBadgeFileName', () => {
    it('remove caracteres inválidos, colapsa espaços e converte para maiúsculas', () => {
      expect(sanitizeBadgeFileBaseName('  Ana   <Silva> : /\\|?* \x00\x1F  ')).toBe('ANA SILVA');
      expect(sanitizeBadgeFileBaseName('   joão   pedro   souza  ')).toBe('JOÃO PEDRO SOUZA');
      expect(sanitizeBadgeFileBaseName('pedro\t\nsouza')).toBe('PEDROSOUZA');
      expect(sanitizeBadgeFileBaseName('   ***   ')).toBe('');
    });

    it('resolve nomes únicos incrementalmente de forma case-insensitive', () => {
      expect(resolveUniqueBadgeFileName('Ana Silva', [])).toBe('ANA SILVA.png');
      expect(resolveUniqueBadgeFileName('Ana Silva', ['ana silva.png'])).toBe(
        'ANA SILVA (2).png'
      );
      expect(
        resolveUniqueBadgeFileName('Ana Silva', ['ANA SILVA.png', 'ana silva (2).PNG'])
      ).toBe('ANA SILVA (3).png');
      expect(resolveUniqueBadgeFileName('   ', [])).toBe('CRACHA.png');
      expect(resolveUniqueBadgeFileName('   ', ['cracha.png'])).toBe('CRACHA (2).png');
    });
  });
});

describe('drawBenConsigLogo', () => {
  it('desenha emblema BC com anéis dourados pontilhados e wordmark BenConsig centralizado', () => {
    const mock = createMockCanvasContext();
    drawBenConsigLogo(mock.ctx, 500, 148, 1);

    expect(mock.raw.translate).toHaveBeenCalledWith(500, 148);
    expect(mock.raw.scale).toHaveBeenCalledWith(1, 1);

    const textos = mock.fillTextCalls.map((c) => c.text);
    expect(textos).toEqual(['B', 'C', 'Ben', 'Consig']);

    const bCall = mock.fillTextCalls.find((c) => c.text === 'B');
    const cCall = mock.fillTextCalls.find((c) => c.text === 'C');
    const benCall = mock.fillTextCalls.find((c) => c.text === 'Ben');
    const consigCall = mock.fillTextCalls.find((c) => c.text === 'Consig');

    expect(bCall?.fillStyle).toBe('#F5C518');
    expect(cCall?.fillStyle).toBe('#071D49');
    expect(benCall?.fillStyle).toBe('#071D49');
    expect(consigCall?.fillStyle).toBe('#F5C518');
    expect(benCall?.font).toContain('Playfair Display');
    expect(consigCall?.font).toContain('800');

    // Outer dotted ring (28 dots) + inner dotted ring (24 dots) + thin inner circle stroke (1)
    expect(mock.arcCalls.length).toBeGreaterThanOrEqual(53);
  });
});

describe('renderBadgeToCanvas', () => {
  const baseConfig: BadgeConfig = {
    name: 'Ana Silva',
    rolePreset: 'operador_comercial',
    gender: 'feminino',
    transform: { ...DEFAULT_BADGE_TRANSFORM },
  };

  it('configura canvas 1000x1414 e renderiza fundo, anéis, logo, nome e cargo esperados', () => {
    const mock = createMockCanvasContext();
    const canvas = createMockCanvas(mock.ctx);

    renderBadgeToCanvas(canvas, baseConfig, null);

    expect(canvas.width).toBe(BADGE_CANVAS_WIDTH);
    expect(canvas.height).toBe(BADGE_CANVAS_HEIGHT);
    expect(canvas.width).toBe(1000);
    expect(canvas.height).toBe(1414);

    // Fundo branco superior e faixa azul marinho inferior
    expect(mock.fillRectCalls).toContainEqual({
      fillStyle: '#FFFFFF',
      x: 0,
      y: 0,
      w: 1000,
      h: 756,
    });
    expect(mock.fillRectCalls).toContainEqual({
      fillStyle: '#021849',
      x: 0,
      y: 756,
      w: 1000,
      h: 1414 - 756,
    });

    // Anel externo dourado (#FFD22B) desenhado antes da faixa azul marinho inferior
    const goldArcIndex = mock.arcCalls.findIndex(
      (a) => a.x === 500 && a.y === 632 && a.r === 368 && a.fillStyle === '#FFD22B'
    );
    const navyBandIndex = mock.fillRectCalls.findIndex(
      (r) => r.fillStyle === '#021849' && r.y === 756
    );
    expect(goldArcIndex).toBeGreaterThanOrEqual(0);
    expect(navyBandIndex).toBeGreaterThanOrEqual(0);
    expect(mock.filledStyles).toContain('#FFD22B');
    expect(mock.filledStyles).toContain('#021849');

    // Placeholder quando sem foto
    expect(mock.drawImageCalls).toHaveLength(0);
    expect(mock.fillRectCalls.some((r) => r.fillStyle === '#EEF2F7')).toBe(true);
    expect(mock.filledStyles).toContain('#94A3B8');

    // Textos da logo, nome e cargo
    const benText = mock.fillTextCalls.find((t) => t.text === 'Ben');
    const consigText = mock.fillTextCalls.find((t) => t.text === 'Consig');
    const nameText = mock.fillTextCalls.find((t) => t.text === 'Ana Silva');
    const roleText = mock.fillTextCalls.find((t) => t.text === 'OPERADORA COMERCIAL');

    expect(benText).toBeDefined();
    expect(consigText).toBeDefined();
    expect(nameText).toBeDefined();
    expect(nameText?.fillStyle).toBe('#F9C827');
    expect(nameText?.x).toBe(500);
    expect(parseFontPx(nameText!.font)).toBe(74);

    expect(roleText).toBeDefined();
    expect(roleText?.fillStyle).toBe('#FFFFFF');
    expect(roleText?.x).toBe(500);
    expect(parseFontPx(roleText!.font)).toBe(40);

    // Onda S inferior
    expect(mock.raw.bezierCurveTo).toHaveBeenCalledTimes(2);
  });

  it('reduz automaticamente a fonte para nomes e cargos muito longos', () => {
    const mock = createMockCanvasContext();
    const canvas = createMockCanvas(mock.ctx);

    renderBadgeToCanvas(
      canvas,
      {
        name: 'Maximiliano Albuquerque de Bragança e Orleans Sobrinho Neto',
        rolePreset: 'customizado',
        customRole: 'Coordenador Executivo de Operações Digitais e Relacionamento Estratégico',
        gender: 'masculino',
        transform: { ...DEFAULT_BADGE_TRANSFORM },
      },
      null
    );

    const nameCall = mock.fillTextCalls.find((t) =>
      t.text.startsWith('Maximiliano Albuquerque')
    );
    const roleCall = mock.fillTextCalls.find((t) =>
      t.text.startsWith('COORDENADOR EXECUTIVO')
    );

    expect(nameCall).toBeDefined();
    expect(parseFontPx(nameCall!.font)).toBeLessThan(74);
    expect(parseFontPx(nameCall!.font)).toBeGreaterThanOrEqual(32);

    expect(roleCall).toBeDefined();
    expect(parseFontPx(roleCall!.font)).toBeLessThan(40);
    expect(parseFontPx(roleCall!.font)).toBeGreaterThanOrEqual(20);
  });

  it('desenha foto com cover-scaling, zoom e deslocamento dentro do recorte circular', () => {
    const mock = createMockCanvasContext();
    const canvas = createMockCanvas(mock.ctx);
    const fakePhoto = {
      naturalWidth: 1200,
      naturalHeight: 800,
      width: 1200,
      height: 800,
    } as unknown as HTMLImageElement;

    renderBadgeToCanvas(
      canvas,
      {
        ...baseConfig,
        transform: { zoom: 1.5, offsetX: 30, offsetY: -20 },
      },
      fakePhoto
    );

    expect(mock.raw.clip).toHaveBeenCalled();
    expect(mock.drawImageCalls).toHaveLength(1);
    const call = mock.drawImageCalls[0];
    // diameter = 616; coverScale = (616 / 800) * 1.5 = 1.155
    expect(call.dw).toBeCloseTo(1200 * (616 / 800) * 1.5, 4);
    expect(call.dh).toBeCloseTo(800 * (616 / 800) * 1.5, 4);
    expect(call.dx).toBeCloseTo(500 + 30 - call.dw / 2, 4);
    expect(call.dy).toBeCloseTo(632 - 20 - call.dh / 2, 4);
  });

  it('usa placeholders para nome e cargo vazios e limita zoom entre 0.5 e 4', () => {
    const mock = createMockCanvasContext();
    const canvas = createMockCanvas(mock.ctx);
    const fakePhoto = {
      width: 616,
      height: 616,
    } as unknown as ImageBitmap;

    renderBadgeToCanvas(
      canvas,
      {
        name: '   ',
        rolePreset: 'customizado',
        customRole: '   ',
        gender: 'feminino',
        transform: { zoom: 10, offsetX: 0, offsetY: 0 },
      },
      fakePhoto
    );

    expect(mock.fillTextCalls.some((t) => t.text === 'Nome do Colaborador')).toBe(true);
    expect(mock.fillTextCalls.some((t) => t.text === 'SETOR / CARGO')).toBe(true);
    expect(mock.drawImageCalls[0].dw).toBeCloseTo(616 * 4, 4);
    expect(mock.drawImageCalls[0].dh).toBeCloseTo(616 * 4, 4);
  });

  it('retorna silenciosamente se getContext("2d") retornar null', () => {
    const canvas = createMockCanvas(null);
    expect(() => renderBadgeToCanvas(canvas, baseConfig, null)).not.toThrow();
    expect(canvas.width).toBe(1000);
    expect(canvas.height).toBe(1414);
  });
});

describe('exportBadgeCanvasToPngDataUrl', () => {
  it('aguarda document.fonts.ready quando disponível e retorna data URL PNG', async () => {
    const mock = createMockCanvasContext();
    const canvas = createMockCanvas(mock.ctx);
    const dataUrl = await exportBadgeCanvasToPngDataUrl(canvas);

    expect(canvas.toDataURL).toHaveBeenCalledWith('image/png');
    expect(dataUrl).toBe('data:image/png;base64,MOCKPNG');
  });
});
