// Bus de eventos muy simple para desacoplar reproductor, vistas y DOM.

const listeners = new Map();

export function on(type, handler) {
  if (!listeners.has(type)) listeners.set(type, new Set());
  listeners.get(type).add(handler);
  return () => listeners.get(type)?.delete(handler);
}

export function emit(type, detail) {
  const set = listeners.get(type);
  if (!set) return;
  for (const handler of [...set]) {
    try {
      handler(detail);
    } catch (error) {
      console.error(`[bus] Error en listener de "${type}":`, error);
    }
  }
}
