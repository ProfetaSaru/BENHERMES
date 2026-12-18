import { describe, expect, it, vi } from 'vitest';
import dagre from '@dagrejs/dagre';
import { MarkerType, Position, type Node } from '@xyflow/react';
import type { GestaoPop, PopStep } from '../types/gestao';
import { buildPopFlowGraph, simulatePopFlowPath } from './popFlowGraph';
import {
  POP_FLOW_GRID_SIZE,
  computePopFlowLayout,
  getPopStepDimensions,
  mergeReactFlowEdges,
  mergeReactFlowNodesPreservingMeasured,
  snapToFlowGrid,
  toReactFlowElements,
  type PopStepNodeData,
  type PopSwimlaneBandData,
} from './popFlowLayout';
import { buildPopFlow2dSvg } from './popFlowExport';

function makeStep(overrides: Partial<PopStep> & { id: string; order: number }): PopStep {
  return {
    type: 'acao',
    title: `Etapa ${overrides.order}`,
    description: '',
    responsibleRole: 'Operador',
    estimatedMinutes: 10,
    ...overrides,
  };
}

interface MockSvgElement {
  tagName: string;
  attrs: Record<string, string>;
  children: MockSvgElement[];
  textContent: string;
  setAttribute: (name: string, value: string) => void;
  getAttribute: (name: string) => string | null;
  appendChild: (child: MockSvgElement) => MockSvgElement;
}

function createMockSvgDocument(): Document {
  const createEl = (tagName: string): MockSvgElement => {
    const el: MockSvgElement = {
      tagName,
      attrs: {},
      children: [],
      textContent: '',
      setAttribute(name: string, value: string) {
        this.attrs[name] = String(value);
      },
      getAttribute(name: string) {
        return name in this.attrs ? this.attrs[name] : null;
      },
      appendChild(child: MockSvgElement) {
        this.children.push(child);
        return child;
      },
    };
    return el;
  };

  return {
    createElementNS: (_ns: string, tagName: string) => createEl(tagName),
  } as unknown as Document;
}

function collectMockElements(
  root: MockSvgElement,
  predicate: (el: MockSvgElement) => boolean,
  acc: MockSvgElement[] = []
): MockSvgElement[] {
  if (predicate(root)) acc.push(root);
  for (const child of root.children) {
    collectMockElements(child, predicate, acc);
  }
  return acc;
}

describe('popFlowLayout — getPopStepDimensions & empty graph', () => {
  it('returns deterministic grid-aligned dimensions (multiples of 2 * gridSize) per silhouette', () => {
    expect(getPopStepDimensions('inicio', false)).toEqual({ width: 216, height: 72 });
    expect(getPopStepDimensions('fim', true)).toEqual({ width: 216, height: 72 });
    expect(getPopStepDimensions('decisao', false)).toEqual({ width: 252, height: 144 });
    expect(getPopStepDimensions('decisao', true)).toEqual({ width: 252, height: 108 });
    expect(getPopStepDimensions('acao', false)).toEqual({ width: 252, height: 144 });
    expect(getPopStepDimensions('subpop', true)).toEqual({ width: 252, height: 108 });

    // Todas as larguras/alturas têm ponto central múltiplo exato de POP_FLOW_GRID_SIZE (18px)
    const types = ['inicio', 'acao', 'decisao', 'espera', 'alerta', 'documento', 'subpop', 'fim'] as const;
    for (const type of types) {
      for (const compact of [false, true]) {
        const dims = getPopStepDimensions(type, compact);
        expect((dims.width / 2) % POP_FLOW_GRID_SIZE).toBe(0);
        expect((dims.height / 2) % POP_FLOW_GRID_SIZE).toBe(0);
      }
    }
  });

  it('keeps center handles perfectly aligned across different card types in vertical and horizontal modes', () => {
    const linearSteps: PopStep[] = [
      makeStep({ id: 's1', order: 1, type: 'inicio' }),
      makeStep({ id: 's2', order: 2, type: 'acao' }),
      makeStep({ id: 's3', order: 3, type: 'decisao' }),
      makeStep({ id: 's4', order: 4, type: 'fim' }),
    ];
    const graph = buildPopFlowGraph(linearSteps);

    const vLayout = computePopFlowLayout(graph, 'vertical');
    const vCentersX = vLayout.nodes.map((n) => n.x + n.width / 2);
    expect(new Set(vCentersX).size).toBe(1);
    expect(vCentersX[0] % POP_FLOW_GRID_SIZE).toBe(0);

    const hLayout = computePopFlowLayout(graph, 'horizontal');
    const hCentersY = hLayout.nodes.map((n) => n.y + n.height / 2);
    expect(new Set(hCentersY).size).toBe(1);
    expect(hCentersY[0] % POP_FLOW_GRID_SIZE).toBe(0);
  });

  it('handles an empty graph cleanly across vertical, horizontal, and swimlanes modes', () => {
    const graph = buildPopFlowGraph([]);

    for (const mode of ['vertical', 'horizontal', 'swimlanes'] as const) {
      const layout = computePopFlowLayout(graph, mode);
      expect(layout.mode).toBe(mode);
      expect(layout.nodes).toEqual([]);
      expect(layout.nodeById.size).toBe(0);
      expect(layout.swimlaneBands).toEqual([]);
      expect(layout.bounds).toEqual({ width: 0, height: 0 });

      const rf = toReactFlowElements({
        graph,
        layout,
        mode: 'view',
        compact: false,
        editable: false,
      });
      expect(rf.nodes).toEqual([]);
      expect(rf.edges).toEqual([]);
    }
  });
});

describe('popFlowLayout — parallel branches, reconvergence, loops, and saved positions', () => {
  const branchingSteps: PopStep[] = [
    makeStep({ id: 's1', order: 1, type: 'inicio', title: 'Receber pedido' }),
    makeStep({
      id: 's2',
      order: 2,
      type: 'decisao',
      title: 'Aprovado?',
      conditionYesStepId: 's3',
      conditionNoStepId: 's4',
      conditionYesLabel: 'Aprovado',
      conditionNoLabel: 'Reprovado',
    }),
    makeStep({ id: 's3', order: 3, type: 'acao', title: 'Faturar', nextStepId: 's5' }),
    makeStep({ id: 's4', order: 4, type: 'alerta', title: 'Notificar recusa', nextStepId: 's5' }),
    makeStep({ id: 's5', order: 5, type: 'fim', title: 'Encerrar' }),
  ];

  it('lays out parallel decision branches side-by-side and reconverges below in vertical (TB) mode', () => {
    const graph = buildPopFlowGraph(branchingSteps);
    const layout = computePopFlowLayout(graph, 'vertical');

    const n1 = layout.nodeById.get('s1')!;
    const n2 = layout.nodeById.get('s2')!;
    const n3 = layout.nodeById.get('s3')!;
    const n4 = layout.nodeById.get('s4')!;
    const n5 = layout.nodeById.get('s5')!;

    expect(n1.y).toBeLessThan(n2.y);
    expect(n2.y).toBeLessThan(n3.y);
    expect(n2.y).toBeLessThan(n4.y);
    // Sim and Não branches get distinct lateral X coordinates
    expect(n3.x).not.toBe(n4.x);
    expect(Math.abs(n3.x - n4.x)).toBeGreaterThanOrEqual(n3.width);
    // Reconvergence node sits strictly below both branches
    expect(n5.y).toBeGreaterThan(n3.y + n3.height);
    expect(n5.y).toBeGreaterThan(n4.y + n4.height);
    expect(layout.bounds.width).toBeGreaterThan(0);
    expect(layout.bounds.height).toBeGreaterThan(n5.y + n5.height);
  });

  it('lays out parallel decision branches with distinct Y coordinates and reconverges right in horizontal (LR) mode', () => {
    const graph = buildPopFlowGraph(branchingSteps);
    const layout = computePopFlowLayout(graph, 'horizontal');

    const n1 = layout.nodeById.get('s1')!;
    const n2 = layout.nodeById.get('s2')!;
    const n3 = layout.nodeById.get('s3')!;
    const n4 = layout.nodeById.get('s4')!;
    const n5 = layout.nodeById.get('s5')!;

    expect(n1.x).toBeLessThan(n2.x);
    expect(n2.x).toBeLessThan(n3.x);
    expect(n2.x).toBeLessThan(n4.x);
    // Sim and Não branches get distinct lateral Y coordinates
    expect(n3.y).not.toBe(n4.y);
    expect(Math.abs(n3.y - n4.y)).toBeGreaterThanOrEqual(n3.height);
    // Reconvergence node sits strictly to the right of both branches
    expect(n5.x).toBeGreaterThan(n3.x + n3.width);
    expect(n5.x).toBeGreaterThan(n4.x + n4.width);
  });

  it('excludes loop back-edges from Dagre ranking so loops never invert chronological order', () => {
    const loopSteps: PopStep[] = [
      makeStep({ id: 's1', order: 1, type: 'inicio', title: 'Início' }),
      makeStep({ id: 's2', order: 2, type: 'acao', title: 'Elaborar' }),
      makeStep({
        id: 's3',
        order: 3,
        type: 'decisao',
        title: 'Conforme?',
        conditionYesStepId: 's4',
        conditionNoStepId: 's2',
        conditionNoLabel: 'Corrigir',
      }),
      makeStep({ id: 's4', order: 4, type: 'fim', title: 'Concluir' }),
    ];

    const graph = buildPopFlowGraph(loopSteps);
    expect(graph.edges.some((e) => e.kind === 'loop')).toBe(true);

    const vLayout = computePopFlowLayout(graph, 'vertical');
    expect(vLayout.nodeById.get('s1')!.y).toBeLessThan(vLayout.nodeById.get('s2')!.y);
    expect(vLayout.nodeById.get('s2')!.y).toBeLessThan(vLayout.nodeById.get('s3')!.y);
    expect(vLayout.nodeById.get('s3')!.y).toBeLessThan(vLayout.nodeById.get('s4')!.y);

    const hLayout = computePopFlowLayout(graph, 'horizontal');
    expect(hLayout.nodeById.get('s1')!.x).toBeLessThan(hLayout.nodeById.get('s2')!.x);
    expect(hLayout.nodeById.get('s2')!.x).toBeLessThan(hLayout.nodeById.get('s3')!.x);
    expect(hLayout.nodeById.get('s3')!.x).toBeLessThan(hLayout.nodeById.get('s4')!.x);
  });

  it('preserves manual step.position by default and ignores it when ignoreSavedPositions is true', () => {
    const stepsWithManualPos: PopStep[] = [
      makeStep({ id: 's1', order: 1, type: 'inicio', position: { x: 420, y: 15 } }),
      makeStep({ id: 's2', order: 2, type: 'acao', position: { x: 900, y: 310 } }),
      makeStep({ id: 's3', order: 3, type: 'fim' }),
    ];
    const graph = buildPopFlowGraph(stepsWithManualPos);

    const preserved = computePopFlowLayout(graph, 'vertical');
    // Coordenadas manuais são alinhadas à grade de 18px (420 -> 414, 15 -> 18, 900 -> 900, 310 -> 306)
    expect(preserved.nodeById.get('s1')).toMatchObject({ x: 414, y: 18 });
    expect(preserved.nodeById.get('s2')).toMatchObject({ x: 900, y: 306 });
    expect(preserved.bounds.width).toBeGreaterThanOrEqual(900 + 252 + 36);

    const autoOrganized = computePopFlowLayout(graph, 'vertical', {
      ignoreSavedPositions: true,
    });
    expect(autoOrganized.nodeById.get('s2')!.x).not.toBe(900);
    expect(autoOrganized.nodeById.get('s1')!.y).toBeLessThan(autoOrganized.nodeById.get('s2')!.y);
    expect(autoOrganized.nodeById.get('s2')!.y).toBeLessThan(autoOrganized.nodeById.get('s3')!.y);
    for (const node of autoOrganized.nodes) {
      expect(node.x % POP_FLOW_GRID_SIZE).toBe(0);
      expect(node.y % POP_FLOW_GRID_SIZE).toBe(0);
    }
  });

  it('snaps coordinates cleanly to POP_FLOW_GRID_SIZE without -0', () => {
    expect(snapToFlowGrid(0)).toBe(0);
    expect(Object.is(snapToFlowGrid(-0.1), -0)).toBe(false);
    expect(snapToFlowGrid(10)).toBe(18);
    expect(snapToFlowGrid(8)).toBe(0);
    expect(snapToFlowGrid(-20)).toBe(-18);
    expect(snapToFlowGrid(145)).toBe(144);
  });

  it('skips dagre.layout completely when all steps already have valid saved positions even with jumps and loops', () => {
    const savedSteps: PopStep[] = [
      makeStep({
        id: 's1',
        order: 1,
        type: 'inicio',
        position: { x: 100, y: 10 }, // -> 108, 18
        nextStepId: 's2',
      }),
      makeStep({
        id: 's2',
        order: 2,
        type: 'decisao',
        position: { x: 350, y: 200 }, // -> 342, 198
        conditionYesStepId: 's4', // jump
        conditionNoStepId: 's3',
      }),
      makeStep({
        id: 's3',
        order: 3,
        type: 'acao',
        position: { x: 640, y: 200 }, // -> 648, 198
        nextStepId: 's2', // loop cycle
      }),
      makeStep({
        id: 's4',
        order: 4,
        type: 'fim',
        position: { x: 350, y: 460 }, // -> 342, 468
      }),
    ];

    const graph = buildPopFlowGraph(savedSteps);
    expect(graph.edges.some((e) => e.kind === 'loop')).toBe(true);
    expect(graph.edges.some((e) => e.kind === 'skip')).toBe(true);

    const dagreSpy = vi.spyOn(dagre, 'layout');
    try {
      const preserved = computePopFlowLayout(graph, 'vertical');
      expect(dagreSpy).not.toHaveBeenCalled();
      expect(preserved.nodeById.get('s1')).toMatchObject({ x: 108, y: 18, width: 216, height: 72 });
      expect(preserved.nodeById.get('s2')).toMatchObject({ x: 342, y: 198, width: 252, height: 144 });
      expect(preserved.nodeById.get('s3')).toMatchObject({ x: 648, y: 198, width: 252, height: 144 });
      expect(preserved.nodeById.get('s4')).toMatchObject({ x: 342, y: 468, width: 216, height: 72 });
      expect(preserved.bounds).toEqual({
        width: 648 + 252 + 36,
        height: 468 + 72 + 36,
      });

      const autoOrganized = computePopFlowLayout(graph, 'vertical', {
        ignoreSavedPositions: true,
      });
      expect(dagreSpy).toHaveBeenCalledTimes(1);
      expect(autoOrganized.nodeById.get('s3')!.x).not.toBe(648);
    } finally {
      dagreSpy.mockRestore();
    }
  });
});

describe('popFlowLayout — swimlanes 2D matrix', () => {
  it('places roles in distinct columns, preserves chronological Y across handoffs, and prevents same-lane overlap', () => {
    const steps: PopStep[] = [
      makeStep({ id: 's1', order: 1, type: 'inicio', responsibleRole: 'Triagem', estimatedMinutes: 5 }),
      makeStep({
        id: 's2',
        order: 2,
        type: 'decisao',
        responsibleRole: 'Analista',
        estimatedMinutes: 10,
        conditionYesStepId: 's3',
        conditionNoStepId: 's4',
      }),
      // Both s3 and s4 are in the same lane ('Supervisor') and have the same rank from s2 -> must NOT overlap!
      makeStep({ id: 's3', order: 3, type: 'acao', responsibleRole: 'Supervisor', estimatedMinutes: 15, nextStepId: 's5' }),
      makeStep({ id: 's4', order: 4, type: 'alerta', responsibleRole: 'Supervisor', estimatedMinutes: 8, nextStepId: 's5' }),
      makeStep({ id: 's5', order: 5, type: 'fim', responsibleRole: 'Triagem', estimatedMinutes: 2 }),
    ];

    const graph = buildPopFlowGraph(steps);
    const layout = computePopFlowLayout(graph, 'swimlanes');

    expect(layout.swimlaneBands).toHaveLength(3);
    expect(layout.swimlaneBands.map((b) => b.roleLabel)).toEqual([
      'Triagem',
      'Analista',
      'Supervisor',
    ]);
    expect(layout.swimlaneBands[0]).toMatchObject({ stepCount: 2, totalMinutes: 7 });
    expect(layout.swimlaneBands[1]).toMatchObject({ stepCount: 1, totalMinutes: 10 });
    expect(layout.swimlaneBands[2]).toMatchObject({ stepCount: 2, totalMinutes: 23 });

    // Uniform band heights
    const bandHeights = new Set(layout.swimlaneBands.map((b) => b.height));
    expect(bandHeights.size).toBe(1);

    const n1 = layout.nodeById.get('s1')!;
    const n2 = layout.nodeById.get('s2')!;
    const n3 = layout.nodeById.get('s3')!;
    const n4 = layout.nodeById.get('s4')!;
    const n5 = layout.nodeById.get('s5')!;

    // Distinct column X per role
    expect(n1.x).toBeLessThan(n2.x);
    expect(n2.x).toBeLessThan(n3.x);
    // s1 and s5 share column 0 (Triagem)
    expect(n1.x).toBe(n5.x);

    // Chronological Y progression across handoffs
    expect(n1.y).toBeLessThan(n2.y);
    expect(n2.y).toBeLessThan(n3.y);
    expect(n2.y).toBeLessThan(n4.y);
    expect(n5.y).toBeGreaterThan(n3.y);
    expect(n5.y).toBeGreaterThan(n4.y);

    // Non-overlapping nodes in the same lane (Supervisor: s3 and s4)
    const verticalOverlap = n3.y < n4.y + n4.height && n4.y < n3.y + n3.height;
    expect(verticalOverlap).toBe(false);

    // Cross-lane edges included in toReactFlowElements along with swimlaneBand nodes
    const rf = toReactFlowElements({
      graph,
      layout,
      mode: 'view',
      compact: false,
      editable: true,
    });
    const bandNodes = rf.nodes.filter((n) => n.type === 'swimlaneBand');
    const stepNodes = rf.nodes.filter((n) => n.type === 'popStep');
    expect(bandNodes).toHaveLength(3);
    expect(stepNodes).toHaveLength(5);
    expect(bandNodes[0]).toMatchObject({
      draggable: false,
      selectable: false,
      focusable: false,
      zIndex: -1,
    });
    expect((bandNodes[0].data as PopSwimlaneBandData).roleLabel).toBe('Triagem');
    // In swimlanes mode, step nodes are not draggable even when editable=true
    expect(stepNodes.every((n) => n.draggable === false)).toBe(true);
    // Cross-lane edges preserved
    expect(rf.edges).toHaveLength(graph.edges.length);
    expect(rf.edges.some((e) => e.source === 's1' && e.target === 's2')).toBe(true);
    expect(rf.edges.some((e) => e.source === 's4' && e.target === 's5')).toBe(true);
  });
});

describe('popFlowLayout — toReactFlowElements', () => {
  it('maps handles, positions, simulation animated/dimmed states, runbook state, and edge metadata', () => {
    const steps: PopStep[] = [
      makeStep({ id: 's1', order: 1, type: 'inicio', title: 'Início', estimatedMinutes: 5 }),
      makeStep({
        id: 's2',
        order: 2,
        type: 'decisao',
        title: 'Validar',
        conditionYesStepId: 's3',
        conditionNoStepId: 's4',
        conditionYesLabel: 'Aprovado',
        conditionNoLabel: 'Devolver',
      }),
      makeStep({ id: 's3', order: 3, type: 'subpop', title: 'Chamar POP', subPopId: 'pop-9', nextStepId: 's5' }),
      makeStep({ id: 's4', order: 4, type: 'acao', title: 'Revisar', nextStepId: 's5' }),
      makeStep({ id: 's5', order: 5, type: 'fim', title: 'Fim' }),
    ];

    const graph = buildPopFlowGraph(steps, ['pop-9']);
    const layout = computePopFlowLayout(graph, 'horizontal');
    const simulation = simulatePopFlowPath(graph, { s2: 'yes' });
    const availablePopMap = new Map<string, Pick<GestaoPop, 'id' | 'code' | 'title'>>([
      ['pop-9', { id: 'pop-9', code: 'POP-009', title: 'Subprocesso Fiscal' }],
    ]);

    const rf = toReactFlowElements({
      graph,
      layout,
      mode: 'simulate',
      compact: true,
      editable: true,
      selectedStepId: 's3',
      availablePopMap,
      simulation,
      completedStepIds: ['s1'],
      currentRunbookStepId: 's2',
    });

    const nodeS3 = rf.nodes.find((n) => n.id === 's3')!;
    const nodeS4 = rf.nodes.find((n) => n.id === 's4')!;
    expect(nodeS3.sourcePosition).toBe(Position.Right);
    expect(nodeS3.targetPosition).toBe(Position.Left);
    expect(nodeS3.selected).toBe(true);
    expect(nodeS3.draggable).toBe(true);

    const s3Data = nodeS3.data as PopStepNodeData;
    const s4Data = nodeS4.data as PopStepNodeData;
    expect(s3Data.isVisited).toBe(true);
    expect(s3Data.isDimmed).toBe(false);
    expect(s3Data.linkedPop).toEqual({ id: 'pop-9', code: 'POP-009', title: 'Subprocesso Fiscal' });
    expect(s4Data.isVisited).toBe(false);
    expect(s4Data.isDimmed).toBe(true);

    const yesEdge = rf.edges.find((e) => e.source === 's2' && e.target === 's3')!;
    const noEdge = rf.edges.find((e) => e.source === 's2' && e.target === 's4')!;

    expect(yesEdge.sourceHandle).toBe('yes');
    expect(yesEdge.animated).toBe(true);
    expect(yesEdge.style?.opacity).toBe(1);
    expect(yesEdge.markerEnd).toMatchObject({ type: MarkerType.ArrowClosed });
    expect(yesEdge.data).toMatchObject({
      sourceId: 's2',
      targetId: 's3',
      branch: 'yes',
      isExplicit: true,
    });

    expect(noEdge.sourceHandle).toBe('no');
    expect(noEdge.animated).toBe(false);
    expect(noEdge.style?.opacity).toBe(0.25);
    expect(noEdge.style?.strokeDasharray).toBe('6 4');
    expect(noEdge.data).toMatchObject({
      sourceId: 's2',
      targetId: 's4',
      branch: 'no',
      isExplicit: true,
    });
  });
});

describe('popFlowExport — buildPopFlow2dSvg', () => {
  it('generates a clean empty SVG when layout has no nodes', () => {
    const doc = createMockSvgDocument();
    const graph = buildPopFlowGraph([]);
    const layout = computePopFlowLayout(graph, 'vertical');

    const svg = buildPopFlow2dSvg(doc, graph, layout, {
      title: 'POP Vazio',
      theme: 'light',
    }) as unknown as MockSvgElement;

    expect(svg.tagName).toBe('svg');
    expect(svg.getAttribute('data-theme')).toBe('light');
    const texts = collectMockElements(svg, (el) => el.tagName === 'text').map((el) => el.textContent);
    expect(texts).toContain('POP Vazio');
    expect(texts).toContain('Nenhuma etapa cadastrada');
  });

  it('builds 2D SVG with swimlane bands, cross-lane arrows, decision badges, loop detour, and dark theme', () => {
    const doc = createMockSvgDocument();
    const steps: PopStep[] = [
      makeStep({ id: 's1', order: 1, type: 'inicio', title: 'Abrir chamado', responsibleRole: 'Suporte' }),
      makeStep({
        id: 's2',
        order: 2,
        type: 'decisao',
        title: 'Resolvido N1?',
        responsibleRole: 'Suporte',
        conditionYesStepId: 's4',
        conditionNoStepId: 's3',
        conditionYesLabel: 'Sim',
        conditionNoLabel: 'Escalar',
      }),
      makeStep({
        id: 's3',
        order: 3,
        type: 'subpop',
        title: 'Fluxo N2',
        responsibleRole: 'Engenharia',
        subPopId: 'pop-n2',
        nextStepId: 's2',
      }),
      makeStep({ id: 's4', order: 4, type: 'fim', title: 'Fechar', responsibleRole: 'Suporte' }),
    ];

    const graph = buildPopFlowGraph(steps, ['pop-n2']);
    const layout = computePopFlowLayout(graph, 'swimlanes');
    const availablePopMap = new Map<string, Pick<GestaoPop, 'id' | 'code' | 'title'>>([
      ['pop-n2', { id: 'pop-n2', code: 'POP-N2', title: 'Atendimento N2' }],
    ]);

    const svg = buildPopFlow2dSvg(doc, graph, layout, {
      title: 'Atendimento Suporte',
      theme: 'dark',
      availablePopMap,
    }) as unknown as MockSvgElement;

    expect(svg.tagName).toBe('svg');
    expect(svg.getAttribute('data-layout-mode')).toBe('swimlanes');
    expect(svg.getAttribute('data-theme')).toBe('dark');
    expect(Number(svg.getAttribute('width'))).toBeGreaterThanOrEqual(layout.bounds.width);
    expect(Number(svg.getAttribute('height'))).toBeGreaterThanOrEqual(layout.bounds.height + 48);

    const markers = collectMockElements(svg, (el) => el.tagName === 'marker');
    expect(markers.length).toBeGreaterThanOrEqual(4);

    const bandGroups = collectMockElements(svg, (el) => Boolean(el.getAttribute('data-swimlane-key')));
    expect(bandGroups).toHaveLength(2);

    const edgePaths = collectMockElements(svg, (el) => Boolean(el.getAttribute('data-edge-id')));
    expect(edgePaths).toHaveLength(graph.edges.length);
    const loopPath = edgePaths.find((el) => el.getAttribute('data-edge-kind') === 'loop');
    expect(loopPath?.getAttribute('stroke-dasharray')).toBe('6 4');

    const stepGroups = collectMockElements(svg, (el) => Boolean(el.getAttribute('data-step-id')));
    expect(stepGroups).toHaveLength(4);
    expect(stepGroups.map((el) => el.getAttribute('data-step-type'))).toEqual([
      'inicio',
      'decisao',
      'subpop',
      'fim',
    ]);

    const allTexts = collectMockElements(svg, (el) => el.tagName === 'text').map((el) => el.textContent);
    expect(allTexts.some((t) => t.includes('POP POP-N2'))).toBe(true);
    expect(allTexts.some((t) => t.includes('◆ DECISÃO'))).toBe(true);
  });
});

describe('popFlowLayout — mergeReactFlowNodesPreservingMeasured & mergeReactFlowEdges', () => {
  function makeRfNode(overrides: Partial<Node> & { id: string }): Node {
    return {
      type: 'popStep',
      position: { x: 72, y: 72 },
      sourcePosition: Position.Bottom,
      targetPosition: Position.Top,
      selected: false,
      draggable: true,
      connectable: true,
      width: 252,
      height: 144,
      data: { label: overrides.id, count: 1 },
      ...overrides,
    };
  }

  it('preserves prevNodes and individual Node references when all fields are unchanged (even with fresh data objects)', () => {
    const step = makeStep({ id: 's1', order: 1, type: 'acao' });
    const prevNodes: Node[] = [
      makeRfNode({
        id: 's1',
        measured: { width: 252, height: 144 },
        data: { step, isSelected: false, compact: false },
      }),
      makeRfNode({
        id: 's2',
        position: { x: 72, y: 288 },
        measured: { width: 252, height: 144 },
        data: { step, isSelected: false, compact: false },
      }),
    ];

    const nextNodes: Node[] = [
      makeRfNode({
        id: 's1',
        data: { step, isSelected: false, compact: false },
      }),
      makeRfNode({
        id: 's2',
        position: { x: 72, y: 288 },
        data: { step, isSelected: false, compact: false },
      }),
    ];

    const merged = mergeReactFlowNodesPreservingMeasured(prevNodes, nextNodes);
    expect(merged).toBe(prevNodes);
    expect(merged[0]).toBe(prevNodes[0]);
    expect(merged[1]).toBe(prevNodes[1]);
  });

  it('preserves measured when data, selected, or position changes without changing type or dimensions', () => {
    const step = makeStep({ id: 's1', order: 1, type: 'acao' });
    const prevMeasured = { width: 252, height: 144 };
    const prevNodes: Node[] = [
      makeRfNode({
        id: 's1',
        measured: prevMeasured,
        data: { step, isSelected: false },
      }),
      makeRfNode({
        id: 's2',
        position: { x: 72, y: 288 },
        measured: { width: 252, height: 144 },
        data: { step, isSelected: false },
      }),
    ];

    const nextNodes: Node[] = [
      makeRfNode({
        id: 's1',
        position: { x: 144, y: 108 },
        selected: true,
        data: { step, isSelected: true },
      }),
      makeRfNode({
        id: 's2',
        position: { x: 72, y: 288 },
        data: { step, isSelected: false },
      }),
    ];

    const merged = mergeReactFlowNodesPreservingMeasured(prevNodes, nextNodes);
    expect(merged).not.toBe(prevNodes);
    expect(merged[0].position).toEqual({ x: 144, y: 108 });
    expect(merged[0].selected).toBe(true);
    expect(merged[0].data).toEqual({ step, isSelected: true });
    expect(merged[0].measured).toBe(prevMeasured);
    // Untouched node s2 keeps exact object reference
    expect(merged[1]).toBe(prevNodes[1]);
  });

  it('drops measured when width, height, or type changes', () => {
    const prevNodes: Node[] = [
      makeRfNode({
        id: 's1',
        type: 'popStep',
        width: 252,
        height: 144,
        measured: { width: 252, height: 144 },
      }),
      makeRfNode({
        id: 's2',
        type: 'popStep',
        width: 252,
        height: 144,
        measured: { width: 252, height: 144 },
      }),
    ];

    const nextNodes: Node[] = [
      makeRfNode({
        id: 's1',
        type: 'popStep',
        width: 252,
        height: 108, // compact mode changed height
      }),
      makeRfNode({
        id: 's2',
        type: 'swimlaneBand', // type changed
        width: 252,
        height: 144,
      }),
    ];

    const merged = mergeReactFlowNodesPreservingMeasured(prevNodes, nextNodes);
    expect(merged[0].height).toBe(108);
    expect(merged[0].measured).toBeUndefined();
    expect(merged[1].type).toBe('swimlaneBand');
    expect(merged[1].measured).toBeUndefined();
  });

  it('preserves edge references when edges are structurally unchanged and updates when changed', () => {
    const steps: PopStep[] = [
      makeStep({ id: 's1', order: 1, type: 'inicio' }),
      makeStep({ id: 's2', order: 2, type: 'fim' }),
    ];
    const graph = buildPopFlowGraph(steps);
    const layout = computePopFlowLayout(graph, 'vertical');

    const first = toReactFlowElements({
      graph,
      layout,
      mode: 'view',
      compact: false,
      editable: false,
    });
    const second = toReactFlowElements({
      graph,
      layout,
      mode: 'view',
      compact: false,
      editable: false,
    });

    const unchanged = mergeReactFlowEdges(first.edges, second.edges);
    expect(unchanged).toBe(first.edges);

    const animatedSecond = [
      { ...second.edges[0], animated: true },
    ];
    const updated = mergeReactFlowEdges(first.edges, animatedSecond);
    expect(updated).not.toBe(first.edges);
    expect(updated[0].animated).toBe(true);
  });
});
