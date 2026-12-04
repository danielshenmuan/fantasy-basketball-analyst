import { addDays, gameWeights } from "./availability";
import type { LiveScore } from "./banked";
import type { DailyOutput } from "./daily";
import type { SideResult } from "./sideutil";
import type { Snapshot } from "./snapshot";
import type { AnalyzeOutput, TradeOutput, TradeSide } from "./analyze";
import type { AnyAnalyzeOutput } from "./analyzeAny";
import type { RotoOutput } from "./analyzeRoto";
import { CATEGORIES, type Band } from "./types";
import { reviewLine, type VetoPlayer } from "./veto";

/**
 * The matchup card: exactly the numbers an inline visual shows, all taken from the engine's own output (never retyped by the
 * model). `renderMatchupCard` turns it into a self-contained HTML fragment; the text answer stays the source of truth.
 */
export interface MatchupCard {
  kind: "matchup";
  header: {
    /** First and last day of the matchup period (YYYY-MM-DD); null when the week has no schedule in the data. */
    period_start: string | null;
    period_end: string | null;
    /** The host's name for the period ("Week 6"), as the user's league page shows it, when given. */
    week_label?: string;
    /** The opponent's team name as the league page shows it; "typical opponents" when no roster was read. */
    opponent: string;
    live_score: LiveScore;
  };
  headline: {
    /** "week win chance with daily lineups" in daily-lineup leagues, else "week win chance". */
    label: "week win chance with daily lineups" | "week win chance";
    win_pct: number;
    /** Custom-category and points leagues: weeks that end level (not a win). */
    tie_pct?: number;
  };
  /** Category leagues: the most likely final category score ("5-4") and the share of simulated weeks that end that way. */
  likely_final?: { score: string; pct: number };
  /** Points leagues: expected week points (banked included). */
  expected_points?: { you: number; opponent: number; margin: number };
  /** Games still to play in the counted lineup, summed over the days not done. `opponent` is null for typical opponents. */
  games_left: { you: number; opponent: number | null };
  /** Category leagues: each category's win chance, and its tone: win at 60% or more, loss at 40% or less, else even. */
  categories?: { name: string; win_pct: number; tone: "win" | "loss" | "even" }[];
  /** Every day of the matchup period, its length taken from the period. Empty when the data has no day-by-day schedule. */
  days: { date: string; weekday: string; state: "done" | "today" | "upcoming"; you: number; opponent: number | null }[];
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const weekdayOf = (d: string) => WEEKDAYS[new Date(d + "T00:00:00Z").getUTCDay()]!;

export const toneOf = (pct: number): "win" | "loss" | "even" => (pct >= 60 ? "win" : pct <= 40 ? "loss" : "even");

/** The most likely number of categories won, as "won-lost", from a distribution over k = 0..N. */
export function likelyScore(distributionPct: number[]): { score: string; pct: number } | undefined {
  if (distributionPct.length < 2) return undefined;
  const n = distributionPct.length - 1;
  const k = distributionPct.reduce((best, x, i) => (x > distributionPct[best]! ? i : best), 0);
  return { score: `${k}-${n - k}`, pct: distributionPct[k]! };
}

/** The output fields the card reads: the shape shared by the standard-nine and the custom/points matchup outputs. */
export interface CardSource {
  week_start: string | null;
  games_source: "schedule" | "assumed";
  opponent: "typical" | "roster";
  weeks: number;
  so_far_counted: boolean;
  live_score: LiveScore;
  categories: Record<string, number>;
  week_win_pct: number;
  week_tie_pct?: number;
  distribution_pct: number[];
  expected_points?: { you: number; opponent: number; margin: number };
  daily?: DailyOutput;
}

export interface CardContext {
  snapshot: Snapshot;
  /** The period's last day. The day strip takes its length from the period, so a two-week period gets fourteen days. */
  periodEnd: string;
  asOf: string;
  me: SideResult;
  opp?: SideResult;
  gamesFor: (team?: string) => number;
  points: boolean;
  categoryOrder: string[];
  weekLabel?: string;
  opponentName?: string;
}

/** Games per day for the weekly model: the counted lineup, each player on the days his team plays and he is available. */
function weeklyGamesByDay(c: CardContext, start: string, side: SideResult): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of side.chosen) {
    if (!r.active) continue;
    for (const g of gameWeights(c.snapshot, r.entry.team, start, c.gamesFor(r.entry.team), r.av, c.periodEnd).games)
      if (g.w > 0) out.set(g.date, (out.get(g.date) ?? 0) + 1);
  }
  return out;
}

export function buildMatchupCard(o: CardSource, c: CardContext): MatchupCard {
  const daily = o.daily;
  const start = o.week_start;
  const realOpp = o.opponent === "roster";
  // Days before the first day not yet banked are done; only when the live score was counted (else the whole week is simulated).
  const firstOpen = daily?.from ?? c.asOf;
  const days: MatchupCard["days"] = [];
  if (start && c.snapshot.schedule?.days) {
    const byDay = daily?.games_by_day ? new Map(daily.games_by_day.map((d) => [d.date, d])) : undefined;
    const mine = byDay ? undefined : weeklyGamesByDay(c, start, c.me);
    const theirs = byDay || !c.opp ? undefined : weeklyGamesByDay(c, start, c.opp);
    for (let d = start; d <= c.periodEnd; d = addDays(d, 1)) {
      const done = o.so_far_counted && d < firstOpen;
      const you = byDay ? (byDay.get(d)?.you ?? 0) : (mine!.get(d) ?? 0);
      const opponent = !realOpp ? null : byDay ? (byDay.get(d)?.opponent ?? 0) : (theirs?.get(d) ?? 0);
      days.push({ date: d, weekday: weekdayOf(d), state: done ? "done" : d === c.asOf ? "today" : "upcoming", you, opponent });
    }
  }
  const open = days.filter((d) => d.state !== "done");
  const sumRows = (s: SideResult) => Math.round(s.chosen.filter((r) => r.active).reduce((t, r) => t + (o.so_far_counted ? r.left : r.games), 0));
  const games_left = days.length
    ? { you: open.reduce((t, d) => t + d.you, 0), opponent: realOpp ? open.reduce((t, d) => t + (d.opponent ?? 0), 0) : null }
    : { you: sumRows(c.me), opponent: realOpp && c.opp ? sumRows(c.opp) : null };

  const headline: MatchupCard["headline"] = daily
    ? { label: "week win chance with daily lineups", win_pct: daily.baseline_week_win_pct }
    : { label: "week win chance", win_pct: o.week_win_pct, ...(o.week_tie_pct ? { tie_pct: o.week_tie_pct } : {}) };

  const card: MatchupCard = {
    kind: "matchup",
    header: {
      period_start: start, period_end: start ? c.periodEnd : null,
      ...(c.weekLabel ? { week_label: c.weekLabel } : {}),
      opponent: realOpp ? (c.opponentName ?? "opponent") : "typical opponents",
      live_score: o.live_score,
    },
    headline,
    games_left,
    days,
  };
  if (c.points) {
    const e = daily?.likely_final.expected_points ?? o.expected_points;
    if (e) card.expected_points = e;
  } else {
    const lf = daily?.likely_final.categories;
    const score = lf ? { score: lf.most_likely, pct: lf.most_likely_pct } : likelyScore(o.distribution_pct);
    if (score) card.likely_final = score;
    // Daily-lineup leagues: the rows come from the same simulated weeks as the headline.
    const cats = daily?.categories_pct ?? o.categories;
    card.categories = c.categoryOrder.filter((k) => k in cats).map((k) => ({ name: k, win_pct: cats[k]!, tone: toneOf(cats[k]!) }));
  }
  return card;
}

export const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const short = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
export const num = (x: number) => (Number.isInteger(x) ? String(x) : x.toFixed(1));

/** Scoped styles. Host variables first (Claude's inline visuals), then plain fallbacks for light and dark. No gradients, no shadows. */
export const CSS = `
.fa-card{--fa-bg:var(--color-background-primary,#ffffff);--fa-soft:var(--color-background-secondary,#f4f4f1);--fa-text:var(--color-text-primary,#1f1f1d);--fa-muted:var(--color-text-secondary,#6b6a66);--fa-line:var(--color-border-tertiary,#e3e2dd);--fa-win:var(--color-text-success,#2e7d4f);--fa-loss:var(--color-text-danger,#c0392b);--fa-even:var(--color-text-tertiary,#a3a29c);--fa-today:var(--color-text-info,#2f6fb5);
font-family:var(--font-sans,system-ui,-apple-system,"Segoe UI",sans-serif);color:var(--fa-text);background:var(--fa-bg);border:1px solid var(--fa-line);border-radius:var(--border-radius-lg,12px);padding:20px;max-width:560px;box-sizing:border-box;font-weight:400;line-height:1.4}
@media (prefers-color-scheme:dark){.fa-card{--fa-bg:var(--color-background-primary,#1f1f1e);--fa-soft:var(--color-background-secondary,#2a2a28);--fa-text:var(--color-text-primary,#ecebe7);--fa-muted:var(--color-text-secondary,#a3a29c);--fa-line:var(--color-border-tertiary,#3a3a37);--fa-win:var(--color-text-success,#5fbf86);--fa-loss:var(--color-text-danger,#e8776b);--fa-even:var(--color-text-tertiary,#7a7974);--fa-today:var(--color-text-info,#6ea8e8)}}
.fa-card *{box-sizing:border-box}
.fa-card .fa-head{display:flex;justify-content:space-between;align-items:center;gap:12px;font-size:13px;color:var(--fa-muted)}
.fa-card .fa-pill{font-size:12px;border:1px solid var(--fa-line);border-radius:999px;padding:2px 10px;white-space:nowrap}
.fa-card .fa-big{font-size:44px;font-weight:500;line-height:1.1;margin:14px 0 2px}
.fa-card .fa-label{font-size:14px;color:var(--fa-muted)}
.fa-card .fa-sub{display:flex;gap:20px;flex-wrap:wrap;font-size:14px;margin:10px 0 16px}
.fa-card .fa-sub b{font-weight:500}
.fa-card .fa-rows{border-top:1px solid var(--fa-line);padding-top:12px;display:grid;grid-template-columns:auto 1fr auto;gap:8px 12px;align-items:center;font-size:13px}
.fa-card .fa-track{height:8px;background:var(--fa-soft);border-radius:4px;overflow:hidden}
.fa-card .fa-fill{height:100%;border-radius:4px}
.fa-card .fa-win{background:var(--fa-win)}.fa-card .fa-loss{background:var(--fa-loss)}.fa-card .fa-even{background:var(--fa-even)}
.fa-card .fa-pct{text-align:right;font-variant-numeric:tabular-nums;color:var(--fa-muted)}
.fa-card .fa-points{border-top:1px solid var(--fa-line);padding-top:12px;display:flex;gap:24px;font-size:14px}
.fa-card .fa-points div span{display:block;font-size:22px;font-weight:500}
.fa-card .fa-days{display:grid;gap:4px;margin-top:16px}
.fa-card .fa-day{border:1px solid var(--fa-line);border-radius:6px;padding:6px 2px;text-align:center;font-size:12px;font-variant-numeric:tabular-nums;min-width:0}
.fa-card .fa-day small{display:block;color:var(--fa-muted);font-size:11px}
.fa-card .fa-day.fa-done{color:var(--fa-muted);background:var(--fa-soft)}
.fa-card .fa-day.fa-today{border-color:var(--fa-today);color:var(--fa-today);font-weight:500}
.fa-card .fa-legend{margin-top:16px;font-size:12px;color:var(--fa-muted)}
.fa-card .fa-legend+.fa-days{margin-top:6px}
`;

/** The card as a self-contained HTML fragment (one root element with scoped styles; no script, no external files). */
export function renderMatchupCard(card: MatchupCard): string {
  const h = card.header;
  const period = h.period_start && h.period_end ? `${short(h.period_start)} to ${short(h.period_end)}` : "this week";
  const title = [h.week_label ? esc(h.week_label) : period, `vs ${esc(h.opponent)}`].join(" · ");
  const pill = `<span class="fa-pill" title="live score">live score: ${esc(h.live_score)}</span>`;
  const sub: string[] = [];
  if (card.likely_final) sub.push(`<span>Likely final <b>${esc(card.likely_final.score)}</b> (${card.likely_final.pct}% chance)</span>`);
  if (card.headline.tie_pct) sub.push(`<span>Tie <b>${card.headline.tie_pct}%</b></span>`);
  sub.push(`<span>Games left: you <b>${card.games_left.you}</b>${card.games_left.opponent === null ? "" : `, them <b>${card.games_left.opponent}</b>`}</span>`);
  let body = "";
  if (card.categories?.length) {
    body = `<div class="fa-rows">${card.categories.map((c) =>
      `<span>${esc(c.name)}</span><div class="fa-track"><div class="fa-fill fa-${c.tone}" style="width:${Math.max(0, Math.min(100, c.win_pct))}%"></div></div><span class="fa-pct">${c.win_pct}%</span>`).join("")}</div>`;
  } else if (card.expected_points) {
    const e = card.expected_points;
    body = `<div class="fa-points"><div>You<span>${num(e.you)}</span></div><div>Them<span>${num(e.opponent)}</span></div><div>Margin<span>${e.margin > 0 ? "+" : ""}${num(e.margin)}</span></div></div>`;
  }
  const days = card.days.length
    ? `<div class="fa-legend">Games each day: you / them</div><div class="fa-days" style="grid-template-columns:repeat(${Math.min(card.days.length, 7)},minmax(0,1fr))">${card.days.map((d) =>
      `<div class="fa-day fa-${d.state}"><small>${d.weekday} ${Number(d.date.slice(8, 10))}</small>${d.state === "done" ? "done" : `${d.you} / ${d.opponent ?? "–"}`}</div>`).join("")}</div>`
    : "";
  return `<div class="fa-card"><style>${CSS.trim()}</style>` +
    `<div class="fa-head"><span>${title}</span>${pill}</div>` +
    `<div class="fa-big">${card.headline.win_pct}%</div><div class="fa-label">${esc(card.headline.label[0]!.toUpperCase() + card.headline.label.slice(1))}</div>` +
    `<div class="fa-sub">${sub.join("")}</div>${body}${days}</div>`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Team-check card: the same look, read from the team assessment the engine already returns (nothing recomputed).

/**
 * The team-check card: exactly the numbers the inline visual shows, all taken from the team-check output. Category leagues
 * show each category's band and percentile (the headline per category in a team check); points leagues the expected week
 * points against a typical team; roto leagues the expected roto points per category and the expected place.
 */
export interface TeamCheckCard {
  kind: "team-check";
  header: {
    /** The team's name as the league shows it; "Your team" when none was given. */
    team: string;
    /** The league format, in plain words: "9 categories", "8 categories", "points" or "roto". */
    format: string;
  };
  /**
   * Head-to-head: the week win chance against typical opponents (or the named opponent, when the request had one).
   * Roto: the expected finishing place, with the expected roto points. Absent when the request asked for no weekly simulation.
   */
  headline?:
    | { kind: "win"; label: "chance to win a typical week" | "chance to win this week's matchup"; win_pct: number; tie_pct?: number }
    | { kind: "place"; label: "expected finish"; place: number; teams: number; expected_points: number; current_points: number; first_pct: number; top_pct: number; top: number };
  /** Points leagues: expected week points, yours and the opponent's (a typical team unless a roster was given), and the margin. */
  expected_points?: { you: number; opponent: number; margin: number; opponent_label: "typical team" | "opponent" };
  /** What the rows measure, in plain words (the percentile benchmark, or roto points). */
  rows_label: string;
  /** One row per category, in the league's category order (not by strength). Points leagues: one row for week points. */
  rows: { name: string; band: Band; bar_pct: number; value: string }[];
  /** Only warnings that change what a number means: players left out, an unfinished schedule, settings not counted. */
  notes: string[];
}

const ordinal = (n: number) => {
  const m = n % 100, s = m >= 11 && m <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${s}`;
};
const clampPct = (x: number) => Math.max(0, Math.min(100, Math.round(x)));

/** The team-check output fields the card reads (the standard-nine, custom-category, points and roto outputs). */
type TeamCheckSource = AnalyzeOutput | AnyAnalyzeOutput | RotoOutput;

/** Builds the team-check card from the engine's own output. `teamName` is a label only; no number depends on it. */
export function buildTeamCheckCard(o: TeamCheckSource, teamName?: string): TeamCheckCard {
  const notes = [...o.warnings];
  if ("roto" in o) {
    const t = o.team_check;
    const teams = o.league.teams;
    const byCode = new Map(t.categories.map((c) => [c.category, c]));
    if (o.basis.shooting_counts === "estimated") notes.push("Shooting totals so far are estimated from the league's percentages.");
    return {
      kind: "team-check",
      header: { team: teamName ?? t.team, format: "roto" },
      headline: {
        kind: "place", label: "expected finish", place: t.expected_place, teams, expected_points: t.expected_points, current_points: t.current_points,
        first_pct: t.first_pct, top_pct: t.top_pct, top: o.basis.top,
      },
      rows_label: `Expected roto points by category (of ${teams})`,
      rows: o.categories_used.filter((k) => byCode.has(k)).map((k) => {
        const c = byCode.get(k)!;
        return { name: k, band: c.band, bar_pct: clampPct((c.expected_points / teams) * 100), value: num(c.expected_points) };
      }),
      notes,
    };
  }
  const teams = o.league.teams;
  const m = o.matchup;
  if (m?.schedule_incomplete) notes.push("This week's NBA schedule still has games with a team to be announced, so some game counts may be low.");
  const notScored = o.assumptions.find((a) => a.startsWith("NOT SCORED: "));
  if (notScored) notes.push(`Not counted: ${notScored.slice("NOT SCORED: ".length).split(".")[0]}.`);
  const realOpp = m?.opponent === "roster";
  const headline: TeamCheckCard["headline"] = m
    ? { kind: "win", label: realOpp ? "chance to win this week's matchup" : "chance to win a typical week", win_pct: m.week_win_pct, ...("week_tie_pct" in m && m.week_tie_pct ? { tie_pct: m.week_tie_pct } : {}) }
    : undefined;
  const rows_label = `Season strength among simulated ${teams}-team rosters (percentile)`;
  const custom = "custom_categories" in o;
  if (custom && o.points) {
    const p = o.points;
    const e = m && "expected_points" in m ? m.expected_points : undefined;
    return {
      kind: "team-check",
      header: { team: teamName ?? "Your team", format: "points" },
      ...(headline ? { headline } : {}),
      ...(e ? { expected_points: { ...e, opponent_label: realOpp ? "opponent" : "typical team" } } : {}),
      rows_label,
      rows: [{ name: "Week points", band: p.band, bar_pct: clampPct(p.percentile), value: ordinal(p.percentile) }],
      notes,
    };
  }
  const order: string[] = custom ? o.categories_used : [...CATEGORIES];
  const byCat = new Map<string, { band: Band; percentile: number }>(o.ranking.map((r) => [r.category as string, r]));
  return {
    kind: "team-check",
    header: { team: teamName ?? "Your team", format: `${order.length} categories` },
    ...(headline ? { headline } : {}),
    rows_label,
    rows: order.filter((k) => byCat.has(k)).map((k) => {
      const r = byCat.get(k)!;
      return { name: k, band: r.band, bar_pct: clampPct(r.percentile), value: ordinal(r.percentile) };
    }),
    notes,
  };
}

/** Styles the team-check card adds to the shared card styles: band pills in role tints, and the notes. */
export const TEAM_CSS = `
.fa-card{--fa-win-bg:var(--color-background-success,#e6f2ea);--fa-loss-bg:var(--color-background-danger,#f8e5e2);--fa-win-line:var(--color-border-success,#b5d9c2)}
@media (prefers-color-scheme:dark){.fa-card{--fa-win-bg:var(--color-background-success,#1e3326);--fa-loss-bg:var(--color-background-danger,#3a2320);--fa-win-line:var(--color-border-success,#2f5a3e)}}
.fa-card .fa-rows.fa-team{grid-template-columns:auto auto 1fr auto}
.fa-card .fa-rowlabel{font-size:12px;color:var(--fa-muted);margin:0 0 8px}
.fa-card .fa-band{font-size:12px;border-radius:999px;padding:1px 8px;text-align:center;min-width:64px;border:1px solid transparent}
.fa-card .fa-band-elite{background:var(--fa-win-bg);color:var(--fa-win)}
.fa-card .fa-band-strong{color:var(--fa-win);border-color:var(--fa-win-line)}
.fa-card .fa-band-neutral{background:var(--fa-soft);color:var(--fa-muted)}
.fa-card .fa-band-weak{background:var(--fa-loss-bg);color:var(--fa-loss)}
.fa-card .fa-notes{margin:14px 0 0;padding:0;list-style:none;font-size:12px;color:var(--fa-muted)}
.fa-card .fa-notes li+li{margin-top:4px}
`;

const BAND_FILL: Record<Band, "win" | "even" | "loss"> = { elite: "win", strong: "win", neutral: "even", weak: "loss" };

/** The team-check card as a self-contained HTML fragment, in the same look as the matchup card. */
export function renderTeamCheckCard(card: TeamCheckCard): string {
  const h = card.header;
  const head = `<div class="fa-head"><span>${esc(h.team)}</span><span class="fa-pill">${esc(h.format)}</span></div>`;
  const sub: string[] = [];
  let big = "";
  const hl = card.headline;
  if (hl?.kind === "win") {
    big = `<div class="fa-big">${hl.win_pct}%</div><div class="fa-label">${esc(cap(hl.label))}</div>`;
    if (hl.tie_pct) sub.push(`<span>Tie <b>${hl.tie_pct}%</b></span>`);
  } else if (hl?.kind === "place") {
    big = `<div class="fa-big">${num(hl.place)}</div><div class="fa-label">Expected place out of ${hl.teams} teams</div>`;
    sub.push(`<span>Roto points: now <b>${num(hl.current_points)}</b>, expected <b>${num(hl.expected_points)}</b></span>`);
    sub.push(`<span>First <b>${hl.first_pct}%</b></span>`, `<span>Top ${hl.top} <b>${hl.top_pct}%</b></span>`);
  }
  const subHtml = sub.length ? `<div class="fa-sub">${sub.join("")}</div>` : big ? `<div class="fa-sub"></div>` : "";
  let points = "";
  if (card.expected_points) {
    const e = card.expected_points;
    points = `<div class="fa-points" style="margin-bottom:16px"><div>Expected week points<span>${num(e.you)}</span></div><div>${cap(e.opponent_label)}<span>${num(e.opponent)}</span></div><div>Margin<span>${e.margin > 0 ? "+" : ""}${num(e.margin)}</span></div></div>`;
  }
  const rows = card.rows.length
    ? `<div class="fa-rows fa-team">${card.rows.map((r) =>
      `<span>${esc(r.name)}</span><span class="fa-band fa-band-${r.band}">${r.band}</span><div class="fa-track"><div class="fa-fill fa-${BAND_FILL[r.band]}" style="width:${r.bar_pct}%"></div></div><span class="fa-pct">${esc(r.value)}</span>`).join("")}</div>`
    : "";
  const label = card.rows.length ? `<div class="fa-rowlabel">${esc(card.rows_label)}</div>` : "";
  const notes = card.notes.length ? `<ul class="fa-notes">${card.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : "";
  return `<div class="fa-card"><style>${CSS.trim()}${TEAM_CSS}</style>${head}${big}${subHtml}${points}${label}${rows}${notes}</div>`;
}
export const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);
/** The shared card styles, for cards built in their own files (card-outlook.ts). */
export { CSS as CARD_CSS, TEAM_CSS as TEAM_CARD_CSS };

// ---------------------------------------------------------------------------------------------------------------------
// Trade card: the same look, read from the trade output the engine already returns (nothing recomputed).

/** A signed change, one decimal, as the card shows it ("+4.2", "−3.0", "0.0"). */
export const signed = (x: number) => (x > 0 ? `+${x.toFixed(1)}` : x < 0 ? `−${(-x).toFixed(1)}` : "0.0");

/**
 * The trade card: exactly the numbers the inline visual shows, all taken from the trade output. An evaluation shows the change
 * in the user's week win chance over the headline horizon (the rest of the season, or the next weeks), the next weeks beside
 * it, and each category's change (points leagues: the change in expected week points). A search shows the engine's offers in
 * its own order.
 */
export interface TradeCard {
  kind: "trade";
  mode: "evaluate" | "search";
  header: {
    /** The league format, in plain words: "9 categories", "8 categories" or "points", with ", daily lineups" when scored day by day. */
    format: string;
    /** Evaluate: the players given and received, as matched. */
    give?: string[];
    get?: string[];
    /** Daily-lock leagues: who the roster-size rule drops, or how many open spots it fills, because of the trade. One line. */
    roster_rule?: string;
  };
  /** Evaluate: the change in the user's week win chance over the headline horizon, with before and after. */
  headline?: { label: string; delta_points: number; before_pct: number; after_pct: number };
  /** Evaluate, rest-of-season headline: the same change over the next weeks. */
  next?: { label: string; delta_points: number; before_pct: number; after_pct: number };
  /** Evaluate, when the user stated a punt: the change with the punted categories counted as lost every week. */
  punt?: { punted: string[]; delta_points: number; before_pct: number; after_pct: number };
  /** Evaluate, when the other roster was given: the change in their week win chance over the headline horizon. */
  other_team?: { delta_points: number };
  /** Category leagues: each category's change in win chance (headline horizon), in the league's order. */
  categories?: { name: string; delta_points: number; tone: "win" | "loss" | "even" }[];
  /** Points leagues: change in expected week points. Typical opponents are the same before and after, so the margin moves with yours. */
  expected_points?: { you_delta: number; margin_delta: number };
  /** Evaluate (issue #52): players in the trade tagged OUT with no return date. The headline assumes them back next week; this is the same change with them out a month. */
  out_a_month?: { players: string[]; back_next_week: string; return_date: string; delta_points: number; before_pct: number; after_pct: number };
  /** Search: the engine's offers, in its order, at most five. `out_month_delta_points`: the offer moves a player tagged OUT with no return date (issue #52); the change with him out a month. */
  offers?: { give: string; get: string; delta_points: number; next_delta_points?: number; out_month_delta_points?: number }[];
  /** Labels for the offers' two columns. */
  offer_labels?: { headline: string; next?: string };
  /** Only warnings that change what a number means. */
  notes: string[];
}

/** What `buildTradeCard` needs besides the trade output: labels only, no number depends on them. */
export interface TradeCardContext {
  categoryOrder: string[];
  points: boolean;
  daily: boolean;
  /** Matchup periods in the next-weeks horizon. */
  nearWeeks: number;
  give?: string[];
  get?: string[];
  /** Players left out (names not found or ambiguous), as plain sentences. */
  leftOut?: string[];
}

const weeksLabel = (n: number) => (n === 1 ? "next week" : `next ${n} weeks`);
const toneOfDelta = (d: number): "win" | "loss" | "even" => (d > 0 ? "win" : d < 0 ? "loss" : "even");

function rosterRuleLine(you?: TradeSide, them?: TradeSide): string | undefined {
  const part = (who: "you" | "they", r?: { dropped: string[]; filled: number }) => {
    if (!r) return [];
    const out: string[] = [];
    if (r.dropped.length) out.push(`${who} drop ${r.dropped.join(", ")}`);
    if (r.filled) out.push(`${who} fill ${r.filled} open spot${r.filled === 1 ? "" : "s"} with a replacement-level player${r.filled === 1 ? "" : "s"}`);
    return out;
  };
  const parts = [...part("you", you?.roster_rule), ...part("they", them?.roster_rule)];
  return parts.length ? `Roster spots: ${parts.join("; ")}.` : undefined;
}

/** A player in a veto-risk note line: "ranked 27th and 95% rostered". */
const lookOf = (p: VetoPlayer) => [...(p.rank !== undefined ? [`ranked ${ordinal(p.rank)}`] : []), ...(p.pct_rostered !== undefined ? [`${p.pct_rostered}% rostered`] : [])].join(" and ");

/** Builds the trade card from the engine's own trade output. */
export function buildTradeCard(o: TradeOutput, c: TradeCardContext): TradeCard {
  const format = `${c.points ? "points" : `${c.categoryOrder.length} categories`}${c.daily ? ", daily lineups" : ""}`;
  const notes = [...(c.leftOut ?? [])];
  if (o.schedule_incomplete) notes.push("The NBA schedule for these weeks still has games with a team to be announced, so some game counts may be low.");
  const headLabel = o.horizon === "rest_of_season" ? "rest of season" : weeksLabel(o.weeks_used.length);
  const nearLabel = weeksLabel(o.next_weeks?.weeks_used.length ?? c.nearWeeks);
  if (o.mode === "search") {
    const offers = (o.offers ?? []).slice(0, 5).map((x) => ({
      give: x.give, get: x.get, delta_points: x.you.delta_points,
      ...(x.next_weeks ? { next_delta_points: x.next_weeks.you.delta_points } : {}),
      ...(x.if_out_a_month ? { out_month_delta_points: x.if_out_a_month.you.delta_points } : {}),
    }));
    const od = o.out_no_date;
    if (od && offers.some((x) => x.out_month_delta_points !== undefined)) notes.push(`${od.players.join(", ")}: OUT with no return date. Offers assume back ${short(od.back_next_week)}; "out a month" is back ${short(od.out_a_month)}.`);
    const hasNext = offers.some((x) => x.next_delta_points !== undefined);
    // Issue #50: the veto-risk note beside an offer, as a note line. The offers and their order are the engine's.
    const flagged = (o.offers ?? []).slice(0, 5).flatMap((x) => (x.veto_note ? [x.veto_note] : []));
    for (const v of flagged) notes.push(`${v.you_give.name} (${lookOf(v.you_give)}) → ${v.you_get.name} (${lookOf(v.you_get)}) may look lopsided to your league${v.rank_source === "engine" ? ", by this model's player value rank" : ""}.`);
    if (flagged.length) notes.push(reviewLine(flagged[0]!.trade_review, true));
    return {
      kind: "trade", mode: "search", header: { format }, offers,
      offer_labels: { headline: headLabel, ...(hasNext ? { next: nearLabel } : {}) },
      notes,
    };
  }
  const you = o.you!;
  const rule = rosterRuleLine(you, o.other_team);
  const card: TradeCard = {
    kind: "trade", mode: "evaluate",
    header: { format, ...(c.give ? { give: c.give } : {}), ...(c.get ? { get: c.get } : {}), ...(rule ? { roster_rule: rule } : {}) },
    headline: { label: headLabel, delta_points: you.delta_points, before_pct: you.before_week_win_pct, after_pct: you.after_week_win_pct },
    notes,
  };
  const ny = o.next_weeks?.you;
  if (ny) card.next = { label: nearLabel, delta_points: ny.delta_points, before_pct: ny.before_week_win_pct, after_pct: ny.after_week_win_pct };
  const od = o.out_no_date;
  if (od?.if_out_a_month) {
    const a = od.if_out_a_month.you;
    card.out_a_month = { players: od.players, back_next_week: od.back_next_week, return_date: od.out_a_month, delta_points: a.delta_points, before_pct: a.before_week_win_pct, after_pct: a.after_week_win_pct };
  }
  if (you.punt_fit) card.punt = { punted: you.punt_fit.punted, delta_points: you.punt_fit.delta_points, before_pct: you.punt_fit.before_week_win_pct, after_pct: you.punt_fit.after_week_win_pct };
  if (o.other_team) card.other_team = { delta_points: o.other_team.delta_points };
  if (o.veto_note) notes.push(o.veto_note.text);
  if (you.empty_slots?.length) notes.push(`After the trade nobody on your roster can fill your ${you.empty_slots.join(", ")} slot${you.empty_slots.length === 1 ? "" : "s"}.`);
  if (c.points) {
    if (you.expected_week_points_delta !== undefined) card.expected_points = { you_delta: you.expected_week_points_delta, margin_delta: you.expected_week_points_delta };
  } else if (you.categories_delta_points) {
    const d = you.categories_delta_points;
    card.categories = c.categoryOrder.filter((k) => k in d).map((k) => ({ name: k, delta_points: d[k]!, tone: toneOfDelta(d[k]!) }));
  }
  return card;
}

/** Styles the trade card adds to the shared card styles: give/get lines, the diverging bars, the offer list. */
const TRADE_CSS = `
.fa-card .fa-swap{display:grid;grid-template-columns:auto 1fr;gap:4px 12px;font-size:14px;margin-top:12px}
.fa-card .fa-swap span:nth-child(odd){color:var(--fa-muted)}
.fa-card .fa-rule{font-size:12px;color:var(--fa-muted);margin-top:8px}
.fa-card .fa-hl{display:flex;align-items:flex-end;gap:12px 32px;flex-wrap:wrap}
.fa-card .fa-besides{display:flex;flex-direction:column;gap:8px}
.fa-card .fa-mid{font-size:22px;font-weight:500;line-height:1.2}
.fa-card .fa-up{color:var(--fa-win)}.fa-card .fa-down{color:var(--fa-loss)}
.fa-card .fa-div{position:relative;height:8px;background:var(--fa-soft);border-radius:4px}
.fa-card .fa-div::after{content:"";position:absolute;left:50%;top:-3px;bottom:-3px;width:1px;background:var(--fa-muted)}
.fa-card .fa-div .fa-fill{position:absolute;top:0;bottom:0}
.fa-card .fa-offers{border-top:1px solid var(--fa-line);padding-top:12px;display:grid;grid-template-columns:1fr auto auto;gap:8px 16px;align-items:center;font-size:13px}
.fa-card .fa-offers .fa-oh{font-size:12px;color:var(--fa-muted)}
.fa-card .fa-num{text-align:right;font-variant-numeric:tabular-nums}
`;

const dirClass = (d: number) => (d > 0 ? "fa-up" : d < 0 ? "fa-down" : "");
const pts = (d: number) => `${signed(d)} points`;

/** The trade card as a self-contained HTML fragment, in the same look as the matchup and team-check cards. */
export function renderTradeCard(card: TradeCard): string {
  const h = card.header;
  const title = card.mode === "search" ? "Trade offers" : "Trade";
  let html = `<div class="fa-head"><span>${title}</span><span class="fa-pill">${esc(h.format)}</span></div>`;
  if (h.give && h.get) html += `<div class="fa-swap"><span>You give</span><span>${esc(h.give.join(", "))}</span><span>You get</span><span>${esc(h.get.join(", "))}</span></div>`;
  if (h.roster_rule) html += `<div class="fa-rule">${esc(h.roster_rule)}</div>`;
  if (card.mode === "evaluate" && card.headline) {
    const hl = card.headline;
    const side = (label: string, x: { delta_points: number; before_pct: number; after_pct: number }) =>
      `<div><div class="fa-mid ${dirClass(x.delta_points)}">${pts(x.delta_points)}</div><div class="fa-label">${esc(cap(label))}: ${x.before_pct}% → ${x.after_pct}%</div></div>`;
    const oa = card.out_a_month;
    const back = oa ? `, ${oa.players.join(", ")} back ${short(oa.back_next_week)}` : "";
    html += `<div class="fa-hl"><div><div class="fa-big ${dirClass(hl.delta_points)}">${pts(hl.delta_points)}</div><div class="fa-label">Week win chance, ${esc(hl.label)}${esc(back)}: ${hl.before_pct}% → ${hl.after_pct}%</div></div>` +
      (card.next || card.punt || oa ? `<div class="fa-besides">${oa ? side(`${hl.label}, out a month (back ${short(oa.return_date)})`, oa) : ""}${card.next ? side(card.next.label, card.next) : ""}${card.punt ? side(`your stated punt (${card.punt.punted.join(", ")})`, card.punt) : ""}</div>` : "") + `</div>`;
    const sub: string[] = [];
    if (card.other_team) sub.push(`<span>Other team <b>${pts(card.other_team.delta_points)}</b></span>`);
    html += `<div class="fa-sub">${sub.join("")}</div>`;
    if (card.categories?.length) {
      const scale = Math.max(5, ...card.categories.map((c) => Math.abs(c.delta_points)));
      html += `<div class="fa-rowlabel">Change in each category's win chance, ${esc(hl.label)}</div><div class="fa-rows">${card.categories.map((c) => {
        const w = Math.min(50, (Math.abs(c.delta_points) / scale) * 50);
        const pos = c.delta_points >= 0 ? `left:50%` : `right:50%`;
        return `<span>${esc(c.name)}</span><div class="fa-div"><div class="fa-fill fa-${c.tone}" style="${pos};width:${w.toFixed(1)}%"></div></div><span class="fa-pct ${dirClass(c.delta_points)}">${signed(c.delta_points)}</span>`;
      }).join("")}</div>`;
    } else if (card.expected_points) {
      const e = card.expected_points;
      html += `<div class="fa-points"><div>Expected week points<span class="${dirClass(e.you_delta)}">${signed(e.you_delta)}</span></div><div>Margin vs typical teams<span class="${dirClass(e.margin_delta)}">${signed(e.margin_delta)}</span></div></div>`;
    }
  } else if (card.offers) {
    const l = card.offer_labels!;
    html += `<div class="fa-sub"></div>`;
    html += card.offers.length
      ? `<div class="fa-rowlabel">Change in your week win chance (points)</div><div class="fa-offers" style="grid-template-columns:1fr auto${l.next ? " auto" : ""}"><span class="fa-oh">You give → you get</span><span class="fa-oh fa-num">${esc(cap(l.headline))}</span>${l.next ? `<span class="fa-oh fa-num">${esc(cap(l.next))}</span>` : ""}${card.offers.map((x) =>
        `<span>${esc(x.give)} → ${esc(x.get)}${x.out_month_delta_points !== undefined ? `<span class="fa-label"> · out a month ${signed(x.out_month_delta_points)}</span>` : ""}</span><span class="fa-num ${dirClass(x.delta_points)}">${signed(x.delta_points)}</span>${l.next ? `<span class="fa-num ${dirClass(x.next_delta_points ?? 0)}">${x.next_delta_points === undefined ? "–" : signed(x.next_delta_points)}</span>` : ""}`).join("")}</div>`
      : `<div class="fa-label">No one-for-one swap found that helps you without hurting them.</div>`;
  }
  const notes = card.notes.length ? `<ul class="fa-notes">${card.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : "";
  return `<div class="fa-card"><style>${CSS.trim()}${TEAM_CSS}${TRADE_CSS}</style>${html}${notes}</div>`;
}
