import { useCallback, useSyncExternalStore } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  getAdminSettings, updateAdminSettings,
  getGetAdminSettingsQueryKey, getGetAppSettingsQueryKey,
} from '@workspace/api-client-react-tsconfig';

type Changes = ReadonlyMap<string, boolean>;

export function applyVisibility(hiddenIds: readonly string[], changes: Changes): string[] {
  const next = new Set(hiddenIds);
  changes.forEach((hidden, id) => { if (hidden) next.add(id); else next.delete(id); });
  return [...next].sort();
}

/**
 * Saves show/hide clicks one request at a time, on top of the latest server
 * list. Clicks made during a save are kept for the next one, and an old admin
 * tab can only change the designs that were actually clicked in it.
 */
export function createVisibilitySaver(io: {
  load: () => Promise<string[]>;
  save: (hiddenIds: string[]) => Promise<unknown>;
  onSaved?: (hiddenIds: string[]) => void;
}) {
  const pending = new Map<string, boolean>();
  let running: Promise<void> | null = null;

  const run = async () => {
    try {
      while (pending.size) {
        const batch = new Map(pending);
        const saved = applyVisibility(await io.load(), batch);
        await io.save(saved);
        batch.forEach((hidden, id) => { if (pending.get(id) === hidden) pending.delete(id); });
        io.onSaved?.(applyVisibility(saved, pending));
      }
    } catch (err) {
      pending.clear();
      throw err;
    } finally {
      running = null;
    }
  };

  return (ids: string[], hidden: boolean): Promise<void> => {
    ids.forEach((id) => pending.set(id, hidden));
    running ??= run();
    return running;
  };
}

// One queue shared by every admin screen.
let client: QueryClient | null = null;
let savesInProgress = 0;
const listeners = new Set<() => void>();

function track(delta: number) {
  savesInProgress += delta;
  listeners.forEach((l) => l());
}

function showInAdmin(hiddenDesignIds: string[]) {
  client?.setQueryData(getGetAdminSettingsQueryKey(), (old: any) => (old ? { ...old, hiddenDesignIds } : old));
}

const enqueue = createVisibilitySaver({
  load: async () => {
    const settings = await getAdminSettings({ cache: 'no-store' }) as any;
    return Array.isArray(settings?.hiddenDesignIds) ? settings.hiddenDesignIds.map(String) : [];
  },
  save: (hiddenDesignIds) => updateAdminSettings({ hiddenDesignIds } as any),
  onSaved: showInAdmin,
});

export function useDesignVisibility() {
  const queryClient = useQueryClient();
  const saving = useSyncExternalStore(
    (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
    () => savesInProgress > 0,
  );

  /** Updates the screen at once; rejects if the server did not save it. */
  const setHidden = useCallback(async (ids: string[], hidden: boolean) => {
    client = queryClient;
    const cached = queryClient.getQueryData(getGetAdminSettingsQueryKey()) as any;
    showInAdmin(applyVisibility(cached?.hiddenDesignIds ?? [], new Map(ids.map((id) => [id, hidden]))));
    track(1);
    try {
      await enqueue(ids, hidden);
      void queryClient.invalidateQueries({ queryKey: getGetAppSettingsQueryKey() });
    } catch (err) {
      void queryClient.invalidateQueries({ queryKey: getGetAdminSettingsQueryKey() });
      throw err;
    } finally {
      track(-1);
    }
  }, [queryClient]);

  return { setHidden, saving };
}
