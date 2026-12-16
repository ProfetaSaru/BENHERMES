import React from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  Circle,
  Clock,
  ExternalLink,
  FileText,
  Layers,
  Plus,
  Trash2,
  User,
  X,
} from 'lucide-react';
import {
  POP_STATUSES,
  POP_STATUS_LABELS,
  POP_STEP_TYPES,
  POP_STEP_TYPE_LABELS,
  type GestaoPop,
  type PopStatus,
  type PopStep,
  type PopStepType,
} from '../../types/gestao';
import { formatDurationMinutes } from '../../utils/gestao';
import type { PopFlowEdge, PopFlowGraph } from '../../utils/popFlowGraph';
import type { PopFlowInteractionMode } from '../../utils/popFlowLayout';
import { getDefaultPopStepTitle, getPopStepIcon } from './PopFlowNode';

export interface PopFlowInspectorProps {
  step: PopStep;
  stepIndex: number;
  allSteps: readonly PopStep[];
  graph: PopFlowGraph;
  availablePops?: readonly Pick<GestaoPop, 'id' | 'code' | 'title'>[];
  currentPopId?: string | null;
  mode: PopFlowInteractionMode;
  editable: boolean;
  decisionChoice?: 'yes' | 'no';
  isRunbookDone?: boolean;
  onClose: () => void;
  onSelectStep?: (stepId: string) => void;
  onOpenSubPop?: (subPopId: string) => void;
  onToggleSimulatorBranch?: (stepId: string, branch: 'yes' | 'no') => void;
  onToggleRunbookDone?: (stepId: string) => void;
  onUpdateStep?: (stepIndex: number, patch: Partial<PopStep>) => void;
  onMoveStep?: (stepIndex: number, direction: -1 | 1) => void;
  onRemoveStep?: (stepIndex: number) => void;
}

function formatTargetEdgeText(edge: PopFlowEdge): string {
  const targetNum = edge.targetIndex + 1;
  if (edge.branch === 'yes') return `Sim → #${targetNum}`;
  if (edge.branch === 'no') return `Não → #${targetNum}`;
  if (edge.kind === 'loop') return `Retorno ↺ #${targetNum}`;
  if (edge.kind === 'skip') return `Salto → #${targetNum}`;
  return `Próxima → #${targetNum}`;
}

export const PopFlowInspector: React.FC<PopFlowInspectorProps> = ({
  step,
  stepIndex,
  allSteps,
  graph,
  availablePops,
  currentPopId,
  mode,
  editable,
  decisionChoice = 'yes',
  isRunbookDone = false,
  onClose,
  onSelectStep,
  onOpenSubPop,
  onToggleSimulatorBranch,
  onToggleRunbookDone,
  onUpdateStep,
  onMoveStep,
  onRemoveStep,
}) => {
  const stepNumber = stepIndex + 1;
  const displayTitle = getDefaultPopStepTitle(step, stepNumber);
  const outEdges = graph.outgoingByStepId.get(step.id) ?? [];

  const subPopId = step.subPopId?.trim() || '';
  const linkedPop = subPopId
    ? availablePops?.find((p) => p.id === subPopId) ?? null
    : null;
  const selectableSubPops = (availablePops ?? []).filter(
    (p) => !currentPopId || p.id !== currentPopId
  );

  const otherSteps = allSteps
    .map((other, otherIdx) => ({ other, otherIdx }))
    .filter(({ other }) => other.id !== step.id);

  const hasMinutes =
    typeof step.estimatedMinutes === 'number' &&
    Number.isFinite(step.estimatedMinutes) &&
    step.estimatedMinutes > 0;

  return (
    <aside
      className="gestao-flow-inspector"
      aria-label={`Inspetor da etapa #${stepNumber}`}
    >
      <div className="gestao-flow-inspector-header">
        <span className={`gestao-flow-step-badge gestao-flow-step-badge--${step.type}`}>
          {getPopStepIcon(step.type, 12)}
          <span>#{stepNumber}</span>
          <span>{POP_STEP_TYPE_LABELS[step.type]}</span>
        </span>
        <button
          type="button"
          className="gestao-flow-inspector-close"
          onClick={onClose}
          aria-label="Fechar inspetor da etapa"
          title="Fechar inspetor"
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>

      {!editable ? (
        <div className="gestao-flow-inspector-body">
          <h5 className="gestao-flow-inspector-title">{displayTitle}</h5>

          <div className="gestao-flow-inspector-meta">
            {step.responsibleRole.trim() && (
              <span className="gestao-flow-meta-chip">
                <User size={12} aria-hidden="true" />
                {step.responsibleRole.trim()}
              </span>
            )}
            {hasMinutes && (
              <span className="gestao-flow-meta-chip">
                <Clock size={12} aria-hidden="true" />
                {formatDurationMinutes(step.estimatedMinutes)}
              </span>
            )}
          </div>

          <div className="gestao-flow-inspector-section">
            <span className="gestao-flow-inspector-label">Descrição / Instruções</span>
            {step.description.trim() ? (
              <p className="gestao-flow-inspector-desc">{step.description.trim()}</p>
            ) : (
              <p className="gestao-flow-inspector-empty">
                Nenhuma instrução detalhada cadastrada para esta etapa.
              </p>
            )}
          </div>

          {step.type === 'subpop' && (
            <div className="gestao-flow-inspector-section">
              <span className="gestao-flow-inspector-label">Subprocesso vinculado</span>
              {linkedPop ? (
                <button
                  type="button"
                  className="gestao-flow-subpop-link"
                  onClick={() => onOpenSubPop?.(linkedPop.id)}
                >
                  <ExternalLink size={13} aria-hidden="true" />
                  <span>
                    {linkedPop.code} — {linkedPop.title}
                  </span>
                </button>
              ) : (
                <span className="gestao-flow-subpop-warning">
                  <AlertTriangle size={13} aria-hidden="true" />
                  {subPopId ? 'POP vinculado indisponível' : 'Nenhum POP vinculado'}
                </span>
              )}
            </div>
          )}

          {step.type === 'decisao' && (
            <div className="gestao-flow-inspector-section">
              <span className="gestao-flow-inspector-label">Critérios da decisão</span>
              <div className="gestao-flow-inspector-branches">
                <div className="gestao-flow-branch gestao-flow-branch--yes">
                  <CheckCircle2 size={13} aria-hidden="true" />
                  <span>
                    <strong>Sim:</strong> {step.conditionYesLabel?.trim() || 'Avança'}
                  </span>
                </div>
                <div className="gestao-flow-branch gestao-flow-branch--no">
                  <AlertCircle size={13} aria-hidden="true" />
                  <span>
                    <strong>Não:</strong>{' '}
                    {step.conditionNoLabel?.trim() || 'Revisar / Escalar'}
                  </span>
                </div>
              </div>
            </div>
          )}

          {outEdges.length > 0 && (
            <div className="gestao-flow-inspector-section">
              <span className="gestao-flow-inspector-label">Destinos conectados</span>
              <div className="gestao-flow-inspector-targets">
                {outEdges.map((edge) => {
                  const targetStep = graph.stepById.get(edge.targetId);
                  const targetTitle = targetStep
                    ? getDefaultPopStepTitle(targetStep, edge.targetIndex + 1)
                    : '';
                  return (
                    <button
                      key={edge.id}
                      type="button"
                      className={`gestao-flow-target-chip gestao-flow-target-chip--btn gestao-flow-target-chip--${edge.kind} gestao-flow-target-chip--branch-${edge.branch}`}
                      title={targetTitle ? `Ir para #${edge.targetIndex + 1}: ${targetTitle}` : undefined}
                      onClick={() => onSelectStep?.(edge.targetId)}
                    >
                      <span>{formatTargetEdgeText(edge)}</span>
                      {targetTitle && (
                        <span className="gestao-flow-inspector-target-name">
                          · {targetTitle}
                        </span>
                      )}
                      <ArrowRight size={11} aria-hidden="true" />
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {mode === 'simulate' && step.type === 'decisao' && (
            <div className="gestao-flow-inspector-section">
              <span className="gestao-flow-inspector-label">Escolha na simulação</span>
              <div className="gestao-flow-inspector-sim-actions">
                <button
                  type="button"
                  className={`gestao-flow-branch gestao-flow-branch--yes gestao-flow-branch-btn ${
                    decisionChoice === 'yes' ? 'is-chosen' : ''
                  }`}
                  aria-pressed={decisionChoice === 'yes'}
                  onClick={() => onToggleSimulatorBranch?.(step.id, 'yes')}
                >
                  <CheckCircle2 size={14} aria-hidden="true" />
                  <span>Seguir Sim</span>
                </button>
                <button
                  type="button"
                  className={`gestao-flow-branch gestao-flow-branch--no gestao-flow-branch-btn ${
                    decisionChoice === 'no' ? 'is-chosen' : ''
                  }`}
                  aria-pressed={decisionChoice === 'no'}
                  onClick={() => onToggleSimulatorBranch?.(step.id, 'no')}
                >
                  <AlertCircle size={14} aria-hidden="true" />
                  <span>Seguir Não</span>
                </button>
              </div>
            </div>
          )}

          {mode === 'runbook' && (
            <div className="gestao-flow-inspector-section">
              <span className="gestao-flow-inspector-label">Execução (Runbook)</span>
              <button
                type="button"
                className={`gestao-flow-runbook-toggle gestao-flow-inspector-runbook-btn ${
                  isRunbookDone ? 'is-done' : ''
                }`}
                aria-pressed={isRunbookDone}
                onClick={() => onToggleRunbookDone?.(step.id)}
              >
                {isRunbookDone ? (
                  <>
                    <CheckCircle2 size={15} aria-hidden="true" />
                    <span>Etapa concluída</span>
                  </>
                ) : (
                  <>
                    <Circle size={15} aria-hidden="true" />
                    <span>Marcar como concluída</span>
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="gestao-flow-inspector-body gestao-flow-inspector-body--edit">
          <div className="field">
            <label htmlFor={`inspector-type-${step.id}`}>Tipo</label>
            <select
              id={`inspector-type-${step.id}`}
              className="input-control"
              value={step.type}
              onChange={(e) =>
                onUpdateStep?.(stepIndex, { type: e.target.value as PopStepType })
              }
            >
              {POP_STEP_TYPES.map((t) => (
                <option key={t} value={t}>
                  {POP_STEP_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor={`inspector-title-${step.id}`}>Título</label>
            <input
              id={`inspector-title-${step.id}`}
              type="text"
              className="input-control"
              placeholder="Ex: Validar dados do cliente"
              value={step.title}
              onChange={(e) => onUpdateStep?.(stepIndex, { title: e.target.value })}
            />
          </div>

          <div className="gestao-flow-inspector-row-2">
            <div className="field">
              <label htmlFor={`inspector-role-${step.id}`}>Responsável / Papel</label>
              <input
                id={`inspector-role-${step.id}`}
                type="text"
                className="input-control"
                placeholder="Ex: Operador N1"
                value={step.responsibleRole}
                onChange={(e) =>
                  onUpdateStep?.(stepIndex, { responsibleRole: e.target.value })
                }
              />
            </div>

            <div className="field">
              <label htmlFor={`inspector-minutes-${step.id}`}>Tempo estimado (min)</label>
              <input
                id={`inspector-minutes-${step.id}`}
                type="number"
                min={0}
                step={1}
                className="input-control"
                placeholder="Ex: 15"
                value={step.estimatedMinutes ?? ''}
                onChange={(e) => {
                  const raw = e.target.value;
                  if (!raw.trim()) {
                    onUpdateStep?.(stepIndex, { estimatedMinutes: null });
                    return;
                  }
                  const parsed = Number(raw);
                  onUpdateStep?.(stepIndex, {
                    estimatedMinutes: Number.isFinite(parsed) && parsed > 0 ? parsed : null,
                  });
                }}
              />
            </div>
          </div>

          <div className="field">
            <label htmlFor={`inspector-desc-${step.id}`}>Descrição / Instruções</label>
            <textarea
              id={`inspector-desc-${step.id}`}
              className="textarea-control"
              rows={4}
              placeholder="Detalhe o procedimento ou critérios desta etapa..."
              value={step.description}
              onChange={(e) => onUpdateStep?.(stepIndex, { description: e.target.value })}
            />
          </div>

          {step.type === 'subpop' && (
            <div className="field">
              <label htmlFor={`inspector-subpop-${step.id}`}>POP vinculado</label>
              <select
                id={`inspector-subpop-${step.id}`}
                className="input-control"
                value={step.subPopId ?? ''}
                onChange={(e) =>
                  onUpdateStep?.(stepIndex, {
                    subPopId: e.target.value ? e.target.value : null,
                  })
                }
              >
                <option value="">Selecione um POP vinculado...</option>
                {selectableSubPops.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} — {p.title}
                  </option>
                ))}
              </select>
            </div>
          )}

          {step.type === 'decisao' && (
            <div className="gestao-flow-inspector-decision-fields">
              <div className="field">
                <label htmlFor={`inspector-yes-label-${step.id}`}>Rótulo Sim</label>
                <input
                  id={`inspector-yes-label-${step.id}`}
                  type="text"
                  className="input-control"
                  placeholder="Ex: Avança"
                  value={step.conditionYesLabel ?? ''}
                  onChange={(e) =>
                    onUpdateStep?.(stepIndex, { conditionYesLabel: e.target.value })
                  }
                />
              </div>

              <div className="field">
                <label htmlFor={`inspector-yes-target-${step.id}`}>Destino Sim</label>
                <select
                  id={`inspector-yes-target-${step.id}`}
                  className="input-control"
                  value={step.conditionYesStepId ?? ''}
                  onChange={(e) =>
                    onUpdateStep?.(stepIndex, {
                      conditionYesStepId: e.target.value ? e.target.value : null,
                    })
                  }
                >
                  <option value="">Automático (próxima etapa)</option>
                  {otherSteps.map(({ other, otherIdx }) => (
                    <option key={other.id} value={other.id}>
                      #{otherIdx + 1} —{' '}
                      {other.title.trim() || POP_STEP_TYPE_LABELS[other.type]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label htmlFor={`inspector-no-label-${step.id}`}>Rótulo Não</label>
                <input
                  id={`inspector-no-label-${step.id}`}
                  type="text"
                  className="input-control"
                  placeholder="Ex: Devolver ao solicitante"
                  value={step.conditionNoLabel ?? ''}
                  onChange={(e) =>
                    onUpdateStep?.(stepIndex, { conditionNoLabel: e.target.value })
                  }
                />
              </div>

              <div className="field">
                <label htmlFor={`inspector-no-target-${step.id}`}>Destino Não</label>
                <select
                  id={`inspector-no-target-${step.id}`}
                  className="input-control"
                  value={step.conditionNoStepId ?? ''}
                  onChange={(e) =>
                    onUpdateStep?.(stepIndex, {
                      conditionNoStepId: e.target.value ? e.target.value : null,
                    })
                  }
                >
                  <option value="">Não definido</option>
                  {otherSteps.map(({ other, otherIdx }) => (
                    <option key={other.id} value={other.id}>
                      #{otherIdx + 1} —{' '}
                      {other.title.trim() || POP_STEP_TYPE_LABELS[other.type]}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {step.type !== 'decisao' && step.type !== 'fim' && (
            <div className="field">
              <label htmlFor={`inspector-next-${step.id}`}>Próxima etapa (destino)</label>
              <select
                id={`inspector-next-${step.id}`}
                className="input-control"
                value={step.nextStepId ?? ''}
                onChange={(e) =>
                  onUpdateStep?.(stepIndex, {
                    nextStepId: e.target.value ? e.target.value : null,
                  })
                }
              >
                <option value="">Automático (próxima etapa)</option>
                {otherSteps.map(({ other, otherIdx }) => (
                  <option key={other.id} value={other.id}>
                    #{otherIdx + 1} —{' '}
                    {other.title.trim() || POP_STEP_TYPE_LABELS[other.type]}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="gestao-flow-inspector-footer">
            <div className="gestao-flow-inspector-order-btns">
              <button
                type="button"
                className="btn btn-secondary gestao-flow-inspector-action-btn"
                disabled={stepIndex === 0}
                onClick={() => onMoveStep?.(stepIndex, -1)}
                title="Subir ordem (↑)"
              >
                <ArrowUp size={13} aria-hidden="true" />
                <span>Subir</span>
              </button>
              <button
                type="button"
                className="btn btn-secondary gestao-flow-inspector-action-btn"
                disabled={stepIndex >= allSteps.length - 1}
                onClick={() => onMoveStep?.(stepIndex, 1)}
                title="Descer ordem (↓)"
              >
                <ArrowDown size={13} aria-hidden="true" />
                <span>Descer</span>
              </button>
            </div>
            <button
              type="button"
              className="btn btn-action-delete gestao-flow-inspector-action-btn"
              onClick={() => onRemoveStep?.(stepIndex)}
              title="Excluir etapa"
            >
              <Trash2 size={13} aria-hidden="true" />
              <span>Excluir etapa</span>
            </button>
          </div>
        </div>
      )}
    </aside>
  );
};

export type PopStudioRightTab = 'add' | 'step' | 'pop';

export interface PopStudioDraftFields {
  code: string;
  title: string;
  area: string;
  category: string;
  version: string;
  status: PopStatus;
  isShared: boolean;
  objective: string;
}

export interface PopFlowStudioSidebarProps {
  activeTab: PopStudioRightTab;
  onChangeTab: (tab: PopStudioRightTab) => void;
  draftFields: PopStudioDraftFields;
  onChangeDraftFields: (patch: Partial<PopStudioDraftFields>) => void;
  formError?: string | null;
  selectedStep: PopStep | null;
  selectedStepIndex: number;
  allSteps: readonly PopStep[];
  graph: PopFlowGraph;
  availablePops?: readonly Pick<GestaoPop, 'id' | 'code' | 'title'>[];
  currentPopId?: string | null;
  onAddStep: (type: PopStepType) => void;
  onSelectStep: (stepId: string) => void;
  onUpdateStep: (stepIndex: number, patch: Partial<PopStep>) => void;
  onMoveStep: (stepIndex: number, direction: -1 | 1) => void;
  onRemoveStep: (stepIndex: number) => void;
  onOpenSubPop?: (subPopId: string) => void;
}

const STEP_TYPE_DESCRIPTIONS: Record<PopStepType, string> = {
  inicio: 'Ponto de partida do procedimento',
  acao: 'Tarefa ou atividade operacional',
  decisao: 'Bifurcação Sim / Não no fluxo',
  espera: 'Aguardo de retorno, prazo ou SLA',
  documento: 'Registro, formulário ou evidência',
  alerta: 'Ponto crítico, regra ou escalonamento',
  subpop: 'Vincula outro POP como subprocesso',
  fim: 'Encerramento do procedimento',
};

export const PopFlowStudioSidebar: React.FC<PopFlowStudioSidebarProps> = ({
  activeTab,
  onChangeTab,
  draftFields,
  onChangeDraftFields,
  formError,
  selectedStep,
  selectedStepIndex,
  allSteps,
  graph,
  availablePops,
  currentPopId,
  onAddStep,
  onSelectStep,
  onUpdateStep,
  onMoveStep,
  onRemoveStep,
  onOpenSubPop,
}) => {
  return (
    <aside
      className="gestao-flow-inspector gestao-flow-studio-sidebar"
      aria-label="Painel de edição do fluxograma"
    >
      <div className="gestao-flow-studio-tabs" role="tablist" aria-label="Abas do estúdio">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'add'}
          className={`gestao-flow-studio-tab ${activeTab === 'add' ? 'is-active' : ''}`}
          onClick={() => onChangeTab('add')}
        >
          <Plus size={13} aria-hidden="true" />
          <span>Novo Card</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'step'}
          className={`gestao-flow-studio-tab ${activeTab === 'step' ? 'is-active' : ''}`}
          onClick={() => onChangeTab('step')}
        >
          <Layers size={13} aria-hidden="true" />
          <span>{selectedStep ? `Etapa #${selectedStepIndex + 1}` : 'Etapa'}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'pop'}
          className={`gestao-flow-studio-tab ${activeTab === 'pop' ? 'is-active' : ''}`}
          onClick={() => onChangeTab('pop')}
        >
          <FileText size={13} aria-hidden="true" />
          <span>Dados do POP</span>
        </button>
      </div>

      {formError && (
        <div className="gestao-form-error gestao-flow-studio-error" role="alert">
          {formError}
        </div>
      )}

      {activeTab === 'add' && (
        <div className="gestao-flow-inspector-body gestao-flow-studio-add-body">
          <div className="gestao-flow-inspector-section">
            <span className="gestao-flow-inspector-label">Criar card no fluxograma</span>
            <p className="gestao-flow-inspector-empty">
              Clique em um tipo abaixo para adicionar um card alinhado ao grid e editá-lo em seguida.
            </p>
            <div className="gestao-flow-card-palette" role="group" aria-label="Tipos de card">
              {POP_STEP_TYPES.map((stepType) => (
                <button
                  key={stepType}
                  type="button"
                  className={`gestao-flow-palette-btn gestao-flow-palette-btn--${stepType}`}
                  onClick={() => onAddStep(stepType)}
                >
                  <span className={`gestao-flow-step-badge gestao-flow-step-badge--${stepType}`}>
                    {getPopStepIcon(stepType, 12)}
                    <span>{POP_STEP_TYPE_LABELS[stepType]}</span>
                  </span>
                  <span className="gestao-flow-palette-desc">
                    {STEP_TYPE_DESCRIPTIONS[stepType]}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {allSteps.length > 0 && (
            <div className="gestao-flow-inspector-section">
              <span className="gestao-flow-inspector-label">
                Etapas no fluxo ({allSteps.length})
              </span>
              <div className="gestao-flow-studio-step-pills">
                {allSteps.map((s, idx) => (
                  <button
                    key={s.id}
                    type="button"
                    className={`gestao-flow-studio-step-pill ${
                      selectedStep?.id === s.id ? 'is-selected' : ''
                    }`}
                    onClick={() => {
                      onSelectStep(s.id);
                      onChangeTab('step');
                    }}
                  >
                    <span className={`gestao-flow-step-badge gestao-flow-step-badge--${s.type}`}>
                      #{idx + 1}
                    </span>
                    <span className="gestao-flow-studio-step-pill-title">
                      {getDefaultPopStepTitle(s, idx + 1)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {activeTab === 'step' &&
        (selectedStep && selectedStepIndex >= 0 ? (
          <div className="gestao-flow-studio-step-wrap">
            <PopFlowInspector
              step={selectedStep}
              stepIndex={selectedStepIndex}
              allSteps={allSteps}
              graph={graph}
              availablePops={availablePops}
              currentPopId={currentPopId}
              mode="edit"
              editable={true}
              onClose={() => onChangeTab('add')}
              onSelectStep={onSelectStep}
              onOpenSubPop={onOpenSubPop}
              onUpdateStep={onUpdateStep}
              onMoveStep={onMoveStep}
              onRemoveStep={onRemoveStep}
            />
          </div>
        ) : (
          <div className="gestao-flow-inspector-body">
            <p className="gestao-flow-inspector-empty">
              Nenhuma etapa selecionada. Clique em um card no canvas para editar ou crie um novo card agora.
            </p>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onChangeTab('add')}
            >
              <Plus size={14} aria-hidden="true" />
              <span>Criar novo card</span>
            </button>
          </div>
        ))}

      {activeTab === 'pop' && (
        <div className="gestao-flow-inspector-body gestao-flow-inspector-body--edit">
          <div className="field">
            <label htmlFor="studio-pop-title">Título do POP *</label>
            <input
              id="studio-pop-title"
              type="text"
              className="input-control"
              placeholder="Ex: Tratamento de Chamado Crítico Nível 2"
              value={draftFields.title}
              onChange={(e) => onChangeDraftFields({ title: e.target.value })}
              required
            />
          </div>

          <div className="gestao-flow-inspector-row-2">
            <div className="field">
              <label htmlFor="studio-pop-code">Código</label>
              <input
                id="studio-pop-code"
                type="text"
                className="input-control"
                placeholder="Ex: POP-001"
                value={draftFields.code}
                onChange={(e) => onChangeDraftFields({ code: e.target.value })}
              />
            </div>

            <div className="field">
              <label htmlFor="studio-pop-version">Versão</label>
              <input
                id="studio-pop-version"
                type="text"
                className="input-control"
                placeholder="Ex: 1.0"
                value={draftFields.version}
                onChange={(e) => onChangeDraftFields({ version: e.target.value })}
              />
            </div>
          </div>

          <div className="gestao-flow-inspector-row-2">
            <div className="field">
              <label htmlFor="studio-pop-area">Área</label>
              <input
                id="studio-pop-area"
                type="text"
                className="input-control"
                placeholder="Ex: Operações"
                value={draftFields.area}
                onChange={(e) => onChangeDraftFields({ area: e.target.value })}
              />
            </div>

            <div className="field">
              <label htmlFor="studio-pop-category">Categoria</label>
              <input
                id="studio-pop-category"
                type="text"
                className="input-control"
                placeholder="Ex: Atendimento"
                value={draftFields.category}
                onChange={(e) => onChangeDraftFields({ category: e.target.value })}
              />
            </div>
          </div>

          <div className="field">
            <label htmlFor="studio-pop-status">Status</label>
            <select
              id="studio-pop-status"
              className="input-control"
              value={draftFields.status}
              onChange={(e) => onChangeDraftFields({ status: e.target.value as PopStatus })}
            >
              {POP_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {POP_STATUS_LABELS[st]}
                </option>
              ))}
            </select>
          </div>

          <div className="field gestao-field--checkbox">
            <label className="gestao-checkbox-label">
              <input
                type="checkbox"
                checked={draftFields.isShared}
                onChange={(e) => onChangeDraftFields({ isShared: e.target.checked })}
              />
              <span>Compartilhar com toda a operação</span>
            </label>
          </div>

          <div className="field">
            <label htmlFor="studio-pop-objective">Objetivo do Procedimento</label>
            <textarea
              id="studio-pop-objective"
              className="textarea-control"
              rows={4}
              placeholder="Descreva o propósito, escopo e resultado esperado deste POP..."
              value={draftFields.objective}
              onChange={(e) => onChangeDraftFields({ objective: e.target.value })}
            />
          </div>
        </div>
      )}
    </aside>
  );
};
