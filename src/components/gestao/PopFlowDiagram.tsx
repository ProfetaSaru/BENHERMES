import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Clock,
  Columns3,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  LayoutGrid,
  ListChecks,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  PlayCircle,
  Plus,
  Printer,
  RotateCcw,
  Sparkles,
  User,
  Workflow,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  Background,
  BackgroundVariant,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  useViewport,
  type Connection,
  type Edge,
  type Node,
  type NodeTypes,
  type OnNodeDrag,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  POP_STEP_TYPE_LABELS,
  type GestaoPop,
  type PopStep,
  type PopStepType,
} from '../../types/gestao';
import { formatDurationMinutes } from '../../utils/gestao';
import {
  buildPopFlowGraph,
  simulatePopFlowPath,
  type PopFlowEdge,
  type PopFlowGraph,
} from '../../utils/popFlowGraph';
import {
  POP_FLOW_GRID_SIZE,
  computePopFlowLayout,
  mergeReactFlowEdges,
  mergeReactFlowNodesPreservingMeasured,
  snapToFlowGrid,
  toReactFlowElements,
  type PopFlowEdgeData,
  type PopFlowInteractionMode,
  type PopFlowLayoutMode,
  type PopFlowLayoutResult,
} from '../../utils/popFlowLayout';
import {
  buildPopFlow2dSvg,
  buildPopFlowMermaid,
  downloadPopFlowPng,
  downloadPopFlowSvg,
  type PopFlowExportTheme,
} from '../../utils/popFlowExport';
import {
  getDefaultPopStepTitle,
  getPopStepIcon,
  PopFlowNodeActionsContext,
  PopStepNode,
  PopSwimlaneBandNode,
  type PopFlowNodeActions,
} from './PopFlowNode';
import { PopFlowInspector } from './PopFlowInspector';

export type { PopFlowLayoutMode, PopFlowInteractionMode };

export interface PopFlowDiagramProps {
  steps: PopStep[];
  title?: string;
  availablePops?: Pick<GestaoPop, 'id' | 'code' | 'title'>[];
  selectedStepId?: string | null;
  onSelectStep?: (stepId: string) => void;
  onDeselectStep?: () => void;
  onInsertStepBetween?: (afterStepIndex: number) => void;
  onOpenSubPop?: (subPopId: string) => void;
  onNotify?: (message: string, type?: 'success' | 'error' | 'info') => void;
  initialLayout?: PopFlowLayoutMode;
  initialCompact?: boolean;
  initialMode?: PopFlowInteractionMode;
  mode?: PopFlowInteractionMode;
  onModeChange?: (mode: PopFlowInteractionMode) => void;
  canEdit?: boolean;
  editable?: boolean;
  isFullscreen?: boolean;
  onFullscreenChange?: (open: boolean) => void;
  headerActions?: React.ReactNode;
  onConnectSteps?: (params: {
    sourceId: string;
    targetId: string;
    branch: 'default' | 'yes' | 'no';
  }) => void;
  onDeleteEdge?: (params: {
    sourceId: string;
    branch: 'default' | 'yes' | 'no';
  }) => void;
  onQuickAddConnectedStep?: (
    sourceId: string,
    branch: 'default' | 'yes' | 'no'
  ) => void;
  onStepPositionChange?: (
    stepId: string,
    position: { x: number; y: number }
  ) => void;
  onAutoOrganize?: () => void;
  renderCustomInspector?: (ctx: {
    step: PopStep;
    stepIndex: number;
    graph: PopFlowGraph;
    onClose: () => void;
  }) => React.ReactNode;
  renderStudioSidebar?: (ctx: {
    selectedStep: PopStep | null;
    selectedStepIndex: number;
    graph: PopFlowGraph;
    onCloseSelection: () => void;
    onFocusStep: (stepId: string) => void;
  }) => React.ReactNode;
}

const nodeTypes: NodeTypes = {
  popStep: PopStepNode,
  swimlaneBand: PopSwimlaneBandNode,
};

const SNAP_GRID: [number, number] = [POP_FLOW_GRID_SIZE, POP_FLOW_GRID_SIZE];
const DELETE_KEY_CODES: string[] = ['Backspace', 'Delete'];
const FIT_VIEW_OPTIONS = { padding: 0.16, maxZoom: 1.15 };
const PRO_OPTIONS = { hideAttribution: true };

const PopFlowZoomReadout: React.FC = React.memo(() => {
  const { zoom } = useViewport();
  return <span>{Math.round(zoom * 100)}%</span>;
});
PopFlowZoomReadout.displayName = 'PopFlowZoomReadout';

function getActiveTheme(): PopFlowExportTheme {
  if (typeof document !== 'undefined') {
    return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
  }
  return 'light';
}

function sanitizeFilename(raw: string): string {
  const cleaned = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'fluxograma-pop';
}

function formatEdgeBadgeText(edge: PopFlowEdge): string {
  const targetNum = edge.targetIndex + 1;
  if (edge.branch === 'yes') {
    return `Sim → #${targetNum}`;
  }
  if (edge.branch === 'no') {
    return `Não → #${targetNum}`;
  }
  if (edge.kind === 'loop') {
    return `Retorno ↺ #${targetNum}`;
  }
  return `Salto → #${targetNum}`;
}

function getMiniMapNodeColor(node: Node): string {
  if (node.type === 'swimlaneBand') return 'transparent';
  const stepType = (node.data as { step?: { type?: PopStepType } } | undefined)?.step?.type;
  switch (stepType) {
    case 'inicio':
      return '#10b981';
    case 'decisao':
      return '#f59e0b';
    case 'espera':
      return '#7c3aed';
    case 'alerta':
      return '#ef4444';
    case 'documento':
      return '#0891b2';
    case 'subpop':
      return '#4f46e5';
    case 'fim':
      return '#eab308';
    case 'acao':
    default:
      return '#3b82f6';
  }
}

interface PopFlowCanvasInnerProps {
  nodes: Node[];
  edges: Edge<PopFlowEdgeData>[];
  layout: PopFlowLayoutMode;
  compact: boolean;
  editable: boolean;
  isFullscreen: boolean;
  showMiniMap: boolean;
  autoOrganizeTick: number;
  nodeActions: PopFlowNodeActions;
  onToggleCompact: () => void;
  onToggleMiniMap: () => void;
  onToggleFullscreen: () => void;
  onSelectStep: (stepId: string) => void;
  onClearSelection: () => void;
  onConnectSteps?: PopFlowDiagramProps['onConnectSteps'];
  onDeleteEdge?: PopFlowDiagramProps['onDeleteEdge'];
  onStepPositionChange?: PopFlowDiagramProps['onStepPositionChange'];
  onFocusNodeRef: React.MutableRefObject<((stepId: string) => void) | null>;
}

const PopFlowCanvasInner: React.FC<PopFlowCanvasInnerProps> = React.memo(({
  nodes: computedNodes,
  edges: computedEdges,
  layout,
  compact,
  editable,
  isFullscreen,
  showMiniMap,
  autoOrganizeTick,
  nodeActions,
  onToggleCompact,
  onToggleMiniMap,
  onToggleFullscreen,
  onSelectStep,
  onClearSelection,
  onConnectSteps,
  onDeleteEdge,
  onStepPositionChange,
  onFocusNodeRef,
}) => {
  const [rfNodes, setRfNodes, handleNodesChange] = useNodesState<Node>(computedNodes);
  const [rfEdges, setRfEdges, handleEdgesChange] =
    useEdgesState<Edge<PopFlowEdgeData>>(computedEdges);

  const handleBeforeDelete = useCallback(
    async ({ edges }: { nodes: Node[]; edges: Edge<PopFlowEdgeData>[] }) => ({
      nodes: [],
      edges,
    }),
    []
  );

  const reactFlow = useReactFlow();
  const reactFlowRef = useRef(reactFlow);
  reactFlowRef.current = reactFlow;

  useEffect(() => {
    setRfNodes((prev) => mergeReactFlowNodesPreservingMeasured(prev, computedNodes));
  }, [computedNodes, setRfNodes]);

  useEffect(() => {
    setRfEdges((prev) => mergeReactFlowEdges(prev, computedEdges));
  }, [computedEdges, setRfEdges]);

  const didMountRef = useRef(false);
  useEffect(() => {
    if (!didMountRef.current) {
      didMountRef.current = true;
      return;
    }
    const timer = window.setTimeout(() => {
      void reactFlowRef.current.fitView({ padding: 0.16, duration: 240, maxZoom: 1.15 });
    }, 30);
    return () => window.clearTimeout(timer);
  }, [layout, autoOrganizeTick]);

  useEffect(() => {
    onFocusNodeRef.current = (stepId: string) => {
      void reactFlowRef.current.fitView({
        nodes: [{ id: stepId }],
        padding: 0.45,
        duration: 280,
        maxZoom: 1.15,
      });
    };
    return () => {
      onFocusNodeRef.current = null;
    };
  }, [onFocusNodeRef]);

  const handleNodeClick = useCallback(
    (_event: React.MouseEvent, node: Node) => {
      if (node.type === 'popStep') {
        onSelectStep(node.id);
      }
    },
    [onSelectStep]
  );

  const handleConnect = useCallback(
    (connection: Connection) => {
      if (!editable || !connection.source || !connection.target) return;
      if (connection.source === connection.target) return;
      const branch: 'default' | 'yes' | 'no' =
        connection.sourceHandle === 'yes'
          ? 'yes'
          : connection.sourceHandle === 'no'
            ? 'no'
            : 'default';
      onConnectSteps?.({
        sourceId: connection.source,
        targetId: connection.target,
        branch,
      });
    },
    [editable, onConnectSteps]
  );

  const handleEdgesDelete = useCallback(
    (deletedEdges: Edge<PopFlowEdgeData>[]) => {
      if (!editable || !onDeleteEdge) return;
      for (const edge of deletedEdges) {
        if (edge.data?.sourceId) {
          onDeleteEdge({
            sourceId: edge.data.sourceId,
            branch: edge.data.branch ?? 'default',
          });
        }
      }
    },
    [editable, onDeleteEdge]
  );

  const handleNodeDragStop: OnNodeDrag<Node> = useCallback(
    (_event, node) => {
      if (!editable || node.type !== 'popStep') return;
      onStepPositionChange?.(node.id, {
        x: snapToFlowGrid(node.position.x),
        y: snapToFlowGrid(node.position.y),
      });
    },
    [editable, onStepPositionChange]
  );

  const isValidConnection = useCallback((connection: Edge | Connection) => {
    return Boolean(
      connection.source &&
        connection.target &&
        connection.source !== connection.target
    );
  }, []);

  return (
    <PopFlowNodeActionsContext.Provider value={nodeActions}>
      <div className="gestao-flow-canvas-viewport">
        <ReactFlow
          nodes={rfNodes}
          edges={rfEdges}
          nodeTypes={nodeTypes}
          onNodesChange={handleNodesChange}
          onEdgesChange={handleEdgesChange}
          onBeforeDelete={handleBeforeDelete}
          onConnect={handleConnect}
          onEdgesDelete={handleEdgesDelete}
          onNodeDragStop={handleNodeDragStop}
          onNodeClick={handleNodeClick}
          onPaneClick={onClearSelection}
          isValidConnection={isValidConnection}
          nodesDraggable={editable && layout !== 'swimlanes'}
          nodesConnectable={editable}
          elementsSelectable
          snapToGrid
          snapGrid={SNAP_GRID}
          deleteKeyCode={editable ? DELETE_KEY_CODES : null}
          fitView
          fitViewOptions={FIT_VIEW_OPTIONS}
          minZoom={0.25}
          maxZoom={2}
          proOptions={PRO_OPTIONS}
        >
          <Background variant={BackgroundVariant.Dots} gap={POP_FLOW_GRID_SIZE} size={1.25} />
          {showMiniMap && (
            <MiniMap
              position="bottom-left"
              pannable
              zoomable
              nodeColor={getMiniMapNodeColor}
              nodeStrokeWidth={2}
              className="gestao-flow-minimap"
            />
          )}
        </ReactFlow>

        {/* Floating bottom-right controls */}
        <div
          className="gestao-flow-floating-bar"
          role="toolbar"
          aria-label="Controles do canvas"
        >
          <div className="gestao-flow-floating-group" role="group" aria-label="Zoom">
            <button
              type="button"
              className="gestao-flow-floating-btn"
              onClick={() => void reactFlowRef.current.zoomOut({ duration: 150 })}
              aria-label="Diminuir zoom"
              title="Diminuir zoom"
            >
              <ZoomOut size={14} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="gestao-flow-floating-btn gestao-flow-floating-btn--pct"
              onClick={() => void reactFlowRef.current.zoomTo(1, { duration: 150 })}
              aria-label="Restaurar zoom para 100%"
              title="Restaurar 100%"
            >
              <PopFlowZoomReadout />
            </button>
            <button
              type="button"
              className="gestao-flow-floating-btn"
              onClick={() => void reactFlowRef.current.zoomIn({ duration: 150 })}
              aria-label="Aumentar zoom"
              title="Aumentar zoom"
            >
              <ZoomIn size={14} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="gestao-flow-floating-btn"
              onClick={() =>
                void reactFlowRef.current.fitView({ padding: 0.16, duration: 220, maxZoom: 1.15 })
              }
              title="Ajustar diagrama à tela"
            >
              <LayoutGrid size={13} aria-hidden="true" />
              <span>Ajustar</span>
            </button>
          </div>

          <span className="gestao-flow-floating-divider" aria-hidden="true" />

          <div className="gestao-flow-floating-group">
            <button
              type="button"
              className={`gestao-flow-floating-btn ${showMiniMap ? 'is-active' : ''}`}
              onClick={onToggleMiniMap}
              aria-pressed={showMiniMap}
              title="Mostrar ou ocultar minimapa"
            >
              <MapIcon size={13} aria-hidden="true" />
              <span>Minimapa</span>
            </button>
            <button
              type="button"
              className={`gestao-flow-floating-btn ${compact ? 'is-active' : ''}`}
              onClick={onToggleCompact}
              aria-pressed={compact}
              title="Alternar entre modo compacto e detalhado"
            >
              <span>{compact ? 'Detalhado' : 'Compacto'}</span>
            </button>
            <button
              type="button"
              className={`gestao-flow-floating-btn ${isFullscreen ? 'is-active' : ''}`}
              onClick={onToggleFullscreen}
              aria-pressed={isFullscreen}
              title={isFullscreen ? 'Sair da tela cheia (Esc)' : 'Expandir para tela cheia'}
            >
              {isFullscreen ? (
                <>
                  <Minimize2 size={13} aria-hidden="true" />
                  <span>Sair</span>
                </>
              ) : (
                <>
                  <Maximize2 size={13} aria-hidden="true" />
                  <span>Tela Cheia</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </PopFlowNodeActionsContext.Provider>
  );
});
PopFlowCanvasInner.displayName = 'PopFlowCanvasInner';

export const PopFlowDiagram: React.FC<PopFlowDiagramProps> = ({
  steps,
  title,
  availablePops,
  selectedStepId,
  onSelectStep,
  onDeselectStep,
  onInsertStepBetween,
  onOpenSubPop,
  onNotify,
  initialLayout = 'vertical',
  initialCompact = false,
  initialMode = 'view',
  mode: controlledMode,
  onModeChange,
  canEdit = false,
  editable = false,
  isFullscreen: controlledFullscreen,
  onFullscreenChange,
  headerActions,
  onConnectSteps,
  onDeleteEdge,
  onQuickAddConnectedStep,
  onStepPositionChange,
  onAutoOrganize,
  renderCustomInspector,
  renderStudioSidebar,
}) => {
  const isServer = typeof window === 'undefined';

  const [layout, setLayout] = useState<PopFlowLayoutMode>(initialLayout);
  const [compact, setCompact] = useState<boolean>(initialCompact);
  const [internalMode, setInternalMode] = useState<PopFlowInteractionMode>(initialMode);
  const [internalFullscreen, setInternalFullscreen] = useState<boolean>(false);
  const [issuesOpen, setIssuesOpen] = useState<boolean>(false);
  const [showMiniMap, setShowMiniMap] = useState<boolean>(false);
  const [exportMenuOpen, setExportMenuOpen] = useState<boolean>(false);
  const [internalSelectedId, setInternalSelectedId] = useState<string | null>(null);
  const [decisionChoices, setDecisionChoices] = useState<Record<string, 'yes' | 'no'>>({});
  const [completedStepIds, setCompletedStepIds] = useState<Record<string, boolean>>({});
  const [ignoreSavedPositions, setIgnoreSavedPositions] = useState<boolean>(false);
  const [autoOrganizeTick, setAutoOrganizeTick] = useState<number>(0);

  const mode = controlledMode ?? internalMode;
  const isFullscreen =
    controlledFullscreen !== undefined ? controlledFullscreen : internalFullscreen;
  const effectiveEditable = editable || mode === 'edit';
  const showEditModeButton = Boolean(canEdit || editable || mode === 'edit');

  const handleModeChange = useCallback(
    (nextMode: PopFlowInteractionMode) => {
      if (controlledMode === undefined) {
        setInternalMode(nextMode);
      }
      onModeChange?.(nextMode);
    },
    [controlledMode, onModeChange]
  );

  const handleFullscreenChange = useCallback(
    (nextOpen: boolean) => {
      if (controlledFullscreen === undefined) {
        setInternalFullscreen(nextOpen);
      }
      onFullscreenChange?.(nextOpen);
    },
    [controlledFullscreen, onFullscreenChange]
  );

  const exportDropdownRef = useRef<HTMLDivElement | null>(null);
  const focusNodeRef = useRef<((stepId: string) => void) | null>(null);

  const availablePopMap = useMemo(() => {
    const map = new Map<string, Pick<GestaoPop, 'id' | 'code' | 'title'>>();
    if (availablePops) {
      for (const p of availablePops) {
        map.set(p.id, p);
      }
    }
    return map;
  }, [availablePops]);

  const availablePopIds = useMemo(
    () => (availablePops ? availablePops.map((p) => p.id) : undefined),
    [availablePops]
  );

  const graph = useMemo(
    () => buildPopFlowGraph(steps, availablePopIds),
    [steps, availablePopIds]
  );

  const totalSteps = graph.orderedSteps.length;
  const decisionCount = useMemo(
    () => graph.orderedSteps.filter((s) => s.type === 'decisao').length,
    [graph.orderedSteps]
  );

  const durationLabel =
    graph.durationBounds.totalAllStepsMinutes > 0
      ? formatDurationMinutes(graph.durationBounds.totalAllStepsMinutes)
      : 'Não estimado';

  const simulation = useMemo(() => {
    if (mode !== 'simulate') return null;
    return simulatePopFlowPath(graph, decisionChoices);
  }, [graph, decisionChoices, mode]);

  const visitedStepSet = useMemo(
    () => new Set(simulation?.visitedStepIds ?? []),
    [simulation]
  );

  const runbookStats = useMemo(() => {
    const doneCount = graph.orderedSteps.filter((s) => completedStepIds[s.id]).length;
    const firstIncomplete = graph.orderedSteps.find((s) => !completedStepIds[s.id]);
    const percent = totalSteps > 0 ? Math.round((doneCount / totalSteps) * 100) : 0;
    return {
      doneCount,
      percent,
      currentStepId: firstIncomplete?.id ?? null,
    };
  }, [graph.orderedSteps, completedStepIds, totalSteps]);

  const completedIdList = useMemo(
    () => Object.keys(completedStepIds).filter((id) => completedStepIds[id]),
    [completedStepIds]
  );

  const effectiveSelectedId =
    selectedStepId !== undefined ? selectedStepId : internalSelectedId;

  const selectedStepIndex = useMemo(() => {
    if (!effectiveSelectedId) return -1;
    return graph.stepIndexById.get(effectiveSelectedId) ?? -1;
  }, [effectiveSelectedId, graph.stepIndexById]);

  const selectedStep =
    selectedStepIndex >= 0 ? graph.orderedSteps[selectedStepIndex] ?? null : null;

  // Reset ignoreSavedPositions when steps change via drag or edit
  useEffect(() => {
    setIgnoreSavedPositions(false);
  }, [steps]);

  const layoutResult: PopFlowLayoutResult = useMemo(
    () =>
      computePopFlowLayout(graph, layout, {
        compact,
        ignoreSavedPositions,
      }),
    [graph, layout, compact, ignoreSavedPositions]
  );

  const rfElements = useMemo(
    () =>
      toReactFlowElements({
        graph,
        layout: layoutResult,
        mode,
        compact,
        editable: effectiveEditable,
        selectedStepId: effectiveSelectedId,
        availablePopMap,
        simulation,
        completedStepIds: completedIdList,
        currentRunbookStepId: runbookStats.currentStepId,
      }),
    [
      graph,
      layoutResult,
      mode,
      compact,
      effectiveEditable,
      effectiveSelectedId,
      availablePopMap,
      simulation,
      completedIdList,
      runbookStats.currentStepId,
    ]
  );

  // Escape closes fullscreen & export menu
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!isFullscreen && !exportMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (exportMenuOpen) {
          setExportMenuOpen(false);
        } else if (isFullscreen) {
          handleFullscreenChange(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullscreen, exportMenuOpen, handleFullscreenChange]);

  // Outside click closes Export dropdown
  useEffect(() => {
    if (typeof document === 'undefined' || !exportMenuOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (
        exportDropdownRef.current &&
        !exportDropdownRef.current.contains(e.target as globalThis.Node)
      ) {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [exportMenuOpen]);

  const handleSelectStep = useCallback(
    (stepId: string) => {
      setInternalSelectedId(stepId);
      onSelectStep?.(stepId);
    },
    [onSelectStep]
  );

  const handleClearSelection = useCallback(() => {
    setExportMenuOpen(false);
    setInternalSelectedId(null);
    onDeselectStep?.();
  }, [onDeselectStep]);

  const handleToggleSimulatorBranch = useCallback(
    (stepId: string, branch: 'yes' | 'no') => {
      setDecisionChoices((prev) => ({ ...prev, [stepId]: branch }));
    },
    []
  );

  const handleToggleRunbookDone = useCallback((stepId: string) => {
    setCompletedStepIds((prev) => ({
      ...prev,
      [stepId]: !prev[stepId],
    }));
  }, []);

  const handleIssueClick = (stepId?: string) => {
    if (!stepId) return;
    handleSelectStep(stepId);
    focusNodeRef.current?.(stepId);
  };

  const handleInspectorSelectStep = useCallback(
    (stepId: string) => {
      handleSelectStep(stepId);
      focusNodeRef.current?.(stepId);
    },
    [handleSelectStep]
  );

  const handleAutoOrganizeClick = () => {
    if (onAutoOrganize) {
      onAutoOrganize();
    } else {
      setIgnoreSavedPositions(true);
      onNotify?.('Fluxo reorganizado automaticamente!', 'info');
    }
    setAutoOrganizeTick((t) => t + 1);
  };

  const handleCopyMermaid = async () => {
    setExportMenuOpen(false);
    const mermaid = buildPopFlowMermaid(steps, {
      direction: layout === 'horizontal' ? 'LR' : 'TD',
      title,
    });
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(mermaid);
        onNotify?.('Código Mermaid copiado para a área de transferência!', 'success');
      } else {
        onNotify?.('Área de transferência indisponível neste navegador.', 'error');
      }
    } catch {
      onNotify?.('Não foi possível copiar o código Mermaid.', 'error');
    }
  };

  const handleExportSvg = () => {
    setExportMenuOpen(false);
    if (typeof document === 'undefined') return;
    try {
      const theme = getActiveTheme();
      const svgEl = buildPopFlow2dSvg(document, graph, layoutResult, {
        title,
        compact,
        theme,
        availablePopMap,
      });
      downloadPopFlowSvg(svgEl, sanitizeFilename(title || 'fluxograma-pop'), theme);
      onNotify?.('Fluxograma exportado em SVG!', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao exportar SVG.';
      onNotify?.(msg, 'error');
    }
  };

  const handleExportPng = async () => {
    setExportMenuOpen(false);
    if (typeof document === 'undefined') return;
    try {
      const theme = getActiveTheme();
      const svgEl = buildPopFlow2dSvg(document, graph, layoutResult, {
        title,
        compact,
        theme,
        availablePopMap,
      });
      await downloadPopFlowPng(svgEl, sanitizeFilename(title || 'fluxograma-pop'), theme, 2);
      onNotify?.('Fluxograma exportado em PNG!', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao exportar PNG.';
      onNotify?.(msg, 'error');
    }
  };

  const handlePrint = () => {
    setExportMenuOpen(false);
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  };

  const handleToggleCompact = useCallback(() => setCompact((c) => !c), []);
  const handleToggleMiniMap = useCallback(() => setShowMiniMap((m) => !m), []);
  const handleToggleFullscreen = useCallback(
    () => handleFullscreenChange(!isFullscreen),
    [handleFullscreenChange, isFullscreen]
  );

  const nodeActions: PopFlowNodeActions = useMemo(
    () => ({
      onSelectStep: handleSelectStep,
      onToggleSimulatorBranch: handleToggleSimulatorBranch,
      onToggleRunbookDone: handleToggleRunbookDone,
      onOpenSubPop,
      onQuickAddConnectedStep,
      decisionChoices,
    }),
    [
      handleSelectStep,
      handleToggleSimulatorBranch,
      handleToggleRunbookDone,
      onOpenSubPop,
      onQuickAddConnectedStep,
      decisionChoices,
    ]
  );

  const showValidationList =
    graph.issues.length > 0 && (isServer || issuesOpen);

  // SSR Fallback helpers for crisp static HTML output without window/ResizeObserver
  const renderSsrStepCard = (step: PopStep, stepIndex: number) => {
    const stepNumber = stepIndex + 1;
    const isSelected = effectiveSelectedId === step.id;
    const isSimActive = mode === 'simulate' && visitedStepSet.has(step.id);
    const isSimDimmed = mode === 'simulate' && !visitedStepSet.has(step.id);
    const isRunbookDone = mode === 'runbook' && Boolean(completedStepIds[step.id]);
    const isRunbookCurrent =
      mode === 'runbook' && !isRunbookDone && runbookStats.currentStepId === step.id;

    const yesText = step.conditionYesLabel?.trim() || 'Avança para a próxima etapa';
    const noText = step.conditionNoLabel?.trim() || 'Revisar / Escalar';
    const currentDecisionChoice = decisionChoices[step.id] ?? 'yes';
    const outEdges = graph.outgoingByStepId.get(step.id) ?? [];
    const yesEdge = outEdges.find((e) => e.branch === 'yes');
    const noEdge = outEdges.find((e) => e.branch === 'no');
    const subPopId = step.subPopId?.trim() || '';
    const linkedPop = subPopId ? availablePopMap.get(subPopId) : undefined;

    const nodeClasses = [
      'gestao-flow-node',
      `gestao-flow-node--${step.type}`,
      compact ? 'is-compact' : '',
      isSelected ? 'is-selected' : '',
      isSimActive ? 'is-active-path' : '',
      isSimDimmed ? 'is-dimmed' : '',
      isRunbookDone ? 'is-runbook-done' : '',
      isRunbookCurrent ? 'is-runbook-current' : '',
    ]
      .filter(Boolean)
      .join(' ');

    return (
      <div
        key={step.id}
        data-flow-node-id={step.id}
        className={nodeClasses}
        role={onSelectStep ? 'button' : undefined}
        tabIndex={onSelectStep ? 0 : undefined}
      >
        <div className="gestao-flow-node-top">
          <span className={`gestao-flow-step-badge gestao-flow-step-badge--${step.type}`}>
            {getPopStepIcon(step.type, 12)}
            <span>#{stepNumber}</span>
            <span>{POP_STEP_TYPE_LABELS[step.type]}</span>
          </span>
          {(step.responsibleRole.trim() ||
            (typeof step.estimatedMinutes === 'number' && step.estimatedMinutes > 0)) && (
            <div className="gestao-flow-node-meta">
              {step.responsibleRole.trim() && (
                <span className="gestao-flow-meta-chip">
                  <User size={12} aria-hidden="true" />
                  {step.responsibleRole.trim()}
                </span>
              )}
              {typeof step.estimatedMinutes === 'number' && step.estimatedMinutes > 0 && (
                <span className="gestao-flow-meta-chip">
                  <Clock size={12} aria-hidden="true" />
                  {formatDurationMinutes(step.estimatedMinutes)}
                </span>
              )}
            </div>
          )}
          {mode === 'runbook' && (
            <button
              type="button"
              className={`gestao-flow-runbook-toggle ${isRunbookDone ? 'is-done' : ''}`}
              aria-pressed={isRunbookDone}
            >
              {isRunbookDone ? (
                <>
                  <CheckCircle2 size={14} aria-hidden="true" />
                  <span>Concluída</span>
                </>
              ) : (
                <>
                  <Circle size={14} aria-hidden="true" />
                  <span>Concluir</span>
                </>
              )}
            </button>
          )}
        </div>

        <h5 className="gestao-flow-node-title">
          {getDefaultPopStepTitle(step, stepNumber)}
        </h5>

        {!compact && step.description.trim() && (
          <p className="gestao-flow-node-desc">{step.description.trim()}</p>
        )}

        {step.type === 'subpop' &&
          (linkedPop ? (
            <button type="button" className="gestao-flow-subpop-link">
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
          ))}

        {step.type === 'decisao' && (
          <div className="gestao-flow-branches">
            {mode === 'simulate' ? (
              <>
                <button
                  type="button"
                  className={`gestao-flow-branch gestao-flow-branch--yes gestao-flow-branch-btn ${
                    currentDecisionChoice === 'yes' ? 'is-chosen' : ''
                  }`}
                  aria-pressed={currentDecisionChoice === 'yes'}
                >
                  <CheckCircle2 size={14} aria-hidden="true" />
                  <span>
                    <strong>Sim:</strong> {yesText}
                    {yesEdge ? ` (→ #${yesEdge.targetIndex + 1})` : ''}
                  </span>
                </button>
                <button
                  type="button"
                  className={`gestao-flow-branch gestao-flow-branch--no gestao-flow-branch-btn ${
                    currentDecisionChoice === 'no' ? 'is-chosen' : ''
                  }`}
                  aria-pressed={currentDecisionChoice === 'no'}
                >
                  <AlertCircle size={14} aria-hidden="true" />
                  <span>
                    <strong>Não:</strong> {noText}
                    {noEdge ? ` (→ #${noEdge.targetIndex + 1})` : ''}
                  </span>
                </button>
              </>
            ) : (
              <>
                <div className="gestao-flow-branch gestao-flow-branch--yes">
                  <CheckCircle2 size={14} aria-hidden="true" />
                  <span>
                    <strong>Sim:</strong> {yesText}
                    {yesEdge ? ` (→ #${yesEdge.targetIndex + 1})` : ''}
                  </span>
                </div>
                <div className="gestao-flow-branch gestao-flow-branch--no">
                  <AlertCircle size={14} aria-hidden="true" />
                  <span>
                    <strong>Não:</strong> {noText}
                    {noEdge ? ` (→ #${noEdge.targetIndex + 1})` : ''}
                  </span>
                </div>
              </>
            )}
          </div>
        )}

        {outEdges.length > 0 && (
          <div className="gestao-flow-node-targets">
            {outEdges
              .filter((e) => e.kind !== 'sequential' || (step.type === 'decisao' && e.isExplicit))
              .map((edge) => (
                <span
                  key={edge.id}
                  className={`gestao-flow-target-chip gestao-flow-target-chip--${edge.kind} gestao-flow-target-chip--branch-${edge.branch}`}
                >
                  {formatEdgeBadgeText(edge)}
                </span>
              ))}
          </div>
        )}
      </div>
    );
  };

  const renderSidebar = () => {
    if (renderStudioSidebar) {
      const studioPanel = renderStudioSidebar({
        selectedStep,
        selectedStepIndex,
        graph,
        onCloseSelection: handleClearSelection,
        onFocusStep: handleInspectorSelectStep,
      });
      if (studioPanel) return studioPanel;
    }
    if (!selectedStep || selectedStepIndex < 0) return null;
    if (renderCustomInspector) {
      return renderCustomInspector({
        step: selectedStep,
        stepIndex: selectedStepIndex,
        graph,
        onClose: handleClearSelection,
      });
    }
    return (
      <PopFlowInspector
        step={selectedStep}
        stepIndex={selectedStepIndex}
        allSteps={graph.orderedSteps}
        graph={graph}
        availablePops={availablePops}
        mode={mode}
        editable={false}
        decisionChoice={decisionChoices[selectedStep.id] ?? 'yes'}
        isRunbookDone={Boolean(completedStepIds[selectedStep.id])}
        onClose={handleClearSelection}
        onSelectStep={handleInspectorSelectStep}
        onOpenSubPop={onOpenSubPop}
        onToggleSimulatorBranch={handleToggleSimulatorBranch}
        onToggleRunbookDone={handleToggleRunbookDone}
      />
    );
  };

  const sidebarNode = renderSidebar();

  return (
    <section
      className={`gestao-flow-diagram ${isFullscreen ? 'is-fullscreen' : ''}`}
      aria-label={title ? `Diagrama de fluxo: ${title}` : 'Diagrama visual de fluxo'}
    >
      <header className="gestao-flow-header">
        <div className="gestao-flow-title-group">
          <span className="gestao-flow-title-icon" aria-hidden="true">
            <Workflow size={18} />
          </span>
          <div>
            <h4 className="gestao-flow-title">{title || 'Diagrama Visual de Fluxo'}</h4>
            <p className="gestao-flow-subtitle">
              {effectiveEditable
                ? 'Cards presos ao grid — arraste, puxe conexões e crie ou edite etapas pela aba à direita'
                : 'Fluxograma interativo — clique em uma etapa para abrir os detalhes'}
            </p>
          </div>
        </div>

        <div className="gestao-flow-header-right">
          <div className="gestao-flow-metrics" aria-label="Métricas do fluxo">
            <span className="gestao-flow-metric">
              <strong>{totalSteps}</strong> {totalSteps === 1 ? 'passo' : 'passos'}
            </span>
            <span className="gestao-flow-metric">
              <strong>{decisionCount}</strong>{' '}
              {decisionCount === 1 ? 'decisão' : 'decisões'}
            </span>
            <span className="gestao-flow-metric">
              <Clock size={13} aria-hidden="true" />
              <strong>{durationLabel}</strong>
            </span>
          </div>
          {headerActions && <div className="gestao-flow-header-actions">{headerActions}</div>}
        </div>
      </header>

      {/* Clean Top Toolbar */}
      <div className="gestao-flow-toolbar" role="toolbar" aria-label="Controles do fluxograma">
        {/* Group 1: Mode */}
        <div className="gestao-flow-toolbar-group" role="group" aria-label="Modo de interação">
          <button
            type="button"
            className={`gestao-flow-tool-btn ${mode === 'view' ? 'is-active' : ''}`}
            onClick={() => handleModeChange('view')}
            aria-pressed={mode === 'view'}
          >
            <Eye size={13} aria-hidden="true" />
            <span>Visualizar</span>
          </button>
          <button
            type="button"
            className={`gestao-flow-tool-btn ${mode === 'simulate' ? 'is-active' : ''}`}
            onClick={() => handleModeChange('simulate')}
            aria-pressed={mode === 'simulate'}
          >
            <PlayCircle size={13} aria-hidden="true" />
            <span>Simular</span>
          </button>
          <button
            type="button"
            className={`gestao-flow-tool-btn ${mode === 'runbook' ? 'is-active' : ''}`}
            onClick={() => handleModeChange('runbook')}
            aria-pressed={mode === 'runbook'}
          >
            <ListChecks size={13} aria-hidden="true" />
            <span>Executar</span>
          </button>
          {showEditModeButton && (
            <button
              type="button"
              className={`gestao-flow-tool-btn gestao-flow-edit-mode-btn ${
                mode === 'edit' ? 'is-active' : ''
              }`}
              onClick={() => handleModeChange('edit')}
              aria-pressed={mode === 'edit'}
            >
              <Edit3 size={13} aria-hidden="true" />
              <span>Editar</span>
            </button>
          )}
        </div>

        {/* Group 2: Layout + Auto-organizar */}
        <div className="gestao-flow-toolbar-group" role="group" aria-label="Layout do diagrama">
          <button
            type="button"
            className={`gestao-flow-tool-btn ${layout === 'vertical' ? 'is-active' : ''}`}
            onClick={() => setLayout('vertical')}
            aria-pressed={layout === 'vertical'}
          >
            <ArrowDown size={13} aria-hidden="true" />
            <span>Vertical</span>
          </button>
          <button
            type="button"
            className={`gestao-flow-tool-btn ${layout === 'horizontal' ? 'is-active' : ''}`}
            onClick={() => setLayout('horizontal')}
            aria-pressed={layout === 'horizontal'}
          >
            <ArrowRight size={13} aria-hidden="true" />
            <span>Horizontal</span>
          </button>
          <button
            type="button"
            className={`gestao-flow-tool-btn ${layout === 'swimlanes' ? 'is-active' : ''}`}
            onClick={() => setLayout('swimlanes')}
            aria-pressed={layout === 'swimlanes'}
          >
            <Columns3 size={13} aria-hidden="true" />
            <span>Raias</span>
          </button>
          <button
            type="button"
            className="gestao-flow-tool-btn gestao-flow-auto-btn"
            onClick={handleAutoOrganizeClick}
            disabled={totalSteps === 0}
            title="Reorganizar posições automaticamente"
          >
            <Sparkles size={13} aria-hidden="true" />
            <span>Auto-organizar</span>
          </button>
        </div>

        {/* Group 3: Status badge + Export dropdown */}
        <div className="gestao-flow-toolbar-group">
          {graph.issues.length > 0 && (
            <button
              type="button"
              className={`gestao-flow-alert-pill ${issuesOpen ? 'is-open' : ''}`}
              onClick={() => setIssuesOpen((o) => !o)}
              aria-expanded={issuesOpen}
              title="Exibir ou ocultar alertas estruturais do fluxo"
            >
              <AlertTriangle size={13} aria-hidden="true" />
              <span>{graph.issues.length}</span>
              {issuesOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            </button>
          )}

          <div className="gestao-flow-export-dropdown" ref={exportDropdownRef}>
            <button
              type="button"
              className={`gestao-flow-tool-btn gestao-flow-export-trigger ${
                exportMenuOpen ? 'is-active' : ''
              }`}
              onClick={() => setExportMenuOpen((o) => !o)}
              disabled={totalSteps === 0}
              aria-haspopup="menu"
              aria-expanded={exportMenuOpen}
              title="Opções de exportação do fluxograma"
            >
              <Download size={13} aria-hidden="true" />
              <span>Exportar</span>
              <ChevronDown size={12} aria-hidden="true" />
            </button>

            {exportMenuOpen && (
              <div
                className="gestao-flow-export-menu"
                role="menu"
                aria-label="Exportar fluxograma"
              >
                <button
                  type="button"
                  role="menuitem"
                  className="gestao-flow-export-item"
                  onClick={handleExportSvg}
                >
                  <Download size={13} aria-hidden="true" />
                  <span>Baixar SVG</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="gestao-flow-export-item"
                  onClick={() => void handleExportPng()}
                >
                  <Download size={13} aria-hidden="true" />
                  <span>Baixar PNG</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="gestao-flow-export-item"
                  onClick={() => void handleCopyMermaid()}
                >
                  <Copy size={13} aria-hidden="true" />
                  <span>Copiar Mermaid</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="gestao-flow-export-item"
                  onClick={handlePrint}
                >
                  <Printer size={13} aria-hidden="true" />
                  <span>Imprimir</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Collapsible Validation Banner */}
      {showValidationList && (
        <div className="gestao-flow-validation" role="region" aria-label="Validação do fluxo">
          <button
            type="button"
            className="gestao-flow-validation-toggle"
            onClick={() => setIssuesOpen((o) => !o)}
            aria-expanded={issuesOpen || isServer}
          >
            <span className="gestao-flow-validation-summary">
              <AlertTriangle size={15} aria-hidden="true" />
              <strong>
                {graph.issues.length}{' '}
                {graph.issues.length === 1 ? 'alerta estrutural' : 'alertas estruturais'} no fluxo
              </strong>
            </span>
            <span className="gestao-flow-validation-chevron">
              {issuesOpen || isServer ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
            </span>
          </button>
          <ul className="gestao-flow-validation-list">
            {graph.issues.map((issue, idx) => (
              <li
                key={`${issue.code}-${issue.stepId ?? idx}`}
                className={`gestao-flow-validation-item gestao-flow-validation-item--${issue.severity}`}
              >
                {issue.stepId ? (
                  <button
                    type="button"
                    className="gestao-flow-validation-link"
                    onClick={() => handleIssueClick(issue.stepId)}
                  >
                    {issue.message}
                  </button>
                ) : (
                  <span>{issue.message}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Simulator Bar */}
      {mode === 'simulate' && simulation && totalSteps > 0 && (
        <div className="gestao-flow-simulator-bar" role="region" aria-label="Simulador de caminho">
          <div className="gestao-flow-simulator-stats">
            <span className="gestao-flow-sim-stat">
              <PlayCircle size={14} aria-hidden="true" />
              <span>Tempo do caminho ativo:</span>
              <strong>{formatDurationMinutes(simulation.totalMinutes)}</strong>
            </span>
            <span className="gestao-flow-sim-stat">
              <span>Mín / Máx:</span>
              <strong>
                {graph.durationBounds.minPathMinutes !== null
                  ? formatDurationMinutes(graph.durationBounds.minPathMinutes)
                  : '—'}{' '}
                /{' '}
                {graph.durationBounds.maxPathMinutes !== null
                  ? formatDurationMinutes(graph.durationBounds.maxPathMinutes)
                  : '—'}
              </strong>
            </span>
            <span className="gestao-flow-sim-stat">
              <span>Total geral:</span>
              <strong>{formatDurationMinutes(graph.durationBounds.totalAllStepsMinutes)}</strong>
            </span>
            <span
              className={`gestao-flow-sim-status ${
                simulation.loopDetected
                  ? 'is-loop'
                  : simulation.reachedEnd
                    ? 'is-complete'
                    : 'is-incomplete'
              }`}
            >
              {simulation.loopDetected
                ? 'Ciclo detectado'
                : simulation.reachedEnd
                  ? 'Chegou ao Fim'
                  : 'Caminho incompleto'}
            </span>
          </div>
          <button
            type="button"
            className="gestao-flow-tool-btn"
            onClick={() => setDecisionChoices({})}
          >
            <RotateCcw size={13} aria-hidden="true" />
            <span>Reiniciar</span>
          </button>
        </div>
      )}

      {/* Runbook Bar */}
      {mode === 'runbook' && totalSteps > 0 && (
        <div className="gestao-flow-runbook-bar" role="region" aria-label="Modo de execução">
          <div className="gestao-flow-runbook-info">
            <span className="gestao-flow-runbook-label">
              <ListChecks size={15} aria-hidden="true" />
              <strong>
                {runbookStats.doneCount} de {totalSteps} etapas concluídas — {runbookStats.percent}%
              </strong>
            </span>
            <div className="gestao-flow-runbook-progress" aria-hidden="true">
              <div
                className="gestao-flow-runbook-progress-fill"
                style={{ width: `${runbookStats.percent}%` }}
              />
            </div>
          </div>
          <button
            type="button"
            className="gestao-flow-tool-btn"
            onClick={() => setCompletedStepIds({})}
          >
            <RotateCcw size={13} aria-hidden="true" />
            <span>Reiniciar execução</span>
          </button>
        </div>
      )}

      {totalSteps === 0 && !sidebarNode ? (
        <div className="gestao-flow-empty">
          <Workflow size={28} aria-hidden="true" />
          <p className="gestao-flow-empty-title">Nenhuma etapa cadastrada neste fluxo.</p>
          <p className="gestao-flow-empty-hint">
            Adicione etapas de início, ação, decisão, espera, alerta, documento, subprocesso ou fim
            para visualizar o fluxograma 2D automaticamente.
          </p>
        </div>
      ) : (
        <div
          className={`gestao-flow-workspace ${
            sidebarNode ? 'has-inspector' : ''
          }`}
        >
          {totalSteps === 0 ? (
            <div className="gestao-flow-empty gestao-flow-empty--studio">
              <Workflow size={32} aria-hidden="true" />
              <p className="gestao-flow-empty-title">Nenhuma etapa cadastrada neste fluxo.</p>
              <p className="gestao-flow-empty-hint">
                Use a aba <strong>+ Novo Card</strong> à direita para criar a primeira etapa no grid.
              </p>
            </div>
          ) : isServer ? (
            /* SSR-Safe Static Fallback */
            <div className="gestao-flow-ssr-stage">
              {layout === 'swimlanes' ? (
                <div className="gestao-flow-swimlanes" aria-label="Raias por responsável">
                  {graph.swimlanes.map((lane) => (
                    <div key={lane.roleKey} className="gestao-flow-swimlane">
                      <div className="gestao-flow-swimlane-header">
                        <span className="gestao-flow-swimlane-title">
                          <User size={14} aria-hidden="true" />
                          {lane.roleLabel}
                        </span>
                        <div className="gestao-flow-swimlane-meta">
                          <span>
                            {lane.stepCount} {lane.stepCount === 1 ? 'etapa' : 'etapas'}
                          </span>
                          <span>·</span>
                          <span>
                            {lane.totalMinutes > 0
                              ? formatDurationMinutes(lane.totalMinutes)
                              : '0 min'}
                          </span>
                        </div>
                      </div>
                      <div className="gestao-flow-swimlane-cards">
                        {lane.steps.map((step) => {
                          const idx = graph.stepIndexById.get(step.id) ?? 0;
                          return renderSsrStepCard(step, idx);
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className={`gestao-flow-stage gestao-flow-stage--${layout}`}>
                  <ol
                    className={`gestao-flow-track ${
                      layout === 'horizontal' ? 'gestao-flow-track--horizontal' : ''
                    }`}
                  >
                    {graph.orderedSteps.map((step, index) => (
                      <li
                        key={step.id}
                        className={`gestao-flow-node-group ${
                          layout === 'horizontal' ? 'gestao-flow-node-group--horizontal' : ''
                        }`}
                      >
                        {renderSsrStepCard(step, index)}
                        {onInsertStepBetween && index < totalSteps - 1 && (
                          <button
                            type="button"
                            className="gestao-flow-insert-btn"
                            aria-label={`Inserir nova etapa após etapa ${index + 1}`}
                          >
                            <Plus size={12} aria-hidden="true" />
                          </button>
                        )}
                      </li>
                    ))}
                  </ol>
                </div>
              )}
            </div>
          ) : (
            <ReactFlowProvider>
              <PopFlowCanvasInner
                nodes={rfElements.nodes}
                edges={rfElements.edges}
                layout={layout}
                compact={compact}
                editable={effectiveEditable}
                isFullscreen={isFullscreen}
                showMiniMap={showMiniMap}
                autoOrganizeTick={autoOrganizeTick}
                nodeActions={nodeActions}
                onToggleCompact={handleToggleCompact}
                onToggleMiniMap={handleToggleMiniMap}
                onToggleFullscreen={handleToggleFullscreen}
                onSelectStep={handleSelectStep}
                onClearSelection={handleClearSelection}
                onConnectSteps={onConnectSteps}
                onDeleteEdge={onDeleteEdge}
                onStepPositionChange={onStepPositionChange}
                onFocusNodeRef={focusNodeRef}
              />
            </ReactFlowProvider>
          )}

          {sidebarNode}
        </div>
      )}
    </section>
  );
};
