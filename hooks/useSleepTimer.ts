import { useState, useEffect, useRef, useCallback } from 'react';

export interface SleepTimerState {
  remainingSeconds: number | null;
  isActive: boolean;
  setMinutes: (minutes: number | null) => void;
  cancel: () => void;
  formattedRemaining: string;
}

export function useSleepTimer(onExpire: () => void): SleepTimerState {
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);
  const onExpireRef = useRef(onExpire);

  useEffect(() => {
    onExpireRef.current = onExpire;
  }, [onExpire]);

  useEffect(() => {
    if (remainingSeconds === null) return;

    if (remainingSeconds <= 0) {
      setRemainingSeconds(null);
      onExpireRef.current();
      return;
    }

    const timer = setInterval(() => {
      setRemainingSeconds(prev => {
        if (prev === null) return null;
        if (prev <= 1) {
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [remainingSeconds]);

  const setMinutes = useCallback((minutes: number | null) => {
    if (!minutes || minutes <= 0) {
      setRemainingSeconds(null);
    } else {
      setRemainingSeconds(Math.round(minutes * 60));
    }
  }, []);

  const cancel = useCallback(() => {
    setRemainingSeconds(null);
  }, []);

  const formattedRemaining = (() => {
    if (remainingSeconds === null || remainingSeconds <= 0) return '';
    const mins = Math.floor(remainingSeconds / 60);
    const secs = remainingSeconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  })();

  return {
    remainingSeconds,
    isActive: remainingSeconds !== null && remainingSeconds > 0,
    setMinutes,
    cancel,
    formattedRemaining,
  };
}
