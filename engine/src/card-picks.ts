import { esc, num } from "./card";
import { gapText, type DecidedLine } from "./catstatus";
import type { RoleChange } from "./recent";

/** Pieces the streaming and waiver cards share (issue #47): the role-change flag, expected totals, the category status lines. */
const WINDOW = { last7: "last 7 days", last14: "last 14 days", last15: "last 15 days", last30: "last 30 days", season: "this season" } as const;
/** "Minutes 31 → 18 (last 7 days)": the measured role change (issue #45). */
export const roleText = (r: RoleChange) => `Minutes ${Math.round(r.from_mpg)} → ${Math.round(r.to_mpg)} (${WINDOW[r.window]})`;
/**
 * His expected totals over these games in the categories in play, rounded (issue #65): "3 games: 18 pts, 15 reb, 4 blk, 73% FG".
 * Percentages as "73% FG", counting stats as whole numbers, ratios to one decimal ("A/T 2.1").
 */
export const expectedText = (e: Record<string, number>, games?: number) => {
  const parts = Object.entries(e).filter(([k]) => k !== "FGA" && k !== "FTA").map(([k, v]) =>
    k.endsWith("%") ? `${Math.round(v)}% ${k.slice(0, -1)}` : /^[A-Z0-9]+$/.test(k) ? `${Math.round(v)} ${k.toLowerCase()}` : `${k} ${v.toFixed(1)}`);
  return `${games !== undefined ? `${num(games)} game${games === 1 ? "" : "s"}: ` : ""}${parts.join(", ")}`;
};

/** "STL (tied)", "3PM (down 2)", "FG% (up 1.5 pts)": one close category and its gap now, in plain words (issue #163). */
export const closeText = (category: string, gap: number) => {
  if (gap === 0) return `${category} (tied)`;
  return `${category} (${gapText(category, gap).slice(category.length + 1)})`;
};

/**
 * The categories no pickup changes, once (issue #47), and the close ones a pickup can still change, with the gap now:
 * "Close: STL (tied), 3PM (down 2)" (issue #163). Before the matchup starts every gap is 0, so the close line is left out.
 */
export function statusHtml(card: { decided?: DecidedLine[]; live_gaps?: { category: string; gap: number; status: string }[] }): string {
  let h = "";
  const started = card.live_gaps?.some((g) => g.gap !== 0) || !!card.decided?.length;
  const close = started ? (card.live_gaps ?? []).filter((g) => g.status === "swing") : [];
  if (close.length) h += `<div>Close: ${close.map((g) => `<b>${esc(closeText(g.category, g.gap))}</b>`).join(", ")}</div>`;
  if (card.decided?.length) h += `<div>No pickup changes: ${card.decided.map((x) => esc(gapText(x.category, x.gap))).join(", ")}</div>`;
  return h ? `<div class="fa-cstat">${h}</div>` : "";
}

