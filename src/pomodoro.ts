// Pomodoro: o tempo é guardado como "termina em" (timestamp), então não atrasa com a janela escondida.
export type Stage = "focus" | "short" | "long";

export const cfg = load("creta-pomo-cfg", {
  focus: 25,
  short: 5,
  long: 15,
  every: 4,
  goal: 8,
  autoBreak: true,
  autoFocus: false,
});

export const st = load("creta-pomo", {
  stage: "focus" as Stage,
  running: false,
  endAt: 0,
  left: 25 * 60_000,
  total: 25 * 60_000, // duração desta rodada (pode ser um tempo digitado)
  cycle: 0, // focos completos no ciclo atual
  done: 0, // focos completos hoje
  day: today(),
});

export const PRESETS = [
  { name: "Clássico", focus: 25, short: 5, long: 15 },
  { name: "Longo", focus: 50, short: 10, long: 20 },
  { name: "Profundo", focus: 90, short: 20, long: 30 },
];

export const LIMITS: Record<string, [number, number, number]> = {
  focus: [1, 180, 5],
  short: [1, 30, 1],
  long: [1, 60, 5],
  every: [2, 8, 1],
  goal: [1, 16, 1],
};

function load<T>(key: string, def: T): T {
  try {
    return { ...def, ...JSON.parse(localStorage.getItem(key) ?? "{}") };
  } catch {
    return def;
  }
}

function today() {
  return new Date().toDateString();
}

export function save() {
  localStorage.setItem("creta-pomo-cfg", JSON.stringify(cfg));
  localStorage.setItem("creta-pomo", JSON.stringify(st));
}

export const stageMs = (s: Stage) => (s === "focus" ? cfg.focus : s === "short" ? cfg.short : cfg.long) * 60_000;
export const left = () => (st.running ? Math.max(0, st.endAt - Date.now()) : st.left);
export const progress = () => 1 - left() / (st.total || stageMs(st.stage));
export const session = () => (st.cycle % cfg.every) + 1;

export function start() {
  st.endAt = Date.now() + st.left;
  st.running = true;
  save();
}

export function pause() {
  st.left = left();
  st.running = false;
  save();
}

export const toggle = () => (st.running ? pause() : start());

export function setStage(s: Stage) {
  st.stage = s;
  st.left = st.total = stageMs(s);
  st.running = false;
  save();
}

export const reset = () => setStage(st.stage);

export function plus5() {
  if (st.running) st.endAt += 300_000;
  else st.left += 300_000;
  st.total += 300_000;
  save();
}

/** Vai para a próxima etapa. completed = o tempo acabou (conta a sessão). */
export function next(completed: boolean) {
  let auto: boolean;
  if (st.stage === "focus") {
    st.cycle++; // pular também avança a sessão (1 de 4 → 2 de 4)
    if (completed) st.done++; // a meta do dia só conta focos completos
    setStage(st.cycle > 0 && st.cycle % cfg.every === 0 ? "long" : "short");
    auto = cfg.autoBreak;
  } else {
    if (st.stage === "long") st.cycle = 0;
    setStage("focus");
    auto = cfg.autoFocus;
  }
  if (auto) start();
}

/** Chame a cada segundo. Retorna true quando uma etapa acabou. */
export function tick(): boolean {
  if (st.day !== today()) {
    st.day = today();
    st.done = 0;
    save();
  }
  if (st.running && left() === 0) {
    beep();
    next(true);
    return true;
  }
  return false;
}

/** Tempo digitado na hora ("14:08", "25" ou "1:30:00"): vale só para esta rodada. */
export function setCustom(text: string): boolean {
  const parts = text.trim().split(":").map(Number);
  if (!parts.length || parts.length > 3 || parts.some((n) => !Number.isFinite(n) || n < 0)) return false;
  const [h, m, s] = parts.length === 3 ? parts : parts.length === 2 ? [0, ...parts] : [0, parts[0], 0];
  const ms = ((h * 60 + m) * 60 + s) * 1000;
  if (ms < 1000 || ms > 24 * 3_600_000) return false;
  st.left = st.total = ms;
  st.running = false;
  save();
  return true;
}

/** Muda um tempo; se a etapa daquele tempo está parada, atualiza o relógio. */
export function setCfg(key: keyof typeof LIMITS, value: number) {
  const [min, max] = LIMITS[key];
  (cfg as Record<string, number | boolean>)[key] = Math.min(max, Math.max(min, value));
  if (key === st.stage) {
    // Vale já para a etapa atual, mesmo rodando: mantém o tempo que já passou.
    const passed = st.total - left();
    const total = stageMs(st.stage);
    st.left = Math.max(0, total - passed);
    st.total = total;
    if (st.running) st.endAt = Date.now() + st.left;
  }
  save();
}

export function preset(i: number) {
  Object.assign(cfg, { focus: PRESETS[i].focus, short: PRESETS[i].short, long: PRESETS[i].long });
  if (!st.running) st.left = st.total = stageMs(st.stage);
  save();
}

import { play } from "./sounds";

export const chime = () => play("chime");

function beep() {
  play("chime");
}
