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

export function placeReceived(
  list: Received[], ownRoster: PlayerRef[], sentIL: number,
  league: { il_slots?: number; il_eligible_statuses?: string[] },
): { il: boolean[]; full: string[] } {
  const slots = league.il_slots;
  const ok = new Set((league.il_eligible_statuses ?? []).map((x) => x.trim().toUpperCase()));
  let used = ownRoster.filter((r) => r.status === "IL").length - sentIL;
  const full: string[] = [];
  const il = list.map((e) => {
    const wasIL = e.ref?.status === "IL";
    if (!e.out && !wasIL) return false;
    if (!wasIL && !ok.has((e.ref?.injury ?? "").trim().toUpperCase())) return false;
    if (slots === undefined ? wasIL : used < slots) { used++; return true; }
    if (slots !== undefined) full.push(e.name);
    return false;
  });
  return { il, full };
}

/** The one-line note on the trade and outlook cards. */
export const ilFullNote = (names: string[]): string => `IL full: you'd need to free a spot for ${names.join(", ")}.`;
