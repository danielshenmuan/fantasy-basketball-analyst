import type { Snapshot } from "./snapshot";

/**
 * Issue #75: old data. Old data means old injuries, old minutes and missed role changes, so the numbers can be badly wrong.
 * When the snapshot is more than STALE_DAYS days older than the day the request is about (`as_of`, else today) during the
 * season, the output gets a top-level `stale_data` and a warning, and every card one short note. The bundled copy of the data
 * (used when the download fails) is named on every card too.
 */
export const STALE_DAYS = 2;

const dayMs = 86400000;
const dayOf = (d: string) => Date.parse(d.slice(0, 10) + "T00:00:00Z");

/** Whole days from the snapshot's date to `asOf` (negative when the snapshot is newer). */
export const daysOld = (generatedAt: string, asOf: string): number => Math.round((dayOf(asOf) - dayOf(generatedAt)) / dayMs);

/** During the season: from a week before the first scheduled day to the last one. Without a day-by-day schedule, always. */
export function inSeason(snapshot: Snapshot, asOf: string): boolean {
  const days = Object.keys(snapshot.schedule?.days ?? {}).sort();
  if (!days.length) return true;
  const t = dayOf(asOf);
  return t >= dayOf(days[0]!) - 7 * dayMs && t <= dayOf(days[days.length - 1]!);
}

export const staleNote = (n: number) => `Data is ${n} days old.`;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Offline copy of the data, from Nov 23." */
export const bundledNote = (generatedAt: string) => `Offline copy of the data, from ${MONTHS[Number(generatedAt.slice(5, 7)) - 1]} ${Number(generatedAt.slice(8, 10))}.`;

type Card = { notes?: string[] };
type Out = Record<string, unknown> & { warnings?: string[]; stale_data?: { days_old: number }; snapshot?: { generated_at: string; source?: "bundled" } };

/** Every card in an output: team, standings, matchup (with its lineup and streaming cards), waiver (and its streaming card), trade, outlook. */
export function cardsOf(out: Out): Card[] {
  const o = out as Record<string, Record<string, Card | undefined> | Card | undefined>;
  const sub = (k: string, ...names: string[]) => names.map((n) => (o[k] as Record<string, Card | undefined> | undefined)?.[n]);
  return [o.team_card as Card | undefined, o.standings_card as Card | undefined, ...sub("matchup", "card", "lineup_card", "streaming_card"),
    ...sub("waiver", "card", "streaming_card"), ...sub("trade", "card"), ...sub("outlook", "card")].filter((c): c is Card => Boolean(c));
}

const addNote = (out: Out, note: string) => {
  for (const c of cardsOf(out)) {
    c.notes ??= [];
    if (!c.notes.includes(note)) c.notes.unshift(note);
  }
};

/**
 * Marks old data on an output and on every card in it. `asOf`: the request's day, else today. Nothing when the data is at most
 * STALE_DAYS days old, or outside the season. Safe to call twice.
 */
export function markStale(out: Out, snapshot: Snapshot, asOf: string): void {
  const n = daysOld(snapshot.generated_at, asOf);
  if (n <= STALE_DAYS || !inSeason(snapshot, asOf) || out.stale_data) return;
  out.stale_data = { days_old: n };
  (out.warnings ??= []).unshift(`WARNING: the data is ${n} days old (from ${snapshot.generated_at.slice(0, 10)}): injuries, minutes and roles may have changed since. Tell the user before any number.`);
  addNote(out, staleNote(n));
}

/** Marks an output computed from the bundled copy of the data (the download failed): the output says so, and every card. */
export function markBundled(out: Out, snapshot: Snapshot): void {
  if (out.snapshot) out.snapshot.source = "bundled";
  (out.warnings ??= []).unshift(`WARNING: the download failed, so this uses the copy of the data bundled with the plugin, from ${snapshot.generated_at.slice(0, 10)}. Tell the user.`);
  addNote(out, bundledNote(snapshot.generated_at));
}
