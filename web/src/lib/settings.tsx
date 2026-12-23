import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

export type Units = 'metric' | 'imperial';
export type Pace = 'relaxed' | 'sign' | 'brisk' | 'recorded';

export interface Settings {
  units: Units;
  pace: Pace;
  /** Minutes of rest for each hour of walking. */
  breaks: number;
  start: string;
  weight: number;
  pack: number;
  basemap: 'topo' | 'plain' | 'satellite';
}

const DEFAULTS: Settings = {
  units: 'metric',
  pace: 'sign',
  breaks: 10,
  start: '08:00',
  weight: 70,
  pack: 6,
  basemap: 'topo',
};
const KEY = 'hikeiq.settings';

function read(): Settings {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    const clean = Object.fromEntries(
      Object.entries(stored).filter(([k, v]) => k in DEFAULTS && typeof v === typeof DEFAULTS[k as keyof Settings]),
    );
    return { ...DEFAULTS, ...clean };
  } catch {
    return DEFAULTS;
  }
}

type Update = (change: Partial<Settings>) => void;
const Context = createContext<[Settings, Update]>([DEFAULTS, () => undefined]);

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState(read);
  const update = useCallback<Update>((change) => {
    setSettings((now) => {
      const next = { ...now, ...change };
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        // Storage is off. The choice lasts until the page closes.
      }
      return next;
    });
  }, []);
  const value = useMemo<[Settings, Update]>(() => [settings, update], [settings, update]);
  return <Context value={value}>{children}</Context>;
}

export const useSettings = () => useContext(Context);
