import { doubtfulSkipNote } from "./pool";
import { CSS, TBD_NOTE, TEAM_CSS, cap, esc, signed2, matchupsLabel, num, signed, signedPct, signedWins, wholePoints } from "./card";
import { roleText, statusHtml } from "./card-picks";
import type { WaiverOutput } from "./analyze";
import { decidedLines, liveGaps, type CategoryStatus, type DecidedLine } from "./catstatus";
import type { RoleChange } from "./recent";
import type { ForecastLabel } from "./forecast";

/** ANA-273: the forecast buckets in words. */
export const FORECAST_TEXT: Record<ForecastLabel, string> = { won: "Won", lost: "Lost", likely_win: "Strong hold", close: "Up in the air", likely_loss: "Likely loss" };

/**
 * The waiver card: exactly the numbers the inline visual shows, all taken from the waiver output (nothing recomputed). A ranked
 * list of the engine's top pickups in its own order, each with the change in the user's week win chance over the horizon the
 * waiver output uses, the added player's games this period and the one or two categories the move changes most.
 */
export interface WaiverCard {
  kind: "waiver";
  /**
   * "categories" in each-category leagues (issue #51): each row's `delta_points` is then the change in expected categories won a
   * week, `category_wins` that change over the horizon's `matchups` (issue #67), and the baseline is `baseline.expected_categories`.
   * Absent: points of week win chance. Row categories are always whole points of that category's win chance.
   */
  unit?: "categories";
  /** Each-category leagues: matchups in the horizon (a two-week period is one). */
  matchups?: number;
  header: {
    /** The team's name as the league shows it; "Your team" when none was given. */
    team: string;
    /** "9 categories", the count of a custom list, or "points", with ", daily lineups" when scored day by day. */
    format: string;
    /** What the numbers cover: "this week", "this matchup period", "next 2 weeks", "next 2 matchup periods". */
    horizon: string;
  };
  /** The week win chance as the roster stands, and with the user's stated punt counted as lost (only when one was stated). */
  baseline: { /** Issue #68, live waiver: this matchup now (expected categories won, or week win chance in percent). */ this_matchup?: number; /** Issue #217: this week's opponent, and the same number with the top move. */ opponent?: string; this_matchup_after?: number; week_win_pct: number; punt?: { punted: string[]; week_win_pct: number }; /** Issue #98, each-category leagues with a stated punt: expected categories won a week over the kept categories. */ each_punt?: { punted: string[]; kept: number; expected_categories: number }; /** Each-category leagues: expected categories won a week as the roster stands. */ expected_categories?: number };
  /** The engine's moves in its order, at most six. */
  rows: {
    add: string;
    /** null: an open roster spot, nobody dropped. */
    drop: string | null;
    /** Change in week win chance, percentage points, against the roster as it stands. */
    delta_points: number;
    /** Each-category leagues (issue #67): category wins added over the horizon. */
    category_wins?: number;
    /** Only with a stated punt: the same change with the punted categories counted as lost. */
    punt_delta_points?: number;
    /** Each-category leagues with a stated punt (issue #98): the change in expected categories won a week over the kept categories. */
    punt_categories?: { delta: number; kept: number };
    /** The added player's games in the first period of the horizon. Absent when the data has no schedule. */
    games?: number;
    /** Category leagues: the one or two categories this move changes most, whole points of win chance (punted ones left out when a punt was stated). */
    categories?: { name: string; delta_points: number; /** Issue #218: the category's chance to win before → after, whole percent. */ pct?: [number, number] }[];
    /** Points leagues: change in expected week points. */
    expected_points_delta?: number;
    /** The added player's minutes moved lately by a measured amount (issue #45). */
    role_change?: RoleChange;
    /**
     * Issue #68, live waiver: this matchup on the live model (the streaming plan's number for the same move): the change in
     * category wins (each-category), points of week win chance (one win) or expected points (points), and his games left.
     */
    /** Issue #215: the added player is listed Questionable: the risk, in one line. */
    risk?: string;
    /** Issue #217, live waiver: the row's own number covers the weeks after this matchup (`delta_points` is then this week's). */
    later?: number;
    /** Issue #218, live waiver: the categories this move changes most this week, win chance before → after (whole percent). */
    this_week_categories?: { name: string; before: number; after: number }[];
    /**
     * Issue #222, live waiver: the move has no number for this week, and why, in words ("No game left this week"). `delta_points`
     * is then 0 and not shown; the weeks after this matchup are on the `later` line only.
     */
    this_week_none?: string;
    /** Issue #216: punted categories this move makes winnable this week (up 2 points or more). */
    punt_helps?: string[];
    this_matchup?: { delta: number; games: number; /** Issue #219: his games placed in a counted slot, and the days he sits because the lineup is full. */ counted: number; full_days: string[] };
    /** ANA-274, live waiver: when to make the move ("Do after tonight's games"). */
    when?: string;
    /** ANA-274: the dropped player's games left this week, and what dropping him today instead costs (games given up, the change). */
    drop_games?: number;
    if_today?: { games_lost: number; delta: number };
    /** ANA-273: the drop the weeks after this matchup would use instead (the row's drop is this week's best). */
    horizon_drop?: string | null;
    /** ANA-273: categories this move lowers this week by 2 points or more (its price). */
    costs?: string[];
  }[];
  /** ANA-273, live waiver in category leagues: each category's forecast this matchup and its streaming priority, in league order. */
  forecast?: { category: string; forecast: string; priority: "high" | "medium" | "low"; win_pct: number }[];
  /** ANA-273: more categories to flip to win most of them. */
  flips_needed?: number;
  /** ANA-273, live waiver: the first move and the follow-ups, with the result after each step. */
  plan?: { steps: { add: string; drop: string | null; when: string; after: number; delta: number }[]; before: number; after: number; two_spots?: { after: number; adds_used: number } };
  /** Issues #216-#218: the live waiver: rows are this week's matchup; `later` covers `later_label` ("next week"). */
  live?: true;
  later_label?: string;
  /** A points league: a live row's number is then the change in expected points this week. */
  points?: true;
  /** Issue #68, live waiver: what the rows' own number covers ("next matchup", "next 2 matchups"); absent: `matchupsLabel(matchups)`. */
  matchups_label?: string;
  /** With this matchup's category status and a one-period horizon (issue #47): categories no pickup changes, listed once. */
  decided?: DecidedLine[];
  /** The same: the gap now in each category still in play or swing. */
  live_gaps?: { category: string; gap: number; status: "in_play" | "swing" }[];
  /** "games this week" or "games this period" (a period longer than a week). */
  games_label: string;
  /** Moves the engine ranked below the ones shown. */
  more: number;
  /** One line: candidates left out because their best move adds nothing to the win chance, or would empty a required slot. */
  left_out?: string;
  /** When no move helps: the plain sentence the card shows instead of a list. */
  none?: string;
  /**
   * Issue #82: more active players than roster spots. Leads the card: the line, the drops cheapest first (category wins over the
   * horizon, or points of week win chance) and who the moves assume dropped.
   */
  forced?: { line: string; options: { name: string; delta: number }[]; dropped: string[] };
  /** Only warnings that change what a number means. */
  notes: string[];
}

/** What `buildWaiverCard` needs besides the waiver output: labels and the games of each add, no number recomputed. */
export interface WaiverCardContext {
  categoryOrder: string[];
  points: boolean;
  daily: boolean;
  /** Each-category league (issue #51). */
  each?: boolean;
  teamName?: string;
  /** Length in weeks of each entry of the horizon (1 for an ordinary week, 2 for a two-week matchup period). */
  periodWeeks: number[];
  /** Players left out (names not found or ambiguous), as plain sentences. */
  leftOut?: string[];
  /** This matchup's category status (issue #47): used only when the horizon is this one period. */
  status?: CategoryStatus[];
  /**
   * Issue #68: the request carried this matchup's live score (`matchup.so_far`). The waiver numbers are a fresh period (they do not
   * start from it), so the card says so and shows no live gaps (the "Close" line).
   */
  liveScore?: boolean;
  /**
   * Issue #68: the live waiver. Each row also shows this matchup's number (`this_matchup`, the streaming plan's), and the row's
   * own number covers the weeks after this matchup.
   */
  live?: boolean;
  /** Each-category league with a stated punt (issue #73). */
  eachPunt?: string[];
}
/** Issue #219: every add listed sits this matchup, because your lineup is already full on each day he plays. */
export const lineupFullLine = (days: string[]) =>
  `Your lineup is full${days.length ? ` on ${days.map(weekday).join(", ")}` : ""}, so none of these adds would be counted this matchup: this matchup's change comes from the drop alone.`;
const weekday = (d: string) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(`${d}T12:00:00Z`).getUTCDay()]!;
/** Issue #68. */
export const NO_ADDS_LEFT = "No adds left: no pickup can be made this matchup.";
export const FRESH_PERIOD = "Fresh period, live score not used.";

const MAX_ROWS = 6;

export function horizonLabel(periodWeeks: number[]): string {
  const long = periodWeeks.some((w) => w !== 1);
  if (periodWeeks.length <= 1) return long ? "this matchup period" : "this week";
  return `next ${periodWeeks.length} ${long ? "matchup periods" : "weeks"}`;
}

/** The one or two categories a move changes most, in whole points: the largest by size; the second only when it is 2 points or more (issue #65). */
function topCategories(d: Record<string, number>, order: string[], skip: string[] = [], second = 2): { name: string; delta_points: number }[] {
  const list = order.filter((k) => k in d && !skip.includes(k) && Math.round(d[k]!) !== 0).map((k) => ({ name: k, delta_points: Math.round(d[k]!) }));
  list.sort((a, b) => Math.abs(b.delta_points) - Math.abs(a.delta_points));
  return list.slice(0, 2).filter((c, i) => i === 0 || Math.abs(c.delta_points) >= second);
}

/** Issue #218: each listed category with its chance to win before → after, when the engine gave it. */
const withPct = (cats: { name: string; delta_points: number }[], pct?: Record<string, [number, number]>) => cats.map((x) => (pct?.[x.name] ? { ...x, pct: pct[x.name]! } : x));

/** Issue #68, live waiver: the weeks after this matchup. */
export function afterLabel(periodWeeks: number[]): string {
  const long = periodWeeks.some((w) => w !== 1);
  if (periodWeeks.length <= 1) return long ? "next matchup period" : "next week";
  return `next ${periodWeeks.length} ${long ? "matchup periods" : "weeks"}`;
}

/** Issue #222: why a live row has no number for this week, in words. */
const NONE_TEXT: Record<"no_game_left" | "time_limit" | "not_scored", string> = {
  no_game_left: "No game left this week",
  time_limit: "This week not worked out (time limit)",
  not_scored: "This week not worked out",
};

/** Issue #219: his games left this matchup, and how many of them count (the rest sit because the lineup is full). */
function tmGames(t: { games: number; counted: number; full_days: string[] }): string {
  const g = `${t.games} game${t.games === 1 ? "" : "s"} left`;
  if (t.counted === t.games) return g;
  return `${g}, ${t.counted} counted (lineup full ${t.full_days.map(weekday).join(", ")})`;
}

export function buildWaiverCard(o: WaiverOutput, c: WaiverCardContext): WaiverCard {
  const live = Boolean(c.live && o.this_matchup_baseline);
  const horizon = live ? afterLabel(c.periodWeeks) : horizonLabel(c.periodWeeks);
  // The decided categories are this matchup's: they apply only when the horizon is this one period.
  const status = c.periodWeeks.length === 1 && !live ? c.status : undefined;
  const punted = o.punt_fit?.punted;
  const decidedCats = (status ?? []).filter((x) => x.status === "decided").map((x) => x.category);
  const notes = [...(c.leftOut ?? [])];
  if (c.liveScore) notes.unshift(FRESH_PERIOD);
  // Issue #68: with no add left, no move is listed for this matchup.
  const noAdds = o.best_use_of_adds?.adds_left === 0;
  const each = Boolean(c.each && o.baseline_expected_categories !== undefined);
  if (each && c.eachPunt?.length) notes.push(`Punting ${c.eachPunt.join(", ")}: moves are ranked on every category; "with your stated punt" counts the ${o.each_punt_fit?.kept ?? "kept"} kept categories only.`);
  if (o.schedule_incomplete) notes.push(TBD_NOTE);
  if (o.doubtful_skipped?.length) notes.push(doubtfulSkipNote(o.doubtful_skipped));
  notes.push(...(o.partial ?? []));
  const n = c.periodWeeks.length || 1;
  const puntSet = new Set([...(punted ?? []), ...(c.eachPunt ?? [])]);
  const tmDelta = (t: NonNullable<WaiverOutput["moves"][number]["this_matchup"]>) => (each ? t.delta_categories ?? 0 : c.points ? t.expected_points_delta ?? 0 : t.delta_points);
  const rows: WaiverCard["rows"] = (noAdds ? [] : o.moves).slice(0, MAX_ROWS).map((m): WaiverCard["rows"][number] => ({
    add: m.add, drop: m.drop, delta_points: each ? m.delta_categories ?? 0 : m.delta_points,
    ...(each ? { category_wins: Math.round((m.delta_categories ?? 0) * n * 100) / 100 } : {}),
    ...(m.punt_fit ? { punt_delta_points: m.punt_fit.delta_points } : {}),
    ...(each && m.each_punt_fit ? { punt_categories: { delta: m.each_punt_fit.delta_categories, kept: m.each_punt_fit.kept } } : {}),
    ...(o.games_source === "schedule" && m.add_games !== undefined ? { games: m.add_games } : {}),
    ...(c.points
      ? (m.expected_week_points_delta !== undefined ? { expected_points_delta: m.expected_week_points_delta } : {})
      : each && m.categories_delta ? { categories: withPct(topCategories(wholePoints(m.categories_delta, m.delta_categories), c.categoryOrder, decidedCats), m.categories_pct) }
      : m.categories_delta_points ? { categories: withPct(topCategories(m.categories_delta_points, c.categoryOrder, [...(punted ?? []), ...decidedCats]), m.categories_pct) } : {}),
    ...(m.add_basis?.role_change ? { role_change: m.add_basis.role_change } : {}),
    ...(m.risk ? { risk: m.risk } : {}),
    ...(live && m.this_matchup ? { this_matchup: { delta: tmDelta(m.this_matchup), games: m.this_matchup.games, counted: m.this_matchup.counted_games, full_days: m.this_matchup.full_days } } : {}),
    ...(live && m.this_matchup?.timing ? { when: m.this_matchup.timing.text } : {}),
    ...(live && m.this_matchup?.drop_games_left ? { drop_games: m.this_matchup.drop_games_left.length } : {}),
    ...(live && m.this_matchup?.timing?.if_today && m.this_matchup.timing.games_kept > 0
      ? { if_today: { games_lost: m.this_matchup.timing.games_kept, delta: each ? m.this_matchup.timing.if_today.delta_categories ?? 0 : m.this_matchup.timing.if_today.delta_points } } : {}),
    ...(live && m.horizon_drop !== undefined ? { horizon_drop: m.horizon_drop } : {}),
    ...(live && m.trade_offs?.costs.length ? { costs: m.trade_offs.costs } : {}),
  })).map((r, i) => {
    // Issues #216-#218, live waiver: the row is this week's matchup. Its number is this week's change, its categories this week's win
    // chances before → after, and the weeks after this matchup move to one labelled line (`later`).
    const t = live ? o.moves[i]!.this_matchup : undefined;
    if (!live) return r;
    if (!t) {
      // Issue #222: no number for this week. The row's own number covers the weeks after this matchup, so it never stands under
      // this week's heading: it moves to the labelled `later` line and the row says why this week has none.
      const { categories: _c, category_wins: _w, games: _g, ...rest } = r;
      return { ...rest, delta_points: 0, later: each ? r.category_wins ?? r.delta_points : r.delta_points, this_week_none: NONE_TEXT[o.moves[i]!.this_matchup_none ?? "not_scored"] };
    }
    const pct = t.categories_pct ?? {};
    const moved = c.categoryOrder.filter((k) => pct[k] && Math.abs(pct[k]![1] - pct[k]![0]) >= 2)
      .sort((a, b) => Math.abs(pct[b]![1] - pct[b]![0]) - Math.abs(pct[a]![1] - pct[a]![0]));
    const { categories: _c, category_wins: _w, games: _g, ...rest } = r;
    const helps = moved.filter((k) => puntSet.has(k) && pct[k]![1] > pct[k]![0]);
    return {
      ...rest, delta_points: tmDelta(t), later: each ? r.category_wins ?? r.delta_points : r.delta_points,
      ...(moved.length ? { this_week_categories: moved.slice(0, 2).map((k) => ({ name: k, before: pct[k]![0], after: pct[k]![1] })) } : {}),
      ...(helps.length ? { punt_helps: helps } : {}),
    };
  });
  // Issue #219: no add is counted this matchup (the lineup is full on every day they play): say so once, instead of a list of
  // the same numbers that come from the drop alone.
  const full = live && rows.length > 0 && rows.every((r) => r.this_matchup && r.this_matchup.counted === 0);
  if (full) {
    const fullDays = [...new Set(rows.flatMap((r) => r.this_matchup!.full_days))].sort();
    notes.unshift(lineupFullLine(fullDays));
  }
  // Issue #68: the waiver numbers never start from the live score, so the live gaps are not shown beside them.
  const decided = decidedLines(status), gaps: ReturnType<typeof liveGaps> = [];
  const noGain = o.not_ranked.filter((u) => u.reason === "no-gain-from-add").length;
  const slot = o.not_ranked.filter((u) => u.reason === "breaks-slot").length;
  const parts: string[] = [];
  if (noGain) parts.push(`${noGain} other${noGain === 1 ? "" : "s"} add${noGain === 1 ? "s" : ""} nothing.`);
  if (slot) parts.push(`${slot} other${slot === 1 ? "" : "s"} leave${slot === 1 ? "s" : ""} a slot empty.`);
  const tmBase = live ? (each ? o.this_matchup_baseline!.expected_categories ?? 0 : o.this_matchup_baseline!.week_win_pct) : 0;
  const f = o.forced_drop;
  const forced = f ? { line: f.line, dropped: f.dropped, options: f.options.map((x) => ({ name: x.drop, delta: each ? Math.round((x.delta_categories ?? 0) * n * 100) / 100 : x.delta_points })) } : undefined;
  return {
    kind: "waiver", ...(each ? { unit: "categories" as const, matchups: n } : {}), ...(forced ? { forced } : {}), ...(live ? { matchups_label: n <= 1 ? "next matchup" : `next ${n} matchups` } : {}),
    header: { team: c.teamName ?? "Your team", format: `${c.points ? "points" : `${c.categoryOrder.length} categories`}${c.daily ? ", daily lineups" : ""}`, horizon: live ? `this week${o.this_matchup_baseline!.opponent ? ` vs ${o.this_matchup_baseline!.opponent}` : ""}` : horizon },
    baseline: { ...(live ? { this_matchup: tmBase, ...(o.this_matchup_baseline!.opponent ? { opponent: o.this_matchup_baseline!.opponent } : {}), ...(rows[0]?.this_matchup && !c.points ? { this_matchup_after: each ? Math.round((tmBase + rows[0].delta_points) * 100) / 100 : o.moves[0]!.this_matchup!.week_win_pct } : {}) } : {}), week_win_pct: o.baseline_week_win_pct, ...(o.punt_fit ? { punt: { punted: o.punt_fit.punted, week_win_pct: o.punt_fit.baseline_week_win_pct } } : {}), ...(each && o.each_punt_fit ? { each_punt: { punted: o.each_punt_fit.punted, kept: o.each_punt_fit.kept, expected_categories: o.each_punt_fit.baseline_expected_categories } } : {}), ...(each ? { expected_categories: o.baseline_expected_categories! } : {}) },
    rows,
    games_label: (c.periodWeeks[0] ?? 1) !== 1 ? (live ? "games next period" : "games this period") : live ? "games next week" : "games this week",
    more: noAdds ? 0 : Math.max(0, o.moves.length - rows.length) + o.not_ranked.filter((u) => u.reason === "below-top").length,
    ...(parts.length && !noAdds ? { left_out: parts.join(" ") } : {}),
    ...(decided.length ? { decided } : {}), ...(gaps.length ? { live_gaps: gaps } : {}),
    ...(noAdds ? { none: NO_ADDS_LEFT } : rows.length === 0 ? { none: `No pickup raises your ${each ? "expected categories won" : "win chance"} ${live ? "this week" : horizon === "this week" || horizon === "this matchup period" ? horizon : `over the ${horizon}`}.` } : {}),
    ...(live ? { live: true as const, later_label: horizon } : {}), ...(c.points ? { points: true as const } : {}),
    ...(live && o.forecast ? { forecast: o.forecast.categories.map((x) => ({ category: x.category, forecast: FORECAST_TEXT[x.forecast], priority: x.priority, win_pct: x.win_pct })), flips_needed: o.forecast.flips_needed } : {}),
    ...(live && o.streaming_plan && !noAdds ? { plan: planCard(o.streaming_plan, each) } : {}),
    notes,
  };
}

/** ANA-273: the streaming plan for the card, in expected categories won (each-category) or week win chance. */
function planCard(p: NonNullable<WaiverOutput["streaming_plan"]>, each: boolean): NonNullable<WaiverCard["plan"]> {
  const v = (x: { week_win_pct: number; expected_categories?: number }) => (each ? x.expected_categories ?? 0 : x.week_win_pct);
  return {
    steps: p.steps.map((x) => ({ add: x.add, drop: x.drop, when: x.when, after: v(x), delta: each ? x.delta_categories ?? 0 : x.delta_points })),
    before: v(p.before), after: v(p.after),
    ...(p.two_spots ? { two_spots: { after: v(p.two_spots), adds_used: p.two_spots.adds_used } } : {}),
  };
}

/** Styles the waiver card adds to the shared card styles: one block per pickup. */
const WAIVER_CSS = `
.fa-card .fa-wlist{border-top:1px solid var(--fa-line);padding-top:4px}
.fa-card .fa-wrow{padding:10px 0;border-bottom:1px solid var(--fa-line)}
.fa-card .fa-wrow:last-child{border-bottom:0}
.fa-card .fa-wtop{display:flex;justify-content:space-between;align-items:baseline;gap:12px;font-size:14px;margin-bottom:6px}
.fa-card .fa-wname{min-width:0}
.fa-card .fa-wname small{color:var(--fa-muted);font-size:12px;margin-right:6px;font-variant-numeric:tabular-nums}
.fa-card .fa-wdrop{color:var(--fa-muted)}
.fa-card .fa-wnum{font-variant-numeric:tabular-nums;font-weight:500;white-space:nowrap}
.fa-card .fa-wmeta{font-size:12px;color:var(--fa-muted);margin-top:6px;display:flex;gap:4px 14px;flex-wrap:wrap}
.fa-card .fa-wmeta b{font-weight:500;color:var(--fa-text)}
.fa-card .fa-up,.fa-card .fa-wmeta b.fa-up{color:var(--fa-win)}.fa-card .fa-down,.fa-card .fa-wmeta b.fa-down{color:var(--fa-loss)}
.fa-card .fa-wnone{font-size:16px;font-weight:500;border-top:1px solid var(--fa-line);padding-top:14px}
.fa-card .fa-wline{font-size:12px;color:var(--fa-muted);margin-top:10px}
.fa-card .fa-wforce{font-size:14px;margin:8px 0 10px;padding:10px 12px;border:1px solid var(--fa-loss);border-radius:8px}
.fa-card .fa-wforce b{font-weight:500}
.fa-card .fa-wfc{width:100%;border-collapse:collapse;font-size:13px;margin:4px 0 8px}
.fa-card .fa-wfc th{text-align:left;font-weight:500;color:var(--fa-muted);font-size:12px;padding:4px 0;border-bottom:1px solid var(--fa-line)}
.fa-card .fa-wfc td{padding:4px 0;border-bottom:1px solid var(--fa-line)}
.fa-card .fa-wfc small{color:var(--fa-muted)}
.fa-card .fa-p-high{color:var(--fa-win);font-weight:500}
.fa-card .fa-wplan{font-size:13px;margin:4px 0 0 18px;padding:0}
.fa-card .fa-wplan small{color:var(--fa-muted);margin:0 6px}
`;

const STATUS_CSS = `
.fa-card .fa-role{color:var(--fa-loss)}
.fa-card .fa-risk{color:var(--fa-loss)}
.fa-card .fa-cstat{font-size:12px;color:var(--fa-muted);margin-top:12px;border-top:1px solid var(--fa-line);padding-top:10px;line-height:1.5}
.fa-card .fa-cstat b{font-weight:500;color:var(--fa-text)}
`;

const dir = (d: number) => (d > 0 ? "fa-up" : d < 0 ? "fa-down" : "");

/** Issues #216-#218: the live waiver card, this week's matchup: every number with its unit. */
function renderLive(card: WaiverCard, head: string): string {
  const b = card.baseline, cats = card.unit === "categories";
  const unitOf = (x: number) => (cats ? `${signed2(x)} categories` : card.points ? `${signed(x)} points` : `${signed(x)} points of win chance`);
  const level = (x: number) => (cats ? `${x.toFixed(2)} expected categories won` : `${x}% chance to win the week`);
  let html = head + `<div class="fa-sub"><span>This week${b.opponent ? ` vs ${esc(b.opponent)}` : ""}: <b>${esc(level(b.this_matchup ?? 0))}</b>` +
    (b.this_matchup_after !== undefined ? ` → <b>${esc(cats ? b.this_matchup_after.toFixed(2) : `${b.this_matchup_after}%`)}</b> with the top move` : "") + `</span></div>`;
  if (card.forecast?.length) html += forecastHtml(card.forecast, card.flips_needed);
  if (card.none) html += `<div class="fa-wnone">${esc(card.none)}</div>`;
  else {
    const scale = Math.max(...card.rows.map((r) => Math.abs(r.delta_points)), cats ? 0.01 : 1);
    html += `<div class="fa-rowlabel">${cats ? "Change in expected categories won this week" : card.points ? "Change in expected points this week" : "Change in your chance to win this week (points of win chance)"}</div><div class="fa-wlist">` + card.rows.map((r, i) => {
      const w = Math.min(100, (Math.max(0, r.delta_points) / scale) * 100);
      const meta: string[] = [];
      if (r.this_week_categories?.length) meta.push(`<span>${r.this_week_categories.map((c) => `${esc(c.name)} <b class="${dir(c.after - c.before)}">${c.before}% → ${c.after}%</b>`).join(", ")} <small>chance to win</small></span>`);
      if (r.this_matchup) meta.push(`<span>${tmGames(r.this_matchup)}</span>`);
      if (r.when && r.drop !== null) meta.push(`<span><b>${esc(r.when)}</b>${r.drop_games !== undefined ? ` (${esc(r.drop)} has ${r.drop_games} game${r.drop_games === 1 ? "" : "s"} left)` : ""}</span>`);
      if (r.if_today) meta.push(`<span>Dropping ${esc(r.drop ?? "")} today gives up ${r.if_today.games_lost} game${r.if_today.games_lost === 1 ? "" : "s"}: <b class="${dir(r.if_today.delta)}">${esc(unitOf(r.if_today.delta))}</b></span>`);
      if (r.costs?.length) meta.push(`<span>Costs ${esc(r.costs.join(", "))}</span>`);
      if (r.horizon_drop !== undefined) meta.push(`<span>For later weeks the weaker drop is ${r.horizon_drop === null ? "an open spot" : esc(r.horizon_drop)}</span>`);
      if (r.punt_helps?.length) meta.push(`<span>Helps ${esc(r.punt_helps.join(", "))} this week (you usually punt ${r.punt_helps.length === 1 ? "it" : "them"})</span>`);
      if (r.later !== undefined) meta.push(`<span>${esc(cap(card.later_label ?? "later"))}: <b class="${dir(r.later)}">${cats ? `${signedWins(r.later)} categories` : `${signed(r.later)} points of win chance`}</b></span>`);
      if (r.role_change) meta.push(`<span class="fa-role">${esc(roleText(r.role_change))}</span>`);
      if (r.risk) meta.push(`<span class="fa-risk">Risk: ${esc(r.risk)}</span>`);
      return `<div class="fa-wrow"><div class="fa-wtop"><span class="fa-wname"><small>${i + 1}</small>Add ${esc(r.add)} <span class="fa-wdrop">→ ${r.drop === null ? "open roster spot" : `drop ${esc(r.drop)}`}</span></span>` +
        (r.this_week_none !== undefined ? `<span class="fa-wnum">${esc(r.this_week_none)}</span></div>` : `<span class="fa-wnum ${dir(r.delta_points)}">${unitOf(r.delta_points)}</span></div>`) +
        `<div class="fa-track"><div class="fa-fill fa-win" style="width:${w.toFixed(1)}%"></div></div>` +
        (meta.length ? `<div class="fa-wmeta">${meta.join("")}</div>` : "") + `</div>`;
    }).join("") + `</div>`;
    if (card.more) html += `<div class="fa-wline">${card.more} more pickup${card.more === 1 ? "" : "s"} ranked below these.</div>`;
    if (card.plan) html += planHtml(card.plan, unitOf, level);
  }
  if (card.left_out) html += `<div class="fa-wline">${esc(card.left_out)}</div>`;
  html += statusHtml(card);
  const notes = card.notes.length ? `<ul class="fa-notes">${card.notes.map((n) => `<li>${esc(cap(n))}</li>`).join("")}</ul>` : "";
  return `<div class="fa-card"><style>${CSS.trim()}${TEAM_CSS}${WAIVER_CSS}${STATUS_CSS}</style>${html}${notes}</div>`;
}

const PRIORITY_TEXT = { high: "High", medium: "Medium", low: "Low" } as const;

/** ANA-273: the forecast table: Category / Forecast / Streaming priority. */
function forecastHtml(rows: NonNullable<WaiverCard["forecast"]>, flips?: number): string {
  return `<div class="fa-rowlabel">This week's categories</div><table class="fa-wfc"><thead><tr><th>Category</th><th>Forecast</th><th>Streaming priority</th></tr></thead><tbody>` +
    rows.map((r) => `<tr><td>${esc(r.category)}</td><td>${esc(r.forecast)} <small>${r.win_pct}%</small></td><td class="fa-p-${r.priority}">${PRIORITY_TEXT[r.priority]}</td></tr>`).join("") +
    `</tbody></table>` + (flips ? `<div class="fa-wline">Flip ${flips} more categor${flips === 1 ? "y" : "ies"} to win most of them.</div>` : "");
}

/** ANA-273: the streaming plan: the first move, the follow-ups and the result after each. */
function planHtml(p: NonNullable<WaiverCard["plan"]>, unitOf: (x: number) => string, level: (x: number) => string): string {
  const steps = p.steps.map((x, i) => `<li>${i === 0 ? "First" : "Then"}: add ${esc(x.add)}${x.drop === null ? "" : `, drop ${esc(x.drop)}`} <small>${esc(x.when)}</small> <b class="${dir(x.delta)}">${esc(unitOf(x.delta))}</b></li>`).join("");
  return `<div class="fa-rowlabel">Streaming plan</div><ol class="fa-wplan">${steps}</ol><div class="fa-wline">${esc(level(p.before))} now, ${esc(level(p.after))} with the plan.` +
    (p.two_spots ? ` A second streaming spot (${p.two_spots.adds_used} adds) gets ${esc(level(p.two_spots.after))}.` : "") + `</div>`;
}

/** The waiver card as a self-contained HTML fragment, in the same look as the matchup, team-check and trade cards. */
export function renderWaiverCard(card: WaiverCard): string {
  const h = card.header;
  let html = `<div class="fa-head"><span>${esc(h.team)} · ${esc(h.horizon)}</span><span class="fa-pill">${esc(h.format)}</span></div>`;
  const b = card.baseline;
  const cats = card.unit === "categories";
  // Issue #82: the forced drop leads the card.
  const fd = card.forced;
  if (fd) {
    html += `<div class="fa-wforce"><b>${esc(fd.line)}</b>` +
      (fd.options.length ? `<div class="fa-wmeta"><span>Cheapest drop${fd.options.length === 1 ? "" : "s"} (${cats ? "category wins" : "points"}):</span>${fd.options.map((x) => `<span>${esc(x.name)} <b class="${dir(x.delta)}">${cats ? signedWins(x.delta) : signed(x.delta)}</b></span>`).join("")}</div>` : "") +
      (fd.dropped.length ? `<div class="fa-wmeta"><span>Moves below: after dropping ${esc(fd.dropped.join(", "))}</span></div>` : "") + `</div>`;
  }
  // Each-category leagues (issue #67): category wins added over the horizon; else points of week win chance.
  const val = (r: { delta_points: number; category_wins?: number }) => (cats ? r.category_wins ?? r.delta_points : r.delta_points);
  // Issue #218: every number with its unit.
  const sgn = (r: { delta_points: number; category_wins?: number }) => (cats ? `${signedWins(val(r))} categories` : `${signed(r.delta_points)} points`);
  const tm = b.this_matchup !== undefined ? `<span>This matchup now <b>${cats ? b.this_matchup.toFixed(2) : `${b.this_matchup}%`}</b></span>` : "";
  // Issues #216-#218: the live waiver is this week's matchup, in plain units.
  if (card.live) return renderLive(card, html);
  html += (cats && b.expected_categories !== undefined ? `<div class="fa-sub">${tm}<span>${tm ? "Later" : "Now"} <b>${b.expected_categories.toFixed(2)}</b> categories a week</span>` : `<div class="fa-sub">${tm}<span>Week win chance ${tm ? "later" : "now"} <b>${b.week_win_pct}%</b></span>`) +
    (b.punt ? `<span>With your stated punt (${esc(b.punt.punted.join(", "))}) <b>${b.punt.week_win_pct}%</b></span>` : "") +
    (b.each_punt ? `<span>With your stated punt (${esc(b.each_punt.punted.join(", "))}) <b>${b.each_punt.expected_categories.toFixed(2)}</b> of ${b.each_punt.kept}</span>` : "") + `</div>`;
  if (card.none) {
    html += `<div class="fa-wnone">${esc(card.none)}</div>`;
  } else {
    const scale = Math.max(...card.rows.map((r) => Math.abs(val(r))), cats ? 0.01 : 1);
    html += `<div class="fa-rowlabel">${cats ? `Category wins added, ${esc(card.matchups_label ?? matchupsLabel(card.matchups ?? 1))}` : `Change in your week win chance, ${esc(h.horizon)} (points)`}</div><div class="fa-wlist">` + card.rows.map((r, i) => {
      const w = Math.min(100, (Math.max(0, val(r)) / scale) * 100);
      const meta: string[] = [];
      // Issue #68: this matchup's number (the streaming plan's), apart from the row's own.
      if (r.this_matchup) meta.push(`<span>This matchup <b class="${dir(r.this_matchup.delta)}">${cats ? signedWins(r.this_matchup.delta) : signed(r.this_matchup.delta)}</b>, ${tmGames(r.this_matchup)}</span>`);
      if (r.games !== undefined) meta.push(`<span><b>${num(r.games)}</b> ${esc(r.games === 1 ? card.games_label.replace(/^games/, "game") : card.games_label)}</span>`);
      if (r.expected_points_delta !== undefined) meta.push(`<span>Expected week points <b class="${dir(r.expected_points_delta)}">${signed(r.expected_points_delta)}</b></span>`);
      // Issue #218: each category's chance to win before → after where the engine gave it.
      if (r.categories?.length) meta.push(`<span>${r.categories.map((c) => `${esc(c.name)} <b class="${dir(c.delta_points)}">${c.pct ? `${c.pct[0]}% → ${c.pct[1]}%` : `${signedPct(c.delta_points)} win chance`}</b>`).join(", ")}</span>`);
      if (r.role_change) meta.push(`<span class="fa-role">${esc(roleText(r.role_change))}</span>`);
      if (r.risk) meta.push(`<span class="fa-risk">Risk: ${esc(r.risk)}</span>`);
      if (r.punt_categories) meta.push(`<span>With your stated punt <b class="${dir(r.punt_categories.delta)}">${signed2(r.punt_categories.delta)}</b> of ${r.punt_categories.kept}</span>`);
      if (r.punt_delta_points !== undefined) meta.push(`<span>With your stated punt <b class="${dir(r.punt_delta_points)}">${signed(r.punt_delta_points)}</b></span>`);
      return `<div class="fa-wrow"><div class="fa-wtop"><span class="fa-wname"><small>${i + 1}</small>Add ${esc(r.add)} <span class="fa-wdrop">→ ${r.drop === null ? "open roster spot" : `drop ${esc(r.drop)}`}</span></span>` +
        `<span class="fa-wnum ${dir(val(r))}">${sgn(r)}</span></div>` +
        `<div class="fa-track"><div class="fa-fill fa-win" style="width:${w.toFixed(1)}%"></div></div>` +
        (meta.length ? `<div class="fa-wmeta">${meta.join("")}</div>` : "") + `</div>`;
    }).join("") + `</div>`;
    if (card.more) html += `<div class="fa-wline">${card.more} more pickup${card.more === 1 ? "" : "s"} ranked below these.</div>`;
  }
  if (card.left_out) html += `<div class="fa-wline">${esc(card.left_out)}</div>`;
  html += statusHtml(card);
  const notes = card.notes.length ? `<ul class="fa-notes">${card.notes.map((n) => `<li>${esc(cap(n))}</li>`).join("")}</ul>` : "";
  const extra = card.decided || card.live_gaps || card.rows.some((r) => r.role_change) ? STATUS_CSS : "";
  return `<div class="fa-card"><style>${CSS.trim()}${TEAM_CSS}${WAIVER_CSS}${extra}</style>${html}${notes}</div>`;
}
