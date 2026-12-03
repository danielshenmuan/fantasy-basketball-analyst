import { addDays, gameWeights } from "./availability";
import type { LiveScore } from "./banked";
import type { DailyOutput } from "./daily";
import type { SideResult } from "./sideutil";
import type { Snapshot } from "./snapshot";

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
  footer: { simulations: number; method: string; checked: string };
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
    for (const g of gameWeights(c.snapshot, r.entry.team, start, c.gamesFor(r.entry.team), r.av).games)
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
    footer: {
      simulations: o.weeks,
      method: o.games_source === "schedule" ? "season rates plus the NBA schedule" : "season rates plus an average week of games",
      checked: c.asOf,
    },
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

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const short = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
const num = (x: number) => (Number.isInteger(x) ? String(x) : x.toFixed(1));

/** Scoped styles. Host variables first (Claude's inline visuals), then plain fallbacks for light and dark. No gradients, no shadows. */
const CSS = `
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
.fa-card .fa-foot{margin-top:16px;font-size:12px;color:var(--fa-muted)}
`;

/** The card as a self-contained HTML fragment (one root element with scoped styles; no script, no external files). */
export function renderMatchupCard(card: MatchupCard): string {
  const h = card.header;
  const period = h.period_start && h.period_end ? `${short(h.period_start)} to ${short(h.period_end)}` : "this week";
  const title = [h.week_label ? esc(h.week_label) : period, `vs ${esc(h.opponent)}`].join(" · ");
  const pill = `<span class="fa-pill" title="live score">live score: ${esc(h.live_score)}</span>`;
  const sub: string[] = [];
  if (card.likely_final) sub.push(`<span>Likely final <b>${esc(card.likely_final.score)}</b> (${card.likely_final.pct}% of simulated weeks)</span>`);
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
    ? `<div class="fa-days" style="grid-template-columns:repeat(${Math.min(card.days.length, 7)},minmax(0,1fr))">${card.days.map((d) =>
      `<div class="fa-day fa-${d.state}"><small>${d.weekday} ${Number(d.date.slice(8, 10))}</small>${d.state === "done" ? "done" : `${d.you} / ${d.opponent ?? "–"}`}</div>`).join("")}</div>`
    : "";
  const f = card.footer;
  return `<div class="fa-card"><style>${CSS.trim()}</style>` +
    `<div class="fa-head"><span>${title}</span>${pill}</div>` +
    `<div class="fa-big">${card.headline.win_pct}%</div><div class="fa-label">${esc(card.headline.label[0]!.toUpperCase() + card.headline.label.slice(1))}</div>` +
    `<div class="fa-sub">${sub.join("")}</div>${body}${days}` +
    `<div class="fa-foot">Games per day: you / them. ${f.simulations.toLocaleString("en-US")} simulated weeks from ${esc(f.method)}. Checked ${short(f.checked)}.</div></div>`;
}
