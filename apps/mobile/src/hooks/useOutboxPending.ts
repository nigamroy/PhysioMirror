import { useEffect, useState } from 'react';

import { getSyncEngine } from '../lib/outbox';

/**
 * Number of records still waiting in the offline outbox. Subscribes to
 * sync-engine change events and refreshes on every enqueue/remove/attempt.
 */
export function useOutboxPending(): number {
  const [count, setCount] = useState(0);

  useEffect(() => {
    const engine = getSyncEngine();
    let cancelled = false;
    const refresh = () => {
      void engine.pendingCount().then((n) => {
        if (!cancelled) setCount(n);
      });
    };
    refresh();
    const unsubscribe = engine.addListener(refresh);
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  return count;
}
