// The output files of the WebCodecs engine live in OPFS, outside the page's memory. The queue keeps
// a File that reads from disk; removing the job removes the file. Every tab shares the folder: a
// file's name starts with its tab's id, and each tab holds a lock while it lives, so what belongs to
// an open tab is never swept.

import { OUTPUT_DIR } from './protocol.ts';

const dir = async (): Promise<FileSystemDirectoryHandle | null> => {
  try {
    return await (await navigator.storage.getDirectory()).getDirectoryHandle(OUTPUT_DIR, { create: true });
  } catch {
    return null;
  }
};

export const opfsAvailable = (): boolean => typeof navigator !== 'undefined' && !!navigator.storage?.getDirectory;

export async function readOutput(name: string): Promise<File> {
  const d = await dir();
  if (!d) throw new Error('OPFS unavailable');
  return (await d.getFileHandle(name)).getFile();
}

/**
 * A terminated worker may still hold its file for a moment (Chrome refuses the removal until it lets
 * go), so removing tries again briefly; what stays is swept at the next start.
 */
export async function removeOutput(name: string): Promise<void> {
  const d = await dir();
  if (!d) return;
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      await d.removeEntry(name);
      return;
    } catch (e) {
      if ((e as DOMException).name === 'NotFoundError') return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}

const TAB_LOCK = 'compositio-tab-';
const tab = crypto.randomUUID();
let holding: Promise<void> | null = null;

/** Takes this tab's lock, which the browser lets go when the tab closes. Settles once it is held. */
export function holdTab(): Promise<void> {
  holding ??= new Promise((resolve, reject) => {
    navigator.locks
      .request(TAB_LOCK + tab, () => {
        resolve();
        return new Promise(() => {});
      })
      .catch(reject);
  });
  return holding;
}

/** The outputs whose tab is not among the held locks; a name without a tab is from an older version. */
export function orphans(names: readonly string[], held: readonly string[]): string[] {
  const alive = new Set(held);
  return names.filter((name) => {
    const [owner, rest] = name.split('~');
    return rest === undefined || !alive.has(TAB_LOCK + owner);
  });
}

/** At startup: files of tabs that closed without «Limpiar» are no one's any more. */
export async function sweepOutputs(): Promise<void> {
  const d = await dir();
  if (!d) return;
  const names: string[] = [];
  for await (const name of (d as unknown as { keys(): AsyncIterable<string> }).keys()) names.push(name);
  // Asked after listing: a tab holds its lock before its first file, so no listed file is missed.
  const held = (await navigator.locks.query()).held ?? [];
  for (const name of orphans(names, held.flatMap((l) => l.name ?? []))) await d.removeEntry(name).catch(() => {});
}

let counter = 0;
export const newOutputName = (): string => `${tab}~${Date.now().toString(36)}-${(counter++).toString(36)}.mp4`;
