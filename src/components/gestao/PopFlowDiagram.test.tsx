import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Position, ReactFlowProvider, type NodeProps } from '@xyflow/react';
import { PopFlowDiagram } from './PopFlowDiagram';
import { PopFlowStudioSidebar } from './PopFlowInspector';
import {
  PopFlowNodeActionsContext,
  PopStepNode,
  PopSwimlaneBandNode,
  type PopStepReactFlowNode,
  type PopSwimlaneReactFlowNode,
} from './PopFlowNode';
import { POP_STEP_TYPE_LABELS, POP_STEP_TYPES, type PopStep } from '../../types/gestao';
import { buildPopFlowGraph } from '../../utils/popFlowGraph';
import { computePopFlowLayout, toReactFlowElements } from '../../utils/popFlowLayout';

function makeStep(overrides: Partial<PopStep> & { id: string; order: number }): PopStep {
  return {
    type: 'acao',
    title: `Etapa ${overrides.order}`,
    description: '',
    responsibleRole: '',
    estimatedMinutes: null,
    ...overrides,
  };
}

function makeStepNodeProps(
  step: PopStep,
  stepNumber: number,
  overrides: Partial<PopStepReactFlowNode['data']> = {}
): NodeProps<PopStepReactFlowNode> {
  return {
    id: step.id,
    type: 'popStep',
    positionAbsoluteX: 0,
    positionAbsoluteY: 0,
    zIndex: 1,
    selectable: true,
    draggable: false,
    deletable: false,
    isConnectable: false,
    dragging: false,
    selected: Boolean(overrides.isSelected),
    sourcePosition: Position.Bottom,
    targetPosition: Position.Top,
    data: {
      step,
      stepNumber,
      stepIndex: stepNumber - 1,
      layoutMode: 'vertical',
      interactionMode: 'view',
      compact: false,
      editable: false,
      isSelected: false,
      isVisited: false,
      isDimmed: false,
      isActiveDecision: false,
      isCompleted: false,
      isCurrentRunbook: false,
      linkedPop: null,
      hasYesTarget: false,
      hasNoTarget: false,
      hasDefaultTarget: false,
      ...overrides,
    },
  };
}

describe('PopFlowDiagram Component (SSR & 2D React Flow)', () => {
  it('1. renderiza estado vazio (steps=[]) sem erros e desabilita Exportar e Auto-organizar', () => {
    const html = renderToStaticMarkup(<PopFlowDiagram steps={[]} title="POP Vazio" />);

    expect(html).toContain('POP Vazio');
    expect(html).toContain('gestao-flow-empty');
    expect(html).toContain('Nenhuma etapa cadastrada neste fluxo.');
    expect(html).toContain('<strong>0</strong> passos');
    expect(html).toContain('<strong>0</strong> decisões');
    expect(html).toContain('Não estimado');
    expect(html).toContain('gestao-flow-export-trigger');
    expect(html).toMatch(/<button[^>]*gestao-flow-export-trigger[^>]*disabled=""/);
    expect(html).toMatch(/<button[^>]*gestao-flow-auto-btn[^>]*disabled=""/);
  });

  it('2. renderiza POP linear legado (inicio, acao, fim) em ordem SSR-safe e sem saída após fim', () => {
    const steps: PopStep[] = [
      makeStep({
        id: 's1',
        order: 1,
        type: 'inicio',
        title: 'Receber solicitação',
        description: 'Cliente envia pedido pelo portal.',
        responsibleRole: 'Atendimento',
        estimatedMinutes: 5,
      }),
      makeStep({
        id: 's2',
        order: 2,
        type: 'acao',
        title: 'Validar dados',
        description: 'Conferir CPF e documentos.',
        responsibleRole: 'Backoffice',
        estimatedMinutes: 15,
      }),
      makeStep({
        id: 's3',
        order: 3,
        type: 'fim',
        title: 'Concluir atendimento',
        responsibleRole: 'Atendimento',
        estimatedMinutes: 5,
      }),
    ];

    const html = renderToStaticMarkup(<PopFlowDiagram steps={steps} title="POP Linear Legado" />);

    expect(html).toContain('POP Linear Legado');
    expect(html).toContain('gestao-flow-ssr-stage');
    expect(html).toContain('<strong>3</strong> passos');
    expect(html).toContain('<strong>0</strong> decisões');
    expect(html).toContain('25 min');

    // Ordem preservada
    const idx1 = html.indexOf('Receber solicitação');
    const idx2 = html.indexOf('Validar dados');
    const idx3 = html.indexOf('Concluir atendimento');
    expect(idx1).toBeGreaterThan(-1);
    expect(idx2).toBeGreaterThan(idx1);
    expect(idx3).toBeGreaterThan(idx2);

    // Grafo e elementos 2D têm s1->s2 e s2->s3, e zero saídas a partir de fim (s3)
    const graph = buildPopFlowGraph(steps);
    expect(graph.outgoingByStepId.get('s1')?.map((e) => e.targetId)).toEqual(['s2']);
    expect(graph.outgoingByStepId.get('s2')?.map((e) => e.targetId)).toEqual(['s3']);
    expect(graph.outgoingByStepId.get('s3')).toEqual([]);
  });

  it('3. garante zero arestas de saída para múltiplos nós fim (incluindo fim intermediário)', () => {
    const steps: PopStep[] = [
      makeStep({ id: 's1', order: 1, type: 'inicio', title: 'Início' }),
      makeStep({
        id: 's2',
        order: 2,
        type: 'decisao',
        title: 'Aprovado?',
        conditionYesStepId: 's3',
        conditionNoStepId: 's4',
      }),
      makeStep({ id: 's3', order: 3, type: 'fim', title: 'Fim Aprovado' }),
      makeStep({ id: 's4', order: 4, type: 'acao', title: 'Tratar Pendência' }),
      makeStep({ id: 's5', order: 5, type: 'fim', title: 'Fim Recusado' }),
    ];

    const html = renderToStaticMarkup(<PopFlowDiagram steps={steps} />);
    expect(html).toContain('Fim Aprovado');
    expect(html).toContain('Fim Recusado');

    const graph = buildPopFlowGraph(steps);
    const layout = computePopFlowLayout(graph, 'vertical');
    const { edges } = toReactFlowElements({
      graph,
      layout,
      mode: 'view',
      compact: false,
      editable: false,
      selectedStepId: null,
      availablePopMap: new Map(),
      simulation: null,
      completedStepIds: [],
      currentRunbookStepId: null,
    });

    expect(edges.some((e) => e.source === 's3')).toBe(false);
    expect(edges.some((e) => e.source === 's5')).toBe(false);
    expect(edges.map((e) => `${e.source}->${e.target}`)).toEqual([
      's1->s2',
      's2->s3',
      's2->s4',
      's4->s5',
    ]);
  });

  it('4. renderiza decisão com salto explícito (Sim), retorno/loop (Não) e layout 2D', () => {
    const steps: PopStep[] = [
      makeStep({ id: 's1', order: 1, type: 'inicio', title: 'Início' }),
      makeStep({ id: 's2', order: 2, type: 'acao', title: 'Triagem' }),
      makeStep({
        id: 's3',
        order: 3,
        type: 'decisao',
        title: 'Documentação completa?',
        conditionYesLabel: 'Seguir para conclusão',
        conditionNoLabel: 'Voltar à triagem',
        conditionYesStepId: 's5',
        conditionNoStepId: 's2',
      }),
      makeStep({
        id: 's4',
        order: 4,
        type: 'acao',
        title: 'Etapa alternativa',
        nextStepId: 's2',
      }),
      makeStep({ id: 's5', order: 5, type: 'fim', title: 'Fim' }),
    ];

    const html = renderToStaticMarkup(<PopFlowDiagram steps={steps} />);

    expect(html).toContain('gestao-flow-node-targets');
    expect(html).toContain('Sim → #5');
    expect(html).toContain('Não → #2');
    expect(html).toContain('Retorno ↺ #2');

    const graph = buildPopFlowGraph(steps);
    const layout = computePopFlowLayout(graph, 'vertical');
    const { nodes, edges } = toReactFlowElements({
      graph,
      layout,
      mode: 'view',
      compact: false,
      editable: false,
      selectedStepId: null,
      availablePopMap: new Map(),
      simulation: null,
      completedStepIds: [],
      currentRunbookStepId: null,
    });

    expect(nodes).toHaveLength(5);
    expect(edges).toHaveLength(5);
    expect(edges.some((e) => e.source === 's3' && e.target === 's5' && e.sourceHandle === 'yes')).toBe(true);
    expect(edges.some((e) => e.source === 's3' && e.target === 's2' && e.sourceHandle === 'no')).toBe(true);
  });

  it('5. renderiza todos os 8 tipos de etapa (SSR e silhuetas 2D PopStepNode) e trata subpop válido/ausente/indisponível', () => {
    const steps: PopStep[] = [
      makeStep({ id: 'st1', order: 1, type: 'inicio', title: 'Start' }),
      makeStep({ id: 'st2', order: 2, type: 'acao', title: 'Action' }),
      makeStep({
        id: 'st3',
        order: 3,
        type: 'decisao',
        title: 'Decision',
        conditionYesStepId: 'st4',
        conditionNoStepId: 'st2',
      }),
      makeStep({ id: 'st4', order: 4, type: 'espera', title: 'Wait' }),
      makeStep({ id: 'st5', order: 5, type: 'alerta', title: 'Alert' }),
      makeStep({ id: 'st6', order: 6, type: 'documento', title: 'Document' }),
      makeStep({
        id: 'st7',
        order: 7,
        type: 'subpop',
        title: 'Subprocesso Válido',
        subPopId: 'pop-2',
      }),
      makeStep({
        id: 'st8',
        order: 8,
        type: 'subpop',
        title: 'Subprocesso Sem Vínculo',
        subPopId: null,
      }),
      makeStep({
        id: 'st9',
        order: 9,
        type: 'subpop',
        title: 'Subprocesso Indisponível',
        subPopId: 'pop-inexistente',
      }),
      makeStep({ id: 'st10', order: 10, type: 'fim', title: 'End' }),
    ];

    const availablePops = [{ id: 'pop-2', code: 'POP-002', title: 'Atendimento N2' }];

    const html = renderToStaticMarkup(
      <PopFlowDiagram
        steps={steps}
        availablePops={availablePops}
        onOpenSubPop={vi.fn()}
      />
    );

    for (const type of POP_STEP_TYPES) {
      expect(html).toContain(`gestao-flow-node--${type}`);
      expect(html).toContain(`gestao-flow-step-badge--${type}`);
      expect(html).toContain(POP_STEP_TYPE_LABELS[type]);
    }

    // Subpop válido clicável e fallbacks
    expect(html).toContain('class="gestao-flow-subpop-link"');
    expect(html).toContain('POP-002 — Atendimento N2');
    expect(html).toContain('class="gestao-flow-subpop-warning"');
    expect(html).toContain('Nenhum POP vinculado');
    expect(html).toContain('POP vinculado indisponível');

    // Silhuetas 2D em PopStepNode
    const rfHtml = renderToStaticMarkup(
      <ReactFlowProvider>
        {steps.map((step, idx) => (
          <PopStepNode
            key={step.id}
            {...makeStepNodeProps(step, idx + 1, {
              linkedPop: step.subPopId === 'pop-2' ? availablePops[0] : null,
            })}
          />
        ))}
      </ReactFlowProvider>
    );

    expect(rfHtml).toContain('gestao-rf-pill-body');
    expect(rfHtml).toContain('gestao-rf-pill-icon--inicio');
    expect(rfHtml).toContain('gestao-rf-pill-icon--fim');
    expect(rfHtml).toContain('gestao-rf-decision-body');
    expect(rfHtml).toContain('gestao-rf-diamond');
    expect(rfHtml).toContain('gestao-rf-card-body');
    expect(rfHtml).toContain('gestao-rf-subpop-pill');
    expect(rfHtml).toContain('POP-002 — Atendimento N2');
    expect(rfHtml).toContain('Nenhum POP vinculado');
    expect(rfHtml).toContain('POP vinculado indisponível');
  });

  it('6. renderiza badge de alerta e painel colapsável de validação com alertas estruturais', () => {
    const steps: PopStep[] = [
      makeStep({
        id: 's1',
        order: 1,
        type: 'decisao',
        title: 'Decisão sem Não',
        conditionYesStepId: 's2',
        conditionNoStepId: null,
      }),
      makeStep({ id: 's2', order: 2, type: 'acao', title: 'Etapa Normal', nextStepId: 's1' }),
      makeStep({ id: 's3', order: 3, type: 'acao', title: 'Etapa Órfã' }),
    ];

    const html = renderToStaticMarkup(<PopFlowDiagram steps={steps} />);

    expect(html).toContain('gestao-flow-alert-pill');
    expect(html).toContain('gestao-flow-validation');
    expect(html).toContain('alertas estruturais no fluxo');
    expect(html).toContain('gestao-flow-validation-list');
    expect(html).toContain('gestao-flow-validation-link');
    expect(html).toContain('Decisão sem Não');
  });

  it('7. renderiza toolbar limpa (Modos, Layouts, Auto-organizar, Exportar) e controles flutuantes do canvas', () => {
    const steps: PopStep[] = [
      makeStep({ id: 's1', order: 1, type: 'inicio', title: 'Início' }),
      makeStep({ id: 's2', order: 2, type: 'fim', title: 'Fim' }),
    ];

    const ssrHtml = renderToStaticMarkup(<PopFlowDiagram steps={steps} />);

    // Toolbar limpa: Modos
    expect(ssrHtml).toContain('Visualizar');
    expect(ssrHtml).toContain('Simular');
    expect(ssrHtml).toContain('Executar');
    // Toolbar limpa: Layouts + Auto-organizar
    expect(ssrHtml).toContain('Vertical');
    expect(ssrHtml).toContain('Horizontal');
    expect(ssrHtml).toContain('Raias');
    expect(ssrHtml).toContain('Auto-organizar');
    // Single Exportar dropdown trigger
    const exportTriggers = ssrHtml.match(/gestao-flow-export-trigger/g) ?? [];
    expect(exportTriggers).toHaveLength(1);
    expect(ssrHtml).toContain('Exportar');
    expect(ssrHtml).toContain('aria-haspopup="menu"');

    // Controles flutuantes do canvas 2D (Zoom, Ajustar, Minimapa, Compacto/Detalhado, Tela Cheia)
    vi.stubGlobal('window', {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    try {
      const canvasHtml = renderToStaticMarkup(<PopFlowDiagram steps={steps} />);
      expect(canvasHtml).toContain('gestao-flow-floating-bar');
      expect(canvasHtml).toContain('aria-label="Zoom"');
      expect(canvasHtml).toContain('aria-label="Diminuir zoom"');
      expect(canvasHtml).toContain('aria-label="Aumentar zoom"');
      expect(canvasHtml).toContain('Ajustar');
      expect(canvasHtml).toContain('Minimapa');
      expect(canvasHtml).toContain('Compacto');
      expect(canvasHtml).toContain('Tela Cheia');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('8. suporta layouts vertical, horizontal e swimlanes (SSR e bandas 2D por responsável)', () => {
    const steps: PopStep[] = [
      makeStep({
        id: 's1',
        order: 1,
        type: 'inicio',
        title: 'Abertura',
        responsibleRole: 'Triagem',
        estimatedMinutes: 10,
      }),
      makeStep({
        id: 's2',
        order: 2,
        type: 'acao',
        title: 'Análise',
        responsibleRole: 'Triagem',
        estimatedMinutes: 15,
      }),
      makeStep({
        id: 's3',
        order: 3,
        type: 'fim',
        title: 'Encerramento',
        responsibleRole: '',
        estimatedMinutes: 5,
      }),
    ];

    const verticalHtml = renderToStaticMarkup(
      <PopFlowDiagram steps={steps} initialLayout="vertical" />
    );
    expect(verticalHtml).toContain('gestao-flow-stage--vertical');

    const horizontalHtml = renderToStaticMarkup(
      <PopFlowDiagram steps={steps} initialLayout="horizontal" />
    );
    expect(horizontalHtml).toContain('gestao-flow-stage--horizontal');
    expect(horizontalHtml).toContain('gestao-flow-track--horizontal');
    expect(horizontalHtml).toContain('gestao-flow-node-group--horizontal');

    const swimlanesHtml = renderToStaticMarkup(
      <PopFlowDiagram steps={steps} initialLayout="swimlanes" />
    );
    expect(swimlanesHtml).toContain('gestao-flow-swimlanes');
    expect(swimlanesHtml).toContain('Triagem');
    expect(swimlanesHtml).toContain('2 etapas');
    expect(swimlanesHtml).toContain('25 min');
    expect(swimlanesHtml).toContain('Sem responsável definido');
    expect(swimlanesHtml).toContain('1 etapa');
    expect(swimlanesHtml).toContain('5 min');

    // Bandas 2D de swimlanes via computePopFlowLayout + PopSwimlaneBandNode
    const graph = buildPopFlowGraph(steps);
    const swimLayout = computePopFlowLayout(graph, 'swimlanes');
    expect(swimLayout.swimlaneBands).toHaveLength(2);

    const bandHtml = renderToStaticMarkup(
      <ReactFlowProvider>
        {swimLayout.swimlaneBands.map((band) => {
          const props: NodeProps<PopSwimlaneReactFlowNode> = {
            id: `band-${band.roleKey}`,
            type: 'swimlaneBand',
            positionAbsoluteX: band.x,
            positionAbsoluteY: band.y,
            zIndex: -1,
            selectable: false,
            draggable: false,
            deletable: false,
            isConnectable: false,
            dragging: false,
            selected: false,
            data: {
              roleKey: band.roleKey,
              roleLabel: band.roleLabel,
              stepCount: band.stepCount,
              totalMinutes: band.totalMinutes,
            },
          };
          return <PopSwimlaneBandNode key={band.roleKey} {...props} />;
        })}
      </ReactFlowProvider>
    );
    expect(bandHtml).toContain('gestao-rf-swimlane-band');
    expect(bandHtml).toContain('Triagem');
    expect(bandHtml).toContain('2 etapas · 25 min');
    expect(bandHtml).toContain('Sem responsável definido');
    expect(bandHtml).toContain('1 etapa · 5 min');
  });

  it('9. oculta descrições detalhadas no modo compacto (initialCompact={true}) em SSR e no nó 2D', () => {
    const steps: PopStep[] = [
      makeStep({
        id: 's1',
        order: 1,
        type: 'acao',
        title: 'Executar conferência',
        description: 'Descrição detalhada que deve sumir no modo compacto.',
      }),
    ];

    const detailedHtml = renderToStaticMarkup(
      <PopFlowDiagram steps={steps} initialCompact={false} />
    );
    expect(detailedHtml).toContain('gestao-flow-node-desc');
    expect(detailedHtml).toContain('Descrição detalhada que deve sumir no modo compacto.');

    const compactHtml = renderToStaticMarkup(
      <PopFlowDiagram steps={steps} initialCompact={true} />
    );
    expect(compactHtml).toContain('is-compact');
    expect(compactHtml).not.toContain('gestao-flow-node-desc');
    expect(compactHtml).not.toContain('Descrição detalhada que deve sumir no modo compacto.');

    // Nó 2D compacto
    const rfCompactHtml = renderToStaticMarkup(
      <ReactFlowProvider>
        <PopStepNode {...makeStepNodeProps(steps[0], 1, { compact: true })} />
      </ReactFlowProvider>
    );
    expect(rfCompactHtml).toContain('is-compact');
    expect(rfCompactHtml).not.toContain('gestao-rf-node-desc');
    expect(rfCompactHtml).not.toContain('Descrição detalhada que deve sumir no modo compacto.');
  });

  it('10. renderiza barra do simulador e controles interativos Sim/Não no modo simulate', () => {
    const steps: PopStep[] = [
      makeStep({ id: 's1', order: 1, type: 'inicio', title: 'Início', estimatedMinutes: 5 }),
      makeStep({
        id: 's2',
        order: 2,
        type: 'decisao',
        title: 'Cliente VIP?',
        estimatedMinutes: 5,
        conditionYesStepId: 's3',
        conditionNoStepId: 's4',
      }),
      makeStep({
        id: 's3',
        order: 3,
        type: 'fim',
        title: 'Atendimento Expresso',
        estimatedMinutes: 10,
      }),
      makeStep({
        id: 's4',
        order: 4,
        type: 'fim',
        title: 'Atendimento Padrão',
        estimatedMinutes: 30,
      }),
    ];

    const html = renderToStaticMarkup(<PopFlowDiagram steps={steps} initialMode="simulate" />);

    expect(html).toContain('gestao-flow-simulator-bar');
    expect(html).toContain('Tempo do caminho ativo:');
    expect(html).toContain('Mín / Máx:');
    expect(html).toContain('Total geral:');
    expect(html).toContain('Chegou ao Fim');
    expect(html).toContain('gestao-flow-branch-btn');
    expect(html).toContain('is-active-path');
    expect(html).toContain('is-dimmed');

    // Controles Sim/Não no nó 2D de decisão
    const rfDecisionHtml = renderToStaticMarkup(
      <ReactFlowProvider>
        <PopStepNode
          {...makeStepNodeProps(steps[1], 2, {
            interactionMode: 'simulate',
            isVisited: true,
            isActiveDecision: true,
          })}
        />
      </ReactFlowProvider>
    );
    expect(rfDecisionHtml).toContain('gestao-rf-sim-toggles');
    expect(rfDecisionHtml).toContain('gestao-rf-sim-btn--yes');
    expect(rfDecisionHtml).toContain('gestao-rf-sim-btn--no');
  });

  it('11. renderiza barra de progresso e destaca etapa atual no modo runbook', () => {
    const steps: PopStep[] = [
      makeStep({ id: 's1', order: 1, type: 'inicio', title: 'Passo 1' }),
      makeStep({ id: 's2', order: 2, type: 'acao', title: 'Passo 2' }),
      makeStep({ id: 's3', order: 3, type: 'fim', title: 'Passo 3' }),
    ];

    const html = renderToStaticMarkup(<PopFlowDiagram steps={steps} initialMode="runbook" />);

    expect(html).toContain('gestao-flow-runbook-bar');
    expect(html).toContain('0 de 3 etapas concluídas — 0%');
    expect(html).toContain('gestao-flow-runbook-progress-fill');
    expect(html).toContain('is-runbook-current');
    expect(html).toContain('gestao-flow-runbook-toggle');
    expect(html).toContain('Concluir');
  });

  it('12. renderiza Inspetor lateral (PopFlowInspector) quando selectedStepId está definido e suporta renderCustomInspector', () => {
    const steps: PopStep[] = [
      makeStep({ id: 's1', order: 1, type: 'inicio', title: 'Receber pedido' }),
      makeStep({
        id: 's2',
        order: 2,
        type: 'acao',
        title: 'Conferir documentos',
        description: 'Descrição completa e sem truncamento exibida no inspetor lateral.',
        responsibleRole: 'Analista N1',
        estimatedMinutes: 20,
      }),
      makeStep({ id: 's3', order: 3, type: 'fim', title: 'Finalizar' }),
    ];

    const inspectorHtml = renderToStaticMarkup(
      <PopFlowDiagram steps={steps} selectedStepId="s2" onDeselectStep={vi.fn()} />
    );

    expect(inspectorHtml).toContain('has-inspector');
    expect(inspectorHtml).toContain('gestao-flow-inspector');
    expect(inspectorHtml).toContain('aria-label="Inspetor da etapa #2"');
    expect(inspectorHtml).toContain('Descrição completa e sem truncamento exibida no inspetor lateral.');
    expect(inspectorHtml).toContain('Analista N1');
    expect(inspectorHtml).toContain('20 min');
    expect(inspectorHtml).toContain('Destinos conectados');
    expect(inspectorHtml).toContain('Próxima → #3');

    const customHtml = renderToStaticMarkup(
      <PopFlowDiagram
        steps={steps}
        selectedStepId="s2"
        renderCustomInspector={({ step, stepIndex }) => (
          <aside className="custom-inspector-hook">
            Custom #{stepIndex + 1}: {step.title}
          </aside>
        )}
      />
    );

    expect(customHtml).toContain('custom-inspector-hook');
    expect(customHtml).toContain('Custom #2: Conferir documentos');
    expect(customHtml).not.toContain('Destinos conectados');
  });

  it('13. renderiza props de estúdio editável (editable, onQuickAddConnectedStep, onInsertStepBetween) sem crashes SSR', () => {
    const steps: PopStep[] = [
      makeStep({ id: 's1', order: 1, type: 'inicio', title: 'Etapa 1' }),
      makeStep({
        id: 's2',
        order: 2,
        type: 'decisao',
        title: 'Etapa 2',
        conditionYesStepId: 's3',
      }),
      makeStep({ id: 's3', order: 3, type: 'fim', title: 'Etapa 3' }),
    ];

    const html = renderToStaticMarkup(
      <PopFlowDiagram
        steps={steps}
        editable={true}
        selectedStepId="s2"
        onSelectStep={vi.fn()}
        onInsertStepBetween={vi.fn()}
        onQuickAddConnectedStep={vi.fn()}
      />
    );

    expect(html).toContain('Cards presos ao grid — arraste, puxe conexões e crie ou edite etapas pela aba à direita');
    expect(html).toContain('data-flow-node-id="s2" class="gestao-flow-node gestao-flow-node--decisao is-selected"');
    expect(html).toContain('role="button"');
    const insertBtns = html.match(/class="gestao-flow-insert-btn"/g) ?? [];
    expect(insertBtns).toHaveLength(2);
    expect(html).toContain('aria-label="Inserir nova etapa após etapa 1"');
    expect(html).toContain('aria-label="Inserir nova etapa após etapa 2"');

    // Controles rápidos contextuais no nó 2D selecionado (editable=true)
    const quickAddSpy = vi.fn();
    const rfEditableHtml = renderToStaticMarkup(
      <ReactFlowProvider>
        <PopStepNode
          {...makeStepNodeProps(steps[0], 1, {
            editable: true,
            isSelected: true,
            onQuickAddConnectedStep: quickAddSpy,
          })}
        />
        <PopStepNode
          {...makeStepNodeProps(steps[1], 2, {
            editable: true,
            isSelected: true,
            onQuickAddConnectedStep: quickAddSpy,
          })}
        />
      </ReactFlowProvider>
    );

    expect(rfEditableHtml).toContain('gestao-rf-quick-add-btn--default');
    expect(rfEditableHtml).toContain('Próximo');
    expect(rfEditableHtml).toContain('gestao-rf-quick-add-group');
    expect(rfEditableHtml).toContain('gestao-rf-quick-add-btn--yes');
    expect(rfEditableHtml).toContain('gestao-rf-quick-add-btn--no');
  });

  it('14. exibe botão Editar quando canEdit=true e renderiza o PopFlowStudioSidebar com as 3 abas em Tela Cheia', () => {
    const steps: PopStep[] = [
      makeStep({ id: 's1', order: 1, type: 'inicio', title: 'Início' }),
      makeStep({ id: 's2', order: 2, type: 'fim', title: 'Fim' }),
    ];

    const html = renderToStaticMarkup(
      <PopFlowDiagram
        steps={steps}
        title="POP-010 — Fluxo em Tela Cheia"
        mode="edit"
        canEdit={true}
        isFullscreen={true}
        selectedStepId="s1"
        headerActions={<button type="button">Salvar Novo POP</button>}
        renderStudioSidebar={({ selectedStep, selectedStepIndex, graph }) => (
          <PopFlowStudioSidebar
            activeTab="add"
            onChangeTab={vi.fn()}
            draftFields={{
              code: 'POP-010',
              title: 'Fluxo em Tela Cheia',
              area: 'Operações',
              category: 'Geral',
              version: '1.0',
              status: 'ativo',
              isShared: true,
              objective: 'Objetivo teste',
            }}
            onChangeDraftFields={vi.fn()}
            selectedStep={selectedStep}
            selectedStepIndex={selectedStepIndex}
            allSteps={steps}
            graph={graph}
            onAddStep={vi.fn()}
            onSelectStep={vi.fn()}
            onUpdateStep={vi.fn()}
            onMoveStep={vi.fn()}
            onRemoveStep={vi.fn()}
          />
        )}
      />
    );

    expect(html).toContain('gestao-flow-diagram is-fullscreen');
    expect(html).toContain('gestao-flow-edit-mode-btn is-active');
    expect(html).toContain('Editar');
    expect(html).toContain('Salvar Novo POP');
    expect(html).toContain('gestao-flow-studio-sidebar');
    expect(html).toContain('Novo Card');
    expect(html).toContain('Etapa #1');
    expect(html).toContain('Dados do POP');
    expect(html).toContain('Criar card no fluxograma');
    expect(html).toContain('gestao-flow-card-palette');
  });

  it('15. envolve PopStepNode e PopSwimlaneBandNode em React.memo com displayName preservado', () => {
    const memoSymbol = Symbol.for('react.memo');
    expect((PopStepNode as unknown as { $$typeof?: symbol }).$$typeof).toBe(memoSymbol);
    expect(PopStepNode.displayName).toBe('PopStepNode');
    expect((PopSwimlaneBandNode as unknown as { $$typeof?: symbol }).$$typeof).toBe(memoSymbol);
    expect(PopSwimlaneBandNode.displayName).toBe('PopSwimlaneBandNode');
  });

  it('16. remove onClick duplicado na raiz de PopStepNode e preserva stopPropagation nos botões internos', async () => {
    const onSelectStep = vi.fn();
    const onQuickAddConnectedStep = vi.fn();
    const onToggleSimulatorBranch = vi.fn();
    const step = makeStep({
      id: 's-dec',
      order: 2,
      type: 'decisao',
      title: 'Decisão única',
    });

    const html = renderToStaticMarkup(
      <PopFlowNodeActionsContext.Provider
        value={{ onSelectStep, onQuickAddConnectedStep, onToggleSimulatorBranch }}
      >
        <ReactFlowProvider>
          <PopStepNode
            {...makeStepNodeProps(step, 2, {
              editable: true,
              isSelected: true,
              interactionMode: 'simulate',
            })}
          />
        </ReactFlowProvider>
      </PopFlowNodeActionsContext.Provider>
    );
    expect(html).toContain('data-rf-step-id="s-dec"');
    expect(onSelectStep).not.toHaveBeenCalled();

    // Verifica na árvore React que o div raiz não possui onClick duplicado
    // enquanto os botões internos (Sim/Não/QuickAdd) disparam apenas suas ações com stopPropagation.
    vi.resetModules();
    try {
      const actualReact = await vi.importActual<typeof import('react')>('react');
      vi.doMock('react', () => ({
        ...actualReact,
        useContext: () => ({
          onSelectStep,
          onQuickAddConnectedStep,
          onToggleSimulatorBranch,
        }),
      }));

      const nodeMod = await import('./PopFlowNode');
      const MemoNode = nodeMod.PopStepNode as unknown as {
        type: (props: NodeProps<PopStepReactFlowNode>) => React.ReactElement;
      };
      const element = MemoNode.type(
        makeStepNodeProps(step, 2, {
          editable: true,
          isSelected: true,
          interactionMode: 'simulate',
        })
      );

      expect(element.type).toBe('div');
      expect((element.props as { 'data-rf-step-id'?: string })['data-rf-step-id']).toBe('s-dec');
      expect((element.props as { onClick?: unknown }).onClick).toBeUndefined();

      const buttons: React.ReactElement[] = [];
      const collectButtons = (node: React.ReactNode): void => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) {
          node.forEach(collectButtons);
          return;
        }
        if (React.isValidElement(node)) {
          if (node.type === 'button') {
            buttons.push(node);
          }
          const children = (node.props as { children?: React.ReactNode })?.children;
          if (children) collectButtons(children);
        }
      };
      collectButtons(element);

      expect(buttons.length).toBeGreaterThanOrEqual(4); // Sim, Não (simulate) + Sim, Não (quick-add)
      for (const btn of buttons) {
        const stopPropagation = vi.fn();
        const onClick = (btn.props as { onClick?: (e: { stopPropagation: () => void }) => void }).onClick;
        expect(typeof onClick).toBe('function');
        onClick?.({ stopPropagation });
        expect(stopPropagation).toHaveBeenCalledTimes(1);
      }

      expect(onToggleSimulatorBranch).toHaveBeenCalledWith('s-dec', 'yes');
      expect(onToggleSimulatorBranch).toHaveBeenCalledWith('s-dec', 'no');
      expect(onQuickAddConnectedStep).toHaveBeenCalledWith('s-dec', 'yes');
      expect(onQuickAddConnectedStep).toHaveBeenCalledWith('s-dec', 'no');
      expect(onSelectStep).not.toHaveBeenCalled();
    } finally {
      vi.doUnmock('react');
      vi.resetModules();
    }
  });
});
