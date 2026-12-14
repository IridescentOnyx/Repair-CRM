// One save at a time across the whole app, so two changes can't overlap or race.
let busy = false;
const listeners = new Set();

export function isBusy() {
  return busy;
}

export function onBusyChange(listener) {
  listeners.add(listener);
}

// Runs the task only if nothing else is saving. Returns undefined when skipped.
export async function exclusive(task) {
  if (busy) return undefined;
  busy = true;
  listeners.forEach(listener => listener(true));
  try {
    return await task();
  } finally {
    busy = false;
    listeners.forEach(listener => listener(false));
  }
}
