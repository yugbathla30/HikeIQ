import { useSyncExternalStore } from 'react';

/**
 * The point of the route under the pointer, shared by the map and the profile. It lives outside React
 * state so that moving the pointer redraws two small layers and not the whole page.
 */
export function createCursor() {
  let value: number | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next: number | null) {
      if (next === value) return;
      value = next;
      listeners.forEach((listener) => listener());
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

export type Cursor = ReturnType<typeof createCursor>;

export const useCursor = (cursor: Cursor) => useSyncExternalStore(cursor.subscribe, cursor.get);
