import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from '../utils/apiClient';
import { getMonthKeyFromIso, getTodayIso } from '../utils/gestao';
import type { ResourceLinkSummary } from '../types/resourceLinks';
import type {
  CreateDemandInput,
  CreateKanbanBoardInput,
  CreateKanbanColumnInput,
  DeleteKanbanBoardInput,
  DeleteKanbanColumnInput,
  GestaoKanbanBoard,
  GestaoKanbanColumn,
  UpdateKanbanBoardInput,
  UpdateKanbanColumnInput,
  CreatePopInput,
  CreateScheduleItemInput,
  GestaoDailyReport,
  GestaoDemand,
  GestaoOverviewResponse,
  GestaoPop,
  GestaoScheduleItem,
  GestaoTeamUser,
  UpdateDemandInput,
  UpdateKanbanInput,
  UpdatePopInput,
  UpdateScheduleItemInput,
  UpsertDailyReportInput,
} from '../types/gestao';

export interface UseGestaoOptions {
  onDemandsChanged?: () => void;
}

export interface UseGestaoReturn {
  demands: GestaoDemand[];
  pops: GestaoPop[];
  scheduleItems: GestaoScheduleItem[];
  dailyReports: GestaoDailyReport[];
  teamUsers: GestaoTeamUser[];
  assignableUsers: GestaoTeamUser[];
  kanbanBoards: GestaoKanbanBoard[];
  selectedDate: string;
  selectedMonth: string;
  selectedUserId: string;
  loading: boolean;
  saving: boolean;
  error: string | null;
  setSelectedDate: (dateIso: string) => void;
  setSelectedMonth: (monthKey: string) => void;
  setSelectedUserId: (userId: string) => void;
  refresh: (overrides?: { month?: string; date?: string; userId?: string }) => Promise<void>;
  createDemand: (input: CreateDemandInput) => Promise<GestaoDemand>;
  updateDemand: (id: string, input: UpdateDemandInput) => Promise<GestaoDemand>;
  updateDemandKanban: (id: string, input: UpdateKanbanInput) => Promise<GestaoDemand>;
  deleteDemand: (id: string) => Promise<void>;
  createKanbanBoard: (input: CreateKanbanBoardInput) => Promise<GestaoKanbanBoard>;
  updateKanbanBoard: (boardId: string, input: UpdateKanbanBoardInput) => Promise<GestaoKanbanBoard>;
  deleteKanbanBoard: (
    boardId: string,
    options?: DeleteKanbanBoardInput
  ) => Promise<{ movedCount: number; unlinkedCount: number }>;
  createKanbanColumn: (
    boardId: string,
    input: CreateKanbanColumnInput
  ) => Promise<{ board: GestaoKanbanBoard; column: GestaoKanbanColumn }>;
  updateKanbanColumn: (
    boardId: string,
    columnId: string,
    input: UpdateKanbanColumnInput
  ) => Promise<{ board: GestaoKanbanBoard; column: GestaoKanbanColumn }>;
  reorderKanbanColumns: (boardId: string, columnIds: string[]) => Promise<GestaoKanbanBoard>;
  deleteKanbanColumn: (
    boardId: string,
    columnId: string,
    options?: DeleteKanbanColumnInput
  ) => Promise<{ board: GestaoKanbanBoard; movedCount: number }>;
  createPop: (input: CreatePopInput) => Promise<GestaoPop>;
  updatePop: (id: string, input: UpdatePopInput) => Promise<GestaoPop>;
  deletePop: (id: string) => Promise<void>;
  createScheduleItem: (input: CreateScheduleItemInput) => Promise<GestaoScheduleItem>;
  updateScheduleItem: (id: string, input: UpdateScheduleItemInput) => Promise<GestaoScheduleItem>;
  deleteScheduleItem: (id: string) => Promise<void>;
  upsertDailyReport: (input: UpsertDailyReportInput) => Promise<GestaoDailyReport>;
  deleteDailyReport: (id: string) => Promise<void>;
  setEntityResourceLinks: (
    entityType: 'demand' | 'pop' | 'schedule_item',
    entityId: string,
    links: ResourceLinkSummary[]
  ) => void;
}

export function useGestao(
  currentUserId?: string | null,
  options?: UseGestaoOptions
): UseGestaoReturn {
  const onDemandsChangedRef = useRef(options?.onDemandsChanged);
  useEffect(() => {
    onDemandsChangedRef.current = options?.onDemandsChanged;
  }, [options?.onDemandsChanged]);
  const [selectedDate, setSelectedDateState] = useState<string>(() => getTodayIso());
  const [selectedMonth, setSelectedMonthState] = useState<string>(() => getMonthKeyFromIso(getTodayIso()));
  const [selectedUserId, setSelectedUserId] = useState<string>('all');

  const [demands, setDemands] = useState<GestaoDemand[]>([]);
  const [pops, setPops] = useState<GestaoPop[]>([]);
  const [scheduleItems, setScheduleItems] = useState<GestaoScheduleItem[]>([]);
  const [dailyReports, setDailyReports] = useState<GestaoDailyReport[]>([]);
  const [teamUsers, setTeamUsers] = useState<GestaoTeamUser[]>([]);
  const [assignableUsers, setAssignableUsers] = useState<GestaoTeamUser[]>([]);
  const [kanbanBoards, setKanbanBoards] = useState<GestaoKanbanBoard[]>([]);

  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const setSelectedDate = useCallback((dateIso: string) => {
    setSelectedDateState(dateIso);
    const nextMonth = getMonthKeyFromIso(dateIso);
    setSelectedMonthState((prev) => (prev === nextMonth ? prev : nextMonth));
  }, []);

  const setSelectedMonth = useCallback((monthKey: string) => {
    setSelectedMonthState(monthKey);
  }, []);

  const refresh = useCallback(
    async (overrides?: { month?: string; date?: string; userId?: string }) => {
      if (!currentUserId) return;
      const month = overrides?.month ?? selectedMonth;
      const date = overrides?.date ?? selectedDate;
      const userId = overrides?.userId ?? selectedUserId;

      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams();
        if (month) params.set('month', month);
        if (date) params.set('date', date);
        if (userId && userId !== 'all') params.set('userId', userId);

        const data = await apiRequest<GestaoOverviewResponse>(
          `/api/gestao/overview?${params.toString()}`
        );
        setDemands(Array.isArray(data.demands) ? data.demands : []);
        setPops(Array.isArray(data.pops) ? data.pops : []);
        setScheduleItems(Array.isArray(data.scheduleItems) ? data.scheduleItems : []);
        setDailyReports(Array.isArray(data.dailyReports) ? data.dailyReports : []);
        setTeamUsers(Array.isArray(data.teamUsers) ? data.teamUsers : []);
        setAssignableUsers(Array.isArray(data.assignableUsers) ? data.assignableUsers : []);
        setKanbanBoards(Array.isArray(data.kanbanBoards) ? data.kanbanBoards : []);
      } catch (err: any) {
        setError(err?.message || 'Erro ao carregar dados do Hub de Gestão.');
      } finally {
        setLoading(false);
      }
    },
    [currentUserId, selectedMonth, selectedDate, selectedUserId]
  );

  useEffect(() => {
    if (!currentUserId) return;
    void refresh();
  }, [currentUserId, selectedMonth, selectedUserId, refresh]);

  const createDemand = useCallback(async (input: CreateDemandInput): Promise<GestaoDemand> => {
    setSaving(true);
    try {
      const res = await apiRequest<{ demand: GestaoDemand }>('/api/gestao/demands', {
        method: 'POST',
        body: input,
      });
      setDemands((prev) => [res.demand, ...prev]);
      onDemandsChangedRef.current?.();
      return res.demand;
    } finally {
      setSaving(false);
    }
  }, []);

  const updateDemand = useCallback(
    async (id: string, input: UpdateDemandInput): Promise<GestaoDemand> => {
      setSaving(true);
      try {
        const res = await apiRequest<{ demand: GestaoDemand }>(
          `/api/gestao/demands/${encodeURIComponent(id)}`,
          { method: 'PUT', body: input }
        );
        setDemands((prev) => prev.map((item) => (item.id === id ? res.demand : item)));
        onDemandsChangedRef.current?.();
        return res.demand;
      } finally {
        setSaving(false);
      }
    },
    []
  );

  const updateDemandKanban = useCallback(
    async (id: string, input: UpdateKanbanInput): Promise<GestaoDemand> => {
      setSaving(true);
      try {
        const res = await apiRequest<{ demand: GestaoDemand }>(
          `/api/gestao/demands/${encodeURIComponent(id)}/kanban`,
          { method: 'PUT', body: input }
        );
        setDemands((prev) => prev.map((item) => (item.id === id ? res.demand : item)));
        onDemandsChangedRef.current?.();
        return res.demand;
      } finally {
        setSaving(false);
      }
    },
    []
  );

  const deleteDemand = useCallback(async (id: string): Promise<void> => {
    setSaving(true);
    try {
      await apiRequest(`/api/gestao/demands/${encodeURIComponent(id)}`, { method: 'DELETE' });
      setDemands((prev) => prev.filter((item) => item.id !== id));
      onDemandsChangedRef.current?.();
    } finally {
      setSaving(false);
    }
  }, []);

  const replaceBoard = useCallback((board: GestaoKanbanBoard) => {
    setKanbanBoards((prev) =>
      prev.some((b) => b.id === board.id)
        ? prev.map((b) => (b.id === board.id ? board : b))
        : [...prev, board]
    );
  }, []);

  /** Recarrega apenas as demandas (usado após mover/desvincular cards em exclusões). */
  const reloadDemands = useCallback(async () => {
    try {
      const res = await apiRequest<{ demands: GestaoDemand[] }>('/api/gestao/demands');
      if (Array.isArray(res?.demands)) setDemands(res.demands);
    } catch {
      // mantém estado atual; o próximo refresh sincroniza
    }
  }, []);

  const createKanbanBoard = useCallback(
    async (input: CreateKanbanBoardInput): Promise<GestaoKanbanBoard> => {
      setSaving(true);
      try {
        const res = await apiRequest<{ board: GestaoKanbanBoard }>('/api/gestao/kanban/boards', {
          method: 'POST',
          body: input,
        });
        replaceBoard(res.board);
        return res.board;
      } finally {
        setSaving(false);
      }
    },
    [replaceBoard]
  );

  const updateKanbanBoard = useCallback(
    async (boardId: string, input: UpdateKanbanBoardInput): Promise<GestaoKanbanBoard> => {
      setSaving(true);
      try {
        const res = await apiRequest<{ board: GestaoKanbanBoard }>(
          `/api/gestao/kanban/boards/${encodeURIComponent(boardId)}`,
          { method: 'PUT', body: input }
        );
        replaceBoard(res.board);
        return res.board;
      } finally {
        setSaving(false);
      }
    },
    [replaceBoard]
  );

  const deleteKanbanBoard = useCallback(
    async (
      boardId: string,
      options?: DeleteKanbanBoardInput
    ): Promise<{ movedCount: number; unlinkedCount: number }> => {
      setSaving(true);
      try {
        const params = new URLSearchParams();
        if (options?.cardAction) params.set('cardAction', options.cardAction);
        if (options?.targetBoardId) params.set('targetBoardId', options.targetBoardId);
        const qs = params.toString();
        const res = await apiRequest<{ movedCount?: number; unlinkedCount?: number }>(
          `/api/gestao/kanban/boards/${encodeURIComponent(boardId)}${qs ? `?${qs}` : ''}`,
          { method: 'DELETE', body: options ?? {} }
        );
        setKanbanBoards((prev) => prev.filter((b) => b.id !== boardId));
        await reloadDemands();
        onDemandsChangedRef.current?.();
        return {
          movedCount: Number(res?.movedCount) || 0,
          unlinkedCount: Number(res?.unlinkedCount) || 0,
        };
      } finally {
        setSaving(false);
      }
    },
    [reloadDemands]
  );

  const createKanbanColumn = useCallback(
    async (
      boardId: string,
      input: CreateKanbanColumnInput
    ): Promise<{ board: GestaoKanbanBoard; column: GestaoKanbanColumn }> => {
      setSaving(true);
      try {
        const res = await apiRequest<{ board: GestaoKanbanBoard; column: GestaoKanbanColumn }>(
          `/api/gestao/kanban/boards/${encodeURIComponent(boardId)}/columns`,
          { method: 'POST', body: input }
        );
        replaceBoard(res.board);
        return res;
      } finally {
        setSaving(false);
      }
    },
    [replaceBoard]
  );

  const updateKanbanColumn = useCallback(
    async (
      boardId: string,
      columnId: string,
      input: UpdateKanbanColumnInput
    ): Promise<{ board: GestaoKanbanBoard; column: GestaoKanbanColumn }> => {
      setSaving(true);
      try {
        const res = await apiRequest<{ board: GestaoKanbanBoard; column: GestaoKanbanColumn }>(
          `/api/gestao/kanban/boards/${encodeURIComponent(boardId)}/columns/${encodeURIComponent(columnId)}`,
          { method: 'PUT', body: input }
        );
        replaceBoard(res.board);
        // O status mapeado pode ter mudado; sincroniza as demandas da coluna.
        if (input.mappedStatus !== undefined) {
          await reloadDemands();
          onDemandsChangedRef.current?.();
        }
        return res;
      } finally {
        setSaving(false);
      }
    },
    [replaceBoard, reloadDemands]
  );

  const reorderKanbanColumns = useCallback(
    async (boardId: string, columnIds: string[]): Promise<GestaoKanbanBoard> => {
      setSaving(true);
      try {
        const res = await apiRequest<{ board: GestaoKanbanBoard }>(
          `/api/gestao/kanban/boards/${encodeURIComponent(boardId)}/columns/reorder`,
          { method: 'PUT', body: { columnIds } }
        );
        replaceBoard(res.board);
        return res.board;
      } finally {
        setSaving(false);
      }
    },
    [replaceBoard]
  );

  const deleteKanbanColumn = useCallback(
    async (
      boardId: string,
      columnId: string,
      options?: DeleteKanbanColumnInput
    ): Promise<{ board: GestaoKanbanBoard; movedCount: number }> => {
      setSaving(true);
      try {
        const qs = options?.targetColumnId
          ? `?targetColumnId=${encodeURIComponent(options.targetColumnId)}`
          : '';
        const res = await apiRequest<{ board: GestaoKanbanBoard; movedCount?: number }>(
          `/api/gestao/kanban/boards/${encodeURIComponent(boardId)}/columns/${encodeURIComponent(columnId)}${qs}`,
          { method: 'DELETE', body: options ?? {} }
        );
        replaceBoard(res.board);
        const movedCount = Number(res?.movedCount) || 0;
        if (movedCount > 0) await reloadDemands();
        onDemandsChangedRef.current?.();
        return { board: res.board, movedCount };
      } finally {
        setSaving(false);
      }
    },
    [replaceBoard, reloadDemands]
  );

  const createPop = useCallback(async (input: CreatePopInput): Promise<GestaoPop> => {
    setSaving(true);
    try {
      const res = await apiRequest<{ pop: GestaoPop }>('/api/gestao/pops', {
        method: 'POST',
        body: input,
      });
      setPops((prev) => [res.pop, ...prev]);
      return res.pop;
    } finally {
      setSaving(false);
    }
  }, []);

  const updatePop = useCallback(async (id: string, input: UpdatePopInput): Promise<GestaoPop> => {
    setSaving(true);
    try {
      const res = await apiRequest<{ pop: GestaoPop }>(
        `/api/gestao/pops/${encodeURIComponent(id)}`,
        { method: 'PUT', body: input }
      );
      setPops((prev) => prev.map((item) => (item.id === id ? res.pop : item)));
      return res.pop;
    } finally {
      setSaving(false);
    }
  }, []);

  const deletePop = useCallback(async (id: string): Promise<void> => {
    setSaving(true);
    try {
      await apiRequest(`/api/gestao/pops/${encodeURIComponent(id)}`, { method: 'DELETE' });
      setPops((prev) => prev.filter((item) => item.id !== id));
    } finally {
      setSaving(false);
    }
  }, []);

  const createScheduleItem = useCallback(
    async (input: CreateScheduleItemInput): Promise<GestaoScheduleItem> => {
      setSaving(true);
      try {
        const res = await apiRequest<{ item: GestaoScheduleItem }>('/api/gestao/schedule', {
          method: 'POST',
          body: input,
        });
        setScheduleItems((prev) => [...prev, res.item]);
        return res.item;
      } finally {
        setSaving(false);
      }
    },
    []
  );

  const updateScheduleItem = useCallback(
    async (id: string, input: UpdateScheduleItemInput): Promise<GestaoScheduleItem> => {
      setSaving(true);
      try {
        const res = await apiRequest<{ item: GestaoScheduleItem }>(
          `/api/gestao/schedule/${encodeURIComponent(id)}`,
          { method: 'PUT', body: input }
        );
        setScheduleItems((prev) => prev.map((item) => (item.id === id ? res.item : item)));
        return res.item;
      } finally {
        setSaving(false);
      }
    },
    []
  );

  const deleteScheduleItem = useCallback(async (id: string): Promise<void> => {
    setSaving(true);
    try {
      await apiRequest(`/api/gestao/schedule/${encodeURIComponent(id)}`, { method: 'DELETE' });
      setScheduleItems((prev) => prev.filter((item) => item.id !== id));
    } finally {
      setSaving(false);
    }
  }, []);

  const upsertDailyReport = useCallback(
    async (input: UpsertDailyReportInput): Promise<GestaoDailyReport> => {
      setSaving(true);
      try {
        const res = await apiRequest<{ report: GestaoDailyReport }>('/api/gestao/daily-reports', {
          method: 'PUT',
          body: input,
        });
        setDailyReports((prev) => {
          const exists = prev.some((r) => r.id === res.report.id);
          if (exists) {
            return prev.map((r) => (r.id === res.report.id ? res.report : r));
          }
          return [res.report, ...prev];
        });
        return res.report;
      } finally {
        setSaving(false);
      }
    },
    []
  );

  const deleteDailyReport = useCallback(async (id: string): Promise<void> => {
    setSaving(true);
    try {
      await apiRequest(`/api/gestao/daily-reports/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      setDailyReports((prev) => prev.filter((r) => r.id !== id));
    } finally {
      setSaving(false);
    }
  }, []);

  const setEntityResourceLinks = useCallback(
    (
      entityType: 'demand' | 'pop' | 'schedule_item',
      entityId: string,
      links: ResourceLinkSummary[]
    ) => {
      if (entityType === 'demand') {
        setDemands((prev) =>
          prev.map((d) => (d.id === entityId ? { ...d, resourceLinks: links } : d))
        );
        onDemandsChangedRef.current?.();
        return;
      }
      if (entityType === 'pop') {
        setPops((prev) =>
          prev.map((p) => (p.id === entityId ? { ...p, resourceLinks: links } : p))
        );
        return;
      }
      if (entityType === 'schedule_item') {
        setScheduleItems((prev) =>
          prev.map((s) => (s.id === entityId ? { ...s, resourceLinks: links } : s))
        );
      }
    },
    []
  );

  return {
    demands,
    pops,
    scheduleItems,
    dailyReports,
    teamUsers,
    assignableUsers,
    kanbanBoards,
    selectedDate,
    selectedMonth,
    selectedUserId,
    loading,
    saving,
    error,
    setSelectedDate,
    setSelectedMonth,
    setSelectedUserId,
    refresh,
    createDemand,
    updateDemand,
    updateDemandKanban,
    deleteDemand,
    createKanbanBoard,
    updateKanbanBoard,
    deleteKanbanBoard,
    createKanbanColumn,
    updateKanbanColumn,
    reorderKanbanColumns,
    deleteKanbanColumn,
    createPop,
    updatePop,
    deletePop,
    createScheduleItem,
    updateScheduleItem,
    deleteScheduleItem,
    upsertDailyReport,
    deleteDailyReport,
    setEntityResourceLinks,
  };
}
