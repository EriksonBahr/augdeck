type NotificationApi = typeof Notification;

function api(): NotificationApi | undefined {
  return (globalThis as { Notification?: NotificationApi }).Notification;
}

export interface PermissionGate {
  /** Boolean once the answer is known; a promise only while the user is being asked. */
  ensure: () => boolean | Promise<boolean>;
  granted: () => boolean;
}

/**
 * F14: the prompt fires on the first `needs_you`, never on load, and never twice — a denial
 * is final and the app keeps working on badges alone.
 */
export function createPermissionGate(): PermissionGate {
  let asked = false;
  let pending: Promise<boolean> | null = null;

  return {
    granted: () => api()?.permission === 'granted',

    ensure: () => {
      const notification = api();
      if (notification === undefined) return false;
      if (notification.permission === 'granted') return true;
      if (notification.permission === 'denied') return false;
      if (pending !== null) return pending;
      if (asked) return false;
      asked = true;
      pending = Promise.resolve(notification.requestPermission()).then(
        (result) => result === 'granted',
        () => false,
      );
      return pending;
    },
  };
}
