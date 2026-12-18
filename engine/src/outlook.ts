import type { PlayerRef } from "./analyze";
import { addDays } from "./availability";
import { mulberry32 } from "./simulate";
import { nameOf, namesOf, refOf, refsOf } from "./refs";
import type { EachCategoryResult } from "./matchup";

/**
 * Rest-of-season and playoff outlook (issue #10). Each remaining week's win chance comes from the same weekly simulation as the
 * matchup tool (real opponent roster when known, typical opponent otherwise). The season is then played out many times:
 * your results from those chances, other teams' results as coin flips (their rosters are unknown), standings and playoff
 * bracket applied. The roster is held as it stands: no future adds, trades or injuries are assumed.
 */
export interface OutlookInput {
  /** Your record so far. */
  record: { wins: number; losses: number; ties?: number; /** Your current value of the league's tiebreaker (higher is better), to compare with the other teams'. */ tiebreak_value?: number };
  /** Matchups still to play, in order. `opponent`: that team's roster when you know it; otherwise a typical opponent is used. */
  remaining: { week_start: string; opponent?: PlayerRef[]; /** That opponent's team name, for the card only: no number depends on it. */ opponent_name?: string }[];
  playoffs: {
    /** Teams that make the playoffs. */
    teams: number;
    /** Monday of the first playoff week. Later rounds follow a week apart. */
    first_week: string;
    /** The league's tiebreaker as the host states it (shown in the output). Standings with `tiebreak_value` use it for current standing only. */
    tiebreaker?: string;
  };
  /** Every other team's current record. Needed for seeding and the playoff chance; without it only your wins are projected. */
  standings?: { team: string; wins: number; losses: number; ties?: number; /** Current value of the league's tiebreaker (higher is better), e.g. category wins or points for. */ tiebreak_value?: number }[];
  /**
   * Issue #78: the live score of the matchup period under way (same shape as `matchup.so_far`, with `games_left`). The first
   * remaining matchup is then scored as the matchup does: what is banked plus the games left. Needs that week's `opponent`.
   */
  so_far?: NonNullable<import("./analyze").MatchupInput["so_far"]>;
  /** Compare the outlook with this change to your roster. Each player a name or {name, ...} (issue #79). */
  move?: { add?: PlayerRef | string; drop?: string | PlayerRef; give?: (string | PlayerRef)[]; get?: (PlayerRef | string)[] };
  /** Simulated weeks per week's win chance (default 2000). */
  weeks?: number;
  /** Simulated seasons (default 5000). */
  runs?: number;
}

export interface OutlookSummary {
  /** Projected final regular-season wins. Each-category leagues (issue #51): category wins. */
  expected_final_wins: number;
  /** Each-category leagues (issue #51): the projected final category record (wins, losses, ties; one decimal). */
  expected_final_record?: { wins: number; losses: number; ties: number };
  playoffs?: {
    make_pct: number; bye_pct: number;
    /** Chance of each final seed 1..N (N = all teams). */
    seed_pct: number[];
    /** Share of simulated seasons in which your playoff spot depended on a tie that the tiebreaker (not the record) settled. */
    tiebreak_decides_pct: number;
    /** Chance of winning each playoff round you play, given you are in it. */
    round_win_pct: number[];
    /** Issue #186: the weekly simulation's win chance in each round's week against a typical opponent (what `round_win_pct` is drawn from). */
    round_week_win_pct?: number[];
    title_pct: number;
  };
}
export interface OutlookOutput extends OutlookSummary {
  weeks_left: number;
  per_week: { week_start: string; opponent: "roster" | "typical"; win_pct: number; tie_pct: number; games_source: "schedule" | "assumed" | "unknown"; /** The week's NBA schedule still has games with a team to be announced. */ schedule_incomplete?: true;
    /** Each-category leagues (issue #51): expected categories won that week (a tie as the league counts it) and the most likely result. */
    expected_categories?: number; most_likely?: string;
    /** Issue #78: the matchup period under way: scored from the live score (`outlook.so_far`) or, without it, from 0-0. */
    current?: "live" | "fresh" }[];
  /** Each-category leagues (issue #51): standings are category records; a tied category is worth `tie_value`; `categories` per week. */
  each_category?: { categories: number; tie_value: number };
  /** True when a remaining week's NBA schedule still has games with a team to be announced: some game counts may be low (issue #34). */
  schedule_incomplete: boolean;
  /** Chance of each final regular-season win total. */
  final_wins_pct: Record<string, number>;
  move?: OutlookMoveResult & { label: string;
    /** Issue #80: received players OUT or IL with every IL slot taken: counted in an active roster spot, as in a trade. */
    il_full?: string[];
    /**
     * Issue #77: the move brings in a player tagged OUT with no return date. The numbers above assume him back next week
     * (`back_next_week`); these, back on `out_a_month`. Your own roster is as in the headline either way.
     */
    if_out_a_month?: OutlookMoveResult & { players: string[]; back_next_week: string; out_a_month: string } };
  tiebreaker?: string;
  /**
   * Issue #52: your players tagged OUT with no return date (a player the move brings in is in `move.if_out_a_month`, issue #77). The numbers above assume each back next week (`back_next_week`);
   * `if_out_a_month` plays the season out with them back on `out_a_month`. A return date in the request replaces both.
   */
  out_no_date?: { players: string[]; back_next_week: string; out_a_month: string; if_out_a_month: { expected_final_wins: number; expected_final_record?: { wins: number; losses: number; ties: number }; playoffs_make_pct?: number; title_pct?: number } };
  /** Issue #61: your players marked IL assumed back, each from `date`: the host's or your return date ("given"), or next week for one with no date ("assumed", also scored out a month in `out_no_date`). */
  back_from_il?: { name: string; date: string; source: "given" | "assumed" }[];
  /** Issue #61: your players marked IL that the host lists out for the season: out of every week left. */
  out_for_season?: string[];
  assumptions: string[];
  /** The numbers the outlook card shows (card-outlook.ts). Set by the analyzer. */
  card?: import("./card-outlook").OutlookCard;
}

/** The season with a move, against the headline (no move). */
export interface OutlookMoveResult { expected_final_wins: number; playoffs_make_pct?: number; title_pct?: number; delta_wins: number; delta_playoff_points?: number; delta_title_points?: number;
  /**
   * Issue #186: why the title chance can move apart from the projected wins. `week_delta_points`: the move's average change in
   * the regular-season weeks' win chance (real opponents where known); `round_week_win_pct`: the win chance in each playoff
   * round's week with the move (typical opponent), beside the headline's `playoffs.round_week_win_pct`; `round_delta_points`:
   * their average change. In points of weekly win chance (in each-category leagues, the chance of taking more categories).
   */
  week_delta_points?: number; round_week_win_pct?: number[]; round_delta_points?: number; /** Each-category leagues: the projected final category record with the move. */ expected_final_record?: { wins: number; losses: number; ties: number } }

/** What the weekly simulation says for one week and roster: win and tie chance (0 to 1). */
export type WeekWin = (weekStart: string, roster: PlayerRef[], opponent: PlayerRef[] | undefined, weeks: number) => { win: number; tie: number; source: "schedule" | "assumed"; /** The week's schedule still has TBD games. */ incomplete?: boolean; /** Each-category leagues (issue #51): the week's category result. */ each?: EachCategoryResult;
  /** Issue #78: the matchup period under way, scored from its live score ("live") or from 0-0 ("fresh"). */ current?: "live" | "fresh" };

/** How each week adds to a team's record: one result (one win per week), or one per category (issue #51). */
type MyWeek = (rand: () => number) => readonly [number, number, number];

/** A week's W-L-T results as a sampler: the results and their cumulative chances. */
function resultSampler(e: EachCategoryResult): MyWeek {
  const res = e.results.map(([k]) => k.split("-").map(Number) as unknown as readonly [number, number, number]);
  const cum: number[] = [];
  let acc = 0;
  for (const [, p] of e.results) cum.push((acc += p));
  return (rand) => {
    const u = rand() * acc;
    let i = 0;
    while (i < cum.length - 1 && u >= cum[i]!) i++;
    return res[i]!;
  };
}

const nextPow2 = (n: number) => { let b = 1; while (b < n) b *= 2; return b; };

function playOut(
  inp: OutlookInput, chances: { win: number; tie: number }[], playoffChances: number[], runs: number, seed: number,
  each?: { weeks: EachCategoryResult[]; categories: number; tieValue: number },
): { summary: OutlookSummary; finalWins: Map<number, number> } {
  const rand = mulberry32(seed);
  const myW0 = inp.record.wins, myT0 = inp.record.ties ?? 0, myL0 = inp.record.losses;
  // One win per week: your week is won, tied or lost; another team's is a fair coin. Each category (issue #51): your week adds a
  // W-L-T result drawn from its simulated results; another team's adds `categories` results, each a tie at the league's
  // average tie rate (yours over the weeks left) and otherwise a fair coin.
  const tv = each ? each.tieValue : 0.5;
  const mine: MyWeek[] = each
    ? each.weeks.map(resultSampler)
    : chances.map((c) => (r: () => number) => { const u = r(); return u < c.win ? [1, 0, 0] as const : u < c.win + c.tie ? [0, 0, 1] as const : [0, 1, 0] as const; });
  const tieRate = each && each.weeks.length ? each.weeks.reduce((a, w) => a + w.ties, 0) / (each.weeks.length * each.categories) : 0;
  const otherWeek = each
    ? (r: () => number): readonly [number, number] => {
      let w = 0, t = 0;
      for (let k = 0; k < each.categories; k++) { const u = r(); if (u < tieRate) t++; else if (u < tieRate + (1 - tieRate) / 2) w++; }
      return [w, t];
    }
    : (r: () => number): readonly [number, number] => [r() < 0.5 ? 1 : 0, 0];
  let sumLoss = 0, sumTies = 0;
  const others = inp.standings ?? [];
  const n = others.length + 1;
  const P = inp.playoffs.teams;
  const B = nextPow2(P), byes = B - P, rounds = Math.log2(B);
  const left = chances.length;
  const finalWins = new Map<number, number>();
  let sumWins = 0, make = 0, bye = 0, tiebreak = 0, title = 0;
  const seeds = Array<number>(n).fill(0);
  const reach = Array<number>(rounds).fill(0), won = Array<number>(rounds).fill(0);
  for (let r = 0; r < runs; r++) {
    let w = myW0, t = myT0, l = myL0;
    for (const wk of mine) { const [a, b, c] = wk(rand); w += a; l += b; t += c; }
    sumWins += w; sumLoss += l; sumTies += t;
    finalWins.set(w, (finalWins.get(w) ?? 0) + 1);
    if (!inp.standings) continue;
    const myPts = w + tv * t;
    // Each other team: remaining games as fair coin flips (their rosters are unknown).
    let above = 0, tied = 0, aboveOnTie = 0;
    const myTb = inp.record.tiebreak_value;
    for (const o of others) {
      let ow = o.wins, ot = o.ties ?? 0;
      for (let i = 0; i < left; i++) { const [a, b] = otherWeek(rand); ow += a; ot += b; }
      const pts = ow + tv * ot;
      if (pts > myPts) above++;
      else if (pts === myPts) {
        tied++;
        // Ties are settled by the current tiebreak value when both are known, otherwise by a coin flip.
        const tb = o.tiebreak_value;
        if (tb === undefined || myTb === undefined || tb === myTb) { if (rand() < 0.5) aboveOnTie++; } else if (tb > myTb) aboveOnTie++;
      }
    }
    const seed0 = above + aboveOnTie + 1;
    seeds[Math.min(seed0, n) - 1]!++;
    const inPlayoffs = seed0 <= P;
    if (tied > 0 && above + 1 <= P && above + tied + 1 > P) tiebreak++;
    if (!inPlayoffs) continue;
    make++;
    if (seed0 <= byes) bye++;
    let alive = true;
    for (let k = seed0 <= byes ? 1 : 0; k < rounds && alive; k++) { // a bye skips round one
      reach[k]!++;
      const p = playoffChances[k] ?? playoffChances[playoffChances.length - 1] ?? 0.5;
      if (rand() < p) { won[k]!++; if (k === rounds - 1) title++; } else alive = false;
    }
  }
  const pct = (x: number) => Math.round((x / runs) * 1000) / 10;
  return {
    finalWins,
    summary: {
      expected_final_wins: Math.round((sumWins / runs) * 100) / 100,
      ...(each ? { expected_final_record: { wins: Math.round((sumWins / runs) * 10) / 10, losses: Math.round((sumLoss / runs) * 10) / 10, ties: Math.round((sumTies / runs) * 10) / 10 } } : {}),
      ...(inp.standings ? { playoffs: {
        make_pct: pct(make), bye_pct: pct(bye), seed_pct: seeds.map(pct), tiebreak_decides_pct: pct(tiebreak),
        round_win_pct: reach.map((rc, k) => (rc > 0 ? Math.round((won[k]! / rc) * 1000) / 10 : 0)), title_pct: pct(title),
      } } : {}),
    },
  };
}

/** Each-category leagues (issue #51): the categories a week adds to the record, and what a tied category is worth. */
export interface OutlookEach { categories: number; tieValue: number }

/** Issue #77: the move scored again with the received players tagged OUT with no return date back on `out_a_month`. */
export interface MoveIfOutAMonth { move: NonNullable<OutlookInput["move"]>; players: string[]; back_next_week: string; out_a_month: string }

export function runOutlook(inp: OutlookInput, roster: PlayerRef[], weekWin: WeekWin, seed = 1, each?: OutlookEach, opts?: { moveIfOutAMonth?: MoveIfOutAMonth }): OutlookOutput {
  if (!inp.record || ![inp.record.wins, inp.record.losses].every((x) => Number.isInteger(x) && x >= 0)) throw new Error("outlook.record needs whole wins and losses");
  if (!Array.isArray(inp.remaining) || inp.remaining.length === 0) throw new Error("outlook.remaining must list the weeks you still play (week_start, and the opponent's roster when known)");
  if (inp.remaining.length > 30) throw new Error("outlook.remaining has more than 30 weeks");
  if (!inp.playoffs || !Number.isInteger(inp.playoffs.teams) || inp.playoffs.teams < 1 || !/^\d{4}-\d{2}-\d{2}$/.test(inp.playoffs.first_week ?? "")) throw new Error("outlook.playoffs needs teams and first_week (YYYY-MM-DD, a Monday)");
  if (inp.standings && inp.playoffs.teams > inp.standings.length + 1) throw new Error("outlook.playoffs.teams is larger than the league (standings lists the other teams)");
  const weeks = inp.weeks ?? 2000;
  const runs = inp.runs ?? 5000;
  const assumptions: string[] = [];
  const rounds = Math.log2(nextPow2(inp.playoffs.teams));
  const sim = (r: PlayerRef[]) => {
    const per = inp.remaining.map((w) => ({ w, ...weekWin(w.week_start, r, w.opponent, weeks) }));
    // Playoff opponents are unknown: a typical opponent each round, in the weeks of the bracket.
    const playoff = Array.from({ length: rounds }, (_, k) => weekWin(addDays(inp.playoffs.first_week, 7 * k), r, undefined, weeks).win);
    const eachWeeks = each ? per.map((x) => { if (!x.each) throw new Error("outlook: an each-category league needs each week's category result"); return x.each; }) : undefined;
    const { summary, finalWins } = playOut(inp, per.map((x) => ({ win: x.win, tie: x.tie })), playoff, runs, seed, each && eachWeeks ? { weeks: eachWeeks, categories: each.categories, tieValue: each.tieValue } : undefined);
    return { per, playoff, summary, finalWins };
  };
  const base = sim(roster);
  const pct1 = (x: number) => Math.round(x * 1000) / 10;
  if (base.summary.playoffs) base.summary.playoffs.round_week_win_pct = base.playoff.map(pct1);
  const total = [...base.finalWins.values()].reduce((a, b) => a + b, 0);
  const finalWinsPct = Object.fromEntries([...base.finalWins.entries()].sort((a, b) => a[0] - b[0]).map(([k, v]) => [String(k), Math.round((v / total) * 1000) / 10]));
  const out: OutlookOutput = {
    weeks_left: inp.remaining.length, ...base.summary,
    per_week: base.per.map((x) => ({
      week_start: x.w.week_start, opponent: x.w.opponent && x.w.opponent.length > 0 ? "roster" : "typical",
      win_pct: Math.round(x.win * 100), tie_pct: Math.round(x.tie * 100), games_source: x.source, ...(x.incomplete ? { schedule_incomplete: true as const } : {}),
      ...(x.current ? { current: x.current } : {}),
      ...(each && x.each ? { expected_categories: Math.round(x.each.score * 100) / 100, most_likely: x.each.results[0]?.[0] ?? "" } : {}),
    })),
    ...(each ? { each_category: { categories: each.categories, tie_value: each.tieValue } } : {}),
    schedule_incomplete: base.per.some((x) => x.incomplete),
    final_wins_pct: finalWinsPct, ...(inp.playoffs.tiebreaker ? { tiebreaker: inp.playoffs.tiebreaker } : {}), assumptions,
  };
  if (inp.move) {
    // Issue #79: a name or {name} for each player.
    const norm = (mv: NonNullable<OutlookInput["move"]>) => ({
      ...(mv.add !== undefined ? { add: refOf("outlook.move.add", mv.add) } : {}),
      ...(mv.drop !== undefined ? { drop: nameOf("outlook.move.drop", mv.drop) } : {}),
      ...(mv.give !== undefined ? { give: namesOf("outlook.move.give", mv.give) } : {}),
      ...(mv.get !== undefined ? { get: refsOf("outlook.move.get", mv.get) } : {}),
    });
    const score = (raw: NonNullable<OutlookInput["move"]>) => {
      const mv = norm(raw);
      const drop = new Set([...(mv.drop ? [mv.drop] : []), ...(mv.give ?? [])].map((s) => s.toLowerCase()));
      const next = [...roster.filter((p) => !drop.has(p.name.toLowerCase())), ...(mv.add ? [mv.add] : []), ...(mv.get ?? [])];
      const run = sim(next), m = run.summary;
      const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
      const weekDelta = mean(run.per.map((x, i) => x.win - base.per[i]!.win));
      const roundDelta = mean(run.playoff.map((x, i) => x - base.playoff[i]!));
      const label = [mv.add ? `add ${mv.add.name}` : "", mv.drop ? `drop ${mv.drop}` : "", mv.give?.length ? `give ${mv.give.join(", ")}` : "", mv.get?.length ? `get ${mv.get.map((g) => g.name).join(", ")}` : ""].filter(Boolean).join(", ");
      return {
        label, expected_final_wins: m.expected_final_wins, delta_wins: Math.round((m.expected_final_wins - base.summary.expected_final_wins) * 100) / 100,
        ...(m.expected_final_record ? { expected_final_record: m.expected_final_record } : {}),
        ...(m.playoffs ? {
          playoffs_make_pct: m.playoffs.make_pct, title_pct: m.playoffs.title_pct,
          delta_playoff_points: Math.round((m.playoffs.make_pct - base.summary.playoffs!.make_pct) * 10) / 10,
          delta_title_points: Math.round((m.playoffs.title_pct - base.summary.playoffs!.title_pct) * 10) / 10,
          round_week_win_pct: run.playoff.map(pct1), round_delta_points: pct1(roundDelta),
        } : {}),
        week_delta_points: pct1(weekDelta),
      };
    };
    out.move = score(inp.move);
    // Issue #77: a received player tagged OUT with no return date, out a month; your own roster as in the headline.
    if (opts?.moveIfOutAMonth) {
      const { label: _l, ...alt } = score(opts.moveIfOutAMonth.move);
      out.move.if_out_a_month = { players: opts.moveIfOutAMonth.players, back_next_week: opts.moveIfOutAMonth.back_next_week, out_a_month: opts.moveIfOutAMonth.out_a_month, ...alt };
    }
  }
  assumptions.push(
    `Each remaining week's win chance is the weekly simulation for your roster as it stands (${weeks} simulated weeks each): no future adds, drops, trades or injuries are assumed.`,
    `Season simulated ${runs} times with a fixed seed. Weeks with no schedule in the data use an average week of games and are marked "assumed".`,
  );
  if (each) {
    const r = inp.record, n = r.wins + r.losses + (r.ties ?? 0);
    assumptions.push(`Every category is its own win, loss or tie in this league's standings (${each.categories} a week; a tie counts ${each.tieValue} of a win). Each remaining week adds a category result drawn from that week's simulated results; other teams' categories are fair coin flips, with ties at your average tie rate. Playoff rounds are won by taking more categories.`);
    if (n % each.categories !== 0) assumptions.unshift(`WARNING: your record (${r.wins}-${r.losses}-${r.ties ?? 0}, ${n} results) is not a multiple of ${each.categories} categories. In this league the record counts every category: check that it is the category record from the standings.`);
  }
  if (inp.standings) {
    assumptions.push(
      "Other teams' remaining results are fair coin flips: their rosters are not known, so a team that is strong or weak this season is not credited for it. This understates the gap at the top and bottom of the table.",
      `Seeds are decided by record (a tie counts half). A tie in the record is settled by the league's tiebreaker${inp.playoffs.tiebreaker ? ` (${inp.playoffs.tiebreaker})` : ""} only as far as it is known now; otherwise by a coin flip. "tiebreak_decides_pct" is how often your spot hung on such a tie.`,
      `Playoff rounds use a typical opponent in each round's week (the real opponent is not known until seeding). ${nextPow2(inp.playoffs.teams) - inp.playoffs.teams} top seed(s) get a first-round bye in a bracket of ${nextPow2(inp.playoffs.teams)}.`,
    );
  } else assumptions.push("No standings were given, so only your regular-season wins are projected. Give every other team's record for the playoff chance.");
  return out;
}
