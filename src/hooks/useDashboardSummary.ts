import { useState, useEffect, useCallback } from 'react';
import { DashboardSummary } from '../types/dashboard';
import { apiRequest } from '../utils/apiClient';

export function useDashboardSummary(userId?: string | null) {
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const fetchSummary = useCallback(
    async (silent = false) => {
      if (!userId) {
        setSummary(null);
        setIsLoading(false);
        return;
      }
      if (silent) {
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
      }
      try {
        const res = await apiRequest<{ summary: DashboardSummary }>('/api/dashboard/summary');
        setSummary(res.summary);
        setError(null);
      } catch (err: any) {
        setError(err?.message || 'Não foi possível carregar o resumo do painel.');
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [userId]
  );

  useEffect(() => {
    void fetchSummary(false);
  }, [fetchSummary]);

  const refresh = useCallback(() => {
    return fetchSummary(true);
  }, [fetchSummary]);

  return {
    summary,
    isLoading,
    isRefreshing,
    error,
    refresh,
  };
}
