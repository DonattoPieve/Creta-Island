// Leitor mínimo de .ics (o "endereço secreto" do Google Agenda): eventos, repetições e exceções.

export type Ev = { title: string; start: Date; end: Date; allDay: boolean };
type Raw = {
  uid: string;
  title: string;
  start: Date;
  dur: number;
  allDay: boolean;
  rrule?: Record<string, string>;
  ex: Set<number>;
  recId?: number;
  cancelled: boolean;
};

const DOW = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

// Horário com TZID é lido como horário local (a agenda e o PC estão no mesmo fuso).
function date(v: string) {
  const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?/);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map(Number);
  if (m[4] === undefined) return { d: new Date(y, mo - 1, d), allDay: true };
  return { d: m[7] ? new Date(Date.UTC(y, mo - 1, d, h, mi, s)) : new Date(y, mo - 1, d, h, mi, s), allDay: false };
}

function duration(v: string) {
  const m = v.match(/P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?/);
  if (!m) return 0;
  const [w, d, h, mi] = m.slice(1).map((x) => Number(x ?? 0));
  return (((w * 7 + d) * 24 + h) * 60 + mi) * 60000;
}

const unescape = (s: string) => s.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1");

export function parse(text: string): Raw[] {
  const out: Raw[] = [];
  let cur: (Partial<Raw> & { end?: Date }) | null = null;
  let nested = 0;
  for (const line of text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/)) {
    if (line === "BEGIN:VEVENT") {
      cur = { ex: new Set(), title: "", uid: "", cancelled: false };
      continue;
    }
    if (!cur) continue;
    if (line.startsWith("BEGIN:")) nested++;
    else if (line.startsWith("END:") && nested) nested--;
    else if (line === "END:VEVENT") {
      if (cur.start) {
        const dur = cur.end ? +cur.end - +cur.start : (cur.dur ?? (cur.allDay ? 86400000 : 3600000));
        out.push({ ...(cur as Raw), dur });
      }
      cur = null;
    } else if (!nested) {
      const i = line.indexOf(":");
      const name = line.slice(0, i).split(";")[0];
      const val = line.slice(i + 1);
      if (name === "SUMMARY") cur.title = unescape(val);
      else if (name === "UID") cur.uid = val;
      else if (name === "STATUS") cur.cancelled = val === "CANCELLED";
      else if (name === "DTSTART") {
        const r = date(val);
        if (r) [cur.start, cur.allDay] = [r.d, r.allDay];
      } else if (name === "DTEND") cur.end = date(val)?.d;
      else if (name === "DURATION") cur.dur = duration(val);
      else if (name === "RRULE") cur.rrule = Object.fromEntries(val.split(";").map((p) => p.split("=")));
      else if (name === "EXDATE") for (const v of val.split(",")) { const r = date(v); if (r) cur.ex!.add(+r.d); }
      else if (name === "RECURRENCE-ID") cur.recId = date(val)?.d.getTime();
    }
  }
  return out;
}

function* starts(e: Raw): Generator<Date> {
  const r = e.rrule;
  const s = e.start;
  if (!r) return yield s;
  const iv = Number(r.INTERVAL ?? 1);
  const count = r.COUNT ? Number(r.COUNT) : Infinity;
  const until = r.UNTIL ? date(r.UNTIL)!.d : null;
  const days = r.BYDAY?.split(",").map((x) => DOW.indexOf(x.slice(-2))).sort();
  const at = (y: number, m: number, d: number) => new Date(y, m, d, s.getHours(), s.getMinutes(), s.getSeconds());
  const [Y, M, D] = [s.getFullYear(), s.getMonth(), s.getDate()];
  let n = 0;
  for (let k = 0; k < 5000; k++) {
    let batch: Date[];
    if (r.FREQ === "WEEKLY") batch = (days ?? [s.getDay()]).map((w) => at(Y, M, D - s.getDay() + 7 * iv * k + w));
    else if (r.FREQ === "DAILY") batch = [at(Y, M, D + iv * k)];
    else if (r.FREQ === "MONTHLY") batch = [at(Y, M + iv * k, D)].filter((d) => d.getDate() === D);
    else if (r.FREQ === "YEARLY") batch = [at(Y + iv * k, M, D)].filter((d) => d.getDate() === D);
    else return yield s;
    for (const d of batch) {
      if (d < s) continue;
      if ((until && d > until) || n++ >= count) return;
      yield d;
    }
  }
}

/** Eventos que encostam no intervalo [from, to). */
export function between(raws: Raw[], from: Date, to: Date): Ev[] {
  const moved = new Set(raws.filter((e) => e.recId !== undefined).map((e) => `${e.uid}|${e.recId}`));
  const out: Ev[] = [];
  for (const e of raws) {
    if (e.cancelled) continue;
    for (const d of starts(e)) {
      if (d >= to) break;
      const end = new Date(+d + e.dur);
      if (end <= from || e.ex.has(+d)) continue;
      if (e.recId === undefined && e.rrule && moved.has(`${e.uid}|${+d}`)) continue;
      out.push({ title: e.title || "(sem título)", start: d, end, allDay: e.allDay });
    }
  }
  return out.sort((a, b) => +a.start - +b.start);
}
