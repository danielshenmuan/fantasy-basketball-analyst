import { ilFullNote } from "./ilroom";
import { addDays, gameWeights, shortDate } from "./availability";
import type { LiveScore } from "./banked";
import type { DailyOutput } from "./daily";
import { countedGames, countedLeft, type SideResult } from "./sideutil";
import type { Snapshot } from "./snapshot";
import type { AnalyzeOutput, TradeOutput, TradeSide, UnresolvedTradeName } from "./analyze";
import type { AnyAnalyzeOutput } from "./analyzeAny";
import type { RotoOutput } from "./analyzeRoto";
import { CATEGORIES, type Band } from "./types";
import { reviewLine, type VetoPlayer } from "./veto";
import type { EachCategoryOut } from "./eachcat";

/** A W-L-T result as the cards show it: "5-4" when no category ties, else "5-3-1". */
export const resultLabel = (r: string) => r.replace(/-0$/, "");
/** A signed change in categories, two decimals ("+0.14", "−0.05", "0.00"). */
export const signedCats = (x: number) => (x > 0 ? `+${x.toFixed(2)}` : x < 0 ? `−${(-x).toFixed(2)}` : "0.00");

// Short card strings shared by every card (issue #65).
/** The one schedule note: a week, a period or the season with games whose team is not announced yet. */
export const TBD_NOTE = "Some games still TBD: game counts may be low.";
export const SHOOTING_NOTE = "Shooting so far: estimated.";
export const NO_ADDS = "No adds left.";
/** Two decimals, signed ("+0.41", "−0.23", "0.00"): expected categories won a week. */
export const signed2 = (x: number) => { const r = Math.round(x * 100) / 100; return r > 0 ? `+${r.toFixed(2)}` : r < 0 ? `−${(-r).toFixed(2)}` : "0.00"; };
/**
 * Issue #98 (replaces #73's "results are the same"): a stated punt in an each-category league. With the punt fit: "Overall +0.17;
 * with your stated punt (REB, BLK, FG%): +0.41 of 6." (expected categories won a week). Without one (a plan that has no punt
 * fit): the numbers count every category.
 */
export const eachPuntLine = (punted: string[], fit?: { overall: number; delta: number; kept: number }) => fit
  ? `Overall ${signed2(fit.overall)} categories a week; with your stated punt (${punted.join(", ")}): ${signed2(fit.delta)} of ${fit.kept}.`
  : `Punting ${punted.join(", ")}: these numbers count every category.`;

/** Whole points of win chance, signed (issue #67): "+5%", "−11%", "0%". The % means percentage points. */
export const signedPct = (x: number) => { const r = Math.round(x); return r > 0 ? `+${r}%` : r < 0 ? `−${-r}%` : "0%"; };

/**
 * Each-category leagues (issue #67): each category's change in expected categories won a week (its win chance, a tie half) as whole
 * points of win chance, rounded so they add up to the weekly total ×100 (largest remainder): the bars and the headline agree.
 * `total`: the weekly change the headline shows; default the sum of the categories.
 */
export function wholePoints(d: Record<string, number>, total?: number): Record<string, number> {
  const keys = Object.keys(d);
  const target = Math.round((total ?? keys.reduce((t, k) => t + d[k]!, 0)) * 100);
  const raw = keys.map((k) => ({ k, v: d[k]! * 100, f: Math.floor(d[k]! * 100 + 1e-9) }));
  let diff = target - raw.reduce((t, r) => t + r.f, 0);
  const byFrac = [...raw].sort((a, b) => (b.v - b.f) - (a.v - a.f));
  for (let i = 0; diff !== 0 && byFrac.length; i++) {
    if (diff > 0) { byFrac[i % byFrac.length]!.f++; diff--; } else { byFrac[byFrac.length - 1 - (i % byFrac.length)]!.f--; diff++; }
  }
  return Object.fromEntries(raw.map((r) => [r.k, r.f]));
}

/** Category wins over a horizon (issue #67): "+1.6", "+0.04" (two decimals under 0.1), "0.0". */
export const signedWins = (x: number) => {
  const a = Math.abs(x), t = a >= 0.095 ? a.toFixed(1) : a.toFixed(2);
  return Number(t) === 0 ? "0.0" : `${x > 0 ? "+" : "−"}${t}`;
};
/** "this matchup", "next 2 matchups". */
export const matchupsLabel = (n: number) => (n <= 1 ? "this matchup" : `next ${n} matchups`);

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
    /** Issue #74: the period asked about is over: "Week 7 is over; showing Week 8." or "Week 7 is over: you won, 6-3." */
    note?: string;
  };
  /** Issue #74: the period is over and the live score given is its final: the score and each category's result. */
  final?: import("./periodover").FinalResult;
  headline: {
    /** "week win chance with daily lineups" in daily-lineup leagues, else "week win chance". */
    label: "week win chance with daily lineups" | "week win chance";
    win_pct: number;
    /** Custom-category and points leagues: weeks that end level (not a win). */
    tie_pct?: number;
  };
  /**
   * Each-category leagues (issue #51): the headline instead of the week win chance. Expected categories won (a tie counted as the
   * league counts it) out of `total`; with daily lineups, from the same simulated weeks as the daily section.
   */
  each?: { expected: number; total: number; label: "expected categories won this week" | "expected categories won with daily lineups" };
  /** Category leagues: the most likely final category score ("5-4", or "5-3-1" with a tie) and the share of simulated weeks that end that way. */
  likely_final?: { score: string; pct: number };
  /** Points leagues: expected week points (banked included). */
  expected_points?: { you: number; opponent: number; margin: number };
  /** Games still to play in the counted lineup, summed over the days not done. `opponent` is null for typical opponents. */
  games_left: { you: number; opponent: number | null };
  /** Category leagues: each category's win chance, and its tone: win at 60% or more, loss at 40% or less, else even. */
  categories?: { name: string; win_pct: number; tone: "win" | "loss" | "even"; /** Each-category leagues: the chance it ends level. */ tie_pct?: number }[];
  /** Every day of the matchup period, its length taken from the period. Empty when the data has no day-by-day schedule. */
  days: { date: string; weekday: string; state: "done" | "today" | "upcoming"; you: number; opponent: number | null }[];
  /** Issue #76: game-time decisions ("X GTD: 3.46 if he plays, 3.30 if he sits.", "If X is ruled out, start Y."); issue #75: old data. */
  notes?: string[];
  /** Issue #109: the user's what-ifs that changed the numbers ("What-if: X out through Dec 13. Your assumption."), shown as a banner. */
  what_if?: string;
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
  each_category?: EachCategoryOut;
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
  /** Issue #76: lines shown under the card (game-time decisions). */
  notes?: string[];
}

/** Games per day for the weekly model: the counted lineup, each player on the days his team plays and he is available. */
function weeklyGamesByDay(c: CardContext, start: string, side: SideResult): Map<string, number> {
  // Issue #87: a daily-lock side is fielded day by day: the players placed each day.
  if (side.byDay) return side.byDay;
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
  const sumRows = (s: SideResult) => Math.round(s.chosen.filter((r) => r.active).reduce((t, r) => t + (o.so_far_counted ? countedLeft(r) : countedGames(r)), 0));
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
    ...(c.notes?.length ? { notes: c.notes } : {}),
  };
  if (c.points) {
    const e = daily?.likely_final.expected_points ?? o.expected_points;
    if (e) card.expected_points = e;
  } else {
    const lf = daily?.likely_final.categories;
    // Each-category leagues (issue #51): expected categories won leads, from the same simulated weeks as the rows.
    const each = daily ? daily.each_category : o.each_category;
    const score = each ? { score: resultLabel(each.most_likely), pct: each.most_likely_pct } : lf ? { score: lf.most_likely, pct: lf.most_likely_pct } : likelyScore(o.distribution_pct);
    if (score) card.likely_final = score;
    if (each) card.each = { expected: each.expected_categories_won, total: each.categories_total, label: daily ? "expected categories won with daily lineups" : "expected categories won this week" };
    // Daily-lineup leagues: the rows come from the same simulated weeks as the headline.
    const cats = daily?.categories_pct ?? o.categories;
    card.categories = c.categoryOrder.filter((k) => k in cats).map((k) => ({
      name: k, win_pct: cats[k]!, tone: toneOf(cats[k]!), ...(each && each.category_ties_pct[k] ? { tie_pct: each.category_ties_pct[k] } : {}),
    }));
  }
  return card;
}

export const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Dec 8" from YYYY-MM-DD. */
export const short = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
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

/**
 * Issue #109: one line naming the user's what-ifs (`matchup.scenarios`) that changed anyone's games, so a card built on them never
 * passes for the real projection: "What-if: Jayson Tatum out through Dec 13; Kevin Durant (them) back Dec 12. Your assumptions."
 * Undefined when no scenario changed a game (none given, none matched, or none fell in the period).
 */
export function whatIfLine(me: SideResult, opp?: SideResult): string | undefined {
  const parts: string[] = [];
  for (const [side, them] of [[me, false], [opp, true]] as const) {
    for (const r of side?.rows ?? []) {
      const s = r.scenario;
      if (!s || !(r.lost > 0)) continue;
      const when = s.returns ? `back ${short(s.returns)}`
        : s.out_until ? (s.out_from ? `out ${short(s.out_from)} through ${short(s.out_until)}` : `out through ${short(s.out_until)}`)
        : s.out_from ? `out from ${short(s.out_from)}` : "out all period";
      parts.push(`${r.entry.name}${them ? " (them)" : ""} ${when}`);
    }
  }
  return parts.length ? `What-if: ${parts.join("; ")}. Your assumption${parts.length > 1 ? "s" : ""}, not the real projection.` : undefined;
}

/** The what-if banner (issue #109): shared by the matchup, lineup and streaming cards. */
export const WHATIF_CSS = `
.fa-card .fa-whatif{margin:10px 0 0;padding:6px 10px;border:1px dashed var(--fa-today);border-radius:6px;font-size:13px;color:var(--fa-today)}
`;
export const whatIfHtml = (line?: string) => (line ? `<div class="fa-whatif" role="note">${esc(line)}</div>` : "");

const NOTES_CSS = `
.fa-card .fa-notes{margin:14px 0 0;padding:0;list-style:none;font-size:12px;color:var(--fa-muted)}
.fa-card .fa-notes li+li{margin-top:4px}
`;

/** The card as a self-contained HTML fragment (one root element with scoped styles; no script, no external files). */
export function renderMatchupCard(card: MatchupCard): string {
  const h = card.header;
  const period = h.period_start && h.period_end ? `${short(h.period_start)} to ${short(h.period_end)}` : "this week";
  const title = [h.week_label ? esc(h.week_label) : period, `vs ${esc(h.opponent)}`].join(" · ");
  // Issue #89: a period not started has no live score: the pill says when it starts instead.
  const notStarted = h.live_score === "not_started";
  const pill = notStarted
    ? (h.period_start ? `<span class="fa-pill">starts ${weekdayOf(h.period_start)} ${short(h.period_start)}</span>` : "")
    : `<span class="fa-pill" title="live score">live score: ${esc(h.live_score)}</span>`;
  const sub: string[] = [];
  if (card.likely_final) sub.push(`<span>Likely final <b>${esc(card.likely_final.score)}</b> (${card.likely_final.pct}% chance)</span>`);
  if (card.headline.tie_pct) sub.push(`<span>Tie <b>${card.headline.tie_pct}%</b></span>`);
  sub.push(`<span>${notStarted ? "Games" : "Games left"}: you <b>${card.games_left.you}</b>${card.games_left.opponent === null ? "" : `, them <b>${card.games_left.opponent}</b>`}</span>`);
  let body = "";
  if (card.categories?.length) {
    body = `${card.each ? `<div class="fa-legend" style="margin:0 0 8px">Chance to win each category</div>` : ""}<div class="fa-rows">${card.categories.map((c) =>
      `<span>${esc(c.name)}</span><div class="fa-track"><div class="fa-fill fa-${c.tone}" style="width:${Math.max(0, Math.min(100, c.win_pct))}%"></div></div><span class="fa-pct">${c.win_pct}%${c.tie_pct ? ` · tie ${c.tie_pct}%` : ""}</span>`).join("")}</div>`;
  } else if (card.expected_points) {
    const e = card.expected_points;
    body = `<div class="fa-points"><div>You<span>${num(e.you)}</span></div><div>Them<span>${num(e.opponent)}</span></div><div>Margin<span>${e.margin > 0 ? "+" : ""}${num(e.margin)}</span></div></div>`;
  }
  const days = card.days.length
    ? `<div class="fa-legend">Games each day: you / them</div><div class="fa-days" style="grid-template-columns:repeat(${Math.min(card.days.length, 7)},minmax(0,1fr))">${card.days.map((d) =>
      `<div class="fa-day fa-${d.state}"><small>${d.weekday} ${Number(d.date.slice(8, 10))}</small>${d.state === "done" ? "done" : `${d.you} / ${d.opponent ?? "–"}`}</div>`).join("")}</div>`
    : "";
  const notesCss = card.notes?.length ? NOTES_CSS : "";
  const notesHtml = card.notes?.length ? `<ul class="fa-notes">${card.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : "";
  const noteLine = h.note ? `<div class="fa-label" style="margin:0 0 8px">${esc(h.note)}</div>` : "";
  const whatIf = card.final ? "" : whatIfHtml(card.what_if);
  const whatIfCss = whatIf ? WHATIF_CSS : "";
  if (card.final) {
    const f = card.final;
    const R = { won: "W", lost: "L", tied: "T" } as const;
    const fmt = (name: string, v: number) => (name.includes("%") ? `${(v * 100).toFixed(1)}%` : num(v));
    const rows = f.categories?.length
      ? `<div class="fa-rows">${f.categories.map((c) => `<span>${esc(c.name)}</span><span>${fmt(c.name, c.you)} – ${fmt(c.name, c.opponent)}</span><span class="fa-pct">${R[c.result]}</span>`).join("")}</div>`
      : "";
    return `<div class="fa-card"><style>${CSS.trim()}${notesCss}</style>` +
      `<div class="fa-head"><span>${title}</span></div>${noteLine}` +
      `<div class="fa-big">${esc(f.score)}</div><div class="fa-label">Final: you ${f.result}</div>${rows}${notesHtml}</div>`;
  }
  return `<div class="fa-card"><style>${CSS.trim()}${notesCss}${whatIfCss}</style>` +
    `<div class="fa-head"><span>${title}</span>${pill}</div>${noteLine}${whatIf}` +
    (card.each
      ? `<div class="fa-big">${card.each.expected.toFixed(1)} <span style="font-size:20px;color:var(--fa-muted)">of ${card.each.total}</span></div><div class="fa-label">${esc(cap(card.each.label))}</div>`
      : `<div class="fa-big">${card.headline.win_pct}%</div><div class="fa-label">${esc(card.headline.label[0]!.toUpperCase() + card.headline.label.slice(1))}</div>`) +
    `<div class="fa-sub">${sub.join("")}</div>${body}${days}${notesHtml}</div>`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Team-check card: the same look, read from the team assessment the engine already returns (nothing recomputed).

/**
 * The team-check card: exactly the numbers the inline visual shows, all taken from the team-check output. Category leagues
 * show each category's percentile, its bar coloured by band (issue #86: no band word on the card); points leagues the expected week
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
    /** Each-category leagues (issue #51): expected categories won in the week, out of `total`, and the most likely result. */
    | { kind: "categories"; label: "expected categories won in a typical week" | "expected categories won in this week's matchup"; expected: number; total: number; most_likely: string; most_likely_pct: number }
    /** Issue #99: against your real leaguemates, every roster counted the same way: expected categories (or the week win chance) against an average leaguemate, and your rank by it. */
    | { kind: "league"; label: string; expected?: number; total?: number; win_pct?: number; rank: number; teams: number;
      /** Issue #98: with a stated punt the headline is over the kept categories; this is the overall number beside it. */
      overall?: { expected?: number; total?: number; win_pct?: number; rank: number } }
    | { kind: "place"; label: "expected finish"; place: number; teams: number; expected_points: number; current_points: number; first_pct: number; top_pct: number; top: number };
  /** Points leagues: expected week points, yours and the opponent's (a typical team unless a roster was given), and the margin. */
  expected_points?: { you: number; opponent: number; margin: number; opponent_label: "typical team" | "opponent" };
  /** What the rows measure, in plain words (the percentile benchmark, or roto points). */
  rows_label: string;
  /** One row per category, in the league's category order (not by strength). Points leagues: one row for week points. */
  rows: { name: string; /** Colours the bar only; never shown as a word (issue #86). */ band: Band; bar_pct: number; value: string }[];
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
  // Issue #65: the format warning in a few words on the card (the full sentence stays in `warnings` for the answer).
  const notes = o.warnings.map((w) => (w.includes("Scoring format not set") ? "Format not set: scored as one win a week." : w));
  if ("roto" in o) {
    const t = o.team_check;
    const teams = o.league.teams;
    const byCode = new Map(t.categories.map((c) => [c.category, c]));
    if (o.basis.shooting_counts === "estimated") notes.push(SHOOTING_NOTE);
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
  if (m?.schedule_incomplete) notes.push(TBD_NOTE);
  const notScored = o.assumptions.find((a) => a.startsWith("NOT SCORED: "));
  if (notScored) notes.push(`Not counted: ${notScored.slice("NOT SCORED: ".length).split(".")[0]}.`);
  const realOpp = m?.opponent === "roster";
  const ec = m && "each_category" in m ? m.each_category : undefined;
  const headline: TeamCheckCard["headline"] = ec
    ? { kind: "categories", label: realOpp ? "expected categories won in this week's matchup" : "expected categories won in a typical week", expected: ec.expected_categories_won, total: ec.categories_total, most_likely: resultLabel(ec.most_likely), most_likely_pct: ec.most_likely_pct }
    : m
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
  const byCat = new Map<string, { band: Band; percentile: number }>((o.ranking ?? []).map((r) => [r.category as string, r]));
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

/**
 * Issue #99: the team-check card from `league_rank`. Leaguemates: each category's rank among the league's teams (no percentile
 * beside it), and the headline against an average leaguemate with your rank by it. Simulated (daily lock, no rosters read): the
 * percentiles among typical teams, whole roster counted day by day; the headline stays.
 */
/** Issue #208: a category's average week as the card shows it: shooting and other rates as a percent, counts to one decimal. */
const RATE_CODES = new Set(["FG%", "FT%", "3P%", "A/T"]);
const perWeek = (code: string, x: number) => (code === "A/T" ? x.toFixed(2) : RATE_CODES.has(code) ? `${(x * 100).toFixed(1)}%` : `${x.toFixed(1)}/wk`);
const weeksText = (lr: { weeks: number }) => (Number.isInteger(lr.weeks) ? `next ${lr.weeks} week${lr.weeks === 1 ? "" : "s"}` : `next ${lr.weeks} weeks`);

export function applyLeagueRank(card: TeamCheckCard, lr: import("./leaguerank").LeagueRank): void {
  const bandOf = (p: number): Band => (p >= 85 ? "elite" : p >= 60 ? "strong" : p >= 40 ? "neutral" : "weak");
  const how = lr.lineup === "daily" ? "whole roster, daily lineups" : "whole roster";
  const byCat = new Map(lr.categories.map((c) => [c.category, c]));
  const known = card.rows.filter((r) => byCat.has(r.name));
  if (lr.source === "leaguemates") {
    const n = lr.teams;
    card.rows_label = `Per week (average week, ${weeksText(lr)}) and rank among the ${n} teams in your league (${how})`;
    card.rows = known.map((r) => {
      const c = byCat.get(r.name)!, p = n > 1 ? ((n - c.rank!) / (n - 1)) * 100 : 50;
      return { name: r.name, band: bandOf(p), bar_pct: clampPct(p), value: `${perWeek(r.name, c.you)} · ${ordinal(c.rank!)} of ${n}` };
    });
    const h = lr.headline, pu = h.punt;
    if (pu && pu.rank !== undefined) {
      const overall = { ...(h.expected_categories !== undefined ? { expected: h.expected_categories, total: h.of! } : { win_pct: h.week_win_pct! }), rank: h.rank! };
      card.headline = pu.expected_categories !== undefined
        ? { kind: "league", label: `expected kept categories won a week against an average leaguemate (punting ${pu.punted.join(", ")})`, expected: pu.expected_categories, total: pu.of, rank: pu.rank, teams: n, overall }
        : { kind: "league", label: `chance to beat an average leaguemate in a week (punting ${pu.punted.join(", ")})`, win_pct: pu.week_win_pct!, rank: pu.rank, teams: n, overall };
      return;
    }
    card.headline = h.expected_categories !== undefined
      ? { kind: "league", label: "expected categories won a week against an average leaguemate", expected: h.expected_categories, total: h.of!, rank: h.rank!, teams: n }
      : { kind: "league", label: "chance to beat an average leaguemate in a week", win_pct: h.week_win_pct!, rank: h.rank!, teams: n };
  } else {
    card.rows_label = `Per week (average week, ${weeksText(lr)}) and percentile among typical teams from simulated drafts (${how})`;
    card.rows = known.map((r) => {
      const c = byCat.get(r.name)!;
      return { name: r.name, band: bandOf(c.percentile!), bar_pct: clampPct(c.percentile!), value: `${perWeek(r.name, c.you)} · ${ordinal(c.percentile!)} pct` };
    });
  }
}

/** Styles the team-check card adds to the shared card styles: role tints, the category rows and the notes. */
export const TEAM_CSS = `
.fa-card{--fa-win-bg:var(--color-background-success,#e6f2ea);--fa-loss-bg:var(--color-background-danger,#f8e5e2);--fa-win-line:var(--color-border-success,#b5d9c2)}
@media (prefers-color-scheme:dark){.fa-card{--fa-win-bg:var(--color-background-success,#1e3326);--fa-loss-bg:var(--color-background-danger,#3a2320);--fa-win-line:var(--color-border-success,#2f5a3e)}}
.fa-card .fa-rows.fa-team{grid-template-columns:auto 1fr auto}
.fa-card .fa-rowlabel{font-size:12px;color:var(--fa-muted);margin:0 0 8px}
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
  } else if (hl?.kind === "categories") {
    big = `<div class="fa-big">${hl.expected.toFixed(1)} <span style="font-size:20px;color:var(--fa-muted)">of ${hl.total}</span></div><div class="fa-label">${esc(cap(hl.label))}</div>`;
    sub.push(`<span>Most likely <b>${esc(hl.most_likely)}</b> (${hl.most_likely_pct}% chance)</span>`);
  } else if (hl?.kind === "league") {
    big = hl.expected !== undefined
      ? `<div class="fa-big">${hl.expected.toFixed(1)} <span style="font-size:20px;color:var(--fa-muted)">of ${hl.total}</span></div><div class="fa-label">${esc(cap(hl.label))}</div>`
      : `<div class="fa-big">${hl.win_pct}%</div><div class="fa-label">${esc(cap(hl.label))}</div>`;
    sub.push(`<span>Rank <b>${ordinal(hl.rank)}</b> of ${hl.teams} in your league</span>`);
    if (hl.overall) sub.push(`<span>Overall <b>${hl.overall.expected !== undefined ? `${hl.overall.expected.toFixed(1)} of ${hl.overall.total}` : `${hl.overall.win_pct}%`}</b>, ${ordinal(hl.overall.rank)}</span>`);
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
      `<span>${esc(r.name)}</span><div class="fa-track"><div class="fa-fill fa-${BAND_FILL[r.band]}" style="width:${r.bar_pct}%"></div></div><span class="fa-pct">${esc(r.value)}</span>`).join("")}</div>`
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
  /**
   * "categories" in each-category leagues (issue #51): every `delta_points` on this card is then a change in expected categories
   * won a week (two decimals), and `before_pct` / `after_pct` are expected categories won before and after. Absent: points of
   * week win chance and whole percent, as always.
   */
  unit?: "categories";
  header: {
    /** The league format, in plain words: "9 categories", "8 categories" or "points", with ", daily lineups" when scored day by day. */
    format: string;
    /** Evaluate: the players given and received, as matched. */
    give?: string[];
    get?: string[];
    /** Daily-lock leagues: who the roster-size rule drops, or how many open spots it fills, because of the trade. One line. */
    roster_rule?: string;
    /** Issue #226: who the trade is judged against (real schedule, league average, or typical opponents). */
    against?: string;
    /** Evaluate, issue #227: Yahoo % rostered of the players moved, and which side the other owner may favour. */
    market?: string;
  };
  /**
   * Evaluate: the change in the user's week win chance over the headline horizon, with before and after. Each-category leagues
   * (issue #67): also `category_wins`, the change a week times `matchups` (a two-week period is one matchup), which leads; with the rest-of-season headline it is the change per week (issue #225).
   */
  headline?: { label: string; delta_points: number; before_pct: number; after_pct: number; category_wins?: number; matchups?: number;
    /** Issue #120: with a stated punt the headline counts the kept categories only (`basis` "punt"); `overall` is every category. */
    basis?: "punt"; overall?: { delta_points: number; category_wins?: number } };
  /** Evaluate, rest-of-season headline: the same change over the next weeks. */
  next?: { label: string; delta_points: number; before_pct: number; after_pct: number; category_wins?: number; matchups?: number };
  /** Evaluate, when the user stated a punt: the change with the punted categories counted as lost every week. */
  punt?: { punted: string[]; delta_points: number; before_pct: number; after_pct: number };
  /** Evaluate, when the other roster was given: the change in their week win chance over the headline horizon. */
  other_team?: { delta_points: number; category_wins?: number };
  /**
   * Category leagues: each category's change in win chance (headline horizon), in the league's order, in points. Each-category
   * leagues (issue #67): whole points, rounded so they add up to the headline's change a week ×100.
   */
  categories?: { name: string; delta_points: number; tone: "win" | "loss" | "even"; /** Issue #218: the category's chance to win before → after, whole percent. */ pct?: [number, number] }[];
  /** Points leagues: change in expected week points. Typical opponents are the same before and after, so the margin moves with yours. */
  expected_points?: { you_delta: number; margin_delta: number };
  /** Evaluate (issue #52): players in the trade tagged OUT with no return date. The headline assumes them back next week; this is the same change with them out a month. */
  out_a_month?: { players: string[]; back_next_week: string; return_date: string; delta_points: number; before_pct: number; after_pct: number; category_wins?: number };
  /** Search: the engine's offers, in its order, at most five. `out_month_delta_points`: the offer moves a player tagged OUT with no return date (issue #52); the change with him out a month. */
  offers?: { give: string; get: string; delta_points: number; next_delta_points?: number; out_month_delta_points?: number;
    /** Each-category leagues (issue #67): the same three as category wins over their horizons. */
    category_wins?: number; next_category_wins?: number; out_month_category_wins?: number;
    /** Issue #106: the offer lowers the other team's (by less than it raises yours): their change over the headline horizon, a week. */
    other_delta_points?: number;
    /** Issue #120: with a stated punt the offer's numbers count the kept categories; this is every category. */
    overall_delta_points?: number; overall_category_wins?: number }[];
  /** Labels for the offers' two columns. */
  offer_labels?: { headline: string; next?: string };
  /** Issue #120: the numbers count the kept categories of the user's stated punt (these), not every category. */
  punt_basis?: { punted: string[]; kept?: number };
  /**
   * Evaluate (issue #113): one question per give or get name that matched no single player. The trade is not scored, so the
   * card then has no headline, bars, roster line or give / get lines: only these questions.
   */
  unresolved?: string[];
  /** Only warnings that change what a number means. */
  notes: string[];
}

/** What `buildTradeCard` needs besides the trade output: labels only, no number depends on them. */
export interface TradeCardContext {
  categoryOrder: string[];
  points: boolean;
  daily: boolean;
  /** Each-category league (issue #51): the card shows changes in expected categories won. */
  each?: boolean;
  /** Matchup periods in the next-weeks horizon. */
  nearWeeks: number;
  give?: string[];
  get?: string[];
  /** Players left out (names not found or ambiguous), as plain sentences. */
  leftOut?: string[];
  /** Each-category league with a stated punt (issue #73): the punted categories, for the one line saying nothing changes. */
  eachPunt?: string[];
  /** Search: the offers asked for (issue #106: a shorter list says why, in one line). */
  top?: number;
}

const weeksLabel = (n: number) => (n === 1 ? "next week" : `next ${n} weeks`);
const toneOfDelta = (d: number): "win" | "loss" | "even" => (d > 0 ? "win" : d < 0 ? "loss" : "even");

/** Issue #81: "When Boozer and Lillard return: 2 over, Thomas and Brown sit." */
export const onReturnLine = (r: { back: string[]; over: number; sit: string[] }): string =>
  `When ${r.back.join(" and ")} return${r.back.length === 1 ? "s" : ""}: ${r.over} over, ${r.sit.join(" and ")} sit${r.sit.length === 1 ? "s" : ""}.`;

function rosterRuleLine(you?: TradeSide, them?: TradeSide): string | undefined {
  const part = (who: "you" | "they", r?: { dropped: string[]; filled: number }) => {
    if (!r) return [];
    const out: string[] = [];
    if (r.dropped.length) out.push(`${who} drop ${r.dropped.join(", ")}`);
    return out;
  };
  const parts = [...part("you", you?.roster_rule), ...part("they", them?.roster_rule)];
  return parts.length ? `Roster: ${parts.join("; ")}.` : undefined;
}

/** A player in a veto-risk note line: "ranked 27th and 95% rostered". */
const lookOf = (p: VetoPlayer) => [...(p.rank !== undefined ? [`ranked ${ordinal(p.rank)}`] : []), ...(p.pct_rostered !== undefined ? [`${p.pct_rostered}% rostered`] : [])].join(" and ");

/** Issue #113: the one question a trade card asks for an unresolved name, in place of any number. */
export const unresolvedQuestion = (u: UnresolvedTradeName): string =>
  `Can't score this trade yet: which player is "${u.input}"?${u.candidates.length ? ` (${u.candidates.join(", ")})` : ""}`;

/** Builds the trade card from the engine's own trade output. */
export function buildTradeCard(o: TradeOutput, c: TradeCardContext): TradeCard {
  const format = `${c.points ? "points" : `${c.categoryOrder.length} categories`}${c.daily ? ", daily lineups" : ""}`;
  // Issue #113: a name that matches no single player: no number at all, only the question.
  if (o.unresolved?.length) return { kind: "trade", mode: "evaluate", header: { format }, unresolved: o.unresolved.map(unresolvedQuestion), notes: [] };
  const notes = [...(c.leftOut ?? [])];
  // Issue #120: with a stated punt, every number on the card counts the kept categories (your punt fit); overall sits beside it.
  const puntSide = (x: TradeSide): { d: number; b: number; a: number } | undefined => c.each
    ? (x.each_punt_fit ? { d: x.each_punt_fit.delta_categories, b: x.each_punt_fit.before_expected_categories, a: x.each_punt_fit.after_expected_categories } : undefined)
    : (x.punt_fit ? { d: x.punt_fit.delta_points, b: x.punt_fit.before_week_win_pct, a: x.punt_fit.after_week_win_pct } : undefined);
  const fitOf = (x: TradeSide) => x.each_punt_fit ?? x.punt_fit;
  const anyFit = o.you ? fitOf(o.you) : (o.offers ?? []).map((x) => fitOf(x.you)).find(Boolean);
  const byPunt = Boolean(anyFit);
  if (anyFit) {
    const kept = o.you?.each_punt_fit?.kept ?? (o.offers ?? []).map((x) => x.you.each_punt_fit?.kept).find((k) => k !== undefined);
    notes.push(`With your stated punt (${anyFit.punted.join(", ")}), the numbers count ${kept !== undefined ? `your ${kept} kept categories` : "the categories you kept"}; "overall" counts every category.`);
  } else if (c.each && c.eachPunt?.length) notes.push(eachPuntLine(c.eachPunt));
  if (o.schedule_incomplete) notes.push(TBD_NOTE);
  // Issue #227: how the other owner may see the deal, by Yahoo % rostered.
  const pcts = (ps: { name: string; pct_rostered?: number }[]) => ps.map((p) => `${p.name} ${p.pct_rostered}%`).join(", ");
  const market = o.market?.leans ? `Yahoo % rostered: you give ${pcts(o.market.give)}; you get ${pcts(o.market.get)}${o.market.leans === "them" ? " (more appealing to them)" : o.market.leans === "you" ? " (they may be slow to accept)" : ""}` : undefined;
  // Issue #226: who the trade is judged against, on the header.
  const against = o.opponents === "schedule" ? "Against your real opponent each week (league schedule)" : o.opponents === "league_average" ? "Against your league's other teams (average)" : o.opponents === "typical" ? "Against typical opponents (league rosters not read)" : undefined;
  // Matchups in each horizon (a two-week period is one): each-category totals are category wins over them (issue #67).
  const headN = o.weeks_used.length, nearN = o.next_weeks?.weeks_used.length ?? c.nearWeeks;
  // Issue #225: the rest of the regular season from the next week, per week (fantasy playoffs left out).
  const span = o.horizon_span ? `${shortDate(o.horizon_span.start)} - ${shortDate(o.horizon_span.end)}` : "";
  const headLabel = o.horizon === "rest_of_season" ? `per week, ${span || "rest of season"}` : c.each ? matchupsLabel(headN) : weeksLabel(headN);
  // Issue #225: each-category leagues show the rest of the season per week too (the average matchup), not summed over it.
  const headMul = o.horizon === "rest_of_season" ? 1 : headN;
  const nearLabel = c.each ? matchupsLabel(nearN) : weeksLabel(nearN);
  const W = (d: number, n: number) => Math.round(d * n * 100) / 100;
  // Each-category leagues (issue #51): the same fields, in expected categories won.
  const OD = (x: TradeSide) => (c.each ? x.delta_categories ?? 0 : x.delta_points);
  // The user's side counts the stated punt when there is one (issue #120); the other team's never does.
  const D = (x: TradeSide) => (byPunt ? puntSide(x)?.d : undefined) ?? OD(x);
  const B = (x: TradeSide) => (byPunt ? puntSide(x)?.b : undefined) ?? (c.each ? x.before_expected_categories ?? 0 : x.before_week_win_pct);
  const A = (x: TradeSide) => (byPunt ? puntSide(x)?.a : undefined) ?? (c.each ? x.after_expected_categories ?? 0 : x.after_week_win_pct);
  const unit = c.each ? { unit: "categories" as const } : {};
  if (o.mode === "search") {
    const offers = (o.offers ?? []).slice(0, 5).map((x) => ({
      give: x.give, get: x.get, delta_points: D(x.you),
      ...(x.next_weeks ? { next_delta_points: D(x.next_weeks.you) } : {}),
      ...(x.if_out_a_month ? { out_month_delta_points: D(x.if_out_a_month.you) } : {}),
      ...(c.each ? {
        category_wins: W(D(x.you), headMul),
        ...(x.next_weeks ? { next_category_wins: W(D(x.next_weeks.you), nearN) } : {}),
        ...(x.if_out_a_month ? { out_month_category_wins: W(D(x.if_out_a_month.you), headMul) } : {}),
      } : {}),
      ...(OD(x.other_team) < 0 ? { other_delta_points: OD(x.other_team) } : {}),
      ...(byPunt ? { overall_delta_points: OD(x.you), ...(c.each ? { overall_category_wins: W(OD(x.you), headMul) } : {}) } : {}),
    }));
    // Issue #106: a short list says why, in one line; the near-misses (cost them as much or more than they gain you) follow it.
    const per = (d: number) => (c.each ? `${signed2(d)} categories a week` : `${signed(d)} points`);
    if (o.explain && (o.offers ?? []).length < (c.top ?? 5)) notes.push(o.explain.split(/(?<=\.) /).filter((x) => !x.includes("`near_misses`")).join(" "));
    for (const x of (o.near_misses ?? []).filter((n) => !n.reason)) notes.push(`Near-miss, not offered: ${x.give} → ${x.get} (you ${per(D(x.you))}, them ${per(OD(x.other_team))}).`);
    const od = o.out_no_date;
    if (od && offers.some((x) => x.out_month_delta_points !== undefined)) notes.push(`${od.players.join(", ")}: OUT with no return date. Offers assume back ${short(od.back_next_week)}; "out a month" is back ${short(od.out_a_month)}.`);
    const hasNext = offers.some((x) => x.next_delta_points !== undefined);
    // Issue #50: the veto-risk note beside an offer, as a note line. The offers and their order are the engine's.
    const flagged = (o.offers ?? []).slice(0, 5).flatMap((x) => (x.veto_note ? [x.veto_note] : []));
    for (const v of flagged) notes.push(`${v.you_give.name} (${lookOf(v.you_give)}) → ${v.you_get.name} (${lookOf(v.you_get)}) may look lopsided to your league${v.rank_source === "engine" ? ", by this model's player value rank" : ""}.`);
    if (flagged.length) notes.push(reviewLine(flagged[0]!.trade_review, true));
    // Issue #60: a player with few games this season, in a listed offer (include_low_confidence) or held out of the offers.
    for (const x of (o.offers ?? []).slice(0, 5)) for (const l of x.low_confidence ?? []) notes.push(`${l}.`);
    // Issue #215: a Questionable player in a listed offer: the risk, once each.
    for (const l of new Set((o.offers ?? []).slice(0, 5).flatMap((x) => x.risk ?? []))) notes.push(`Risk: ${l}`);
    for (const a of o.assumptions ?? []) if (a.startsWith("Not suggested because the league page lists")) notes.push(a);
    const held = (o.near_misses ?? []).filter((x) => x.reason === "low_confidence");
    for (const x of held) notes.push(`Not offered: ${x.give} → ${x.get} (${x.low_confidence?.[0]?.replace(/^[^:]+: /, "") ?? "few games this season"}).`);
    return {
      kind: "trade", mode: "search", ...unit, header: { format, ...(against ? { against } : {}) }, offers,
      offer_labels: { headline: headLabel, ...(hasNext ? { next: nearLabel } : {}) },
      ...(anyFit ? { punt_basis: { punted: anyFit.punted, ...((o.offers ?? [])[0]?.you.each_punt_fit ? { kept: o.offers![0]!.you.each_punt_fit!.kept } : {}) } } : {}),
      notes,
    };
  }
  const you = o.you!;
  const rule = rosterRuleLine(you, o.other_team);
  const card: TradeCard = {
    kind: "trade", mode: "evaluate", ...unit,
    header: { format, ...(c.give ? { give: c.give } : {}), ...(c.get ? { get: c.get } : {}), ...(rule ? { roster_rule: rule } : {}), ...(against ? { against } : {}), ...(market ? { market } : {}) },
    headline: { label: headLabel, delta_points: D(you), before_pct: B(you), after_pct: A(you), ...(c.each ? { category_wins: W(D(you), headMul), matchups: headN } : {}),
      ...(byPunt && puntSide(you) ? { basis: "punt" as const, overall: { delta_points: OD(you), ...(c.each ? { category_wins: W(OD(you), headMul) } : {}) } } : {}) },
    ...(anyFit ? { punt_basis: { punted: anyFit.punted, ...(you.each_punt_fit ? { kept: you.each_punt_fit.kept } : {}) } } : {}),
    notes,
  };
  const ny = o.next_weeks?.you;
  if (ny) card.next = { label: nearLabel, delta_points: D(ny), before_pct: B(ny), after_pct: A(ny), ...(c.each ? { category_wins: W(D(ny), nearN), matchups: nearN } : {}) };
  const od = o.out_no_date;
  if (od?.if_out_a_month) {
    const a = od.if_out_a_month.you;
    card.out_a_month = { players: od.players, back_next_week: od.back_next_week, return_date: od.out_a_month, delta_points: D(a), before_pct: B(a), after_pct: A(a), ...(c.each ? { category_wins: W(D(a), headMul) } : {}) };
  }
  if (you.punt_fit && !byPunt) card.punt = { punted: you.punt_fit.punted, delta_points: you.punt_fit.delta_points, before_pct: you.punt_fit.before_week_win_pct, after_pct: you.punt_fit.after_week_win_pct };
  if (o.other_team) card.other_team = { delta_points: OD(o.other_team), ...(c.each ? { category_wins: W(OD(o.other_team), headMul) } : {}) };
  // Issue #72: the side left with an open roster spot.
  if (you.roster_rule?.filled) notes.push("Open roster spot: valued as a streaming spot.");
  if (o.other_team?.roster_rule?.filled) notes.push("Their open roster spot: valued as a streaming spot.");
  // Issue #81: who sits once your injured players are back.
  if (you.on_return) notes.push(onReturnLine(you.on_return));
  if (o.il_full?.you?.length) notes.push(ilFullNote(o.il_full.you));
  if (o.veto_note) notes.push(o.veto_note.text);
  for (const l of o.low_confidence ?? []) notes.push(`${l}.`);
  if (you.empty_slots?.length) notes.push(`After the trade nobody on your roster can fill your ${you.empty_slots.join(", ")} slot${you.empty_slots.length === 1 ? "" : "s"}.`);
  if (c.points) {
    if (you.expected_week_points_delta !== undefined) card.expected_points = { you_delta: you.expected_week_points_delta, margin_delta: you.expected_week_points_delta };
  } else if (c.each && you.categories_delta) {
    const skip = byPunt ? new Set(you.each_punt_fit?.punted ?? []) : new Set<string>();
    const d = wholePoints(Object.fromEntries(c.categoryOrder.filter((k) => k in you.categories_delta! && !skip.has(k)).map((k) => [k, you.categories_delta![k]!])), D(you));
    card.categories = c.categoryOrder.filter((k) => k in d).map((k) => ({ name: k, delta_points: d[k]!, tone: toneOfDelta(d[k]!) }));
  } else if (you.categories_delta_points) {
    const d = byPunt && you.punt_fit ? you.punt_fit.categories_delta_points : you.categories_delta_points;
    card.categories = c.categoryOrder.filter((k) => k in d).map((k) => ({ name: k, delta_points: d[k]!, tone: toneOfDelta(d[k]!) }));
  }
  // Issue #218: each category's chance to win before → after, beside its bar.
  if (card.categories && you.categories_pct) card.categories = card.categories.map((x) => (you.categories_pct![x.name] ? { ...x, pct: you.categories_pct![x.name]! } : x));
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

/** The trade card as a self-contained HTML fragment, in the same look as the matchup and team-check cards. */
export function renderTradeCard(card: TradeCard): string {
  const h = card.header;
  // Each-category leagues (issue #51): changes in expected categories won, two decimals.
  const cats = card.unit === "categories";
  // Each-category leagues (issue #67): category wins over the horizon lead; one-win leagues: points of week win chance.
  const pts = (d: number, w?: number) => (cats ? `${signedWins(w ?? d)} category wins` : `${signed(d)} points of win chance`);
  // Issue #218: every number with its unit.
  const sgnU = (d: number, w?: number) => (cats ? `${signedWins(w ?? d)} category wins` : `${signed(d)} points`);
  const lvl = (x: number) => (cats ? x.toFixed(2) : `${x}%`);
  const title = card.mode === "search" ? "Trade offers" : "Trade";
  let html = `<div class="fa-head"><span>${title}</span><span class="fa-pill">${esc(h.format)}</span></div>`;
  if (h.give && h.get) html += `<div class="fa-swap"><span>You give</span><span>${esc(h.give.join(", "))}</span><span>You get</span><span>${esc(h.get.join(", "))}</span></div>`;
  if (h.roster_rule) html += `<div class="fa-rule">${esc(h.roster_rule)}</div>`;
  if (h.against) html += `<div class="fa-rule">${esc(h.against)}</div>`;
  if (h.market) html += `<div class="fa-rule">${esc(h.market)}</div>`;
  if (card.unresolved?.length) html += card.unresolved.map((q) => `<div class="fa-mid">${esc(q)}</div>`).join("");
  else if (card.mode === "evaluate" && card.headline) {
    const hl = card.headline;
    const dw = (x: { delta_points: number; category_wins?: number }) => (cats ? x.category_wins ?? x.delta_points : x.delta_points);
    const side = (label: string, x: { delta_points: number; before_pct: number; after_pct: number; category_wins?: number }) =>
      `<div><div class="fa-mid ${dirClass(dw(x))}">${pts(x.delta_points, x.category_wins)}</div><div class="fa-label">${esc(cap(label))}${cats ? "" : `: ${lvl(x.before_pct)} → ${lvl(x.after_pct)}`}</div></div>`;
    const oa = card.out_a_month;
    const back = oa ? `, ${oa.players.join(", ")} back ${short(oa.back_next_week)}` : "";
    const puntTag = card.punt_basis ? `, your punt (${card.punt_basis.kept !== undefined ? `${card.punt_basis.kept} kept categories` : `no ${card.punt_basis.punted.join(", ")}`})` : "";
    const headText = cats ? `${cap(hl.label)}${back}${puntTag}` : `Week win chance${puntTag}, ${hl.label}${back}: ${lvl(hl.before_pct)} → ${lvl(hl.after_pct)}`;
    // Each-category leagues: the next matchups go on the line under the headline (issue #67), beside the levels a week.
    const besides = [...(oa ? [side(`${hl.label}, out a month (back ${short(oa.return_date)})`, oa)] : []), ...(card.next && !cats ? [side(card.next.label, card.next)] : []), ...(card.punt ? [side(`your stated punt (${card.punt.punted.join(", ")})`, card.punt)] : []),
      ...(hl.overall ? [`<div><div class="fa-mid ${dirClass(dw(hl.overall))}">${pts(hl.overall.delta_points, hl.overall.category_wins)}</div><div class="fa-label">Overall, every category</div></div>`] : [])];
    html += `<div class="fa-hl"><div><div class="fa-big ${dirClass(dw(hl))}">${pts(hl.delta_points, hl.category_wins)}</div><div class="fa-label">${esc(headText)}</div></div>` +
      (besides.length ? `<div class="fa-besides">${besides.join("")}</div>` : "") + `</div>`;
    const sub: string[] = [];
    if (cats) sub.push(`<span>${lvl(hl.before_pct)} → ${lvl(hl.after_pct)} categories a week</span>`);
    if (cats && card.next) sub.push(`<span>${esc(cap(card.next.label))} <b class="${dirClass(dw(card.next))}">${sgnU(card.next.delta_points, card.next.category_wins)}</b></span>`);
    if (card.other_team) sub.push(`<span>Other team <b>${sgnU(card.other_team.delta_points, card.other_team.category_wins)}</b></span>`);
    html += `<div class="fa-sub">${sub.join("")}</div>`;
    const shown = (card.categories ?? []).filter((c) => Math.round(c.delta_points) !== 0);
    if (shown.length) {
      const scale = Math.max(5, ...shown.map((c) => Math.abs(c.delta_points)));
      html += `<div class="fa-rowlabel">${shown.some((c) => c.pct) ? "Chance to win each category, before → after" : "Change in each category's win chance"}, ${esc(cats ? hl.label.replace(/ \(.*\)$/, "") : hl.label)}</div><div class="fa-rows">${shown.map((c) => {
        const w = Math.min(50, (Math.abs(c.delta_points) / scale) * 50);
        const pos = c.delta_points >= 0 ? `left:50%` : `right:50%`;
        return `<span>${esc(c.name)}</span><div class="fa-div"><div class="fa-fill fa-${c.tone}" style="${pos};width:${w.toFixed(1)}%"></div></div><span class="fa-pct ${dirClass(c.delta_points)}">${c.pct ? `${c.pct[0]}% → ${c.pct[1]}%` : signedPct(c.delta_points)}</span>`;
      }).join("")}</div>`;
    } else if (card.expected_points) {
      const e = card.expected_points;
      html += `<div class="fa-points"><div>Expected week points<span class="${dirClass(e.you_delta)}">${signed(e.you_delta)} fantasy points</span></div><div>Margin vs typical teams<span class="${dirClass(e.margin_delta)}">${signed(e.margin_delta)} fantasy points</span></div></div>`;
    }
  } else if (card.offers) {
    const l = card.offer_labels!;
    html += `<div class="fa-sub"></div>`;
    html += card.offers.length
      ? `<div class="fa-rowlabel">${cats ? "Category wins added" : "Change in your week win chance (points of win chance)"}${card.punt_basis ? ` over your kept categories (punting ${esc(card.punt_basis.punted.join(", "))})` : ""}</div><div class="fa-offers" style="grid-template-columns:1fr auto${l.next ? " auto" : ""}"><span class="fa-oh">You give → you get</span><span class="fa-oh fa-num">${esc(cap(l.headline))}</span>${l.next ? `<span class="fa-oh fa-num">${esc(cap(l.next))}</span>` : ""}${card.offers.map((x) =>
        `<span>${esc(x.give)} → ${esc(x.get)}${x.out_month_delta_points !== undefined ? `<span class="fa-label"> · out a month ${sgnU(x.out_month_delta_points, x.out_month_category_wins)}</span>` : ""}${x.overall_delta_points !== undefined ? `<span class="fa-label"> · overall ${sgnU(x.overall_delta_points, x.overall_category_wins)}</span>` : ""}${x.other_delta_points !== undefined ? `<span class="fa-label"> · costs them ${cats ? `${signed2(x.other_delta_points)} categories a week` : `${signed(x.other_delta_points)} points`}</span>` : ""}</span><span class="fa-num ${dirClass(x.delta_points)}">${sgnU(x.delta_points, x.category_wins)}</span>${l.next ? `<span class="fa-num ${dirClass(x.next_delta_points ?? 0)}">${x.next_delta_points === undefined ? "–" : sgnU(x.next_delta_points, x.next_category_wins)}</span>` : ""}`).join("")}</div>`
      : `<div class="fa-label">No swap found that clearly helps you and is fair to them.</div>`;
  }
  const notes = card.notes.length ? `<ul class="fa-notes">${card.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : "";
  return `<div class="fa-card"><style>${CSS.trim()}${TEAM_CSS}${TRADE_CSS}</style>${html}${notes}</div>`;
}
