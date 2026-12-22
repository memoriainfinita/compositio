// What the interface reads: the project and its history as signals, the session's files, the
// engine and its loading, a pending update.

import { effect, signal, type ReadonlySignal, type Signal } from '@preact/signals';
import { createContext } from 'preact';
import { useContext } from 'preact/hooks';
import type { Engine } from '../engine/index.ts';
import type { Project } from '../model/project.ts';
import type { Store } from '../model/store.ts';
import { wantAllPeaks, wantAllSilences } from './editor.ts';
import { createFiles, type Files } from './files.ts';
import { createMontageLibrary, type MontageLibrary } from './montages.ts';
import { createPresetStore, type PresetStore } from './presets.ts';

/** Bytes of the core downloaded so far; null before loading starts or when it is not tracked. */
export type EngineLoad = { state: 'loading'; loaded: number; total: number } | { state: 'ready' } | { state: 'failed' } | null;

export interface AppState {
  store: Store;
  project: ReadonlySignal<Project>;
  canUndo: ReadonlySignal<boolean>;
  canRedo: ReadonlySignal<boolean>;
  files: Files;
  presets: PresetStore;
  montages: MontageLibrary;
  engine: Engine | null;
  engineLoad: Signal<EngineLoad>;
  /** Set when a new version waits; calling it applies the version. */
  update: Signal<(() => void) | null>;
  exports: Exports;
}

/** «Exportaciones»: results wait there until downloaded; nothing downloads by itself. */
export interface Exports {
  open: Signal<boolean>;
  /** Job ids of the finished results marked for «Descargar marcados». */
  checked: Signal<ReadonlySet<string>>;
  /** Job ids of the results downloaded at least once. */
  saved: Signal<ReadonlySet<string>>;
}

/** Whether leaving the page loses something: the user's jobs under way, or results never downloaded. */
export const losesResults = (app: Pick<AppState, 'engine' | 'exports'>): boolean =>
  (app.engine?.queue.jobs() ?? []).some((j) => j.priority === 'user' && (j.status === 'queued' || j.status === 'running' || (j.status === 'done' && !app.exports.saved.peek().has(j.id))));

/** A job has finished: its results come checked, and «Exportaciones» opens on them. */
export function showExports(app: Pick<AppState, 'exports'>, ids: readonly string[]): void {
  if (!ids.length) return;
  app.exports.checked.value = new Set(ids);
  app.exports.open.value = true;
}

const nowhere = { put: async () => {}, remove: async () => {} };

export function createAppState(
  store: Store,
  engine: Engine | null = null,
  presets: PresetStore = createPresetStore([], () => {}),
  montages: MontageLibrary = createMontageLibrary([], nowhere),
): AppState {
  const project = signal(store.get());
  const canUndo = signal(store.canUndo());
  const canRedo = signal(store.canRedo());
  // Created first: its subscription prunes the selection before the interface re-renders.
  const files = createFiles(store);
  store.subscribe((p) => {
    project.value = p;
    canUndo.value = store.canUndo();
    canRedo.value = store.canRedo();
  });
  // Waveforms for every file once it is read, added again or paired by a montage.
  if (engine) effect(() => wantAllPeaks(files, engine, project.value));
  // And their silences, again when another track is chosen.
  if (engine) effect(() => wantAllSilences(files, engine, project.value));
  const exports: Exports = { open: signal(false), checked: signal(new Set()), saved: signal(new Set()) };
  return { store, project, canUndo, canRedo, files, presets, montages, engine, engineLoad: signal(null), update: signal(null), exports };
}

export const AppContext = createContext<AppState | null>(null);

export function useApp(): AppState {
  const app = useContext(AppContext);
  if (!app) throw new Error('useApp outside AppContext');
  return app;
}
