import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Clock,
  Copy,
  Edit3,
  ExternalLink,
  FileText,
  Filter,
  Globe,
  Link2,
  Lock,
  Maximize2,
  Plus,
  Save,
  Search,
  Trash2,
  User,
  Workflow,
  X,
} from 'lucide-react';
import type { AuthUser } from '../../types/auth';
import type { NotificationType } from '../../types/task';
import type { OnOpenResourceOrigin, ResourceLinkSummary } from '../../types/resourceLinks';
import {
  DEMAND_DIFFICULTY_LABELS,
  DEMAND_PRIORITY_LABELS,
  DEMAND_STATUS_LABELS,
  POP_STATUSES,
  POP_STATUS_LABELS,
  POP_STEP_TYPE_LABELS,
  type CreatePopInput,
  type GestaoDemand,
  type GestaoPop,
  type PopStatus,
  type PopStep,
  type PopStepType,
  type UpdatePopInput,
} from '../../types/gestao';
import {
  buildPopFlowSummary,
  formatDurationMinutes,
  formatIsoToBr,
  formatPopAsMarkdown,
} from '../../utils/gestao';
import {
  POP_FLOW_GRID_SIZE,
  snapToFlowGrid,
  type PopFlowInteractionMode,
} from '../../utils/popFlowLayout';
import { Button } from '../common/Button';
import { Modal } from '../common/Modal';
import { ResourceLinksSection } from '../links/ResourceLinksSection';
import { PopFlowDiagram } from './PopFlowDiagram';
import {
  PopFlowStudioSidebar,
  type PopStudioDraftFields,
  type PopStudioRightTab,
} from './PopFlowInspector';

export interface PopsFluxosViewProps {
  currentUser: AuthUser;
  pops: GestaoPop[];
  demands: GestaoDemand[];
  saving: boolean;
  onCreatePop: (input: CreatePopInput) => Promise<GestaoPop>;
  onUpdatePop: (id: string, input: UpdatePopInput) => Promise<GestaoPop>;
  onDeletePop: (id: string) => Promise<void>;
  onOpenResourceOrigin?: OnOpenResourceOrigin;
  onPopLinksChanged?: (popId: string, links: ResourceLinkSummary[]) => void;
  onNotify: (message: string, type?: NotificationType) => void;
}

type DraftOrigin = 'create' | 'edit';

interface PopDraft extends PopStudioDraftFields {
  steps: PopStep[];
}

function createStepId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `step-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function sanitizeStepPosition(
  raw: PopStep['position']
): { x: number; y: number } | null {
  if (
    raw &&
    typeof raw.x === 'number' &&
    typeof raw.y === 'number' &&
    Number.isFinite(raw.x) &&
    Number.isFinite(raw.y)
  ) {
    return {
      x: snapToFlowGrid(raw.x),
      y: snapToFlowGrid(raw.y),
    };
  }
  return null;
}

function createEmptyStep(
  order: number,
  type: PopStepType = 'acao',
  position: { x: number; y: number } | null = null
): PopStep {
  return {
    id: createStepId(),
    order,
    type,
    title: '',
    description: '',
    responsibleRole: '',
    estimatedMinutes: null,
    conditionYesLabel: type === 'decisao' ? 'Sim → Avança' : '',
    conditionNoLabel: type === 'decisao' ? 'Não → Revisar / Escalar' : '',
    nextStepId: null,
    conditionYesStepId: null,
    conditionNoStepId: null,
    subPopId: null,
    position: position ? sanitizeStepPosition(position) : null,
  };
}

function suggestNextPopCode(pops: GestaoPop[]): string {
  const nextNumber = pops.length + 1;
  return `POP-${String(nextNumber).padStart(3, '0')}`;
}

function buildInitialDraft(pops: GestaoPop[], sourcePop?: GestaoPop | null): PopDraft {
  if (sourcePop) {
    const ordered = buildPopFlowSummary(sourcePop.steps).orderedSteps.map((step, index) => ({
      ...step,
      order: index + 1,
      conditionYesLabel: step.conditionYesLabel ?? '',
      conditionNoLabel: step.conditionNoLabel ?? '',
      nextStepId: step.nextStepId ?? null,
      conditionYesStepId: step.conditionYesStepId ?? null,
      conditionNoStepId: step.conditionNoStepId ?? null,
      subPopId: step.subPopId ?? null,
      position: sanitizeStepPosition(step.position),
    }));
    return {
      code: sourcePop.code,
      title: sourcePop.title,
      area: sourcePop.area,
      category: sourcePop.category,
      version: sourcePop.version,
      status: sourcePop.status,
      isShared: sourcePop.isShared,
      objective: sourcePop.objective,
      steps: ordered,
    };
  }

  return {
    code: suggestNextPopCode(pops),
    title: '',
    area: 'Operações',
    category: 'Geral',
    version: '1.0',
    status: 'ativo',
    isShared: true,
    objective: '',
    steps: [createEmptyStep(1, 'inicio'), createEmptyStep(2, 'acao'), createEmptyStep(3, 'fim')],
  };
}

function normalizeStepsForSubmit(steps: PopStep[]): PopStep[] {
  const withIds = steps.map((step) => ({
    ...step,
    id: step.id || createStepId(),
  }));
  const validStepIds = new Set(withIds.map((s) => s.id));

  const resolvePointer = (raw: string | null | undefined, selfId: string): string | null => {
    const trimmed = raw?.trim();
    if (!trimmed || trimmed === selfId || !validStepIds.has(trimmed)) return null;
    return trimmed;
  };

  return withIds.map((step, index) => {
    const position = sanitizeStepPosition(step.position);
    const base: PopStep = {
      id: step.id,
      order: index + 1,
      type: step.type,
      title: step.title.trim() || `${POP_STEP_TYPE_LABELS[step.type]} ${index + 1}`,
      description: step.description.trim(),
      responsibleRole: step.responsibleRole.trim(),
      estimatedMinutes:
        typeof step.estimatedMinutes === 'number' &&
        Number.isFinite(step.estimatedMinutes) &&
        step.estimatedMinutes > 0
          ? Math.round(step.estimatedMinutes)
          : null,
      nextStepId: null,
      conditionYesStepId: null,
      conditionNoStepId: null,
      subPopId: null,
      ...(position ? { position } : {}),
    };
    if (step.type === 'decisao') {
      base.conditionYesLabel = step.conditionYesLabel?.trim() || 'Sim → Avança';
      base.conditionNoLabel = step.conditionNoLabel?.trim() || 'Não → Revisar / Escalar';
      base.conditionYesStepId = resolvePointer(step.conditionYesStepId, step.id);
      base.conditionNoStepId = resolvePointer(step.conditionNoStepId, step.id);
    } else if (step.type !== 'fim') {
      base.nextStepId = resolvePointer(step.nextStepId, step.id);
      if (step.type === 'subpop') {
        base.subPopId = step.subPopId?.trim() || null;
      }
    }
    return base;
  });
}

function computeNextGridPosition(
  steps: readonly PopStep[],
  anchorStepId: string | null
): { x: number; y: number } | null {
  if (steps.length === 0) {
    return { x: POP_FLOW_GRID_SIZE * 4, y: POP_FLOW_GRID_SIZE * 4 }; // { x: 72, y: 72 }
  }
  const anchor =
    (anchorStepId ? steps.find((s) => s.id === anchorStepId) : null) ??
    steps[steps.length - 1];
  const anchorPos = sanitizeStepPosition(anchor?.position);
  if (anchorPos) {
    return {
      x: snapToFlowGrid(anchorPos.x),
      y: snapToFlowGrid(anchorPos.y + POP_FLOW_GRID_SIZE * 9), // +162px snapped to 18px grid
    };
  }
  return null;
}

export const PopsFluxosView: React.FC<PopsFluxosViewProps> = ({
  currentUser,
  pops,
  demands,
  saving,
  onCreatePop,
  onUpdatePop,
  onDeletePop,
  onOpenResourceOrigin,
  onPopLinksChanged,
  onNotify,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<PopStatus | 'all'>('all');
  const [areaFilter, setAreaFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');

  const [selectedPopId, setSelectedPopId] = useState<string | null>(() => pops[0]?.id ?? null);
  const [popPendingDelete, setPopPendingDelete] = useState<GestaoPop | null>(null);

  // Estado unificado do Estúdio em Tela Cheia (sem pré-visualização inline)
  const [fullscreenOpen, setFullscreenOpen] = useState<boolean>(false);
  const [studioMode, setStudioMode] = useState<PopFlowInteractionMode>('view');
  const [draft, setDraft] = useState<PopDraft | null>(null);
  const [draftOrigin, setDraftOrigin] = useState<DraftOrigin | null>(null);
  const [editingPopId, setEditingPopId] = useState<string | null>(null);
  const [activeStepId, setActiveStepId] = useState<string | null>(null);
  const [rightPanelTab, setRightPanelTab] = useState<PopStudioRightTab>('add');
  const [formError, setFormError] = useState<string | null>(null);

  const detailStepRefs = useRef<Map<string, HTMLLIElement>>(new Map());

  const popsById = useMemo(() => {
    const map = new Map<string, GestaoPop>();
    for (const p of pops) {
      map.set(p.id, p);
    }
    return map;
  }, [pops]);

  const distinctAreas = useMemo(() => {
    const set = new Set<string>();
    for (const pop of pops) {
      if (pop.area.trim()) set.add(pop.area.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [pops]);

  const distinctCategories = useMemo(() => {
    const set = new Set<string>();
    for (const pop of pops) {
      if (pop.category.trim()) set.add(pop.category.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [pops]);

  const filteredPops = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return pops.filter((pop) => {
      if (statusFilter !== 'all' && pop.status !== statusFilter) return false;
      if (areaFilter !== 'all' && pop.area.trim() !== areaFilter) return false;
      if (categoryFilter !== 'all' && pop.category.trim() !== categoryFilter) return false;
      if (q) {
        const haystack = [
          pop.code,
          pop.title,
          pop.area,
          pop.category,
          pop.ownerName,
          (pop.resourceLinks ?? []).map((l) => l.title).join(' '),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [pops, searchQuery, statusFilter, areaFilter, categoryFilter]);

  useEffect(() => {
    if (draftOrigin === 'create') return;
    if (pops.length === 0) {
      setSelectedPopId(null);
      return;
    }
    const stillExists = selectedPopId && pops.some((p) => p.id === selectedPopId);
    if (!stillExists) {
      setSelectedPopId(filteredPops[0]?.id ?? pops[0]?.id ?? null);
    }
  }, [pops, filteredPops, selectedPopId, draftOrigin]);

  const selectedPop = useMemo(() => {
    if (!selectedPopId) return filteredPops[0] ?? null;
    return pops.find((p) => p.id === selectedPopId) ?? filteredPops[0] ?? null;
  }, [pops, filteredPops, selectedPopId]);

  const selectedPopSummary = useMemo(
    () => (selectedPop ? buildPopFlowSummary(selectedPop.steps) : null),
    [selectedPop]
  );

  const selectedPopStepNumberById = useMemo(() => {
    const map = new Map<string, number>();
    selectedPopSummary?.orderedSteps.forEach((s, idx) => {
      map.set(s.id, idx + 1);
    });
    return map;
  }, [selectedPopSummary]);

  const linkedDemands = useMemo(() => {
    if (!selectedPop) return [];
    return demands.filter((d) => d.popId === selectedPop.id);
  }, [demands, selectedPop]);

  const draftSteps = draft?.steps;
  const selectedPopSteps = selectedPop?.steps;
  const hasDraft = draft !== null;

  const studioSteps = useMemo(() => {
    if (draftSteps) {
      return draftSteps.map((step, index) =>
        step.order === index + 1 ? step : { ...step, order: index + 1 }
      );
    }
    return selectedPopSteps ?? [];
  }, [draftSteps, selectedPopSteps]);

  const studioTitle = useMemo(() => {
    if (draft) {
      if (draft.title.trim()) {
        return `${draft.code.trim() || 'POP'} — ${draft.title.trim()}`;
      }
      return draftOrigin === 'create'
        ? `${draft.code.trim() || 'Novo POP'} — Sem título`
        : 'Editando POP';
    }
    if (selectedPop) {
      return `${selectedPop.code} — ${selectedPop.title}`;
    }
    return 'Fluxograma de POP';
  }, [draft, draftOrigin, selectedPop]);

  const canEditInStudio = Boolean(
    draftOrigin === 'create' || draft !== null || selectedPop?.canEdit
  );

  const hasActiveFilters =
    Boolean(searchQuery.trim()) ||
    statusFilter !== 'all' ||
    areaFilter !== 'all' ||
    categoryFilter !== 'all';

  const handleClearFilters = () => {
    setSearchQuery('');
    setStatusFilter('all');
    setAreaFilter('all');
    setCategoryFilter('all');
  };

  const handleSelectPop = (pop: GestaoPop) => {
    setSelectedPopId(pop.id);
    setFormError(null);
    setActiveStepId(null);
  };

  const handleOpenFullscreenView = (pop: GestaoPop, initialStepId: string | null = null) => {
    setSelectedPopId(pop.id);
    setDraft(null);
    setDraftOrigin(null);
    setEditingPopId(null);
    setFormError(null);
    setActiveStepId(initialStepId);
    setStudioMode('view');
    setFullscreenOpen(true);
  };

  const handleStartCreate = () => {
    const initial = buildInitialDraft(pops);
    setDraft(initial);
    setDraftOrigin('create');
    setEditingPopId(null);
    setFormError(null);
    setActiveStepId(initial.steps[0]?.id ?? null);
    setRightPanelTab('pop');
    setStudioMode('edit');
    setFullscreenOpen(true);
  };

  const handleStartEdit = (pop: GestaoPop) => {
    const initial = buildInitialDraft(pops, pop);
    setSelectedPopId(pop.id);
    setDraft(initial);
    setDraftOrigin('edit');
    setEditingPopId(pop.id);
    setFormError(null);
    setActiveStepId(initial.steps[0]?.id ?? null);
    setRightPanelTab(initial.steps.length > 0 ? 'step' : 'add');
    setStudioMode('edit');
    setFullscreenOpen(true);
  };

  const handleCloseFullscreen = useCallback(() => {
    setFullscreenOpen(false);
    setStudioMode('view');
    setDraft(null);
    setDraftOrigin(null);
    setEditingPopId(null);
    setFormError(null);
    setActiveStepId(null);
  }, []);

  const handleFullscreenChangeFromDiagram = useCallback(
    (open: boolean) => {
      if (!open) {
        handleCloseFullscreen();
      }
    },
    [handleCloseFullscreen]
  );

  const handleStudioModeChange = useCallback(
    (nextMode: PopFlowInteractionMode) => {
      if (nextMode === 'edit') {
        if (!hasDraft) {
          if (!selectedPop?.canEdit) {
            onNotify('Você não tem permissão para editar este POP.', 'error');
            return;
          }
          const initial = buildInitialDraft(pops, selectedPop);
          setDraft(initial);
          setDraftOrigin('edit');
          setEditingPopId(selectedPop.id);
          setFormError(null);
          const keptStepId =
            activeStepId && initial.steps.some((s) => s.id === activeStepId)
              ? activeStepId
              : initial.steps[0]?.id ?? null;
          setActiveStepId(keptStepId);
          setRightPanelTab(keptStepId ? 'step' : 'add');
        }
        setStudioMode('edit');
        return;
      }

      // Trocar de Editar para Visualizar / Simular / Executar preserva o draft para testar ao vivo
      setStudioMode(nextMode);
    },
    [hasDraft, selectedPop, pops, activeStepId, onNotify]
  );

  const handleCopyMarkdown = async (pop: GestaoPop) => {
    const markdown = formatPopAsMarkdown(pop);
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(markdown);
        onNotify(`POP ${pop.code} copiado em Markdown!`, 'success');
      } else {
        onNotify('Área de transferência indisponível neste navegador.', 'error');
      }
    } catch {
      onNotify('Não foi possível copiar o Markdown para a área de transferência.', 'error');
    }
  };

  const handleConfirmDelete = async () => {
    if (!popPendingDelete) return;
    const target = popPendingDelete;
    try {
      await onDeletePop(target.id);
      setPopPendingDelete(null);
      if (selectedPopId === target.id) {
        const remaining = pops.filter((p) => p.id !== target.id);
        setSelectedPopId(remaining[0]?.id ?? null);
      }
      if (editingPopId === target.id) {
        handleCloseFullscreen();
      }
      onNotify(`POP ${target.code} excluído com sucesso.`, 'success');
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Erro ao excluir POP.';
      onNotify(message, 'error');
    }
  };

  const handleUpdateDraftFields = (patch: Partial<PopStudioDraftFields>) => {
    setFormError(null);
    setDraft((prev) => (prev ? { ...prev, ...patch } : prev));
  };

  const handleAddStep = (type: PopStepType = 'acao') => {
    const newStepId = createStepId();
    setDraft((prev) => {
      if (!prev) return prev;
      const nextPos = computeNextGridPosition(prev.steps, activeStepId);
      const newStep: PopStep = {
        ...createEmptyStep(prev.steps.length + 1, type, nextPos),
        id: newStepId,
      };
      return {
        ...prev,
        steps: [...prev.steps, newStep],
      };
    });
    setActiveStepId(newStepId);
    setRightPanelTab('step');
  };

  const handleUpdateStep = (index: number, patch: Partial<PopStep>) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        steps: prev.steps.map((step, i) => {
          if (i !== index) return step;
          const nextType = patch.type ?? step.type;
          const updated: PopStep = { ...step, ...patch };
          if (patch.type) {
            if (nextType === 'decisao') {
              updated.conditionYesLabel = updated.conditionYesLabel || 'Sim → Avança';
              updated.conditionNoLabel = updated.conditionNoLabel || 'Não → Revisar / Escalar';
              updated.nextStepId = null;
              updated.subPopId = null;
            } else if (nextType === 'fim') {
              updated.conditionYesLabel = '';
              updated.conditionNoLabel = '';
              updated.conditionYesStepId = null;
              updated.conditionNoStepId = null;
              updated.nextStepId = null;
              updated.subPopId = null;
            } else {
              updated.conditionYesLabel = '';
              updated.conditionNoLabel = '';
              updated.conditionYesStepId = null;
              updated.conditionNoStepId = null;
              if (nextType !== 'subpop') {
                updated.subPopId = null;
              }
            }
          }
          return updated;
        }),
      };
    });
  };

  const handleMoveStep = (index: number, direction: -1 | 1) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const targetIndex = index + direction;
      if (targetIndex < 0 || targetIndex >= prev.steps.length) return prev;
      const next = [...prev.steps];
      const current = next[index];
      next[index] = next[targetIndex];
      next[targetIndex] = current;
      return {
        ...prev,
        steps: next.map((s, i) => ({ ...s, order: i + 1 })),
      };
    });
  };

  const handleRemoveStep = (index: number) => {
    const removedId = draft?.steps[index]?.id;
    setDraft((prev) => {
      if (!prev) return prev;
      const targetId = prev.steps[index]?.id;
      const remaining = prev.steps
        .filter((_, i) => i !== index)
        .map((s, i) => ({
          ...s,
          order: i + 1,
          nextStepId: targetId && s.nextStepId === targetId ? null : s.nextStepId,
          conditionYesStepId:
            targetId && s.conditionYesStepId === targetId ? null : s.conditionYesStepId,
          conditionNoStepId:
            targetId && s.conditionNoStepId === targetId ? null : s.conditionNoStepId,
        }));
      return {
        ...prev,
        steps: remaining,
      };
    });
    if (removedId && activeStepId === removedId) {
      setActiveStepId(null);
      setRightPanelTab('add');
    }
  };

  const handleSelectStepInStudio = useCallback(
    (stepId: string) => {
      setActiveStepId(stepId);
      if (studioMode === 'edit') {
        setRightPanelTab('step');
      }
    },
    [studioMode]
  );

  const handleDeselectStep = useCallback(() => {
    setActiveStepId(null);
  }, []);

  const handleConnectSteps = useCallback(
    ({
      sourceId,
      targetId,
      branch,
    }: {
      sourceId: string;
      targetId: string;
      branch: 'default' | 'yes' | 'no';
    }) => {
      if (!sourceId || !targetId || sourceId === targetId) return;
      setDraft((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          steps: prev.steps.map((step) => {
            if (step.id !== sourceId || step.type === 'fim') return step;
            if (step.type === 'decisao') {
              if (branch === 'yes') {
                return {
                  ...step,
                  conditionYesLabel: step.conditionYesLabel || 'Sim → Avança',
                  conditionYesStepId: targetId,
                  nextStepId: null,
                };
              }
              if (branch === 'no') {
                return {
                  ...step,
                  conditionNoLabel: step.conditionNoLabel || 'Não → Revisar / Escalar',
                  conditionNoStepId: targetId,
                  nextStepId: null,
                };
              }
              return step;
            }
            return {
              ...step,
              nextStepId: targetId,
              conditionYesStepId: null,
              conditionNoStepId: null,
            };
          }),
        };
      });
    },
    []
  );

  const handleDeleteEdge = useCallback(
    ({
      sourceId,
      branch,
    }: {
      sourceId: string;
      branch: 'default' | 'yes' | 'no';
    }) => {
      setDraft((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          steps: prev.steps.map((step) => {
            if (step.id !== sourceId) return step;
            if (branch === 'yes') {
              return { ...step, conditionYesStepId: null };
            }
            if (branch === 'no') {
              return { ...step, conditionNoStepId: null };
            }
            return { ...step, nextStepId: null };
          }),
        };
      });
    },
    []
  );

  const handleQuickAddConnectedStep = useCallback(
    (sourceId: string, branch: 'default' | 'yes' | 'no') => {
      const newStepId = createStepId();
      setDraft((prev) => {
        if (!prev) return prev;
        const sourceIndex = prev.steps.findIndex((s) => s.id === sourceId);
        if (sourceIndex < 0) return prev;
        const sourceStep = prev.steps[sourceIndex];
        if (sourceStep.type === 'fim') return prev;

        const sourcePos = sanitizeStepPosition(sourceStep.position);
        const nextPos = sourcePos
          ? {
              x: snapToFlowGrid(
                sourcePos.x +
                  (branch === 'no' ? POP_FLOW_GRID_SIZE * 16 : branch === 'yes' ? -POP_FLOW_GRID_SIZE * 8 : 0)
              ),
              y: snapToFlowGrid(sourcePos.y + POP_FLOW_GRID_SIZE * 10),
            }
          : null;

        const newStep: PopStep = {
          ...createEmptyStep(prev.steps.length + 1, 'acao', nextPos),
          id: newStepId,
        };

        const updatedSteps = prev.steps.map((step, idx) => {
          if (idx !== sourceIndex) return step;
          if (step.type === 'decisao') {
            return {
              ...step,
              conditionYesLabel: step.conditionYesLabel || 'Sim → Avança',
              conditionNoLabel: step.conditionNoLabel || 'Não → Revisar / Escalar',
              conditionYesStepId: branch === 'yes' ? newStep.id : step.conditionYesStepId,
              conditionNoStepId: branch === 'no' ? newStep.id : step.conditionNoStepId,
              nextStepId: null,
              subPopId: null,
            };
          }
          return {
            ...step,
            nextStepId: newStep.id,
            conditionYesStepId: null,
            conditionNoStepId: null,
          };
        });

        const insertAt = Math.min(sourceIndex + 1, updatedSteps.length);
        updatedSteps.splice(insertAt, 0, newStep);

        return {
          ...prev,
          steps: updatedSteps.map((s, idx) => ({ ...s, order: idx + 1 })),
        };
      });
      setActiveStepId(newStepId);
      setRightPanelTab('step');
    },
    []
  );

  const handleStepPositionChange = useCallback(
    (stepId: string, position: { x: number; y: number }) => {
      const snapped = {
        x: snapToFlowGrid(position.x),
        y: snapToFlowGrid(position.y),
      };
      setDraft((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          steps: prev.steps.map((step) =>
            step.id === stepId ? { ...step, position: snapped } : step
          ),
        };
      });
    },
    []
  );

  const handleAutoOrganize = useCallback(() => {
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            steps: prev.steps.map((step) => ({ ...step, position: null })),
          }
        : prev
    );
    onNotify('Fluxo reorganizado automaticamente no grid!', 'info');
  }, [onNotify]);

  const handleOpenSubPopInDetail = (subPopId: string) => {
    const target = popsById.get(subPopId);
    if (target) {
      setSelectedPopId(target.id);
    } else {
      onNotify('O POP vinculado não está mais disponível no catálogo.', 'error');
    }
  };

  const handleOpenSubPopInStudio = useCallback(
    (subPopId: string) => {
      const target = popsById.get(subPopId);
      if (!target) {
        onNotify('O POP vinculado não está mais disponível no catálogo.', 'error');
        return;
      }
      if (hasDraft) {
        onNotify(
          `Subprocesso vinculado: ${target.code} — ${target.title}. Salve ou cancele a edição antes de abrir outro POP.`,
          'info'
        );
        return;
      }
      setSelectedPopId(target.id);
      setActiveStepId(null);
      setStudioMode('view');
    },
    [popsById, hasDraft, onNotify]
  );

  const handleSaveDraft = async () => {
    if (!draft) return;
    setFormError(null);

    if (!draft.title.trim()) {
      setFormError('Informe o título do POP na aba "Dados do POP" antes de salvar.');
      setStudioMode('edit');
      setRightPanelTab('pop');
      return;
    }

    const normalizedSteps = normalizeStepsForSubmit(draft.steps);

    const payload: CreatePopInput = {
      code: draft.code.trim() || suggestNextPopCode(pops),
      title: draft.title.trim(),
      area: draft.area.trim() || 'Operações',
      category: draft.category.trim() || 'Geral',
      version: draft.version.trim() || '1.0',
      status: draft.status,
      isShared: draft.isShared,
      objective: draft.objective.trim(),
      steps: normalizedSteps,
    };

    try {
      if (draftOrigin === 'create') {
        const created = await onCreatePop(payload);
        setSelectedPopId(created.id);
        setDraft(null);
        setDraftOrigin(null);
        setEditingPopId(null);
        setStudioMode('view');
        onNotify(`POP ${created.code} criado com sucesso!`, 'success');
      } else if (draftOrigin === 'edit' && editingPopId) {
        const updated = await onUpdatePop(editingPopId, payload);
        setSelectedPopId(updated.id);
        setDraft(null);
        setDraftOrigin(null);
        setEditingPopId(null);
        setStudioMode('view');
        onNotify(`POP ${updated.code} atualizado com sucesso!`, 'success');
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Erro ao salvar POP.';
      setFormError(message);
      setStudioMode('edit');
      setRightPanelTab('pop');
      onNotify(message, 'error');
    }
  };

  const handleCancelDraftInStudio = () => {
    if (draftOrigin === 'create') {
      handleCloseFullscreen();
      return;
    }
    setDraft(null);
    setDraftOrigin(null);
    setEditingPopId(null);
    setFormError(null);
    setStudioMode('view');
  };

  const fullscreenKey =
    draftOrigin === 'create'
      ? 'studio-create'
      : editingPopId
        ? `studio-${editingPopId}`
        : selectedPop?.id
          ? `studio-${selectedPop.id}`
          : 'studio-empty';

  return (
    <div className="gestao-pops-view">
      <div className="gestao-pops-split">
        {/* Catálogo à esquerda */}
        <aside className="gestao-pops-sidebar" aria-label="Catálogo de POPs">
          <div className="gestao-pops-sidebar-header">
            <div>
              <h3 className="gestao-section-title">
                <BookOpen size={18} aria-hidden="true" />
                Catálogo de POPs
              </h3>
              <p className="gestao-section-subtitle">
                {filteredPops.length} de {pops.length}{' '}
                {pops.length === 1 ? 'procedimento' : 'procedimentos'}
              </p>
            </div>
            <Button
              variant="primary"
              icon={<Plus size={15} />}
              onClick={handleStartCreate}
              disabled={saving}
            >
              Novo POP
            </Button>
          </div>

          <div className="gestao-pops-filters">
            <div className="gestao-search-box">
              <Search size={15} className="gestao-search-icon" aria-hidden="true" />
              <input
                type="search"
                className="input-control gestao-search-input"
                placeholder="Buscar por código, título, área..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label="Buscar POPs"
              />
            </div>

            <div className="gestao-pops-filter-row">
              <select
                className="input-control gestao-select"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as PopStatus | 'all')}
                aria-label="Filtrar por status"
              >
                <option value="all">Todos os status</option>
                {POP_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {POP_STATUS_LABELS[st]}
                  </option>
                ))}
              </select>

              <select
                className="input-control gestao-select"
                value={areaFilter}
                onChange={(e) => setAreaFilter(e.target.value)}
                aria-label="Filtrar por área"
              >
                <option value="all">Todas as áreas</option>
                {distinctAreas.map((area) => (
                  <option key={area} value={area}>
                    {area}
                  </option>
                ))}
              </select>

              <select
                className="input-control gestao-select"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                aria-label="Filtrar por categoria"
              >
                <option value="all">Todas as categorias</option>
                {distinctCategories.map((category) => (
                  <option key={category} value={category}>
                    {category}
                  </option>
                ))}
              </select>
            </div>

            {hasActiveFilters && (
              <div className="gestao-filter-reset-row">
                <span className="gestao-filter-hint">
                  <Filter size={12} aria-hidden="true" /> Filtros ativos
                </span>
                <Button variant="text" onClick={handleClearFilters}>
                  Limpar filtros
                </Button>
              </div>
            )}
          </div>

          <div className="gestao-pops-list" role="list">
            {filteredPops.length === 0 ? (
              <div className="gestao-empty-state gestao-empty-state--compact">
                <FileText size={24} aria-hidden="true" />
                <p>Nenhum POP encontrado para os filtros informados.</p>
                {hasActiveFilters ? (
                  <Button variant="secondary" onClick={handleClearFilters}>
                    Limpar filtros
                  </Button>
                ) : (
                  <Button variant="primary" icon={<Plus size={14} />} onClick={handleStartCreate}>
                    Criar primeiro POP
                  </Button>
                )}
              </div>
            ) : (
              filteredPops.map((pop) => {
                const isSelected = selectedPop?.id === pop.id;
                const isOwner = pop.ownerUserId === currentUser.id;
                return (
                  <button
                    key={pop.id}
                    type="button"
                    role="listitem"
                    className={`gestao-pop-card ${isSelected ? 'gestao-pop-card--active' : ''}`}
                    onClick={() => handleSelectPop(pop)}
                  >
                    <div className="gestao-pop-card-top">
                      <span className="gestao-pop-code">{pop.code}</span>
                      <span className={`gestao-badge gestao-badge--pop-${pop.status}`}>
                        {POP_STATUS_LABELS[pop.status]}
                      </span>
                    </div>
                    <h4 className="gestao-pop-card-title">{pop.title}</h4>
                    <div className="gestao-pop-card-meta">
                      <span>{pop.area}</span>
                      <span>·</span>
                      <span>{pop.category}</span>
                      <span>·</span>
                      <span>v{pop.version}</span>
                    </div>
                    <div className="gestao-pop-card-footer">
                      <span className="gestao-pop-card-steps">
                        {pop.steps.length} {pop.steps.length === 1 ? 'etapa' : 'etapas'}
                        {(pop.resourceLinks?.length ?? 0) > 0 && (
                          <> · {pop.resourceLinks!.length} ref.</>
                        )}
                      </span>
                      <span className="gestao-pop-card-visibility">
                        {pop.isShared ? (
                          <>
                            <Globe size={12} aria-hidden="true" /> Compartilhado
                          </>
                        ) : (
                          <>
                            <Lock size={12} aria-hidden="true" /> Privado
                          </>
                        )}
                        {isOwner ? ' · Meu' : ''}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Painel principal à direita (sem pré-visualização inline do fluxograma) */}
        <main className="gestao-pops-main">
          {selectedPop ? (
            <div className="gestao-pop-detail">
              <header className="gestao-pop-detail-header">
                <div className="gestao-pop-detail-heading">
                  <div className="gestao-pop-detail-badges">
                    <span className="gestao-pop-code">{selectedPop.code}</span>
                    <span className={`gestao-badge gestao-badge--pop-${selectedPop.status}`}>
                      {POP_STATUS_LABELS[selectedPop.status]}
                    </span>
                    <span className="gestao-badge gestao-badge--neutral">
                      v{selectedPop.version}
                    </span>
                    <span className="gestao-badge gestao-badge--neutral">
                      {selectedPop.isShared ? (
                        <>
                          <Globe size={12} aria-hidden="true" /> Compartilhado
                        </>
                      ) : (
                        <>
                          <Lock size={12} aria-hidden="true" /> Privado
                        </>
                      )}
                    </span>
                  </div>
                  <h2 className="gestao-pop-detail-title">{selectedPop.title}</h2>
                  <div className="gestao-pop-detail-meta">
                    <span>
                      <strong>Área:</strong> {selectedPop.area}
                    </span>
                    <span>
                      <strong>Categoria:</strong> {selectedPop.category}
                    </span>
                    <span>
                      <User size={13} aria-hidden="true" /> <strong>Responsável:</strong>{' '}
                      {selectedPop.ownerName}
                    </span>
                    <span>
                      <strong>Atualizado em:</strong> {formatIsoToBr(selectedPop.updatedAt)}
                    </span>
                  </div>
                </div>

                <div className="gestao-pop-detail-actions">
                  <Button
                    variant="primary"
                    icon={<Maximize2 size={15} />}
                    onClick={() => handleOpenFullscreenView(selectedPop)}
                  >
                    Abrir Fluxograma
                  </Button>
                  <Button
                    variant="secondary"
                    icon={<Copy size={15} />}
                    onClick={() => void handleCopyMarkdown(selectedPop)}
                  >
                    Copiar POP (Markdown)
                  </Button>
                  {selectedPop.canEdit && (
                    <Button
                      variant="edit"
                      icon={<Edit3 size={15} />}
                      onClick={() => handleStartEdit(selectedPop)}
                      disabled={saving}
                    >
                      Editar
                    </Button>
                  )}
                  {selectedPop.canDelete && (
                    <Button
                      variant="delete"
                      icon={<Trash2 size={15} />}
                      onClick={() => setPopPendingDelete(selectedPop)}
                      disabled={saving}
                    >
                      Excluir
                    </Button>
                  )}
                </div>
              </header>

              <section className="gestao-pop-section">
                <h4 className="gestao-subsection-title">Objetivo</h4>
                <p className="gestao-pop-objective">
                  {selectedPop.objective.trim() || 'Nenhum objetivo cadastrado para este POP.'}
                </p>
              </section>

              <section className="gestao-pop-section" aria-label="Referências vinculadas ao POP">
                <ResourceLinksSection
                  entityType="pop"
                  entityId={selectedPop.id}
                  links={selectedPop.resourceLinks}
                  canAdd={selectedPop.canEdit}
                  currentUser={currentUser}
                  onLinksChanged={(links) => onPopLinksChanged?.(selectedPop.id, links)}
                  onOpenOrigin={onOpenResourceOrigin}
                  onNotify={onNotify}
                />
              </section>

              {/* Card lançador do Fluxograma em Tela Cheia (sem pré-visualização inline) */}
              <section
                className="gestao-pop-section gestao-pop-flow-launcher"
                aria-label="Fluxograma do procedimento"
              >
                <div className="gestao-pop-flow-launcher-info">
                  <span className="gestao-pop-flow-launcher-icon" aria-hidden="true">
                    <Workflow size={22} />
                  </span>
                  <div>
                    <h4 className="gestao-subsection-title">Fluxograma Interativo em Tela Cheia</h4>
                    <p className="gestao-section-subtitle">
                      Visualize, simule caminhos, execute em modo Runbook ou edite o fluxo completo em tela cheia com cards alinhados ao grid.
                    </p>
                    <div className="gestao-pop-flow-launcher-metrics">
                      <span className="gestao-flow-metric">
                        <strong>{selectedPopSummary?.orderedSteps.length ?? 0}</strong>{' '}
                        {(selectedPopSummary?.orderedSteps.length ?? 0) === 1
                          ? 'etapa'
                          : 'etapas'}
                      </span>
                      <span className="gestao-flow-metric">
                        <strong>{selectedPopSummary?.decisionCount ?? 0}</strong>{' '}
                        {(selectedPopSummary?.decisionCount ?? 0) === 1 ? 'decisão' : 'decisões'}
                      </span>
                      <span className="gestao-flow-metric">
                        <Clock size={13} aria-hidden="true" />
                        <strong>
                          {selectedPopSummary && selectedPopSummary.totalEstimatedMinutes > 0
                            ? formatDurationMinutes(selectedPopSummary.totalEstimatedMinutes)
                            : 'Não estimado'}
                        </strong>
                      </span>
                    </div>
                  </div>
                </div>
                <div className="gestao-pop-flow-launcher-actions">
                  <Button
                    variant="primary"
                    icon={<Maximize2 size={15} />}
                    onClick={() => handleOpenFullscreenView(selectedPop)}
                  >
                    Abrir Fluxograma em Tela Cheia
                  </Button>
                  {selectedPop.canEdit && (
                    <Button
                      variant="secondary"
                      icon={<Edit3 size={15} />}
                      onClick={() => handleStartEdit(selectedPop)}
                      disabled={saving}
                    >
                      Editar em Tela Cheia
                    </Button>
                  )}
                </div>
              </section>

              <section className="gestao-pop-section">
                <h4 className="gestao-subsection-title">
                  Lista Detalhada de Etapas ({selectedPopSummary?.orderedSteps.length ?? 0})
                </h4>
                {!selectedPopSummary || selectedPopSummary.orderedSteps.length === 0 ? (
                  <p className="gestao-muted-text">Nenhuma etapa cadastrada.</p>
                ) : (
                  <ol className="gestao-pop-steps-list">
                    {selectedPopSummary.orderedSteps.map((step, index) => {
                      const yesTargetNum = step.conditionYesStepId
                        ? selectedPopStepNumberById.get(step.conditionYesStepId)
                        : undefined;
                      const noTargetNum = step.conditionNoStepId
                        ? selectedPopStepNumberById.get(step.conditionNoStepId)
                        : undefined;
                      const nextTargetNum = step.nextStepId
                        ? selectedPopStepNumberById.get(step.nextStepId)
                        : undefined;
                      const linkedSubPop = step.subPopId ? popsById.get(step.subPopId) : undefined;
                      const isJump = nextTargetNum !== undefined && nextTargetNum !== index + 2;
                      const isLoop = nextTargetNum !== undefined && nextTargetNum <= index + 1;

                      return (
                        <li
                          key={step.id || `detail-step-${index}`}
                          ref={(el) => {
                            if (el && step.id) {
                              detailStepRefs.current.set(step.id, el);
                            } else if (step.id) {
                              detailStepRefs.current.delete(step.id);
                            }
                          }}
                          className={`gestao-pop-step-item gestao-pop-step-item--${step.type}`}
                        >
                          <div className="gestao-pop-step-item-header">
                            <span className="gestao-pop-step-index">#{index + 1}</span>
                            <span className={`gestao-badge gestao-badge--step-${step.type}`}>
                              {POP_STEP_TYPE_LABELS[step.type]}
                            </span>
                            <strong className="gestao-pop-step-title">{step.title}</strong>
                            <div className="gestao-pop-step-meta">
                              {step.responsibleRole && (
                                <span>
                                  <User size={12} aria-hidden="true" /> {step.responsibleRole}
                                </span>
                              )}
                              {typeof step.estimatedMinutes === 'number' &&
                                step.estimatedMinutes > 0 && (
                                  <span>
                                    <Clock size={12} aria-hidden="true" />{' '}
                                    {formatDurationMinutes(step.estimatedMinutes)}
                                  </span>
                                )}
                            </div>
                          </div>
                          {step.description.trim() && (
                            <p className="gestao-pop-step-desc">{step.description}</p>
                          )}
                          {step.type === 'subpop' && (
                            <div className="gestao-pop-step-branches">
                              {linkedSubPop ? (
                                <button
                                  type="button"
                                  className="gestao-flow-subpop-link"
                                  onClick={() => handleOpenSubPopInDetail(linkedSubPop.id)}
                                >
                                  <ExternalLink size={12} aria-hidden="true" />
                                  <span>
                                    {linkedSubPop.code} — {linkedSubPop.title}
                                  </span>
                                </button>
                              ) : (
                                <span className="gestao-flow-subpop-warning">
                                  <AlertTriangle size={12} aria-hidden="true" />
                                  {step.subPopId?.trim()
                                    ? 'POP vinculado indisponível'
                                    : 'Nenhum POP vinculado'}
                                </span>
                              )}
                            </div>
                          )}
                          {step.type === 'decisao' && (
                            <div className="gestao-pop-step-branches">
                              <span className="gestao-pop-branch-yes">
                                <strong>Sim:</strong> {step.conditionYesLabel?.trim() || 'Avança'}
                                {yesTargetNum !== undefined ? ` (→ Etapa #${yesTargetNum})` : ''}
                              </span>
                              <span className="gestao-pop-branch-no">
                                <strong>Não:</strong>{' '}
                                {step.conditionNoLabel?.trim() || 'Revisar / Escalar'}
                                {noTargetNum !== undefined ? ` (→ Etapa #${noTargetNum})` : ''}
                              </span>
                            </div>
                          )}
                          {step.type !== 'decisao' &&
                            step.type !== 'fim' &&
                            nextTargetNum !== undefined && (
                              <div className="gestao-pop-step-branches">
                                <span
                                  className={`gestao-pop-step-jump ${
                                    isLoop ? 'is-loop' : isJump ? 'is-skip' : ''
                                  }`}
                                >
                                  {isLoop
                                    ? `↺ Retorno para Etapa #${nextTargetNum}`
                                    : `→ Próxima: Etapa #${nextTargetNum}`}
                                </span>
                              </div>
                            )}
                        </li>
                      );
                    })}
                  </ol>
                )}
              </section>

              <section className="gestao-pop-section">
                <h4 className="gestao-subsection-title">
                  <Link2 size={15} aria-hidden="true" /> Demandas Vinculadas ({linkedDemands.length})
                </h4>
                {linkedDemands.length === 0 ? (
                  <p className="gestao-muted-text">
                    Nenhuma demanda vinculada a este POP no momento.
                  </p>
                ) : (
                  <ul className="gestao-linked-demands-list">
                    {linkedDemands.map((demand) => (
                      <li key={demand.id} className="gestao-linked-demand-item">
                        <div className="gestao-linked-demand-main">
                          <strong>{demand.title}</strong>
                          <div className="gestao-linked-demand-badges">
                            <span className={`gestao-badge gestao-badge--status-${demand.status}`}>
                              {DEMAND_STATUS_LABELS[demand.status]}
                            </span>
                            <span className={`gestao-badge gestao-badge--priority-${demand.priority}`}>
                              Prioridade: {DEMAND_PRIORITY_LABELS[demand.priority]}
                            </span>
                            <span className="gestao-badge gestao-badge--neutral">
                              Dificuldade: {DEMAND_DIFFICULTY_LABELS[demand.difficulty]}
                            </span>
                          </div>
                        </div>
                        <div className="gestao-linked-demand-meta">
                          <span>Responsável: {demand.assignedName || demand.ownerName}</span>
                          {demand.dueDate && <span>Prazo: {formatIsoToBr(demand.dueDate)}</span>}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          ) : (
            <div className="gestao-empty-state">
              <BookOpen size={36} aria-hidden="true" />
              <h3>Nenhum POP selecionado</h3>
              <p>
                Selecione um procedimento no catálogo ao lado ou crie um novo POP diretamente em tela cheia.
              </p>
              <Button variant="primary" icon={<Plus size={15} />} onClick={handleStartCreate}>
                Criar primeiro POP
              </Button>
            </div>
          )}
        </main>
      </div>

      {/* Estúdio / Fluxograma exclusivo em Tela Cheia */}
      {fullscreenOpen && (
        <PopFlowDiagram
          key={fullscreenKey}
          steps={studioSteps}
          title={studioTitle}
          availablePops={pops}
          selectedStepId={activeStepId}
          onSelectStep={handleSelectStepInStudio}
          onDeselectStep={handleDeselectStep}
          mode={studioMode}
          onModeChange={handleStudioModeChange}
          canEdit={canEditInStudio}
          editable={studioMode === 'edit'}
          isFullscreen={true}
          onFullscreenChange={handleFullscreenChangeFromDiagram}
          onConnectSteps={handleConnectSteps}
          onDeleteEdge={handleDeleteEdge}
          onQuickAddConnectedStep={handleQuickAddConnectedStep}
          onStepPositionChange={handleStepPositionChange}
          onAutoOrganize={handleAutoOrganize}
          onOpenSubPop={handleOpenSubPopInStudio}
          onNotify={onNotify}
          headerActions={
            <>
              {draft !== null && (
                <>
                  <Button
                    variant="secondary"
                    icon={<X size={14} />}
                    onClick={handleCancelDraftInStudio}
                    disabled={saving}
                  >
                    Cancelar
                  </Button>
                  <Button
                    variant="primary"
                    icon={<Save size={14} />}
                    onClick={() => void handleSaveDraft()}
                    disabled={saving}
                  >
                    {saving
                      ? 'Salvando...'
                      : draftOrigin === 'create'
                        ? 'Salvar Novo POP'
                        : 'Salvar Alterações'}
                  </Button>
                </>
              )}
              <Button
                variant="secondary"
                icon={<X size={14} />}
                onClick={handleCloseFullscreen}
                disabled={saving}
              >
                Fechar
              </Button>
            </>
          }
          renderStudioSidebar={({
            selectedStep,
            selectedStepIndex,
            graph,
            onFocusStep,
          }) => {
            if (studioMode === 'edit' && draft) {
              return (
                <PopFlowStudioSidebar
                  activeTab={rightPanelTab}
                  onChangeTab={setRightPanelTab}
                  draftFields={{
                    code: draft.code,
                    title: draft.title,
                    area: draft.area,
                    category: draft.category,
                    version: draft.version,
                    status: draft.status,
                    isShared: draft.isShared,
                    objective: draft.objective,
                  }}
                  onChangeDraftFields={handleUpdateDraftFields}
                  formError={formError}
                  selectedStep={selectedStep}
                  selectedStepIndex={selectedStepIndex}
                  allSteps={draft.steps}
                  graph={graph}
                  availablePops={pops}
                  currentPopId={editingPopId}
                  onAddStep={handleAddStep}
                  onSelectStep={onFocusStep}
                  onUpdateStep={handleUpdateStep}
                  onMoveStep={handleMoveStep}
                  onRemoveStep={handleRemoveStep}
                  onOpenSubPop={handleOpenSubPopInStudio}
                />
              );
            }
            return null;
          }}
        />
      )}

      <Modal
        isOpen={Boolean(popPendingDelete)}
        title="Excluir POP"
        kicker="Confirmação"
        message={
          popPendingDelete
            ? `Tem certeza que deseja excluir o procedimento "${popPendingDelete.code} — ${popPendingDelete.title}"? Demandas vinculadas permanecerão salvas sem o vínculo.`
            : ''
        }
        confirmLabel={saving ? 'Excluindo...' : 'Excluir POP'}
        cancelLabel="Cancelar"
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setPopPendingDelete(null)}
      />
    </div>
  );
};
