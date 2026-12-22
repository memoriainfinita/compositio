// The work in progress is one per browser: only one tab saves it, or each would write over the other.

const SESSION_LOCK = 'compositio-session';
/** A reloaded page may ask before the browser lets go of the lock it held itself. */
const PATIENCE_MS = 1500;

/**
 * True when this tab is the one that saves the work in progress, which it stays until it closes.
 * It does not take over later: its work would replace what the other tab left saved.
 */
export function claimSession(locks: LockManager | undefined = globalThis.navigator?.locks, patience = PATIENCE_MS): Promise<boolean> {
  if (!locks) return Promise.resolve(true);
  return new Promise((resolve) => {
    locks
      .request(SESSION_LOCK, { signal: AbortSignal.timeout(patience) }, () => {
        resolve(true);
        return new Promise(() => {});
      })
      .catch(() => resolve(false));
  });
}
