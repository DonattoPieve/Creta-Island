import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { CheckMenuItem, Menu, MenuItem } from "@tauri-apps/api/menu";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { disable, enable, isEnabled } from "@tauri-apps/plugin-autostart";
import * as ICS from "./ical";
import * as P from "./pomodoro";
import { play, sound } from "./sounds";

// ---------- tipos e estado ----------

type View = "home" | "agents" | "music" | "pomodoro" | "chat" | "convert" | "reminders" | "calendar" | "clipboard" | "tray" | "settings";
type Mod = "claude" | "music" | "pomodoro" | "dictation" | "chat" | "convert" | "reminders" | "calendar" | "clipboard" | "tray";
type Rem = { id: number; text: string; at: number; made: number };
type Req = { id: number; tool: string; input: Record<string, unknown>; cwd: string };
type AudioDev = { id: string; name: string; default: boolean };
type Media = { title: string; artist: string; cover: string | null; position: number; duration: number; playing: boolean };
type Tools = { pandoc: boolean; soffice: boolean; pdftotext: boolean };

const prefs = {
  mods: { claude: true, music: true, pomodoro: true, dictation: true, chat: true, convert: true, reminders: true, calendar: true, clipboard: true, tray: true } as Record<Mod, boolean>,
  lyrics: true,
  musicPill: true,
  chatTools: true,
  sound: true,
  pet: true, // mascote serpente do mar no lugar dos olhinhos
  ics: "", // endereço secreto iCal do Google Agenda
  ...JSON.parse(localStorage.getItem("creta") ?? "{}"),
};
// Funções novas começam ligadas mesmo se a lista salva for de uma versão antiga.
prefs.mods = { claude: true, music: true, pomodoro: true, dictation: true, chat: true, convert: true, reminders: true, calendar: true, clipboard: true, tray: true, ...prefs.mods };
const savePrefs = () => localStorage.setItem("creta", JSON.stringify(prefs));
sound.on = prefs.sound;

const S = {
  inside: false,
  open: false, // aberto por atalho
  view: (localStorage.getItem("creta-view") ?? "home") as View, // reabre na última aba usada
  closeTimer: 0,
  flashUntil: 0,
  claude: [] as Req[],
  media: null as Media | null,
  mediaAt: 0,
  lyrics: null as { t: number; text: string }[] | null,
  lyricsKey: "",
  dictating: false,
  drag: false,
  file: "",
  convertMsg: "",
  converting: false,
  tools: null as Tools | null,
  chat: { msgs: [] as { me: boolean; text: string }[], session: null as string | null, busy: false, draft: "" },
  tab: "Geral",
  hook: false,
  hookMsg: "",
  autostart: false,
  sys: { cpu: 0, ram: 0 },
  decided: { allow: 0, deny: 0 },
  rems: JSON.parse(localStorage.getItem("creta-rems") ?? "[]") as Rem[],
  remWhen: "",
  pomoEdit: false,
  clips: JSON.parse(localStorage.getItem("creta-clips") ?? "[]") as { text: string; at: number }[],
  copied: -1, // item que acabou de ser copiado de volta
  draft: null as null | typeof P.cfg, // ajustes do pomodoro ainda não salvos
  savedMsg: "",
  cal: { y: new Date().getFullYear(), m: new Date().getMonth(), sel: "", mode: "semana" as "mes" | "semana", wk: 0 },
  events: ICS.parse(localStorage.getItem("creta-ics") ?? ""),
  icsMsg: "",
  audio: null as null | { output: AudioDev[]; input: AudioDev[] }, // aparelhos de som do Windows
  night: null as null | { on: boolean; strength: number }, // luz noturna (null: o Windows ainda não criou a configuração)
  tray: JSON.parse(localStorage.getItem("creta-tray") ?? "[]") as string[], // caminhos guardados na bandeja
  dropZone: "convert" as "convert" | "tray",
  dragOut: false, // arrastando da bandeja para fora (não pode cair de volta na ilha)
  notes: JSON.parse(localStorage.getItem("creta-notes") ?? "{}") as Record<string, string[]>,
};
const saveNotes = () => localStorage.setItem("creta-notes", JSON.stringify(S.notes));
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
S.cal.sel = ymd(new Date());
const saveClips = () => localStorage.setItem("creta-clips", JSON.stringify(S.clips));
const saveRems = () => localStorage.setItem("creta-rems", JSON.stringify(S.rems));
const hhmm = (t: number) => new Date(t).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
const dueRem = () => (prefs.mods.reminders ? S.rems.find((r) => r.at <= Date.now()) : undefined);

const island = document.querySelector<HTMLDivElement>("#island")!;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const mmss = (ms: number) => {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

// ---------- ícones ----------

const svg = (d: string, size = 18, color = "currentColor") =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const I = {
  music: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
  pomodoro: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2M9 2h6"/>',
  chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>',
  convert: '<path d="M7 7h12l-3-3M17 17H5l3 3"/>',
  settings:
    '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  term: '<path d="M4 17l6-5-6-5M12 19h8"/>',
  file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  prev: '<path d="M6 5v14M20 5v14L9 12z" fill="currentColor"/>',
  next: '<path d="M18 5v14M4 5v14l11-7z" fill="currentColor"/>',
  play: '<path d="M7 4v16l13-8z" fill="currentColor"/>',
  pause: '<path d="M7 5h4v14H7zM13 5h4v14h-4z" fill="currentColor" stroke="none"/>',
  reset: '<path d="M4 12a8 8 0 1 0 2.3-5.7M4 4v4h4"/>',
  send: '<path d="M12 19V5M5 12l7-7 7 7"/>',
  drop: '<path d="M12 4v12M6 10l6 6 6-6M5 20h14"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  tray: '<path d="M3 13h5l2 3h4l2-3h5"/><path d="M5.5 5h13L21 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-6z"/>',
  home: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  shrink: '<path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/>',
  sound: '<path d="M11 5L6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/>',
  mute: '<path d="M11 5L6 9H2v6h4l5 4z"/><path d="M22 9l-6 6M16 9l6 6"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  agents: '<rect x="4" y="7" width="16" height="12" rx="3"/><path d="M12 3v4M9 13h.01M15 13h.01"/>',
  clipboard: '<rect x="8" y="3" width="8" height="4" rx="1"/><path d="M8 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
};

// ---------- o que mostrar ----------

const playing = () => prefs.mods.music && !!S.media?.playing;
const mediaPos = () => {
  const m = S.media!;
  const p = m.position + (m.playing ? (performance.now() - S.mediaAt) / 1000 : 0);
  return m.duration ? Math.min(p, m.duration) : p;
};
const expanded = () =>
  S.claude.length > 0 || S.drag || S.open || Date.now() < S.flashUntil;

// ---------- páginas ----------

const PAGES: [View, string, Mod | null][] = [
  ["home", "Painel", null],
  ["agents", "Agentes", "claude"],
  ["pomodoro", "Foco", "pomodoro"],
  ["music", "Música", "music"],
  ["reminders", "Lembretes", "reminders"],
  ["calendar", "Calendário", "calendar"],
  ["clipboard", "Copiados", "clipboard"],
  ["chat", "Chat", "chat"],
  ["convert", "Conversor", "convert"],
  ["tray", "Bandeja", "tray"],
];
const pages = () => PAGES.filter(([, , m]) => !m || prefs.mods[m]);
const titleOf = (v: View) => (v === "settings" ? "Ajustes" : PAGES.find(([p]) => p === v)?.[1] ?? "Painel");

/** Moldura igual para toda tela: cabeçalho, conteúdo e bolinhas. */
function page(v: View, body: string) {
  const head = `<div class="row dhead">${eyes()}<span class="b grow">${titleOf(v)}</span>
<button class="hbtn${v === "settings" ? " on" : ""}" data-a="view:settings" aria-label="Ajustes">${svg(I.settings)}</button>
<button class="hbtn" data-a="dash:sound" aria-label="Som">${svg(prefs.sound ? I.sound : I.mute)}</button>
<button class="hbtn" data-a="dash:collapse" aria-label="Fechar">${svg(I.close)}</button></div>`;
  const ICON: Record<string, string> = {
    home: I.home,
    agents: I.agents,
    pomodoro: I.pomodoro,
    music: I.music,
    reminders: I.bell,
    calendar: I.calendar,
    clipboard: I.clipboard,
    chat: I.chat,
    convert: I.convert,
    tray: I.tray,
  };
  const dots = pages()
    .map(([p, n]) => `<button class="pico${p === v ? " on" : ""}" data-a="view:${p}" aria-label="${n}" title="${n}">${svg(ICON[p], 16)}</button>`)
    .join("");
  return `${head}<div class="pbody">${body}</div><div class="dots">${dots}</div>`;
}

function render() {
  let cls = "panel wide";
  let html: string;
  let width = "";
  if (S.claude.length && prefs.mods.claude) {
    html = page("agents", agentsView());
  } else if (dueRem()) {
    html = page("reminders", remAlert(dueRem()!));
  } else if (S.drag) {
    const dz = (z: "convert" | "tray", icon: string, title: string, sub: string) =>
      `<div class="drop${S.dropZone === z ? " on" : ""}">${svg(icon, 20)}<span class="b">${title}</span><span class="muted sm">${sub}</span></div>`;
    html = page(
      S.dropZone,
      `<div class="drops">${prefs.mods.convert ? dz("convert", I.convert, "Converter", "PDF, Word, TXT ou MD") : ""}${prefs.mods.tray ? dz("tray", I.tray, "Guardar na bandeja", "e arrastar depois para onde quiser") : ""}</div>`,
    );
  } else if (expanded()) {
    html = page(S.view, viewBody());
  } else {
    [cls, html, width] = compact();
  }
  island.className = cls + (cls !== "panel wide" && S.inside ? " peek" : "");
  const tint = cls === "compact" && playing() && prefs.musicPill && S.media?.cover ? coverColor(S.media.cover) : "";
  island.style.background = tint ? `color-mix(in srgb, ${tint} 45%, #000)` : "";
  island.style.width = width;
  const busy = document.activeElement?.tagName === "SELECT" || !!island.querySelector("input[type=range]:active"); // range: só enquanto arrasta
  if (html !== island.dataset.html && !busy) {
    const focused = document.activeElement?.id;
    const kept = [...island.querySelectorAll<HTMLInputElement>("input[id]:not([type=range])")].map((i) => [i.id, i.value]);
    const wkTop = document.querySelector("#wk")?.scrollTop;
    island.dataset.html = html;
    island.innerHTML = html;
    const wk = document.querySelector("#wk");
    if (wk) wk.scrollTop = wkTop ?? Math.max(0, (new Date().getHours() - H0 - 1) * PX);
    for (const [id, v] of kept) {
      const el = document.getElementById(id) as HTMLInputElement | null;
      if (el && v) el.value = v;
    }
    if (focused && focused !== "chat-in") (document.getElementById(focused) as HTMLInputElement | null)?.focus();
    const input = document.querySelector<HTMLTextAreaElement>("#chat-in");
    if (input) {
      input.value = S.chat.draft;
      if (focused === "chat-in") input.focus();
    }
    const log = document.querySelector("#chat-log");
    if (log) log.scrollTop = log.scrollHeight;
  }
}

function viewBody() {
  switch (S.view) {
    case "agents":
      return agentsView();
    case "pomodoro":
      return pomodoroView();
    case "music":
      return musicView();
    case "reminders":
      return remindersView();
    case "calendar":
      return calendarView();
    case "clipboard":
      return clipboardView();
    case "chat":
      return chatView();
    case "tray":
      return trayView();
    case "convert":
      return convertView();
    case "settings":
      return settingsView();
    default:
      return dashboard();
  }
}

function compact(): [string, string, string] {
  if (S.dictating)
    return ["compact", `${eyes()}${svg(I.mic, 16, "#FF453A")}<span class="grow">ouvindo…</span>${bars("#fff", true)}`, "230px"];
  if (prefs.mods.pomodoro && P.st.running) {
    const c = P.st.stage === "focus" ? "#FF9F0A" : "#30D158";
    const name = P.st.stage === "focus" ? "Foco" : "Pausa";
    return ["compact", `${eyes()}${ring(P.progress(), c)}<span class="grow">${name}</span><span class="mono b">${mmss(P.left())}</span>`, "250px"];
  }
  if (playing() && prefs.musicPill) {
    const m = S.media!;
    const tint = m.cover ? coverColor(m.cover) : "";
    return [
      "compact",
      `${eyes()}${cover(m, 20, 10)}<span class="grow"></span>${bars(tint ? `color-mix(in srgb, ${tint} 55%, #fff)` : "#30D158", m.playing)}`,
      "190px",
    ];
  }
  return ["pill", eyes(), ""];
}

const EYES_ONLY = '<span class="eyes"><i></i><i></i></span>';
// Serpente do mar original da Creta: mexe as barbatanas, pisca e reage ao que a ilha está fazendo.
// O pescoço e o corpo ficam parados e a onda cobre a base; mexem a cabeça (.pb), a cauda (.pt) e a água (.pa).
const PET = `<svg class="pet" viewBox="-1.5 -2.8 35.5 30.8" aria-hidden="true">
<path d="M19.5 26q0-8.6 3.9-8.6T27.3 26" stroke="#0f9d8c" stroke-width="4.2" fill="none"/><path d="M22 16.5l1.4-2.7 1.4 2.7z" fill="#a855f7"/>
<path d="M29.5 26q-.3-3.5 1-5.5" stroke="#0f9d8c" stroke-width="2.8" fill="none"/><path class="pt" d="M30.5 21.8q-3.2-1.9-2.9-5.4 2.2.4 3.1 2 1.1-1.7 3.3-2 0 3.8-3.5 5.4z" fill="#a855f7"/>
<path d="M11.5 15v11.2" stroke="#2dd4bf" stroke-width="7.8"/><path d="M11.5 18v8.2" stroke="#d5fbf3" stroke-width="3.8"/>
<g class="pb"><path class="pw pwl" d="M4 8.8L-1.3 6q.6 2.3 1.7 3.4-1.7.6-2.3 1.8 1.5 1 3 1-.8 1.3-.6 2.6 2.7 0 4.5-2.2z" fill="#a855f7"/>
<path class="pw pwr" d="M19 8.8L24.3 6q-.6 2.3-1.7 3.4 1.7.6 2.3 1.8-1.5 1-3 1 .8 1.3.6 2.6-2.7 0-4.5-2.2z" fill="#a855f7"/>
<path d="M7.8 4L8.6-.7l2 2.1.9-2.9.9 2.9 2-2.1.8 4.7z" fill="#a855f7"/>
<path d="M11.5 1.8c5.9 0 8.7 3.6 8.7 8.8s-3.3 8.9-8.7 8.9-8.7-3.7-8.7-8.9 2.8-8.8 8.7-8.8z" fill="#2dd4bf"/>
<g class="peye"><ellipse cx="7.6" cy="10.8" rx="2.1" ry="2.7" fill="#1b1033"/><ellipse cx="15.4" cy="10.8" rx="2.1" ry="2.7" fill="#1b1033"/><circle cx="8.3" cy="9.8" r=".85" fill="#fff"/><circle cx="16.1" cy="9.8" r=".85" fill="#fff"/></g>
<path class="ps" d="M5.6 11.5q2-2.7 4 0M13.4 11.5q2-2.7 4 0" stroke="#1b1033" stroke-width="1.2" fill="none" stroke-linecap="round"/>
<circle cx="5.5" cy="15" r="1.15" fill="#ff9ecb"/><circle cx="17.5" cy="15" r="1.15" fill="#ff9ecb"/>
<path class="pm" d="M9.7 15.2q1.8 1.5 3.6 0" stroke="#1b1033" stroke-width="1" fill="none" stroke-linecap="round"/>
<ellipse class="po" cx="11.5" cy="15.9" rx="1.4" ry="1.6" fill="#1b1033"/></g>
<path class="pa" d="M2 26.2q2.3-2 4.7 0t4.7 0 4.7 0 4.7 0 4.7 0 4.7 0" stroke="#38bdf8" stroke-width="1.8" fill="none" stroke-linecap="round"/>
<text class="pex" x="28" y="7">!</text><text class="pnote" x="26" y="8">♪</text></svg>`;
/** Mascote: a serpente do mar (com humor do momento) ou os olhinhos. */
function eyes() {
  if (!prefs.pet) return EYES_ONLY;
  const mood = S.claude.length || dueRem() ? "alert" : S.drag ? "wow" : playing() ? "sing" : "";
  return mood ? PET.replace('class="pet"', `class="pet ${mood}"`) : PET;
}

/** Cor média da capa (1 pixel), para tingir a pílula de música. Calcula uma vez por capa. */
const colors = new Map<string, string>();
function coverColor(src: string) {
  if (!colors.has(src)) {
    colors.set(src, "");
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = c.height = 1;
      const g = c.getContext("2d")!;
      g.drawImage(img, 0, 0, 1, 1);
      const [r, gr, b] = g.getImageData(0, 0, 1, 1).data;
      colors.set(src, `rgb(${r}, ${gr}, ${b})`);
      render();
    };
    img.src = src;
  }
  return colors.get(src)!;
}

const bars = (c: string, on: boolean) =>
  `<span class="bars${on ? " on" : ""}">${[8, 14, 5, 11].map((h) => `<i style="height:${h}px;background:${c}"></i>`).join("")}</span>`;
const ring = (p: number, c: string) =>
  `<svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true"><circle cx="11" cy="11" r="8" fill="none" stroke="#2C2C2E" stroke-width="3"/><circle cx="11" cy="11" r="8" fill="none" stroke="${c}" stroke-width="3" stroke-dasharray="50.3" stroke-dashoffset="${50.3 * (1 - p)}" stroke-linecap="round" transform="rotate(-90 11 11)"/></svg>`;
const cover = (m: Media, size: number, radius: number) =>
  m.cover
    ? `<img src="${m.cover}" style="width:${size}px;height:${size}px;border-radius:${radius}px;object-fit:cover;flex-shrink:0" alt="">`
    : `<span class="nocover" style="width:${size}px;height:${size}px;border-radius:${radius}px">${svg(I.music, size / 2.4)}</span>`;

// ---------- painel ----------

const card = (label: string, body: string, go = "") =>
  `<div class="card"${go ? ` data-a="view:${go}"` : ""}><span class="label">${label}</span>${body}</div>`;
const meter = (name: string, v: number) =>
  `<div class="meter"><div class="row"><span class="grow">${name}</span><span class="b sm">${Math.round(v)}%</span></div><div class="track"><i style="width:${v}%;background:#30D158"></i></div></div>`;

function dashboard() {
  const st = P.st;
  const foco = card(
    "Foco",
    `<span class="dbig">${mmss(P.left())}</span><span class="muted">${st.running ? (st.stage === "focus" ? "Focando" : "Pausa") : "Parado"} · ${st.done} de ${P.cfg.goal} hoje</span>`,
    "pomodoro",
  );
  const pc = card("Meu PC", meter("CPU", S.sys.cpu) + meter("RAM", S.sys.ram));
  const agent = card(
    "Agentes",
    `<div class="row gap8"><i class="sdot${S.hook ? " on" : ""}"></i><span>Claude Code</span></div>
<span class="muted">${S.claude.length ? `${S.claude.length} pedido(s) esperando` : "Nenhum pedido esperando"}</span>
<span class="muted">Hoje: ${S.decided.allow} aprovados · ${S.decided.deny} negados</span>`,
    "agents",
  );
  return `<div class="cards">${pc}${foco}${agent}</div>${quick()}`;
}

// ---------- som e luz noturna (barra rápida do painel) ----------

function quick() {
  const opts = (list: AudioDev[] = []) =>
    list.map((d) => `<option value="${esc(d.id)}"${d.default ? " selected" : ""}>${esc(d.name)}</option>`).join("") || "<option>Nenhum</option>";
  const n = S.night;
  const night = n
    ? `<button class="qbtn${n.on ? " on" : ""}" data-a="night:toggle">${svg(I.moon, 14)}Luz noturna</button><input id="night-str" class="qrange" type="range" min="0" max="100" value="${Math.round(n.strength * 100)}" title="Intensidade"${n.on ? "" : " disabled"}>`
    : '<span class="muted xs">Luz noturna: ligue uma vez no Windows</span>';
  return `<div class="qrow"><label class="qsel" title="Saída de som">${svg(I.sound, 14)}<select id="aud-out">${opts(S.audio?.output)}</select></label>
<label class="qsel" title="Microfone">${svg(I.mic, 14)}<select id="aud-in">${opts(S.audio?.input)}</select></label>${night}</div>`;
}

let nightTimer = 0; // intensidade ainda não gravada no Windows (0: nenhuma)
async function loadQuick() {
  const [audio, night] = await Promise.all([
    invoke<{ output: AudioDev[]; input: AudioDev[] }>("audio_devices").catch(() => null),
    invoke<{ on: boolean; strength: number }>("night_get").catch(() => null),
  ]);
  if (nightTimer && night && S.night) night.strength = S.night.strength; // a leitura ainda traz o valor antigo
  S.audio = audio;
  S.night = night;
  render();
}

island.addEventListener("change", (e) => {
  const t = e.target as HTMLInputElement;
  if (t.id === "aud-out" || t.id === "aud-in") invoke("audio_set", { id: t.value }).finally(loadQuick);
  if (t.id === "night-str" && S.night) {
    const strength = (S.night.strength = Number(t.value) / 100);
    clearTimeout(nightTimer);
    // Seta segurada muda várias vezes por segundo e cada gravação demora: manda só o último valor.
    const id = (nightTimer = window.setTimeout(() => {
      invoke("night_set", { strength })
        .finally(() => id === nightTimer && (nightTimer = 0))
        .catch(() => {
          island.dataset.html = ""; // redesenha mesmo se o HTML antigo já tinha o valor que vai voltar
          loadQuick();
        });
    }, 200));
  }
  if (t.type !== "range") t.blur(); // libera o redesenho da ilha
});

// ---------- agentes (Claude) ----------

function agentsView() {
  const list = `<div class="col gap12 agents">
<div class="row gap8"><i class="sdot${S.hook ? " on" : ""}"></i><span class="lg">Claude Code</span></div>
<span class="muted sm">${S.hook ? "Hook instalado" : "Hook não instalado"}</span>
<span class="muted sm">Hoje: ${S.decided.allow} aprovados · ${S.decided.deny} negados</span>
${S.hook ? "" : '<button class="small" data-a="hook:on">Instalar hook</button>'}${S.hookMsg ? `<span class="muted xs">${esc(S.hookMsg)}</span>` : ""}</div>`;
  const r = S.claude[0];
  if (!r)
    return `<div class="split">${list}<div class="preq idle"><span class="plabel">Sem pedidos</span><span class="muted">Quando o Claude Code pedir permissão, o pedido aparece aqui.</span></div></div>`;
  const t = r.tool;
  const input = r.input ?? {};
  const pick = (k: string) => (typeof input[k] === "string" ? (input[k] as string) : "");
  const [title, detail] =
    t === "Bash"
      ? ["O Claude Code quer rodar:", pick("command")]
      : ["Edit", "Write", "MultiEdit", "NotebookEdit"].includes(t)
        ? ["O Claude Code quer editar:", pick("file_path") || pick("notebook_path")]
        : t === "Read"
          ? ["O Claude Code quer ler:", pick("file_path")]
          : t === "WebFetch" || t === "WebSearch"
            ? ["O Claude Code quer acessar a web:", pick("url") || pick("query")]
            : [`O Claude Code quer usar ${t}:`, JSON.stringify(input).slice(0, 300)];
  return `<div class="split">${list}<div class="preq">
<div class="row"><span class="plabel grow">Pedido de permissão</span>${S.claude.length > 1 ? `<span class="badge">1 de ${S.claude.length}</span>` : ""}</div>
<span>${esc(title)}</span><pre class="code">${esc(detail)}</pre>
<div class="row gap8"><button class="btn rb" data-a="claude:deny">Negar</button><button class="btn rb light" data-a="claude:allow">Permitir</button><span class="grow"></span><button class="link" data-a="claude:term">No terminal</button></div>
<span class="muted xs ellipsis">${esc(r.cwd ?? "")}</span></div></div>`;
}

function decide(allow: boolean | null) {
  const r = S.claude.shift();
  if (r) invoke("claude_decide", { id: r.id, allow });
  if (allow === true) {
    S.decided.allow++;
    play("approve");
  }
  if (allow === false) {
    S.decided.deny++;
    play("deny");
  }
  render();
}

// ---------- foco ----------

function pomodoroView() {
  const st = P.st;
  const c = st.stage === "focus" ? "#30D158" : "#64D2FF";
  const R = 56;
  const len = 2 * Math.PI * R;
  const big = `<div class="bigring"><svg width="130" height="130" viewBox="0 0 130 130" aria-hidden="true"><circle cx="65" cy="65" r="${R}" fill="none" stroke="#2C2C2E" stroke-width="9"/><circle cx="65" cy="65" r="${R}" fill="none" stroke="${c}" stroke-width="9" stroke-linecap="round" stroke-dasharray="${len}" stroke-dashoffset="${len * P.progress()}" transform="rotate(-90 65 65)"/></svg>${
    S.pomoEdit
      ? `<span><input id="pomo-min" inputmode="numeric" placeholder="mm:ss" value="${mmss(P.left())}" autocomplete="off"></span>`
      : `<span class="editable" data-a="pomo:edit" title="${st.running ? "Pause para mudar o tempo" : "Clique para mudar o tempo"}">${mmss(P.left())}</span>`
  }</div>`;
  const title = st.stage === "focus" ? (st.running ? "Focando" : "Hora de focar") : st.stage === "short" ? "Pausa curta" : "Pausa longa";
  const sub =
    st.stage === "focus"
      ? `Sessão ${P.session()} de ${P.cfg.every} · ${st.done} de ${P.cfg.goal} hoje${st.running ? "" : " · clique no tempo para mudar"}`
      : `Respira. Depois: foco de ${P.cfg.focus} min.`;
  const tabs = (
    [
      ["focus", "Foco"],
      ["short", "Pausa curta"],
      ["long", "Pausa longa"],
    ] as const
  )
    .map(([s, n]) => `<button data-a="pomo:stage:${s}" class="chip${st.stage === s ? " on" : ""}">${n}</button>`)
    .join("");
  return `<div class="split">${big}<div class="col gap12">
<span class="rtitle">${title}</span><span class="muted">${sub}</span>
<div class="row gap8"><button class="btn rb light" data-a="pomo:toggle">${st.running ? "Pausar" : "Começar"}</button><button class="btn rb" data-a="pomo:reset">Zerar</button><button class="btn rb" data-a="pomo:skip">Pular</button><button class="btn rb" data-a="pomo:plus5">+5 min</button></div>
<div class="row gap8"><div class="chips">${tabs}</div></div><button class="link start" data-a="pomo:settings">Ajustar tempos</button></div></div>`;
}

// ---------- música ----------

function musicView() {
  const m = S.media;
  if (!m) return `<div class="empty muted">Nada tocando agora. Toque algo no Spotify, YouTube ou outro player.</div>`;
  const pos = mediaPos();
  const pct = m.duration ? (pos / m.duration) * 100 : 0;
  let lyr = '<span class="lyr dim">Sem letra para esta música.</span>';
  if (!prefs.lyrics) lyr = '<span class="lyr dim">Letra desligada nos ajustes.</span>';
  else if (S.lyrics?.length) {
    let i = S.lyrics.findIndex((l) => l.t > pos + 0.3) - 1;
    if (i < -1) i = S.lyrics.length - 1;
    const line = (j: number) => esc(S.lyrics![j]?.text ?? "");
    lyr = `<span class="lyr dim">${i > 0 ? line(i - 1) : ""}</span><span class="lyr cur">${i >= 0 ? line(i) || "♪" : "♪"}</span><span class="lyr dim">${line(i + 1)}</span>`;
  }
  return `<div class="split music"><div class="col gap8">${cover(m, 72, 16)}
<span class="mtitle ellipsis">${esc(m.title)}</span><span class="muted ellipsis">${esc(m.artist)}</span>
<div class="row gap8 mono xs muted"><span>${mmss(pos * 1000)}</span><div class="track grow seek" title="Clique para pular"><i style="width:${pct}%"></i></div><span>${mmss(m.duration * 1000)}</span></div>
<div class="row gap16"><button class="ghost" data-a="media:prev" aria-label="Anterior">${svg(I.prev, 20)}</button><button class="ghost" data-a="media:toggle" aria-label="Tocar ou pausar">${svg(m.playing ? I.pause : I.play, 22)}</button><button class="ghost" data-a="media:next" aria-label="Próxima">${svg(I.next, 20)}</button>${bars("#fff", m.playing)}</div></div>
<div class="col gap12 lyrics">${lyr}</div></div>`;
}

async function loadLyrics(m: Media) {
  const key = `${m.artist}|${m.title}`;
  if (S.lyricsKey === key) return;
  S.lyricsKey = key;
  S.lyrics = null;
  let lrc = localStorage.getItem("lrc:" + key);
  if (lrc === null) {
    try {
      const q = new URLSearchParams({ track_name: m.title, artist_name: m.artist });
      const res = await fetch(`https://lrclib.net/api/search?${q}`);
      const list: { duration: number; syncedLyrics: string | null }[] = await res.json();
      const best = list
        .filter((x) => x.syncedLyrics)
        .sort((a, b) => Math.abs(a.duration - m.duration) - Math.abs(b.duration - m.duration))[0];
      lrc = best?.syncedLyrics ?? "";
      localStorage.setItem("lrc:" + key, lrc);
    } catch {
      lrc = ""; // sem internet: tenta de novo na próxima faixa
    }
  }
  if (S.lyricsKey !== key) return;
  S.lyrics = lrc
    .split("\n")
    .map((l) => l.match(/^\[(\d+):(\d+(?:\.\d+)?)\](.*)$/))
    .filter((x): x is RegExpMatchArray => !!x)
    .map((x) => ({ t: +x[1] * 60 + +x[2], text: x[3].trim() }));
}

// ---------- lembretes ----------

function remAlert(r: Rem) {
  const late = Date.now() - r.at > 60_000 ? `Era às ${hhmm(r.at)}` : "Agora";
  return `<div class="ralert"><span class="rbell">${svg(I.bell, 44, "#F2C94C")}</span><div class="col gap8">
<span class="rtitle">${esc(r.text)}</span><span class="muted">${late} · você pediu às ${hhmm(r.made)}</span>
<div class="row gap8"><button class="btn rb" data-a="rem:snooze:${r.id}">Adiar 10 min</button><button class="btn rb light" data-a="rem:done:${r.id}">Feito</button></div></div></div>`;
}

function remindersView() {
  const list = S.rems
    .map(
      (r) =>
        `<div class="srow"><div class="col grow"><span>${esc(r.text)}</span><span class="muted xs">${new Date(r.at).toLocaleString("pt-BR", { weekday: "short", hour: "2-digit", minute: "2-digit" })}</span></div><button class="small" data-a="rem:done:${r.id}">Apagar</button></div>`,
    )
    .join("");
  const quick = [10, 30, 60]
    .map((n) => `<button class="chip${S.remWhen === "+" + n ? " on" : ""}" data-a="remwhen:+${n}">em ${n < 60 ? n + " min" : "1 h"}</button>`)
    .join("");
  return `<div class="split top"><div class="col gap12"><span class="label">Novo lembrete</span>
<div class="inputrow"><input id="rem-text" placeholder="Lembrar de…" autocomplete="off"><input id="rem-time" type="time"></div>
<div class="row gap8"><div class="chips grow">${quick}</div><button class="btn rb light" data-a="rem:add">Adicionar</button></div></div>
<div class="col gap12"><span class="label">Próximos</span>${list ? `<div class="group scroll">${list}</div>` : '<span class="muted">Nenhum lembrete ainda.</span>'}</div></div>`;
}

function addReminder() {
  const text = (document.querySelector<HTMLInputElement>("#rem-text")?.value ?? "").trim();
  const time = document.querySelector<HTMLInputElement>("#rem-time")?.value ?? "";
  if (!text) return;
  let at: number;
  if (S.remWhen.startsWith("+")) at = Date.now() + Number(S.remWhen.slice(1)) * 60_000;
  else if (time) {
    const [h, mi] = time.split(":").map(Number);
    const d = new Date();
    d.setHours(h, mi, 0, 0);
    if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1); // já passou: amanhã
    at = d.getTime();
  } else return;
  S.rems.push({ id: Date.now(), text, at, made: Date.now() });
  S.rems.sort((a, b) => a.at - b.at);
  S.remWhen = "";
  saveRems();
  for (const id of ["rem-text", "rem-time"]) {
    const el = document.getElementById(id) as HTMLInputElement | null;
    if (el) el.value = "";
  }
}

// ---------- calendário ----------

const modeChips = () =>
  `<div class="chips">${(["semana", "mes"] as const).map((m) => `<button class="chip${S.cal.mode === m ? " on" : ""}" data-a="cal:mode:${m}">${m === "mes" ? "Mês" : "Semana"}</button>`).join("")}</div>`;

function calendarView() {
  if (S.cal.mode === "semana") return weekView();
  const { y, m, sel } = S.cal;
  const first = new Date(y, m, 1);
  const days = new Date(y, m + 1, 0).getDate();
  const today = ymd(new Date());
  const cells: string[] = Array.from({ length: first.getDay() }, () => "<span></span>");
  for (let d = 1; d <= days; d++) {
    const key = ymd(new Date(y, m, d));
    const cls = ["cday", key === sel && "sel", key === today && "today", S.notes[key]?.length && "has"].filter(Boolean).join(" ");
    cells.push(`<button class="${cls}" data-a="cal:pick:${key}">${d}</button>`);
  }
  const mo = first.toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
  const month = mo[0].toUpperCase() + mo.slice(1);
  const grid = `<div class="col gap8">${modeChips()}<div class="row"><button class="hbtn" data-a="cal:prev" aria-label="Mês anterior">‹</button><span class="b grow center-t">${month}</span><button class="hbtn" data-a="cal:next" aria-label="Próximo mês">›</button></div>
<div class="cgrid">${["D", "S", "T", "Q", "Q", "S", "S"].map((w) => `<span class="muted xs">${w}</span>`).join("")}${cells.join("")}</div></div>`;
  const [yy, mm, dd] = sel.split("-").map(Number);
  const title = new Date(yy, mm - 1, dd).toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
  const evs = ICS.between(S.events, new Date(yy, mm - 1, dd), new Date(yy, mm - 1, dd + 1))
    .map((e) => `<div class="srow"><span class="evdot" style="background:${evColor(e.title)}"></span><span class="grow">${esc(e.title)}</span><span class="muted xs">${e.allDay ? "dia todo" : hm(e.start)}</span></div>`)
    .join("");
  const list = evs + (S.notes[sel] ?? [])
    .map((n, i) => `<div class="srow"><span class="grow">${esc(n)}</span><button class="small" data-a="cal:del:${sel}:${i}">Apagar</button></div>`)
    .join("");
  return `<div class="split top cal">${grid}<div class="col gap8"><span class="label">${title}</span>
${list ? `<div class="group scroll">${list}</div>` : '<span class="muted sm">Sem anotações neste dia.</span>'}
<div class="inputrow"><input id="cal-in" placeholder="Anotar neste dia…" autocomplete="off"><button class="send" data-a="cal:add" aria-label="Adicionar">${svg(I.send, 14, "#000")}</button></div></div></div>`;
}

// ---------- semana (Google Agenda) ----------

const H0 = 7, H1 = 23, PX = 26; // das 7h às 23h, 26 px por hora
const hm = (d: Date) => d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
const COLORS = ["#0a84ff", "#30d158", "#bf5af2", "#ff9f0a", "#ff375f", "#64d2ff"];
const evColor = (t: string) => COLORS[[...t].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % COLORS.length];
function monday(off = S.cal.wk) {
  const d = new Date();
  // no fim de semana já mostra a próxima semana
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7) + (d.getDay() % 6 ? 0 : 7) + 7 * off);
}

function weekView() {
  const mon = monday();
  const days = Array.from({ length: 5 }, (_, i) => new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + i));
  const fri = days[4];
  const label = `${mon.getDate()}${mon.getMonth() === fri.getMonth() ? "" : " " + mon.toLocaleDateString("pt-BR", { month: "short" })} – ${fri.toLocaleDateString("pt-BR", { day: "numeric", month: "short" })}`.replace(/\./g, "");
  const today = ymd(new Date());
  const now = new Date();
  const nowH = now.getHours() + now.getMinutes() / 60;
  const head = days
    .map((d) => `<span class="wkh${ymd(d) === today ? " today" : ""}">${d.toLocaleDateString("pt-BR", { weekday: "short" }).replace(".", "")} <b>${d.getDate()}</b></span>`)
    .join("");
  let allDay = "";
  const cols = days
    .map((d) => {
      const key = ymd(d);
      const evs = ICS.between(S.events, d, new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1));
      allDay += `<div class="wkad">${evs.filter((e) => e.allDay).map((e) => `<span class="ev" style="--c:${evColor(e.title)}" title="${esc(e.title)}">${esc(e.title)}</span>`).join("")}</div>`;
      // faixas: eventos que se sobrepõem dividem a largura
      const lanes: number[] = [];
      const timed = evs
        .filter((e) => !e.allDay)
        .map((e) => {
          const s = Math.max(H0, (+e.start - +d) / 3600000);
          const f = Math.min(H1, (+e.end - +d) / 3600000);
          let lane = lanes.findIndex((end) => end <= s);
          if (lane < 0) lane = lanes.push(0) - 1;
          lanes[lane] = f;
          return { e, s, f, lane };
        })
        .filter((x) => x.f > x.s);
      const n = Math.max(1, lanes.length);
      const blocks = timed
        .map(
          ({ e, s, f, lane }) =>
            `<div class="ev" style="--c:${evColor(e.title)};top:${(s - H0) * PX}px;height:${Math.max(14, (f - s) * PX - 2)}px;left:${(lane / n) * 100}%;width:calc(${100 / n}% - 2px)" title="${esc(e.title)} · ${hm(e.start)}–${hm(e.end)}"><b>${esc(e.title)}</b>${f - s >= 1 ? `<span>${hm(e.start)}</span>` : ""}</div>`,
        )
        .join("");
      const slots = Array.from({ length: H1 - H0 }, (_, h) => `<i class="slot" data-a="wk:new:${key}:${H0 + h}"></i>`).join("");
      const line = key === today && nowH >= H0 && nowH < H1 ? `<div class="nowline" style="top:${(nowH - H0) * PX}px"></div>` : "";
      return `<div class="wkcol">${slots}${blocks}${line}</div>`;
    })
    .join("");
  const hours = Array.from({ length: H1 - H0 }, (_, h) => `<span>${H0 + h}h</span>`).join("");
  const status = !prefs.ics ? '<span class="muted xs">Cole o link da agenda em Ajustes › Agenda</span>' : S.icsMsg && !S.events.length ? `<span class="muted xs">${esc(S.icsMsg)}</span>` : "";
  return `<div class="col gap8"><div class="row gap8">${modeChips()}<button class="hbtn" data-a="wk:prev" aria-label="Semana anterior">‹</button><button class="b wklabel" data-a="wk:today">${label}</button><button class="hbtn" data-a="wk:next" aria-label="Próxima semana">›</button><span class="grow"></span>${status}<button class="small" data-a="wk:new">+ Evento</button></div>
<div class="wkgrid"><span></span>${head}</div>${allDay.includes("ev") ? `<div class="wkgrid"><span></span>${allDay}</div>` : ""}
<div class="wk scroll" id="wk"><div class="wkgrid" style="height:${(H1 - H0) * PX}px"><div class="wkhours">${hours}</div>${cols}</div></div></div>`;
}

// Abre o Google Agenda já com o horário preenchido (o link iCal é só leitura).
function newEvent(day?: string, hour?: number) {
  let s: Date;
  if (day) {
    const [y, m, d] = day.split("-").map(Number);
    s = new Date(y, m - 1, d, hour ?? 9);
  } else {
    const now = new Date();
    s = S.cal.wk === 0 ? new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours() + 1) : new Date(+monday() + 9 * 3600000);
  }
  const f = (d: Date) => ymd(d).replace(/-/g, "") + "T" + String(d.getHours()).padStart(2, "0") + "0000";
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  invoke("open_url", { url: `https://calendar.google.com/calendar/render?action=TEMPLATE&dates=${f(s)}/${f(new Date(+s + 3600000))}&ctz=${encodeURIComponent(tz)}` });
}

async function syncIcs() {
  if (!prefs.ics) return;
  try {
    const text = await invoke<string>("ics_fetch", { url: prefs.ics });
    if (!text.includes("BEGIN:VCALENDAR")) throw "O link não devolveu uma agenda. Confira se é o endereço secreto iCal.";
    S.events = ICS.parse(text);
    localStorage.setItem("creta-ics", text);
    S.icsMsg = `Atualizado às ${hm(new Date())}`;
  } catch (err) {
    S.icsMsg = String(err);
  }
  render();
}

function addNote() {
  const el = document.querySelector<HTMLInputElement>("#cal-in");
  const text = el?.value.trim();
  if (!text) return;
  (S.notes[S.cal.sel] ??= []).push(text);
  saveNotes();
  el!.value = "";
}

// ---------- bandeja de arquivos ----------

const saveTray = () => localStorage.setItem("creta-tray", JSON.stringify(S.tray));

function addToTray(paths: string[]) {
  S.tray = [...paths, ...S.tray.filter((t) => !paths.includes(t))].slice(0, 24);
  saveTray();
  S.view = "tray";
  S.open = true;
}

function trayView() {
  if (!S.tray.length)
    return `<div class="empty muted">${svg(I.tray, 22)}<span>Arraste arquivos até a ilha e solte do lado direito, em <b>Guardar na bandeja</b>.<br>Depois é só arrastar daqui para a pasta, o Discord, o e-mail…</span></div>`;
  const tiles = S.tray
    .map((f, i) => {
      const name = baseName(f);
      const ext = name.includes(".") ? esc(extOf(f).slice(0, 4)) : svg(I.folder, 18, "#fff"); // sem extensão: pasta
      return `<div class="tile" data-a="tray:drag:${i}" title="${esc(f)}"><span class="ext">${ext}</span><span class="tname clamp2">${esc(name)}</span><button class="tx" data-a="tray:del:${i}" aria-label="Tirar">${svg(I.close, 10)}</button></div>`;
    })
    .join("");
  return `<div class="col gap8"><div class="tray scroll">${tiles}</div>
<div class="row gap8"><button class="small" data-a="tray:all">Arrastar todos</button><button class="small" data-a="tray:clear">Limpar</button><span class="muted xs grow">Segure e arraste um arquivo para fora da ilha. O original continua onde estava.</span></div></div>`;
}

let dragIcon = "";
/** Miniatura que acompanha o cursor (o plugin pede um PNG). */
function icon() {
  if (dragIcon) return dragIcon;
  const c = document.createElement("canvas");
  c.width = c.height = 48;
  const g = c.getContext("2d")!;
  g.fillStyle = "#1c1c1e";
  g.beginPath();
  g.roundRect(4, 2, 40, 44, 10);
  g.fill();
  g.strokeStyle = "#BF5AF2";
  g.lineWidth = 3;
  g.stroke();
  g.fillStyle = "#fff";
  g.font = "22px sans-serif";
  g.textAlign = "center";
  g.fillText("📄", 24, 32);
  return (dragIcon = c.toDataURL("image/png"));
}

function dragOut(paths: string[]) {
  if (!paths.length) return;
  S.dragOut = true;
  const done = () => setTimeout(() => (S.dragOut = false), 300);
  const ch = new Channel();
  ch.onmessage = done;
  invoke("plugin:drag|start_drag", { item: paths, image: icon(), options: { mode: "copy" }, onEvent: ch }).catch(done);
}

// ---------- área de transferência ----------

function clipboardView() {
  if (!S.clips.length) return '<div class="empty muted">Nada copiado ainda. Copie um texto (Ctrl+C) e ele aparece aqui.</div>';
  const items = S.clips
    .map(
      (c, i) =>
        `<div class="clip${S.copied === i ? " done" : ""}" data-a="clip:copy:${i}" title="Clique para copiar de novo"><span class="clamp2">${esc(c.text.replace(/\s+/g, " ").slice(0, 300))}</span>
<span class="muted xs">${S.copied === i ? "Copiado!" : hhmm(c.at)}</span><button class="xbtn" data-a="clip:del:${i}" aria-label="Apagar">${svg(I.close, 12)}</button></div>`,
    )
    .join("");
  return `<div class="row"><span class="label grow">Últimos ${S.clips.length} · clique para copiar de novo</span><button class="link" data-a="clip:clear">Limpar tudo</button></div><div class="clips scroll">${items}</div>`;
}

// ---------- chat ----------

function chatView() {
  const msgs = S.chat.msgs
    .map((m) => `<div class="${m.me ? "me" : "ai"}">${esc(m.text).replace(/\n/g, "<br>")}</div>`)
    .join("");
  return `<div id="chat-log" class="chatlog">${msgs || '<span class="muted">Pergunte ou peça algo. Ações no PC pedem sua aprovação aqui.</span>'}${S.chat.busy ? '<span class="muted sm">Pensando…</span>' : ""}</div>
<div class="inputrow"><textarea id="chat-in" rows="1" placeholder="Pergunte algo…"></textarea><button class="send" data-a="chat:send" aria-label="Enviar">${svg(I.send, 14, "#000")}</button></div>`;
}

async function sendChat() {
  const text = S.chat.draft.trim();
  if (!text || S.chat.busy) return;
  S.chat.msgs.push({ me: true, text });
  play("send");
  S.chat.draft = "";
  S.chat.busy = true;
  render();
  try {
    const r = await invoke<{ text: string; session: string | null }>("chat", {
      prompt: text,
      session: S.chat.session,
      tools: prefs.chatTools,
    });
    S.chat.msgs.push({ me: false, text: r.text });
    play("reply");
    S.chat.session = r.session ?? S.chat.session;
  } catch (e) {
    S.chat.msgs.push({ me: false, text: `Erro: ${e}` });
  }
  S.chat.busy = false;
  render();
}

// ---------- conversor ----------

const DOC = ["pdf", "docx", "txt", "md"];
const extOf = (p: string) => p.split(".").pop()?.toLowerCase() ?? "";
const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;

function convertView() {
  if (!S.file)
    return `<div class="drop">${svg(I.drop, 20)}<span class="b">Arraste um arquivo até a ilha</span><span class="muted sm">PDF, Word, TXT ou MD${S.convertMsg ? ` · ${esc(S.convertMsg)}` : ""}</span></div>`;
  const from = extOf(S.file);
  const opts = DOC.filter((d) => d !== from)
    .map((d, i) => `<button class="btn rb${i === 0 ? " light" : ""}" data-a="conv:${d}" ${S.converting ? "disabled" : ""}>${d === "docx" ? "Word" : d.toUpperCase()}</button>`)
    .join("");
  return `<div class="split"><div class="row gap12"><span class="fileicon">${svg(I.file, 28)}</span><div class="col"><span class="rtitle ellipsis">${esc(baseName(S.file))}</span><span class="muted">${from.toUpperCase()}</span></div></div>
<div class="col gap12"><span class="label">Converter para</span><div class="row gap8">${opts}</div>
<span class="muted sm">${S.converting ? "Convertendo…" : esc(S.convertMsg || "Salva na mesma pasta. O original fica intacto.")}</span></div></div>`;
}

async function convertTo(to: string) {
  S.converting = true;
  render();
  try {
    const out = await invoke<string>("convert", { path: S.file, to });
    S.convertMsg = `Salvo: ${baseName(out)}`;
  } catch (e) {
    S.convertMsg = String(e);
  }
  S.converting = false;
  render();
}

// ---------- ajustes ----------

const TABS = ["Geral", "Funções", "Claude", "Pomodoro", "Música", "Agenda", "Conversor", "Chat"];
const toggle = (on: boolean, a: string) =>
  `<button class="switch${on ? " on" : ""}" data-a="${a}" aria-pressed="${on}"><i></i></button>`;
const row = (label: string, right: string, sub = "") =>
  `<div class="srow"><div class="col grow"><span>${label}</span>${sub ? `<span class="muted xs">${sub}</span>` : ""}</div>${right}</div>`;
const kbd = (k: string) => `<span class="kbd">${k}</span>`;
const stepper = (key: string, value: string) =>
  `<div class="stepper"><button data-a="cfg:${key}:-1">−</button><span>${value}</span><button data-a="cfg:${key}:1">+</button></div>`;

function settingsView() {
  const chips = TABS.map((t) => `<button class="chip${S.tab === t ? " on" : ""}" data-a="tab:${t}">${t}</button>`).join("");
  let body = "";
  switch (S.tab) {
    case "Geral":
      body =
        group(
          row("Mascote serpente do mar", toggle(prefs.pet, "pref:pet"), "no lugar dos olhinhos") +
            row("Iniciar com o Windows", import.meta.env.DEV ? '<span class="muted sm">só no app instalado</span>' : toggle(S.autostart, "autostart")) +
            row("Esconder em tela cheia e jogos", '<span class="muted sm">sempre</span>'),
        ) +
        group(
          row("Mostrar ou esconder", kbd("Ctrl+Alt+H")) +
            row("Ditado (liga/desliga)", kbd("Ctrl+Alt+Numpad 7")) +
            row("Abrir o chat", kbd("Ctrl+Alt+C")) +
            row("Pomodoro: iniciar/pausar", kbd("Ctrl+Alt+P")),
        ) +
        group(row("Sair da Creta", '<button class="small danger" data-a="app:quit">Sair</button>', "fecha de vez; para abrir de novo, procure Creta no menu Iniciar"));
      break;
    case "Funções": {
      const names: [Mod, string][] = [
        ["claude", "Aprovação do Claude"],
        ["music", "Música com letra"],
        ["pomodoro", "Pomodoro"],
        ["dictation", "Ditado"],
        ["chat", "Chat com IA"],
        ["convert", "Conversor"],
        ["reminders", "Lembretes"],
        ["calendar", "Calendário"],
        ["clipboard", "Histórico da área de transferência"],
        ["tray", "Bandeja de arquivos"],
      ];
      body = group(names.map(([m, n]) => row(n, toggle(prefs.mods[m], `mod:${m}`))).join(""));
      break;
    }
    case "Claude":
      body =
        group(
          row(
            "Hook no Claude Code",
            `<button class="small" data-a="hook:${S.hook ? "off" : "on"}">${S.hook ? "Remover" : "Instalar"}</button>`,
            S.hook ? "Instalado em ~/.claude/settings.json" : "Não instalado",
          ) + row("Tempo limite do pedido", '<span class="muted sm">120 s</span>', "depois disso volta para o terminal"),
        ) + (S.hookMsg ? `<span class="muted xs">${esc(S.hookMsg)}</span>` : "");
      break;
    case "Pomodoro": {
      const c = (S.draft ??= { ...P.cfg });
      const dirty = JSON.stringify(c) !== JSON.stringify(P.cfg);
      const presets = P.PRESETS.map(
        (p, i) =>
          `<button class="preset${c.focus === p.focus && c.short === p.short && c.long === p.long ? " on" : ""}" data-a="preset:${i}"><span class="xs">${p.name}</span><span class="b">${p.focus} · ${p.short}</span></button>`,
      ).join("");
      body =
        `<div class="grid3">${presets}</div>` +
        group(
          row("Foco", stepper("focus", `${c.focus} min`)) +
            row("Pausa curta", stepper("short", `${c.short} min`)) +
            row("Pausa longa", stepper("long", `${c.long} min`)) +
            row("Sessões até a pausa longa", stepper("every", `${c.every}`)) +
            row("Meta do dia", stepper("goal", `${c.goal}`)),
        ) +
        `<div class="col gap12">${group(
          row("Começar a pausa sozinho", toggle(c.autoBreak, "pomo:autoBreak")) +
            row("Começar o foco sozinho", toggle(c.autoFocus, "pomo:autoFocus")),
        )}<div class="row gap8"><button class="btn rb${dirty ? " light" : ""}" data-a="pomo:save" ${dirty ? "" : "disabled"}>Salvar</button><span class="muted sm">${dirty ? "Alterações não salvas" : esc(S.savedMsg)}</span></div></div>`;
      break;
    }
    case "Música":
      body = group(
        row("Mostrar a letra", toggle(prefs.lyrics, "pref:lyrics"), "letra sincronizada da LRCLIB") +
          row("Mostrar na pílula ao tocar", toggle(prefs.musicPill, "pref:musicPill")) +
          row("Limpar letras guardadas", '<button class="small" data-a="lyrics:clear">Limpar</button>'),
      );
      break;
    case "Agenda":
      body =
        `<div class="col gap8"><span class="muted sm">No Google Agenda (no navegador): Configurações › clique na sua agenda › <b>Endereço secreto no formato iCal</b>. Copie e cole aqui.</span>
<div class="inputrow"><input id="ics-in" placeholder="https://calendar.google.com/calendar/ical/…/basic.ics" autocomplete="off" value="${esc(prefs.ics)}"><button class="small" data-a="ics:save">Salvar</button></div>
<span class="muted xs">${esc(S.icsMsg)}</span></div>` +
        group(row("Atualizar agora", '<button class="small" data-a="ics:sync">Atualizar</button>', "atualiza sozinho a cada 10 min") + row("Remover a agenda", '<button class="small" data-a="ics:clear">Remover</button>'));
      break;
    case "Conversor": {
      const t = S.tools;
      const st = (ok?: boolean) => (t ? (ok ? '<span class="ok-t">Encontrado</span>' : '<span class="warn-t">Falta</span>') : '<span class="muted sm">…</span>');
      body =
        group(
          row("Pandoc", st(t?.pandoc), "winget install JohnMacFarlane.Pandoc") +
            row("LibreOffice", st(t?.soffice), "winget install TheDocumentFoundation.LibreOffice") +
            row("pdftotext", st(t?.pdftotext), "winget install oschwartz10612.Poppler"),
        ) + '<span class="muted xs">Depois de instalar, feche e abra a Creta.</span>';
      break;
    }
    case "Chat":
      body = group(
        row("Usa o Claude Code do PC", '<span class="muted sm">claude -p</span>', "o seu plano, sem chave de API") +
          row("Pode agir no PC", toggle(prefs.chatTools, "pref:chatTools"), "cria pastas, mexe em arquivos e roda comandos na Área de Trabalho, sempre pedindo aprovação") +
          row("Limpar a conversa", '<button class="small" data-a="chat:clear">Limpar</button>'),
      );
      break;
  }
  return `<div class="chips">${chips}</div><div class="sgrid">${body}</div>`;
}
const group = (inner: string) => `<div class="group">${inner}</div>`;

async function openTab(tab: string) {
  S.tab = tab;
  if (tab === "Pomodoro") {
    S.draft = { ...P.cfg };
    S.savedMsg = "";
  }
  if (tab === "Geral") S.autostart = await isEnabled();
  if (tab === "Claude") S.hook = await invoke<boolean>("hook_status");
  if (tab === "Conversor") S.tools = await invoke<Tools>("tools_status");
  render();
}

// ---------- ações (pointerdown: não perde o clique quando o painel redesenha) ----------

island.addEventListener("pointerdown", async (e) => {
  if (!island.classList.contains("panel")) return openIsland(); // minimizada: o clique abre
  const bar = (e.target as HTMLElement).closest<HTMLElement>(".seek");
  if (bar && S.media?.duration) {
    // clique na barra da música: pula para aquele ponto
    const r = bar.getBoundingClientRect();
    const secs = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * S.media.duration;
    invoke("media_seek", { secs });
    S.media.position = secs; // já mostra no lugar novo, sem esperar o próximo aviso do Windows
    S.mediaAt = performance.now();
    return render();
  }
  const el = (e.target as HTMLElement).closest<HTMLElement>("[data-a]");
  if (!el || (el as HTMLButtonElement).disabled) return;
  const [kind, a, b] = el.dataset.a!.split(":");
  switch (kind) {
    case "app":
      if (a === "quit") getCurrentWindow().close();
      break;
    case "night":
      if (S.night) {
        S.night.on = !S.night.on;
        invoke("night_set", { on: S.night.on }).catch(loadQuick);
      }
      break;
    case "dash":
      if (a === "collapse") close();
      if (a === "sound") {
        prefs.sound = !prefs.sound;
        sound.on = prefs.sound;
        savePrefs();
      }
      break;
    case "cal": {
      if (a === "prev" || a === "next") {
        const d = new Date(S.cal.y, S.cal.m + (a === "next" ? 1 : -1), 1);
        S.cal.y = d.getFullYear();
        S.cal.m = d.getMonth();
      }
      if (a === "pick") S.cal.sel = b;
      if (a === "mode") S.cal.mode = b as "mes" | "semana";
      if (a === "add") addNote();
      if (a === "del") {
        const [, , day, i] = el.dataset.a!.split(":");
        S.notes[day]?.splice(Number(i), 1);
        if (!S.notes[day]?.length) delete S.notes[day];
        saveNotes();
      }
      break;
    }
    case "tray":
      if (a === "drag") return dragOut([S.tray[Number(b)]]);
      if (a === "all") return dragOut(S.tray);
      if (a === "del") S.tray.splice(Number(b), 1);
      if (a === "clear") S.tray = [];
      saveTray();
      break;
    case "wk":
      if (a === "prev") S.cal.wk--;
      if (a === "next") S.cal.wk++;
      if (a === "today") S.cal.wk = 0;
      if (a === "new") newEvent(b, el.dataset.a!.split(":")[3] ? Number(el.dataset.a!.split(":")[3]) : undefined);
      break;
    case "ics":
      if (a === "save") prefs.ics = document.querySelector<HTMLInputElement>("#ics-in")?.value.trim() ?? "";
      if (a === "clear") {
        prefs.ics = "";
        S.events = [];
        localStorage.removeItem("creta-ics");
        const inp = document.querySelector<HTMLInputElement>("#ics-in");
        if (inp) inp.value = "";
      }
      savePrefs();
      S.icsMsg = prefs.ics ? "Baixando…" : "Sem agenda.";
      syncIcs();
      break;
    case "clip": {
      const i = Number(b);
      if (a === "copy" && S.clips[i]) {
        invoke("clip_set", { text: S.clips[i].text });
        S.copied = i;
        play("page");
        setTimeout(() => {
          S.copied = -1;
          render();
        }, 1200);
      }
      if (a === "del") S.clips.splice(i, 1);
      if (a === "clear") S.clips = [];
      saveClips();
      break;
    }
    case "remwhen":
      S.remWhen = S.remWhen === a ? "" : a;
      break;
    case "rem":
      if (a === "add") addReminder();
      else {
        const r = S.rems.find((x) => x.id === Number(b));
        if (r && a === "snooze") r.at = Date.now() + 10 * 60_000;
        if (r && a === "done") S.rems = S.rems.filter((x) => x !== r);
        S.rems.sort((x, y) => x.at - y.at);
        saveRems();
        rang.delete(Number(b));
      }
      break;
    case "view":
      if (S.view !== a) play("tab");
      S.view = a as View;
      if (a === "agents") S.hook = await invoke<boolean>("hook_status");
      if (a === "settings") return openTab(S.tab);
      if (a === "convert" && !S.tools) S.tools = await invoke<Tools>("tools_status");
      break;
    case "claude":
      return decide(a === "allow" ? true : a === "deny" ? false : null);
    case "media":
      invoke("media_control", { action: a });
      if (a === "toggle" && S.media) S.media.playing = !S.media.playing;
      break;
    case "pomo":
      if (a === "edit" && !P.st.running) {
        S.pomoEdit = true;
        render();
        const inp = document.querySelector<HTMLInputElement>("#pomo-min");
        inp?.focus();
        inp?.select();
        return;
      }
      if (a === "toggle") P.toggle();
      if (a === "reset") P.reset();
      if (a === "skip") P.next(false);
      if (a === "plus5") P.plus5();
      if (a === "stage") P.setStage(b as P.Stage);
      if ((a === "autoBreak" || a === "autoFocus") && S.draft) {
        S.draft[a] = !S.draft[a];
        S.savedMsg = "";
      }
      if (a === "save" && S.draft) {
        for (const k of ["focus", "short", "long", "every", "goal"] as const) P.setCfg(k, S.draft[k]);
        P.cfg.autoBreak = S.draft.autoBreak;
        P.cfg.autoFocus = S.draft.autoFocus;
        P.save();
        S.draft = { ...P.cfg };
        S.savedMsg = "Salvo ✓";
        play("approve");
      }
      if (a === "settings") {
        S.view = "settings";
        return openTab("Pomodoro");
      }
      break;
    case "cfg": {
      if (!S.draft) break;
      const [min, max, step] = P.LIMITS[a];
      const d = S.draft as unknown as Record<string, number>;
      d[a] = Math.min(max, Math.max(min, d[a] + step * Number(b)));
      S.savedMsg = "";
      break;
    }
    case "preset":
      if (S.draft) Object.assign(S.draft, { focus: P.PRESETS[Number(a)].focus, short: P.PRESETS[Number(a)].short, long: P.PRESETS[Number(a)].long });
      S.savedMsg = "";
      break;
    case "chat":
      if (a === "send") {
        e.preventDefault();
        return sendChat();
      }
      if (a === "clear") S.chat = { msgs: [], session: null, busy: false, draft: "" };
      break;
    case "conv":
      return convertTo(a);
    case "tab":
      return openTab(a);
    case "autostart":
      if (import.meta.env.DEV) break; // o dev registraria o creta.exe de debug, que precisa do terminal
      await ((await isEnabled()) ? disable() : enable());
      S.autostart = await isEnabled();
      break;
    case "mod":
      prefs.mods[a as Mod] = !prefs.mods[a as Mod];
      savePrefs();
      break;
    case "pref":
      prefs[a] = !prefs[a];
      savePrefs();
      break;
    case "lyrics":
      Object.keys(localStorage)
        .filter((k) => k.startsWith("lrc:"))
        .forEach((k) => localStorage.removeItem(k));
      S.lyricsKey = "";
      break;
    case "hook":
      try {
        S.hook = await invoke<boolean>("hook_install", { install: a === "on" });
        S.hookMsg = S.hook ? "Pronto. Abra uma nova sessão do Claude Code." : "Hook removido.";
      } catch (err) {
        S.hookMsg = String(err);
      }
      break;
  }
  render();
});

// Roda do mouse troca de tela (fora de listas que rolam).
island.addEventListener("wheel", (e) => {
  if (!island.classList.contains("wide") || (e.target as HTMLElement).closest(".chatlog, .scroll, .clips")) return;
  const list = pages().map(([v]) => v);
  const i = Math.max(0, list.indexOf(S.view));
  const next = list[Math.min(list.length - 1, Math.max(0, i + Math.sign(e.deltaY)))];
  if (next !== S.view) play("tab");
  S.view = next;
  render();
});

island.addEventListener("input", (e) => {
  const t = e.target as HTMLTextAreaElement;
  if (t.id === "chat-in") S.chat.draft = t.value;
});
/** Aplica os minutos digitados no anel do pomodoro à etapa atual. */
function applyPomoEdit(save: boolean) {
  if (!S.pomoEdit) return;
  const text = document.querySelector<HTMLInputElement>("#pomo-min")?.value ?? "";
  if (save) P.setCustom(text);
  S.pomoEdit = false;
  render();
}
island.addEventListener("focusout", (e) => {
  if ((e.target as HTMLElement).id === "pomo-min") applyPomoEdit(true);
});

island.addEventListener("keydown", (e) => {
  if ((e.target as HTMLElement).id === "pomo-min" && (e.key === "Enter" || e.key === "Escape")) {
    applyPomoEdit(e.key === "Enter");
    return;
  }
  if ((e.target as HTMLElement).id === "cal-in" && e.key === "Enter") {
    addNote();
    render();
  }
  if ((e.target as HTMLElement).id === "ics-in" && e.key === "Enter") {
    document.querySelector('[data-a="ics:save"]')?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  }
  if ((e.target as HTMLElement).id === "rem-text" && e.key === "Enter") {
    addReminder();
    render();
  }
  if ((e.target as HTMLElement).id === "chat-in" && e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    sendChat();
  }
});

// ---------- eventos do Rust ----------

listen<boolean>("pointer", ({ payload: inside }) => {
  clearTimeout(S.closeTimer);
  S.inside = inside;
  if (!inside && S.open) S.closeTimer = window.setTimeout(close, 800); // saiu do painel aberto: fecha
  render();
});

function openIsland() {
  if (S.open) return;
  play("pageOpen");
  S.open = true;
  if (!pages().some(([v]) => v === S.view)) S.view = "home"; // aba desligada nos ajustes
  loadQuick();
  invoke<boolean>("hook_status").then((h) => (S.hook = h));
  render();
}

function close() {
  if (!S.open) return;
  localStorage.setItem("creta-view", S.view);
  if (!S.claude.length && !dueRem()) play("pageClose");
  S.open = false;
  render();
}

// Texto novo copiado no Windows: vai para o topo do histórico (sem repetir, máx. 30).
listen<string>("clip", ({ payload: text }) => {
  if (!prefs.mods.clipboard || text.length > 20_000) return;
  const wasCopied = S.clips[S.copied]?.text === text; // é o item que a gente acabou de copiar de volta
  S.clips = [{ text, at: Date.now() }, ...S.clips.filter((c) => c.text !== text)].slice(0, 30);
  if (wasCopied) S.copied = 0;
  saveClips();
  if (S.view === "clipboard") render();
});

listen<Req>("claude-request", ({ payload }) => {
  if (!prefs.mods.claude) return void invoke("claude_decide", { id: payload.id, allow: null });
  S.claude.push(payload);
  play("request");
  render();
});
listen<number>("claude-done", ({ payload: id }) => {
  S.claude = S.claude.filter((r) => r.id !== id);
  render();
});

listen<Media | null>("media", ({ payload }) => {
  S.media = payload;
  S.mediaAt = performance.now();
  if (payload && prefs.lyrics && prefs.mods.music) loadLyrics(payload);
});

// Ditado: aperta uma vez para começar, de novo para parar (o "soltar" não é confiável,
// porque a Creta solta Ctrl e Alt sozinha antes de mandar o Win+H).
listen<boolean>("dictation-key", ({ payload: pressed }) => {
  if (!prefs.mods.dictation || !pressed) return;
  S.dictating = !S.dictating;
  invoke("dictate");
  render();
});

listen<string>("open", () => {
  if (!prefs.mods.chat) return;
  S.view = "chat";
  S.open = true;
  render();
  document.querySelector<HTMLTextAreaElement>("#chat-in")?.focus();
});

listen("pomodoro-toggle", () => {
  if (!prefs.mods.pomodoro) return;
  P.toggle();
  render();
});

// Metade esquerda da ilha converte, metade direita guarda na bandeja.
function zoneAt(x: number): "convert" | "tray" {
  if (!prefs.mods.tray) return "convert";
  if (!prefs.mods.convert) return "tray";
  const r = island.getBoundingClientRect();
  return x / devicePixelRatio < r.left + r.width / 2 ? "convert" : "tray";
}

getCurrentWebview().onDragDropEvent(({ payload: p }) => {
  if (S.dragOut || (!prefs.mods.convert && !prefs.mods.tray)) return;
  if (p.type === "enter" || p.type === "over") {
    const z = zoneAt(p.position.x);
    if (S.drag && z === S.dropZone) return;
    S.drag = true;
    S.dropZone = z;
  } else if (p.type === "drop") {
    S.drag = false;
    play("drop");
    if (zoneAt(p.position.x) === "tray") {
      addToTray(p.paths);
      return render();
    }
    const f = p.paths[0] ?? "";
    S.view = "convert";
    S.open = true;
    S.file = DOC.includes(extOf(f)) ? f : "";
    S.convertMsg = "";
    if (f && !S.file) S.convertMsg = "Só PDF, Word, TXT e MD.";
    invoke<Tools>("tools_status").then((t) => (S.tools = t));
  } else {
    S.drag = false;
  }
  render();
});

// ---------- botão direito: menu rápido ----------

document.addEventListener("contextmenu", async (e) => {
  e.preventDefault();
  const menu = await Menu.new({
    items: [
      await MenuItem.new({
        text: "Ajustes",
        action: () => {
          S.view = "settings";
          S.open = true;
          openTab("Geral");
        },
      }),
      await CheckMenuItem.new({
        text: "Iniciar com o Windows",
        checked: await isEnabled(),
        action: async () => ((await isEnabled()) ? disable() : enable()),
      }),
      await MenuItem.new({ text: "Sair", action: () => getCurrentWindow().close() }),
    ],
  });
  await menu.popup();
});

// ---------- início ----------

// A área clicável acompanha o tamanho da ilha.
new ResizeObserver(() => {
  const r = island.getBoundingClientRect();
  invoke("set_hit_rect", { x: r.x, y: r.y, w: r.width, h: r.height });
}).observe(island);

// Primeira vez: liga o "Iniciar com o Windows".
// Só o app instalado liga o "Iniciar com o Windows" (o dev precisa do Vite rodando).
// Religar a cada abertura atualiza o caminho salvo no Windows para o creta.exe atual.
if (!import.meta.env.DEV) {
  if (!localStorage.getItem("creta-app")) {
    localStorage.setItem("creta-app", "1");
    enable().catch(() => {});
  } else isEnabled().then((on) => (on ? enable() : undefined)).catch(() => {});
}

const rang = new Set<number>(); // lembretes que já tocaram o som
let ticks = 0;
setInterval(() => {
  if (ticks++ % 4 === 0 && island.classList.contains("wide")) {
    invoke<{ cpu: number; ram: number }>("sys_stats").then((s) => (S.sys = s));
  }
  const due = dueRem();
  if (due && !rang.has(due.id)) {
    rang.add(due.id);
    play("chime");
  }
  if (prefs.mods.pomodoro && P.tick()) {
    S.view = "pomodoro";
    S.flashUntil = Date.now() + 6000;
  }
  render();
}, 500);
render();
// A ilha também abre sozinha (pedido do Claude, atalho), sem passar por openIsland().
invoke<boolean>("hook_status").then((h) => {
  S.hook = h;
  render();
});
syncIcs();
setInterval(syncIcs, 10 * 60000);
