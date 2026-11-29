/**
 * App-level messages from the Android host (`window.__lumioNativeAppEvent(json)`), separate from
 * the player's event channel. Each message is a JSON object with a string `type`; handlers are
 * registered per type. Malformed messages are ignored.
 */
type Handler = (event: Record<string, unknown>) => void;

const handlers = new Map<string, Set<Handler>>();
let installed = false;

type Sink = { __lumioNativeAppEvent?: (json: string) => void };

function install(target: Sink) {
  if (installed) return;
  installed = true;
  target.__lumioNativeAppEvent = (json: string) => {
    let event: unknown;
    try {
      event = JSON.parse(json);
    } catch {
      return;
    }
    if (!event || typeof event !== 'object' || Array.isArray(event)) return;
    const type = (event as { type?: unknown }).type;
    if (typeof type !== 'string') return;
    handlers.get(type)?.forEach((h) => {
      try {
        h(event as Record<string, unknown>);
      } catch {
        /* one handler must not break the others */
      }
    });
  };
}

export function onNativeAppEvent(type: string, handler: Handler, target: Sink = globalThis as Sink): () => void {
  install(target);
  let set = handlers.get(type);
  if (!set) handlers.set(type, (set = new Set()));
  set.add(handler);
  return () => {
    set.delete(handler);
  };
}
