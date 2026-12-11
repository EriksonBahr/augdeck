/**
 * A page outlives a daemon restart, and the daemon serves this bundle: when it comes back on
 * another version, the assets it serves are already that version's and only the page is stale.
 * `hello.serverVersion` is enough to know -- no new C1 message.
 */
let loadedWith: string | null = null;

/** Returns true when the page is stale and should be replaced. */
export function shouldReload(version: string | null): boolean {
  if (version === null) return false;
  if (loadedWith === null) {
    loadedWith = version;
    return false;
  }
  return version !== loadedWith;
}

export function resetReloadTracking(): void {
  loadedWith = null;
}

export function reloadPage(): void {
  // Replace rather than reload: a stale entry in history would serve the old bundle again.
  window.location.replace(window.location.href);
}
