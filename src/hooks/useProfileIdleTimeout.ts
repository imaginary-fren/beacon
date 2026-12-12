import { useEffect, useRef } from 'react';

const ACTIVITY_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'scroll', 'wheel'] as const;

export function subscribeToProfileActivity(listener: () => void): () => void {
  const options = { capture: true, passive: true };
  for (const event of ACTIVITY_EVENTS) window.addEventListener(event, listener, options);
  return () => {
    for (const event of ACTIVITY_EVENTS) window.removeEventListener(event, listener, options);
  };
}

export function useProfileIdleTimeout(profileKey: string | null, minutes: number, onIdle: () => void) {
  const callback = useRef(onIdle);
  useEffect(() => { callback.current = onIdle; }, [onIdle]);

  useEffect(() => {
    if (!profileKey) return;
    const duration = minutes * 60_000;
    let deadline = Date.now() + duration;
    let expired = false;
    let timer: number;

    function check() {
      window.clearTimeout(timer);
      if (expired) return;
      const remaining = deadline - Date.now();
      if (remaining > 0) {
        timer = window.setTimeout(check, remaining);
      } else {
        expired = true;
        callback.current();
      }
    }

    const unsubscribe = subscribeToProfileActivity(() => {
      if (Date.now() >= deadline) check();
      else deadline = Date.now() + duration;
    });
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    check();
    return () => {
      window.clearTimeout(timer);
      unsubscribe();
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [profileKey, minutes]);
}
