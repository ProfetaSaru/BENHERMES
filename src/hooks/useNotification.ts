import { useState, useRef, useCallback, useEffect } from 'react';
import { NotificationState, NotificationType } from '../types/task';

const EMPTY: NotificationState = { message: '', type: '' };

const defaultDurationFor = (type: NotificationType, fallback?: number): number => {
  if (type === 'error') return 6500;
  if (type === 'success' || type === 'info') return 4000;
  return fallback ?? 4000;
};

export function useNotification(defaultDuration?: number) {
  const [notification, setNotification] = useState<NotificationState>(EMPTY);

  const timerRef = useRef<number | null>(null);
  const remainingRef = useRef(0);
  const startedAtRef = useRef(0);
  const activeRef = useRef(false);

  const stopTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const startTimer = useCallback((duration: number) => {
    stopTimer();
    remainingRef.current = duration;
    startedAtRef.current = Date.now();
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      activeRef.current = false;
      setNotification(EMPTY);
    }, duration);
  }, []);

  const notify = useCallback(
    (message: string, type: NotificationType = 'success', duration?: number) => {
      activeRef.current = true;
      setNotification({ message, type });
      startTimer(duration ?? defaultDurationFor(type, defaultDuration));
    },
    [defaultDuration, startTimer]
  );

  const clearNotification = useCallback(() => {
    stopTimer();
    activeRef.current = false;
    setNotification(EMPTY);
  }, []);

  const pauseNotification = useCallback(() => {
    if (timerRef.current === null) return;
    stopTimer();
    remainingRef.current = Math.max(500, remainingRef.current - (Date.now() - startedAtRef.current));
  }, []);

  const resumeNotification = useCallback(() => {
    if (!activeRef.current || timerRef.current !== null) return;
    startTimer(remainingRef.current || 1500);
  }, [startTimer]);

  useEffect(() => stopTimer, []);

  return {
    notification,
    notify,
    clearNotification,
    pauseNotification,
    resumeNotification,
  };
}
