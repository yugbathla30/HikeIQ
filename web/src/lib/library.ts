import { createStore, del, entries, get, set } from 'idb-keyval';
import type { Analysis } from './types';

/** Routes the visitor opened, kept in this browser only. */
export interface SavedRoute {
  id: string;
  added: number;
  route: Analysis;
  /** The original file, so heights can be read again from the other source. */
  file?: File;
}

const store = createStore('hikeiq', 'routes');
const memory = new Map<string, SavedRoute>();

/** Eight hex digits. crypto.randomUUID would be shorter, but browsers leave it out on plain http pages. */
const newId = () => crypto.getRandomValues(new Uint32Array(1))[0].toString(16).padStart(8, '0');

export async function saveRoute(route: Analysis, file?: File, id = newId()) {
  // Saving under a known id is a change to that route, which keeps its place in the list.
  const saved: SavedRoute = { id, added: memory.get(id)?.added ?? Date.now(), route, file };
  memory.set(id, saved);
  // Private windows can refuse storage. The route still opens; it is gone after a reload.
  await set(id, saved, store).catch(() => undefined);
  return saved;
}

export async function loadRoute(id: string): Promise<SavedRoute | undefined> {
  const known = memory.get(id) ?? (await get<SavedRoute>(id, store).catch(() => undefined));
  if (known) memory.set(id, known);
  return known;
}

export async function listRoutes(): Promise<SavedRoute[]> {
  const stored = await entries<string, SavedRoute>(store).catch(() => []);
  const all = new Map([...stored, ...memory]);
  return [...all.values()].sort((a, b) => b.added - a.added);
}

export async function removeRoute(id: string) {
  memory.delete(id);
  await del(id, store).catch(() => undefined);
}

export async function restoreRoute(saved: SavedRoute) {
  memory.set(saved.id, saved);
  await set(saved.id, saved, store).catch(() => undefined);
}
