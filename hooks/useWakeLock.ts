import { useEffect, useRef } from 'react';

/**
 * Keeps the device screen awake using the Screen Wake Lock API while TTS narration is active.
 * Prevents iOS/Android from sleeping the screen and halting background Web Speech playback.
 */
export function useWakeLock(isActive: boolean) {
  const sentinelRef = useRef<any>(null);

  useEffect(() => {
    const nav = typeof navigator !== 'undefined' ? (navigator as any) : null;
    if (!nav || !('wakeLock' in nav)) return;

    let cancelled = false;

    const acquire = async () => {
      if (cancelled || !isActive || document.visibilityState !== 'visible') return;
      if (sentinelRef.current && !sentinelRef.current.released) return;
      try {
        sentinelRef.current = await nav.wakeLock.request('screen');
      } catch {
        // Wake lock can fail silently on low battery or unsupported contexts
      }
    };

    const release = async () => {
      if (sentinelRef.current) {
        try {
          await sentinelRef.current.release();
        } catch {}
        sentinelRef.current = null;
      }
    };

    if (isActive) {
      acquire();
    } else {
      release();
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && isActive) {
        acquire();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      release();
    };
  }, [isActive]);
}
