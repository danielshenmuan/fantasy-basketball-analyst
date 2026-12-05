import type { PlayerRef } from "./analyze";

/**
 * Issues #69 and #80: where a player received in a move goes. One who is OUT (or marked IL) goes to the receiving side's injured
 * list when it has room (an OUT tag only when the league lets that status onto IL); when every IL slot is taken he takes an
 * active roster spot and is listed in `full`. Shared by the trade and the outlook's move.
 */
export interface Received {
  name: string;
  /** He has an injury window (an OUT tag, a return date, or IL). */
  out: boolean;
  /** As the request gives him: `status` and `injury` are read. */
  ref?: PlayerRef;
}

/** A host tag in one spelling: upper case, "Out for season" as OFS, "Day-to-day" as DTD, "Questionable" as Q. */
const normTag = (t: string | undefined): string => {
  const x = (t ?? "").trim().toUpperCase();
  return /\bSEASON\b/.test(x) ? "OFS" : x === "DAY-TO-DAY" ? "DTD" : x === "QUESTIONABLE" ? "Q" : x;
};
/**
 * Issue #84: the generic tags the skills write (OUT, DTD, GTD) and the host's own (Yahoo: O, INJ, OFS, D, Q). A generic tag matches
 * any of its host spellings and each host spelling matches its generic tag, in either direction.
 */
const GENERIC: Record<string, string[]> = { OUT: ["O", "INJ", "OFS", "IL"], DTD: ["D", "Q", "GTD"], GTD: ["D", "Q", "DTD"] };
/** Issue #84: may a player with host tag `tag` go into an IL slot under the league's `il_eligible_statuses`? One helper for every IL check. */
export function ilEligible(tag: string | undefined, eligible: string[] | undefined): boolean {
  const t = normTag(tag);
  if (!t || !eligible?.length) return false;
  const list = new Set(eligible.map(normTag));
  if (list.has(t)) return true;
  if (GENERIC[t]?.some((x) => list.has(x))) return true;
  return [...list].some((g) => GENERIC[g]?.includes(t));
}

export function placeReceived(
  list: Received[], ownRoster: PlayerRef[], sentIL: number,
  league: { il_slots?: number; il_eligible_statuses?: string[] },
): { il: boolean[]; full: string[] } {
  const slots = league.il_slots;
  let used = ownRoster.filter((r) => r.status === "IL").length - sentIL;
  const full: string[] = [];
  const il = list.map((e) => {
    const wasIL = e.ref?.status === "IL";
    if (!e.out && !wasIL) return false;
    if (!wasIL && !ilEligible(e.ref?.injury, league.il_eligible_statuses)) return false;
    if (slots === undefined ? wasIL : used < slots) { used++; return true; }
    if (slots !== undefined) full.push(e.name);
    return false;
  });
  return { il, full };
}

/** The one-line note on the trade and outlook cards. */
export const ilFullNote = (names: string[]): string => `IL full: you'd need to free a spot for ${names.join(", ")}.`;
