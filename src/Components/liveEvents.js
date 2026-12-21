// A tiny bus so components can react to live (Server-Sent) events that
// DataProvider already receives on the one shared connection — without each
// component opening its own. DataProvider calls emitLiveEvent for the events it
// forwards (e.g. "signin-log", "activity-log"); components subscribe with
// onLiveEvent and get an unsubscribe function back.
const handlers = new Map(); // event name -> Set<fn>

export function onLiveEvent(event, fn) {
  if (!handlers.has(event)) handlers.set(event, new Set());
  handlers.get(event).add(fn);
  return () => handlers.get(event)?.delete(fn);
}

export function emitLiveEvent(event, data) {
  const set = handlers.get(event);
  if (!set) return;
  for (const fn of [...set]) {
    try {
      fn(data);
    } catch {
      // one subscriber's problem isn't another's
    }
  }
}
