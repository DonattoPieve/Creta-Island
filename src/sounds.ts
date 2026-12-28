// Sons da Creta, gerados na hora (sem arquivos): curtinhos e baixos.
export const sound = { on: true };

// [frequência, início (s), duração (s), forma da onda, frequência final]
type Note = [number, number, number, OscillatorType?, number?];
const KIT = {
  open: [[520, 0, 0.09, "sine", 880]],
  close: [[700, 0, 0.08, "sine", 420]],
  page: [[1200, 0, 0.03, "triangle"]],
  request: [[660, 0, 0.12], [990, 0.13, 0.18]],
  approve: [[660, 0, 0.08], [880, 0.08, 0.08], [1320, 0.16, 0.16]],
  deny: [[300, 0, 0.14, "triangle", 220]],
  send: [[900, 0, 0.06, "sine", 1400]],
  reply: [[1046, 0, 0.08], [1318, 0.09, 0.12]],
  drop: [[400, 0, 0.07, "sine", 250], [800, 0.08, 0.06]],
  chime: [[880, 0, 0.2], [1174, 0.22, 0.3]],
} satisfies Record<string, Note[]>;
export type Sound = keyof typeof KIT;

let ctx: AudioContext | null = null;

// Sons de arquivo (public/sounds): decodificados uma vez só.
const files = new Map<string, Promise<AudioBuffer>>();
function sample(url: string, rate = 1, volume = 1) {
  ctx ??= new AudioContext();
  void ctx.resume();
  const c = ctx;
  if (!files.has(url)) files.set(url, fetch(url).then((r) => r.arrayBuffer()).then((b) => c.decodeAudioData(b)));
  files.get(url)!.then((buf) => {
    const src = c.createBufferSource();
    const g = c.createGain();
    src.buffer = buf;
    src.playbackRate.value = rate;
    g.gain.value = volume;
    src.connect(g).connect(c.destination);
    src.start();
  });
}

/** Pop seco de abrir/fechar: um "tóc" curtinho de bolha, sem eco.
 *  Abrir: o tom sobe rápido e fica mais agudo. Fechar: desce e fica mais grave. Só o seno, sem ruído. */
function pop(opening: boolean) {
  ctx ??= new AudioContext();
  void ctx.resume();
  const c = ctx;
  const t = c.currentTime;
  // corpo: seno com o tom escorregando em ~40 ms (é isso que soa como "pop")
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = "sine";
  o.frequency.setValueAtTime(opening ? 380 : 900, t);
  o.frequency.exponentialRampToValueAtTime(opening ? 1100 : 330, t + 0.04);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.22, t + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.085);
  g.gain.setValueAtTime(0, t + 0.09); // zera antes de parar o oscilador: sem estalo no fim
  o.connect(g).connect(c.destination);
  o.start(t);
  o.stop(t + 0.12);
}

/** Troca de aba: um "tique" macio e bem baixinho, tipo tecla de relógio. Sem pop e sem eco. */
function tab() {
  ctx ??= new AudioContext();
  void ctx.resume();
  const c = ctx;
  const t = c.currentTime;
  const o = c.createOscillator();
  const lp = c.createBiquadFilter();
  const g = c.createGain();
  o.type = "triangle";
  o.frequency.setValueAtTime(2400, t);
  o.frequency.exponentialRampToValueAtTime(1700, t + 0.02);
  lp.type = "lowpass";
  lp.frequency.value = 3000; // tira o brilho para não ficar estridente
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.018, t + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.03);
  o.connect(lp).connect(g).connect(c.destination);
  o.start(t);
  o.stop(t + 0.04);
}

export function play(name: Sound | "pop" | "popPage" | "pageOpen" | "pageClose" | "tab") {
  if (!sound.on) return;
  if (name === "pageOpen" || name === "pageClose") return pop(name === "pageOpen");
  if (name === "tab") return tab();
  if (name === "pop") return sample("/sounds/pop.mp3", 1, 0.8); // a ilha abre
  if (name === "popPage") return sample("/sounds/pop.mp3", 1.35, 0.45); // troca de tela: mais agudo e baixo
  ctx ??= new AudioContext();
  void ctx.resume();
  const t0 = ctx.currentTime;
  for (const [f, s, d, type = "sine", fe] of KIT[name] as Note[]) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f, t0 + s);
    if (fe) o.frequency.exponentialRampToValueAtTime(fe, t0 + s + d);
    g.gain.setValueAtTime(0.0001, t0 + s);
    g.gain.exponentialRampToValueAtTime(0.12, t0 + s + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + s + d);
    o.connect(g).connect(ctx.destination);
    o.start(t0 + s);
    o.stop(t0 + s + d + 0.02);
  }
}
