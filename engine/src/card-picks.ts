import { esc } from "./card";
import { gapText, type DecidedLine } from "./catstatus";
import type { RoleChange } from "./recent";

/** Pieces the streaming and waiver cards share (issue #47): the role-change flag, expected totals, the category status lines. */
const WINDOW = { last7: "last 7 days", last15: "last 15 days", last30: "last 30 days", season: "this season" } as const;
/** "Minutes 31 → 18 (last 7 days)": the measured role change (issue #45). */
export const roleText = (r: RoleChange) => `Minutes ${Math.round(r.from_mpg)} → ${Math.round(r.to_mpg)} (${WINDOW[r.window]})`;
/** His expected totals in the live categories, "AST 14.0 · 3PM 6.1 · FG% 47.2 on 38.0 FGA". */
export const expectedText = (e: Record<string, number>) => Object.entries(e).filter(([k]) => k !== "FGA" && k !== "FTA")
  .map(([k, v]) => (k === "FG%" || k === "FT%") ? `${k} ${v.toFixed(1)} on ${(e[k === "FG%" ? "FGA" : "FTA"] ?? 0).toFixed(1)} ${k === "FG%" ? "FGA" : "FTA"}` : `${k} ${v.toFixed(1)}`).join(" · ");

/** The categories no pickup changes, once, and the gap now in the ones still in play (issue #47). */
export function statusHtml(card: { decided?: DecidedLine[]; live_gaps?: { category: string; gap: number; status: string }[] }): string {
  let h = "";
  if (card.live_gaps?.length) h += `<div>In play now: ${card.live_gaps.map((g) => `<b>${esc(gapText(g.category, g.gap))}</b>${g.status === "swing" ? " (swing)" : ""}`).join(", ")}</div>`;
  if (card.decided?.length) h += `<div>No pickup changes: ${card.decided.map((x) => esc(gapText(x.category, x.gap))).join(", ")}</div>`;
  return h ? `<div class="fa-cstat">${h}</div>` : "";
}

