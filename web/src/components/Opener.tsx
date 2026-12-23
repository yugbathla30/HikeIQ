import { FolderOpen, TriangleAlert, X } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'wouter';
import { analyseFile, ServiceError } from '../lib/api';
import { saveRoute } from '../lib/library';

interface Opener {
  /** Name of the file being read, while it is being read. */
  busy: string | null;
  problem: string | null;
  open: (file: File) => void;
  browse: () => void;
  dismiss: () => void;
}

const Context = createContext<Opener | null>(null);
export const useOpener = () => useContext(Context)!;

const MAX_BYTES = 20 * 1024 * 1024;

export function OpenerProvider({ children }: { children: ReactNode }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [, navigate] = useLocation();
  const input = useRef<HTMLInputElement>(null);

  const open = useCallback(
    async (file: File) => {
      setProblem(null);
      if (!/\.(gpx|xml)$/i.test(file.name)) {
        setProblem(`${file.name} is not a GPX file. In your hiking app, look for “Export GPX”.`);
        return;
      }
      if (file.size > MAX_BYTES) {
        setProblem(`${file.name} is larger than 20 MB. Export the route without photos or sensor data.`);
        return;
      }
      setBusy(file.name);
      try {
        const saved = await saveRoute(await analyseFile(file), file);
        navigate(`/route/${saved.id}`);
      } catch (error) {
        setProblem(
          error instanceof ServiceError ? error.message : 'This file could not be opened. Try exporting it again.',
        );
      } finally {
        setBusy(null);
      }
    },
    [navigate],
  );

  const value = useMemo<Opener>(
    () => ({ busy, problem, open, browse: () => input.current?.click(), dismiss: () => setProblem(null) }),
    [busy, problem, open],
  );

  return (
    <Context value={value}>
      <input
        ref={input}
        type="file"
        accept=".gpx,.xml,application/gpx+xml"
        hidden
        aria-label="GPX file"
        onChange={(event) => {
          const file = event.target.files?.[0];
          // Cleared so that picking the same file again still counts as a change.
          event.target.value = '';
          if (file) open(file);
        }}
      />
      {children}
    </Context>
  );
}

/** Lets a file be dropped anywhere on the page, and reports problems away from the start page. */
export function DropTarget() {
  const { open, busy, problem, dismiss } = useOpener();
  const [path] = useLocation();
  const [over, setOver] = useState(false);

  useEffect(() => {
    let depth = 0;
    const hasFile = (event: DragEvent) => event.dataTransfer?.types.includes('Files');
    const enter = (event: DragEvent) => {
      if (!hasFile(event)) return;
      depth += 1;
      setOver(true);
    };
    const leave = () => {
      depth = Math.max(0, depth - 1);
      if (!depth) setOver(false);
    };
    const hover = (event: DragEvent) => hasFile(event) && event.preventDefault();
    const drop = (event: DragEvent) => {
      if (!hasFile(event)) return;
      event.preventDefault();
      depth = 0;
      setOver(false);
      const file = event.dataTransfer?.files[0];
      if (file) open(file);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', hover);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', hover);
      window.removeEventListener('drop', drop);
    };
  }, [open]);

  return (
    <>
      {over && (
        <div className="drop-veil" aria-hidden="true">
          <p>
            <FolderOpen /> Drop the GPX file to open it
          </p>
        </div>
      )}
      <div className="toast-slot" role="status">
        {path !== '/' && busy && <p className="toast">Reading {busy}</p>}
        {path !== '/' && problem && (
          <div className="toast toast--problem">
            <TriangleAlert />
            <p>{problem}</p>
            <button type="button" className="icon-button" onClick={dismiss} aria-label="Dismiss message">
              <X />
            </button>
          </div>
        )}
      </div>
    </>
  );
}
