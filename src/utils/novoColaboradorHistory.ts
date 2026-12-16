import { NovoColaboradorLoginItem } from './novoColaboradorItems';

export const MAX_HISTORY_STEPS = 30;

export interface NovoColaboradorHistoryEntry {
  items: NovoColaboradorLoginItem[];
  label: string;
}

export interface NovoColaboradorHistoryState {
  past: NovoColaboradorHistoryEntry[];
  future: NovoColaboradorHistoryEntry[];
}

export function createEmptyHistoryState(): NovoColaboradorHistoryState {
  return {
    past: [],
    future: [],
  };
}

export function cloneLoginItems(items: NovoColaboradorLoginItem[]): NovoColaboradorLoginItem[] {
  return items.map((item) => ({ ...item }));
}

export function pushHistorySnapshot(
  state: NovoColaboradorHistoryState,
  currentItems: NovoColaboradorLoginItem[],
  label: string
): NovoColaboradorHistoryState {
  const nextPast = [
    ...state.past,
    {
      items: cloneLoginItems(currentItems),
      label,
    },
  ].slice(-MAX_HISTORY_STEPS);

  return {
    past: nextPast,
    future: [],
  };
}

export interface HistoryTransitionResult {
  state: NovoColaboradorHistoryState;
  items: NovoColaboradorLoginItem[];
  label: string;
}

export function undoHistory(
  state: NovoColaboradorHistoryState,
  currentItems: NovoColaboradorLoginItem[]
): HistoryTransitionResult | null {
  if (state.past.length === 0) {
    return null;
  }

  const targetEntry = state.past[state.past.length - 1];
  const nextPast = state.past.slice(0, -1);
  const nextFuture = [
    {
      items: cloneLoginItems(currentItems),
      label: targetEntry.label,
    },
    ...state.future,
  ].slice(0, MAX_HISTORY_STEPS);

  return {
    state: {
      past: nextPast,
      future: nextFuture,
    },
    items: cloneLoginItems(targetEntry.items),
    label: targetEntry.label,
  };
}

export function redoHistory(
  state: NovoColaboradorHistoryState,
  currentItems: NovoColaboradorLoginItem[]
): HistoryTransitionResult | null {
  if (state.future.length === 0) {
    return null;
  }

  const targetEntry = state.future[0];
  const nextFuture = state.future.slice(1);
  const nextPast = [
    ...state.past,
    {
      items: cloneLoginItems(currentItems),
      label: targetEntry.label,
    },
  ].slice(-MAX_HISTORY_STEPS);

  return {
    state: {
      past: nextPast,
      future: nextFuture,
    },
    items: cloneLoginItems(targetEntry.items),
    label: targetEntry.label,
  };
}
