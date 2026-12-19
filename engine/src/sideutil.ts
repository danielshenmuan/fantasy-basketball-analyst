import type { NameResult, PlayerGames, PlayerRef, Scenario } from "./analyze";
import { addDays, availabilityFromHost, DEFAULT_RAMP, gameWeights, gamesWithAvailability, type Availability } from "./availability";
import { assignLineup, fieldDay, parsePositions, pickLineup, slotCount, type Slots } from "./lineup";
import type { Entry } from "./moves";
import { MATCHUP_DOUBTFUL_SHARE, MATCHUP_QUESTIONABLE_SHARE, scaleEntry } from "./pool";

/** Issue #215: the note beside a Questionable or Doubtful player in this week's matchup. */
export const matchupStatusNote = (status: "Questionable" | "Doubtful", share: number) =>
  `${status} on the league page: counted at ${Math.round(share * 100)}% of his output in this week's matchup only (your rule); other tools count him as normal.`;
import { resolvePlayer, unmatchedName, type Snapshot } from "./snapshot";

/** One roster player as a weekly matchup sees him. */
export interface SideRow {
  entry: Entry;
  positions?: string[];
  /** Games he plays in the week (injury window and ramp-up applied). */
  games: number;
  /** Games still to play when the week is under way. */
  left: number;
  active: boolean;
  /** Games lost to the injury window or scenario, and the note to relay. */
  lost: number;
  note?: string;
  av?: Availability;
  /** Issue #109: the user's what-if for him, when one was given (the cards name it). */
  scenario?: Scenario;
  /** Issue #61: marked IL, and back from the injured list by the end of this week. */
  back?: boolean;
  /**
   * Issue #164: tagged OUT on the league page but not in an IL slot. `plays`/`out`: the user's answer; `unanswered`: not asked
   * yet, counted with the host's tag (his return date, else out this week).
   */
  out?: { answer: "plays" | "out" | "unanswered"; return_date?: string };
  /**
   * Issue #87, daily-lock leagues: the games he counts for when each day of the period is fielded on its own (`fieldDay`), over
   * the whole period and over the games still to play. Absent when the side has one lineup for the period.
   */
  counted?: { games: number; left: number };
}

/** Games a lineup player counts for in the period: the days he is fielded (daily-lock leagues), else all his games. */
export const countedGames = (x: SideRow): number => x.counted?.games ?? x.games;
/** The same for the games still to play. */
export const countedLeft = (x: SideRow): number => x.counted?.left ?? x.left;

export interface SideContext {
  snapshot: Snapshot;
  estimated: Map<number, Entry>;
  gamesFor: (team?: string) => number;
  /** Monday of the week, or null when the week has no schedule (games are an average, injury windows cannot be placed). */
  weekStart: string | null;
  /** Last day of the matchup period (issue #43). Default: the Sunday after `weekStart`. */
  weekEnd?: string;
  /** Issue #61: Monday of the week looked at, also when it has no schedule (`weekStart` null). */
  weekOf?: string;
  asOf: string;
  ramp: { games: number; share: number } | false | undefined;
  scenarios: Scenario[];
  slots: Slots;
  /** Names the user says they start. Only for the user's own side. */
  lineup?: string[];
  leftFor?: (team?: string) => number;
  assumptions: string[];
  /**
   * Issue #61 (outlook): a player marked IL whose return date falls by the end of the week is back in the active roster that
   * week. This is the side's roster spots: when the active players then pass it (and the roster as given), the lowest-valued
   * active players sit out the week.
   */
  ilReturns?: number;
  /**
   * Issue #87: the league sets lineups every day. With a day-by-day schedule each day of the period is then fielded on its own,
   * with the players who have a game that day, instead of one lineup for the whole period.
   */
  daily?: boolean;
}

export interface SideResult {
  names: NameResult[];
  rows: SideRow[];
  /** The lineup that counts: the user's own when given, otherwise the best fit. */
  chosen: SideRow[];
  /** When the user gave a lineup: the model's best-fit lineup, if it differs. */
  recommended?: SideRow[];
  slotOf: Map<SideRow, string>;
  playerRows: PlayerGames[];
  /**
   * The lineup to total `chosen` with (`weeklyTotals`): the league's slots, or, when each day is fielded on its own (issue #87),
   * every chosen player at his counted games.
   */
  slots: Slots;
  /** Issue #87, each day fielded on its own: players placed in a counted slot each day of the period. */
  byDay?: Map<string, number>;
}

/** Issue #164: a host tag that means out for now (O, OUT, INJ), not out for the season (OFS) and not questionable or day-to-day. */
export const isOutTag = (tag: string | undefined): boolean => {
  const t = (tag ?? "").trim().toUpperCase();
  return t === "O" || t === "OUT" || t === "INJ";
};

const rampOf = (r: SideContext["ramp"]) => (r === false ? null : (r ?? DEFAULT_RAMP));

/** The availability a scenario implies for the week being looked at. */
export function scenarioAvailability(s: Scenario, firstDay: string, ramp: SideContext["ramp"]): Availability {
  const outFrom = s.out_from ?? firstDay;
  const back = s.returns ?? (s.out_until ? addDays(s.out_until, 1) : null);
  const rp = s.ramp === false ? null : (s.ramp ?? rampOf(ramp));
  return { outFrom, returnDate: back, ...(rp && back ? { ramp: rp } : {}) };
}

/**
 * Resolve one roster for a weekly matchup: names, games per player (with injury windows), who is in the lineup and in which slot.
 * A scenario or the host's injury tag shortens his games; the ramp-up after a return is an assumption and is labelled so.
 */
export function resolveSide(list: PlayerRef[], label: string, side: "you" | "opponent", ctx: SideContext): SideResult {
  const names: NameResult[] = [];
  const rows: SideRow[] = [];
  const scenarioById = new Map<number, Scenario>();
  // Issue #113: a scenario or lineup name that matches no single player goes in `names` too, so the skill stops and asks.
  const otherNames: NameResult[] = [];
  for (const s of ctx.scenarios) {
    if ((s.side ?? "you") !== side) continue;
    const h = resolvePlayer(s.name, ctx.snapshot.players);
    if (h.status === "matched") scenarioById.set(h.player.id, s);
    else {
      ctx.assumptions.push(`WARNING: scenario for "${s.name}" ignored: ${h.status === "ambiguous" ? "could be more than one player" : "not found"}.`);
      otherNames.push(unmatchedName(`${s.name} (scenario)`, h));
    }
  }
  const firstDay = ctx.weekStart ?? ctx.asOf;
  const windowStart = ctx.weekStart && ctx.asOf > ctx.weekStart ? ctx.asOf : firstDay;
  for (const r of list) {
    const hit = resolvePlayer(r.name, ctx.snapshot.players);
    if (hit.status !== "matched") { names.push(unmatchedName(r.name, hit)); continue; }
    names.push({ input: r.name, status: "matched", matched: hit.player.name });
    const e = ctx.estimated.get(hit.player.id);
    if (!e) continue;
    const scen = scenarioById.get(hit.player.id);
    const periodEnd = ctx.weekEnd ?? addDays(ctx.weekStart ?? ctx.weekOf ?? ctx.asOf, 6);
    // Issue #164: a player tagged OUT outside an IL slot is the user's call (asked once, `plays`); IL slots never play; Q plays.
    const outAsk: "plays" | "out" | "unanswered" | undefined = r.status !== "IL" && isOutTag(r.injury) ? (r.plays === true ? "plays" : r.plays === false ? "out" : "unanswered") : undefined;
    const host: { av?: Availability; flag?: string } =
      outAsk === "plays" ? { flag: "OUT on the league page: counted as playing (your answer)" }
        : outAsk === "out" ? { av: { outFrom: windowStart, returnDate: addDays(periodEnd, 1) }, flag: "OUT on the league page: counted out for this matchup (your answer)" }
          : availabilityFromHost(r.injury, r.return_date, windowStart, rampOf(ctx.ramp), ctx.weekStart && ctx.weekEnd ? { start: ctx.weekStart, end: ctx.weekEnd } : undefined);
    // A scenario with no out_from that returns after the week ends loses the whole week, including days already past.
    const scenFrom = scen && ctx.weekStart && !scen.out_from && scenarioAvailability(scen, windowStart, ctx.ramp).returnDate !== null && scenarioAvailability(scen, windowStart, ctx.ramp).returnDate! > (ctx.weekEnd ?? addDays(ctx.weekStart, 6)) ? ctx.weekStart : windowStart;
    const av = scen ? scenarioAvailability(scen, scenFrom, ctx.ramp) : host.av;
    const teamGames = ctx.gamesFor(e.team);
    let games = teamGames, lost = 0, note: string | undefined;
    if (av && ctx.weekStart) {
      const g = gamesWithAvailability(ctx.snapshot, e.team, ctx.weekStart, teamGames, av, ctx.weekEnd);
      games = g.games; lost = Math.max(0, teamGames - g.games);
      if (g.approximate) ctx.assumptions.push(`${hit.player.name}: the data has no day-by-day schedule, so his games lost are spread evenly over the week (approximate).`);
    } else if (av) ctx.assumptions.push(`${hit.player.name}: no schedule for this week, so his injury window is not applied.`);
    if (scen) note = `YOUR ASSUMPTION (not a measured fact): ${scen.returns ? `back ${scen.returns}` : scen.out_until ? `out through ${scen.out_until}` : "out for the week"}${av?.ramp ? `, output ${Math.round(av.ramp.share * 100)}% for his first ${av.ramp.games} games back (also an assumption)` : ""}`;
    else if (host.flag) note = host.flag;
    let left = ctx.leftFor ? (teamGames > 0 ? ctx.leftFor(e.team) * (games / teamGames) : 0) : 0;
    if (ctx.leftFor && av && ctx.weekStart && teamGames > 0) {
      // Issue #56: with a day-by-day schedule, his games left are his team's last `games_left` games as he plays them (an injury
      // window that covers the rest of the period leaves none), so the count matches the host's "Remaining".
      const g = gameWeights(ctx.snapshot, e.team, ctx.weekStart, teamGames, av, ctx.weekEnd);
      if (!g.approximate) left = g.games.slice(Math.max(0, g.games.length - ctx.leftFor(e.team))).reduce((u, x) => u + x.w, 0);
    }
    const end = ctx.weekEnd ?? addDays(ctx.weekStart ?? ctx.weekOf ?? ctx.asOf, 6);
    const back = r.status === "IL" && ctx.ilReturns !== undefined && !scen && av?.returnDate != null && av.returnDate <= end;
    const out = outAsk && !scen ? { out: { answer: outAsk, ...(r.return_date ? { return_date: r.return_date } : {}) } } : {};
    // Issue #215 (Daniel, Dec 18; replaces #197's half): in this matchup only, a player the host lists Questionable counts at
    // MATCHUP_QUESTIONABLE_SHARE of his output and one listed Doubtful at MATCHUP_DOUBTFUL_SHARE, unless a scenario says otherwise.
    const tag = r.status !== "IL" && !scen ? (r.injury ?? "").trim().toUpperCase() : "";
    const share = tag === "DOUBTFUL" || tag === "D" ? MATCHUP_DOUBTFUL_SHARE : tag === "Q" || tag === "QUESTIONABLE" ? MATCHUP_QUESTIONABLE_SHARE : 1;
    if (share < 1) note = matchupStatusNote(tag === "D" || tag === "DOUBTFUL" ? "Doubtful" : "Questionable", share);
    rows.push({ entry: share < 1 ? { ...scaleEntry(e, share), value: e.value * share } : e, positions: parsePositions(r.positions), games, left, active: r.status !== "IL" || back, lost, note, av, ...(scen ? { scenario: scen } : {}), ...(back ? { back } : {}), ...out });
  }
  if (ctx.ilReturns !== undefined && rows.some((x) => x.back)) {
    const cap = Math.max(ctx.ilReturns, rows.filter((x) => x.active && !x.back).length);
    const act = rows.filter((x) => x.active).sort((a, b) => b.entry.value - a.entry.value);
    const backNames = rows.filter((x) => x.back).map((x) => x.entry.name).join(", ");
    for (const x of act.slice(cap)) { x.active = false; x.note = `left out of the active roster this week: ${backNames} back from IL`; }
  }
  const missing = names.filter((n) => n.status !== "matched").length;
  if (missing > 0) ctx.assumptions.push(`${missing} player(s) in the ${label} roster could not be matched and are left out of the weekly totals.`);
  names.push(...otherNames);

  const active = rows.filter((x) => x.active);
  const perDay = ctx.daily && !(ctx.lineup && ctx.lineup.length > 0) ? fieldDays(active, ctx) : undefined;
  if (perDay) return { names, rows, ...perDay, playerRows: playerRowsOf(rows, perDay.slotOf, ctx, (x) => (ctx.leftFor ? countedLeft(x) : countedGames(x)) > 0) };
  const seatable = active.map((x) => ({ x, value: x.entry.value, positions: x.positions, games: x.games }));
  const best = pickLineup(seatable, ctx.slots).map((s) => s.x);
  let chosen = best, recommended: SideRow[] | undefined;
  if (ctx.lineup && ctx.lineup.length > 0) {
    const ids = new Set<number>();
    for (const n of ctx.lineup) {
      const h = resolvePlayer(n, ctx.snapshot.players);
      if (h.status === "matched") ids.add(h.player.id);
      else {
        ctx.assumptions.push(`WARNING: lineup player "${n}" ${h.status === "ambiguous" ? "could be more than one player" : "was not found"}; left out of your lineup.`);
        names.push(unmatchedName(`${n} (lineup)`, h));
      }
    }
    const mine = active.filter((x) => ids.has(x.entry.id)).sort((a, b) => b.entry.value - a.entry.value);
    if (mine.length > slotCount(ctx.slots)) throw new Error(`matchup.lineup lists ${mine.length} players but the league has ${slotCount(ctx.slots)} lineup slots`);
    if (typeof ctx.slots !== "number") {
      const seated = assignLineup(mine.map((x) => ({ x, value: x.entry.value, positions: x.positions })), ctx.slots);
      if (seated.length < mine.length) throw new Error(`matchup.lineup cannot be seated in the league's slots: ${mine.filter((x) => !seated.some((s) => s.player.x === x)).map((x) => x.entry.name).join(", ")} fit no open slot`);
    }
    chosen = mine;
    if (best.length !== mine.length || best.some((b) => !mine.includes(b))) recommended = best;
  }
  const slotOf = new Map<SideRow, string>();
  if (typeof ctx.slots !== "number") for (const a of assignLineup(chosen.map((x) => ({ x, value: x.entry.value, positions: x.positions })), ctx.slots)) slotOf.set(a.player.x, a.slot);
  const counted = new Set(chosen);
  return { names, rows, chosen, recommended, slotOf, playerRows: playerRowsOf(rows, slotOf, ctx, (x) => counted.has(x)), slots: ctx.slots };
}

function playerRowsOf(rows: SideRow[], slotOf: Map<SideRow, string>, ctx: SideContext, isCounted: (x: SideRow) => boolean): PlayerGames[] {
  return rows.map((x) => ({
    name: x.entry.name, team: x.entry.team ?? null, games: Math.round(x.games * 100) / 100,
    ...(ctx.leftFor ? { games_left: Math.round(x.left * 100) / 100 } : {}),
    counted: isCounted(x),
    ...(slotOf.has(x) ? { slot: slotOf.get(x) } : {}),
    ...(x.active ? {} : { status: "IL" as const }),
    ...(x.lost > 0 ? { games_lost: Math.round(x.lost * 100) / 100 } : {}),
    ...(x.note ? { note: x.note } : {}),
  })).sort((a, b) => Number(b.counted) - Number(a.counted) || b.games - a.games);
}

/**
 * Issue #87: each day of the period fielded on its own (`fieldDay`): only players with a game that day fill a slot, the most
 * games possible are counted, and a player's games are the days he is placed. A player's games still to play are his team's last
 * `games_left` games, as in `left`. Undefined when a day cannot be placed (no schedule, or a team without game dates).
 */
function fieldDays(active: SideRow[], ctx: SideContext): Pick<SideResult, "chosen" | "slotOf" | "slots" | "byDay"> | undefined {
  if (!ctx.weekStart || !ctx.snapshot.schedule?.days) return undefined;
  const end = ctx.weekEnd ?? addDays(ctx.weekStart, 6);
  const on: { x: SideRow; value: number; positions?: string[]; w: Map<string, number>; left: Set<string> }[] = [];
  for (const x of active) {
    const g = gameWeights(ctx.snapshot, x.entry.team, ctx.weekStart, ctx.gamesFor(x.entry.team), x.av, end);
    if (g.approximate) return undefined;
    const left = ctx.leftFor ? g.games.slice(Math.max(0, g.games.length - ctx.leftFor(x.entry.team))) : [];
    on.push({ x, value: x.entry.value, positions: x.positions, w: new Map(g.games.map((d) => [d.date, d.w])), left: new Set(left.map((d) => d.date)) });
  }
  const games = new Map<SideRow, { games: number; left: number }>(active.map((x) => [x, { games: 0, left: 0 }]));
  const slotDays = new Map<SideRow, Map<string, number>>();
  const byDay = new Map<string, number>();
  for (let day = ctx.weekStart; day <= end; day = addDays(day, 1)) {
    const picks = fieldDay(on, ctx.slots, (p) => p.w.get(day) ?? 0);
    byDay.set(day, picks.length);
    for (const { player: p, slot } of picks) {
      const w = p.w.get(day)!, c = games.get(p.x)!, isLeft = p.left.has(day);
      c.games += w;
      if (isLeft) c.left += w;
      // The slot shown is the one he fills most often over the days that count (the days left, in a live period).
      if (slot && (!ctx.leftFor || isLeft)) {
        const m = slotDays.get(p.x) ?? new Map<string, number>();
        m.set(slot, (m.get(slot) ?? 0) + 1);
        slotDays.set(p.x, m);
      }
    }
  }
  for (const x of active) x.counted = games.get(x)!;
  const chosen = active.filter((x) => x.counted!.games > 0).sort((a, b) => b.entry.value - a.entry.value);
  const slotOf = new Map<SideRow, string>();
  for (const [x, m] of slotDays) slotOf.set(x, [...m].sort((a, b) => b[1] - a[1])[0]![0]);
  return { chosen, slotOf, slots: Math.max(1, chosen.length), byDay };
}

/** Issue #164: a player tagged OUT outside an IL slot, as the matchup asks about him. */
export interface OutQuestionPlayer { name: string; side: "you" | "opponent"; team: string | null; return_date?: string; answer: "plays" | "out" | "unanswered" }
export interface OutQuestion {
  /** One question listing every unanswered player, for the skill to ask once. Absent when everyone is answered. */
  question?: string;
  players: OutQuestionPlayer[];
  /** Card lines naming who was assumed in or out. */
  lines: string[];
}

/**
 * Issue #164: every non-IL player tagged OUT on either roster. The matchup counts such a player only once the user has said
 * whether he plays (`plays` on the player); until then it counts him with the host's tag and returns this question to ask.
 * Questionable players are counted as playing and IL-slot players as out, with no question.
 */
export function outQuestion(me: SideResult, opp?: SideResult): OutQuestion | undefined {
  const players: OutQuestionPlayer[] = [];
  for (const [res, side] of [[me, "you"], [opp, "opponent"]] as const)
    for (const r of res?.rows ?? []) if (r.out) players.push({ name: r.entry.name, side, team: r.entry.team ?? null, ...(r.out.return_date ? { return_date: r.out.return_date } : {}), answer: r.out.answer });
  if (!players.length) return undefined;
  const label = (p: OutQuestionPlayer) => `${p.name}${p.side === "opponent" ? " (them)" : ""}`;
  const open = players.filter((p) => p.answer === "unanswered");
  const lines = players.map((p) => p.answer === "plays" ? `${label(p)} is tagged OUT: counted as playing, as you said.`
    : p.answer === "out" ? `${label(p)} is tagged OUT: counted out this matchup, as you said.`
      : `${label(p)} is tagged OUT${p.return_date ? ` (return ${p.return_date})` : ""}: not confirmed with you, counted with the league page's tag.`);
  return {
    ...(open.length ? { question: `Is ${open.length === 1 ? "this player" : "any of these players"} tagged OUT (not in an IL slot) playing this matchup? ${open.map(label).join(", ")}. Tell me who to count as playing.` } : {}),
    players, lines,
  };
}
