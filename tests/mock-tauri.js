// Finge o lado Rust da Creta no navegador. Injete antes do main.ts (Playwright: addInitScript).
// window.__fire("media", {...}) dispara um evento; window.__calls guarda cada invoke feito pela interface.
(() => {
  const callbacks = new Map();
  const listeners = new Map(); // evento -> ids de callback
  let nextId = 1;

  const audio = {
    output: [
      { id: "out-1", name: "Alto-falantes (Realtek)", default: true },
      { id: "out-2", name: "Fone de ouvido (USB)", default: false },
    ],
    input: [
      { id: "in-1", name: "Microfone (Realtek)", default: true },
      { id: "in-2", name: "Microfone (USB)", default: false },
    ],
  };
  const night = { on: true, strength: 0.4 };

  const commands = {
    "plugin:event|listen": ({ event, handler }) => {
      listeners.set(event, [...(listeners.get(event) ?? []), handler]);
      return handler;
    },
    "plugin:event|unlisten": ({ event, eventId }) => {
      listeners.set(event, (listeners.get(event) ?? []).filter((id) => id !== eventId));
    },
    "plugin:autostart|is_enabled": () => false,
    audio_devices: () => structuredClone(audio),
    audio_set: ({ id }) => {
      const list = [audio.output, audio.input].find((l) => l.some((d) => d.id === id));
      list?.forEach((d) => (d.default = d.id === id));
    },
    night_get: () => ({ ...night }),
    night_set: ({ on, strength }) => {
      night.on = on ?? night.on;
      night.strength = strength ?? night.strength;
    },
    sys_stats: () => ({ cpu: 23, ram: 58 }),
    hook_status: () => true,
    hook_install: ({ install }) => install,
    tools_status: () => ({ pandoc: true, soffice: true, pdftotext: true }),
    clip_set: () => true,
    chat: () => ({ text: "Resposta de teste.", session: null }),
    convert: () => "C:\\Teste\\arquivo.docx",
    ics_fetch: () => "BEGIN:VCALENDAR\nEND:VCALENDAR",
  };

  window.__calls = [];
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "main" }, currentWebview: { windowLabel: "main", label: "main" } },
    transformCallback(cb) {
      callbacks.set(nextId, cb);
      return nextId++;
    },
    unregisterCallback: (id) => callbacks.delete(id),
    async invoke(cmd, args = {}) {
      window.__calls.push({ cmd, args });
      return commands[cmd]?.(args) ?? null; // comando sem resposta combinada devolve null
    },
    async listen(event, cb) {
      return this.invoke("plugin:event|listen", { event, handler: this.transformCallback(cb) });
    },
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: (_event, id) => callbacks.delete(id) };
  window.__fire = (event, payload) => {
    for (const id of listeners.get(event) ?? []) callbacks.get(id)?.({ event, id, payload });
  };
})();
