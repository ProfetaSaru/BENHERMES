import {
  ACTIVITY_QUALIFICATION_LABELS,
  DEFAULT_KANBAN_BOARD_ID,
  DEMAND_DIFFICULTY_WEIGHT,
  DEMAND_PRIORITY_WEIGHT,
  KANBAN_COLUMNS,
  POP_STATUS_LABELS,
  POP_STEP_TYPE_LABELS,
  SCHEDULE_STATUS_LABELS,
  type DemandDifficulty,
  type DemandPriority,
  type DemandStatus,
  type GestaoDailyReport,
  type GestaoDemand,
  type GestaoKanbanBoard,
  type GestaoKanbanColumn,
  type GestaoPop,
  type GestaoScheduleItem,
  type PopStep,
} from '../types/gestao';
import type { SavedReport } from '../types/task';
import type {
  PendingResourceLinkDraft,
  ResourceLinkEntityType,
  ResourceLinkSummary,
} from '../types/resourceLinks';
import { createResourceLink, ResourceLinkApiError } from './resourceLinksApi';

export function getTodayIso(now: Date = new Date()): string {
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function getMonthKeyFromIso(dateIso: string): string {
  if (/^\d{4}-\d{2}/.test(dateIso)) {
    return dateIso.slice(0, 7);
  }
  return getTodayIso().slice(0, 7);
}

export function shiftIsoDate(dateIso: string, deltaDays: number): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, (d || 1) + deltaDays);
  return getTodayIso(dt);
}

export function formatIsoToBr(dateIso: string | null | undefined): string {
  if (!dateIso) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateIso.trim());
  if (!match) return dateIso;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export function formatDateTimeCompact(value: string | null | undefined): string {
  if (!value) return '—';
  const trimmed = value.trim();
  if (/^\d{2}:\d{2}$/.test(trimmed)) return trimmed;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})/.exec(trimmed);
  if (match) {
    return `${match[3]}/${match[2]} ${match[4]}`;
  }
  return trimmed;
}

export function normalizeReportDateToIso(rawDate: string | null | undefined): string | null {
  if (!rawDate) return null;
  const trimmed = rawDate.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  const brMatch = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(trimmed);
  if (brMatch) {
    return `${brMatch[3]}-${brMatch[2]}-${brMatch[1]}`;
  }
  const isoPrefix = /^(\d{4}-\d{2}-\d{2})T/.exec(trimmed);
  if (isoPrefix) {
    return isoPrefix[1];
  }
  return null;
}

export function isDemandOverdue(demand: Pick<GestaoDemand, 'dueDate' | 'status'>, todayIso = getTodayIso()): boolean {
  if (!demand.dueDate) return false;
  if (demand.status === 'concluida' || demand.status === 'cancelada') return false;
  return demand.dueDate < todayIso;
}

export function isDemandDueToday(demand: Pick<GestaoDemand, 'dueDate' | 'status'>, todayIso = getTodayIso()): boolean {
  if (!demand.dueDate) return false;
  if (demand.status === 'concluida' || demand.status === 'cancelada') return false;
  return demand.dueDate === todayIso;
}

export interface DemandFilterOptions {
  search?: string;
  difficulty?: DemandDifficulty | 'all';
  priority?: DemandPriority | 'all';
  status?: DemandStatus | 'all';
  assigneeId?: string | 'all';
  onlyOverdue?: boolean;
  onlyKanban?: boolean;
  kanbanBoardId?: string | 'all';
  todayIso?: string;
}

export function filterDemands(demands: GestaoDemand[], filters: DemandFilterOptions): GestaoDemand[] {
  const q = (filters.search || '').trim().toLowerCase();
  const todayIso = filters.todayIso || getTodayIso();

  return demands.filter((d) => {
    if (filters.difficulty && filters.difficulty !== 'all' && d.difficulty !== filters.difficulty) {
      return false;
    }
    if (filters.priority && filters.priority !== 'all' && d.priority !== filters.priority) {
      return false;
    }
    if (filters.status && filters.status !== 'all' && d.status !== filters.status) {
      return false;
    }
    if (filters.assigneeId && filters.assigneeId !== 'all') {
      if (d.assignedUserId !== filters.assigneeId && d.ownerUserId !== filters.assigneeId) {
        return false;
      }
    }
    if (filters.onlyOverdue && !isDemandOverdue(d, todayIso)) {
      return false;
    }
    if (filters.onlyKanban && !d.inKanban) {
      return false;
    }
    if (
      filters.kanbanBoardId &&
      filters.kanbanBoardId !== 'all' &&
      (d.kanbanBoardId || DEFAULT_KANBAN_BOARD_ID) !== filters.kanbanBoardId
    ) {
      return false;
    }
    if (q) {
      const haystack = [
        d.title,
        d.description,
        d.ownerName,
        d.assignedName || '',
        d.popCode || '',
        d.popTitle || '',
        ...d.tags,
        ...(d.resourceLinks?.map((l) => l.title) ?? []),
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

export interface DemandKanbanLocation {
  board: GestaoKanbanBoard | null;
  column: GestaoKanbanColumn | null;
  boardTitle: string;
  columnTitle: string;
}

export const DEFAULT_KANBAN_BOARD_TITLE = 'Quadro Padrão';

/**
 * Localiza o quadro e a coluna de uma demanda. Faz fallback gracioso:
 * - quadro ausente/vazio → `DEFAULT_KANBAN_BOARD_ID`;
 * - quadro não encontrado → `board = null` e título padrão (`'Quadro Padrão'` ou `'Quadro removido'`);
 * - coluna não encontrada → `column = null` e rótulo de `KANBAN_COLUMNS` (ou o próprio ID / `'—'`).
 */
export function findDemandKanbanLocation(
  demand: Pick<GestaoDemand, 'kanbanBoardId' | 'kanbanColumn'>,
  boards: readonly GestaoKanbanBoard[]
): DemandKanbanLocation {
  const boardId = demand.kanbanBoardId || DEFAULT_KANBAN_BOARD_ID;
  const board = boards.find((b) => b.id === boardId) ?? null;
  const column = board?.columns.find((c) => c.id === demand.kanbanColumn) ?? null;

  const boardTitle =
    board?.title ?? (boardId === DEFAULT_KANBAN_BOARD_ID ? DEFAULT_KANBAN_BOARD_TITLE : 'Quadro removido');
  const columnTitle =
    column?.title ??
    KANBAN_COLUMNS.find((c) => c.id === demand.kanbanColumn)?.label ??
    (demand.kanbanColumn || '—');

  return { board, column, boardTitle, columnTitle };
}

export type DemandSortField = 'priority' | 'difficulty' | 'dueDate' | 'startDate' | 'updatedAt' | 'title';
export type SortDirection = 'asc' | 'desc';

export function sortDemands(
  demands: GestaoDemand[],
  sortBy: DemandSortField = 'priority',
  direction: SortDirection = 'desc'
): GestaoDemand[] {
  const factor = direction === 'asc' ? 1 : -1;
  return [...demands].sort((a, b) => {
    let cmp = 0;
    switch (sortBy) {
      case 'priority':
        cmp = DEMAND_PRIORITY_WEIGHT[a.priority] - DEMAND_PRIORITY_WEIGHT[b.priority];
        if (cmp === 0) {
          cmp = DEMAND_DIFFICULTY_WEIGHT[a.difficulty] - DEMAND_DIFFICULTY_WEIGHT[b.difficulty];
        }
        break;
      case 'difficulty':
        cmp = DEMAND_DIFFICULTY_WEIGHT[a.difficulty] - DEMAND_DIFFICULTY_WEIGHT[b.difficulty];
        if (cmp === 0) {
          cmp = DEMAND_PRIORITY_WEIGHT[a.priority] - DEMAND_PRIORITY_WEIGHT[b.priority];
        }
        break;
      case 'dueDate': {
        const aVal = a.dueDate || '9999-12-31';
        const bVal = b.dueDate || '9999-12-31';
        cmp = aVal.localeCompare(bVal);
        break;
      }
      case 'startDate': {
        const aVal = a.startDate || '9999-12-31';
        const bVal = b.startDate || '9999-12-31';
        cmp = aVal.localeCompare(bVal);
        break;
      }
      case 'title':
        cmp = a.title.localeCompare(b.title, 'pt-BR');
        break;
      case 'updatedAt':
      default:
        cmp = a.updatedAt.localeCompare(b.updatedAt);
        break;
    }
    return cmp * factor;
  });
}

export interface PopFlowSummary {
  orderedSteps: PopStep[];
  totalEstimatedMinutes: number;
  decisionCount: number;
  actionCount: number;
}

export function buildPopFlowSummary(steps: PopStep[]): PopFlowSummary {
  const orderedSteps = [...steps].sort((a, b) => a.order - b.order);
  let totalEstimatedMinutes = 0;
  let decisionCount = 0;
  let actionCount = 0;

  for (const step of orderedSteps) {
    if (typeof step.estimatedMinutes === 'number' && Number.isFinite(step.estimatedMinutes) && step.estimatedMinutes > 0) {
      totalEstimatedMinutes += step.estimatedMinutes;
    }
    if (step.type === 'decisao') decisionCount += 1;
    if (step.type === 'acao') actionCount += 1;
  }

  return {
    orderedSteps,
    totalEstimatedMinutes,
    decisionCount,
    actionCount,
  };
}

export function formatPopAsMarkdown(pop: GestaoPop): string {
  const summary = buildPopFlowSummary(pop.steps);
  const lines: string[] = [
    `# ${pop.code} — ${pop.title}`,
    '',
    `- **Área:** ${pop.area} | **Categoria:** ${pop.category}`,
    `- **Versão:** ${pop.version} | **Status:** ${POP_STATUS_LABELS[pop.status]}`,
    `- **Responsável:** ${pop.ownerName}`,
    summary.totalEstimatedMinutes > 0
      ? `- **Tempo total estimado:** ${formatDurationMinutes(summary.totalEstimatedMinutes)}`
      : '- **Tempo total estimado:** Não informado',
  ];

  if (pop.objective.trim()) {
    lines.push('', '## Objetivo', pop.objective.trim());
  }

  lines.push('', '## Fluxo e Etapas');
  if (summary.orderedSteps.length === 0) {
    lines.push('_Nenhuma etapa cadastrada._');
  } else {
    const stepNumberById = new Map<string, number>();
    summary.orderedSteps.forEach((s, i) => {
      stepNumberById.set(s.id, i + 1);
    });

    summary.orderedSteps.forEach((step, idx) => {
      const tipo = POP_STEP_TYPE_LABELS[step.type] ?? step.type;
      const tempo = step.estimatedMinutes ? ` (${step.estimatedMinutes} min)` : '';
      const resp = step.responsibleRole ? ` · Responsável: ${step.responsibleRole}` : '';
      lines.push(`${idx + 1}. **[${tipo}] ${step.title}**${tempo}${resp}`);
      if (step.description.trim()) {
        lines.push(`   ${step.description.trim()}`);
      }
      if (step.type === 'decisao') {
        const yesLabel = step.conditionYesLabel?.trim();
        const noLabel = step.conditionNoLabel?.trim();
        const yesTargetNum = step.conditionYesStepId ? stepNumberById.get(step.conditionYesStepId) : undefined;
        const noTargetNum = step.conditionNoStepId ? stepNumberById.get(step.conditionNoStepId) : undefined;
        const yesText =
          yesTargetNum !== undefined
            ? `${yesLabel || 'Avança'} → Etapa #${yesTargetNum}`
            : yesLabel || 'Sim → Avança';
        const noText =
          noTargetNum !== undefined
            ? `${noLabel || 'Revisar/Escalar'} → Etapa #${noTargetNum}`
            : noLabel || 'Não → Revisar/Escalar';
        lines.push(`   - Sim: ${yesText}`);
        lines.push(`   - Não: ${noText}`);
      } else if (step.type !== 'fim') {
        const nextTargetNum = step.nextStepId ? stepNumberById.get(step.nextStepId) : undefined;
        if (nextTargetNum !== undefined && nextTargetNum !== idx + 2) {
          lines.push(`   - → Próxima: Etapa #${nextTargetNum}`);
        }
        if (step.type === 'subpop' && step.subPopId?.trim()) {
          lines.push(`   - Subprocesso vinculado: ${step.subPopId.trim()}`);
        }
      }
    });
  }

  return lines.join('\n');
}

export interface CalendarCell {
  dateIso: string;
  displayDateBr: string;
  dayNumber: number;
  isCurrentMonth: boolean;
  isToday: boolean;
  isWeekend: boolean;
}

export function buildCalendarMonthGrid(
  year: number,
  monthZeroBased: number,
  todayIso: string = getTodayIso()
): CalendarCell[] {
  const firstDayOfMonth = new Date(year, monthZeroBased, 1);
  const startWeekday = firstDayOfMonth.getDay(); // 0 = Domingo
  const startDate = new Date(year, monthZeroBased, 1 - startWeekday);
  const cells: CalendarCell[] = [];

  for (let i = 0; i < 42; i++) {
    const current = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate() + i);
    const dateIso = getTodayIso(current);
    const weekday = current.getDay();
    cells.push({
      dateIso,
      displayDateBr: formatIsoToBr(dateIso),
      dayNumber: current.getDate(),
      isCurrentMonth: current.getMonth() === monthZeroBased && current.getFullYear() === year,
      isToday: dateIso === todayIso,
      isWeekend: weekday === 0 || weekday === 6,
    });
  }

  return cells;
}

export function matchSavedReportsByDate(savedReports: SavedReport[], dateIso: string): SavedReport[] {
  const normalizedTarget = normalizeReportDateToIso(dateIso);
  if (!normalizedTarget) return [];
  return savedReports.filter((report) => {
    const byDisplay = normalizeReportDateToIso(report.displayDate);
    if (byDisplay) return byDisplay === normalizedTarget;
    const byCreated = normalizeReportDateToIso(report.createdAt);
    return byCreated === normalizedTarget;
  });
}

export function getScheduleDurationMinutes(
  date: string,
  startedAt: string | null | undefined,
  completedAt: string | null | undefined
): number | null {
  if (!startedAt || !completedAt) return null;
  const toIso = (val: string) =>
    /^\d{2}:\d{2}$/.test(val.trim()) ? `${date}T${val.trim()}:00` : val.trim();
  const startMs = Date.parse(toIso(startedAt));
  const endMs = Date.parse(toIso(completedAt));
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) return null;
  return Math.round((endMs - startMs) / 60000);
}

export function formatDurationMinutes(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || minutes < 0) return '—';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rem = minutes % 60;
  return rem === 0 ? `${hours}h` : `${hours}h ${rem}min`;
}

export interface GeneratedDailyReportDraft {
  summary: string;
  accomplishments: string;
  blockers: string;
  nextSteps: string;
}

export function generateDailyReportDraftFromSchedule(
  dateIso: string,
  items: GestaoScheduleItem[]
): GeneratedDailyReportDraft {
  const dateBr = formatIsoToBr(dateIso);
  const total = items.length;
  const completed = items.filter((i) => i.status === 'concluida');
  const partial = items.filter((i) => i.status === 'parcial');
  const pendingOrRescheduled = items.filter(
    (i) => i.status === 'pendente' || i.status === 'em_andamento' || i.status === 'reagendada'
  );
  const blockedOrNotMet = items.filter(
    (i) => i.qualification === 'nao_atendida' || i.status === 'cancelada'
  );

  const summary =
    total === 0
      ? `Registro diário de ${dateBr}. Nenhuma pendência cadastrada no cronograma.`
      : `Relatório de ${dateBr}: ${completed.length} de ${total} atividades concluídas` +
        (partial.length > 0 ? `, ${partial.length} parciais` : '') +
        (pendingOrRescheduled.length > 0 ? `, ${pendingOrRescheduled.length} pendentes/reagendadas.` : '.');

  const formatLine = (item: GestaoScheduleItem): string => {
    const period =
      item.startedAt || item.completedAt
        ? ` [${formatDateTimeCompact(item.startedAt)} → ${formatDateTimeCompact(item.completedAt)}]`
        : '';
    const qual = item.qualification
      ? ` · Qualificação: ${ACTIVITY_QUALIFICATION_LABELS[item.qualification]}${
          item.qualificationScore ? ` (${item.qualificationScore}/5)` : ''
        }`
      : '';
    const obs = item.qualificationNotes.trim() ? ` — ${item.qualificationNotes.trim()}` : '';
    return `- [${SCHEDULE_STATUS_LABELS[item.status]}] ${item.title}${period}${qual}${obs}`;
  };

  const accomplishments = [...completed, ...partial].map(formatLine).join('\n');

  const blockers = blockedOrNotMet
    .map((item) => {
      const reason = item.qualificationNotes.trim() || item.notes.trim() || 'Sem observação registrada.';
      return `- ${item.title}: ${reason}`;
    })
    .join('\n');

  const nextSteps = pendingOrRescheduled
    .map((item) => `- ${item.title} (${SCHEDULE_STATUS_LABELS[item.status]})`)
    .join('\n');

  return {
    summary,
    accomplishments,
    blockers,
    nextSteps,
  };
}

export function formatDailyReportAsText(report: GestaoDailyReport): string {
  const lines: string[] = [
    `RELATÓRIO DIÁRIO — ${formatIsoToBr(report.date)}`,
    `Responsável: ${report.userName}`,
    '',
    'RESUMO:',
    report.summary || '—',
  ];
  if (report.accomplishments.trim()) {
    lines.push('', 'ENTREGAS E ATIVIDADES REALIZADAS:', report.accomplishments.trim());
  }
  if (report.blockers.trim()) {
    lines.push('', 'IMPEDIMENTOS / OBSERVAÇÕES:', report.blockers.trim());
  }
  if (report.nextSteps.trim()) {
    lines.push('', 'PRÓXIMOS PASSOS:', report.nextSteps.trim());
  }
  return lines.join('\n');
}

/**
 * Vincula referências em fila logo após a criação de uma entidade (ex.: Demanda/Card Kanban),
 * consolidando os vínculos criados sem abortar o fluxo em caso de falha parcial.
 */
export async function attachDraftResourceLinks(
  entityType: ResourceLinkEntityType,
  entityId: string,
  draftLinks: readonly PendingResourceLinkDraft[],
  existingLinks: readonly ResourceLinkSummary[] = []
): Promise<{ attachedLinks: ResourceLinkSummary[]; failedCount: number }> {
  const attachedLinks: ResourceLinkSummary[] = [...existingLinks];
  let failedCount = 0;

  for (const draft of draftLinks) {
    try {
      const link = await createResourceLink({
        entityType,
        entityId,
        resourceType: draft.resourceType,
        resourceId: draft.resourceId,
      });
      if (!attachedLinks.some((item) => item.id === link.id)) {
        attachedLinks.push(link);
      }
    } catch (err) {
      if (
        err instanceof ResourceLinkApiError &&
        (err.status === 409 || err.code === 'already_linked') &&
        err.existingLink
      ) {
        if (!attachedLinks.some((item) => item.id === err.existingLink?.id)) {
          attachedLinks.push(err.existingLink);
        }
      } else {
        failedCount += 1;
      }
    }
  }

  return { attachedLinks, failedCount };
}
