import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Modal } from './Modal';

export interface ConfirmOptions {
  title: string;
  message: string;
  kicker?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'danger' | 'primary';
}

type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

interface QueueItem {
  options: ConfirmOptions;
  resolve: (value: boolean) => void;
}

const ConfirmContext = createContext<ConfirmFn | null>(null);

export const ConfirmDialogProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [current, setCurrent] = useState<QueueItem | null>(null);
  const queueRef = useRef<QueueItem[]>([]);
  const currentRef = useRef<QueueItem | null>(null);
  currentRef.current = current;

  const confirm = useCallback<ConfirmFn>(
    (options) =>
      new Promise<boolean>((resolve) => {
        const item = { options, resolve };
        if (currentRef.current) {
          queueRef.current.push(item);
        } else {
          currentRef.current = item;
          setCurrent(item);
        }
      }),
    []
  );

  const settle = useCallback((value: boolean) => {
    const item = currentRef.current;
    if (!item) return;
    item.resolve(value);
    const next = queueRef.current.shift() ?? null;
    currentRef.current = next;
    setCurrent(next);
  }, []);

  // Ao desmontar, resolve pendentes como false
  useEffect(
    () => () => {
      currentRef.current?.resolve(false);
      queueRef.current.forEach((item) => item.resolve(false));
      queueRef.current = [];
    },
    []
  );

  const o = current?.options;

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <Modal
        isOpen={Boolean(current)}
        title={o?.title ?? ''}
        message={o?.message ?? ''}
        kicker={o?.kicker}
        confirmLabel={o?.confirmLabel ?? 'Confirmar'}
        cancelLabel={o?.cancelLabel}
        variant={o?.variant ?? 'danger'}
        onConfirm={() => settle(true)}
        onCancel={() => settle(false)}
      />
    </ConfirmContext.Provider>
  );
};

const fallbackConfirm: ConfirmFn = () => Promise.resolve(false);

export function useConfirm(): ConfirmFn {
  return useContext(ConfirmContext) ?? fallbackConfirm;
}
