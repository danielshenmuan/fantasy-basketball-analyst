import { CSS, TBD_NOTE, TEAM_CSS, WHATIF_CSS, cap, esc, num, whatIfHtml } from "./card";
import type { DailyOutput, LineupCell } from "./daily";

/**
 * The daily lineup card (daily-lock leagues): each of the user's players on each day left in the matchup period, and whether he
 * counts that day. Read from `daily.lineup_grid`, the lineup the engine fields for the week win chance with daily lineups (nothing
 * recomputed). Shown under the matchup card; its bottom row is the same count as the matchup card's day strip.
 */
export interface LineupCard {
  kind: "lineup";
  header: {
    /** The team's name as the league shows it; "Your team" when none was given. */
    team: string;
    /** First and last day shown (the days left). */
    first: string;
    last: string;
    /** The host's name for the period ("Week 6"), when given. */
    week_label?: string;
    /** "10 counted slots", or the league's slot list when it has named slots. */
    slots: string;
  };
  /** One column per day left, in order. */
  days: { date: string; weekday: string; day: number; today: boolean }[];
  /** One row per player on the roster, in roster order. */
  rows: { name: string; cells: { state: LineupCell["state"]; slot?: string; set?: true }[] }[];
  /** Players counted each day: the bottom row, the same numbers as the matchup card's day strip for these days. */
  counted_by_day: number[];
  /** Counted games over the days shown. */
  counted_total: number;
  /** Only when a lineup set on the site was sent: games your lineup plays as set vs the best lineup each day (the engine's `set_vs_best`). */
  set_vs_best?: {
    games_as_set: number; games_best: number;
    /** Each-category leagues (issue #92): expected categories won as set vs with your best lineup each day (the opponent as set). */
    expected_categories_as_set?: number; expected_categories_best?: number;
  };
  /** The states that appear on this card, for the legend (in a fixed order); `set` when any cell is in a set lineup. */
  legend: (LineupCell["state"] | "set")[];
  /** Only warnings that change what a number means. */
  notes: string[];
  /** Issue #109: the user's what-ifs behind the "out" cells, the same line as the matchup card's. */
  what_if?: string;
}

export interface LineupCardContext {
  teamName?: string;
  weekLabel?: string;
  asOf: string;
  /** Counted slots: a number, or the league's slot list. */
  slots: number | string[];
  /** True when the schedule still has games with a team to be announced. */
  scheduleIncomplete?: boolean;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const ORDER: LineupCard["legend"] = ["counted", "not_counted", "no_game", "out", "set"];

export function buildLineupCard(d: DailyOutput, c: LineupCardContext): LineupCard {
  const g = d.lineup_grid;
  const days = g.dates.map((date) => ({ date, weekday: WEEKDAYS[new Date(date + "T00:00:00Z").getUTCDay()]!, day: Number(date.slice(8, 10)), today: date === c.asOf }));
  const rows = g.players.map((p) => ({ name: p.name, cells: p.cells.map((x) => ({ state: x.state, ...(x.slot ? { slot: x.slot } : {}), ...(x.in_set_lineup ? { set: true as const } : {}) })) }));
  const counted_by_day = g.dates.map((_, i) => g.players.filter((p) => p.cells[i]!.state === "counted").length);
  const seen = new Set<string>(rows.flatMap((r) => r.cells.flatMap((x) => (x.set ? [x.state, "set"] : [x.state]))));
  const notes: string[] = [];
  if (c.scheduleIncomplete) notes.push(TBD_NOTE);
  notes.push(...(d.gtd_lines ?? []));
  return {
    kind: "lineup",
    header: {
      team: c.teamName ?? "Your team", first: g.dates[0]!, last: g.dates[g.dates.length - 1]!,
      ...(c.weekLabel ? { week_label: c.weekLabel } : {}),
      slots: typeof c.slots === "number" ? `${c.slots} counted slots` : c.slots.join(" "),
    },
    days, rows, counted_by_day, counted_total: counted_by_day.reduce((t, x) => t + x, 0),
    ...(d.set_vs_best ? { set_vs_best: {
      games_as_set: d.set_vs_best.you.games_as_set, games_best: d.set_vs_best.you.games_best,
      ...(d.set_vs_best.as_set_expected_categories !== undefined && d.set_vs_best.your_best_expected_categories !== undefined
        ? { expected_categories_as_set: d.set_vs_best.as_set_expected_categories, expected_categories_best: d.set_vs_best.your_best_expected_categories }
        : {}),
    } } : {}),
    legend: ORDER.filter((s) => seen.has(s)),
    notes,
  };
}

/** Styles the lineup card adds to the shared card styles: the grid, its cells in role tints, the legend chips. */
const LINEUP_CSS = `
.fa-card.fa-wide{max-width:680px}
.fa-card .fa-grid{display:grid;gap:3px;align-items:center;font-size:12px;margin-top:14px;font-variant-numeric:tabular-nums}
.fa-card .fa-grid+.fa-grid{margin-top:18px}
.fa-card .fa-gname{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding-right:6px;min-width:0}
.fa-card .fa-gday{text-align:center;color:var(--fa-muted);font-size:11px;line-height:1.2}
.fa-card .fa-gday.fa-today{color:var(--fa-today);font-weight:500}
.fa-card .fa-cell{height:24px;border-radius:4px;display:flex;align-items:center;justify-content:center;font-size:10px;min-width:0;overflow:hidden;border:1px solid transparent}
.fa-card .fa-c-counted{background:var(--fa-win);color:var(--fa-bg)}
.fa-card .fa-c-not_counted{background:var(--fa-win-bg);border-color:var(--fa-win-line);color:var(--fa-win)}
.fa-card .fa-c-no_game{background:var(--fa-soft)}
.fa-card .fa-c-out{background:var(--fa-loss-bg);color:var(--fa-loss)}
.fa-card .fa-cell.fa-set{outline:2px solid var(--fa-today);outline-offset:-2px}
.fa-card .fa-gtot{text-align:center;font-weight:500;border-top:1px solid var(--fa-line);padding-top:4px}
.fa-card .fa-gtot.fa-gname{text-align:left;font-weight:400;color:var(--fa-muted)}
.fa-card .fa-keys{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:12px;color:var(--fa-muted);margin-top:14px}
.fa-card .fa-keys span{display:inline-flex;align-items:center;gap:6px}
.fa-card .fa-keys .fa-cell{width:16px;height:14px;display:inline-block}
`;

const LABEL: Record<LineupCard["legend"][number], string> = {
  counted: "Counted", not_counted: "Plays, not counted", no_game: "No game", out: "Out", set: "In your set lineup",
};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const short = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
/** Up to fourteen days fit one grid (compressed); a longer period wraps into blocks of seven. */
const BLOCK = (n: number) => (n <= 14 ? n : 7);

/** The lineup card as a self-contained HTML fragment, in the same look as the other cards. */
export function renderLineupCard(card: LineupCard): string {
  const h = card.header;
  const span = h.first === h.last ? short(h.first) : `${short(h.first)}–${short(h.last)}`;
  const title = [h.week_label ? esc(h.week_label) : "", `Lineups ${span}`].filter(Boolean).join(" · ");
  let html = `<div class="fa-head"><span>${esc(h.team)} · ${title}</span><span class="fa-pill">${esc(h.slots)}</span></div>${whatIfHtml(card.what_if)}`;
  const sub = [`<span>Counted games <b>${num(card.counted_total)}</b></span>`];
  if (card.set_vs_best && card.set_vs_best.games_as_set !== card.set_vs_best.games_best) sub.push(`<span>Games as set <b>${num(card.set_vs_best.games_as_set)}</b>, with the best lineup each day <b>${num(card.set_vs_best.games_best)}</b></span>`);
  const sv = card.set_vs_best;
  if (sv?.expected_categories_as_set !== undefined && sv.expected_categories_best !== undefined && sv.expected_categories_as_set !== sv.expected_categories_best) sub.push(`<span>Expected categories as set <b>${num(sv.expected_categories_as_set)}</b>, with the best lineup each day <b>${num(sv.expected_categories_best)}</b></span>`);
  html += `<div class="fa-sub" style="margin-bottom:0">${sub.join("")}</div>`;
  const n = card.days.length, size = BLOCK(n), compact = size > 7;
  for (let s = 0; s < n; s += size) {
    const idx = Array.from({ length: Math.min(size, n - s) }, (_, i) => s + i);
    const cols = `grid-template-columns:${compact ? "112px" : "150px"} repeat(${idx.length},minmax(0,1fr))`;
    let g = `<span></span>` + idx.map((i) => {
      const d = card.days[i]!;
      return `<span class="fa-gday${d.today ? " fa-today" : ""}">${d.weekday}<br>${d.day}</span>`;
    }).join("");
    for (const r of card.rows) {
      g += `<span class="fa-gname" title="${esc(r.name)}">${esc(r.name)}</span>` + idx.map((i) => {
        const x = r.cells[i]!;
        const text = x.state === "counted" ? (x.slot ? esc(x.slot) : "") : x.state === "out" ? "out" : "";
        const tip = `${LABEL[x.state]}${x.slot ? ` (${x.slot})` : ""}${x.set ? ", in your set lineup" : ""}`;
        return `<span class="fa-cell fa-c-${x.state}${x.set ? " fa-set" : ""}" title="${esc(tip)}">${text}</span>`;
      }).join("");
    }
    g += `<span class="fa-gtot fa-gname">Counted</span>` + idx.map((i) => `<span class="fa-gtot">${card.counted_by_day[i]}</span>`).join("");
    html += `<div class="fa-grid" style="${cols}">${g}</div>`;
  }
  html += `<div class="fa-keys">${card.legend.map((k) =>
    `<span><span class="fa-cell ${k === "set" ? "fa-c-no_game fa-set" : `fa-c-${k}`}"></span>${LABEL[k]}</span>`).join("")}</div>`;
  const notes = card.notes.length ? `<ul class="fa-notes">${card.notes.map((x) => `<li>${esc(cap(x))}</li>`).join("")}</ul>` : "";
  return `<div class="fa-card fa-wide"><style>${CSS.trim()}${TEAM_CSS}${LINEUP_CSS}${card.what_if ? WHATIF_CSS : ""}</style>${html}${notes}</div>`;
}
