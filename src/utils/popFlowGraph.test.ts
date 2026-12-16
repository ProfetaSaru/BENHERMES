import { describe, expect, it } from 'vitest';
import type { PopStep } from '../types/gestao';
import {
  assignEdgeLanes,
  buildPopFlowGraph,
  buildPopSwimlanes,
  computeDurationBounds,
  simulatePopFlowPath,
  validatePopFlow,
  type PopFlowEdge,
} from './popFlowGraph';
import { buildPopFlowMermaid } from './popFlowExport';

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

describe('popFlowGraph — buildPopFlowGraph & edges', () => {
  it('handles an empty POP (0 steps) cleanly', () => {
    const graph = buildPopFlowGraph([]);
    expect(graph.orderedSteps).toEqual([]);
    expect(graph.edges).toEqual([]);
    expect(graph.startStepIds).toEqual([]);
    expect(graph.endStepIds).toEqual([]);
    expect(graph.maxLeftLanes).toBe(0);
    expect(graph.maxRightLanes).toBe(0);
    expect(graph.issues).toEqual([]);
    expect(graph.swimlanes).toEqual([]);
    expect(graph.durationBounds).toEqual({
      totalAllStepsMinutes: 0,
      minPathMinutes: null,
      maxPathMinutes: null,
    });
  });

  it('handles a single-step POP cleanly', () => {
    const graph = buildPopFlowGraph([
      makeStep({ id: 's1', order: 1, type: 'inicio', title: 'Única etapa', estimatedMinutes: 5 }),
    ]);
    expect(graph.orderedSteps).toHaveLength(1);
    expect(graph.edges).toEqual([]);
    expect(graph.startStepIds).toEqual(['s1']);
    expect(graph.endStepIds).toEqual([]);
    expect(graph.durationBounds).toEqual({
      totalAllStepsMinutes: 5,
      minPathMinutes: null,
      maxPathMinutes: null,
    });
    expect(graph.issues.map((i) => i.code)).toContain('missing_end');
    expect(graph.issues.map((i) => i.code)).toContain('dead_end_step');
  });

  it('builds sequential fallback edges for legacy linear POPs and produces 0 outgoing edges for fim', () => {
    const steps: PopStep[] = [
      makeStep({ id: 's3', order: 3, type: 'fim', title: 'Encerrar', estimatedMinutes: 2 }),
      makeStep({ id: 's1', order: 1, type: 'inicio', title: 'Receber', estimatedMinutes: 5 }),
      makeStep({ id: 's2', order: 2, type: 'acao', title: 'Executar', estimatedMinutes: 15 }),
    ];

    const graph = buildPopFlowGraph(steps);
    expect(graph.orderedSteps.map((s) => s.id)).toEqual(['s1', 's2', 's3']);
    expect(graph.edges).toHaveLength(2);
    expect(graph.edges[0]).toMatchObject({
      sourceId: 's1',
      targetId: 's2',
      branch: 'default',
      kind: 'sequential',
      isExplicit: false,
    });
    expect(graph.edges[1]).toMatchObject({
      sourceId: 's2',
      targetId: 's3',
      branch: 'default',
      kind: 'sequential',
      isExplicit: false,
    });
    expect(graph.outgoingByStepId.get('s3')).toEqual([]);
    expect(graph.issues).toEqual([]);
  });

  it('guarantees 0 outgoing edges for mid-array fim nodes when multiple fim nodes exist', () => {
    const steps: PopStep[] = [
      makeStep({ id: 's1', order: 1, type: 'inicio', title: 'Início' }),
      makeStep({
        id: 's2',
        order: 2,
        type: 'decisao',
        title: 'Aprovado?',
        conditionYesStepId: 's3',
        conditionNoStepId: 's4',
        conditionYesLabel: 'Aprovado',
        conditionNoLabel: 'Rejeitado',
      }),
      makeStep({ id: 's3', order: 3, type: 'fim', title: 'Fim Aprovado', nextStepId: 's4' }),
      makeStep({ id: 's4', order: 4, type: 'acao', title: 'Notificar rejeição' }),
      makeStep({ id: 's5', order: 5, type: 'fim', title: 'Fim Rejeitado' }),
    ];

    const graph = buildPopFlowGraph(steps);
    expect(graph.endStepIds).toEqual(['s3', 's5']);
    expect(graph.outgoingByStepId.get('s3')).toEqual([]);
    expect(graph.outgoingByStepId.get('s5')).toEqual([]);
    expect(graph.edges.some((e) => e.sourceId === 's3')).toBe(false);
    expect(graph.issues).toEqual([]);
  });

  it('resolves explicit nextStepId, conditionYesStepId, conditionNoStepId with skip and loop kinds', () => {
    const steps: PopStep[] = [
      makeStep({ id: 's1', order: 1, type: 'inicio', title: 'Início' }),
      makeStep({ id: 's2', order: 2, type: 'acao', title: 'Preparar' }),
      makeStep({
        id: 's3',
        order: 3,
        type: 'decisao',
        title: 'Validou?',
        conditionYesStepId: 's5',
        conditionNoStepId: 's2',
        conditionYesLabel: 'Sim, pular',
        conditionNoLabel: 'Refazer',
      }),
      makeStep({ id: 's4', order: 4, type: 'acao', title: 'Ajuste manual', nextStepId: 's5' }),
      makeStep({ id: 's5', order: 5, type: 'fim', title: 'Concluir' }),
    ];

    const graph = buildPopFlowGraph(steps);
    const yesEdge = graph.edges.find((e) => e.sourceId === 's3' && e.branch === 'yes');
    const noEdge = graph.edges.find((e) => e.sourceId === 's3' && e.branch === 'no');

    expect(yesEdge).toMatchObject({
      targetId: 's5',
      kind: 'skip',
      label: 'Sim, pular',
      isExplicit: true,
      laneSide: 'right',
    });
    expect(noEdge).toMatchObject({
      targetId: 's2',
      kind: 'loop',
      label: 'Refazer',
      isExplicit: true,
      laneSide: 'left',
    });
  });

  it('ignores self-references and invalid target IDs gracefully', () => {
    const steps: PopStep[] = [
      makeStep({ id: 's1', order: 1, type: 'inicio', nextStepId: 's1' }),
      makeStep({ id: 's2', order: 2, type: 'acao', nextStepId: 'nao-existe' }),
      makeStep({ id: 's3', order: 3, type: 'fim' }),
    ];

    const graph = buildPopFlowGraph(steps);
    expect(graph.edges[0]).toMatchObject({
      sourceId: 's1',
      targetId: 's2',
      kind: 'sequential',
      isExplicit: false,
    });
    expect(graph.edges[1]).toMatchObject({
      sourceId: 's2',
      targetId: 's3',
      kind: 'sequential',
      isExplicit: false,
    });
  });
});

describe('popFlowGraph — assignEdgeLanes', () => {
  it('assigns distinct laneIndex for overlapping skips (right) and overlapping loops (left)', () => {
    const rawEdges: PopFlowEdge[] = [
      // Two overlapping skips on the right: [0, 3] and [1, 4]
      {
        id: 'e-skip-1',
        sourceId: 's1',
        targetId: 's4',
        sourceIndex: 0,
        targetIndex: 3,
        branch: 'default',
        kind: 'skip',
        isExplicit: true,
        laneIndex: 0,
        laneSide: 'right',
      },
      {
        id: 'e-skip-2',
        sourceId: 's2',
        targetId: 's5',
        sourceIndex: 1,
        targetIndex: 4,
        branch: 'yes',
        kind: 'skip',
        isExplicit: true,
        laneIndex: 0,
        laneSide: 'right',
      },
      // Non-overlapping skip [6, 8] should reuse lane 0 on the right
      {
        id: 'e-skip-3',
        sourceId: 's7',
        targetId: 's9',
        sourceIndex: 6,
        targetIndex: 8,
        branch: 'default',
        kind: 'skip',
        isExplicit: true,
        laneIndex: 0,
        laneSide: 'right',
      },
      // Two overlapping loops on the left: [3, 1] -> [1, 3] and [4, 2] -> [2, 4]
      {
        id: 'e-loop-1',
        sourceId: 's4',
        targetId: 's2',
        sourceIndex: 3,
        targetIndex: 1,
        branch: 'no',
        kind: 'loop',
        isExplicit: true,
        laneIndex: 0,
        laneSide: 'left',
      },
      {
        id: 'e-loop-2',
        sourceId: 's5',
        targetId: 's3',
        sourceIndex: 4,
        targetIndex: 2,
        branch: 'default',
        kind: 'loop',
        isExplicit: true,
        laneIndex: 0,
        laneSide: 'left',
      },
    ];

    const result = assignEdgeLanes(rawEdges);
    expect(result.maxRightLanes).toBe(2);
    expect(result.maxLeftLanes).toBe(2);

    const byId = new Map(result.edges.map((e) => [e.id, e]));
    expect(byId.get('e-skip-1')?.laneSide).toBe('right');
    expect(byId.get('e-skip-2')?.laneSide).toBe('right');
    expect(byId.get('e-skip-1')?.laneIndex).not.toBe(byId.get('e-skip-2')?.laneIndex);
    expect(byId.get('e-skip-3')?.laneIndex).toBe(0);

    expect(byId.get('e-loop-1')?.laneSide).toBe('left');
    expect(byId.get('e-loop-2')?.laneSide).toBe('left');
    expect(byId.get('e-loop-1')?.laneIndex).not.toBe(byId.get('e-loop-2')?.laneIndex);
  });
});

describe('popFlowGraph — validatePopFlow (all 7 issue codes)', () => {
  it('detects missing_start and missing_end', () => {
    const steps: PopStep[] = [
      makeStep({ id: 's1', order: 1, type: 'acao', title: 'Passo 1' }),
      makeStep({ id: 's2', order: 2, type: 'acao', title: 'Passo 2' }),
    ];
    const graph = buildPopFlowGraph(steps);
    const codes = graph.issues.map((i) => i.code);
    expect(codes).toContain('missing_start');
    expect(codes).toContain('missing_end');
    expect(codes).toContain('dead_end_step');
  });

  it('detects unreachable_step when a step is bypassed and never targeted', () => {
    const steps: PopStep[] = [
      makeStep({ id: 's1', order: 1, type: 'inicio', nextStepId: 's3' }),
      makeStep({ id: 's2', order: 2, type: 'acao', title: 'Órfã' }),
      makeStep({ id: 's3', order: 3, type: 'fim' }),
    ];
    const graph = buildPopFlowGraph(steps);
    const unreachable = graph.issues.filter((i) => i.code === 'unreachable_step');
    expect(unreachable).toHaveLength(1);
    expect(unreachable[0]).toMatchObject({ stepId: 's2', stepOrder: 2 });
  });

  it('detects decision_missing_no_target and avoids duplicate dead_end_step when decision has 0 exits', () => {
    const steps: PopStep[] = [
      makeStep({ id: 's1', order: 1, type: 'inicio' }),
      makeStep({ id: 's2', order: 2, type: 'decisao', title: 'Última decisão' }),
    ];
    const graph = buildPopFlowGraph(steps);
    expect(graph.issues.filter((i) => i.code === 'decision_missing_no_target')).toHaveLength(1);
    expect(graph.issues.filter((i) => i.code === 'dead_end_step')).toHaveLength(0);
  });

  it('detects dead_end_step on non-fim steps with no outgoing edges', () => {
    const steps: PopStep[] = [
      makeStep({ id: 's1', order: 1, type: 'inicio' }),
      makeStep({ id: 's2', order: 2, type: 'fim' }),
      makeStep({ id: 's3', order: 3, type: 'acao', title: 'Sem saída' }),
    ];
    const graph = buildPopFlowGraph(steps);
    const deadEnds = graph.issues.filter((i) => i.code === 'dead_end_step');
    expect(deadEnds).toHaveLength(1);
    expect(deadEnds[0]).toMatchObject({ stepId: 's3', stepOrder: 3 });
  });

  it('detects cycle_without_exit only when at least one fim exists and ignores dead-end chains', () => {
    const steps: PopStep[] = [
      makeStep({ id: 's1', order: 1, type: 'inicio', nextStepId: 's2' }),
      makeStep({ id: 's2', order: 2, type: 'acao', title: 'Loop A', nextStepId: 's3' }),
      makeStep({ id: 's3', order: 3, type: 'acao', title: 'Loop B', nextStepId: 's2' }),
      makeStep({ id: 's4', order: 4, type: 'fim', title: 'Fim isolado' }),
    ];
    const graph = buildPopFlowGraph(steps);
    const cycleIssues = graph.issues.filter((i) => i.code === 'cycle_without_exit');
    expect(cycleIssues.map((i) => i.stepId).sort()).toEqual(['s2', 's3']);

    // Without any fim node, cycle_without_exit must not be emitted
    const noEndSteps = steps.slice(0, 3);
    const noEndGraph = buildPopFlowGraph(noEndSteps);
    expect(noEndGraph.issues.some((i) => i.code === 'cycle_without_exit')).toBe(false);
  });

  it('detects subpop_missing_target when subPopId is empty or not in availablePopIds', () => {
    const steps: PopStep[] = [
      makeStep({ id: 's1', order: 1, type: 'inicio' }),
      makeStep({ id: 's2', order: 2, type: 'subpop', title: 'Sem vínculo', subPopId: null }),
      makeStep({ id: 's3', order: 3, type: 'subpop', title: 'Excluído', subPopId: 'pop-999' }),
      makeStep({ id: 's4', order: 4, type: 'subpop', title: 'Válido', subPopId: 'pop-1' }),
      makeStep({ id: 's5', order: 5, type: 'fim' }),
    ];

    const graph = buildPopFlowGraph(steps, new Set(['pop-1', 'pop-2']));
    const subpopIssues = graph.issues.filter((i) => i.code === 'subpop_missing_target');
    expect(subpopIssues.map((i) => i.stepId)).toEqual(['s2', 's3']);

    // Calling validatePopFlow directly without availablePopIds only flags empty subPopId
    const directIssues = validatePopFlow(graph.orderedSteps, graph.edges);
    expect(
      directIssues.filter((i) => i.code === 'subpop_missing_target').map((i) => i.stepId)
    ).toEqual(['s2']);
  });
});

describe('popFlowGraph — simulatePopFlowPath & computeDurationBounds', () => {
  it('simulates Sim vs Não branches with different minutes and computes min/max/total bounds', () => {
    const steps: PopStep[] = [
      makeStep({ id: 's1', order: 1, type: 'inicio', estimatedMinutes: 5 }),
      makeStep({
        id: 's2',
        order: 2,
        type: 'decisao',
        estimatedMinutes: 3,
        conditionYesStepId: 's3',
        conditionNoStepId: 's4',
      }),
      makeStep({ id: 's3', order: 3, type: 'acao', estimatedMinutes: 20, nextStepId: 's5' }),
      makeStep({ id: 's4', order: 4, type: 'acao', estimatedMinutes: 4, nextStepId: 's5' }),
      makeStep({ id: 's5', order: 5, type: 'fim', estimatedMinutes: 2 }),
    ];

    const graph = buildPopFlowGraph(steps);

    // Default (no choice) -> follows 'yes' and flags s2 as activeDecisionStepId
    const simDefault = simulatePopFlowPath(graph, {});
    expect(simDefault.visitedStepIds).toEqual(['s1', 's2', 's3', 's5']);
    expect(simDefault.totalMinutes).toBe(30); // 5 + 3 + 20 + 2
    expect(simDefault.reachedEnd).toBe(true);
    expect(simDefault.loopDetected).toBe(false);
    expect(simDefault.activeDecisionStepId).toBe('s2');

    // Explicit 'no' branch -> shorter path
    const simNo = simulatePopFlowPath(graph, { s2: 'no' });
    expect(simNo.visitedStepIds).toEqual(['s1', 's2', 's4', 's5']);
    expect(simNo.totalMinutes).toBe(14); // 5 + 3 + 4 + 2
    expect(simNo.reachedEnd).toBe(true);
    expect(simNo.loopDetected).toBe(false);
    expect(simNo.activeDecisionStepId).toBeNull();

    // Bounds: totalAllSteps = 34, min = 14, max = 30
    expect(graph.durationBounds).toEqual({
      totalAllStepsMinutes: 34,
      minPathMinutes: 14,
      maxPathMinutes: 30,
    });
    expect(computeDurationBounds(graph)).toEqual(graph.durationBounds);
  });

  it('detects loops cleanly in simulatePopFlowPath without hanging', () => {
    const steps: PopStep[] = [
      makeStep({ id: 's1', order: 1, type: 'inicio', estimatedMinutes: 5 }),
      makeStep({ id: 's2', order: 2, type: 'acao', estimatedMinutes: 10 }),
      makeStep({
        id: 's3',
        order: 3,
        type: 'decisao',
        estimatedMinutes: 5,
        conditionYesStepId: 's4',
        conditionNoStepId: 's2',
      }),
      makeStep({ id: 's4', order: 4, type: 'fim', estimatedMinutes: 2 }),
    ];

    const graph = buildPopFlowGraph(steps);
    const simLoop = simulatePopFlowPath(graph, { s3: 'no' });
    expect(simLoop.loopDetected).toBe(true);
    expect(simLoop.reachedEnd).toBe(false);
    expect(simLoop.visitedStepIds).toEqual(['s1', 's2', 's3']);
    expect(simLoop.totalMinutes).toBe(20);

    // computeDurationBounds ignores loop back-edge and still finds the valid forward path
    expect(graph.durationBounds).toEqual({
      totalAllStepsMinutes: 22,
      minPathMinutes: 22,
      maxPathMinutes: 22,
    });
  });

  it('stops cleanly with reachedEnd=false when chosen decision branch has no target', () => {
    const steps: PopStep[] = [
      makeStep({ id: 's1', order: 1, type: 'inicio', estimatedMinutes: 5 }),
      makeStep({ id: 's2', order: 2, type: 'decisao', estimatedMinutes: 5 }),
      makeStep({ id: 's3', order: 3, type: 'fim', estimatedMinutes: 5 }),
    ];

    const graph = buildPopFlowGraph(steps);
    const sim = simulatePopFlowPath(graph, { s2: 'no' });
    expect(sim.visitedStepIds).toEqual(['s1', 's2']);
    expect(sim.reachedEnd).toBe(false);
    expect(sim.loopDetected).toBe(false);
  });
});

describe('popFlowGraph — buildPopSwimlanes', () => {
  it('groups steps by responsibleRole preserving first appearance and fallback for empty roles', () => {
    const steps: PopStep[] = [
      makeStep({ id: 's1', order: 1, responsibleRole: 'Triagem', estimatedMinutes: 5 }),
      makeStep({ id: 's2', order: 2, responsibleRole: '   ', estimatedMinutes: 10 }),
      makeStep({ id: 's3', order: 3, responsibleRole: 'triagem', estimatedMinutes: 15 }),
      makeStep({ id: 's4', order: 4, responsibleRole: 'Supervisor', estimatedMinutes: null }),
      makeStep({ id: 's5', order: 5, responsibleRole: '', estimatedMinutes: 8 }),
    ];

    const lanes = buildPopSwimlanes(steps);
    expect(lanes.map((l) => l.roleLabel)).toEqual([
      'Triagem',
      'Sem responsável definido',
      'Supervisor',
    ]);
    expect(lanes[0]).toMatchObject({ stepCount: 2, totalMinutes: 20 });
    expect(lanes[1]).toMatchObject({ stepCount: 2, totalMinutes: 18 });
    expect(lanes[2]).toMatchObject({ stepCount: 1, totalMinutes: 0 });
  });
});

describe('popFlowExport — buildPopFlowMermaid', () => {
  it('generates valid TD and LR flowcharts with all 8 semantic shapes, escaped text, dashed loop/no edges, and classDef', () => {
    const steps: PopStep[] = [
      makeStep({ id: 's1', order: 1, type: 'inicio', title: 'Início "Fluxo" [A]\nLinha 2', estimatedMinutes: 2 }),
      makeStep({ id: 's2', order: 2, type: 'acao', title: 'Executar tarefa', estimatedMinutes: 10 }),
      makeStep({
        id: 's3',
        order: 3,
        type: 'decisao',
        title: 'OK | Aprovado?',
        conditionYesStepId: 's4',
        conditionNoStepId: 's2',
        conditionYesLabel: 'Aprovar',
        conditionNoLabel: 'Corrigir "erro"',
        estimatedMinutes: 3,
      }),
      makeStep({ id: 's4', order: 4, type: 'espera', title: 'Aguardar SLA', estimatedMinutes: 30 }),
      makeStep({ id: 's5', order: 5, type: 'alerta', title: 'Risco crítico', estimatedMinutes: null }),
      makeStep({ id: 's6', order: 6, type: 'documento', title: 'Registrar ata', estimatedMinutes: 5 }),
      makeStep({ id: 's7', order: 7, type: 'subpop', title: 'POP Escalonamento', subPopId: 'pop-2', estimatedMinutes: null }),
      makeStep({ id: 's8', order: 8, type: 'fim', title: 'Encerramento', estimatedMinutes: 1 }),
    ];

    const td = buildPopFlowMermaid(steps, { direction: 'TD', title: 'POP "Principal"' });
    expect(td).toContain("%% POP 'Principal'");
    expect(td).toContain('flowchart TD');
    // Escaped quotes, brackets, newlines, and pipes
    expect(td).toContain(`S1(["#1 Início 'Fluxo' A Linha 2 (2 min)"])`);
    expect(td).toContain('S2["#2 Executar tarefa (10 min)"]');
    expect(td).toContain('S3{"#3 OK / Aprovado? (3 min)"}');
    expect(td).toContain('S4(["#4 Aguardar SLA (30 min)"])');
    expect(td).toContain('S5{{"#5 Risco crítico"}}');
    expect(td).toContain('S6[/"#6 Registrar ata (5 min)"/]');
    expect(td).toContain('S7[["#7 POP Escalonamento"]]');
    expect(td).toContain('S8(["#8 Encerramento (1 min)"])');

    // Edges: solid for yes, dashed for no/loop
    expect(td).toContain('S3 -->|"Sim: Aprovar"| S4');
    expect(td).toContain(`S3 -.->|"Não: Corrigir 'erro'"| S2`);

    // classDef for all 8 types
    for (const type of ['inicio', 'acao', 'decisao', 'espera', 'alerta', 'documento', 'subpop', 'fim']) {
      expect(td).toContain(`classDef ${type} `);
    }

    const lr = buildPopFlowMermaid(steps, { direction: 'LR' });
    expect(lr).toContain('flowchart LR');
  });

  it('handles empty steps array in buildPopFlowMermaid', () => {
    const out = buildPopFlowMermaid([]);
    expect(out).toBe('flowchart TD\n  empty(["Nenhuma etapa cadastrada"])');
  });
});
