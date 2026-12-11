import { useState, useEffect, useCallback } from 'react';
import {
  BasesListResponse,
  CreateGeneratedBaseMetadata,
  RenameGeneratedBaseInput,
  StoredGeneratedBase,
} from '../types/bases';
import { apiRequest, getStoredAuthToken } from '../utils/apiClient';

export interface CreateBaseParams {
  csvBytes: Uint8Array;
  baseName: string;
  includeDate: boolean;
  includeTime: boolean;
  includeTimestamp?: boolean;
  timestampSuffix?: string | null;
  rowCount: number;
  sourceFileNames: string[];
}

interface BaseMutationResponse {
  base: StoredGeneratedBase;
  recentBaseNames: string[];
}

export function useBases() {
  const [bases, setBases] = useState<StoredGeneratedBase[]>([]);
  const [recentBaseNames, setRecentBaseNames] = useState<string[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const fetchBasesList = useCallback(async (isActive?: () => boolean) => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<BasesListResponse>('/api/bases');
      if (isActive && !isActive()) return;
      setBases(Array.isArray(data?.bases) ? data.bases : []);
      setRecentBaseNames(Array.isArray(data?.recentBaseNames) ? data.recentBaseNames : []);
    } catch (err: unknown) {
      if (isActive && !isActive()) return;
      const message = err instanceof Error ? err.message : 'Erro ao carregar bases geradas.';
      setError(message);
    } finally {
      if (!isActive || isActive()) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    let active = true;
    void fetchBasesList(() => active);
    return () => {
      active = false;
    };
  }, [fetchBasesList]);

  const refreshBases = useCallback(async (): Promise<void> => {
    await fetchBasesList();
  }, [fetchBasesList]);

  const createBase = useCallback(async (params: CreateBaseParams): Promise<StoredGeneratedBase> => {
    setSaving(true);
    setError(null);
    try {
      const token = getStoredAuthToken();
      const meta: CreateGeneratedBaseMetadata = {
        baseName: params.baseName,
        includeDate: params.includeDate,
        includeTime: params.includeTime,
        includeTimestamp: params.includeDate || params.includeTime,
        timestampSuffix: params.timestampSuffix ?? null,
        rowCount: params.rowCount,
        sourceFileNames: params.sourceFileNames,
      };

      const body = new Blob([new Uint8Array(params.csvBytes)], {
        type: 'text/csv;charset=utf-8',
      });

      const response = await fetch('/api/bases', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'x-base-meta': encodeURIComponent(JSON.stringify(meta)),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body,
      });

      const data = (await response.json().catch(() => ({}))) as Partial<BaseMutationResponse> & {
        erro?: string;
      };

      if (!response.ok || !data.base) {
        throw new Error(data?.erro || `Erro HTTP ${response.status}`);
      }

      const createdBase = data.base;
      setBases((prev) => [createdBase, ...prev.filter((item) => item.id !== createdBase.id)]);
      if (Array.isArray(data.recentBaseNames)) {
        setRecentBaseNames(data.recentBaseNames);
      }

      return createdBase;
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Erro ao gerar e salvar a base.';
      setError(message);
      throw err instanceof Error ? err : new Error(message);
    } finally {
      setSaving(false);
    }
  }, []);

  const renameBase = useCallback(
    async (id: string, input: RenameGeneratedBaseInput): Promise<StoredGeneratedBase> => {
      setSaving(true);
      setError(null);
      try {
        const data = await apiRequest<BaseMutationResponse>(
          `/api/bases/${encodeURIComponent(id)}`,
          {
            method: 'PUT',
            body: input,
          }
        );

        setBases((prev) => prev.map((item) => (item.id === id ? data.base : item)));
        if (Array.isArray(data?.recentBaseNames)) {
          setRecentBaseNames(data.recentBaseNames);
        }

        return data.base;
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Erro ao renomear a base.';
        setError(message);
        throw err instanceof Error ? err : new Error(message);
      } finally {
        setSaving(false);
      }
    },
    []
  );

  const deleteBase = useCallback(async (id: string): Promise<void> => {
    setSaving(true);
    setError(null);
    try {
      await apiRequest(`/api/bases/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      setBases((prev) => prev.filter((item) => item.id !== id));
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Erro ao excluir a base.';
      setError(message);
      throw err instanceof Error ? err : new Error(message);
    } finally {
      setSaving(false);
    }
  }, []);

  const downloadBase = useCallback(async (base: StoredGeneratedBase): Promise<void> => {
    setError(null);
    const token = getStoredAuthToken();
    const response = await fetch(`/api/bases/${encodeURIComponent(base.id)}/download`, {
      method: 'GET',
      credentials: 'same-origin',
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });

    if (!response.ok) {
      const data = (await response.json().catch(() => ({}))) as { erro?: string };
      const message = data?.erro || `Erro HTTP ${response.status} ao baixar a base.`;
      setError(message);
      throw new Error(message);
    }

    // Preserva exatamente os bytes retornados pelo servidor (sem BOM extra)
    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);

    try {
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = base.name;
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }, []);

  return {
    bases,
    recentBaseNames,
    loading,
    saving,
    error,
    refreshBases,
    createBase,
    renameBase,
    deleteBase,
    downloadBase,
  };
}
