import React, { createContext, useContext } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Circle,
  Clock,
  ExternalLink,
  FileCheck2,
  Flag,
  GitBranch,
  Hourglass,
  Play,
  Plus,
  SquareCheckBig,
  User,
} from 'lucide-react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import {
  POP_STEP_TYPE_LABELS,
  type PopStep,
  type PopStepType,
} from '../../types/gestao';
import { formatDurationMinutes } from '../../utils/gestao';
import type { PopStepNodeData, PopSwimlaneBandData } from '../../utils/popFlowLayout';

export type PopStepReactFlowNode = Node<PopStepNodeData, 'popStep'>;
export type PopSwimlaneReactFlowNode = Node<PopSwimlaneBandData, 'swimlaneBand'>;

export interface PopFlowNodeActions {
  onSelectStep?: (stepId: string) => void;
  onToggleSimulatorBranch?: (stepId: string, branch: 'yes' | 'no') => void;
  onToggleRunbookDone?: (stepId: string) => void;
  onOpenSubPop?: (subPopId: string) => void;
  onQuickAddConnectedStep?: (sourceStepId: string, branch: 'default' | 'yes' | 'no') => void;
  decisionChoices?: Readonly<Record<string, 'yes' | 'no'>>;
}

export const PopFlowNodeActionsContext = createContext<PopFlowNodeActions>({});

export function getPopStepIcon(type: PopStepType, size = 12): React.ReactNode {
  switch (type) {
    case 'inicio':
      return <Play size={size} aria-hidden="true" />;
    case 'acao':
      return <SquareCheckBig size={size} aria-hidden="true" />;
    case 'decisao':
      return <GitBranch size={size} aria-hidden="true" />;
    case 'espera':
      return <Hourglass size={size} aria-hidden="true" />;
    case 'alerta':
      return <AlertTriangle size={size} aria-hidden="true" />;
    case 'documento':
      return <FileCheck2 size={size} aria-hidden="true" />;
    case 'subpop':
      return <ExternalLink size={size} aria-hidden="true" />;
    case 'fim':
      return <Flag size={size} aria-hidden="true" />;
    default:
      return <SquareCheckBig size={size} aria-hidden="true" />;
  }
}

export function getDefaultPopStepTitle(step: PopStep, stepNumber: number): string {
  const trimmed = step.title.trim();
  if (trimmed) return trimmed;
  switch (step.type) {
    case 'inicio':
      return 'Início do processo';
    case 'fim':
      return 'Fim do processo';
    case 'decisao':
      return `Decisão ${stepNumber}`;
    default:
      return `${POP_STEP_TYPE_LABELS[step.type] ?? 'Etapa'} ${stepNumber}`;
  }
}

function getShortStepTypeLabel(type: PopStepType): string {
  switch (type) {
    case 'inicio':
      return 'Início';
    case 'acao':
      return 'Ação';
    case 'decisao':
      return 'Decisão';
    case 'espera':
      return 'Espera';
    case 'alerta':
      return 'Alerta';
    case 'documento':
      return 'Documento';
    case 'subpop':
      return 'Sub-POP';
    case 'fim':
      return 'Fim';
    default:
      return POP_STEP_TYPE_LABELS[type] ?? type;
  }
}

type NodeCallbacks = Partial<PopFlowNodeActions>;

const PopStepNodeBase: React.FC<NodeProps<PopStepReactFlowNode>> = ({
  data,
  selected,
  sourcePosition,
  targetPosition,
}) => {
  const ctxActions = useContext(PopFlowNodeActionsContext);
  const dataCallbacks = data as PopStepNodeData & NodeCallbacks;

  const onToggleSimulatorBranch =
    dataCallbacks.onToggleSimulatorBranch ?? ctxActions.onToggleSimulatorBranch;
  const onToggleRunbookDone =
    dataCallbacks.onToggleRunbookDone ?? ctxActions.onToggleRunbookDone;
  const onOpenSubPop = dataCallbacks.onOpenSubPop ?? ctxActions.onOpenSubPop;
  const onQuickAddConnectedStep =
    dataCallbacks.onQuickAddConnectedStep ?? ctxActions.onQuickAddConnectedStep;

  const {
    step,
    stepNumber,
    interactionMode,
    compact,
    editable,
    isVisited,
    isDimmed,
    isActiveDecision,
    isCompleted,
    isCurrentRunbook,
    linkedPop,
  } = data;

  const isSelected = Boolean(selected || data.isSelected);
  const resolvedSourcePos = sourcePosition ?? Position.Bottom;
  const resolvedTargetPos = targetPosition ?? Position.Top;
  const isHorizontal = resolvedSourcePos === Position.Right;
  const displayTitle = getDefaultPopStepTitle(step, stepNumber);

  const hasResponsible = Boolean(step.responsibleRole.trim());
  const hasMinutes =
    typeof step.estimatedMinutes === 'number' &&
    Number.isFinite(step.estimatedMinutes) &&
    step.estimatedMinutes > 0;
  const subPopId = step.subPopId?.trim() || '';

  const decisionChoice =
    (dataCallbacks.decisionChoices?.[step.id] ?? ctxActions.decisionChoices?.[step.id]) || 'yes';

  const nodeClasses = [
    'gestao-rf-node',
    `gestao-rf-node--${step.type}`,
    compact ? 'is-compact' : '',
    isSelected ? 'is-selected' : '',
    isVisited ? 'is-active-path' : '',
    isDimmed ? 'is-dimmed' : '',
    isActiveDecision ? 'is-active-decision' : '',
    isCompleted ? 'is-runbook-done' : '',
    isCurrentRunbook ? 'is-runbook-current' : '',
    editable ? 'is-editable' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const renderRunbookButton = () => {
    if (interactionMode !== 'runbook') return null;
    return (
      <button
        type="button"
        className={`gestao-flow-runbook-toggle nodrag nopan ${isCompleted ? 'is-done' : ''}`}
        aria-pressed={isCompleted}
        onClick={(e) => {
          e.stopPropagation();
          onToggleRunbookDone?.(step.id);
        }}
      >
        {isCompleted ? (
          <>
            <CheckCircle2 size={12} aria-hidden="true" />
            <span>Concluída</span>
          </>
        ) : (
          <>
            <Circle size={12} aria-hidden="true" />
            <span>Concluir</span>
          </>
        )}
      </button>
    );
  };

  const renderQuickAddActions = () => {
    if (!editable || !isSelected || !onQuickAddConnectedStep || step.type === 'fim') {
      return null;
    }

    if (step.type === 'decisao') {
      return (
        <div
          className={`gestao-rf-quick-add-group nodrag nopan ${
            isHorizontal ? 'is-horizontal' : 'is-vertical'
          }`}
        >
          <button
            type="button"
            className="gestao-rf-quick-add-btn gestao-rf-quick-add-btn--yes nodrag nopan"
            title="Criar e conectar etapa para o ramo Sim"
            onClick={(e) => {
              e.stopPropagation();
              onQuickAddConnectedStep(step.id, 'yes');
            }}
          >
            <Plus size={11} aria-hidden="true" />
            <span>Sim</span>
          </button>
          <button
            type="button"
            className="gestao-rf-quick-add-btn gestao-rf-quick-add-btn--no nodrag nopan"
            title="Criar e conectar etapa para o ramo Não"
            onClick={(e) => {
              e.stopPropagation();
              onQuickAddConnectedStep(step.id, 'no');
            }}
          >
            <Plus size={11} aria-hidden="true" />
            <span>Não</span>
          </button>
        </div>
      );
    }

    return (
      <button
        type="button"
        className={`gestao-rf-quick-add-btn gestao-rf-quick-add-btn--default nodrag nopan ${
          isHorizontal ? 'is-horizontal' : 'is-vertical'
        }`}
        title="Criar e conectar próxima etapa"
        onClick={(e) => {
          e.stopPropagation();
          onQuickAddConnectedStep(step.id, 'default');
        }}
      >
        <Plus size={11} aria-hidden="true" />
        <span>Próximo</span>
      </button>
    );
  };

  return (
    <div
      className={nodeClasses}
      data-rf-step-id={step.id}
    >
      {/* Target Handle (todos exceto Início) */}
      {step.type !== 'inicio' && (
        <Handle
          type="target"
          position={resolvedTargetPos}
          isConnectable={editable}
          className="gestao-rf-handle gestao-rf-handle--target"
        />
      )}

      {/* Silhueta Pílula (Início / Fim) */}
      {step.type === 'inicio' || step.type === 'fim' ? (
        <div className="gestao-rf-pill-body">
          <div className="gestao-rf-pill-main">
            <span className={`gestao-rf-pill-icon gestao-rf-pill-icon--${step.type}`}>
              {getPopStepIcon(step.type, 13)}
            </span>
            <span className="gestao-rf-pill-num">#{stepNumber}</span>
            <span className="gestao-rf-pill-title" title={displayTitle}>
              {displayTitle}
            </span>
          </div>
          {interactionMode === 'runbook' && (
            <div className="gestao-rf-pill-runbook">{renderRunbookButton()}</div>
          )}
        </div>
      ) : step.type === 'decisao' ? (
        /* Silhueta Decisão */
        <div className="gestao-rf-decision-body">
          <div className="gestao-rf-node-top">
            <span className="gestao-flow-step-badge gestao-flow-step-badge--decisao">
              <span className="gestao-rf-diamond" aria-hidden="true">
                ◆
              </span>
              <span>#{stepNumber}</span>
              <span>Decisão</span>
            </span>
            {renderRunbookButton()}
            {interactionMode !== 'runbook' && hasMinutes && (
              <span className="gestao-rf-meta-chip">
                <Clock size={11} aria-hidden="true" />
                {formatDurationMinutes(step.estimatedMinutes)}
              </span>
            )}
          </div>

          <h5 className="gestao-rf-node-title" title={displayTitle}>
            {displayTitle}
          </h5>

          {!compact && hasResponsible && (
            <div className="gestao-rf-node-meta">
              <span className="gestao-rf-meta-chip">
                <User size={11} aria-hidden="true" />
                <span className="gestao-rf-meta-ellipsis">{step.responsibleRole.trim()}</span>
              </span>
            </div>
          )}

          {interactionMode === 'simulate' ? (
            <div className="gestao-rf-sim-toggles nodrag nopan">
              <button
                type="button"
                className={`gestao-rf-sim-btn gestao-rf-sim-btn--yes nodrag nopan ${
                  decisionChoice === 'yes' ? 'is-chosen' : ''
                }`}
                aria-pressed={decisionChoice === 'yes'}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleSimulatorBranch?.(step.id, 'yes');
                }}
              >
                <CheckCircle2 size={11} aria-hidden="true" />
                <span>Sim</span>
              </button>
              <button
                type="button"
                className={`gestao-rf-sim-btn gestao-rf-sim-btn--no nodrag nopan ${
                  decisionChoice === 'no' ? 'is-chosen' : ''
                }`}
                aria-pressed={decisionChoice === 'no'}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleSimulatorBranch?.(step.id, 'no');
                }}
              >
                <AlertCircle size={11} aria-hidden="true" />
                <span>Não</span>
              </button>
            </div>
          ) : (
            <div className="gestao-rf-decision-ports" aria-hidden="true">
              <span className="gestao-rf-port-tag gestao-rf-port-tag--yes">Sim</span>
              <span className="gestao-rf-port-tag gestao-rf-port-tag--no">Não</span>
            </div>
          )}
        </div>
      ) : (
        /* Cartões Limpos (Ação, Espera, Alerta, Documento, Sub-POP) */
        <div className="gestao-rf-card-body">
          <div className="gestao-rf-node-top">
            <span className={`gestao-flow-step-badge gestao-flow-step-badge--${step.type}`}>
              {getPopStepIcon(step.type, 11)}
              <span>#{stepNumber}</span>
              <span>{getShortStepTypeLabel(step.type)}</span>
            </span>
            {renderRunbookButton()}
          </div>

          <h5 className="gestao-rf-node-title" title={displayTitle}>
            {displayTitle}
          </h5>

          {!compact && step.description.trim() && (
            <p className="gestao-rf-node-desc">{step.description.trim()}</p>
          )}

          {(hasResponsible || hasMinutes) && (
            <div className="gestao-rf-node-meta">
              {hasResponsible && (
                <span className="gestao-rf-meta-chip" title={step.responsibleRole.trim()}>
                  <User size={11} aria-hidden="true" />
                  <span className="gestao-rf-meta-ellipsis">{step.responsibleRole.trim()}</span>
                </span>
              )}
              {hasMinutes && (
                <span className="gestao-rf-meta-chip">
                  <Clock size={11} aria-hidden="true" />
                  {formatDurationMinutes(step.estimatedMinutes)}
                </span>
              )}
            </div>
          )}

          {step.type === 'subpop' && (
            <div className="gestao-rf-subpop-row nodrag nopan">
              {linkedPop ? (
                <button
                  type="button"
                  className="gestao-flow-subpop-link gestao-rf-subpop-pill nodrag nopan"
                  title={`${linkedPop.code} — ${linkedPop.title}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenSubPop?.(linkedPop.id);
                  }}
                >
                  <ExternalLink size={11} aria-hidden="true" />
                  <span className="gestao-rf-meta-ellipsis">
                    {linkedPop.code} — {linkedPop.title}
                  </span>
                </button>
              ) : (
                <span className="gestao-flow-subpop-warning gestao-rf-subpop-pill">
                  <AlertTriangle size={11} aria-hidden="true" />
                  <span>{subPopId ? 'POP vinculado indisponível' : 'Nenhum POP vinculado'}</span>
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* Source Handles */}
      {step.type === 'decisao' ? (
        <>
          <Handle
            type="source"
            id="yes"
            position={resolvedSourcePos}
            isConnectable={editable}
            className="gestao-rf-handle gestao-rf-handle--yes"
            style={isHorizontal ? { top: '32%' } : { left: '30%' }}
            title="Saída Sim"
          />
          <Handle
            type="source"
            id="no"
            position={resolvedSourcePos}
            isConnectable={editable}
            className="gestao-rf-handle gestao-rf-handle--no"
            style={isHorizontal ? { top: '68%' } : { left: '70%' }}
            title="Saída Não"
          />
        </>
      ) : step.type !== 'fim' ? (
        <Handle
          type="source"
          id="default"
          position={resolvedSourcePos}
          isConnectable={editable}
          className="gestao-rf-handle gestao-rf-handle--default"
        />
      ) : null}

      {renderQuickAddActions()}
    </div>
  );
};

export const PopStepNode = React.memo(PopStepNodeBase);
PopStepNode.displayName = 'PopStepNode';

const PopSwimlaneBandNodeBase: React.FC<NodeProps<PopSwimlaneReactFlowNode>> = ({ data }) => {
  const { roleLabel, stepCount, totalMinutes } = data;

  return (
    <div className="gestao-rf-swimlane-band" aria-hidden="true">
      <div className="gestao-rf-swimlane-header">
        <span className="gestao-rf-swimlane-title">
          <User size={14} aria-hidden="true" />
          <span className="gestao-rf-meta-ellipsis">{roleLabel}</span>
        </span>
        <span className="gestao-rf-swimlane-stats">
          {stepCount} {stepCount === 1 ? 'etapa' : 'etapas'}
          {totalMinutes > 0 ? ` · ${formatDurationMinutes(totalMinutes)}` : ''}
        </span>
      </div>
      <div className="gestao-rf-swimlane-body" />
    </div>
  );
};

export const PopSwimlaneBandNode = React.memo(PopSwimlaneBandNodeBase);
PopSwimlaneBandNode.displayName = 'PopSwimlaneBandNode';
