import dagre from '@dagrejs/dagre';
import { MarkerType, Position, type Edge, type Node } from '@xyflow/react';
import type { GestaoPop, PopStep, PopStepType } from '../types/gestao';
import type { PopFlowEdge, PopFlowGraph, PopPathSimulationResult } from './popFlowGraph';

export type PopFlowLayoutMode = 'vertical' | 'horizontal' | 'swimlanes';
export type PopFlowInteractionMode = 'view' | 'simulate' | 'runbook' | 'edit';

/** Tamanho do grid (px) usado para alinhar e prender (snap) os cards no canvas 2D. */
export const POP_FLOW_GRID_SIZE = 18;

/**
 * Arredonda uma coordenada para o múltiplo mais próximo da grade (`gridSize`),
 * evitando `-0`.
 */
export function snapToFlowGrid(value: number, gridSize: number = POP_FLOW_GRID_SIZE): number {
  if (!Number.isFinite(value) || !Number.isFinite(gridSize) || gridSize <= 0) {
    return 0;
  }
  const snapped = Math.round(value / gridSize) * gridSize;
  return Object.is(snapped, -0) ? 0 : snapped;
}

export interface PopLayoutNode {
  step: PopStep;
  stepIndex: number;
  x: number;
  y: number;
  width: number;
  height: number;
  laneKey?: string;
}

export interface PopSwimlaneBand {
  roleKey: string;
  roleLabel: string;
  stepCount: number;
  totalMinutes: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PopFlowLayoutResult {
  mode: PopFlowLayoutMode;
  nodes: PopLayoutNode[];
  nodeById: Map<string, PopLayoutNode>;
  swimlaneBands: PopSwimlaneBand[];
  bounds: {
    width: number;
    height: number;
  };
}

export interface ComputePopFlowLayoutOptions {
  compact?: boolean;
  ignoreSavedPositions?: boolean;
}

export type PopStepNodeData = {
  step: PopStep;
  stepNumber: number;
  stepIndex: number;
  layoutMode: PopFlowLayoutMode;
  interactionMode: PopFlowInteractionMode;
  compact: boolean;
  editable: boolean;
  isSelected: boolean;
  isVisited: boolean;
  isDimmed: boolean;
  isActiveDecision: boolean;
  isCompleted: boolean;
  isCurrentRunbook: boolean;
  linkedPop: Pick<GestaoPop, 'id' | 'code' | 'title'> | null;
  hasYesTarget: boolean;
  hasNoTarget: boolean;
  hasDefaultTarget: boolean;
  [key: string]: unknown;
};

export type PopSwimlaneBandData = {
  roleKey: string;
  roleLabel: string;
  stepCount: number;
  totalMinutes: number;
  [key: string]: unknown;
};

export type PopFlowEdgeData = {
  sourceId: string;
  targetId: string;
  branch: PopFlowEdge['branch'];
  kind: PopFlowEdge['kind'];
  isExplicit: boolean;
  [key: string]: unknown;
};

export interface ToReactFlowElementsParams {
  graph: PopFlowGraph;
  layout: PopFlowLayoutResult;
  mode: PopFlowInteractionMode;
  compact: boolean;
  editable: boolean;
  selectedStepId?: string | null;
  availablePopMap?: ReadonlyMap<string, Pick<GestaoPop, 'id' | 'code' | 'title'>>;
  simulation?: PopPathSimulationResult | null;
  completedStepIds?: ReadonlySet<string> | readonly string[];
  currentRunbookStepId?: string | null;
}

export interface ReactFlowElementsResult {
  nodes: Node[];
  edges: Edge<PopFlowEdgeData>[];
}

const DEFAULT_SWIMLANE_LABEL = 'Sem responsável definido';

const DAGRE_NODESEP = 54;
const DAGRE_RANKSEP = 72;
const DAGRE_MARGIN_X = 36;
const DAGRE_MARGIN_Y = 36;
const BOUNDS_PADDING = 36;

const SWIMLANE_WIDTH = 324;
const SWIMLANE_GAP = 18;
const SWIMLANE_HEADER_HEIGHT = 54;
const SWIMLANE_PAD_X = 36;
const SWIMLANE_PAD_Y = 36;
const SWIMLANE_HEADER_TO_FIRST_ROW_GAP = 18;
const SWIMLANE_ROW_GAP = 54;
const SWIMLANE_BOTTOM_PADDING = 36;

const EDGE_COLOR_YES = '#10b981';
const EDGE_COLOR_NO = '#ef4444';
const EDGE_COLOR_LOOP = '#f59e0b';
const EDGE_COLOR_DEFAULT = '#64748b';
const EDGE_COLOR_SKIP = '#3b82f6';

/**
 * Retorna dimensões determinísticas (largura x altura) por silhueta de etapa.
 * Todas as larguras e alturas são múltiplos de `2 * POP_FLOW_GRID_SIZE` (36px),
 * garantindo que os pontos centrais (`width / 2` e `height / 2`) caiam exatamente
 * sobre linhas da grade de 18px e mantenham conexões verticais/horizontais retas.
 */
export function getPopStepDimensions(
  type: PopStepType,
  compact: boolean
): { width: number; height: number } {
  if (type === 'inicio' || type === 'fim') {
    return { width: 216, height: 72 };
  }
  if (type === 'decisao') {
    return { width: 252, height: compact ? 108 : 144 };
  }
  return { width: 252, height: compact ? 108 : 144 };
}

function getStepLaneKey(step: PopStep): string {
  const roleLabel = step.responsibleRole.trim() || DEFAULT_SWIMLANE_LABEL;
  return roleLabel.toLocaleLowerCase('pt-BR');
}

function hasValidSavedPosition(step: PopStep): step is PopStep & { position: { x: number; y: number } } {
  return (
    step.position !== null &&
    step.position !== undefined &&
    typeof step.position.x === 'number' &&
    typeof step.position.y === 'number' &&
    Number.isFinite(step.position.x) &&
    Number.isFinite(step.position.y)
  );
}

function truncateText(value: string, maxLength: number): string {
  const trimmed = value.trim();
  if (trimmed.length <= maxLength) return trimmed;
  return `${trimmed.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
}

function formatEdgeLabel(edge: PopFlowEdge): string | undefined {
  if (edge.branch === 'yes') {
    const detail = edge.label?.trim();
    const base =
      !detail || detail.toLowerCase() === 'sim'
        ? 'Sim'
        : `Sim: ${truncateText(detail, 22)}`;
    return edge.kind === 'loop' ? `${base} ↺` : base;
  }

  if (edge.branch === 'no') {
    const detail = edge.label?.trim();
    const lower = detail?.toLowerCase();
    const base =
      !detail || lower === 'não' || lower === 'nao'
        ? 'Não'
        : `Não: ${truncateText(detail, 22)}`;
    return edge.kind === 'loop' ? `${base} ↺` : base;
  }

  if (edge.kind === 'loop') {
    return 'Retorno ↺';
  }

  if (edge.kind === 'skip') {
    return 'Salto';
  }

  return undefined;
}

function computeDagreLayout(
  graph: PopFlowGraph,
  layoutMode: 'vertical' | 'horizontal',
  compact: boolean,
  ignoreSavedPositions: boolean
): PopFlowLayoutResult {
  const allStepsHaveSavedPositions =
    !ignoreSavedPositions &&
    graph.orderedSteps.length > 0 &&
    graph.orderedSteps.every(hasValidSavedPosition);

  const nodes: PopLayoutNode[] = [];
  const nodeById = new Map<string, PopLayoutNode>();

  let maxRight = 0;
  let maxBottom = 0;

  // Caminho rápido: quando todas as etapas já possuem posição salva válida,
  // evita construir o grafo e executar dagre.layout(g) síncrono.
  if (allStepsHaveSavedPositions) {
    graph.orderedSteps.forEach((step, stepIndex) => {
      const dims = getPopStepDimensions(step.type, compact);
      const x = snapToFlowGrid(step.position!.x);
      const y = snapToFlowGrid(step.position!.y);

      const layoutNode: PopLayoutNode = {
        step,
        stepIndex,
        x,
        y,
        width: dims.width,
        height: dims.height,
      };

      nodes.push(layoutNode);
      nodeById.set(step.id, layoutNode);

      if (x + dims.width > maxRight) maxRight = x + dims.width;
      if (y + dims.height > maxBottom) maxBottom = y + dims.height;
    });

    return {
      mode: layoutMode,
      nodes,
      nodeById,
      swimlaneBands: [],
      bounds: {
        width: Math.max(0, Math.ceil(maxRight + BOUNDS_PADDING)),
        height: Math.max(0, Math.ceil(maxBottom + BOUNDS_PADDING)),
      },
    };
  }

  const g = new dagre.graphlib.Graph({ multigraph: true });
  g.setGraph({
    rankdir: layoutMode === 'horizontal' ? 'LR' : 'TB',
    nodesep: DAGRE_NODESEP,
    ranksep: DAGRE_RANKSEP,
    marginx: DAGRE_MARGIN_X,
    marginy: DAGRE_MARGIN_Y,
    acyclicer: 'greedy',
    ranker: 'network-simplex',
  });
  g.setDefaultEdgeLabel(() => ({}));

  const dimsById = new Map<string, { width: number; height: number }>();

  for (const step of graph.orderedSteps) {
    const dims = getPopStepDimensions(step.type, compact);
    dimsById.set(step.id, dims);
    g.setNode(step.id, { width: dims.width, height: dims.height });
  }

  // Adiciona apenas arestas de avanço (exclui loops) para que ciclos nunca invertam o ranking cronológico.
  for (const edge of graph.edges) {
    if (edge.kind === 'loop') continue;
    g.setEdge(
      edge.sourceId,
      edge.targetId,
      { weight: edge.branch === 'yes' ? 2 : 1 },
      edge.id
    );
  }

  dagre.layout(g);

  graph.orderedSteps.forEach((step, stepIndex) => {
    const dims = dimsById.get(step.id)!;
    const dagreNode = g.node(step.id);

    let x: number;
    let y: number;

    if (!ignoreSavedPositions && hasValidSavedPosition(step)) {
      x = snapToFlowGrid(step.position.x);
      y = snapToFlowGrid(step.position.y);
    } else {
      const cx = typeof dagreNode?.x === 'number' && Number.isFinite(dagreNode.x) ? dagreNode.x : dims.width / 2 + DAGRE_MARGIN_X;
      const cy = typeof dagreNode?.y === 'number' && Number.isFinite(dagreNode.y) ? dagreNode.y : dims.height / 2 + DAGRE_MARGIN_Y;
      x = snapToFlowGrid(cx - dims.width / 2);
      y = snapToFlowGrid(cy - dims.height / 2);
    }

    const layoutNode: PopLayoutNode = {
      step,
      stepIndex,
      x,
      y,
      width: dims.width,
      height: dims.height,
    };

    nodes.push(layoutNode);
    nodeById.set(step.id, layoutNode);

    if (x + dims.width > maxRight) maxRight = x + dims.width;
    if (y + dims.height > maxBottom) maxBottom = y + dims.height;
  });

  return {
    mode: layoutMode,
    nodes,
    nodeById,
    swimlaneBands: [],
    bounds: {
      width: Math.max(0, Math.ceil(maxRight + BOUNDS_PADDING)),
      height: Math.max(0, Math.ceil(maxBottom + BOUNDS_PADDING)),
    },
  };
}

function computeSwimlanesLayout(
  graph: PopFlowGraph,
  compact: boolean
): PopFlowLayoutResult {
  const laneIndexByKey = new Map<string, number>();
  graph.swimlanes.forEach((lane, idx) => {
    laneIndexByKey.set(lane.roleKey, idx);
  });

  // Relaxamento topológico sobre arestas de avanço (exclui loops)
  const rankById = new Map<string, number>();
  for (const step of graph.orderedSteps) {
    rankById.set(step.id, 0);
  }

  const forwardEdges = graph.edges.filter((edge) => edge.kind !== 'loop');
  const incomingForwardById = new Map<string, PopFlowEdge[]>();
  for (const step of graph.orderedSteps) {
    incomingForwardById.set(step.id, []);
  }
  for (const edge of forwardEdges) {
    incomingForwardById.get(edge.targetId)?.push(edge);
  }

  for (let iter = 0; iter < graph.orderedSteps.length; iter += 1) {
    let changed = false;
    for (const edge of forwardEdges) {
      const srcRank = rankById.get(edge.sourceId) ?? 0;
      const tgtRank = rankById.get(edge.targetId) ?? 0;
      if (srcRank + 1 > tgtRank) {
        rankById.set(edge.targetId, srcRank + 1);
        changed = true;
      }
    }
    if (!changed) break;
  }

  // Atribui linha final respeitando precedência cronológica e evitando qualquer colisão na mesma raia
  const occupiedCells = new Set<string>();
  const rowById = new Map<string, number>();
  const colById = new Map<string, number>();
  const dimsById = new Map<string, { width: number; height: number }>();

  let maxRow = 0;

  for (const step of graph.orderedSteps) {
    const laneKey = getStepLaneKey(step);
    const colIndex = laneIndexByKey.get(laneKey) ?? 0;
    const dims = getPopStepDimensions(step.type, compact);
    dimsById.set(step.id, dims);
    colById.set(step.id, colIndex);

    const incomingForward = incomingForwardById.get(step.id) ?? [];
    let minRow = rankById.get(step.id) ?? 0;

    for (const edge of incomingForward) {
      const predRow = rowById.get(edge.sourceId);
      if (predRow !== undefined && predRow + 1 > minRow) {
        minRow = predRow + 1;
      }
    }

    let row = minRow;
    while (occupiedCells.has(`${colIndex}:${row}`)) {
      row += 1;
    }

    occupiedCells.add(`${colIndex}:${row}`);
    rowById.set(step.id, row);
    if (row > maxRow) maxRow = row;
  }

  // Calcula altura real de cada linha
  const defaultRowHeight = compact ? 108 : 144;
  const rowHeights = new Array<number>(maxRow + 1).fill(0);
  for (const step of graph.orderedSteps) {
    const r = rowById.get(step.id) ?? 0;
    const h = dimsById.get(step.id)!.height;
    if (h > rowHeights[r]) {
      rowHeights[r] = h;
    }
  }
  for (let r = 0; r <= maxRow; r += 1) {
    if (rowHeights[r] === 0) {
      rowHeights[r] = defaultRowHeight;
    }
  }

  // Coordenada Y acumulada por linha
  const rowTopY = new Array<number>(maxRow + 1).fill(0);
  let cursorY = SWIMLANE_PAD_Y + SWIMLANE_HEADER_HEIGHT + SWIMLANE_HEADER_TO_FIRST_ROW_GAP;
  for (let r = 0; r <= maxRow; r += 1) {
    rowTopY[r] = cursorY;
    cursorY += rowHeights[r] + SWIMLANE_ROW_GAP;
  }

  const nodes: PopLayoutNode[] = [];
  const nodeById = new Map<string, PopLayoutNode>();
  let maxBottom = SWIMLANE_PAD_Y + SWIMLANE_HEADER_HEIGHT;

  graph.orderedSteps.forEach((step, stepIndex) => {
    const laneKey = getStepLaneKey(step);
    const colIndex = colById.get(step.id) ?? 0;
    const row = rowById.get(step.id) ?? 0;
    const dims = dimsById.get(step.id)!;

    const colX = SWIMLANE_PAD_X + colIndex * (SWIMLANE_WIDTH + SWIMLANE_GAP);
    const x = snapToFlowGrid(colX + (SWIMLANE_WIDTH - dims.width) / 2);
    const y = snapToFlowGrid(rowTopY[row] + (rowHeights[row] - dims.height) / 2);

    const layoutNode: PopLayoutNode = {
      step,
      stepIndex,
      x,
      y,
      width: dims.width,
      height: dims.height,
      laneKey,
    };

    nodes.push(layoutNode);
    nodeById.set(step.id, layoutNode);

    if (y + dims.height > maxBottom) {
      maxBottom = y + dims.height;
    }
  });

  const bandHeight = Math.max(
    SWIMLANE_HEADER_HEIGHT + 80,
    Math.ceil(maxBottom - SWIMLANE_PAD_Y + SWIMLANE_BOTTOM_PADDING)
  );

  const swimlaneBands: PopSwimlaneBand[] = graph.swimlanes.map((lane, colIndex) => ({
    roleKey: lane.roleKey,
    roleLabel: lane.roleLabel,
    stepCount: lane.stepCount,
    totalMinutes: lane.totalMinutes,
    x: SWIMLANE_PAD_X + colIndex * (SWIMLANE_WIDTH + SWIMLANE_GAP),
    y: SWIMLANE_PAD_Y,
    width: SWIMLANE_WIDTH,
    height: bandHeight,
  }));

  const laneCount = graph.swimlanes.length;
  const totalWidth =
    SWIMLANE_PAD_X * 2 +
    laneCount * SWIMLANE_WIDTH +
    Math.max(0, laneCount - 1) * SWIMLANE_GAP;
  const totalHeight = SWIMLANE_PAD_Y + bandHeight + SWIMLANE_PAD_Y;

  return {
    mode: 'swimlanes',
    nodes,
    nodeById,
    swimlaneBands,
    bounds: {
      width: Math.ceil(totalWidth),
      height: Math.ceil(totalHeight),
    },
  };
}

/**
 * Calcula o layout 2D completo de um `PopFlowGraph` nos modos `vertical`, `horizontal` ou `swimlanes`.
 * Função 100% pura e sem dependência de DOM.
 */
export function computePopFlowLayout(
  graph: PopFlowGraph,
  layoutMode: PopFlowLayoutMode,
  options?: ComputePopFlowLayoutOptions
): PopFlowLayoutResult {
  if (graph.orderedSteps.length === 0) {
    return {
      mode: layoutMode,
      nodes: [],
      nodeById: new Map(),
      swimlaneBands: [],
      bounds: { width: 0, height: 0 },
    };
  }

  const compact = Boolean(options?.compact);
  const ignoreSavedPositions = Boolean(options?.ignoreSavedPositions);

  if (layoutMode === 'swimlanes') {
    return computeSwimlanesLayout(graph, compact);
  }

  return computeDagreLayout(graph, layoutMode, compact, ignoreSavedPositions);
}

function normalizeIdSet(
  ids?: ReadonlySet<string> | readonly string[]
): ReadonlySet<string> {
  if (!ids) return new Set<string>();
  if (ids instanceof Set) return ids;
  return new Set(ids);
}

/**
 * Adapta `PopFlowGraph` + `PopFlowLayoutResult` para elementos tipados do `@xyflow/react` v13.
 */
export function toReactFlowElements(
  params: ToReactFlowElementsParams
): ReactFlowElementsResult {
  const {
    graph,
    layout,
    mode,
    compact,
    editable,
    selectedStepId = null,
    availablePopMap,
    simulation = null,
    completedStepIds,
    currentRunbookStepId = null,
  } = params;

  const isHorizontal = layout.mode === 'horizontal';
  const isEditable = editable || mode === 'edit';
  const isSimulating = mode === 'simulate' && simulation !== null;
  const visitedStepSet = new Set<string>(simulation?.visitedStepIds ?? []);
  const visitedEdgeSet = new Set<string>(simulation?.visitedEdgeIds ?? []);
  const completedSet = normalizeIdSet(completedStepIds);

  const nodes: Node[] = [];

  if (layout.mode === 'swimlanes') {
    for (const band of layout.swimlaneBands) {
      const bandData: PopSwimlaneBandData = {
        roleKey: band.roleKey,
        roleLabel: band.roleLabel,
        stepCount: band.stepCount,
        totalMinutes: band.totalMinutes,
      };

      const bandNode: Node<PopSwimlaneBandData, 'swimlaneBand'> = {
        id: `swimlane-${band.roleKey}`,
        type: 'swimlaneBand',
        position: { x: band.x, y: band.y },
        draggable: false,
        selectable: false,
        focusable: false,
        zIndex: -1,
        style: { width: band.width, height: band.height },
        data: bandData,
      };
      nodes.push(bandNode);
    }
  }

  for (const layoutNode of layout.nodes) {
    const { step, stepIndex } = layoutNode;
    const outEdges = graph.outgoingByStepId.get(step.id) ?? [];
    const isVisited = isSimulating && visitedStepSet.has(step.id);
    const isDimmed = isSimulating && !isVisited;
    const isActiveDecision =
      isSimulating && simulation?.activeDecisionStepId === step.id;
    const linkedPop =
      step.type === 'subpop' && step.subPopId && availablePopMap
        ? (availablePopMap.get(step.subPopId) ?? null)
        : null;

    const stepData: PopStepNodeData = {
      step,
      stepNumber: stepIndex + 1,
      stepIndex,
      layoutMode: layout.mode,
      interactionMode: mode,
      compact,
      editable: isEditable,
      isSelected: selectedStepId === step.id,
      isVisited,
      isDimmed,
      isActiveDecision,
      isCompleted: completedSet.has(step.id),
      isCurrentRunbook: mode === 'runbook' && currentRunbookStepId === step.id,
      linkedPop,
      hasYesTarget: outEdges.some((e) => e.branch === 'yes'),
      hasNoTarget: outEdges.some((e) => e.branch === 'no'),
      hasDefaultTarget: outEdges.some((e) => e.branch === 'default'),
    };

    const stepNode: Node<PopStepNodeData, 'popStep'> = {
      id: step.id,
      type: 'popStep',
      position: { x: layoutNode.x, y: layoutNode.y },
      sourcePosition: isHorizontal ? Position.Right : Position.Bottom,
      targetPosition: isHorizontal ? Position.Left : Position.Top,
      selected: selectedStepId === step.id,
      draggable: isEditable && layout.mode !== 'swimlanes',
      connectable: isEditable,
      width: layoutNode.width,
      height: layoutNode.height,
      data: stepData,
    };

    nodes.push(stepNode);
  }

  const edges: Edge<PopFlowEdgeData>[] = graph.edges.map((edge) => {
    const sourceHandle =
      edge.branch === 'yes' ? 'yes' : edge.branch === 'no' ? 'no' : 'default';

    let baseColor: string;
    let isDashed = false;

    if (edge.branch === 'yes') {
      baseColor = EDGE_COLOR_YES;
      isDashed = edge.kind === 'loop';
    } else if (edge.branch === 'no') {
      baseColor = EDGE_COLOR_NO;
      isDashed = true;
    } else if (edge.kind === 'loop') {
      baseColor = EDGE_COLOR_LOOP;
      isDashed = true;
    } else if (edge.kind === 'skip') {
      baseColor = EDGE_COLOR_SKIP;
    } else {
      baseColor = EDGE_COLOR_DEFAULT;
    }

    const isVisitedEdge = isSimulating && visitedEdgeSet.has(edge.id);
    const isDimmedEdge = isSimulating && !isVisitedEdge;

    const strokeColor =
      isVisitedEdge && edge.branch === 'default' && edge.kind !== 'loop'
        ? EDGE_COLOR_YES
        : baseColor;
    const strokeWidth = isVisitedEdge ? 2.8 : edge.branch === 'default' ? 1.8 : 2;
    const opacity = isDimmedEdge ? 0.25 : 1;

    const label = formatEdgeLabel(edge);

    const rfEdge: Edge<PopFlowEdgeData> = {
      id: edge.id,
      source: edge.sourceId,
      target: edge.targetId,
      sourceHandle,
      type: 'smoothstep',
      animated: isVisitedEdge,
      label,
      markerEnd: {
        type: MarkerType.ArrowClosed,
        color: strokeColor,
        width: 18,
        height: 18,
      },
      style: {
        stroke: strokeColor,
        strokeWidth,
        strokeDasharray: isDashed ? '6 4' : undefined,
        opacity,
      },
      labelStyle: {
        fill: strokeColor,
        fontWeight: 600,
        fontSize: 11,
        opacity,
      },
      labelBgStyle: {
        fill: 'var(--paper, #ffffff)',
        fillOpacity: isDimmedEdge ? 0.45 : 0.94,
        stroke: strokeColor,
        strokeWidth: 0.75,
        strokeOpacity: isDimmedEdge ? 0.25 : 0.35,
      },
      labelBgPadding: [6, 3],
      labelBgBorderRadius: 6,
      data: {
        sourceId: edge.sourceId,
        targetId: edge.targetId,
        branch: edge.branch,
        kind: edge.kind,
        isExplicit: edge.isExplicit,
      },
    };

    return rfEdge;
  });

  return { nodes, edges };
}

function shallowEqualRecord(
  a: Record<string, unknown> | undefined,
  b: Record<string, unknown> | undefined
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(b, key) || !Object.is(a[key], b[key])) {
      return false;
    }
  }
  return true;
}

/**
 * Mescla nós recalculados com os nós atuais do React Flow preservando `measured`
 * e a identidade dos objetos `Node` inalterados para evitar ciclos de ResizeObserver
 * e StoreUpdater no `@xyflow/react`.
 */
export function mergeReactFlowNodesPreservingMeasured(
  prevNodes: readonly Node[],
  nextNodes: readonly Node[]
): Node[] {
  if (prevNodes.length === 0 && nextNodes.length === 0) {
    return prevNodes as Node[];
  }

  const prevById = new Map<string, Node>();
  for (const node of prevNodes) {
    prevById.set(node.id, node);
  }

  let allSame = prevNodes.length === nextNodes.length;
  const merged: Node[] = [];

  for (let i = 0; i < nextNodes.length; i += 1) {
    const next = nextNodes[i];
    const prev = prevById.get(next.id);
    if (!prev) {
      allSame = false;
      merged.push(next);
      continue;
    }

    const isUnchanged =
      prev.type === next.type &&
      prev.position.x === next.position.x &&
      prev.position.y === next.position.y &&
      prev.selected === next.selected &&
      prev.draggable === next.draggable &&
      prev.connectable === next.connectable &&
      prev.selectable === next.selectable &&
      prev.focusable === next.focusable &&
      prev.sourcePosition === next.sourcePosition &&
      prev.targetPosition === next.targetPosition &&
      prev.width === next.width &&
      prev.height === next.height &&
      prev.zIndex === next.zIndex &&
      prev.className === next.className &&
      shallowEqualRecord(
        prev.style as Record<string, unknown> | undefined,
        next.style as Record<string, unknown> | undefined
      ) &&
      shallowEqualRecord(
        prev.data as Record<string, unknown> | undefined,
        next.data as Record<string, unknown> | undefined
      );

    if (isUnchanged) {
      if (prevNodes[i]?.id !== next.id) {
        allSame = false;
      }
      merged.push(prev);
      continue;
    }

    allSame = false;
    const canPreserveMeasured =
      prev.measured !== undefined &&
      prev.type === next.type &&
      prev.width === next.width &&
      prev.height === next.height &&
      prev.style?.width === next.style?.width &&
      prev.style?.height === next.style?.height;

    if (next.measured === undefined && canPreserveMeasured) {
      merged.push({ ...next, measured: prev.measured });
    } else {
      merged.push(next);
    }
  }

  return allSame ? (prevNodes as Node[]) : merged;
}

function areEdgeMarkersEqual(a: Edge['markerEnd'], b: Edge['markerEnd']): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a === 'string' || typeof b === 'string') return false;
  return (
    a.type === b.type &&
    a.color === b.color &&
    a.width === b.width &&
    a.height === b.height
  );
}

/**
 * Mescla arestas recalculadas preservando referências anteriores quando
 * nenhuma propriedade visual ou estrutural mudou.
 */
export function mergeReactFlowEdges<T extends Record<string, unknown>>(
  prevEdges: readonly Edge<T>[],
  nextEdges: readonly Edge<T>[]
): Edge<T>[] {
  if (prevEdges.length === 0 && nextEdges.length === 0) {
    return prevEdges as Edge<T>[];
  }

  const prevById = new Map<string, Edge<T>>();
  for (const edge of prevEdges) {
    prevById.set(edge.id, edge);
  }

  let allSame = prevEdges.length === nextEdges.length;
  const merged: Edge<T>[] = [];

  for (let i = 0; i < nextEdges.length; i += 1) {
    const next = nextEdges[i];
    const prev = prevById.get(next.id);
    if (!prev) {
      allSame = false;
      merged.push(next);
      continue;
    }

    const isSame =
      prev.source === next.source &&
      prev.target === next.target &&
      prev.sourceHandle === next.sourceHandle &&
      prev.targetHandle === next.targetHandle &&
      prev.type === next.type &&
      prev.animated === next.animated &&
      prev.label === next.label &&
      prev.labelBgBorderRadius === next.labelBgBorderRadius &&
      prev.labelBgPadding?.[0] === next.labelBgPadding?.[0] &&
      prev.labelBgPadding?.[1] === next.labelBgPadding?.[1] &&
      areEdgeMarkersEqual(prev.markerEnd, next.markerEnd) &&
      shallowEqualRecord(
        prev.style as Record<string, unknown> | undefined,
        next.style as Record<string, unknown> | undefined
      ) &&
      shallowEqualRecord(
        prev.labelStyle as Record<string, unknown> | undefined,
        next.labelStyle as Record<string, unknown> | undefined
      ) &&
      shallowEqualRecord(
        prev.labelBgStyle as Record<string, unknown> | undefined,
        next.labelBgStyle as Record<string, unknown> | undefined
      ) &&
      shallowEqualRecord(
        prev.data as Record<string, unknown> | undefined,
        next.data as Record<string, unknown> | undefined
      );

    if (isSame) {
      if (prevEdges[i]?.id !== next.id) {
        allSame = false;
      }
      merged.push(prev);
    } else {
      allSame = false;
      merged.push(next);
    }
  }

  return allSame ? (prevEdges as Edge<T>[]) : merged;
}
