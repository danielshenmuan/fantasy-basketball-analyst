import { CSS, TEAM_CSS, esc, num } from "./card";
import type { RotoOutput } from "./analyzeRoto";

/**
 * The roto standings card: every team's expected finish, read from `team_check.table` (nothing recomputed). One row per team,
 * sorted by expected place: roto points so far, expected final roto points (with a bar out of the most a team can score), and the
 * chances of finishing first and in the top places. The user's team is highlighted. Shown under the team-check card in roto.
 */
export interface RotoStandingsCard {
  kind: "roto-standings";
  header: { teams: number; categories: number; top: number };
  /** The most roto points a team can score: teams x categories (the bar's full width). */
  max_points: number;
  rows: {
    team: string;
    /** The user's team. */
    me: boolean;
    current_points: number;
    expected_points: number;
    expected_place: number;
    first_pct: number;
    top_pct: number;
  }[];
  /** Only warnings that change what a number means. */
  notes: string[];
}

export function buildRotoStandingsCard(o: RotoOutput): RotoStandingsCard {
  const me = o.team_check.team;
  // Sorted by expected place; equal places keep the engine's order (expected points, highest first).
  const rows = o.team_check.table
    .map((r, i) => ({ r, i }))
    .sort((a, b) => a.r.expected_place - b.r.expected_place || a.i - b.i)
    .map(({ r }) => ({
      team: r.team, me: r.team === me, current_points: r.current_points, expected_points: r.expected_points,
      expected_place: r.expected_place, first_pct: r.first_pct, top_pct: r.top_pct,
    }));
  const notes: string[] = [];
  if (o.basis.shooting_counts === "estimated") notes.push("Shooting totals so far are estimated from the league's percentages.");
  return {
    kind: "roto-standings",
    header: { teams: o.league.teams, categories: o.categories_used.length, top: o.basis.top },
    max_points: o.league.teams * o.categories_used.length,
    rows, notes,
  };
}

const STANDINGS_CSS = `
.fa-card.fa-wide{max-width:640px}
.fa-card .fa-st{display:grid;grid-template-columns:auto minmax(0,1.3fr) auto minmax(90px,1fr) auto auto;gap:0;align-items:center;font-size:13px;margin-top:14px}
.fa-card .fa-st>*{padding:7px 0 7px 12px;border-bottom:1px solid var(--fa-line);font-variant-numeric:tabular-nums}
.fa-card .fa-st>:nth-last-child(-n+6){border-bottom:0}
.fa-card .fa-st .fa-sth{font-size:12px;color:var(--fa-muted);padding-top:0}
.fa-card .fa-st .fa-r{text-align:right}
.fa-card .fa-st .fa-m{color:var(--fa-muted)}
.fa-card .fa-st .fa-t{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.fa-card .fa-st .fa-me{background:var(--fa-soft);font-weight:500}
.fa-card .fa-st .fa-first{padding-left:8px}.fa-card .fa-st .fa-last{padding-right:8px}
.fa-card .fa-st .fa-bar{display:flex;align-items:center;gap:8px}
.fa-card .fa-st .fa-bar .fa-track{flex:1}
.fa-card .fa-st .fa-fill.fa-mine{background:var(--fa-today)}
`;

/** The standings card as a self-contained HTML fragment, in the same look as the team-check card it sits under. */
export function renderRotoStandingsCard(card: RotoStandingsCard): string {
  const h = card.header;
  let html = `<div class="fa-head"><span>Expected final standings</span><span class="fa-pill">roto, ${h.teams} teams, ${h.categories} categories</span></div>`;
  const heads = ["Expected place", "Team", "Points now", "Expected points", "First", `Top ${h.top}`];
  html += `<div class="fa-st">` + heads.map((x, i) => `<span class="fa-sth${i === 0 ? " fa-first" : ""}${i === 5 ? " fa-last" : ""}${i === 2 || i >= 4 ? " fa-r" : ""}">${esc(x)}</span>`).join("");
  html += card.rows.map((r) => {
    const me = r.me ? " fa-me" : "";
    const w = Math.max(0, Math.min(100, (r.expected_points / card.max_points) * 100));
    return `<span class="fa-first${me}">${num(r.expected_place)}</span>` +
      `<span class="fa-t${me}">${esc(r.team)}</span>` +
      `<span class="fa-r fa-m${me}">${num(r.current_points)}</span>` +
      `<div class="fa-bar${me}"><div class="fa-track"><div class="fa-fill ${r.me ? "fa-mine" : "fa-even"}" style="width:${w.toFixed(1)}%"></div></div><span>${num(r.expected_points)}</span></div>` +
      `<span class="fa-r${me}">${r.first_pct.toFixed(1)}%</span>` +
      `<span class="fa-r fa-last${me}">${r.top_pct.toFixed(1)}%</span>`;
  }).join("") + `</div>`;
  const notes = card.notes.length ? `<ul class="fa-notes">${card.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : "";
  return `<div class="fa-card fa-wide"><style>${CSS.trim()}${TEAM_CSS}${STANDINGS_CSS}</style>${html}${notes}</div>`;
}
