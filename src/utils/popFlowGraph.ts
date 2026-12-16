import type { PopStep } from '../types/gestao';

export type PopEdgeKind = 'sequential' | 'skip' | 'loop';
export type PopEdgeBranch = 'default' | 'yes' | 'no';
export type PopEdgeLaneSide = 'left' | 'right';

export interface PopFlowEdge {
  id: string;
  sourceId: string;
  targetId: string;
  sourceIndex: number;
  targetIndex: number;
  branch: PopEdgeBranch;
  kind: PopEdgeKind;
  label?: string;
  isExplicit: boolean;
  laneIndex: number;
  laneSide: PopEdgeLaneSide;
}

export type PopFlowIssueSeverity = 'warning' | 'info';

export type PopFlowIssueCode =
  | 'missing_start'
  | 'missing_end'
  | 'unreachable_step'
  | 'decision_missing_no_target'
  | 'dead_end_step'
  | 'cycle_without_exit'
  | 'subpop_missing_target';

export interface PopFlowValidationIssue {
  code: PopFlowIssueCode;
  severity: PopFlowIssueSeverity;
  message: string;
  stepId?: string;
  stepOrder?: number;
}

export interface PopSwimlaneGroup {
  roleKey: string;
  roleLabel: string;
  steps: PopStep[];
  totalMinutes: number;
  stepCount: number;
}

export interface PopPathSimulationResult {
  visitedStepIds: string[];
  visitedEdgeIds: string[];
  totalMinutes: number;
  reachedEnd: boolean;
  loopDetected: boolean;
  activeDecisionStepId: string | null;
}

export interface PopFlowDurationBounds {
  totalAllStepsMinutes: number;
  minPathMinutes: number | null;
  maxPathMinutes: number | null;
}

export interface PopFlowGraph {
  orderedSteps: PopStep[];
  stepById: Map<string, PopStep>;
  stepIndexById: Map<string, number>;
  edges: PopFlowEdge[];
  outgoingByStepId: Map<string, PopFlowEdge[]>;
  incomingByStepId: Map<string, PopFlowEdge[]>;
  startStepIds: string[];
  endStepIds: string[];
  maxLeftLanes: number;
  maxRightLanes: number;
  issues: PopFlowValidationIssue[];
  swimlanes: PopSwimlaneGroup[];
  durationBounds: PopFlowDurationBounds;
}

export interface AssignedEdgeLanesResult {
  edges: PopFlowEdge[];
  maxLeftLanes: number;
  maxRightLanes: number;
}

const DEFAULT_SWIMLANE_LABEL = 'Sem responsável definido';

function getPositiveMinutes(step: PopStep): number {
  if (
    typeof step.estimatedMinutes === 'number' &&
    Number.isFinite(step.estimatedMinutes) &&
    step.estimatedMinutes > 0
  ) {
    return step.estimatedMinutes;
  }
  return 0;
}

function classifyEdgeKind(sourceIndex: number, targetIndex: number): PopEdgeKind {
  if (targetIndex === sourceIndex + 1) return 'sequential';
  if (targetIndex > sourceIndex + 1) return 'skip';
  return 'loop';
}

function resolveValidTargetId(
  rawTargetId: string | null | undefined,
  selfId: string,
  stepIndexById: ReadonlyMap<string, number>
): string | null {
  if (!rawTargetId) return null;
  const trimmed = rawTargetId.trim();
  if (!trimmed || trimmed === selfId) return null;
  return stepIndexById.has(trimmed) ? trimmed : null;
}

function normalizeAvailablePopIds(
  availablePopIds?: ReadonlySet<string> | readonly string[]
): ReadonlySet<string> | null {
  if (!availablePopIds) return null;
  if (availablePopIds instanceof Set) return availablePopIds;
  return new Set(availablePopIds);
}

function intervalsOverlap(a: readonly [number, number], b: readonly [number, number]): boolean {
  return a[0] <= b[1] && b[0] <= a[1];
}

function assignSideLanes(sideEdges: PopFlowEdge[]): {
  laneByEdgeId: Map<string, number>;
  maxLanes: number;
} {
  const laneByEdgeId = new Map<string, number>();
  if (sideEdges.length === 0) {
    return { laneByEdgeId, maxLanes: 0 };
  }

  const sorted = [...sideEdges].sort((a, b) => {
    const aStart = Math.min(a.sourceIndex, a.targetIndex);
    const aEnd = Math.max(a.sourceIndex, a.targetIndex);
    const bStart = Math.min(b.sourceIndex, b.targetIndex);
    const bEnd = Math.max(b.sourceIndex, b.targetIndex);
    const spanDiff = aEnd - aStart - (bEnd - bStart);
    if (spanDiff !== 0) return spanDiff;
    if (aStart !== bStart) return aStart - bStart;
    if (a.sourceIndex !== b.sourceIndex) return a.sourceIndex - b.sourceIndex;
    return a.id.localeCompare(b.id);
  });

  const lanes: Array<Array<readonly [number, number]>> = [];

  for (const edge of sorted) {
    const interval: readonly [number, number] = [
      Math.min(edge.sourceIndex, edge.targetIndex),
      Math.max(edge.sourceIndex, edge.targetIndex),
    ];

    let placedLane = -1;
    for (let laneIdx = 0; laneIdx < lanes.length; laneIdx += 1) {
      const hasConflict = lanes[laneIdx].some((existing) => intervalsOverlap(existing, interval));
      if (!hasConflict) {
        lanes[laneIdx].push(interval);
        placedLane = laneIdx;
        break;
      }
    }

    if (placedLane === -1) {
      lanes.push([interval]);
      placedLane = lanes.length - 1;
    }

    laneByEdgeId.set(edge.id, placedLane);
  }

  return {
    laneByEdgeId,
    maxLanes: lanes.length,
  };
}

/**
 * Atribui trilhos (`laneSide` e `laneIndex`) sem sobreposição para arestas não-sequenciais
 * e ramos `no`, usando coloração gulosa de intervalos por lado.
 */
export function assignEdgeLanes(edges: readonly PopFlowEdge[]): AssignedEdgeLanesResult {
  const leftEdges: PopFlowEdge[] = [];
  const rightEdges: PopFlowEdge[] = [];
  const sideByEdgeId = new Map<string, PopEdgeLaneSide>();

  for (const edge of edges) {
    const needsSideLane = edge.kind !== 'sequential' || edge.branch === 'no';
    if (!needsSideLane) {
      sideByEdgeId.set(edge.id, 'right');
      continue;
    }

    const side: PopEdgeLaneSide =
      edge.kind === 'loop' || edge.branch === 'no' ? 'left' : 'right';
    sideByEdgeId.set(edge.id, side);

    if (side === 'left') {
      leftEdges.push(edge);
    } else {
      rightEdges.push(edge);
    }
  }

  const leftResult = assignSideLanes(leftEdges);
  const rightResult = assignSideLanes(rightEdges);

  const assignedEdges = edges.map((edge): PopFlowEdge => {
    const laneSide = sideByEdgeId.get(edge.id) ?? 'right';
    const laneIndex =
      laneSide === 'left'
        ? (leftResult.laneByEdgeId.get(edge.id) ?? 0)
        : (rightResult.laneByEdgeId.get(edge.id) ?? 0);
    return {
      ...edge,
      laneSide,
      laneIndex,
    };
  });

  return {
    edges: assignedEdges,
    maxLeftLanes: leftResult.maxLanes,
    maxRightLanes: rightResult.maxLanes,
  };
}

/**
 * Valida estruturalmente um fluxo de POP e retorna avisos não-bloqueantes em pt-BR.
 */
export function validatePopFlow(
  orderedSteps: readonly PopStep[],
  edges: readonly PopFlowEdge[],
  availablePopIds?: ReadonlySet<string> | readonly string[]
): PopFlowValidationIssue[] {
  if (orderedSteps.length === 0) {
    return [];
  }

  const issues: PopFlowValidationIssue[] = [];
  const outgoing = new Map<string, PopFlowEdge[]>();
  const incoming = new Map<string, PopFlowEdge[]>();

  for (const step of orderedSteps) {
    outgoing.set(step.id, []);
    incoming.set(step.id, []);
  }

  for (const edge of edges) {
    outgoing.get(edge.sourceId)?.push(edge);
    incoming.get(edge.targetId)?.push(edge);
  }

  const startSteps = orderedSteps.filter((step) => step.type === 'inicio');
  const endSteps = orderedSteps.filter((step) => step.type === 'fim');

  if (startSteps.length === 0) {
    issues.push({
      code: 'missing_start',
      severity: 'info',
      message: 'Nenhuma etapa do tipo "Início" definida. O fluxo começará pela primeira etapa.',
    });
  }

  if (endSteps.length === 0) {
    issues.push({
      code: 'missing_end',
      severity: 'warning',
      message: 'Nenhuma etapa do tipo "Fim" definida neste fluxo.',
    });
  }

  // BFS a partir das etapas de início para detectar etapas inalcançáveis
  const reachable = new Set<string>();
  const queue: string[] =
    startSteps.length > 0 ? startSteps.map((s) => s.id) : [orderedSteps[0].id];

  for (const rootId of queue) {
    reachable.add(rootId);
  }

  let head = 0;
  while (head < queue.length) {
    const currentId = queue[head];
    head += 1;
    const outEdges = outgoing.get(currentId) ?? [];
    for (const edge of outEdges) {
      if (!reachable.has(edge.targetId)) {
        reachable.add(edge.targetId);
        queue.push(edge.targetId);
      }
    }
  }

  const availablePopSet = normalizeAvailablePopIds(availablePopIds);

  orderedSteps.forEach((step, index) => {
    const stepOrder = index + 1;
    const stepTitle = step.title.trim() || `Etapa #${stepOrder}`;
    const outEdges = outgoing.get(step.id) ?? [];

    if (!reachable.has(step.id)) {
      issues.push({
        code: 'unreachable_step',
        severity: 'warning',
        stepId: step.id,
        stepOrder,
        message: `Etapa #${stepOrder} ("${stepTitle}") é inalcançável a partir do início do fluxo.`,
      });
    }

    if (step.type === 'decisao') {
      const hasNoBranch = outEdges.some((edge) => edge.branch === 'no');
      if (!hasNoBranch) {
        issues.push({
          code: 'decision_missing_no_target',
          severity: 'warning',
          stepId: step.id,
          stepOrder,
          message: `Decisão #${stepOrder} ("${stepTitle}") não possui destino configurado para o ramo "Não".`,
        });
      }
    }

    if (step.type !== 'fim' && outEdges.length === 0) {
      const isDecisionWithoutNo =
        step.type === 'decisao' && !outEdges.some((edge) => edge.branch === 'no');
      if (!isDecisionWithoutNo) {
        issues.push({
          code: 'dead_end_step',
          severity: 'warning',
          stepId: step.id,
          stepOrder,
          message: `Etapa #${stepOrder} ("${stepTitle}") não possui saída e não é uma etapa de "Fim".`,
        });
      }
    }

    if (step.type === 'subpop') {
      const targetPopId = step.subPopId?.trim() || '';
      if (!targetPopId) {
        issues.push({
          code: 'subpop_missing_target',
          severity: 'warning',
          stepId: step.id,
          stepOrder,
          message: `Subprocesso #${stepOrder} ("${stepTitle}") não possui um POP vinculado.`,
        });
      } else if (availablePopSet && !availablePopSet.has(targetPopId)) {
        issues.push({
          code: 'subpop_missing_target',
          severity: 'warning',
          stepId: step.id,
          stepOrder,
          message: `Subprocesso #${stepOrder} ("${stepTitle}") aponta para um POP inexistente ou indisponível.`,
        });
      }
    }
  });

  // Reverse-BFS a partir dos nós `fim` para detectar ciclos sem saída
  if (endSteps.length > 0) {
    const canReachEnd = new Set<string>();
    const revQueue: string[] = endSteps.map((s) => s.id);
    for (const endId of revQueue) {
      canReachEnd.add(endId);
    }

    let revHead = 0;
    while (revHead < revQueue.length) {
      const currentId = revQueue[revHead];
      revHead += 1;
      const inEdges = incoming.get(currentId) ?? [];
      for (const edge of inEdges) {
        if (!canReachEnd.has(edge.sourceId)) {
          canReachEnd.add(edge.sourceId);
          revQueue.push(edge.sourceId);
        }
      }
    }

    // Um nó que não alcança nenhum `fim` pertence a um ciclo sem saída se consegue
    // alcançar a si mesmo em 1+ passos permanecendo fora de `canReachEnd`.
    orderedSteps.forEach((step, index) => {
      if (canReachEnd.has(step.id)) return;
      const outEdges = outgoing.get(step.id) ?? [];
      if (outEdges.length === 0) return;

      const visited = new Set<string>();
      const stack: string[] = outEdges
        .map((e) => e.targetId)
        .filter((targetId) => !canReachEnd.has(targetId));

      let isInCycle = false;
      while (stack.length > 0) {
        const nextId = stack.pop()!;
        if (nextId === step.id) {
          isInCycle = true;
          break;
        }
        if (visited.has(nextId)) continue;
        visited.add(nextId);
        const nextOut = outgoing.get(nextId) ?? [];
        for (const edge of nextOut) {
          if (!canReachEnd.has(edge.targetId) && !visited.has(edge.targetId)) {
            stack.push(edge.targetId);
          }
        }
      }

      if (isInCycle) {
        const stepOrder = index + 1;
        const stepTitle = step.title.trim() || `Etapa #${stepOrder}`;
        issues.push({
          code: 'cycle_without_exit',
          severity: 'warning',
          stepId: step.id,
          stepOrder,
          message: `Etapa #${stepOrder} ("${stepTitle}") faz parte de um ciclo sem caminho até uma etapa de "Fim".`,
        });
      }
    });
  }

  return issues;
}

/**
 * Agrupa etapas por `responsibleRole` preservando a ordem da primeira aparição.
 */
export function buildPopSwimlanes(orderedSteps: readonly PopStep[]): PopSwimlaneGroup[] {
  const groups = new Map<string, PopSwimlaneGroup>();

  for (const step of orderedSteps) {
    const roleLabel = step.responsibleRole.trim() || DEFAULT_SWIMLANE_LABEL;
    const roleKey = roleLabel.toLocaleLowerCase('pt-BR');
    const minutes = getPositiveMinutes(step);

    const existing = groups.get(roleKey);
    if (existing) {
      existing.steps.push(step);
      existing.stepCount += 1;
      existing.totalMinutes += minutes;
    } else {
      groups.set(roleKey, {
        roleKey,
        roleLabel,
        steps: [step],
        totalMinutes: minutes,
        stepCount: 1,
      });
    }
  }

  return Array.from(groups.values());
}

/**
 * Calcula duração total de todas as etapas e limites mínimo/máximo de caminhos
 * até uma etapa de `fim` (ignorando arestas de retorno/ciclos).
 */
export function computeDurationBounds(
  graph: Pick<
    PopFlowGraph,
    'orderedSteps' | 'stepById' | 'outgoingByStepId' | 'startStepIds' | 'endStepIds'
  >
): PopFlowDurationBounds {
  let totalAllStepsMinutes = 0;
  for (const step of graph.orderedSteps) {
    totalAllStepsMinutes += getPositiveMinutes(step);
  }

  if (graph.orderedSteps.length === 0 || graph.endStepIds.length === 0) {
    return {
      totalAllStepsMinutes,
      minPathMinutes: null,
      maxPathMinutes: null,
    };
  }

  const startIds =
    graph.startStepIds.length > 0 ? graph.startStepIds : [graph.orderedSteps[0].id];

  // Como ignoramos arestas `loop` (targetIndex <= sourceIndex), o subgrafo restante
  // é um DAG estrito — memoização O(V + E) é exata e imune a explosão exponencial.
  const memo = new Map<string, { min: number; max: number } | null>();
  const inStack = new Set<string>();

  const dfs = (stepId: string): { min: number; max: number } | null => {
    if (memo.has(stepId)) {
      return memo.get(stepId) ?? null;
    }

    const step = graph.stepById.get(stepId);
    if (!step) return null;

    const stepMinutes = getPositiveMinutes(step);
    if (step.type === 'fim') {
      const result = { min: stepMinutes, max: stepMinutes };
      memo.set(stepId, result);
      return result;
    }

    inStack.add(stepId);
    const outEdges = graph.outgoingByStepId.get(stepId) ?? [];
    let bestMin = Number.POSITIVE_INFINITY;
    let bestMax = Number.NEGATIVE_INFINITY;
    let foundEnd = false;

    for (const edge of outEdges) {
      if (edge.kind === 'loop' || inStack.has(edge.targetId)) {
        continue;
      }
      const child = dfs(edge.targetId);
      if (child !== null) {
        foundEnd = true;
        if (child.min < bestMin) bestMin = child.min;
        if (child.max > bestMax) bestMax = child.max;
      }
    }

    inStack.delete(stepId);

    const result = foundEnd
      ? { min: stepMinutes + bestMin, max: stepMinutes + bestMax }
      : null;
    memo.set(stepId, result);
    return result;
  };

  let minPathMinutes: number | null = null;
  let maxPathMinutes: number | null = null;

  for (const startId of startIds) {
    const res = dfs(startId);
    if (res !== null) {
      if (minPathMinutes === null || res.min < minPathMinutes) {
        minPathMinutes = res.min;
      }
      if (maxPathMinutes === null || res.max > maxPathMinutes) {
        maxPathMinutes = res.max;
      }
    }
  }

  return {
    totalAllStepsMinutes,
    minPathMinutes,
    maxPathMinutes,
  };
}

/**
 * Simula a execução de um caminho no fluxo dadas escolhas `Sim`/`Não` para decisões,
 * com proteção contra loops infinitos.
 */
export function simulatePopFlowPath(
  graph: PopFlowGraph,
  decisionChoices: Readonly<Record<string, 'yes' | 'no'>>,
  startStepId?: string
): PopPathSimulationResult {
  if (graph.orderedSteps.length === 0) {
    return {
      visitedStepIds: [],
      visitedEdgeIds: [],
      totalMinutes: 0,
      reachedEnd: false,
      loopDetected: false,
      activeDecisionStepId: null,
    };
  }

  const resolvedStartId =
    startStepId && graph.stepById.has(startStepId)
      ? startStepId
      : (graph.startStepIds[0] ?? graph.orderedSteps[0].id);

  const visited = new Set<string>();
  const visitedStepIds: string[] = [];
  const visitedEdgeIds: string[] = [];
  let totalMinutes = 0;
  let loopDetected = false;
  let activeDecisionStepId: string | null = null;

  const maxIterations = graph.orderedSteps.length + 2;
  let currentId: string | null = resolvedStartId;
  let iterations = 0;

  while (currentId && iterations < maxIterations) {
    iterations += 1;

    if (visited.has(currentId)) {
      loopDetected = true;
      break;
    }

    const step = graph.stepById.get(currentId);
    if (!step) break;

    visited.add(currentId);
    visitedStepIds.push(currentId);
    totalMinutes += getPositiveMinutes(step);

    if (step.type === 'fim') {
      break;
    }

    const outEdges: readonly PopFlowEdge[] = graph.outgoingByStepId.get(currentId) ?? [];
    let nextEdge: PopFlowEdge | undefined;

    if (step.type === 'decisao') {
      const explicitChoice = decisionChoices[step.id];
      if (!explicitChoice && activeDecisionStepId === null) {
        activeDecisionStepId = step.id;
      }
      const chosenBranch: 'yes' | 'no' = explicitChoice ?? 'yes';
      nextEdge = outEdges.find((edge) => edge.branch === chosenBranch);
    } else {
      nextEdge = outEdges[0];
    }

    if (!nextEdge) {
      break;
    }

    visitedEdgeIds.push(nextEdge.id);

    if (visited.has(nextEdge.targetId)) {
      loopDetected = true;
      break;
    }

    currentId = nextEdge.targetId;
  }

  const lastStepId = visitedStepIds[visitedStepIds.length - 1];
  const reachedEnd = Boolean(lastStepId && graph.stepById.get(lastStepId)?.type === 'fim');

  return {
    visitedStepIds,
    visitedEdgeIds,
    totalMinutes,
    reachedEnd,
    loopDetected,
    activeDecisionStepId,
  };
}

/**
 * Constrói o grafo completo de um POP (arestas resolvidas, trilhos SVG, validação,
 * raias por responsável e limites de duração).
 */
export function buildPopFlowGraph(
  steps: readonly PopStep[],
  availablePopIds?: ReadonlySet<string> | readonly string[]
): PopFlowGraph {
  const orderedSteps = [...steps].sort((a, b) => a.order - b.order);
  const stepById = new Map<string, PopStep>();
  const stepIndexById = new Map<string, number>();

  orderedSteps.forEach((step, index) => {
    stepById.set(step.id, step);
    stepIndexById.set(step.id, index);
  });

  const rawEdges: PopFlowEdge[] = [];

  orderedSteps.forEach((step, sourceIndex) => {
    if (step.type === 'fim') {
      return;
    }

    const fallbackNextId = orderedSteps[sourceIndex + 1]?.id ?? null;

    if (step.type === 'decisao') {
      const explicitYesId = resolveValidTargetId(step.conditionYesStepId, step.id, stepIndexById);
      const yesTargetId = explicitYesId ?? fallbackNextId;
      if (yesTargetId) {
        const targetIndex = stepIndexById.get(yesTargetId)!;
        rawEdges.push({
          id: `${step.id}->${yesTargetId}:yes`,
          sourceId: step.id,
          targetId: yesTargetId,
          sourceIndex,
          targetIndex,
          branch: 'yes',
          kind: classifyEdgeKind(sourceIndex, targetIndex),
          label: step.conditionYesLabel?.trim() || 'Sim',
          isExplicit: explicitYesId !== null,
          laneIndex: 0,
          laneSide: 'right',
        });
      }

      const explicitNoId = resolveValidTargetId(step.conditionNoStepId, step.id, stepIndexById);
      if (explicitNoId) {
        const targetIndex = stepIndexById.get(explicitNoId)!;
        rawEdges.push({
          id: `${step.id}->${explicitNoId}:no`,
          sourceId: step.id,
          targetId: explicitNoId,
          sourceIndex,
          targetIndex,
          branch: 'no',
          kind: classifyEdgeKind(sourceIndex, targetIndex),
          label: step.conditionNoLabel?.trim() || 'Não',
          isExplicit: true,
          laneIndex: 0,
          laneSide: 'left',
        });
      }
      return;
    }

    const explicitNextId = resolveValidTargetId(step.nextStepId, step.id, stepIndexById);
    const targetId = explicitNextId ?? fallbackNextId;
    if (targetId) {
      const targetIndex = stepIndexById.get(targetId)!;
      rawEdges.push({
        id: `${step.id}->${targetId}:default`,
        sourceId: step.id,
        targetId,
        sourceIndex,
        targetIndex,
        branch: 'default',
        kind: classifyEdgeKind(sourceIndex, targetIndex),
        isExplicit: explicitNextId !== null,
        laneIndex: 0,
        laneSide: 'right',
      });
    }
  });

  const { edges, maxLeftLanes, maxRightLanes } = assignEdgeLanes(rawEdges);

  const outgoingByStepId = new Map<string, PopFlowEdge[]>();
  const incomingByStepId = new Map<string, PopFlowEdge[]>();
  for (const step of orderedSteps) {
    outgoingByStepId.set(step.id, []);
    incomingByStepId.set(step.id, []);
  }
  for (const edge of edges) {
    outgoingByStepId.get(edge.sourceId)?.push(edge);
    incomingByStepId.get(edge.targetId)?.push(edge);
  }

  const startStepIds = orderedSteps.filter((s) => s.type === 'inicio').map((s) => s.id);
  const endStepIds = orderedSteps.filter((s) => s.type === 'fim').map((s) => s.id);
  const issues = validatePopFlow(orderedSteps, edges, availablePopIds);
  const swimlanes = buildPopSwimlanes(orderedSteps);
  const durationBounds = computeDurationBounds({
    orderedSteps,
    stepById,
    outgoingByStepId,
    startStepIds,
    endStepIds,
  });

  return {
    orderedSteps,
    stepById,
    stepIndexById,
    edges,
    outgoingByStepId,
    incomingByStepId,
    startStepIds,
    endStepIds,
    maxLeftLanes,
    maxRightLanes,
    issues,
    swimlanes,
    durationBounds,
  };
}
