// Instants are kept as RFC 3339 with the offset they were recorded in, so an
// entry keeps the wall-clock time it was worked at even after travel, plus
// epoch milliseconds for ordering and overlap checks.
import { invalid } from "./errors";

/** A whole second, and the offset it is written in. */
export interface Instant {
  ms: number;
  /** Minutes east of UTC. */
  offset: number;
}

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

export function offsetText(offset: number): string {
  const abs = Math.abs(offset);
  return `${offset < 0 ? "-" : "+"}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

const wall = (i: Instant) => new Date(i.ms + i.offset * 60_000).toISOString();

export const format = (i: Instant): string => wall(i).slice(0, 19) + (i.offset === 0 ? "Z" : offsetText(i.offset));

/** The local date the instant falls on, in its own offset. */
export const dateOf = (i: Instant): string => wall(i).slice(0, 10);

export const utcNow = (): string => `${new Date().toISOString().slice(0, 19)}Z`;

/** Epoch ms of a wall-clock reading taken as UTC, or null when it is no real date or time. */
function wallMs(y: number, mo: number, d: number, h: number, mi: number, s: number): number | null {
  if (h > 23 || mi > 59 || s > 59) return null;
  const at = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
  return at.getUTCFullYear() === y && at.getUTCMonth() === mo - 1 && at.getUTCDate() === d ? at.getTime() : null;
}

/** `YYYY-MM-DD`, checked. */
export function parseDate(raw: string): string {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(raw.trim());
  const ms = m ? wallMs(Number(m[1]), Number(m[2]), Number(m[3]), 0, 0, 0) : null;
  if (!m || ms === null) throw invalid(`\`${raw}\` is not a date; use YYYY-MM-DD`);
  const year = Number(m[1]);
  if (year < 2000 || year > 2100) throw invalid(`\`${raw}\` is out of range`);
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** Whole minutes between two instants, rounded to nearest. */
export const spanMinutes = (start: Instant, end: Instant): number => Math.trunc(((end.ms - start.ms) / 1000 + 30) / 60);

const RFC3339 = /^(\d{4})-(\d{2})-(\d{2})[Tt ](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?([Zz]|[+-]\d{2}:\d{2})$/;
const NAIVE = /^(\d{4})-(\d{1,2})-(\d{1,2})[T ](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?$/;

/** An IANA time zone: what "today" is, how a time without an offset is read, and the offset the clock is recorded in. */
export class Zone {
  private readonly parts: Intl.DateTimeFormat;

  constructor(readonly name: string) {
    this.parts = new Intl.DateTimeFormat("en-US", { timeZone: name, timeZoneName: "longOffset" });
  }

  /** An IANA zone name, such as `Asia/Kolkata`. */
  static parse(raw: string): Zone {
    const name = raw.trim();
    const bad = () => invalid(`\`${name}\` is not an IANA time zone; use a name such as Asia/Kolkata or UTC`);
    // Intl also takes bare offsets, which are not zones.
    if (!/^[A-Za-z]/.test(name)) throw bad();
    try {
      return new Zone(name);
    } catch {
      throw bad();
    }
  }

  private offsetAt(ms: number): number {
    const text = this.parts.formatToParts(ms).find((p) => p.type === "timeZoneName")?.value ?? "GMT";
    const m = /([+-])(\d{2}):(\d{2})/.exec(text);
    return m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
  }

  now(): Instant {
    const ms = Math.floor(Date.now() / 1000) * 1000;
    return { ms, offset: this.offsetAt(ms) };
  }

  today(): string {
    return dateOf(this.now());
  }

  /** RFC 3339 with an offset, kept as given, or `YYYY-MM-DD HH:MM[:SS]` read in this zone. */
  parseInstant(input: string): Instant {
    const raw = input.trim();
    const bad = () => invalid(`\`${raw}\` is not a time; use RFC 3339 or YYYY-MM-DD HH:MM in local time`);
    const full = RFC3339.exec(raw);
    const m = full ?? NAIVE.exec(raw);
    if (!m) throw bad();
    const at = wallMs(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] ?? 0));
    if (at === null) throw bad();
    if (full) {
      const text = full[7]!;
      if (/^z$/i.test(text)) return { ms: at, offset: 0 };
      const [h, min] = [Number(text.slice(1, 3)), Number(text.slice(4))];
      if (h > 23 || min > 59) throw bad();
      const offset = (text[0] === "-" ? -1 : 1) * (h * 60 + min);
      return { ms: at - offset * 60_000, offset };
    }
    // The offsets in force around the reading: two when the clocks change
    // that day. A reading that happens twice is the earlier one.
    const found = [this.offsetAt(at - 86_400_000), this.offsetAt(at + 86_400_000)]
      .map((offset) => ({ ms: at - offset * 60_000, offset }))
      .filter((i) => this.offsetAt(i.ms) === i.offset)
      .sort((a, b) => a.ms - b.ms)[0];
    if (!found) throw invalid(`\`${raw}\` does not exist in local time (a clock change); give an offset`);
    return found;
  }
}

/** The ISO week a date is in, such as `2026-W07`. */
export function isoWeek(date: string): string {
  const day = new Date(`${date}T00:00:00Z`);
  // The week belongs to the year its Thursday is in.
  day.setUTCDate(day.getUTCDate() + 4 - (day.getUTCDay() || 7));
  const year = day.getUTCFullYear();
  const week = Math.ceil(((day.getTime() - Date.UTC(year, 0, 1)) / 86_400_000 + 1) / 7);
  return `${year}-W${pad(week)}`;
}
