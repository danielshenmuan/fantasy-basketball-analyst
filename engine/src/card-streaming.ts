import { doubtfulSkipNote } from "./pool";
import { CSS, NO_ADDS, TBD_NOTE, TEAM_CSS, WHATIF_CSS, cap, eachPuntLine, esc, matchupsLabel, num, signed, signedPct, signedWins, wholePoints, whatIfHtml } from "./card";
import { horizonLabel } from "./card-waiver";
import type { DailyOutput, GamesAdded, SpotOption } from "./daily";
import type { WaiverOutput } from "./analyze";
import { decidedLines, liveGaps, pickCategories, type CategoryStatus, type DecidedLine } from "./catstatus";
import { expectedText, roleText, statusHtml } from "./card-picks";
import type { RoleChange } from "./recent";
import { CATEGORIES } from "./types";

/**
 * The streaming card: the best use of the user's adds, exactly as the engine chose it (nothing recomputed). Two sources:
 * `daily.streaming` (daily-lock matchup: the engine's best streamer, added on a given day and kept for the rest of the week, with
 * the next ones it ranked) and `waiver.best_use_of_adds` (the group of adds the engine picked within the adds left, in its order).
 * Advice only: the user makes the moves on the league site.
 */
export interface StreamingCard {
  kind: "streaming";
  source: "daily" | "waiver";
  /**
   * "categories" in each-category leagues (issue #51): `headline.before` / `after`, `chances` and every `delta_points` on this card
   * are then expected categories won a week and their changes (two decimals). Absent: whole percent and points of week win chance.
   */
  unit?: "categories";
  /** Each-category leagues (issue #67): matchups the plan covers (a two-week period is one); the headline change is shown as category wins over them. */
  matchups?: number;
  header: {
    /** The team's name as the league shows it; "Your team" when none was given. */
    team: string;
    /** "Week 9", "this week", "next 2 weeks". */
    period: string;
  };
  /** Adds the plan uses, and the adds left this week when the user gave them. */
  adds: { used: number; left?: number };
  headline: {
    /** "week win chance with daily lineups" or "week win chance". */
    label: string;
    /** As the roster stands. */
    before: number;
    /** With the plan, and the change in percentage points (absent when no plan is shown). */
    after?: number;
    delta_points?: number;
  };
  /** The engine's moves in its order. Daily: one add, with its day and the days the added player plays. */
  plan: {
    add: string;
    /** null: an open roster spot, nobody dropped. */
    drop: string | null;
    /** Daily: the day the add is made. */
    date?: string;
    /** Games the added player plays: daily, from the add day to the end of the week; waiver, in the first period of the horizon. */
    games?: number;
    /** Daily: the days he plays. */
    game_days?: string[];
    /** Category leagues (issue #47): the two or three categories this pick moves most, whole points of win chance (issue #67), decided ones left out. */
    categories?: { name: string; delta_points: number; /** Issue #218: the category's chance to win before → after, whole percent. */ pct?: [number, number] }[];
    /** His minutes moved lately by a measured amount (issue #45). */
    role_change?: RoleChange;
    /** With the matchup's category status: his expected totals over these games in the categories still in play or swing. */
    expected?: Record<string, number>;
    /** Daily (issue #57): when to make the move, e.g. "Do after tonight's games", "Do by Mon Dec 7", "Do today". */
    timing?: string;
    /** Daily (issue #58): the player moved to an open IL slot instead of a drop (`drop` is then null). */
    il?: string;
    /** Daily (issue #58): the drop's rest-of-season effect, only when real: "−0.2 cat/wk rest of season". */
    drop_cost?: string;
    /** Daily (issue #162): a step made after today: it names a player who may be gone by then. Only today's move is firm. */
    provisional?: true;
    /** Daily (issue #162): players who play that day, for when the planned one is taken; `vs_plan` in the card's unit. */
    backups?: { add: string; games: number; vs_plan: number; categories?: { name: string; delta_points: number; /** Issue #218: the category's chance to win before → after, whole percent. */ pct?: [number, number] }[]; ownership?: { pct_rostered?: number; pct_change?: number } }[];
    /** Daily (issue #160): added for its counted games, within the tolerance, not for a gain. */
    for_games?: true;
    ownership?: { pct_rostered?: number; pct_change?: number };
  }[];
  /** "games this week", "games this period", "games left this week"; a multi-step plan: "games for you" (while he holds the spot). */
  games_label: string;
  /** Daily only: the next streamers the engine ranked, each instead of the plan's add (one add each), at most four. */
  alternatives: { add: string; drop: string | null; delta_points: number; games: number; categories?: { name: string; delta_points: number; /** Issue #218: the category's chance to win before → after, whole percent. */ pct?: [number, number] }[]; role_change?: RoleChange; il?: string; drop_cost?: string; /** Issue #253: his next game in the days an add can play. */ next_game?: string }[];
  /**
   * Daily (issue #253): when no streamer helps, the best options the engine checked (at most three), each with its next game, so
   * the user sees who was looked at. Absent when a move helps or no add is left.
   */
  closest?: { add: string; drop: string | null; il?: string; delta_points: number; games: number; next_game?: string }[];
  /** Daily (issue #253): with adds left and no move that helps, that they do not carry over to next week. */
  adds_note?: string;
  /** With the matchup's category status (issue #47): the categories no pickup changes, listed once with the gap now. */
  decided?: DecidedLine[];
  /** With the matchup's category status: the gap now in each category still in play or swing. */
  live_gaps?: { category: string; gap: number; status: "in_play" | "swing" }[];
  /**
   * Daily, from `daily.stream_plan` (issue #44): the three week win chances with daily lineups (no moves, the single best add kept
   * all week, the full plan), and every day of the matchup period: who holds the streaming spot and how he stands that day, and the
   * add made that day. Absent when no plan is shown.
   */
  chances?: { no_moves: number; single_add: number; plan: number };
  /** Daily (issue #160): counted games over the days left, per day and in total, with no moves and with the plan. */
  games?: GamesAdded;
  /** Daily (issue #160): one line on why adds are left over. */
  unused_adds?: string;
  /** Daily (issue #161): no moves, one streaming spot, two spots: counted games and the result of each. */
  spots?: SpotOption[];
  timeline?: { date: string; holder: string | null; state: "past" | "counted" | "not_counted" | "no_game"; add?: string }[];
  /** Only with a stated punt (waiver): the week win chance with the punted categories counted as lost, with the plan, and its change. */
  punt?: { punted: string[]; after: number; delta_points: number };
  /** When the plan does not help, or no add is left: the plain sentence the card shows instead of a plan. */
  none?: string;
  /** Only warnings that change what a number means. */
  notes: string[];
  /** Issue #109: the user's what-ifs the plan was made under, the same line as the matchup card's. */
  what_if?: string;
}

const MAX_ALTERNATIVES = 4;

export interface DailyStreamingContext { teamName?: string; weekLabel?: string; scheduleIncomplete?: boolean; /** The matchup's category status (issue #47). */ status?: CategoryStatus[]; /** Each-category league with a stated punt (issue #73). */ eachPunt?: string[]; /** Issue #108: live-score warnings (a stat counted from 0, a key ignored), one line each. */ notes?: string[] }

type DailyMove = NonNullable<DailyOutput["streaming"]>["moves"][number];
/** Issue #58: the IL move and the drop's rest-of-season cost, when the engine gave them. */
const dropParts = (m: { il?: string; drop_cost?: { text: string } }) => ({ ...(m.il ? { il: m.il } : {}), ...(m.drop_cost?.text ? { drop_cost: m.drop_cost.text } : {}) });
type Pick = { categories_delta_points?: Record<string, number>; categories_pct?: Record<string, [number, number]>; categories_delta?: Record<string, number>; delta_categories?: number; delta_points: number; role_change?: RoleChange; expected?: Record<string, number> };
/** A pick's change on the card's unit: points of week win chance, or expected categories won (each-category leagues, issue #51). */
const deltaOf = (m: Pick, each: boolean) => (each ? m.delta_categories ?? 0 : m.delta_points);
/** The summed change in category win chances, in points: what ranks moves that leave the headline number where it is. */
const categoryGain = (m: Pick) => Object.values(m.categories_delta_points ?? {}).reduce((t, x) => t + x, 0);
/** ANA-253 follow-up: a move helps when it raises the headline number, or leaves it unchanged (a settled week, or a gain that
 * rounds to 0) while raising the category win chances, so a pickup is still named while adds are left. */
const helpsOf = (m: Pick, each: boolean) => deltaOf(m, each) > 0 || (deltaOf(m, each) === 0 && categoryGain(m) > 0);
/** The line a card adds when its pick leaves the headline number unchanged. */
const flatLine = (each: boolean, before: number) => each
  ? "None of these changes your expected categories won by 0.01 or more, so they are ranked by how much they raise your chances in single categories."
  : `None of these changes your week win chance (${before}% now), so they are ranked by how much they raise your chances in single categories.`;
/** What a card shows about one pick beside its numbers (issue #47): categories moved most, role change, expected totals. */
const pickExtras = (m: Pick, status: CategoryStatus[] | undefined, each: boolean) => {
  const skip = (status ?? []).filter((x) => x.status === "decided").map((x) => x.category);
  // Whole points of win chance (issue #67); a second or third category only at 2 points or more (issue #65).
  const whole = each ? (m.categories_delta ? wholePoints(m.categories_delta, m.delta_categories) : undefined)
    : m.categories_delta_points ? Object.fromEntries(Object.entries(m.categories_delta_points).map(([k, v]) => [k, Math.round(v)])) : undefined;
  const cats = pickCategories(whole, [...CATEGORIES], skip, 3, 2).map((c) => (m.categories_pct?.[c.name] ? { ...c, pct: m.categories_pct[c.name]! } : c));
  return { ...(cats.length ? { categories: cats } : {}), ...(m.role_change ? { role_change: m.role_change } : {}), ...(m.expected ? { expected: m.expected } : {}) };
};
const altOf = (m: DailyMove, status: CategoryStatus[] | undefined, each: boolean) => {
  const x = pickExtras(m, status, each);
  return { add: m.add, drop: m.drop, delta_points: deltaOf(m, each), games: m.days_played.length, ...(x.categories ? { categories: x.categories } : {}), ...(x.role_change ? { role_change: x.role_change } : {}), ...dropParts(m), ...(m.next_game ? { next_game: m.next_game } : {}) };
};
const statusParts = (status?: CategoryStatus[]) => {
  if (!status) return {};
  const decided = decidedLines(status), gaps = liveGaps(status);
  return { ...(decided.length ? { decided } : {}), ...(gaps.length ? { live_gaps: gaps } : {}) };
};

/** Issue #215: the risk line of each Questionable add the card names, and the Doubtful players left out. */
const riskNotes = (s: NonNullable<DailyOutput["streaming"]>, risks: (string | undefined)[]): string[] =>
  [...new Set(risks.filter((x): x is string => Boolean(x)).map((x) => `Risk: ${x}`)), ...(s.doubtful_skipped?.length ? [doubtfulSkipNote(s.doubtful_skipped)] : [])];

/** From `daily.streaming`: undefined when the request had no `daily.stream`. */
export function buildDailyStreamingCard(d: DailyOutput, c: DailyStreamingContext): StreamingCard | undefined {
  const s = d.streaming;
  if (!s) return undefined;
  const each = s.baseline_expected_categories !== undefined;
  const helping = s.moves.filter((m) => helpsOf(m, each));
  const noAdds = s.adds_left === 0;
  const top = noAdds ? undefined : helping[0];
  const flat = top !== undefined && deltaOf(top, each) === 0 ? flatLine(each, each ? s.baseline_expected_categories! : s.baseline_week_win_pct) : undefined;
  const sp = d.stream_plan;
  if (sp && top && sp.steps.length > 0) return buildPlanCard(d, sp, helping, c, each, flat);
  const notes: string[] = [];
  if (flat) notes.push(flat);
  if (each && c.eachPunt?.length) notes.push(eachPuntLine(c.eachPunt));
  if (c.scheduleIncomplete) notes.push(TBD_NOTE);
  if (s.il_full) notes.push(s.il_full);
  notes.push(...(d.gtd_lines ?? []));
  notes.push(...(c.notes ?? []));
  notes.push(...riskNotes(s, top ? [top.risk] : []));
  return {
    kind: "streaming", source: "daily", ...(each ? { unit: "categories" as const, matchups: 1 } : {}),
    header: { team: c.teamName ?? "Your team", period: c.weekLabel ?? "this week" },
    adds: { used: top ? 1 : 0, ...(s.adds_left !== undefined ? { left: s.adds_left } : {}) },
    headline: each
      ? { label: "expected categories won with daily lineups", before: s.baseline_expected_categories!, ...(top ? { after: top.expected_categories!, delta_points: top.delta_categories! } : {}) }
      : { label: d.label, before: s.baseline_week_win_pct, ...(top ? { after: top.week_win_pct, delta_points: top.delta_points } : {}) },
    plan: top ? [{ add: top.add, drop: top.drop, date: top.timing.by, games: top.days_played.length, game_days: top.days_played, ...pickExtras(top, c.status, each), timing: top.timing.text, ...dropParts(top) }] : [],
    games_label: "games left this week",
    alternatives: top ? helping.slice(1, 1 + MAX_ALTERNATIVES).map((m) => altOf(m, c.status, each)) : [],
    ...statusParts(c.status),
    ...(noAdds ? { none: NO_ADDS } : !top && s.no_drop ? { none: "No drop is worth it." } : !top ? { none: s.no_move?.text ?? `No streamer raises your ${each ? "expected categories won" : "week win chance"}.` } : {}),
    // Issue #253: with no helping move, the best options checked, and that adds left do not carry over.
    ...(!top && !noAdds && s.moves.length ? { closest: s.moves.slice(0, 3).map((m) => ({ add: m.add, drop: m.drop, ...(m.il ? { il: m.il } : {}), delta_points: deltaOf(m, each), games: m.days_played.length, ...(m.next_game ? { next_game: m.next_game } : {}) })) } : {}),
    ...(!top && !noAdds && s.no_move?.adds_note ? { adds_note: s.no_move.adds_note } : {}),
    notes,
  };
}

/** The multi-day plan: the engine's steps in order, the day-by-day timeline of the streaming spot, the three win chances. */
function buildPlanCard(d: DailyOutput, sp: NonNullable<DailyOutput["stream_plan"]>, helping: NonNullable<DailyOutput["streaming"]>["moves"], c: DailyStreamingContext, each = false, flat?: string): StreamingCard {
  const s = d.streaming!;
  const notes: string[] = [];
  if (flat && (each ? (sp.each?.delta_categories ?? 0) === 0 : sp.delta_points === 0)) notes.push(flat);
  if (each && c.eachPunt?.length) notes.push(eachPuntLine(c.eachPunt));
  if (c.scheduleIncomplete) notes.push(TBD_NOTE);
  if (s.il_full) notes.push(s.il_full);
  notes.push(...(d.gtd_lines ?? []));
  notes.push(...(c.notes ?? []));
  notes.push(...riskNotes(s, sp.steps.map((x) => x.risk)));
  const two = sp.timeline.length > 7;
  const e = each ? sp.each : undefined;
  return {
    kind: "streaming", source: "daily", ...(e ? { unit: "categories" as const, matchups: 1 } : {}),
    header: { team: c.teamName ?? "Your team", period: c.weekLabel ?? (two ? "this matchup period" : "this week") },
    adds: { used: sp.adds_used, ...(s.adds_left !== undefined ? { left: s.adds_left } : {}) },
    headline: e
      ? { label: "expected categories won with daily lineups", before: e.no_moves, after: e.plan, delta_points: e.delta_categories }
      : { label: d.label, before: sp.no_moves_week_win_pct, after: sp.plan_week_win_pct, delta_points: sp.delta_points },
    plan: sp.steps.map((x) => ({
      add: x.add, drop: x.drop, date: x.date, games: x.days_played.length, game_days: x.days_played, ...pickExtras(x, c.status, each), timing: x.timing.text, ...dropParts(x),
      ...(x.provisional ? { provisional: true as const } : {}), ...(x.for_games ? { for_games: true as const } : {}), ...(x.ownership ? { ownership: x.ownership } : {}),
      ...(x.backups?.length ? { backups: x.backups.map((b) => ({ add: b.add, games: b.days_played.length, vs_plan: each ? b.vs_plan_categories ?? 0 : b.vs_plan_points, ...(pickExtras({ ...b, delta_points: b.delta_points }, c.status, each).categories ? { categories: pickExtras({ ...b, delta_points: b.delta_points }, c.status, each).categories } : {}), ...(b.ownership ? { ownership: b.ownership } : {}) })) } : {}),
    })),
    games_label: sp.steps.length > 1 ? "games for you" : two ? "games left this period" : "games left this week",
    alternatives: helping.slice(1, 1 + MAX_ALTERNATIVES).map((m) => altOf(m, c.status, each)),
    ...statusParts(c.status),
    chances: e ? { no_moves: e.no_moves, single_add: e.single_add, plan: e.plan } : { no_moves: sp.no_moves_week_win_pct, single_add: sp.single_add_week_win_pct, plan: sp.plan_week_win_pct },
    timeline: sp.timeline,
    ...(sp.games ? { games: sp.games } : {}),
    ...(sp.unused_adds ? { unused_adds: sp.unused_adds } : {}),
    ...(sp.spots && sp.spots.length > 2 ? { spots: sp.spots } : {}),
    notes: sp.provisional_note ? [...notes, sp.provisional_note] : notes,
  };
}

export interface WaiverStreamingContext { teamName?: string; periodWeeks: number[]; /** Each-category league (issue #51). */ each?: boolean; /** Each-category league with a stated punt (issue #73). */ eachPunt?: string[]; /** Issue #108: live-score warnings (a stat counted from 0, a key ignored), one line each. */ notes?: string[] }

/** From `waiver.best_use_of_adds`: undefined when the request gave no `adds_left`. */
export function buildWaiverStreamingCard(o: WaiverOutput, c: WaiverStreamingContext): StreamingCard | undefined {
  const b = o.best_use_of_adds;
  if (!b) return undefined;
  const horizon = horizonLabel(c.periodWeeks);
  const each = Boolean(c.each && b.delta_categories !== undefined && o.baseline_expected_categories !== undefined);
  const helps = b.moves.length > 0 && (each ? b.delta_categories! > 0 : b.delta_points > 0);
  const within = horizon === "this week" || horizon === "this matchup period" ? horizon : `over the ${horizon}`;
  const notes: string[] = [];
  if (each && c.eachPunt?.length) notes.push(helps && b.each_punt_fit ? eachPuntLine(c.eachPunt, { overall: b.delta_categories!, delta: b.each_punt_fit.delta_categories, kept: b.each_punt_fit.kept }) : eachPuntLine(c.eachPunt));
  if (o.schedule_incomplete) notes.push(TBD_NOTE);
  return {
    kind: "streaming", source: "waiver", ...(each ? { unit: "categories" as const, matchups: c.periodWeeks.length || 1 } : {}),
    header: { team: c.teamName ?? "Your team", period: horizon },
    adds: { used: helps ? b.moves.length : 0, left: b.adds_left },
    headline: each
      ? { label: "expected categories won a week", before: o.baseline_expected_categories!, ...(helps ? { after: b.expected_categories!, delta_points: b.delta_categories! } : {}) }
      : { label: "week win chance", before: o.baseline_week_win_pct, ...(helps ? { after: b.week_win_pct, delta_points: b.delta_points } : {}) },
    plan: helps ? b.moves.map((m) => ({ add: m.add, drop: m.drop, ...(o.games_source === "schedule" ? { games: m.add_games } : {}), ...dropParts(m) })) : [],
    games_label: (c.periodWeeks[0] ?? 1) !== 1 ? "games this period" : "games this week",
    alternatives: [],
    ...(helps && b.punt_fit && o.punt_fit ? { punt: { punted: o.punt_fit.punted, after: b.punt_fit.week_win_pct, delta_points: b.punt_fit.delta_points } } : {}),
    ...(b.adds_left === 0 ? { none: NO_ADDS } : !helps ? { none: `No add raises your ${each ? "expected categories won" : "win chance"} ${within}.` } : {}),
    notes,
  };
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (d: string) => { const t = new Date(d + "T00:00:00Z"); return `${WEEKDAYS[t.getUTCDay()]} ${MONTHS[t.getUTCMonth()]} ${t.getUTCDate()}`; };
const weekday = (d: string) => WEEKDAYS[new Date(d + "T00:00:00Z").getUTCDay()]!;
const dir = (d: number) => (d > 0 ? "fa-up" : d < 0 ? "fa-down" : "");
// Issue #218: each category's chance to win before → after (plain units), the change alone only when the engine gave no levels.
const catsHtml = (cats: { name: string; delta_points: number; /** Issue #218: the category's chance to win before → after, whole percent. */ pct?: [number, number] }[]) => cats.map((c) => `${esc(c.name)} <b class="${dir(c.delta_points)}">${c.pct ? `${c.pct[0]}% → ${c.pct[1]}%` : `${signedPct(c.delta_points)} win chance`}</b>`).join(", ");
const dropText = (drop: string | null, il?: string) => (il ? `move ${esc(il)} to IL` : drop === null ? "open roster spot" : `drop ${esc(drop)}`);
const PLAN_CSS = `
.fa-card .fa-tl,.fa-card .fa-gl{display:grid;gap:3px;margin-top:6px;font-variant-numeric:tabular-nums}
.fa-card .fa-tl+.fa-tl,.fa-card .fa-gl+.fa-gl{margin-top:8px}
.fa-card .fa-tday{text-align:center;color:var(--fa-muted);font-size:11px;line-height:1.2;padding-bottom:2px}
.fa-card .fa-tcell{height:26px;border-radius:4px;display:flex;align-items:center;justify-content:center;font-size:10px;min-width:0;overflow:hidden;white-space:nowrap;padding:0 2px;border:1px solid transparent}
.fa-card .fa-t-counted{background:var(--fa-win);color:var(--fa-bg)}
.fa-card .fa-t-not_counted{border-color:var(--fa-win);color:var(--fa-win)}
.fa-card .fa-t-no_game{background:var(--fa-soft);color:var(--fa-muted)}
.fa-card .fa-t-past{background:var(--fa-soft);color:var(--fa-even)}
.fa-card .fa-tadd{text-align:center;font-size:10px;color:var(--fa-today);font-weight:500;height:14px;line-height:14px;white-space:nowrap;overflow:hidden}
.fa-card .fa-tcell.fa-tmove{outline:2px solid var(--fa-today);outline-offset:-2px}
.fa-card .fa-gday{text-align:center;font-size:12px;font-variant-numeric:tabular-nums}
.fa-card .fa-prov{display:block;color:var(--fa-today);font-size:12px;margin-top:3px}
.fa-card .fa-bk{display:block;color:var(--fa-muted);font-size:12px;margin-top:3px}
.fa-card .fa-keys{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:12px;color:var(--fa-muted);margin:10px 0 14px}
.fa-card .fa-keys span{display:inline-flex;align-items:center;gap:6px}
.fa-card .fa-keys .fa-tcell{width:16px;height:14px;display:inline-block}
`;

const STREAM_CSS = `
.fa-card .fa-was{color:var(--fa-muted)}
.fa-card .fa-chg{font-size:14px;font-weight:500;margin-left:8px}
.fa-card .fa-up{color:var(--fa-win)}.fa-card .fa-down{color:var(--fa-loss)}
.fa-card .fa-plan{border-top:1px solid var(--fa-line);display:grid;grid-template-columns:auto 1fr auto;gap:0;font-size:14px}
.fa-card .fa-plan>*{padding:10px 0 10px 14px;border-bottom:1px solid var(--fa-line)}
.fa-card .fa-plan>:nth-child(3n+1){padding-left:0}
.fa-card .fa-plan>:nth-last-child(-n+3){border-bottom:0}
.fa-card .fa-when{color:var(--fa-muted);white-space:nowrap;font-variant-numeric:tabular-nums}
.fa-card .fa-what small{display:block;color:var(--fa-muted);font-size:12px;margin-top:4px}
.fa-card .fa-g{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
.fa-card .fa-g small{color:var(--fa-muted);font-size:12px}
.fa-card .fa-gdays{display:flex;gap:4px;margin-top:6px}
.fa-card .fa-gdays span{font-size:11px;border:1px solid var(--fa-line);border-radius:4px;padding:1px 5px;color:var(--fa-muted)}
.fa-card .fa-alts{font-size:13px;display:grid;grid-template-columns:1fr auto auto;gap:6px 14px;border-top:1px solid var(--fa-line);padding-top:10px}
.fa-card .fa-alts .fa-wdrop{color:var(--fa-muted)}
.fa-card .fa-alts .fa-n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.fa-card .fa-alts .fa-m{color:var(--fa-muted)}
.fa-card .fa-wnone{font-size:16px;font-weight:500;border-top:1px solid var(--fa-line);padding-top:14px}
`;

const PICK_CSS = `
.fa-card .fa-acats{display:block;color:var(--fa-muted);font-size:12px;margin-top:3px}
.fa-card .fa-what b,.fa-card .fa-acats b{font-weight:500}
.fa-card .fa-role{color:var(--fa-loss)}
.fa-card .fa-cstat{font-size:12px;color:var(--fa-muted);margin-top:12px;border-top:1px solid var(--fa-line);padding-top:10px;line-height:1.5}
.fa-card .fa-cstat b{font-weight:500;color:var(--fa-text)}
`;

const SHORT = (n: string) => { const p = n.trim().split(/\s+/); return p.length > 1 && /^(jr\.?|sr\.?|ii|iii|iv)$/i.test(p[p.length - 1]!) ? p[p.length - 2]! : p[p.length - 1]!; };
const T_LABEL = { counted: "Counted", not_counted: "Plays, not counted", no_game: "No game", past: "Already played" } as const;

/** The streaming spot day by day: rows of seven days (a two-week period gives two rows), the holder's last name, each add marked. */
function timelineHtml(t: NonNullable<StreamingCard["timeline"]>): string {
  let html = `<div class="fa-rowlabel">The streaming spot, day by day</div>`;
  for (let s = 0; s < t.length; s += 7) {
    const row = t.slice(s, s + 7);
    let g = row.map((x) => `<span class="fa-tday">${weekday(x.date)}<br>${Number(x.date.slice(8, 10))}</span>`).join("");
    g += row.map((x) => `<span class="fa-tadd">${x.add ? "+ add" : ""}</span>`).join("");
    g += row.map((x) => {
      // Issue #57: a past day with no known holder (no transaction date given) is left blank.
      const blank = x.holder === null && x.state === "past";
      const who = blank ? "" : x.holder === null ? "open" : SHORT(x.holder);
      const tip = blank ? T_LABEL.past : `${x.holder ?? "Open roster spot"}: ${T_LABEL[x.state]}${x.add ? `, add ${x.add} today` : ""}`;
      return `<span class="fa-tcell fa-t-${x.state}${x.add ? " fa-tmove" : ""}" title="${esc(tip)}">${esc(who)}</span>`;
    }).join("");
    html += `<div class="fa-tl" style="grid-template-columns:repeat(7,minmax(0,1fr))">${g}</div>`;
  }
  const used = new Set(t.map((x) => x.state));
  const keys = (["counted", "not_counted", "no_game", "past"] as const).filter((k) => used.has(k));
  html += `<div class="fa-keys">${keys.map((k) => `<span><span class="fa-tcell fa-t-${k}"></span>${T_LABEL[k]}</span>`).join("")}<span><span class="fa-tcell fa-tmove"></span>Add made that day</span></div>`;
  return html;
}

const pctText = (o?: { pct_rostered?: number; pct_change?: number }) => (o ? [o.pct_rostered !== undefined ? `${o.pct_rostered}% rostered` : "", o.pct_change !== undefined ? `${o.pct_change > 0 ? "+" : o.pct_change < 0 ? "−" : ""}${Math.abs(o.pct_change)} lately` : ""].filter(Boolean).join(", ") : "");

/** Counted games day by day (issue #160): the plan's games each day, with the games it adds. */
function gamesHtml(g: GamesAdded): string {
  const row = g.by_day;
  let html = `<div class="fa-rowlabel">Counted games: ${num(g.no_moves)} with no moves → ${num(g.plan)} with the plan (${g.added >= 0 ? "+" : "−"}${num(Math.abs(g.added))})</div>`;
  for (let s = 0; s < row.length; s += 7) {
    const r = row.slice(s, s + 7);
    let cells = r.map((x) => `<span class="fa-tday">${weekday(x.date)}<br>${Number(x.date.slice(8, 10))}</span>`).join("");
    cells += r.map((x) => `<span class="fa-gday">${num(x.plan)}</span>`).join("");
    cells += r.map((x) => `<span class="fa-tadd">${x.plan > x.no_moves ? `+${num(x.plan - x.no_moves)}` : x.plan < x.no_moves ? `−${num(x.no_moves - x.plan)}` : ""}</span>`).join("");
    html += `<div class="fa-gl" style="grid-template-columns:repeat(7,minmax(0,1fr))">${cells}</div>`;
  }
  return html;
}

/** One spot or two (issue #161): counted games and the result of each way of using the adds. */
function spotsHtml(spots: SpotOption[], cats: boolean): string {
  const label = ["No moves", "One streaming spot", "Two streaming spots"] as const;
  let html = `<div class="fa-rowlabel" style="margin-top:14px">One spot or two</div><div class="fa-alts">`;
  for (const o of spots) {
    const second = o.moves.filter((m) => m.spot === 2);
    const lines = second.length ? `<small class="fa-acats">${second.map((m) => `Spot 2, ${esc(day(m.date))}: add ${esc(m.add)} <span class="fa-was">→ ${dropText(m.drop)}</span>`).join("<br>")}</small>` : "";
    const res = cats && o.expected_categories !== undefined ? `${o.expected_categories.toFixed(2)} categories` : `${o.week_win_pct}%`;
    html += `<span>${label[o.spots]}${o.adds_used ? ` <span class="fa-wdrop">· ${o.adds_used} add${o.adds_used === 1 ? "" : "s"}</span>` : ""}${lines}</span><span class="fa-n fa-m">${num(o.games)} games${o.games_added ? ` (${o.games_added > 0 ? "+" : "−"}${num(Math.abs(o.games_added))})` : ""}</span><span class="fa-n">${res}</span>`;
  }
  return html + `</div>`;
}

/** The streaming card as a self-contained HTML fragment, in the same look as the other cards. */
export function renderStreamingCard(card: StreamingCard): string {
  const h = card.header, hl = card.headline, a = card.adds;
  // Each-category leagues (issue #51): expected categories won, two decimals; else whole percent and points.
  const cats = card.unit === "categories";
  const lvl = (x: number) => (cats ? x.toFixed(2) : `${x}%`);
  const lvlU = (x: number) => (cats ? `${x.toFixed(2)} categories` : `${x}%`);
  // Each-category leagues (issue #67): changes are category wins (the change a week times the matchups covered).
  const n = card.matchups ?? 1;
  const sgn = (x: number) => (cats ? signedWins(Math.round(x * n * 100) / 100) : signed(x));
  // Issue #218: every number with its unit.
  const withUnit = (x: number) => `${sgn(x)} ${cats ? "category wins" : "points"}`;
  const pill = card.none
    ? (a.left !== undefined ? `${a.left} add${a.left === 1 ? "" : "s"} left` : "adds")
    : `uses ${a.used}${a.left !== undefined ? ` of ${a.left}` : ""} add${(a.left ?? a.used) === 1 ? "" : "s"}${a.left !== undefined ? " left" : ""}`;
  let html = `<div class="fa-head"><span>${esc(h.team)} · ${esc(card.source === "daily" ? `streaming, ${h.period}` : `best use of adds, ${h.period}`)}</span><span class="fa-pill">${esc(pill)}</span></div>${whatIfHtml(card.what_if)}`;
  if (hl.after === undefined) {
    html += `<div class="fa-big">${lvl(hl.before)}</div><div class="fa-label">${esc(cap(hl.label))} as the roster stands</div>`;
    html += `<div class="fa-sub"></div><div class="fa-wnone">${esc(card.none ?? "")}</div>`;
    if (card.adds_note) html += `<div class="fa-sub" style="margin-top:8px">${esc(card.adds_note)}</div>`;
    if (card.closest?.length) {
      html += `<div class="fa-rowlabel" style="margin-top:14px">Closest options</div><div class="fa-alts">` + card.closest.map((x) =>
        `<span>${esc(x.add)} <span class="fa-wdrop">→ ${dropText(x.drop, x.il)}</span>${x.next_game ? `<small class="fa-acats">Next game ${esc(day(x.next_game))}</small>` : ""}</span><span class="fa-n fa-m">${x.games} game${x.games === 1 ? "" : "s"}</span><span class="fa-n ${dir(x.delta_points)}">${withUnit(x.delta_points)}</span>`).join("") + `</div>`;
    }
  } else {
    const d = hl.delta_points!;
    html += `<div class="fa-big"><span class="fa-was">${lvl(hl.before)}</span> → ${lvl(hl.after)}<span class="fa-chg ${dir(d)}">${sgn(d)} ${cats ? `category wins ${matchupsLabel(n)}` : "points of win chance"}</span></div>` +
      `<div class="fa-label">${esc(cap(hl.label))}: now → with the plan</div>`;
    html += card.punt
      ? `<div class="fa-sub"><span>With your stated punt (${esc(card.punt.punted.join(", "))}) <b>${card.punt.after}%</b> <b class="${dir(card.punt.delta_points)}">${signed(card.punt.delta_points)} points</b></span></div>`
      : card.chances
        ? `<div class="fa-sub"><span>No moves <b>${lvlU(card.chances.no_moves)}</b></span><span>Best single add <b>${lvlU(card.chances.single_add)}</b></span><span>The plan <b>${lvlU(card.chances.plan)}</b></span></div>`
        : `<div class="fa-sub"></div>`;
    if (card.timeline?.length) html += timelineHtml(card.timeline);
    if (card.games) html += gamesHtml(card.games);
    html += `<div class="fa-rowlabel">${card.plan.length === 1 ? "The move" : "The moves, in order"}</div><div class="fa-plan">` + card.plan.map((p, i) => {
      const when = p.date ? day(p.date) : `${i + 1}`;
      const days = p.game_days?.length ? `<div class="fa-gdays">${p.game_days.map((g) => `<span>${weekday(g)}</span>`).join("")}</div>` : "";
      const label = p.games === 1 ? card.games_label.replace(/^games/, "game") : card.games_label;
      const games = p.games !== undefined ? `<b>${num(p.games)}</b> <small>${esc(label)}</small>` : "";
      const extra = (p.categories?.length ? `<small>${catsHtml(p.categories)}</small>` : "") +
        (p.expected && Object.keys(p.expected).length ? `<small>${esc(expectedText(p.expected, p.games))}</small>` : "") +
        (p.role_change ? `<small class="fa-role">${esc(roleText(p.role_change))}</small>` : "");
      const time = p.timing ? `<small class="fa-time">${esc(p.timing)}</small>` : "";
      const cost = p.drop_cost ? `<small class="fa-cost">${esc(p.drop_cost)}</small>` : "";
      const own = pctText(p.ownership);
      const prov = p.provisional ? `<small class="fa-prov">Provisional: ${esc(p.add)} may be gone by then.${p.for_games ? " Added for games." : ""}${own ? ` ${esc(own)}.` : ""}</small>` : p.for_games ? `<small class="fa-prov">Added for games.</small>` : "";
      const backs = p.backups?.length ? `<small class="fa-bk">Backups: ${p.backups.map((b) => `${esc(b.add)} (${num(b.games)} game${b.games === 1 ? "" : "s"}${b.categories?.length ? `, ${catsHtml(b.categories)}` : ""}${b.ownership ? `, ${esc(pctText(b.ownership))}` : ""})`).join(" · ")}</small>` : "";
      return `<span class="fa-when">${esc(when)}</span><div class="fa-what">${p.provisional ? "Maybe add" : "Add"} ${esc(p.add)} <span class="fa-was">→ ${dropText(p.drop, p.il)}</span>${time}${prov}${backs}${cost}${days}${extra}</div><span class="fa-g">${games}</span>`;
    }).join("") + `</div>`;
    if (card.unused_adds) html += `<div class="fa-sub" style="margin-top:8px">${esc(card.unused_adds)}</div>`;
    if (card.spots) html += spotsHtml(card.spots, cats);
    if (card.alternatives.length) {
      html += `<div class="fa-rowlabel" style="margin-top:14px">Other adds</div><div class="fa-alts">` + card.alternatives.map((x) =>
        `<span>${esc(x.add)} <span class="fa-wdrop">→ ${dropText(x.drop, x.il)}</span>${x.next_game ? `<small class="fa-acats">Next game ${esc(day(x.next_game))}</small>` : ""}${x.drop_cost ? `<small class="fa-cost">${esc(x.drop_cost)}</small>` : ""}${x.categories?.length || x.role_change ? `<small class="fa-acats">${x.categories?.length ? catsHtml(x.categories) : ""}${x.role_change ? `${x.categories?.length ? " · " : ""}<span class="fa-role">${esc(roleText(x.role_change))}</span>` : ""}</small>` : ""}</span><span class="fa-n fa-m">${x.games} game${x.games === 1 ? "" : "s"}</span><span class="fa-n ${dir(x.delta_points)}">${withUnit(x.delta_points)}</span>`).join("") + `</div>`;
    }
    html += statusHtml(card);
  }
  const notes = card.notes.length ? `<ul class="fa-notes">${card.notes.map((n) => `<li>${esc(cap(n))}</li>`).join("")}</ul>` : "";
  const extraCss = card.plan.some((p) => p.categories || p.expected || p.role_change) || card.alternatives.some((x) => x.categories || x.role_change || x.next_game) || card.closest?.some((x) => x.next_game) || card.decided || card.live_gaps ? PICK_CSS : "";
  // Issue #57: the move timing line, only on cards that have one (waiver cards stay as they were).
  const timeCss = card.plan.some((p) => p.timing) ? `\n.fa-card .fa-what small.fa-time{color:var(--fa-text)}\n` : "";
  // Issue #58: the drop cost line, only on cards that have one.
  const costCss = card.plan.some((p) => p.drop_cost) || card.alternatives.some((x) => x.drop_cost) ? `\n.fa-card small.fa-cost{display:block;color:var(--fa-muted);font-size:12px}\n` : "";
  return `<div class="fa-card"><style>${CSS.trim()}${TEAM_CSS}${STREAM_CSS}${card.timeline?.length ? PLAN_CSS : ""}${extraCss}${timeCss}${costCss}${card.what_if ? WHATIF_CSS : ""}</style>${html}${notes}</div>`;
}
