#!/usr/bin/env node

// src/yahoo/server.ts
import { createInterface } from "node:readline";

// src/ilroom.ts
var normTag = (t) => {
  const x = (t ?? "").trim().toUpperCase();
  return /\bSEASON\b/.test(x) ? "OFS" : x === "DAY-TO-DAY" ? "DTD" : x === "QUESTIONABLE" ? "Q" : x;
};
var GENERIC = { OUT: ["O", "INJ", "OFS", "IL"], DTD: ["D", "Q", "GTD"], GTD: ["D", "Q", "DTD"] };
function ilEligible(tag, eligible) {
  const t = normTag(tag);
  if (!t || !eligible?.length)
    return false;
  const list = new Set(eligible.map(normTag));
  if (list.has(t))
    return true;
  if (GENERIC[t]?.some((x) => list.has(x)))
    return true;
  return [...list].some((g) => GENERIC[g]?.includes(t));
}
function placeReceived(list, ownRoster, sentIL, league) {
  const slots = league.il_slots;
  let used = ownRoster.filter((r) => r.status === "IL").length - sentIL;
  const full = [];
  const il = list.map((e) => {
    const wasIL = e.ref?.status === "IL";
    if (!e.out && !wasIL)
      return false;
    if (!wasIL && !ilEligible(e.ref?.injury, league.il_eligible_statuses))
      return false;
    if (slots === undefined ? wasIL : used < slots) {
      used++;
      return true;
    }
    if (slots !== undefined)
      full.push(e.name);
    return false;
  });
  return { il, full };
}
var ilFullNote = (names) => `IL full: you'd need to free a spot for ${names.join(", ")}.`;

// src/types.ts
var CATEGORIES = ["PTS", "REB", "AST", "STL", "BLK", "3PM", "FG%", "FT%", "TO"];

// src/simulate.ts
var RATE_CATEGORIES = [["FG%", "fgm", "fga"], ["FT%", "ftm", "fta"]];
var DEFAULT_PICK_WEIGHTS = [0.45, 0.25, 0.15, 0.1, 0.05];
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = a + 1831565813 >>> 0;
    let t = a;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function pickIndex(n, weights, rand) {
  const k = Math.min(n, weights.length);
  let total = 0;
  for (let i = 0;i < k; i++)
    total += weights[i];
  let r = rand() * total;
  for (let i = 0;i < k; i++) {
    r -= weights[i];
    if (r <= 0)
      return i;
  }
  return k - 1;
}
function simulateBenchmark(players, settings, opts = {}) {
  const { teams, rosterSpots } = settings;
  const leagues = opts.leagues ?? 500;
  const weights = opts.pickWeights ?? DEFAULT_PICK_WEIGHTS;
  const poolSize = teams * rosterSpots;
  const lineupSlots = Math.max(1, Math.min(rosterSpots, opts.lineupSlots ?? rosterSpots));
  const pool = [...players].sort((a, b) => b.total - a.total).slice(0, poolSize);
  if (pool.length < poolSize)
    throw new Error(`simulateBenchmark: need ${poolSize} players, got ${pool.length}`);
  const rand = mulberry32(opts.seed ?? 1);
  const sums = Object.fromEntries(CATEGORIES.map((c) => [c, []]));
  const ratesAsRates = pool.every((p) => p.shots !== undefined);
  for (let l = 0;l < leagues; l++) {
    const remaining = pool.slice();
    const team = Array.from({ length: teams }, () => []);
    for (let round = 0;round < rosterSpots; round++) {
      for (let k = 0;k < teams; k++) {
        const t = round % 2 === 0 ? k : teams - 1 - k;
        const [p] = remaining.splice(pickIndex(remaining.length, weights, rand), 1);
        team[t].push(p);
      }
    }
    for (const t of team) {
      const lineup = t.sort((a, b) => b.total - a.total).slice(0, lineupSlots);
      for (const c of CATEGORIES)
        sums[c].push(lineup.reduce((s, p) => s + p.z[c], 0));
      if (ratesAsRates)
        for (const [c, made, att] of RATE_CATEGORIES) {
          const a = lineup.reduce((s, p) => s + p.shots[att], 0);
          sums[c][sums[c].length - 1] = a > 0 ? lineup.reduce((s, p) => s + p.shots[made], 0) / a : 0;
        }
    }
  }
  for (const c of CATEGORIES)
    sums[c].sort((a, b) => a - b);
  const poolMean = Object.fromEntries(CATEGORIES.map((c) => [c, pool.reduce((t, p) => t + p.z[c], 0) / pool.length]));
  const mean = (k) => pool.reduce((t, p) => t + p.shots[k], 0) / pool.length;
  return {
    settings,
    leagues,
    pickWeights: weights,
    lineupSlots,
    teamSums: sums,
    poolMean,
    ratesAsRates,
    ...ratesAsRates ? { poolMeanShots: { fgm: mean("fgm"), fga: mean("fga"), ftm: mean("ftm"), fta: mean("fta") } } : {}
  };
}

// src/lineup.ts
var ANY_POSITION = "*";
var norm = (s) => s.trim().toUpperCase().replace(/[^A-Z]/g, "");
var NON_LINEUP = new Set(["BN", "BENCH", "IL", "ILP", "IR", "NA"]);
function slotCount(s) {
  return typeof s === "number" ? s : s.length;
}
function parseSlots(raw) {
  const out = [];
  const bad = [];
  for (const r of raw) {
    const n = norm(r);
    if (NON_LINEUP.has(n)) {
      bad.push(`${r} (bench and injured-list slots are not lineup slots)`);
      continue;
    }
    const canon = n === "UTILITY" || n === "FLEX" || n === "UT" ? "UTIL" : n === "CTR" ? "C" : n;
    if (!KNOWN.has(canon)) {
      bad.push(r);
      continue;
    }
    out.push(canon);
  }
  if (bad.length)
    throw new Error(`unsupported lineup slots: ${bad.join(", ")}. Supported: PG SG G SF PF F C UTIL`);
  if (out.length < 1 || out.length > 20)
    throw new Error("lineup slots must list from 1 to 20 starting slots");
  return out;
}
var KNOWN = new Set(["PG", "SG", "G", "SF", "PF", "F", "C", "UTIL"]);
var FILLS = {
  PG: ["PG"],
  SG: ["SG"],
  G: ["PG", "SG"],
  SF: ["SF"],
  PF: ["PF"],
  F: ["SF", "PF"],
  C: ["C"]
};
function parsePositions(raw) {
  if (raw === undefined)
    return;
  const list = Array.isArray(raw) ? raw : raw.split(/[,/\s]+/);
  const out = [];
  for (const r of list) {
    const n = r === ANY_POSITION ? r : norm(r);
    if (n === ANY_POSITION || ["PG", "SG", "SF", "PF", "C"].includes(n)) {
      if (!out.includes(n))
        out.push(n);
    } else if (n === "G")
      for (const x of ["PG", "SG"]) {
        if (!out.includes(x))
          out.push(x);
      }
    else if (n === "F")
      for (const x of ["SF", "PF"]) {
        if (!out.includes(x))
          out.push(x);
      }
  }
  return out.length ? out : undefined;
}
function eligible(slot, positions) {
  if (slot === "UTIL")
    return true;
  if (!positions || positions.length === 0)
    return false;
  if (positions.includes(ANY_POSITION))
    return true;
  const ok = FILLS[slot];
  return !!ok && positions.some((p) => ok.includes(p));
}
function seat(players, idx, slots) {
  const slotOf = Array(slots.length).fill(-1);
  const tryPlayer = (p, seen) => {
    for (let s = 0;s < slots.length; s++) {
      if (seen[s] || !eligible(slots[s], players[p].positions))
        continue;
      seen[s] = true;
      if (slotOf[s] < 0 || tryPlayer(slotOf[s], seen)) {
        slotOf[s] = p;
        return true;
      }
    }
    return false;
  };
  for (const p of idx)
    if (!tryPlayer(p, Array(slots.length).fill(false)))
      return null;
  return slotOf;
}
function assignLineup(players, slots) {
  if (typeof slots === "number")
    return [...players].sort((a, b) => b.value - a.value).slice(0, slots).map((p) => ({ player: p, slot: "" }));
  const order = players.map((_, i) => i).filter((i) => !(players[i].games !== undefined && players[i].games <= 0)).sort((a, b) => players[b].value - players[a].value);
  const kept = [];
  for (const i of order) {
    if (kept.length >= slots.length)
      break;
    if (seat(players, [...kept, i], slots))
      kept.push(i);
  }
  const slotOf = seat(players, kept, slots) ?? [];
  const out = [];
  slotOf.forEach((p, s) => {
    if (p >= 0)
      out.push({ player: players[p], slot: slots[s] });
  });
  return out.sort((a, b) => b.player.value - a.player.value);
}
function fieldDay(players, slots, gamesOn) {
  return assignLineup(players.filter((p) => gamesOn(p) > 0), slots);
}
function pickLineup(players, slots) {
  return assignLineup(players, slots).map((a) => a.player);
}
function unfilledSlots(players, slots) {
  const slotOf = Array(slots.length).fill(-1);
  const tryPlayer = (p, seen) => {
    for (let s = 0;s < slots.length; s++) {
      if (seen[s] || !eligible(slots[s], players[p].positions))
        continue;
      seen[s] = true;
      if (slotOf[s] < 0 || tryPlayer(slotOf[s], seen)) {
        slotOf[s] = p;
        return true;
      }
    }
    return false;
  };
  for (let p = 0;p < players.length; p++)
    tryPlayer(p, Array(slots.length).fill(false));
  return slots.filter((_, s) => slotOf[s] < 0);
}

// src/period.ts
var ordinary = (start) => ({ start, end: addDays(start, 6), days: 7, weeks: 1 });
function checkPeriods(list, label) {
  if (list === undefined)
    return [];
  if (!Array.isArray(list))
    throw new Error(`${label} must be a list of {start, end} dates`);
  return list.map((p, i) => {
    const s = p?.start, e = p?.end;
    if (typeof s !== "string" || typeof e !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s) || !/^\d{4}-\d{2}-\d{2}$/.test(e))
      throw new Error(`${label}[${i}] needs start and end as YYYY-MM-DD`);
    const d = diffDays(s, e) + 1;
    if (d < 1 || d > 28)
      throw new Error(`${label}[${i}]: end must be on or after start and the period at most 28 days`);
    return { start: s, end: e };
  });
}
function periodFrom(start, end) {
  const days = diffDays(start, end) + 1;
  return { start, end, days, weeks: days / 7 };
}
function periodAt(weekStart, periods, periodEnd) {
  if (periodEnd) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(periodEnd))
      throw new Error("matchup.period_end must be YYYY-MM-DD");
    const p = periodFrom(weekStart, periodEnd);
    if (p.days < 1 || p.days > 28)
      throw new Error(`matchup.period_end (${periodEnd}) must be on or after week_start (${weekStart}) and at most 28 days after it`);
    return p;
  }
  const hit = periods.find((p) => weekStart >= p.start && weekStart <= p.end);
  return hit ? periodFrom(hit.start, hit.end) : ordinary(weekStart);
}
function mergeIntoPeriods(weeks, periods) {
  const out = [];
  for (const w of weeks) {
    const p = periodAt(w.start, periods);
    const last = out[out.length - 1];
    if (last && p.start === last.start && p.days > 7) {
      for (const [t, n] of Object.entries(w.games))
        last.games[t] = (last.games[t] ?? 0) + n;
      if (w.tbd_slots)
        last.tbd_slots = (last.tbd_slots ?? 0) + w.tbd_slots;
      continue;
    }
    if (p.days > 7 && w.start !== p.start) {
      out.push({ ...w, games: { ...w.games }, end: p.end, weeks: periodFrom(w.start, p.end).weeks });
      continue;
    }
    out.push({ ...w, games: { ...w.games }, end: p.days > 7 ? p.end : addDays(w.start, 6), weeks: p.days > 7 ? p.weeks : 1 });
  }
  return out;
}
function periodGames(snapshot, weeks, p) {
  const days = snapshot.schedule?.days;
  if (days && Object.keys(days).some((d) => d >= p.start && d <= p.end)) {
    const games = {};
    let tbd = 0;
    const tbdDays = [];
    for (let d = p.start;d <= p.end; d = addDays(d, 1)) {
      for (const t of days[d] ?? [])
        games[t] = (games[t] ?? 0) + 1;
      const n = snapshot.schedule?.tbd_days?.[d] ?? 0;
      if (n) {
        tbd += n;
        tbdDays.push(d);
      }
    }
    if (tbd === 0) {
      for (const w of weeks)
        if (w.start > addDays(p.start, -7) && w.start <= p.end)
          tbd += w.tbd_slots ?? 0;
    }
    return { games, tbd, tbdDays };
  }
  const inP = weeks.filter((w) => w.start >= p.start && w.start <= p.end);
  if (inP.length === 0)
    return null;
  const games = {};
  let tbd = 0;
  for (const w of inP) {
    for (const [t, n] of Object.entries(w.games))
      games[t] = (games[t] ?? 0) + n;
    tbd += w.tbd_slots ?? 0;
  }
  return { games, tbd, tbdDays: [] };
}
var periodLuck = (weeks) => weeks === 1 ? 1 : 1 / Math.sqrt(weeks);
var PERIOD_LUCK_NOTE = (p) => `This matchup period runs ${p.days} days (${p.start} to ${p.end}), not one week: games, the share left and luck all cover the whole period. ` + `Luck over the period is the one-week luck times ${periodLuck(p.weeks).toFixed(2)} (1 / sqrt(${+p.weeks.toFixed(2)} weeks)): measured on 2025-26 game logs, where two-week luck was 0.69 to 0.74 of one week's across categories.`;
var PERIOD_TBD_NOTE = (n, p, tbdDays) => `WARNING: ${n} game slot(s) in this matchup period (${p.start} to ${p.end}${tbdDays.length ? `; on ${tbdDays.join(", ")}` : ""}) are still "TBD" in the NBA schedule (NBA Cup knockout games whose teams are not known yet). ` + `They are counted for nobody: no player gets a game for them, so the teams that end up playing them have game counts that are too low by one each. Treat these numbers as rougher, and run again once the teams are known.`;

// src/matchup.ts
var DEFAULT_WEEK_GAMES = 3.4;
var DEFAULT_WEEKS = 1e4;
var LUCK_REFERENCE_SLOTS = 13;
var luckScale = (slots) => Math.sqrt(LUCK_REFERENCE_SLOTS / slots);
var WEEKLY_LUCK = { pts: 0.08, reb: 0.09, ast: 0.11, stl: 0.17, blk: 0.23, fg3m: 0.14, tov: 0.13 };
var WEEKLY_LUCK_PCT = { fg: 0.024, ft: 0.041 };
var LUCK_CORRELATION = [
  [1, 0.29, 0.2, 0.1, 0.11, 0.63, 0.14],
  [0.29, 1, 0.24, 0.1, 0.17, 0.11, 0.18],
  [0.2, 0.24, 1, 0.08, 0.1, 0.12, 0.1],
  [0.1, 0.1, 0.08, 1, 0.07, 0.03, 0.1],
  [0.11, 0.17, 0.1, 0.07, 1, 0.05, 0.02],
  [0.63, 0.11, 0.12, 0.03, 0.05, 1, 0.08],
  [0.14, 0.18, 0.1, 0.1, 0.02, 0.08, 1]
];
var COUNT_KEYS = ["pts", "reb", "ast", "stl", "blk", "fg3m", "tov"];
function cholesky(m) {
  const n = m.length;
  const L = Array.from({ length: n }, () => Array(n).fill(0));
  for (let i = 0;i < n; i++)
    for (let j = 0;j <= i; j++) {
      let s = m[i][j];
      for (let k = 0;k < j; k++)
        s -= L[i][k] * L[j][k];
      if (i === j) {
        if (s <= 0)
          throw new Error("LUCK_CORRELATION is not positive definite");
        L[i][j] = Math.sqrt(s);
      } else
        L[i][j] = s / L[j][j];
    }
  return L;
}
var LUCK_L = cholesky(LUCK_CORRELATION);
function weeklyTotals(players, slots) {
  const lineup = pickLineup(players, slots);
  const t = { pts: 0, reb: 0, ast: 0, stl: 0, blk: 0, fg3m: 0, tov: 0, fgm: 0, fga: 0, ftm: 0, fta: 0 };
  for (const p of lineup) {
    const { averages: a, games: g } = p;
    t.pts += a.pts * g;
    t.reb += a.reb * g;
    t.ast += a.ast * g;
    t.stl += a.stl * g;
    t.blk += a.blk * g;
    t.fg3m += a.fg3m * g;
    t.tov += a.turnovers * g;
    t.fgm += (a.fgm ?? a.fga * a.fg_pct) * g;
    t.fga += a.fga * g;
    t.ftm += (a.ftm ?? a.fta * a.ft_pct) * g;
    t.fta += a.fta * g;
  }
  return t;
}
var DEFAULT_TIE_VALUE = 0.5;

class EachTally {
  tieValue;
  w = 0;
  l = 0;
  t = 0;
  n = 0;
  res = new Map;
  constructor(tieValue) {
    this.tieValue = tieValue;
  }
  add(won, lost, tied) {
    this.w += won;
    this.l += lost;
    this.t += tied;
    this.n++;
    const k = `${won}-${lost}-${tied}`;
    this.res.set(k, (this.res.get(k) ?? 0) + 1);
  }
  result() {
    const n = Math.max(1, this.n);
    return {
      wins: this.w / n,
      losses: this.l / n,
      ties: this.t / n,
      score: (this.w + this.tieValue * this.t) / n,
      tieValue: this.tieValue,
      results: [...this.res.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k, v]) => [k, v / n])
    };
  }
}
function gaussian(rand) {
  let spare = null;
  return () => {
    if (spare !== null) {
      const s = spare;
      spare = null;
      return s;
    }
    let u = 0;
    while (u === 0)
      u = rand();
    const v = rand(), r = Math.sqrt(-2 * Math.log(u));
    spare = r * Math.sin(2 * Math.PI * v);
    return r * Math.cos(2 * Math.PI * v);
  };
}
function outcome(t, luck, g, scale) {
  const cnt = COUNT_KEYS.map((k) => t[k]);
  let fg = t.fga > 0 ? t.fgm / t.fga : 0, ft = t.fta > 0 ? t.ftm / t.fta : 0;
  if (luck) {
    const z = COUNT_KEYS.map(() => g());
    COUNT_KEYS.forEach((k, i) => {
      const c = LUCK_L[i].reduce((s, v, j) => s + v * z[j], 0);
      cnt[i] = Math.max(0, cnt[i] * (1 + WEEKLY_LUCK[k] * scale * c));
    });
    fg = Math.min(1, Math.max(0, fg + WEEKLY_LUCK_PCT.fg * scale * g()));
    ft = Math.min(1, Math.max(0, ft + WEEKLY_LUCK_PCT.ft * scale * g()));
  }
  return { cnt, fg, ft };
}
function scaledTotals(t, k) {
  const o = { ...t };
  for (const key of Object.keys(o))
    o[key] = t[key] * k;
  return o;
}
function finalOutcome(side, luck, g, scale) {
  const { banked, remaining: rem, share } = side;
  const o = outcome(rem, luck && share > 0, g, share > 0 ? scale / Math.sqrt(share) : scale);
  const cnt = o.cnt.map((v, i) => v + banked[COUNT_KEYS[i]]);
  const fga = banked.fga + rem.fga, fta = banked.fta + rem.fta;
  return {
    cnt,
    fg: fga > 0 ? (banked.fgm + o.fg * rem.fga) / fga : 0,
    ft: fta > 0 ? (banked.ftm + o.ft * rem.fta) / fta : 0
  };
}
var CAT_ORDER = ["PTS", "REB", "AST", "STL", "BLK", "3PM", "TO", "FG%", "FT%"];
function simulateWeeks(me, opponents, opts = {}) {
  if (opponents.length === 0)
    throw new Error("simulateWeeks: no opponents");
  const weeks = opts.weeks ?? DEFAULT_WEEKS;
  const luck = opts.luck ?? true;
  const rand = mulberry32(opts.seed ?? 1);
  const g = gaussian(rand);
  const scale = luckScale(opts.slots ?? LUCK_REFERENCE_SLOTS) * periodLuck(opts.periodWeeks ?? 1);
  const wins = Array(9).fill(0), ties = Array(9).fill(0);
  const dist = Array(10).fill(0);
  let weekWins = 0, puntWins = 0;
  const punted = CAT_ORDER.map((c) => Boolean(opts.punt?.includes(c)));
  const each = opts.eachCategory ? new EachTally(opts.eachCategory.tieValue) : undefined;
  for (let w = 0;w < weeks; w++) {
    const opp = opponents[opponents.length === 1 ? 0 : Math.floor(rand() * opponents.length)];
    const pr = opts.progress;
    const a = pr ? finalOutcome(pr.me, luck, g, scale) : outcome(me, luck, g, scale);
    const b = pr ? finalOutcome(pr.opponent, luck, g, scale) : outcome(opp, luck, g, scale);
    if (each)
      for (let i = 0;i < 7; i++) {
        a.cnt[i] = Math.round(a.cnt[i]);
        b.cnt[i] = Math.round(b.cnt[i]);
      }
    let won = 0, wonPunt = 0, tied = 0;
    for (let i = 0;i < 7; i++) {
      const isTO = i === 6;
      if (isTO ? a.cnt[i] < b.cnt[i] : a.cnt[i] > b.cnt[i]) {
        wins[i]++;
        won++;
        if (punted[i])
          wonPunt++;
      } else if (a.cnt[i] === b.cnt[i]) {
        ties[i]++;
        tied++;
      }
    }
    if (a.fg > b.fg) {
      wins[7]++;
      won++;
      if (punted[7])
        wonPunt++;
    } else if (a.fg === b.fg) {
      ties[7]++;
      tied++;
    }
    if (a.ft > b.ft) {
      wins[8]++;
      won++;
      if (punted[8])
        wonPunt++;
    } else if (a.ft === b.ft) {
      ties[8]++;
      tied++;
    }
    each?.add(won, 9 - won - tied, tied);
    dist[won]++;
    if (won >= 5)
      weekWins++;
    if (won - wonPunt >= 5)
      puntWins++;
  }
  const categories = Object.fromEntries(CAT_ORDER.map((c, i) => [c, wins[i] / weeks]));
  const categoryTies = Object.fromEntries(CAT_ORDER.map((c, i) => [c, ties[i] / weeks]));
  return { weeks, categories, categoryTies, weekWin: weekWins / weeks, distribution: dist.map((x) => x / weeks), ...opts.punt ? { puntWeekWin: puntWins / weeks } : {}, ...each ? { each: each.result() } : {} };
}
function typicalOpponents(players, settings, slots, gamesFor, opts = {}) {
  const out = [];
  const day = opts.daily ? dayPicker(opts.daily, slots) : undefined;
  for (const league of opts.rosters ? [opts.rosters] : draftLeagues(players, settings, opts, "typicalOpponents"))
    for (const r of league) {
      if (!day) {
        out.push(weeklyTotals(r.map((p) => ({ averages: p.averages, games: gamesFor(p.team), value: p.value })), slots));
        continue;
      }
      const t = { pts: 0, reb: 0, ast: 0, stl: 0, blk: 0, fg3m: 0, tov: 0, fgm: 0, fga: 0, ftm: 0, fta: 0 };
      day(r, (list) => {
        let pts = 0, reb = 0, ast = 0, stl = 0, blk = 0, fg3m = 0, tov = 0, fgm = 0, fga = 0, ftm = 0, fta = 0;
        for (const { p, g } of list) {
          const a = p.averages;
          pts += a.pts * g;
          reb += a.reb * g;
          ast += a.ast * g;
          stl += a.stl * g;
          blk += a.blk * g;
          fg3m += a.fg3m * g;
          tov += a.turnovers * g;
          fgm += (a.fgm ?? a.fga * a.fg_pct) * g;
          fga += a.fga * g;
          ftm += (a.ftm ?? a.fta * a.ft_pct) * g;
          fta += a.fta * g;
        }
        t.pts += pts;
        t.reb += reb;
        t.ast += ast;
        t.stl += stl;
        t.blk += blk;
        t.fg3m += fg3m;
        t.tov += tov;
        t.fgm += fgm;
        t.fga += fga;
        t.ftm += ftm;
        t.fta += fta;
      });
      out.push(t);
    }
  return out;
}
var draftCache = new WeakMap;
function draftLeagues(players, settings, opts, who) {
  const { teams, rosterSpots } = settings;
  const weights = opts.pickWeights ?? DEFAULT_PICK_WEIGHTS;
  const key = `${teams}|${rosterSpots}|${opts.leagues ?? 300}|${opts.seed ?? 1}|${weights.join(",")}`;
  let byKey = draftCache.get(players);
  if (!byKey)
    draftCache.set(players, byKey = new Map);
  const hit = byKey.get(key);
  if (hit)
    return hit;
  const poolSize = teams * rosterSpots;
  const pool = [...players].sort((a, b) => b.value - a.value).slice(0, poolSize);
  if (pool.length < poolSize)
    throw new Error(`${who}: need ${poolSize} players, got ${pool.length}`);
  const rand = mulberry32((opts.seed ?? 1) + 7919);
  const leagues = [];
  for (let l = 0;l < (opts.leagues ?? 300); l++) {
    const remaining = pool.slice();
    const rosters = Array.from({ length: teams }, () => []);
    for (let round = 0;round < rosterSpots; round++)
      for (let k = 0;k < teams; k++) {
        const t = round % 2 === 0 ? k : teams - 1 - k;
        rosters[t].push(remaining.splice(pickIndex(remaining.length, weights, rand), 1)[0]);
      }
    leagues.push(rosters);
  }
  byKey.set(key, leagues);
  return leagues;
}
function dayPicker(d, slots) {
  const wCache = new Map;
  const wOf = (team) => {
    const k = team ?? "";
    let w = wCache.get(k);
    if (!w) {
      const m = d.on(team);
      wCache.set(k, w = d.days.map((day) => m.get(day) ?? 0));
    }
    return w;
  };
  return (roster, each) => {
    const sorted = [...roster].sort((a, b) => b.value - a.value);
    const ws = sorted.map((p) => wOf(p.team));
    for (let i = 0;i < d.days.length; i++) {
      const list = [];
      for (let j = 0;j < sorted.length && list.length < slots; j++) {
        const g = ws[j][i];
        if (g > 0)
          list.push({ p: sorted[j], g });
      }
      each(list);
    }
  };
}
function mondayOf(isoDate) {
  const d = new Date(isoDate.slice(0, 10) + "T00:00:00Z");
  const back = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - back);
  return d.toISOString().slice(0, 10);
}

// src/nicknames.ts
var NICKNAMES = {
  jjj: ["Jaren Jackson Jr."],
  sga: ["Shai Gilgeous-Alexander"],
  kat: ["Karl-Anthony Towns"],
  ad: ["Anthony Davis"],
  pg13: ["Paul George"],
  cp3: ["Chris Paul"],
  mpj: ["Michael Porter Jr."],
  og: ["OG Anunoby"],
  kcp: ["Kentavious Caldwell-Pope"],
  tjd: ["Trayce Jackson-Davis"],
  kpj: ["Kevin Porter Jr."],
  kd: ["Kevin Durant"],
  lbj: ["LeBron James"],
  dlo: ["D'Angelo Russell"],
  fvv: ["Fred VanVleet"],
  wcj: ["Wendell Carter Jr."],
  jb: ["Jalen Brunson", "Jaylen Brown"],
  melo: ["LaMelo Ball", "Carmelo Anthony"],
  bron: ["LeBron James"],
  "king james": ["LeBron James"],
  steph: ["Stephen Curry"],
  "chef curry": ["Stephen Curry"],
  shai: ["Shai Gilgeous-Alexander"],
  dame: ["Damian Lillard"],
  "dame time": ["Damian Lillard"],
  "the brow": ["Anthony Davis"],
  joker: ["Nikola Jokic"],
  giannis: ["Giannis Antetokounmpo"],
  "greek freak": ["Giannis Antetokounmpo"],
  luka: ["Luka Doncic"],
  wemby: ["Victor Wembanyama"],
  ant: ["Anthony Edwards"],
  "ant man": ["Anthony Edwards"],
  spida: ["Donovan Mitchell"],
  book: ["Devin Booker"],
  trae: ["Trae Young"],
  zion: ["Zion Williamson"],
  bam: ["Bam Adebayo"],
  jrue: ["Jrue Holiday"],
  jamo: ["Jamal Murray"],
  hali: ["Tyrese Haliburton"],
  dray: ["Draymond Green"],
  wiggs: ["Andrew Wiggins"],
  "jimmy buckets": ["Jimmy Butler", "Jimmy Butler III"],
  sabonis: ["Domantas Sabonis"],
  domas: ["Domantas Sabonis"],
  bones: ["Bones Hyland", "Nah'Shon Hyland"]
};

// src/snapshot.ts
function scheduleWeeks(s) {
  const sc = s.schedule;
  if (!sc)
    return [];
  if (sc.weeks && sc.weeks.length) {
    const last = sc.weeks[sc.weeks.length - 1].start;
    return sc.days ? [...sc.weeks, ...scheduleWeeks({ ...s, schedule: { ...sc, weeks: undefined } }).filter((w) => w.start > last)] : sc.weeks;
  }
  const by = new Map;
  for (const date of Object.keys(sc.days ?? {}).sort()) {
    const start = mondayOf(date);
    const w = by.get(start) ?? { start, games: {} };
    for (const t of sc.days[date])
      w.games[t] = (w.games[t] ?? 0) + 1;
    const tbd = sc.tbd_days?.[date];
    if (tbd)
      w.tbd_slots = (w.tbd_slots ?? 0) + tbd;
    by.set(start, w);
  }
  return [...by.values()].sort((a, b) => a.start.localeCompare(b.start));
}
function seasonWeeks(s, first) {
  if (!s.schedule?.days)
    return [];
  return scheduleWeeks({ ...s, schedule: { ...s.schedule, weeks: undefined } }).filter((w) => w.start >= first);
}
function gameDays(s, team, from, to) {
  const days = s.schedule?.days;
  if (!days)
    return null;
  return Object.keys(days).filter((d) => d >= from && d <= to && days[d].includes(team)).sort();
}
var SUFFIXES = new Set(["jr", "sr", "ii", "iii", "iv", "v"]);
function nameTokens(s) {
  const t = s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[.'’,]/g, "").replace(/[-_]/g, " ").split(/\s+/).filter(Boolean);
  return t.filter((x, i) => !(SUFFIXES.has(x) && i > 0));
}
function prefixMatch(q, cand) {
  const used = new Set;
  return q.every((w) => {
    const i = cand.findIndex((c, k) => !used.has(k) && c.startsWith(w));
    if (i < 0)
      return false;
    used.add(i);
    return true;
  });
}
var TEAM_ALIASES = {
  GS: "GSW",
  GOS: "GSW",
  NO: "NOP",
  NOR: "NOP",
  NY: "NYK",
  NYC: "NYK",
  SA: "SAS",
  SAN: "SAS",
  PHO: "PHX",
  WSH: "WAS",
  UTAH: "UTA",
  CHO: "CHA",
  BRK: "BKN",
  NJ: "BKN"
};
var POSITIONS = new Set(["PG", "SG", "SF", "PF", "C", "G", "F", "GF", "FC", "UTIL", "UT"]);
var isTeam = (t, teams) => teams.has(TEAM_ALIASES[t] ?? t);
function splitQuery(query, teams) {
  let name = query, team;
  const paren = name.match(/[(\[]([^)\]]*)[)\]]/);
  if (paren) {
    for (const t of paren[1].split(/[\s,/|-]+/).map((x) => x.toUpperCase()).filter(Boolean))
      if (isTeam(t, teams))
        team = TEAM_ALIASES[t] ?? t;
    name = name.replace(paren[0], " ");
  }
  const words = name.trim().split(/\s+/);
  while (words.length > 1) {
    const w = words[words.length - 1];
    if (!/^[A-Z]{1,4}$/.test(w))
      break;
    if (isTeam(w, teams))
      team ??= TEAM_ALIASES[w] ?? w;
    else if (!POSITIONS.has(w))
      break;
    words.pop();
  }
  return { name: words.join(" "), team };
}
function initialMatch(q, cand) {
  return cand.length > 1 && cand[0].startsWith(q[0]) && prefixMatch(q.slice(1), cand.slice(1));
}
function resolvePlayer(query, players) {
  const teams = new Set(players.map((p) => p.team).filter((t) => !!t));
  const { name, team } = splitQuery(query, teams);
  const q = nameTokens(name);
  if (q.length === 0)
    return { status: "not_found", closest: [] };
  const key = q.join(" ");
  const narrow = (hits) => {
    if (!team || hits.length < 2)
      return hits;
    const t = hits.filter((p) => p.team === team);
    return t.length ? t : hits;
  };
  const pick = (hits) => {
    hits = narrow(hits);
    return hits.length === 1 ? { status: "matched", player: hits[0] } : hits.length > 1 ? { status: "ambiguous", candidates: hits } : { status: "not_found", closest: closestPlayers(key, players) };
  };
  const nick = new Set((NICK_KEYS.get(key) ?? []).map((n) => nameTokens(n).join(" ")));
  const alias = players.filter((p) => (p.aliases ?? []).some((a) => nameTokens(a).join(" ") === key) || nick.has(nameTokens(p.name).join(" ")));
  if (alias.length)
    return pick(alias);
  const exact = players.filter((p) => nameTokens(p.name).join(" ") === key);
  if (exact.length)
    return pick(exact);
  const isInitial = q.length > 1 && q[0].length === 1;
  const hits = players.filter((p) => isInitial ? initialMatch(q, nameTokens(p.name)) : prefixMatch(q, nameTokens(p.name)));
  if (hits.length)
    return pick(hits);
  if (isInitial) {
    const sur = q[q.length - 1];
    const same = players.filter((p) => nameTokens(p.name).slice(1).includes(sur));
    if (same.length) {
      const t = team ? same.filter((p) => p.team === team) : [];
      return { status: "ambiguous", candidates: t.length ? t : same };
    }
  }
  return { status: "not_found", closest: closestPlayers(key, players) };
}
var NICK_KEYS = new Map(Object.entries(NICKNAMES).map(([k, v]) => [nameTokens(k).join(" "), v]));
function lev(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1;i <= a.length; i++) {
    const cur = [i];
    for (let j = 1;j <= b.length; j++)
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
function closestPlayers(key, players, n = 3) {
  if (!key)
    return [];
  const single = !key.includes(" ");
  const rel = (a, b) => lev(a, b) / Math.max(a.length, b.length, 1);
  const scored = players.map((p) => {
    const t = nameTokens(p.name);
    const forms = [t.join(" "), t.join(""), ...single ? t : [], ...(p.aliases ?? []).map((a) => nameTokens(a).join(" "))];
    return { p, d: Math.min(...forms.map((f) => rel(key, f))) };
  });
  scored.sort((a, b) => a.d - b.d || a.p.name.localeCompare(b.p.name));
  return scored.slice(0, n).map((x) => x.p);
}
function historyOf(p) {
  return { player_id: p.id, name: p.name, seasons: p.seasons };
}
var nameRef = (c) => ({ id: c.id, name: c.name, latest_season: c.seasons[0]?.season ?? "" });
function unmatchedName(input, m) {
  return m.status === "ambiguous" ? { input, status: "ambiguous", candidates: m.candidates.map(nameRef) } : { input, status: "not_found", ...m.closest.length ? { closest: m.closest.map(nameRef) } : {} };
}

// src/availability.ts
var DEFAULT_RAMP = { games: 3, share: 0.8 };
var DAY = 86400000;
var addDays = (date, n) => new Date(Date.parse(date + "T00:00:00Z") + n * DAY).toISOString().slice(0, 10);
var diffDays = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / DAY);
function evenDates(weekStart, n, len = 7) {
  return Array.from({ length: n }, (_, i) => addDays(weekStart, Math.min(len - 1, Math.floor((i + 0.5) * len / n))));
}
function gameWeights(snapshot, team, weekStart, teamGames, av, weekEnd = addDays(weekStart, 6)) {
  const real = team ? gameDays(snapshot, team, weekStart, weekEnd) : null;
  const approximate = !real || real.length === 0 && teamGames > 0;
  const dates = !approximate ? real : evenDates(weekStart, Math.round(teamGames), diffDays(weekStart, weekEnd) + 1);
  const back = av?.returnDate ?? null;
  let played = 0;
  if (av && back && av.ramp && back < weekStart && team) {
    const priorDates = gameDays(snapshot, team, back, addDays(weekStart, -1));
    played = priorDates ? priorDates.length : Math.round(teamGames * diffDays(back, weekStart) / 7);
  }
  const games = dates.map((date) => {
    if (!av || date >= av.outFrom && (back === null || date < back))
      return { date, w: av ? 0 : 1 };
    const inRamp = !!(av.ramp && back && date >= back && played < av.ramp.games);
    played++;
    return { date, w: inRamp ? av.ramp.share : 1 };
  });
  return { games, approximate };
}
function gamesWithAvailability(snapshot, team, weekStart, teamGames, av, weekEnd) {
  if (!av || !team)
    return { games: teamGames, teamGames, approximate: false };
  const { games, approximate } = gameWeights(snapshot, team, weekStart, teamGames, av, weekEnd);
  const sum = games.reduce((s, g) => s + g.w, 0);
  return { games: approximate ? sum * (teamGames / (games.length || 1)) : sum, teamGames, approximate };
}
var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
var shortDate = (d) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
var nextMonday = (asOf) => addDays(asOf, 7 - (new Date(asOf + "T00:00:00Z").getUTCDay() + 6) % 7);
var OUT_A_MONTH_DAYS = 28;
var outNoDate = (tag, returnDate) => {
  const t = (tag ?? "").trim().toUpperCase();
  return !returnDate && (t === "OUT" || t === "O" || t === "INJ" || t === "IL");
};
var outForSeason = (tag) => {
  const t = (tag ?? "").trim().toUpperCase();
  return t === "OFS" || /\bSEASON\b/.test(t);
};
function availabilityFromHost(tag, returnDate, asOf, ramp = DEFAULT_RAMP, period) {
  const t = (tag ?? "").trim().toUpperCase();
  if (t === "GTD" || t === "DTD" || t === "Q" || t === "QUESTIONABLE" || t === "DAY-TO-DAY")
    return { flag: `${t}: counted as playing (status as read from the league page)` };
  if (t === "PROBABLE")
    return { flag: "Probable: counted as playing (status as read from the league page)" };
  if (t === "DOUBTFUL")
    return { flag: "Doubtful (Yahoo): counted as playing here; this week's matchup counts him at 0% (issue #215)" };
  if (outForSeason(tag) && !returnDate)
    return { av: { outFrom: asOf, returnDate: null }, flag: "out for the season: counted out for every week left" };
  if (t !== "OUT" && t !== "O" && t !== "INJ" && t !== "IL" && !returnDate)
    return {};
  if (returnDate)
    return { av: { outFrom: asOf, returnDate, ...ramp ? { ramp } : {} } };
  if (period && period.start <= asOf && period.end >= asOf && addDays(period.end, 1) > nextMonday(asOf)) {
    return { av: { outFrom: asOf, returnDate: addDays(period.end, 1), ...ramp ? { ramp } : {}, assumedReturn: true }, flag: `OUT, no return date: counted out for this matchup (through ${shortDate(period.end)})` };
  }
  const next = nextMonday(asOf);
  return { av: { outFrom: asOf, returnDate: next, ...ramp ? { ramp } : {}, assumedReturn: true }, flag: "OUT with no return date: counted as out for the rest of this week and back next week (assumption)" };
}

// src/scoring.ts
var FV_WEIGHTS = {
  PTS: 1,
  REB: 1,
  AST: 1,
  "3PM": 0.9,
  BLK: 0.9,
  STL: 0.7,
  "FG%": 0.7,
  "FT%": 0.7,
  TO: 0.7
};
var squashZ = (z) => z > 1 ? 1 + Math.log(z) : z;
var fvWeight = (code) => FV_WEIGHTS[code] ?? 1;
function fantasyValueOf(z) {
  let t = 0;
  for (const c of CATEGORIES)
    t += FV_WEIGHTS[c] * z[c];
  return t + 0;
}
function minusOne(contrib) {
  if (contrib.length === 0)
    return 0;
  return contrib.reduce((s, x) => s + x, 0) - Math.min(...contrib) + 0;
}

// src/lucktable.ts
var LUCK_STATS = ["minutes", "fgm", "fga", "ftm", "fta", "fg3m", "fg3a", "oreb", "dreb", "ast", "stl", "blk", "turnovers", "pf"];
var BASE_LUCK_SHARE = { minutes: 0.0425, fgm: 0.0819, fga: 0.0653, ftm: 0.1633, fta: 0.1523, fg3m: 0.1442, fg3a: 0.0914, oreb: 0.1657, dreb: 0.0987, ast: 0.1088, stl: 0.1749, blk: 0.2295, turnovers: 0.1344, pf: 0.1195 };
var BASE_LUCK_CORRELATION = [
  [1, 0.514, 0.622, 0.25, 0.259, 0.325, 0.459, 0.251, 0.47, 0.354, 0.202, 0.19, 0.255, 0.196],
  [0.514, 1, 0.791, 0.199, 0.204, 0.552, 0.458, 0.2, 0.245, 0.211, 0.105, 0.112, 0.103, 0.065],
  [0.622, 0.791, 1, 0.236, 0.239, 0.417, 0.648, 0.283, 0.306, 0.232, 0.155, 0.13, 0.167, 0.062],
  [0.25, 0.199, 0.236, 1, 0.951, 0.044, 0.121, 0.091, 0.106, 0.062, 0.033, 0.045, 0.145, 0.219],
  [0.259, 0.204, 0.239, 0.951, 1, 0.038, 0.113, 0.103, 0.124, 0.043, 0.037, 0.042, 0.155, 0.219],
  [0.325, 0.552, 0.417, 0.044, 0.038, 1, 0.717, 0.02, 0.121, 0.116, 0.028, 0.048, 0.08, 0.044],
  [0.459, 0.458, 0.648, 0.121, 0.113, 0.717, 1, 0.062, 0.174, 0.141, 0.096, 0.079, 0.119, 0.055],
  [0.251, 0.2, 0.283, 0.091, 0.103, 0.02, 0.062, 1, 0.156, 0.057, 0.083, 0.041, 0.12, 0.07],
  [0.47, 0.245, 0.306, 0.106, 0.124, 0.121, 0.174, 0.156, 1, 0.255, 0.078, 0.179, 0.15, 0.029],
  [0.354, 0.211, 0.232, 0.062, 0.043, 0.116, 0.141, 0.057, 0.255, 1, 0.084, 0.103, 0.102, -0.013],
  [0.202, 0.105, 0.155, 0.033, 0.037, 0.028, 0.096, 0.083, 0.078, 0.084, 1, 0.072, 0.102, 0.072],
  [0.19, 0.112, 0.13, 0.045, 0.042, 0.048, 0.079, 0.041, 0.179, 0.103, 0.072, 1, 0.022, 0.02],
  [0.255, 0.103, 0.167, 0.145, 0.155, 0.08, 0.119, 0.12, 0.15, 0.102, 0.102, 0.022, 1, 0.2],
  [0.196, 0.065, 0.062, 0.219, 0.219, 0.044, 0.055, 0.07, 0.029, -0.013, 0.072, 0.02, 0.2, 1]
];

// src/anycat.ts
var ZERO = () => ({
  minutes: 0,
  fgm: 0,
  fga: 0,
  ftm: 0,
  fta: 0,
  fg3m: 0,
  fg3a: 0,
  oreb: 0,
  dreb: 0,
  ast: 0,
  stl: 0,
  blk: 0,
  turnovers: 0,
  pf: 0,
  dd: 0,
  td: 0
});
var BASE_KEYS = Object.keys(ZERO());
var zeroBase = ZERO;
var def = (code, label, num, extra = {}) => ({ code, label, num, ...extra });
var REGISTRY = [
  def("MIN", "Minutes played", { minutes: 1 }),
  def("FGM", "Field goals made", { fgm: 1 }),
  def("FGA", "Field goals attempted", { fga: 1 }),
  def("FG%", "Field goal percentage", { fgm: 1 }, { den: { fga: 1 } }),
  def("FTM", "Free throws made", { ftm: 1 }),
  def("FTA", "Free throws attempted", { fta: 1 }),
  def("FT%", "Free throw percentage", { ftm: 1 }, { den: { fta: 1 } }),
  def("3PM", "3-pointers made", { fg3m: 1 }),
  def("3PA", "3-pointers attempted", { fg3a: 1 }),
  def("3P%", "3-point percentage", { fg3m: 1 }, { den: { fg3a: 1 } }),
  def("PTS", "Points", { fgm: 2, fg3m: 1, ftm: 1 }),
  def("REB", "Rebounds", { oreb: 1, dreb: 1 }),
  def("OREB", "Offensive rebounds", { oreb: 1 }),
  def("DREB", "Defensive rebounds", { dreb: 1 }),
  def("AST", "Assists", { ast: 1 }),
  def("STL", "Steals", { stl: 1 }),
  def("BLK", "Blocks", { blk: 1 }),
  def("TO", "Turnovers", { turnovers: 1 }, { lower: true }),
  def("PF", "Personal fouls", { pf: 1 }, { lower: true }),
  def("A/T", "Assist to turnover ratio", { ast: 1 }, { den: { turnovers: 1 } }),
  def("DD", "Double-doubles", { dd: 1 }),
  def("TD", "Triple-doubles", { td: 1 })
];
var BY_CODE = new Map(REGISTRY.map((d) => [d.code, d]));
var SUPPORTED_CATEGORIES = REGISTRY.map((d) => d.code);
var ALIASES = {};
var alias = (code, ...names) => {
  for (const n of [code, ...names])
    ALIASES[norm2(n)] = code;
};
function norm2(s) {
  return s.toUpperCase().replace(/[^A-Z0-9%/]/g, "");
}
alias("MIN", "Minutes", "Minutes Played");
alias("FGM", "Field Goals Made", "FG Made");
alias("FGA", "Field Goals Attempted", "FG Attempted");
alias("FG%", "Field Goal Percentage", "FG Pct");
alias("FTM", "Free Throws Made");
alias("FTA", "Free Throws Attempted");
alias("FT%", "Free Throw Percentage", "FT Pct");
alias("3PM", "3PTM", "3PT", "3-point Shots Made", "3-Pointers Made", "Three Pointers Made", "Threes", "3PTS");
alias("3PA", "3PTA", "3-point Shots Attempted", "3-Pointers Attempted");
alias("3P%", "3PT%", "3-point Percentage", "3-Point Field Goal Percentage");
alias("PTS", "Points", "Points Scored");
alias("REB", "Rebounds", "Total Rebounds");
alias("OREB", "Offensive Rebounds");
alias("DREB", "Defensive Rebounds");
alias("AST", "Assists");
alias("STL", "ST", "Steals");
alias("BLK", "BS", "Blocks", "Blocked Shots");
alias("TO", "TOV", "Turnovers");
alias("PF", "Fouls", "Personal Fouls");
alias("A/T", "AST/TO", "Assist/Turnover Ratio", "Assist to Turnover Ratio");
alias("DD", "Double Doubles", "Double-Doubles", "Double Double");
alias("TD", "Triple Doubles", "Triple-Doubles", "Triple Double");
function parseCategories(names) {
  const unknown = [];
  const out = [];
  for (const n of names) {
    const code = ALIASES[norm2(n)];
    if (!code)
      unknown.push(n);
    else if (!out.includes(code))
      out.push(code);
  }
  if (unknown.length)
    throw new Error(`unsupported categories: ${unknown.join(", ")}. Supported: ${SUPPORTED_CATEGORIES.join(" ")}`);
  if (out.length < 2)
    throw new Error("a league needs at least 2 categories");
  return out;
}
var STANDARD_NINE = ["PTS", "REB", "AST", "STL", "BLK", "3PM", "FG%", "FT%", "TO"];
var isStandardNine = (codes) => codes.length === 9 && STANDARD_NINE.every((c) => codes.includes(c));
var linCache = new WeakMap;
var compileLin = (c) => {
  let x = linCache.get(c);
  if (!x) {
    const keys = Object.keys(c);
    linCache.set(c, x = { keys, ws: keys.map((k) => c[k]) });
  }
  return x;
};
var linC = (c, t) => {
  let s = 0;
  for (let i = 0;i < c.keys.length; i++)
    s += c.ws[i] * t[c.keys[i]];
  return s;
};
var lin = (c, t) => linC(compileLin(c), t);
var compileDef = (d) => ({ code: d.code, lower: Boolean(d.lower), num: compileLin(d.num), ...d.den ? { den: compileLin(d.den) } : {} });
var valueC = (d, t) => {
  const n = linC(d.num, t);
  if (!d.den)
    return n;
  const m = linC(d.den, t);
  return m > 0 ? n / m : 0;
};
var defOf = (code) => {
  const d = BY_CODE.get(code);
  if (!d)
    throw new Error(`unknown category ${code}`);
  return d;
};
var categoryDefinition = (code) => defOf(code);
var isLowerCategory = (code) => Boolean(defOf(code).lower);
function categoryValue(code, t) {
  const d = defOf(code);
  const n = lin(d.num, t);
  if (!d.den)
    return n;
  const m = lin(d.den, t);
  return m > 0 ? n / m : 0;
}
function categoryParts(code, t) {
  const d = defOf(code);
  return d.den ? { num: lin(d.num, t), den: lin(d.den, t) } : { num: lin(d.num, t) };
}
function ratioKeys(code) {
  const d = defOf(code);
  if (!d.den)
    return null;
  const n = Object.keys(d.num), m = Object.keys(d.den);
  return n.length === 1 && m.length === 1 ? { num: n[0], den: m[0] } : null;
}
var categoryCode = (name) => ALIASES[norm2(name)];
function neededStats(codes) {
  const s = new Set;
  for (const c of codes) {
    const d = defOf(c);
    for (const k of Object.keys(d.num))
      s.add(k);
    for (const k of Object.keys(d.den ?? {}))
      s.add(k);
  }
  return [...s];
}
function baseOf(a, needed) {
  const b = ZERO();
  const get = {
    minutes: a.min,
    fgm: a.fgm ?? a.fga * a.fg_pct,
    fga: a.fga,
    ftm: a.ftm ?? a.fta * a.ft_pct,
    fta: a.fta,
    fg3m: a.fg3m,
    fg3a: a.fg3a,
    oreb: a.oreb,
    dreb: a.dreb,
    ast: a.ast,
    stl: a.stl,
    blk: a.blk,
    turnovers: a.turnovers,
    pf: a.pf,
    dd: a.dd_rate,
    td: a.td_rate
  };
  for (const k of BASE_KEYS) {
    const v = get[k];
    if (v === undefined && needed.includes(k))
      throw new Error(`the data file has no ${k} yet (needed for this league's categories)`);
    b[k] = v ?? 0;
  }
  return b;
}
var avg = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
var stdOf = (xs, m) => Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / xs.length) || 1;
function buildAnyBaseline(pool, codes, poolSize) {
  const top = [...pool].sort((a, b) => b.gp * b.mpg - a.gp * a.mpg).slice(0, poolSize);
  if (top.length === 0)
    throw new Error("buildAnyBaseline: no players");
  const out = {};
  for (const c of codes) {
    const d = defOf(c);
    if (!d.den) {
      const xs = top.map((p) => lin(d.num, p.base)), m = avg(xs);
      out[c] = { mean: m, std: stdOf(xs, m) };
    } else {
      const num = top.reduce((s, p) => s + lin(d.num, p.base), 0), den = top.reduce((s, p) => s + lin(d.den, p.base), 0);
      const r = den > 0 ? num / den : 0;
      const imp = top.map((p) => lin(d.num, p.base) - r * lin(d.den, p.base));
      out[c] = { mean: 0, std: stdOf(imp, avg(imp)), ratio: r };
    }
  }
  return out;
}
function anyValue(base, codes, bl) {
  let v = 0;
  for (const c of codes) {
    const d = defOf(c), b = bl[c];
    const z = d.den ? (lin(d.num, base) - b.ratio * lin(d.den, base)) / b.std : (lin(d.num, base) - b.mean) / b.std;
    v += fvWeight(c) * (d.lower ? -z : z);
  }
  return v;
}
function chances(p, games, into) {
  if (!(p > 0) || !(games > 0))
    return;
  const n = Math.floor(games), frac = games - n;
  for (let i = 0;i < n; i++)
    into.push(p);
  if (frac > 0.000000001)
    into.push(p * frac);
}
function anyTotals(players, slots) {
  const lineup = pickLineup(players, slots);
  const t = ZERO();
  const ddGames = [], tdGames = [];
  for (const p of lineup) {
    for (const k of BASE_KEYS)
      t[k] += p.base[k] * p.games;
    chances(p.base.dd, p.games, ddGames);
    chances(p.base.td, p.games, tdGames);
  }
  return { t, ddGames, tdGames };
}
function plusAny(a, b) {
  const t = ZERO();
  for (const key of BASE_KEYS)
    t[key] = a.t[key] + b.t[key];
  return { t, ddGames: [...a.ddGames, ...b.ddGames], tdGames: [...a.tdGames, ...b.tdGames] };
}
function scaledAny(a, k) {
  const t = ZERO();
  for (const key of BASE_KEYS)
    t[key] = a.t[key] * k;
  return { t, ddGames: a.ddGames.map((p) => p * k), tdGames: a.tdGames.map((p) => p * k) };
}
function gaussianFrom(rand) {
  let spare = null;
  return () => {
    if (spare !== null) {
      const s = spare;
      spare = null;
      return s;
    }
    let u = 0;
    while (u === 0)
      u = rand();
    const v = rand(), r = Math.sqrt(-2 * Math.log(u));
    spare = r * Math.sin(2 * Math.PI * v);
    return r * Math.cos(2 * Math.PI * v);
  };
}
function choleskyOf(m) {
  const n = m.length;
  const L = Array.from({ length: n }, () => Array(n).fill(0));
  for (let i = 0;i < n; i++)
    for (let j = 0;j <= i; j++) {
      let s = m[i][j];
      for (let k = 0;k < j; k++)
        s -= L[i][k] * L[j][k];
      if (i === j) {
        if (s <= 0)
          throw new Error("BASE_LUCK_CORRELATION is not positive definite");
        L[i][j] = Math.sqrt(s);
      } else
        L[i][j] = s / L[j][j];
    }
  return L;
}
var LUCK_CHOL = choleskyOf(BASE_LUCK_CORRELATION);
var Z_BUF = Array(LUCK_STATS.length).fill(0);
var C_BUF = Array(LUCK_STATS.length).fill(0);
var SH = LUCK_STATS.map((k) => BASE_LUCK_SHARE[k]);
if (LUCK_STATS.join() !== "minutes,fgm,fga,ftm,fta,fg3m,fg3a,oreb,dreb,ast,stl,blk,turnovers,pf")
  throw new Error("applyLuck is out of step with LUCK_STATS");
var [SH0, SH1, SH2, SH3, SH4, SH5, SH6, SH7, SH8, SH9, SH10, SH11, SH12, SH13] = SH;
if (BASE_KEYS.join() !== "minutes,fgm,fga,ftm,fta,fg3m,fg3a,oreb,dreb,ast,stl,blk,turnovers,pf,dd,td")
  throw new Error("addBase is out of step with the base keys");
function copyBase(e) {
  return {
    minutes: e.minutes,
    fgm: e.fgm,
    fga: e.fga,
    ftm: e.ftm,
    fta: e.fta,
    fg3m: e.fg3m,
    fg3a: e.fg3a,
    oreb: e.oreb,
    dreb: e.dreb,
    ast: e.ast,
    stl: e.stl,
    blk: e.blk,
    turnovers: e.turnovers,
    pf: e.pf,
    dd: e.dd,
    td: e.td
  };
}
function addBase(t, e) {
  t.minutes += e.minutes;
  t.fgm += e.fgm;
  t.fga += e.fga;
  t.ftm += e.ftm;
  t.fta += e.fta;
  t.fg3m += e.fg3m;
  t.fg3a += e.fg3a;
  t.oreb += e.oreb;
  t.dreb += e.dreb;
  t.ast += e.ast;
  t.stl += e.stl;
  t.blk += e.blk;
  t.turnovers += e.turnovers;
  t.pf += e.pf;
  t.dd += e.dd;
  t.td += e.td;
}
function applyLuck(t, scale, c) {
  t.minutes = Math.max(0, t.minutes * (1 + SH0 * scale * c[0]));
  t.fgm = Math.max(0, t.fgm * (1 + SH1 * scale * c[1]));
  t.fga = Math.max(0, t.fga * (1 + SH2 * scale * c[2]));
  t.ftm = Math.max(0, t.ftm * (1 + SH3 * scale * c[3]));
  t.fta = Math.max(0, t.fta * (1 + SH4 * scale * c[4]));
  t.fg3m = Math.max(0, t.fg3m * (1 + SH5 * scale * c[5]));
  t.fg3a = Math.max(0, t.fg3a * (1 + SH6 * scale * c[6]));
  t.oreb = Math.max(0, t.oreb * (1 + SH7 * scale * c[7]));
  t.dreb = Math.max(0, t.dreb * (1 + SH8 * scale * c[8]));
  t.ast = Math.max(0, t.ast * (1 + SH9 * scale * c[9]));
  t.stl = Math.max(0, t.stl * (1 + SH10 * scale * c[10]));
  t.blk = Math.max(0, t.blk * (1 + SH11 * scale * c[11]));
  t.turnovers = Math.max(0, t.turnovers * (1 + SH12 * scale * c[12]));
  t.pf = Math.max(0, t.pf * (1 + SH13 * scale * c[13]));
}
function anyOutcome(a, luck, g, rand, scale, needDD, needTD, extra) {
  const t = copyBase(a.t);
  if (luck) {
    const n = LUCK_STATS.length, z = Z_BUF, c = C_BUF;
    for (let i = 0;i < n; i++)
      z[i] = g();
    for (let i = 0;i < n; i++) {
      const row = LUCK_CHOL[i];
      let ci = 0;
      for (let j = 0;j < row.length; j++)
        ci = ci + row[j] * z[j];
      c[i] = ci;
    }
    applyLuck(t, scale, c);
    if (needDD) {
      let n = 0;
      for (const p of a.ddGames)
        if (rand() < p)
          n++;
      t.dd = n;
    }
    if (needTD) {
      let n = 0;
      for (const p of a.tdGames)
        if (rand() < p)
          n++;
      t.td = n;
    }
  }
  if (extra)
    addBase(t, extra);
  return t;
}
function simulateAny(me, opponents, codes, opts = {}) {
  if (opponents.length === 0)
    throw new Error("simulateAny: no opponents");
  const weeks = opts.weeks ?? DEFAULT_WEEKS;
  const luck = opts.luck ?? true;
  const rand = mulberry32(opts.seed ?? 1);
  const g = gaussianFrom(rand);
  const scale = luckScale(opts.slots ?? LUCK_REFERENCE_SLOTS) * periodLuck(opts.periodWeeks ?? 1);
  const needDD = codes.includes("DD"), needTD = codes.includes("TD");
  const defs = codes.map((c) => compileDef(defOf(c)));
  const wins = Array(codes.length).fill(0), ties = Array(codes.length).fill(0);
  const dist = Array(codes.length + 1).fill(0);
  let win = 0, tie = 0, puntWin = 0;
  const punted = codes.map((c) => Boolean(opts.punt?.includes(c)));
  const each = opts.eachCategory ? new EachTally(opts.eachCategory.tieValue) : undefined;
  const side = (a, s) => s ? anyOutcome(s.remaining, luck && s.share > 0, g, rand, s.share > 0 ? scale / Math.sqrt(s.share) : scale, needDD, needTD, s.banked) : anyOutcome(a, luck, g, rand, scale, needDD, needTD);
  for (let w = 0;w < weeks; w++) {
    const opp = opponents[opponents.length === 1 ? 0 : Math.floor(rand() * opponents.length)];
    const a = side(me, opts.progress?.me), b = side(opp, opts.progress?.opponent);
    let won = 0, lost = 0, pWon = 0, pLost = 0;
    for (let i = 0;i < defs.length; i++) {
      const d = defs[i];
      let x = valueC(d, a), y = valueC(d, b);
      if (each && !d.den) {
        x = Math.round(x);
        y = Math.round(y);
      }
      const better = d.lower ? x < y : x > y, worse = d.lower ? x > y : x < y;
      if (better) {
        wins[i]++;
        won++;
      } else if (worse)
        lost++;
      else
        ties[i]++;
      if (punted[i])
        pLost++;
      else if (better)
        pWon++;
      else if (worse)
        pLost++;
    }
    dist[won]++;
    each?.add(won, lost, defs.length - won - lost);
    if (won > lost)
      win++;
    else if (won === lost)
      tie++;
    if (pWon > pLost)
      puntWin++;
  }
  return {
    weeks,
    categories: Object.fromEntries(codes.map((c, i) => [c, wins[i] / weeks])),
    categoryTies: Object.fromEntries(codes.map((c, i) => [c, ties[i] / weeks])),
    weekWin: win / weeks,
    weekTie: tie / weeks,
    weekLoss: (weeks - win - tie) / weeks,
    distribution: dist.map((x) => x / weeks),
    ...opts.punt ? { puntWeekWin: puntWin / weeks } : {},
    ...each ? { each: each.result() } : {}
  };
}
var MISSED = {};
for (const [att, made, ...names] of [["FGA", "FGM", "Field goals missed", "Missed field goals", "FG missed", "FGMISS"], ["FTA", "FTM", "Free throws missed", "Missed free throws", "FT missed", "FTMISS"], ["3PA", "3PM", "3-pointers missed", "Missed 3-pointers", "3P missed", "3PMISS"]])
  for (const n of names)
    MISSED[norm2(n)] = { att, made };
var UNTRACKED = new Set(["technical fouls", "flagrant fouls", "ejections", "quadruple doubles", "quadruple-doubles", "technical foul", "flagrant foul", "ejection", "quad doubles", "quad-doubles"].map((n) => norm2(n)));
var untrackedScoring = (raw) => Object.keys(raw).filter((n) => UNTRACKED.has(norm2(n)));
function parseWeights(raw) {
  const unknown = [], ratios = [];
  const out = {};
  for (const [name, w] of Object.entries(raw)) {
    if (!Number.isFinite(w))
      throw new Error(`scoring weight for ${name} must be a number`);
    if (UNTRACKED.has(norm2(name)))
      continue;
    const missed = MISSED[norm2(name)];
    if (missed) {
      out[missed.att] = (out[missed.att] ?? 0) + w;
      out[missed.made] = (out[missed.made] ?? 0) - w;
      continue;
    }
    const code = ALIASES[norm2(name)];
    if (!code) {
      unknown.push(name);
      continue;
    }
    if (BY_CODE.get(code).den) {
      ratios.push(name);
      continue;
    }
    out[code] = (out[code] ?? 0) + w;
  }
  if (unknown.length)
    throw new Error(`unsupported scoring stats: ${unknown.join(", ")}. Supported: ${SUPPORTED_CATEGORIES.join(" ")}`);
  if (ratios.length)
    throw new Error(`a points league cannot weight a percentage or ratio (${ratios.join(", ")}): weight the made and attempted counts instead`);
  if (!Object.values(out).some((w) => w !== 0))
    throw new Error("scoring needs at least one stat with a weight other than 0");
  return out;
}
function pointsOf(w, t) {
  let s = 0;
  for (const c of Object.keys(w))
    s += w[c] * categoryValue(c, t);
  return s;
}
function simulatePoints(me, opponents, w, opts = {}) {
  if (opponents.length === 0)
    throw new Error("simulatePoints: no opponents");
  const weeks = opts.weeks ?? DEFAULT_WEEKS;
  const luck = opts.luck ?? true;
  const rand = mulberry32(opts.seed ?? 1);
  const g = gaussianFrom(rand);
  const scale = luckScale(opts.slots ?? LUCK_REFERENCE_SLOTS) * periodLuck(opts.periodWeeks ?? 1);
  const terms = Object.keys(w).map((c) => ({ w: w[c], d: compileDef(defOf(c)) }));
  const pts = (t) => {
    let s = 0;
    for (const x of terms)
      s += x.w * valueC(x.d, t);
    return s;
  };
  const needDD = (w.DD ?? 0) !== 0, needTD = (w.TD ?? 0) !== 0;
  const side = (a, s) => s ? s.banked + pts(anyOutcome(s.remaining, luck && s.share > 0, g, rand, s.share > 0 ? scale / Math.sqrt(s.share) : scale, needDD, needTD)) : pts(anyOutcome(a, luck, g, rand, scale, needDD, needTD));
  let win = 0, tie = 0, sumMe = 0, sumOpp = 0;
  for (let k = 0;k < weeks; k++) {
    const opp = opponents[opponents.length === 1 ? 0 : Math.floor(rand() * opponents.length)];
    const a = side(me, opts.progress?.me), b = side(opp, opts.progress?.opponent);
    sumMe += a;
    sumOpp += b;
    if (a > b)
      win++;
    else if (a === b)
      tie++;
  }
  return { weeks, weekWin: win / weeks, weekTie: tie / weeks, weekLoss: (weeks - win - tie) / weeks, expectedMe: sumMe / weeks, expectedOpponent: sumOpp / weeks };
}
function typicalAnyOpponents(players, settings, slots, gamesFor, opts = {}) {
  const wantDD = opts.chances?.dd ?? true, wantTD = opts.chances?.td ?? true;
  const out = [];
  const day = opts.daily ? dayPicker(opts.daily, slots) : undefined;
  for (const league of opts.rosters ? [opts.rosters] : draftLeagues(players, settings, opts, "typicalAnyOpponents"))
    for (const r of league) {
      if (!day) {
        out.push(anyTotals(r.map((p) => ({ base: p.base, games: gamesFor(p.team), value: p.value })), slots));
        continue;
      }
      const t = ZERO(), d = ZERO(), ddGames = [], tdGames = [];
      day(r, (list) => {
        for (const k of BASE_KEYS)
          d[k] = 0;
        for (const { p, g } of list) {
          for (const k of BASE_KEYS)
            d[k] += p.base[k] * g;
          if (wantDD)
            chances(p.base.dd, g, ddGames);
          if (wantTD)
            chances(p.base.td, g, tdGames);
        }
        for (const k of BASE_KEYS)
          t[k] = t[k] + d[k];
      });
      out.push({ t, ddGames, tdGames });
    }
  return out;
}

// src/pool.ts
var PER_CATEGORY = 15;
var PER_TARGET = 20;
var FALLBACK = 5;
var POOL_CAP = 60;
var WINDOW_RANK = 25;
var SCREENED_POOL_CAP = 100;
var OUT_TAGS = new Set(["OUT", "O", "INJ", "IL", "SUSP", "NA"]);
var taggedOut = (injury) => OUT_TAGS.has((injury ?? "").trim().toUpperCase());
var taggedDoubtful = (injury) => ["DOUBTFUL", "D"].includes((injury ?? "").trim().toUpperCase());
var taggedQuestionable = (injury) => ["Q", "QUESTIONABLE", "GTD", "DTD", "DAY-TO-DAY"].includes((injury ?? "").trim().toUpperCase());
var questionableRisk = (name, injury) => `${name} is listed ${injury.trim().toUpperCase() === "Q" || injury.trim().toUpperCase() === "QUESTIONABLE" ? "Questionable" : `${injury.trim().toUpperCase()} (game-time decision)`} on the league page: he may miss games, and the numbers count him as playing.`;
var doubtfulSkipNote = (names) => `Not suggested because the league page lists ${names.length === 1 ? "him" : "them"} Doubtful: ${names.join(", ")}.`;
function withoutDoubtful(list) {
  const kept = [], doubtful = [];
  for (const c of list)
    if (taggedDoubtful(c.injury))
      doubtful.push(c.name);
    else
      kept.push(c);
  return { kept, doubtful: [...new Set(doubtful)] };
}
var nameKey = (n) => nameTokens(n).join(" ");
var WINDOW_LABEL = { last7: "last 7 days", last15: "last 15 days", last30: "last 30 days", season: "season" };
var WINDOW_ORDER = ["last7", "last15", "last30", "season"];
var isFallback = (by) => /^(pct|percent|%)[ _-]?(rostered|owned)?$|rostered|owned/i.test(by.trim());
function blendPoolNote(windows, rankOnly = []) {
  const label = (x) => WINDOW_LABEL[x] ?? x;
  const join = (w) => w.length <= 1 ? w.join("") : `${w.slice(0, -1).join(", ")} and ${w[w.length - 1]}`;
  const only = new Set(rankOnly);
  const full = windows.filter((x) => !only.has(x)).map(label), rank = windows.filter((x) => only.has(x)).map(label);
  const from = windows.length === 0 ? "the free-agent lists sent" : rank.length && full.length ? `the free-agent lists sorted over the ${join(full)}, plus Yahoo's rank list over the ${join(rank)}` : rank.length ? `Yahoo's rank list over the ${join(rank)}` : `the free-agent lists sorted over the ${join(full)}${full.length === 1 ? "" : " (one list per window)"}`;
  return `Candidates come from ${from}, merged and ordered by each player's blended value (last 7 days, last 14, last 30, this season, last season and two seasons ago, the same weights as every player value), so one hot week does not decide who is checked.`;
}
function parseTargets(targets, codes) {
  if (targets === undefined || targets === null)
    return;
  if (!Array.isArray(targets) || targets.some((x) => typeof x !== "string"))
    throw new Error('targets must be a list of category names, for example ["AST", "3PM"]');
  const bad = targets.filter((t) => !categoryCode(t) || !codes.includes(categoryCode(t)));
  if (bad.length)
    throw new Error(`targets: ${bad.join(", ")} ${bad.length === 1 ? "is" : "are"} not one of this league's categories (${codes.join(" ")}).`);
  return [...new Set(targets.map((t) => categoryCode(t)))];
}
function buildPool(lists, o) {
  if (!Array.isArray(lists) || lists.length === 0)
    throw new Error("candidate_lists must list at least one sorted free-agent list");
  const targets = new Set(o.targets ?? []);
  const kinds = lists.map((l) => {
    if (typeof l?.by !== "string" || !Array.isArray(l.players))
      throw new Error('each candidate list needs "by" (what it is sorted by) and "players"');
    const code = isFallback(l.by) ? undefined : categoryCode(l.by);
    return { l, code, target: code !== undefined && targets.has(code), fallback: code === undefined };
  });
  const rankOnly = new Set(kinds.filter((k) => k.l.window && !k.l.asked).map((k) => k.l.window));
  for (const k of kinds)
    if (k.l.window && !k.l.asked && !(k.fallback && k.l.by === "yahoo_rank"))
      rankOnly.delete(k.l.window);
  if (rankOnly.size === new Set(kinds.filter((k) => k.l.window && !k.l.asked).map((k) => k.l.window)).size)
    rankOnly.clear();
  const order = [...kinds.filter((k) => k.target), ...kinds.filter((k) => !k.target && !k.fallback), ...kinds.filter((k) => k.fallback)];
  const seen = new Map;
  let read = 0, pos = 0;
  order.forEach((k) => {
    const take = k.target ? PER_TARGET : k.fallback ? k.l.by === "yahoo_rank" && k.l.window && rankOnly.has(k.l.window) ? WINDOW_RANK : FALLBACK : PER_CATEGORY;
    k.l.players.slice(0, take).forEach((c, i) => {
      read++;
      const key = nameKey(c.name ?? "");
      if (!key)
        return;
      const round = k.l.asked ? -1 : k.target ? Math.floor(i / 2) : i;
      const had = seen.get(key);
      if (!had || round < had.round)
        seen.set(key, { c: had?.c ?? c, round, pos: had?.pos ?? pos++ });
    });
  });
  const dropped = { tagged_out: 0, doubtful: 0, excluded: 0, no_games_left: 0, over_cap: 0 };
  const doubtful = [], noGames = [];
  const kept = [];
  for (const x of seen.values()) {
    if (taggedOut(x.c.injury)) {
      dropped.tagged_out++;
      continue;
    }
    if (taggedDoubtful(x.c.injury)) {
      dropped.doubtful++;
      doubtful.push(x.c.name);
      continue;
    }
    if (o.exclude?.has(nameKey(x.c.name))) {
      dropped.excluded++;
      continue;
    }
    const g = o.games?.(x.c);
    if (g !== undefined && g <= 0) {
      dropped.no_games_left++;
      noGames.push(x.c.name);
      continue;
    }
    kept.push({ ...x, g: g ?? 0, v: o.value?.(x.c) });
  }
  if (o.value) {
    const asked = (r) => r < 0 ? 0 : 1;
    kept.sort((a, b) => asked(a.round) - asked(b.round) || (b.v ?? -Infinity) - (a.v ?? -Infinity) || a.round - b.round || b.g - a.g || a.pos - b.pos);
  } else
    kept.sort((a, b) => a.round - b.round || b.g - a.g || a.pos - b.pos);
  const cap = o.cap ?? POOL_CAP;
  dropped.over_cap = Math.max(0, kept.length - cap);
  const candidates = kept.slice(0, cap).map((x) => x.c);
  const sorts = order.map((k) => `${k.l.asked ? "asked by name" : k.fallback ? k.l.by === "yahoo_rank" ? "Yahoo rank" : "percent rostered" : k.code ?? k.l.by}${k.l.window ? ` (${WINDOW_LABEL[k.l.window] ?? k.l.window})` : ""}`);
  const windows = WINDOW_ORDER.filter((w) => lists.some((l) => l.window === w));
  const rankOnlyWindows = windows.filter((w) => rankOnly.has(w));
  return { candidates, info: {
    sorts,
    read,
    unique: seen.size,
    ...targets.size ? { targets: [...targets] } : {},
    dropped,
    ...doubtful.length ? { doubtful } : {},
    ...noGames.length ? { no_games: noGames } : {},
    simulated: candidates.length,
    ...windows.length ? { windows } : {},
    ...rankOnlyWindows.length ? { rank_only_windows: rankOnlyWindows } : {},
    ranked_by: o.value ? "blended_value" : "list_rank"
  } };
}
var DOUBTFUL_SHARE = 0.5;
var MATCHUP_QUESTIONABLE_SHARE = 0.5;
var MATCHUP_DOUBTFUL_SHARE = 0;
function resolveAvailability(a, players) {
  const out = { exclude: new Set, excludeKeys: new Set, doubtful: new Set, notes: [] };
  if (!a)
    return out;
  for (const [k, list] of [["exclude", a.exclude], ["doubtful", a.doubtful]]) {
    if (list === undefined)
      continue;
    if (!Array.isArray(list) || list.some((x) => typeof x !== "string"))
      throw new Error(`availability.${k} must be a list of player names`);
    for (const n of list) {
      const hit = resolvePlayer(n, players);
      if (k === "exclude")
        out.excludeKeys.add(nameKey(n));
      if (hit.status !== "matched") {
        out.notes.push(`availability.${k}: "${n}" ${hit.status === "ambiguous" ? "could be more than one player" : "was not found"}${k === "exclude" ? "; left out by name only" : "; not applied"}.`);
        continue;
      }
      out[k].add(hit.player.id);
      if (k === "exclude")
        out.excludeKeys.add(nameKey(hit.player.name));
    }
  }
  if (a.exclude?.length)
    out.notes.push(`Left out of every pickup list because you said they are not playing: ${a.exclude.join(", ")}.`);
  if (a.doubtful?.length)
    out.notes.push(`Counted at ${Math.round(DOUBTFUL_SHARE * 100)}% of their games because you said they are doubtful (your assumption): ${a.doubtful.join(", ")}.`);
  return out;
}
var STREAM_SPOT = { players: 5, games: 1.33 };
function streamingSpot(freeAgents, like, games = STREAM_SPOT.games) {
  const top = [...freeAgents].sort((a, b) => b.value - a.value).slice(0, STREAM_SPOT.players);
  if (top.length === 0)
    return like;
  const mean = (f) => top.reduce((s, e) => s + f(e), 0) / top.length;
  const averages = {};
  for (const k of Object.keys(top[0].averages))
    if (top.every((e) => typeof e.averages[k] === "number"))
      averages[k] = mean((e) => e.averages[k]);
  if (averages.fgm !== undefined && averages.fga > 0)
    averages.fg_pct = averages.fgm / averages.fga;
  if (averages.ftm !== undefined && averages.fta > 0)
    averages.ft_pct = averages.ftm / averages.fta;
  const base = top.every((e) => e.base) ? Object.fromEntries(Object.keys(top[0].base).map((k) => [k, mean((e) => e.base[k] ?? 0)])) : undefined;
  const avg = { ...like, id: -1, name: "Open roster spot (streaming)", value: mean((e) => e.value), averages, ...base ? { base } : {} };
  delete avg.avail;
  return games === 1 ? avg : scaleEntry(avg, games);
}
function poolFreeAgents(pool, rostered, named) {
  return pool.slice(rostered).filter((e) => !named.has(e.id)).slice(0, STREAM_SPOT.players * 4);
}
function scaleEntry(e, k) {
  const a = e.averages;
  const s = (x) => x === undefined ? undefined : x * k;
  const averages = {
    ...a,
    pts: a.pts * k,
    reb: a.reb * k,
    ast: a.ast * k,
    stl: a.stl * k,
    blk: a.blk * k,
    fg3m: a.fg3m * k,
    turnovers: a.turnovers * k,
    fga: a.fga * k,
    fta: a.fta * k,
    ...a.fgm !== undefined ? { fgm: s(a.fgm) } : {},
    ...a.ftm !== undefined ? { ftm: s(a.ftm) } : {},
    ...a.oreb !== undefined ? { oreb: s(a.oreb) } : {},
    ...a.dreb !== undefined ? { dreb: s(a.dreb) } : {},
    ...a.pf !== undefined ? { pf: s(a.pf) } : {},
    ...a.fg3a !== undefined ? { fg3a: s(a.fg3a) } : {},
    ...a.dd_rate !== undefined ? { dd_rate: s(a.dd_rate) } : {},
    ...a.td_rate !== undefined ? { td_rate: s(a.td_rate) } : {},
    ...a.min !== undefined ? { min: s(a.min) } : {}
  };
  const base = e.base ? Object.fromEntries(Object.entries(e.base).map(([key, v]) => [key, v * k])) : undefined;
  return { ...e, averages, ...base ? { base } : {} };
}

// src/sideutil.ts
var matchupStatusNote = (status, share) => `${status} on the league page: counted at ${Math.round(share * 100)}% of his output in this week's matchup only (your rule); other tools count him as normal.`;
var countedGames = (x) => x.counted?.games ?? x.games;
var countedLeft = (x) => x.counted?.left ?? x.left;
var isOutTag = (tag) => {
  const t = (tag ?? "").trim().toUpperCase();
  return t === "O" || t === "OUT" || t === "INJ";
};
var rampOf = (r) => r === false ? null : r ?? DEFAULT_RAMP;
function scenarioAvailability(s, firstDay, ramp) {
  const outFrom = s.out_from ?? firstDay;
  const back = s.returns ?? (s.out_until ? addDays(s.out_until, 1) : null);
  const rp = s.ramp === false ? null : s.ramp ?? rampOf(ramp);
  return { outFrom, returnDate: back, ...rp && back ? { ramp: rp } : {} };
}
function resolveSide(list, label, side, ctx) {
  const names = [];
  const rows = [];
  const scenarioById = new Map;
  const otherNames = [];
  for (const s of ctx.scenarios) {
    if ((s.side ?? "you") !== side)
      continue;
    const h = resolvePlayer(s.name, ctx.snapshot.players);
    if (h.status === "matched")
      scenarioById.set(h.player.id, s);
    else {
      ctx.assumptions.push(`WARNING: scenario for "${s.name}" ignored: ${h.status === "ambiguous" ? "could be more than one player" : "not found"}.`);
      otherNames.push(unmatchedName(`${s.name} (scenario)`, h));
    }
  }
  const firstDay = ctx.weekStart ?? ctx.asOf;
  const windowStart = ctx.weekStart && ctx.asOf > ctx.weekStart ? ctx.asOf : firstDay;
  for (const r of list) {
    const hit = resolvePlayer(r.name, ctx.snapshot.players);
    if (hit.status !== "matched") {
      names.push(unmatchedName(r.name, hit));
      continue;
    }
    names.push({ input: r.name, status: "matched", matched: hit.player.name });
    const e = ctx.estimated.get(hit.player.id);
    if (!e)
      continue;
    const scen = scenarioById.get(hit.player.id);
    const periodEnd = ctx.weekEnd ?? addDays(ctx.weekStart ?? ctx.weekOf ?? ctx.asOf, 6);
    const outAsk = r.status !== "IL" && isOutTag(r.injury) ? r.plays === true ? "plays" : r.plays === false ? "out" : "unanswered" : undefined;
    const host = outAsk === "plays" ? { flag: "OUT on the league page: counted as playing (your answer)" } : outAsk === "out" ? { av: { outFrom: windowStart, returnDate: addDays(periodEnd, 1) }, flag: "OUT on the league page: counted out for this matchup (your answer)" } : availabilityFromHost(r.injury, r.return_date, windowStart, rampOf(ctx.ramp), ctx.weekStart && ctx.weekEnd ? { start: ctx.weekStart, end: ctx.weekEnd } : undefined);
    const scenFrom = scen && ctx.weekStart && !scen.out_from && scenarioAvailability(scen, windowStart, ctx.ramp).returnDate !== null && scenarioAvailability(scen, windowStart, ctx.ramp).returnDate > (ctx.weekEnd ?? addDays(ctx.weekStart, 6)) ? ctx.weekStart : windowStart;
    const av = scen ? scenarioAvailability(scen, scenFrom, ctx.ramp) : host.av;
    const teamGames = ctx.gamesFor(e.team);
    let games = teamGames, lost = 0, note;
    if (av && ctx.weekStart) {
      const g = gamesWithAvailability(ctx.snapshot, e.team, ctx.weekStart, teamGames, av, ctx.weekEnd);
      games = g.games;
      lost = Math.max(0, teamGames - g.games);
      if (g.approximate)
        ctx.assumptions.push(`${hit.player.name}: the data has no day-by-day schedule, so his games lost are spread evenly over the week (approximate).`);
    } else if (av)
      ctx.assumptions.push(`${hit.player.name}: no schedule for this week, so his injury window is not applied.`);
    if (scen)
      note = `YOUR ASSUMPTION (not a measured fact): ${scen.returns ? `back ${scen.returns}` : scen.out_until ? `out through ${scen.out_until}` : "out for the week"}${av?.ramp ? `, output ${Math.round(av.ramp.share * 100)}% for his first ${av.ramp.games} games back (also an assumption)` : ""}`;
    else if (host.flag)
      note = host.flag;
    let left = ctx.leftFor ? teamGames > 0 ? ctx.leftFor(e.team) * (games / teamGames) : 0 : 0;
    if (ctx.leftFor && av && ctx.weekStart && teamGames > 0) {
      const g = gameWeights(ctx.snapshot, e.team, ctx.weekStart, teamGames, av, ctx.weekEnd);
      if (!g.approximate)
        left = g.games.slice(Math.max(0, g.games.length - ctx.leftFor(e.team))).reduce((u, x) => u + x.w, 0);
    }
    const end = ctx.weekEnd ?? addDays(ctx.weekStart ?? ctx.weekOf ?? ctx.asOf, 6);
    const back = r.status === "IL" && ctx.ilReturns !== undefined && !scen && av?.returnDate != null && av.returnDate <= end;
    const out = outAsk && !scen ? { out: { answer: outAsk, ...r.return_date ? { return_date: r.return_date } : {} } } : {};
    const tag = r.status !== "IL" && !scen ? (r.injury ?? "").trim().toUpperCase() : "";
    const share = tag === "DOUBTFUL" || tag === "D" ? MATCHUP_DOUBTFUL_SHARE : tag === "Q" || tag === "QUESTIONABLE" ? MATCHUP_QUESTIONABLE_SHARE : 1;
    if (share < 1)
      note = matchupStatusNote(tag === "D" || tag === "DOUBTFUL" ? "Doubtful" : "Questionable", share);
    rows.push({ entry: share < 1 ? { ...scaleEntry(e, share), value: e.value * share } : e, positions: parsePositions(r.positions), games, left, active: r.status !== "IL" || back, lost, note, av, ...scen ? { scenario: scen } : {}, ...back ? { back } : {}, ...out });
  }
  if (ctx.ilReturns !== undefined && rows.some((x) => x.back)) {
    const cap = Math.max(ctx.ilReturns, rows.filter((x) => x.active && !x.back).length);
    const act = rows.filter((x) => x.active).sort((a, b) => b.entry.value - a.entry.value);
    const backNames = rows.filter((x) => x.back).map((x) => x.entry.name).join(", ");
    for (const x of act.slice(cap)) {
      x.active = false;
      x.note = `left out of the active roster this week: ${backNames} back from IL`;
    }
  }
  const missing = names.filter((n) => n.status !== "matched").length;
  if (missing > 0)
    ctx.assumptions.push(`${missing} player(s) in the ${label} roster could not be matched and are left out of the weekly totals.`);
  names.push(...otherNames);
  const active = rows.filter((x) => x.active);
  const perDay = ctx.daily && !(ctx.lineup && ctx.lineup.length > 0) ? fieldDays(active, ctx) : undefined;
  if (perDay)
    return { names, rows, ...perDay, playerRows: playerRowsOf(rows, perDay.slotOf, ctx, (x) => (ctx.leftFor ? countedLeft(x) : countedGames(x)) > 0) };
  const seatable = active.map((x) => ({ x, value: x.entry.value, positions: x.positions, games: x.games }));
  const best = pickLineup(seatable, ctx.slots).map((s) => s.x);
  let chosen = best, recommended;
  if (ctx.lineup && ctx.lineup.length > 0) {
    const ids = new Set;
    for (const n of ctx.lineup) {
      const h = resolvePlayer(n, ctx.snapshot.players);
      if (h.status === "matched")
        ids.add(h.player.id);
      else {
        ctx.assumptions.push(`WARNING: lineup player "${n}" ${h.status === "ambiguous" ? "could be more than one player" : "was not found"}; left out of your lineup.`);
        names.push(unmatchedName(`${n} (lineup)`, h));
      }
    }
    const mine = active.filter((x) => ids.has(x.entry.id)).sort((a, b) => b.entry.value - a.entry.value);
    if (mine.length > slotCount(ctx.slots))
      throw new Error(`matchup.lineup lists ${mine.length} players but the league has ${slotCount(ctx.slots)} lineup slots`);
    if (typeof ctx.slots !== "number") {
      const seated = assignLineup(mine.map((x) => ({ x, value: x.entry.value, positions: x.positions })), ctx.slots);
      if (seated.length < mine.length)
        throw new Error(`matchup.lineup cannot be seated in the league's slots: ${mine.filter((x) => !seated.some((s) => s.player.x === x)).map((x) => x.entry.name).join(", ")} fit no open slot`);
    }
    chosen = mine;
    if (best.length !== mine.length || best.some((b) => !mine.includes(b)))
      recommended = best;
  }
  const slotOf = new Map;
  if (typeof ctx.slots !== "number")
    for (const a of assignLineup(chosen.map((x) => ({ x, value: x.entry.value, positions: x.positions })), ctx.slots))
      slotOf.set(a.player.x, a.slot);
  const counted = new Set(chosen);
  return { names, rows, chosen, recommended, slotOf, playerRows: playerRowsOf(rows, slotOf, ctx, (x) => counted.has(x)), slots: ctx.slots };
}
function playerRowsOf(rows, slotOf, ctx, isCounted) {
  return rows.map((x) => ({
    name: x.entry.name,
    team: x.entry.team ?? null,
    games: Math.round(x.games * 100) / 100,
    ...ctx.leftFor ? { games_left: Math.round(x.left * 100) / 100 } : {},
    counted: isCounted(x),
    ...slotOf.has(x) ? { slot: slotOf.get(x) } : {},
    ...x.active ? {} : { status: "IL" },
    ...x.lost > 0 ? { games_lost: Math.round(x.lost * 100) / 100 } : {},
    ...x.note ? { note: x.note } : {}
  })).sort((a, b) => Number(b.counted) - Number(a.counted) || b.games - a.games);
}
function fieldDays(active, ctx) {
  if (!ctx.weekStart || !ctx.snapshot.schedule?.days)
    return;
  const end = ctx.weekEnd ?? addDays(ctx.weekStart, 6);
  const on = [];
  for (const x of active) {
    const g = gameWeights(ctx.snapshot, x.entry.team, ctx.weekStart, ctx.gamesFor(x.entry.team), x.av, end);
    if (g.approximate)
      return;
    const left = ctx.leftFor ? g.games.slice(Math.max(0, g.games.length - ctx.leftFor(x.entry.team))) : [];
    on.push({ x, value: x.entry.value, positions: x.positions, w: new Map(g.games.map((d) => [d.date, d.w])), left: new Set(left.map((d) => d.date)) });
  }
  const games = new Map(active.map((x) => [x, { games: 0, left: 0 }]));
  const slotDays = new Map;
  const byDay = new Map;
  for (let day = ctx.weekStart;day <= end; day = addDays(day, 1)) {
    const picks = fieldDay(on, ctx.slots, (p) => p.w.get(day) ?? 0);
    byDay.set(day, picks.length);
    for (const { player: p, slot } of picks) {
      const w = p.w.get(day), c = games.get(p.x), isLeft = p.left.has(day);
      c.games += w;
      if (isLeft)
        c.left += w;
      if (slot && (!ctx.leftFor || isLeft)) {
        const m = slotDays.get(p.x) ?? new Map;
        m.set(slot, (m.get(slot) ?? 0) + 1);
        slotDays.set(p.x, m);
      }
    }
  }
  for (const x of active)
    x.counted = games.get(x);
  const chosen = active.filter((x) => x.counted.games > 0).sort((a, b) => b.entry.value - a.entry.value);
  const slotOf = new Map;
  for (const [x, m] of slotDays)
    slotOf.set(x, [...m].sort((a, b) => b[1] - a[1])[0][0]);
  return { chosen, slotOf, slots: Math.max(1, chosen.length), byDay };
}
function outQuestion(me, opp) {
  const players = [];
  for (const [res, side] of [[me, "you"], [opp, "opponent"]])
    for (const r of res?.rows ?? [])
      if (r.out)
        players.push({ name: r.entry.name, side, team: r.entry.team ?? null, ...r.out.return_date ? { return_date: r.out.return_date } : {}, answer: r.out.answer });
  if (!players.length)
    return;
  const label = (p) => `${p.name}${p.side === "opponent" ? " (them)" : ""}`;
  const open = players.filter((p) => p.answer === "unanswered");
  const lines = players.map((p) => p.answer === "plays" ? `${label(p)} is tagged OUT: counted as playing, as you said.` : p.answer === "out" ? `${label(p)} is tagged OUT: counted out this matchup, as you said.` : `${label(p)} is tagged OUT${p.return_date ? ` (return ${p.return_date})` : ""}: not confirmed with you, counted with the league page's tag.`);
  return {
    ...open.length ? { question: `Is ${open.length === 1 ? "this player" : "any of these players"} tagged OUT (not in an IL slot) playing this matchup? ${open.map(label).join(", ")}. Tell me who to count as playing.` } : {},
    players,
    lines
  };
}

// src/veto.ts
var VETO_RANK_RATIO = 4;
var VETO_RANK_GAP = 80;
var VETO_ROSTERED_GAP = 50;
var ord = (n) => {
  const s = ["th", "st", "nd", "rd"], v = n % 100;
  return n + (s[(v - 20) % 10] ?? s[v] ?? s[0]);
};
function reviewLine(review, several = false) {
  const it = several ? "such a trade" : "it";
  return review === "league_vote" ? `Leagues that vote on trades may veto ${it}.` : review === "commissioner" ? `A commissioner who reviews trades may veto ${it}.` : "In leagues that review trades, deals that look this uneven can be vetoed.";
}
function rankGap(a, b) {
  const lo = Math.min(a, b), hi = Math.max(a, b);
  return { ratio: hi / Math.max(1, lo), gap: hi - lo };
}
function vetoNote(give, get, review) {
  if (review === "none" || give.length === 0 || get.length === 0)
    return;
  const all = [...give, ...get];
  const source = all.every((p) => p.hostRank !== undefined) ? "host" : all.every((p) => p.engineRank !== undefined) ? "engine" : "none";
  const rankOf = (p) => source === "host" ? p.hostRank : source === "engine" ? p.engineRank : undefined;
  const key = (p) => rankOf(p) ?? (p.pctRostered !== undefined ? 101 - p.pctRostered : 1e9);
  const best = (ps) => ps.reduce((b, p) => key(p) < key(b) ? p : b);
  const g = best(give), r = best(get);
  const rg = rankOf(g), rr = rankOf(r);
  const ranks = rg !== undefined && rr !== undefined ? rankGap(rg, rr) : undefined;
  const rostered = g.pctRostered !== undefined && r.pctRostered !== undefined ? Math.round(Math.abs(g.pctRostered - r.pctRostered)) : undefined;
  const lopsided = ranks !== undefined && ranks.ratio >= VETO_RANK_RATIO && ranks.gap >= VETO_RANK_GAP || rostered !== undefined && rostered >= VETO_ROSTERED_GAP;
  if (!lopsided)
    return;
  const vp = (p) => ({ name: p.name, ...rankOf(p) !== undefined ? { rank: rankOf(p) } : {}, ...p.pctRostered !== undefined ? { pct_rostered: Math.round(p.pctRostered) } : {} });
  const basis = give.length === 1 && get.length === 1 ? "one_for_one" : "best_player";
  const by = source === "engine" ? " (ranks by this model's player value)" : "";
  const desc = (p) => {
    const parts = [...rankOf(p) !== undefined ? [`ranked ${ord(rankOf(p))}`] : [], ...p.pctRostered !== undefined ? [`${Math.round(p.pctRostered)}% rostered`] : []];
    return `${p.name} is ${parts.join(" and ")}`;
  };
  const lead = basis === "one_for_one" ? "This" : "Comparing the best player on each side, this";
  const reviewed = reviewLine(review);
  const text = `${lead} may look lopsided to your league: ${desc(g)}, ${desc(r)}${by}. ${reviewed}`;
  return {
    rank_source: source,
    basis,
    you_give: vp(g),
    you_get: vp(r),
    ...ranks ? { rank_ratio: Math.round(ranks.ratio * 10) / 10, rank_gap: ranks.gap } : {},
    ...rostered !== undefined ? { rostered_gap: rostered } : {},
    trade_review: review ?? "unknown",
    text
  };
}
function looker(estimated, lists, snapshotPlayers) {
  const order = estimated ? [...estimated.entries()].sort((a, b) => b[1].value - a[1].value) : [];
  const engine = new Map(order.map(([id], i) => [id, i + 1]));
  const host = new Map;
  for (const list of lists)
    for (const r of list) {
      if (r.rank === undefined && r.pct_rostered === undefined)
        continue;
      const hit = resolvePlayer(r.name, snapshotPlayers);
      if (hit.status !== "matched")
        continue;
      const h = host.get(hit.player.id) ?? {};
      host.set(hit.player.id, { rank: h.rank ?? r.rank, pct_rostered: h.pct_rostered ?? r.pct_rostered });
    }
  return (e) => {
    const h = host.get(e.id);
    return {
      id: e.id,
      name: e.name,
      ...estimated ? { engineRank: engine.get(e.id) ?? order.length + 1 } : {},
      ...h?.rank !== undefined && h.rank > 0 ? { hostRank: h.rank } : {},
      ...h?.pct_rostered !== undefined ? { pctRostered: h.pct_rostered } : {}
    };
  };
}
function tradeMarket(give, get) {
  if (give.length === 0 || get.length === 0)
    return;
  const mp = (p) => ({ name: p.name, ...p.pctRostered !== undefined ? { pct_rostered: Math.round(p.pctRostered) } : {}, ...p.hostRank !== undefined ? { yahoo_rank: p.hostRank } : {}, ...p.engineRank !== undefined ? { our_rank: p.engineRank } : {} });
  const out = { give: give.map(mp), get: get.map(mp) };
  if (![...out.give, ...out.get].every((p) => p.pct_rostered !== undefined))
    return out;
  const best = (ps) => ps.reduce((b, p) => p.pct_rostered > b.pct_rostered ? p : b);
  const g = best(out.give), r = best(out.get);
  const gap = Math.abs(g.pct_rostered - r.pct_rostered);
  out.leans = g.pct_rostered > r.pct_rostered ? "them" : g.pct_rostered < r.pct_rostered ? "you" : "even";
  out.rostered_gap = gap;
  const list = (ps) => ps.map((p) => `${p.name} (${p.pct_rostered}%)`).join(", ");
  const lead = `By Yahoo % rostered, how the other owner sees players: you give ${list(out.give)}, you get ${list(out.get)}.`;
  const several = out.give.length > 1 || out.get.length > 1 ? " best-rostered" : "";
  out.text = `${lead} ${out.leans === "them" ? `They get the more-rostered${several} player (by ${gap} points), so it may appeal to them.` : out.leans === "you" ? `You get the more-rostered${several} player (by ${gap} points), so they may be slow to accept.` : `The${several} players are equally rostered.`}`;
  return out;
}

// src/card.ts
var resultLabel = (r) => r.replace(/-0$/, "");
var TBD_NOTE = "Some games still TBD: game counts may be low.";
var SHOOTING_NOTE = "Shooting so far: estimated.";
var NO_ADDS = "No adds left.";
var signed2 = (x) => {
  const r = Math.round(x * 100) / 100;
  return r > 0 ? `+${r.toFixed(2)}` : r < 0 ? `−${(-r).toFixed(2)}` : "0.00";
};
var eachPuntLine = (punted, fit) => fit ? `Overall ${signed2(fit.overall)} categories a week; with your stated punt (${punted.join(", ")}): ${signed2(fit.delta)} of ${fit.kept}.` : `Punting ${punted.join(", ")}: these numbers count every category.`;
var signedPct = (x) => {
  const r = Math.round(x);
  return r > 0 ? `+${r}%` : r < 0 ? `−${-r}%` : "0%";
};
function wholePoints(d, total) {
  const keys = Object.keys(d);
  const target = Math.round((total ?? keys.reduce((t, k) => t + d[k], 0)) * 100);
  const raw = keys.map((k) => ({ k, v: d[k] * 100, f: Math.floor(d[k] * 100 + 0.000000001) }));
  let diff = target - raw.reduce((t, r) => t + r.f, 0);
  const byFrac = [...raw].sort((a, b) => b.v - b.f - (a.v - a.f));
  for (let i = 0;diff !== 0 && byFrac.length; i++) {
    if (diff > 0) {
      byFrac[i % byFrac.length].f++;
      diff--;
    } else {
      byFrac[byFrac.length - 1 - i % byFrac.length].f--;
      diff++;
    }
  }
  return Object.fromEntries(raw.map((r) => [r.k, r.f]));
}
var signedWins = (x) => {
  const a = Math.abs(x), t = a >= 0.095 ? a.toFixed(1) : a.toFixed(2);
  return Number(t) === 0 ? "0.0" : `${x > 0 ? "+" : "−"}${t}`;
};
var matchupsLabel = (n) => n <= 1 ? "this matchup" : `next ${n} matchups`;
var WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
var weekdayOf = (d) => WEEKDAYS[new Date(d + "T00:00:00Z").getUTCDay()];
var toneOf = (pct) => pct >= 60 ? "win" : pct <= 40 ? "loss" : "even";
function likelyScore(distributionPct) {
  if (distributionPct.length < 2)
    return;
  const n = distributionPct.length - 1;
  const k = distributionPct.reduce((best, x, i) => x > distributionPct[best] ? i : best, 0);
  return { score: `${k}-${n - k}`, pct: distributionPct[k] };
}
function weeklyGamesByDay(c, start, side) {
  if (side.byDay)
    return side.byDay;
  const out = new Map;
  for (const r of side.chosen) {
    if (!r.active)
      continue;
    for (const g of gameWeights(c.snapshot, r.entry.team, start, c.gamesFor(r.entry.team), r.av, c.periodEnd).games)
      if (g.w > 0)
        out.set(g.date, (out.get(g.date) ?? 0) + 1);
  }
  return out;
}
function buildMatchupCard(o, c) {
  const daily = o.daily;
  const start = o.week_start;
  const realOpp = o.opponent === "roster";
  const firstOpen = daily?.from ?? c.asOf;
  const days = [];
  if (start && c.snapshot.schedule?.days) {
    const byDay = daily?.games_by_day ? new Map(daily.games_by_day.map((d) => [d.date, d])) : undefined;
    const mine = byDay ? undefined : weeklyGamesByDay(c, start, c.me);
    const theirs = byDay || !c.opp ? undefined : weeklyGamesByDay(c, start, c.opp);
    for (let d = start;d <= c.periodEnd; d = addDays(d, 1)) {
      const done = o.so_far_counted && d < firstOpen;
      const you = byDay ? byDay.get(d)?.you ?? 0 : mine.get(d) ?? 0;
      const opponent = !realOpp ? null : byDay ? byDay.get(d)?.opponent ?? 0 : theirs?.get(d) ?? 0;
      days.push({ date: d, weekday: weekdayOf(d), state: done ? "done" : d === c.asOf ? "today" : "upcoming", you, opponent });
    }
  }
  const open = days.filter((d) => d.state !== "done");
  const sumRows = (s) => Math.round(s.chosen.filter((r) => r.active).reduce((t, r) => t + (o.so_far_counted ? countedLeft(r) : countedGames(r)), 0));
  const games_left = days.length ? { you: open.reduce((t, d) => t + d.you, 0), opponent: realOpp ? open.reduce((t, d) => t + (d.opponent ?? 0), 0) : null } : { you: sumRows(c.me), opponent: realOpp && c.opp ? sumRows(c.opp) : null };
  const headline = daily ? { label: "week win chance with daily lineups", win_pct: daily.baseline_week_win_pct } : { label: "week win chance", win_pct: o.week_win_pct, ...o.week_tie_pct ? { tie_pct: o.week_tie_pct } : {} };
  const card = {
    kind: "matchup",
    header: {
      period_start: start,
      period_end: start ? c.periodEnd : null,
      ...c.weekLabel ? { week_label: c.weekLabel } : {},
      opponent: realOpp ? c.opponentName ?? "opponent" : "typical opponents",
      live_score: o.live_score
    },
    headline,
    games_left,
    days,
    ...c.notes?.length ? { notes: c.notes } : {}
  };
  if (c.points) {
    const e = daily?.likely_final.expected_points ?? o.expected_points;
    if (e)
      card.expected_points = e;
  } else {
    const lf = daily?.likely_final.categories;
    const each = daily ? daily.each_category : o.each_category;
    const score = each ? { score: resultLabel(each.most_likely), pct: each.most_likely_pct } : lf ? { score: lf.most_likely, pct: lf.most_likely_pct } : likelyScore(o.distribution_pct);
    if (score)
      card.likely_final = score;
    if (each)
      card.each = { expected: each.expected_categories_won, total: each.categories_total, label: daily ? "expected categories won with daily lineups" : "expected categories won this week" };
    const cats = daily?.categories_pct ?? o.categories;
    card.categories = c.categoryOrder.filter((k) => (k in cats)).map((k) => ({
      name: k,
      win_pct: cats[k],
      tone: toneOf(cats[k]),
      ...each && each.category_ties_pct[k] ? { tie_pct: each.category_ties_pct[k] } : {}
    }));
  }
  return card;
}
var esc = (s) => s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
var MONTHS2 = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
var short = (d) => `${MONTHS2[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
var num = (x) => Number.isInteger(x) ? String(x) : x.toFixed(1);
var CSS = `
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
function whatIfLine(me, opp) {
  const parts = [];
  for (const [side, them] of [[me, false], [opp, true]]) {
    for (const r of side?.rows ?? []) {
      const s = r.scenario;
      if (!s || !(r.lost > 0))
        continue;
      const when = s.returns ? `back ${short(s.returns)}` : s.out_until ? s.out_from ? `out ${short(s.out_from)} through ${short(s.out_until)}` : `out through ${short(s.out_until)}` : s.out_from ? `out from ${short(s.out_from)}` : "out all period";
      parts.push(`${r.entry.name}${them ? " (them)" : ""} ${when}`);
    }
  }
  return parts.length ? `What-if: ${parts.join("; ")}. Your assumption${parts.length > 1 ? "s" : ""}, not the real projection.` : undefined;
}
var WHATIF_CSS = `
.fa-card .fa-whatif{margin:10px 0 0;padding:6px 10px;border:1px dashed var(--fa-today);border-radius:6px;font-size:13px;color:var(--fa-today)}
`;
var whatIfHtml = (line) => line ? `<div class="fa-whatif" role="note">${esc(line)}</div>` : "";
var NOTES_CSS = `
.fa-card .fa-notes{margin:14px 0 0;padding:0;list-style:none;font-size:12px;color:var(--fa-muted)}
.fa-card .fa-notes li+li{margin-top:4px}
`;
function renderMatchupCard(card) {
  const h = card.header;
  const period = h.period_start && h.period_end ? `${short(h.period_start)} to ${short(h.period_end)}` : "this week";
  const title = [h.week_label ? esc(h.week_label) : period, `vs ${esc(h.opponent)}`].join(" · ");
  const notStarted = h.live_score === "not_started";
  const pill = notStarted ? h.period_start ? `<span class="fa-pill">starts ${weekdayOf(h.period_start)} ${short(h.period_start)}</span>` : "" : `<span class="fa-pill" title="live score">live score: ${esc(h.live_score)}</span>`;
  const sub = [];
  if (card.likely_final)
    sub.push(`<span>Likely final <b>${esc(card.likely_final.score)}</b> (${card.likely_final.pct}% chance)</span>`);
  if (card.headline.tie_pct)
    sub.push(`<span>Tie <b>${card.headline.tie_pct}%</b></span>`);
  sub.push(`<span>${notStarted ? "Games" : "Games left"}: you <b>${card.games_left.you}</b>${card.games_left.opponent === null ? "" : `, them <b>${card.games_left.opponent}</b>`}</span>`);
  let body = "";
  if (card.categories?.length) {
    body = `${card.each ? `<div class="fa-legend" style="margin:0 0 8px">Chance to win each category</div>` : ""}<div class="fa-rows">${card.categories.map((c) => `<span>${esc(c.name)}</span><div class="fa-track"><div class="fa-fill fa-${c.tone}" style="width:${Math.max(0, Math.min(100, c.win_pct))}%"></div></div><span class="fa-pct">${c.win_pct}%${c.tie_pct ? ` · tie ${c.tie_pct}%` : ""}</span>`).join("")}</div>`;
  } else if (card.expected_points) {
    const e = card.expected_points;
    body = `<div class="fa-points"><div>You<span>${num(e.you)}</span></div><div>Them<span>${num(e.opponent)}</span></div><div>Margin<span>${e.margin > 0 ? "+" : ""}${num(e.margin)}</span></div></div>`;
  }
  const days = card.days.length ? `<div class="fa-legend">Games each day: you / them</div><div class="fa-days" style="grid-template-columns:repeat(${Math.min(card.days.length, 7)},minmax(0,1fr))">${card.days.map((d) => `<div class="fa-day fa-${d.state}"><small>${d.weekday} ${Number(d.date.slice(8, 10))}</small>${d.state === "done" ? "done" : `${d.you} / ${d.opponent ?? "–"}`}</div>`).join("")}</div>` : "";
  const notesCss = card.notes?.length ? NOTES_CSS : "";
  const notesHtml = card.notes?.length ? `<ul class="fa-notes">${card.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : "";
  const noteLine = h.note ? `<div class="fa-label" style="margin:0 0 8px">${esc(h.note)}</div>` : "";
  const whatIf = card.final ? "" : whatIfHtml(card.what_if);
  const whatIfCss = whatIf ? WHATIF_CSS : "";
  if (card.final) {
    const f = card.final;
    const R = { won: "W", lost: "L", tied: "T" };
    const fmt = (name, v) => name.includes("%") ? `${(v * 100).toFixed(1)}%` : num(v);
    const rows = f.categories?.length ? `<div class="fa-rows">${f.categories.map((c) => `<span>${esc(c.name)}</span><span>${fmt(c.name, c.you)} – ${fmt(c.name, c.opponent)}</span><span class="fa-pct">${R[c.result]}</span>`).join("")}</div>` : "";
    return `<div class="fa-card"><style>${CSS.trim()}${notesCss}</style>` + `<div class="fa-head"><span>${title}</span></div>${noteLine}` + `<div class="fa-big">${esc(f.score)}</div><div class="fa-label">Final: you ${f.result}</div>${rows}${notesHtml}</div>`;
  }
  return `<div class="fa-card"><style>${CSS.trim()}${notesCss}${whatIfCss}</style>` + `<div class="fa-head"><span>${title}</span>${pill}</div>${noteLine}${whatIf}` + (card.each ? `<div class="fa-big">${card.each.expected.toFixed(1)} <span style="font-size:20px;color:var(--fa-muted)">of ${card.each.total}</span></div><div class="fa-label">${esc(cap(card.each.label))}</div>` : `<div class="fa-big">${card.headline.win_pct}%</div><div class="fa-label">${esc(card.headline.label[0].toUpperCase() + card.headline.label.slice(1))}</div>`) + `<div class="fa-sub">${sub.join("")}</div>${body}${days}${notesHtml}</div>`;
}
var ordinal = (n) => {
  const m = n % 100, s = m >= 11 && m <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th";
  return `${n}${s}`;
};
var clampPct = (x) => Math.max(0, Math.min(100, Math.round(x)));
function buildTeamCheckCard(o, teamName) {
  const notes = o.warnings.map((w) => w.includes("Scoring format not set") ? "Format not set: scored as one win a week." : w);
  if ("roto" in o) {
    const t = o.team_check;
    const teams = o.league.teams;
    const byCode = new Map(t.categories.map((c) => [c.category, c]));
    if (o.basis.shooting_counts === "estimated")
      notes.push(SHOOTING_NOTE);
    return {
      kind: "team-check",
      header: { team: teamName ?? t.team, format: "roto" },
      headline: {
        kind: "place",
        label: "expected finish",
        place: t.expected_place,
        teams,
        expected_points: t.expected_points,
        current_points: t.current_points,
        first_pct: t.first_pct,
        top_pct: t.top_pct,
        top: o.basis.top
      },
      rows_label: `Expected roto points by category (of ${teams})`,
      rows: o.categories_used.filter((k) => byCode.has(k)).map((k) => {
        const c = byCode.get(k);
        return { name: k, band: c.band, bar_pct: clampPct(c.expected_points / teams * 100), value: num(c.expected_points) };
      }),
      notes
    };
  }
  const teams = o.league.teams;
  const m = o.matchup;
  if (m?.schedule_incomplete)
    notes.push(TBD_NOTE);
  const notScored = o.assumptions.find((a) => a.startsWith("NOT SCORED: "));
  if (notScored)
    notes.push(`Not counted: ${notScored.slice("NOT SCORED: ".length).split(".")[0]}.`);
  const realOpp = m?.opponent === "roster";
  const ec = m && "each_category" in m ? m.each_category : undefined;
  const headline = ec ? { kind: "categories", label: realOpp ? "expected categories won in this week's matchup" : "expected categories won in a typical week", expected: ec.expected_categories_won, total: ec.categories_total, most_likely: resultLabel(ec.most_likely), most_likely_pct: ec.most_likely_pct } : m ? { kind: "win", label: realOpp ? "chance to win this week's matchup" : "chance to win a typical week", win_pct: m.week_win_pct, ..."week_tie_pct" in m && m.week_tie_pct ? { tie_pct: m.week_tie_pct } : {} } : undefined;
  const rows_label = `Season strength among simulated ${teams}-team rosters (percentile)`;
  const custom = "custom_categories" in o;
  if (custom && o.points) {
    const p = o.points;
    const e = m && "expected_points" in m ? m.expected_points : undefined;
    return {
      kind: "team-check",
      header: { team: teamName ?? "Your team", format: "points" },
      ...headline ? { headline } : {},
      ...e ? { expected_points: { ...e, opponent_label: realOpp ? "opponent" : "typical team" } } : {},
      rows_label,
      rows: [{ name: "Week points", band: p.band, bar_pct: clampPct(p.percentile), value: ordinal(p.percentile) }],
      notes
    };
  }
  const order = custom ? o.categories_used : [...CATEGORIES];
  const byCat = new Map((o.ranking ?? []).map((r) => [r.category, r]));
  return {
    kind: "team-check",
    header: { team: teamName ?? "Your team", format: `${order.length} categories` },
    ...headline ? { headline } : {},
    rows_label,
    rows: order.filter((k) => byCat.has(k)).map((k) => {
      const r = byCat.get(k);
      return { name: k, band: r.band, bar_pct: clampPct(r.percentile), value: ordinal(r.percentile) };
    }),
    notes
  };
}
var RATE_CODES = new Set(["FG%", "FT%", "3P%", "A/T"]);
var perWeek = (code, x) => code === "A/T" ? x.toFixed(2) : RATE_CODES.has(code) ? `${(x * 100).toFixed(1)}%` : `${x.toFixed(1)}/wk`;
var weeksText = (lr) => Number.isInteger(lr.weeks) ? `next ${lr.weeks} week${lr.weeks === 1 ? "" : "s"}` : `next ${lr.weeks} weeks`;
function applyLeagueRank(card, lr) {
  const bandOf = (p) => p >= 85 ? "elite" : p >= 60 ? "strong" : p >= 40 ? "neutral" : "weak";
  const how = lr.lineup === "daily" ? "whole roster, daily lineups" : "whole roster";
  const byCat = new Map(lr.categories.map((c) => [c.category, c]));
  const known = card.rows.filter((r) => byCat.has(r.name));
  if (lr.source === "leaguemates") {
    const n = lr.teams;
    card.rows_label = `Per week (average week, ${weeksText(lr)}) and rank among the ${n} teams in your league (${how})`;
    card.rows = known.map((r) => {
      const c = byCat.get(r.name), p = n > 1 ? (n - c.rank) / (n - 1) * 100 : 50;
      return { name: r.name, band: bandOf(p), bar_pct: clampPct(p), value: `${perWeek(r.name, c.you)} · ${ordinal(c.rank)} of ${n}` };
    });
    const h = lr.headline, pu = h.punt;
    if (pu && pu.rank !== undefined) {
      const overall = { ...h.expected_categories !== undefined ? { expected: h.expected_categories, total: h.of } : { win_pct: h.week_win_pct }, rank: h.rank };
      card.headline = pu.expected_categories !== undefined ? { kind: "league", label: `expected kept categories won a week against an average leaguemate (punting ${pu.punted.join(", ")})`, expected: pu.expected_categories, total: pu.of, rank: pu.rank, teams: n, overall } : { kind: "league", label: `chance to beat an average leaguemate in a week (punting ${pu.punted.join(", ")})`, win_pct: pu.week_win_pct, rank: pu.rank, teams: n, overall };
      return;
    }
    card.headline = h.expected_categories !== undefined ? { kind: "league", label: "expected categories won a week against an average leaguemate", expected: h.expected_categories, total: h.of, rank: h.rank, teams: n } : { kind: "league", label: "chance to beat an average leaguemate in a week", win_pct: h.week_win_pct, rank: h.rank, teams: n };
  } else {
    card.rows_label = `Per week (average week, ${weeksText(lr)}) and percentile among typical teams from simulated drafts (${how})`;
    card.rows = known.map((r) => {
      const c = byCat.get(r.name);
      return { name: r.name, band: bandOf(c.percentile), bar_pct: clampPct(c.percentile), value: `${perWeek(r.name, c.you)} · ${ordinal(c.percentile)} pct` };
    });
  }
}
var TEAM_CSS = `
.fa-card{--fa-win-bg:var(--color-background-success,#e6f2ea);--fa-loss-bg:var(--color-background-danger,#f8e5e2);--fa-win-line:var(--color-border-success,#b5d9c2)}
@media (prefers-color-scheme:dark){.fa-card{--fa-win-bg:var(--color-background-success,#1e3326);--fa-loss-bg:var(--color-background-danger,#3a2320);--fa-win-line:var(--color-border-success,#2f5a3e)}}
.fa-card .fa-rows.fa-team{grid-template-columns:auto 1fr auto}
.fa-card .fa-rowlabel{font-size:12px;color:var(--fa-muted);margin:0 0 8px}
.fa-card .fa-notes{margin:14px 0 0;padding:0;list-style:none;font-size:12px;color:var(--fa-muted)}
.fa-card .fa-notes li+li{margin-top:4px}
`;
var BAND_FILL = { elite: "win", strong: "win", neutral: "even", weak: "loss" };
function renderTeamCheckCard(card) {
  const h = card.header;
  const head = `<div class="fa-head"><span>${esc(h.team)}</span><span class="fa-pill">${esc(h.format)}</span></div>`;
  const sub = [];
  let big = "";
  const hl = card.headline;
  if (hl?.kind === "win") {
    big = `<div class="fa-big">${hl.win_pct}%</div><div class="fa-label">${esc(cap(hl.label))}</div>`;
    if (hl.tie_pct)
      sub.push(`<span>Tie <b>${hl.tie_pct}%</b></span>`);
  } else if (hl?.kind === "categories") {
    big = `<div class="fa-big">${hl.expected.toFixed(1)} <span style="font-size:20px;color:var(--fa-muted)">of ${hl.total}</span></div><div class="fa-label">${esc(cap(hl.label))}</div>`;
    sub.push(`<span>Most likely <b>${esc(hl.most_likely)}</b> (${hl.most_likely_pct}% chance)</span>`);
  } else if (hl?.kind === "league") {
    big = hl.expected !== undefined ? `<div class="fa-big">${hl.expected.toFixed(1)} <span style="font-size:20px;color:var(--fa-muted)">of ${hl.total}</span></div><div class="fa-label">${esc(cap(hl.label))}</div>` : `<div class="fa-big">${hl.win_pct}%</div><div class="fa-label">${esc(cap(hl.label))}</div>`;
    sub.push(`<span>Rank <b>${ordinal(hl.rank)}</b> of ${hl.teams} in your league</span>`);
    if (hl.overall)
      sub.push(`<span>Overall <b>${hl.overall.expected !== undefined ? `${hl.overall.expected.toFixed(1)} of ${hl.overall.total}` : `${hl.overall.win_pct}%`}</b>, ${ordinal(hl.overall.rank)}</span>`);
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
  const rows = card.rows.length ? `<div class="fa-rows fa-team">${card.rows.map((r) => `<span>${esc(r.name)}</span><div class="fa-track"><div class="fa-fill fa-${BAND_FILL[r.band]}" style="width:${r.bar_pct}%"></div></div><span class="fa-pct">${esc(r.value)}</span>`).join("")}</div>` : "";
  const label = card.rows.length ? `<div class="fa-rowlabel">${esc(card.rows_label)}</div>` : "";
  const notes = card.notes.length ? `<ul class="fa-notes">${card.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : "";
  return `<div class="fa-card"><style>${CSS.trim()}${TEAM_CSS}</style>${head}${big}${subHtml}${points}${label}${rows}${notes}</div>`;
}
var cap = (s) => s[0].toUpperCase() + s.slice(1);
var signed = (x) => x > 0 ? `+${x.toFixed(1)}` : x < 0 ? `−${(-x).toFixed(1)}` : "0.0";
var weeksLabel = (n) => n === 1 ? "next week" : `next ${n} weeks`;
var toneOfDelta = (d) => d > 0 ? "win" : d < 0 ? "loss" : "even";
var onReturnLine = (r) => `When ${r.back.join(" and ")} return${r.back.length === 1 ? "s" : ""}: ${r.over} over, ${r.sit.join(" and ")} sit${r.sit.length === 1 ? "s" : ""}.`;
function rosterRuleLine(you, them) {
  const part = (who, r) => {
    if (!r)
      return [];
    const out = [];
    if (r.dropped.length)
      out.push(`${who} drop ${r.dropped.join(", ")}`);
    return out;
  };
  const parts = [...part("you", you?.roster_rule), ...part("they", them?.roster_rule)];
  return parts.length ? `Roster: ${parts.join("; ")}.` : undefined;
}
var lookOf = (p) => [...p.rank !== undefined ? [`ranked ${ordinal(p.rank)}`] : [], ...p.pct_rostered !== undefined ? [`${p.pct_rostered}% rostered`] : []].join(" and ");
var unresolvedQuestion = (u) => `Can't score this trade yet: which player is "${u.input}"?${u.candidates.length ? ` (${u.candidates.join(", ")})` : ""}`;
function buildTradeCard(o, c) {
  const format = `${c.points ? "points" : `${c.categoryOrder.length} categories`}${c.daily ? ", daily lineups" : ""}`;
  if (o.unresolved?.length)
    return { kind: "trade", mode: "evaluate", header: { format }, unresolved: o.unresolved.map(unresolvedQuestion), notes: [] };
  const notes = [...c.leftOut ?? []];
  const puntSide = (x) => c.each ? x.each_punt_fit ? { d: x.each_punt_fit.delta_categories, b: x.each_punt_fit.before_expected_categories, a: x.each_punt_fit.after_expected_categories } : undefined : x.punt_fit ? { d: x.punt_fit.delta_points, b: x.punt_fit.before_week_win_pct, a: x.punt_fit.after_week_win_pct } : undefined;
  const fitOf = (x) => x.each_punt_fit ?? x.punt_fit;
  const anyFit = o.you ? fitOf(o.you) : (o.offers ?? []).map((x) => fitOf(x.you)).find(Boolean);
  const byPunt = Boolean(anyFit);
  if (anyFit) {
    const kept = o.you?.each_punt_fit?.kept ?? (o.offers ?? []).map((x) => x.you.each_punt_fit?.kept).find((k) => k !== undefined);
    notes.push(`With your stated punt (${anyFit.punted.join(", ")}), the numbers count ${kept !== undefined ? `your ${kept} kept categories` : "the categories you kept"}; "overall" counts every category.`);
  } else if (c.each && c.eachPunt?.length)
    notes.push(eachPuntLine(c.eachPunt));
  if (o.schedule_incomplete)
    notes.push(TBD_NOTE);
  const pcts = (ps) => ps.map((p) => `${p.name} ${p.pct_rostered}%`).join(", ");
  const market = o.market?.leans ? `Yahoo % rostered: you give ${pcts(o.market.give)}; you get ${pcts(o.market.get)}${o.market.leans === "them" ? " (more appealing to them)" : o.market.leans === "you" ? " (they may be slow to accept)" : ""}` : undefined;
  const against = o.opponents === "schedule" ? "Against your real opponent each week (league schedule)" : o.opponents === "league_average" ? "Against your league's other teams (average)" : o.opponents === "typical" ? "Against typical opponents (league rosters not read)" : undefined;
  const headN = o.weeks_used.length, nearN = o.next_weeks?.weeks_used.length ?? c.nearWeeks;
  const span = o.horizon_span ? `${shortDate(o.horizon_span.start)} - ${shortDate(o.horizon_span.end)}` : "";
  const headLabel = o.horizon === "rest_of_season" ? `per week, ${span || "rest of season"}` : c.each ? matchupsLabel(headN) : weeksLabel(headN);
  const headMul = o.horizon === "rest_of_season" ? 1 : headN;
  const nearLabel = c.each ? matchupsLabel(nearN) : weeksLabel(nearN);
  const W = (d, n) => Math.round(d * n * 100) / 100;
  const OD = (x) => c.each ? x.delta_categories ?? 0 : x.delta_points;
  const D = (x) => (byPunt ? puntSide(x)?.d : undefined) ?? OD(x);
  const B = (x) => (byPunt ? puntSide(x)?.b : undefined) ?? (c.each ? x.before_expected_categories ?? 0 : x.before_week_win_pct);
  const A = (x) => (byPunt ? puntSide(x)?.a : undefined) ?? (c.each ? x.after_expected_categories ?? 0 : x.after_week_win_pct);
  const unit = c.each ? { unit: "categories" } : {};
  if (o.mode === "search") {
    const offers = (o.offers ?? []).slice(0, 5).map((x) => ({
      give: x.give,
      get: x.get,
      delta_points: D(x.you),
      ...x.next_weeks ? { next_delta_points: D(x.next_weeks.you) } : {},
      ...x.if_out_a_month ? { out_month_delta_points: D(x.if_out_a_month.you) } : {},
      ...c.each ? {
        category_wins: W(D(x.you), headMul),
        ...x.next_weeks ? { next_category_wins: W(D(x.next_weeks.you), nearN) } : {},
        ...x.if_out_a_month ? { out_month_category_wins: W(D(x.if_out_a_month.you), headMul) } : {}
      } : {},
      ...OD(x.other_team) < 0 ? { other_delta_points: OD(x.other_team) } : {},
      ...byPunt ? { overall_delta_points: OD(x.you), ...c.each ? { overall_category_wins: W(OD(x.you), headMul) } : {} } : {}
    }));
    const per = (d) => c.each ? `${signed2(d)} categories a week` : `${signed(d)} points`;
    if (o.explain && (o.offers ?? []).length < (c.top ?? 5))
      notes.push(o.explain.split(/(?<=\.) /).filter((x) => !x.includes("`near_misses`")).join(" "));
    for (const x of (o.near_misses ?? []).filter((n) => !n.reason))
      notes.push(`Near-miss, not offered: ${x.give} → ${x.get} (you ${per(D(x.you))}, them ${per(OD(x.other_team))}).`);
    const od = o.out_no_date;
    if (od && offers.some((x) => x.out_month_delta_points !== undefined))
      notes.push(`${od.players.join(", ")}: OUT with no return date. Offers assume back ${short(od.back_next_week)}; "out a month" is back ${short(od.out_a_month)}.`);
    const hasNext = offers.some((x) => x.next_delta_points !== undefined);
    const flagged = (o.offers ?? []).slice(0, 5).flatMap((x) => x.veto_note ? [x.veto_note] : []);
    for (const v of flagged)
      notes.push(`${v.you_give.name} (${lookOf(v.you_give)}) → ${v.you_get.name} (${lookOf(v.you_get)}) may look lopsided to your league${v.rank_source === "engine" ? ", by this model's player value rank" : ""}.`);
    if (flagged.length)
      notes.push(reviewLine(flagged[0].trade_review, true));
    for (const x of (o.offers ?? []).slice(0, 5))
      for (const l of x.low_confidence ?? [])
        notes.push(`${l}.`);
    for (const l of new Set((o.offers ?? []).slice(0, 5).flatMap((x) => x.risk ?? [])))
      notes.push(`Risk: ${l}`);
    for (const a of o.assumptions ?? [])
      if (a.startsWith("Not suggested because the league page lists"))
        notes.push(a);
    const held = (o.near_misses ?? []).filter((x) => x.reason === "low_confidence");
    for (const x of held)
      notes.push(`Not offered: ${x.give} → ${x.get} (${x.low_confidence?.[0]?.replace(/^[^:]+: /, "") ?? "few games this season"}).`);
    return {
      kind: "trade",
      mode: "search",
      ...unit,
      header: { format, ...against ? { against } : {} },
      offers,
      offer_labels: { headline: headLabel, ...hasNext ? { next: nearLabel } : {} },
      ...anyFit ? { punt_basis: { punted: anyFit.punted, ...(o.offers ?? [])[0]?.you.each_punt_fit ? { kept: o.offers[0].you.each_punt_fit.kept } : {} } } : {},
      notes
    };
  }
  const you = o.you;
  const rule = rosterRuleLine(you, o.other_team);
  const card = {
    kind: "trade",
    mode: "evaluate",
    ...unit,
    header: { format, ...c.give ? { give: c.give } : {}, ...c.get ? { get: c.get } : {}, ...rule ? { roster_rule: rule } : {}, ...against ? { against } : {}, ...market ? { market } : {} },
    headline: {
      label: headLabel,
      delta_points: D(you),
      before_pct: B(you),
      after_pct: A(you),
      ...c.each ? { category_wins: W(D(you), headMul), matchups: headN } : {},
      ...byPunt && puntSide(you) ? { basis: "punt", overall: { delta_points: OD(you), ...c.each ? { category_wins: W(OD(you), headMul) } : {} } } : {}
    },
    ...anyFit ? { punt_basis: { punted: anyFit.punted, ...you.each_punt_fit ? { kept: you.each_punt_fit.kept } : {} } } : {},
    notes
  };
  const ny = o.next_weeks?.you;
  if (ny)
    card.next = { label: nearLabel, delta_points: D(ny), before_pct: B(ny), after_pct: A(ny), ...c.each ? { category_wins: W(D(ny), nearN), matchups: nearN } : {} };
  const od = o.out_no_date;
  if (od?.if_out_a_month) {
    const a = od.if_out_a_month.you;
    card.out_a_month = { players: od.players, back_next_week: od.back_next_week, return_date: od.out_a_month, delta_points: D(a), before_pct: B(a), after_pct: A(a), ...c.each ? { category_wins: W(D(a), headMul) } : {} };
  }
  if (you.punt_fit && !byPunt)
    card.punt = { punted: you.punt_fit.punted, delta_points: you.punt_fit.delta_points, before_pct: you.punt_fit.before_week_win_pct, after_pct: you.punt_fit.after_week_win_pct };
  if (o.other_team)
    card.other_team = { delta_points: OD(o.other_team), ...c.each ? { category_wins: W(OD(o.other_team), headMul) } : {} };
  if (you.roster_rule?.filled)
    notes.push("Open roster spot: valued as a streaming spot.");
  if (o.other_team?.roster_rule?.filled)
    notes.push("Their open roster spot: valued as a streaming spot.");
  if (you.on_return)
    notes.push(onReturnLine(you.on_return));
  if (o.il_full?.you?.length)
    notes.push(ilFullNote(o.il_full.you));
  if (o.veto_note)
    notes.push(o.veto_note.text);
  for (const l of o.low_confidence ?? [])
    notes.push(`${l}.`);
  if (you.empty_slots?.length)
    notes.push(`After the trade nobody on your roster can fill your ${you.empty_slots.join(", ")} slot${you.empty_slots.length === 1 ? "" : "s"}.`);
  if (c.points) {
    if (you.expected_week_points_delta !== undefined)
      card.expected_points = { you_delta: you.expected_week_points_delta, margin_delta: you.expected_week_points_delta };
  } else if (c.each && you.categories_delta) {
    const skip = byPunt ? new Set(you.each_punt_fit?.punted ?? []) : new Set;
    const d = wholePoints(Object.fromEntries(c.categoryOrder.filter((k) => (k in you.categories_delta) && !skip.has(k)).map((k) => [k, you.categories_delta[k]])), D(you));
    card.categories = c.categoryOrder.filter((k) => (k in d)).map((k) => ({ name: k, delta_points: d[k], tone: toneOfDelta(d[k]) }));
  } else if (you.categories_delta_points) {
    const d = byPunt && you.punt_fit ? you.punt_fit.categories_delta_points : you.categories_delta_points;
    card.categories = c.categoryOrder.filter((k) => (k in d)).map((k) => ({ name: k, delta_points: d[k], tone: toneOfDelta(d[k]) }));
  }
  if (card.categories && you.categories_pct)
    card.categories = card.categories.map((x) => you.categories_pct[x.name] ? { ...x, pct: you.categories_pct[x.name] } : x);
  return card;
}
var TRADE_CSS = `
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
var dirClass = (d) => d > 0 ? "fa-up" : d < 0 ? "fa-down" : "";
function renderTradeCard(card) {
  const h = card.header;
  const cats = card.unit === "categories";
  const pts = (d, w) => cats ? `${signedWins(w ?? d)} category wins` : `${signed(d)} points of win chance`;
  const sgnU = (d, w) => cats ? `${signedWins(w ?? d)} category wins` : `${signed(d)} points`;
  const lvl = (x) => cats ? x.toFixed(2) : `${x}%`;
  const title = card.mode === "search" ? "Trade offers" : "Trade";
  let html = `<div class="fa-head"><span>${title}</span><span class="fa-pill">${esc(h.format)}</span></div>`;
  if (h.give && h.get)
    html += `<div class="fa-swap"><span>You give</span><span>${esc(h.give.join(", "))}</span><span>You get</span><span>${esc(h.get.join(", "))}</span></div>`;
  if (h.roster_rule)
    html += `<div class="fa-rule">${esc(h.roster_rule)}</div>`;
  if (h.against)
    html += `<div class="fa-rule">${esc(h.against)}</div>`;
  if (h.market)
    html += `<div class="fa-rule">${esc(h.market)}</div>`;
  if (card.unresolved?.length)
    html += card.unresolved.map((q) => `<div class="fa-mid">${esc(q)}</div>`).join("");
  else if (card.mode === "evaluate" && card.headline) {
    const hl = card.headline;
    const dw = (x) => cats ? x.category_wins ?? x.delta_points : x.delta_points;
    const side = (label, x) => `<div><div class="fa-mid ${dirClass(dw(x))}">${pts(x.delta_points, x.category_wins)}</div><div class="fa-label">${esc(cap(label))}${cats ? "" : `: ${lvl(x.before_pct)} → ${lvl(x.after_pct)}`}</div></div>`;
    const oa = card.out_a_month;
    const back = oa ? `, ${oa.players.join(", ")} back ${short(oa.back_next_week)}` : "";
    const puntTag = card.punt_basis ? `, your punt (${card.punt_basis.kept !== undefined ? `${card.punt_basis.kept} kept categories` : `no ${card.punt_basis.punted.join(", ")}`})` : "";
    const headText = cats ? `${cap(hl.label)}${back}${puntTag}` : `Week win chance${puntTag}, ${hl.label}${back}: ${lvl(hl.before_pct)} → ${lvl(hl.after_pct)}`;
    const besides = [
      ...oa ? [side(`${hl.label}, out a month (back ${short(oa.return_date)})`, oa)] : [],
      ...card.next && !cats ? [side(card.next.label, card.next)] : [],
      ...card.punt ? [side(`your stated punt (${card.punt.punted.join(", ")})`, card.punt)] : [],
      ...hl.overall ? [`<div><div class="fa-mid ${dirClass(dw(hl.overall))}">${pts(hl.overall.delta_points, hl.overall.category_wins)}</div><div class="fa-label">Overall, every category</div></div>`] : []
    ];
    html += `<div class="fa-hl"><div><div class="fa-big ${dirClass(dw(hl))}">${pts(hl.delta_points, hl.category_wins)}</div><div class="fa-label">${esc(headText)}</div></div>` + (besides.length ? `<div class="fa-besides">${besides.join("")}</div>` : "") + `</div>`;
    const sub = [];
    if (cats)
      sub.push(`<span>${lvl(hl.before_pct)} → ${lvl(hl.after_pct)} categories a week</span>`);
    if (cats && card.next)
      sub.push(`<span>${esc(cap(card.next.label))} <b class="${dirClass(dw(card.next))}">${sgnU(card.next.delta_points, card.next.category_wins)}</b></span>`);
    if (card.other_team)
      sub.push(`<span>Other team <b>${sgnU(card.other_team.delta_points, card.other_team.category_wins)}</b></span>`);
    html += `<div class="fa-sub">${sub.join("")}</div>`;
    const shown = (card.categories ?? []).filter((c) => Math.round(c.delta_points) !== 0);
    if (shown.length) {
      const scale = Math.max(5, ...shown.map((c) => Math.abs(c.delta_points)));
      html += `<div class="fa-rowlabel">${shown.some((c) => c.pct) ? "Chance to win each category, before → after" : "Change in each category's win chance"}, ${esc(cats ? hl.label.replace(/ \(.*\)$/, "") : hl.label)}</div><div class="fa-rows">${shown.map((c) => {
        const w = Math.min(50, Math.abs(c.delta_points) / scale * 50);
        const pos = c.delta_points >= 0 ? `left:50%` : `right:50%`;
        return `<span>${esc(c.name)}</span><div class="fa-div"><div class="fa-fill fa-${c.tone}" style="${pos};width:${w.toFixed(1)}%"></div></div><span class="fa-pct ${dirClass(c.delta_points)}">${c.pct ? `${c.pct[0]}% → ${c.pct[1]}%` : signedPct(c.delta_points)}</span>`;
      }).join("")}</div>`;
    } else if (card.expected_points) {
      const e = card.expected_points;
      html += `<div class="fa-points"><div>Expected week points<span class="${dirClass(e.you_delta)}">${signed(e.you_delta)} fantasy points</span></div><div>Margin vs typical teams<span class="${dirClass(e.margin_delta)}">${signed(e.margin_delta)} fantasy points</span></div></div>`;
    }
  } else if (card.offers) {
    const l = card.offer_labels;
    html += `<div class="fa-sub"></div>`;
    html += card.offers.length ? `<div class="fa-rowlabel">${cats ? "Category wins added" : "Change in your week win chance (points of win chance)"}${card.punt_basis ? ` over your kept categories (punting ${esc(card.punt_basis.punted.join(", "))})` : ""}</div><div class="fa-offers" style="grid-template-columns:1fr auto${l.next ? " auto" : ""}"><span class="fa-oh">You give → you get</span><span class="fa-oh fa-num">${esc(cap(l.headline))}</span>${l.next ? `<span class="fa-oh fa-num">${esc(cap(l.next))}</span>` : ""}${card.offers.map((x) => `<span>${esc(x.give)} → ${esc(x.get)}${x.out_month_delta_points !== undefined ? `<span class="fa-label"> · out a month ${sgnU(x.out_month_delta_points, x.out_month_category_wins)}</span>` : ""}${x.overall_delta_points !== undefined ? `<span class="fa-label"> · overall ${sgnU(x.overall_delta_points, x.overall_category_wins)}</span>` : ""}${x.other_delta_points !== undefined ? `<span class="fa-label"> · costs them ${cats ? `${signed2(x.other_delta_points)} categories a week` : `${signed(x.other_delta_points)} points`}</span>` : ""}</span><span class="fa-num ${dirClass(x.delta_points)}">${sgnU(x.delta_points, x.category_wins)}</span>${l.next ? `<span class="fa-num ${dirClass(x.next_delta_points ?? 0)}">${x.next_delta_points === undefined ? "–" : sgnU(x.next_delta_points, x.next_category_wins)}</span>` : ""}`).join("")}</div>` : `<div class="fa-label">No swap found that clearly helps you and is fair to them.</div>`;
  }
  const notes = card.notes.length ? `<ul class="fa-notes">${card.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : "";
  return `<div class="fa-card"><style>${CSS.trim()}${TEAM_CSS}${TRADE_CSS}</style>${html}${notes}</div>`;
}

// src/card-lineup.ts
var WEEKDAYS2 = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
var ORDER = ["counted", "not_counted", "no_game", "out", "set"];
function buildLineupCard(d, c) {
  const g = d.lineup_grid;
  const days = g.dates.map((date) => ({ date, weekday: WEEKDAYS2[new Date(date + "T00:00:00Z").getUTCDay()], day: Number(date.slice(8, 10)), today: date === c.asOf }));
  const rows = g.players.map((p) => ({ name: p.name, cells: p.cells.map((x) => ({ state: x.state, ...x.slot ? { slot: x.slot } : {}, ...x.in_set_lineup ? { set: true } : {} })) }));
  const counted_by_day = g.dates.map((_, i) => g.players.filter((p) => p.cells[i].state === "counted").length);
  const seen = new Set(rows.flatMap((r) => r.cells.flatMap((x) => x.set ? [x.state, "set"] : [x.state])));
  const notes = [];
  if (c.scheduleIncomplete)
    notes.push(TBD_NOTE);
  notes.push(...d.gtd_lines ?? []);
  return {
    kind: "lineup",
    header: {
      team: c.teamName ?? "Your team",
      first: g.dates[0],
      last: g.dates[g.dates.length - 1],
      ...c.weekLabel ? { week_label: c.weekLabel } : {},
      slots: typeof c.slots === "number" ? `${c.slots} counted slots` : c.slots.join(" ")
    },
    days,
    rows,
    counted_by_day,
    counted_total: counted_by_day.reduce((t, x) => t + x, 0),
    ...d.set_vs_best ? { set_vs_best: {
      games_as_set: d.set_vs_best.you.games_as_set,
      games_best: d.set_vs_best.you.games_best,
      ...d.set_vs_best.as_set_expected_categories !== undefined && d.set_vs_best.your_best_expected_categories !== undefined ? { expected_categories_as_set: d.set_vs_best.as_set_expected_categories, expected_categories_best: d.set_vs_best.your_best_expected_categories } : {}
    } } : {},
    legend: ORDER.filter((s) => seen.has(s)),
    notes
  };
}
var LINEUP_CSS = `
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
var LABEL = {
  counted: "Counted",
  not_counted: "Plays, not counted",
  no_game: "No game",
  out: "Out",
  set: "In your set lineup"
};
var MONTHS3 = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
var short2 = (d) => `${MONTHS3[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
var BLOCK = (n) => n <= 14 ? n : 7;
function renderLineupCard(card) {
  const h = card.header;
  const span = h.first === h.last ? short2(h.first) : `${short2(h.first)}–${short2(h.last)}`;
  const title = [h.week_label ? esc(h.week_label) : "", `Lineups ${span}`].filter(Boolean).join(" · ");
  let html = `<div class="fa-head"><span>${esc(h.team)} · ${title}</span><span class="fa-pill">${esc(h.slots)}</span></div>${whatIfHtml(card.what_if)}`;
  const sub = [`<span>Counted games <b>${num(card.counted_total)}</b></span>`];
  if (card.set_vs_best && card.set_vs_best.games_as_set !== card.set_vs_best.games_best)
    sub.push(`<span>Games as set <b>${num(card.set_vs_best.games_as_set)}</b>, with the best lineup each day <b>${num(card.set_vs_best.games_best)}</b></span>`);
  const sv = card.set_vs_best;
  if (sv?.expected_categories_as_set !== undefined && sv.expected_categories_best !== undefined && sv.expected_categories_as_set !== sv.expected_categories_best)
    sub.push(`<span>Expected categories as set <b>${num(sv.expected_categories_as_set)}</b>, with the best lineup each day <b>${num(sv.expected_categories_best)}</b></span>`);
  html += `<div class="fa-sub" style="margin-bottom:0">${sub.join("")}</div>`;
  const n = card.days.length, size = BLOCK(n), compact = size > 7;
  for (let s = 0;s < n; s += size) {
    const idx = Array.from({ length: Math.min(size, n - s) }, (_, i) => s + i);
    const cols = `grid-template-columns:${compact ? "112px" : "150px"} repeat(${idx.length},minmax(0,1fr))`;
    let g = `<span></span>` + idx.map((i) => {
      const d = card.days[i];
      return `<span class="fa-gday${d.today ? " fa-today" : ""}">${d.weekday}<br>${d.day}</span>`;
    }).join("");
    for (const r of card.rows) {
      g += `<span class="fa-gname" title="${esc(r.name)}">${esc(r.name)}</span>` + idx.map((i) => {
        const x = r.cells[i];
        const text = x.state === "counted" ? x.slot ? esc(x.slot) : "" : x.state === "out" ? "out" : "";
        const tip = `${LABEL[x.state]}${x.slot ? ` (${x.slot})` : ""}${x.set ? ", in your set lineup" : ""}`;
        return `<span class="fa-cell fa-c-${x.state}${x.set ? " fa-set" : ""}" title="${esc(tip)}">${text}</span>`;
      }).join("");
    }
    g += `<span class="fa-gtot fa-gname">Counted</span>` + idx.map((i) => `<span class="fa-gtot">${card.counted_by_day[i]}</span>`).join("");
    html += `<div class="fa-grid" style="${cols}">${g}</div>`;
  }
  html += `<div class="fa-keys">${card.legend.map((k) => `<span><span class="fa-cell ${k === "set" ? "fa-c-no_game fa-set" : `fa-c-${k}`}"></span>${LABEL[k]}</span>`).join("")}</div>`;
  const notes = card.notes.length ? `<ul class="fa-notes">${card.notes.map((x) => `<li>${esc(cap(x))}</li>`).join("")}</ul>` : "";
  return `<div class="fa-card fa-wide"><style>${CSS.trim()}${TEAM_CSS}${LINEUP_CSS}${card.what_if ? WHATIF_CSS : ""}</style>${html}${notes}</div>`;
}

// src/catstatus.ts
var DECIDED_CUTOFF = 0.01;
var DECIDED_MIN_SHARE_PLAYED = 0.35;
var OUT_OF_REACH_SD = 4;
var SWING_LOW = 0.3;
var SWING_HIGH = 0.7;
var SWING_MOVE_POINTS = 5;
var DEFAULT_TEST_ADDS = 3;
var KEY = {
  PTS: "pts",
  REB: "reb",
  AST: "ast",
  STL: "stl",
  BLK: "blk",
  "3PM": "fg3m",
  TO: "tov",
  "FG%": "fg",
  "FT%": "ft"
};
var plusTotals = (a, b) => {
  const o = { ...a };
  for (const k of Object.keys(o))
    o[k] = a[k] + b[k];
  return o;
};
function expectedFinal(c, s) {
  const k = KEY[c];
  if (k === "fg") {
    const a = s.banked.fga + s.remaining.fga;
    return a > 0 ? (s.banked.fgm + s.remaining.fgm) / a : 0;
  }
  if (k === "ft") {
    const a = s.banked.fta + s.remaining.fta;
    return a > 0 ? (s.banked.ftm + s.remaining.ftm) / a : 0;
  }
  return s.banked[k] + s.remaining[k];
}
function liveGap(c, me, opp) {
  const k = KEY[c];
  const pct = (m, a) => a > 0 ? m / a : 0;
  if (k === "fg")
    return Math.round((pct(me.fgm, me.fga) - pct(opp.fgm, opp.fga)) * 1000) / 10;
  if (k === "ft")
    return Math.round((pct(me.ftm, me.fta) - pct(opp.ftm, opp.fta)) * 1000) / 10;
  return Math.round((me[k] - opp[k]) * 10) / 10;
}
function bestAdds(c, side, pool, k) {
  if (k <= 0 || pool.length === 0 || c === "TO")
    return [];
  const key = KEY[c];
  if (key !== "fg" && key !== "ft")
    return [...pool].sort((a, b) => b[key] - a[key]).slice(0, k).filter((x) => x[key] > 0);
  const m = key === "fg" ? "fgm" : "ftm", at = key === "fg" ? "fga" : "fta";
  let M = side.banked[m] + side.remaining[m], A = side.banked[at] + side.remaining[at];
  const left = pool.slice(), out = [];
  for (let i = 0;i < k; i++) {
    let best = -1, bestPct = A > 0 ? M / A : 0;
    left.forEach((x, j) => {
      const p = A + x[at] > 0 ? (M + x[m]) / (A + x[at]) : 0;
      if (p > bestPct + 0.000000000001) {
        bestPct = p;
        best = j;
      }
    });
    if (best < 0)
      break;
    const x = left.splice(best, 1)[0];
    out.push(x);
    M += x[m];
    A += x[at];
  }
  return out;
}
var withAdds = (s, adds) => adds.length === 0 ? s : { ...s, remaining: adds.reduce(plusTotals, s.remaining) };
function outOfReach(c, behind, ahead, scale, lowerWins = c === "TO") {
  const key = KEY[c], z = OUT_OF_REACH_SD;
  const rel = (s) => s.share > 0 ? scale / Math.sqrt(s.share) : 0;
  if (key === "fg" || key === "ft") {
    const m = key === "fg" ? "fgm" : "ftm", at = key === "fg" ? "fga" : "fta", sd = key === "fg" ? WEEKLY_LUCK_PCT.fg : WEEKLY_LUCK_PCT.ft;
    const bound = (s, up) => {
      const a = s.banked[at] + s.remaining[at];
      if (a <= 0)
        return 0;
      const rp = s.remaining[at] > 0 ? s.remaining[m] / s.remaining[at] : 0;
      const p = Math.min(1, Math.max(0, rp + (up ? 1 : -1) * z * sd * rel(s)));
      return (s.banked[m] + p * s.remaining[at]) / a;
    };
    return bound(behind, true) < bound(ahead, false);
  }
  const luck = WEEKLY_LUCK[key];
  const bound = (s, up) => s.banked[key] + s.remaining[key] * Math.max(0, 1 + (up ? 1 : -1) * z * luck * rel(s));
  return lowerWins ? bound(behind, false) > bound(ahead, true) : bound(behind, true) < bound(ahead, false);
}
var NINE_OPS = {
  gap: (c, me, opp) => liveGap(c, me.banked, opp.banked),
  bestAdds: (c, side, pool, k) => bestAdds(c, side, pool, k),
  withAdds,
  outOfReach: (c, behind, ahead, scale) => outOfReach(c, behind, ahead, scale),
  projected: (c, me, opp) => {
    const k = KEY[c];
    if (k === undefined)
      return;
    if (k === "fg" || k === "ft") {
      const at = k === "fg" ? "fga" : "fta";
      return {
        projected: { you: r1(expectedFinal(c, me) * 100), opponent: r1(expectedFinal(c, opp) * 100) },
        attempts: { you: r1(me.banked[at] + me.remaining[at]), opponent: r1(opp.banked[at] + opp.remaining[at]) }
      };
    }
    return { projected: { you: r1(expectedFinal(c, me)), opponent: r1(expectedFinal(c, opp)) } };
  }
};
var r1 = (x) => Math.round(x * 10) / 10;
function classifyCategories(o) {
  return classifyWith(o, NINE_OPS);
}
function classifyWith(o, ops) {
  return o.categories.map((c) => {
    const p = o.chance[c] ?? 0;
    const gap = ops.gap(c, o.me, o.opponent);
    if (ops.untestable?.(c)) {
      const pj = ops.projected?.(c, o.me, o.opponent);
      return { category: c, win_pct: Math.round(p * 100), gap, status: "in_play", ...pj ? { projected: pj.projected, ...pj.attempts ? { attempts: pj.attempts } : {} } : {} };
    }
    const behindIsMe = p < 0.5;
    const behind = behindIsMe ? o.me : o.opponent, ahead = behindIsMe ? o.opponent : o.me;
    const adds = ops.bestAdds(c, behind, o.pool, o.adds);
    let reach;
    if (adds.length > 0) {
      const moved = ops.withAdds(behind, adds);
      reach = o.simulate(behindIsMe ? moved : o.me, behindIsMe ? o.opponent : moved)[c] ?? p;
    }
    const proj = ops.projected?.(c, o.me, o.opponent);
    const base = { category: c, win_pct: Math.round(p * 100), ...reach !== undefined ? { reach_pct: Math.round(reach * 100) } : {}, gap, ...proj ? { projected: proj.projected, ...proj.attempts ? { attempts: proj.attempts } : {} } : {} };
    const behindChance = behindIsMe ? reach ?? p : 1 - (reach ?? p);
    if (ops.outOfReach(c, ops.withAdds(behind, adds), ahead, o.scale))
      return { ...base, status: "decided", decided_for: behindIsMe ? "opponent" : "you", reason: "out_of_reach" };
    if (o.sharePlayed >= DECIDED_MIN_SHARE_PLAYED && behindChance < DECIDED_CUTOFF)
      return { ...base, status: "decided", decided_for: behindIsMe ? "opponent" : "you", reason: "reach_test" };
    if (p >= SWING_LOW && p <= SWING_HIGH) {
      const mine = behindIsMe ? adds : ops.bestAdds(c, o.me, o.pool, o.adds);
      const mineReach = behindIsMe ? reach : mine.length > 0 ? o.simulate(ops.withAdds(o.me, mine), o.opponent)[c] ?? p : undefined;
      if (mineReach !== undefined && (mineReach - p) * 100 >= SWING_MOVE_POINTS)
        return { ...base, status: "swing" };
    }
    return { ...base, status: "in_play" };
  });
}
function expectedOver(a, games, cats) {
  const r1 = (x) => Math.round(x * 10) / 10;
  const out = {};
  for (const c of cats) {
    const k = KEY[c];
    if (k === undefined) {
      Object.assign(out, expectedOverAny(a, games, c));
      continue;
    }
    if (k === "fg") {
      const fga = a.fga * games, fgm = (a.fgm ?? a.fga * a.fg_pct) * games;
      out["FG%"] = r1(fga > 0 ? fgm / fga * 100 : 0);
      out.FGA = r1(fga);
    } else if (k === "ft") {
      const fta = a.fta * games, ftm = (a.ftm ?? a.fta * a.ft_pct) * games;
      out["FT%"] = r1(fta > 0 ? ftm / fta * 100 : 0);
      out.FTA = r1(fta);
    } else
      out[c] = r1({ pts: a.pts, reb: a.reb, ast: a.ast, stl: a.stl, blk: a.blk, fg3m: a.fg3m, tov: a.turnovers }[k] * games);
  }
  return out;
}
var decidedLines = (s) => (s ?? []).filter((x) => x.status === "decided").map((x) => ({ category: x.category, gap: x.gap, decided_for: x.decided_for }));
var liveGaps = (s) => (s ?? []).flatMap((x) => x.status === "decided" ? [] : [{ category: x.category, gap: x.gap, status: x.status }]);
function pickCategories(d, order, skip = [], max = 3, second = 1) {
  if (!d)
    return [];
  const list = order.filter((k) => (k in d) && !skip.includes(k) && d[k] !== 0).map((k) => ({ name: k, delta_points: d[k] }));
  list.sort((a, b) => Math.abs(b.delta_points) - Math.abs(a.delta_points));
  return list.slice(0, max).filter((c, i) => i === 0 || Math.abs(c.delta_points) >= second);
}
function gapText(category, gap) {
  const pct = category.endsWith("%");
  const ahead = category === "TO" || category === "PF" ? gap < 0 : gap > 0;
  const n = Math.abs(gap);
  if (n === 0)
    return `${category} level`;
  return `${category} ${ahead ? "up" : "down"} ${pct ? `${n.toFixed(1)} pts` : Number.isInteger(n) ? n : n.toFixed(category === "A/T" ? 2 : 1)}`;
}
var isPctCode = (c) => c.endsWith("%");
var valueOn = (c, banked, rem) => {
  const a = categoryParts(c, banked), b = categoryParts(c, rem);
  return a.den === undefined ? a.num + b.num : a.den + b.den > 0 ? (a.num + b.num) / (a.den + b.den) : 0;
};
function anyStatusOps(untested = new Set) {
  return {
    gap: (c, me, opp) => {
      const x = categoryValue(c, me.banked), y = categoryValue(c, opp.banked);
      if (isPctCode(c))
        return Math.round((x - y) * 1000) / 10;
      if (ratioKeys(c))
        return Math.round((x - y) * 100) / 100;
      return Math.round((x - y) * 10) / 10;
    },
    bestAdds: (c, side, pool, k) => {
      if (k <= 0 || pool.length === 0 || isLowerCategory(c))
        return [];
      if (!ratioKeys(c))
        return [...pool].sort((a, b) => categoryValue(c, b.t) - categoryValue(c, a.t)).slice(0, k).filter((x) => categoryValue(c, x.t) > 0);
      const a0 = categoryParts(c, side.banked), r0 = categoryParts(c, side.remaining.t);
      let M = a0.num + r0.num, A = a0.den + r0.den;
      const left = pool.slice(), out = [];
      for (let i = 0;i < k; i++) {
        let best = -1, bestV = A > 0 ? M / A : 0;
        left.forEach((x, j) => {
          const q = categoryParts(c, x.t);
          const v = A + q.den > 0 ? (M + q.num) / (A + q.den) : 0;
          if (v > bestV + 0.000000000001) {
            bestV = v;
            best = j;
          }
        });
        if (best < 0)
          break;
        const x = left.splice(best, 1)[0], q = categoryParts(c, x.t);
        out.push(x);
        M += q.num;
        A += q.den;
      }
      return out;
    },
    withAdds: (s, adds) => adds.length === 0 ? s : { ...s, remaining: adds.reduce(plusAny, s.remaining) },
    outOfReach: (c, behind, ahead, scale) => {
      const z = OUT_OF_REACH_SD, lower = isLowerCategory(c);
      const rel = (s) => s.share > 0 ? scale / Math.sqrt(s.share) : 0;
      if (c === "DD" || c === "TD") {
        const k = c === "DD" ? "dd" : "td";
        const games = (s) => (k === "dd" ? s.remaining.ddGames : s.remaining.tdGames).filter((p) => p > 0).length;
        return behind.banked[k] + games(behind) < ahead.banked[k];
      }
      const moved = (s, up, keys) => {
        const t = { ...s.remaining.t };
        for (const key of keys) {
          const sh = BASE_LUCK_SHARE[key];
          if (sh !== undefined)
            t[key] = t[key] * Math.max(0, 1 + (up ? 1 : -1) * z * sh * rel(s));
        }
        return t;
      };
      const rk = ratioKeys(c);
      if (rk) {
        const bound = (s, up) => {
          const t = { ...moved(s, up, [rk.num]) }, d = moved(s, !up, [rk.den]);
          t[rk.den] = d[rk.den];
          return valueOn(c, s.banked, t);
        };
        return bound(behind, true) < bound(ahead, false);
      }
      const keys = neededStats([c]);
      const bound = (s, up) => valueOn(c, s.banked, moved(s, up, keys));
      return lower ? bound(behind, false) > bound(ahead, true) : bound(behind, true) < bound(ahead, false);
    },
    untestable: (c) => untested.has(c),
    projected: (c, me, opp) => {
      if (c === "DD" || c === "TD")
        return;
      const v = (s) => valueOn(c, s.banked, s.remaining.t);
      const round = (x) => isPctCode(c) ? r1(x * 100) : ratioKeys(c) ? Math.round(x * 100) / 100 : r1(x);
      const out = { projected: { you: round(v(me)), opponent: round(v(opp)) } };
      if (!isPctCode(c))
        return out;
      const att = (s) => {
        const a = categoryParts(c, s.banked), b = categoryParts(c, s.remaining.t);
        return r1((a.den ?? 0) + (b.den ?? 0));
      };
      return { ...out, attempts: { you: att(me), opponent: att(opp) } };
    }
  };
}
function expectedOverAny(a, games, c) {
  const r1 = (x) => Math.round(x * 10) / 10;
  const b = baseOf(a, []);
  const p = categoryParts(c, b);
  if (p.den === undefined)
    return { [c]: r1(p.num * games) };
  const v = p.den > 0 ? p.num / p.den : 0;
  if (!isPctCode(c))
    return { [c]: Math.round(v * 100) / 100 };
  const rk = ratioKeys(c);
  const attempts = { fga: "FGA", fta: "FTA", fg3a: "3PA" }[rk.den] ?? rk.den;
  return { [c]: r1(v * 100), [attempts]: r1(p.den * games) };
}

// src/card-picks.ts
var WINDOW = { last7: "last 7 days", last14: "last 14 days", last15: "last 15 days", last30: "last 30 days", season: "this season" };
var roleText = (r) => `Minutes ${Math.round(r.from_mpg)} → ${Math.round(r.to_mpg)} (${WINDOW[r.window]})`;
var expectedText = (e, games) => {
  const parts = Object.entries(e).filter(([k]) => k !== "FGA" && k !== "FTA").map(([k, v]) => k.endsWith("%") ? `${Math.round(v)}% ${k.slice(0, -1)}` : /^[A-Z0-9]+$/.test(k) ? `${Math.round(v)} ${k.toLowerCase()}` : `${k} ${v.toFixed(1)}`);
  return `${games !== undefined ? `${num(games)} game${games === 1 ? "" : "s"}: ` : ""}${parts.join(", ")}`;
};
var closeText = (category, gap) => {
  if (gap === 0)
    return `${category} (tied)`;
  return `${category} (${gapText(category, gap).slice(category.length + 1)})`;
};
function statusHtml(card) {
  let h = "";
  const started = card.live_gaps?.some((g) => g.gap !== 0) || !!card.decided?.length;
  const close = started ? (card.live_gaps ?? []).filter((g) => g.status === "swing") : [];
  if (close.length)
    h += `<div>Close: ${close.map((g) => `<b>${esc(closeText(g.category, g.gap))}</b>`).join(", ")}</div>`;
  if (card.decided?.length)
    h += `<div>No pickup changes: ${card.decided.map((x) => esc(gapText(x.category, x.gap))).join(", ")}</div>`;
  return h ? `<div class="fa-cstat">${h}</div>` : "";
}

// src/card-waiver.ts
var FORECAST_TEXT = { won: "Won", lost: "Lost", likely_win: "Strong hold", close: "Up in the air", likely_loss: "Likely loss" };
var lineupFullLine = (days) => `Your lineup is full${days.length ? ` on ${days.map(weekday).join(", ")}` : ""}, so none of these adds would be counted this matchup: this matchup's change comes from the drop alone.`;
var weekday = (d) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(`${d}T12:00:00Z`).getUTCDay()];
var NO_ADDS_LEFT = "No adds left: no pickup can be made this matchup.";
var FRESH_PERIOD = "Fresh period, live score not used.";
var MAX_ROWS = 6;
function horizonLabel(periodWeeks) {
  const long = periodWeeks.some((w) => w !== 1);
  if (periodWeeks.length <= 1)
    return long ? "this matchup period" : "this week";
  return `next ${periodWeeks.length} ${long ? "matchup periods" : "weeks"}`;
}
function topCategories(d, order, skip = [], second = 2) {
  const list = order.filter((k) => (k in d) && !skip.includes(k) && Math.round(d[k]) !== 0).map((k) => ({ name: k, delta_points: Math.round(d[k]) }));
  list.sort((a, b) => Math.abs(b.delta_points) - Math.abs(a.delta_points));
  return list.slice(0, 2).filter((c, i) => i === 0 || Math.abs(c.delta_points) >= second);
}
var withPct = (cats, pct) => cats.map((x) => pct?.[x.name] ? { ...x, pct: pct[x.name] } : x);
function afterLabel(periodWeeks) {
  const long = periodWeeks.some((w) => w !== 1);
  if (periodWeeks.length <= 1)
    return long ? "next matchup period" : "next week";
  return `next ${periodWeeks.length} ${long ? "matchup periods" : "weeks"}`;
}
var NONE_TEXT = {
  no_game_left: "No game left this week",
  time_limit: "This week not worked out (time limit)",
  not_scored: "This week not worked out"
};
function tmGames(t) {
  const g = `${t.games} game${t.games === 1 ? "" : "s"} left`;
  if (t.counted === t.games)
    return g;
  return `${g}, ${t.counted} counted (lineup full ${t.full_days.map(weekday).join(", ")})`;
}
function buildWaiverCard(o, c) {
  const live = Boolean(c.live && o.this_matchup_baseline);
  const horizon = live ? afterLabel(c.periodWeeks) : horizonLabel(c.periodWeeks);
  const status = c.periodWeeks.length === 1 && !live ? c.status : undefined;
  const punted = o.punt_fit?.punted;
  const decidedCats = (status ?? []).filter((x) => x.status === "decided").map((x) => x.category);
  const notes = [...c.leftOut ?? []];
  if (c.liveScore)
    notes.unshift(FRESH_PERIOD);
  const noAdds = o.best_use_of_adds?.adds_left === 0;
  const each = Boolean(c.each && o.baseline_expected_categories !== undefined);
  if (each && c.eachPunt?.length)
    notes.push(`Punting ${c.eachPunt.join(", ")}: moves are ranked on every category; "with your stated punt" counts the ${o.each_punt_fit?.kept ?? "kept"} kept categories only.`);
  if (o.schedule_incomplete)
    notes.push(TBD_NOTE);
  if (o.doubtful_skipped?.length)
    notes.push(doubtfulSkipNote(o.doubtful_skipped));
  notes.push(...o.partial ?? []);
  const n = c.periodWeeks.length || 1;
  const puntSet = new Set([...punted ?? [], ...c.eachPunt ?? []]);
  const tmDelta = (t) => each ? t.delta_categories ?? 0 : c.points ? t.expected_points_delta ?? 0 : t.delta_points;
  const rows = (noAdds ? [] : o.moves).slice(0, MAX_ROWS).map((m) => ({
    add: m.add,
    drop: m.drop,
    delta_points: each ? m.delta_categories ?? 0 : m.delta_points,
    ...each ? { category_wins: Math.round((m.delta_categories ?? 0) * n * 100) / 100 } : {},
    ...m.punt_fit ? { punt_delta_points: m.punt_fit.delta_points } : {},
    ...each && m.each_punt_fit ? { punt_categories: { delta: m.each_punt_fit.delta_categories, kept: m.each_punt_fit.kept } } : {},
    ...o.games_source === "schedule" && m.add_games !== undefined ? { games: m.add_games } : {},
    ...c.points ? m.expected_week_points_delta !== undefined ? { expected_points_delta: m.expected_week_points_delta } : {} : each && m.categories_delta ? { categories: withPct(topCategories(wholePoints(m.categories_delta, m.delta_categories), c.categoryOrder, decidedCats), m.categories_pct) } : m.categories_delta_points ? { categories: withPct(topCategories(m.categories_delta_points, c.categoryOrder, [...punted ?? [], ...decidedCats]), m.categories_pct) } : {},
    ...m.add_basis?.role_change ? { role_change: m.add_basis.role_change } : {},
    ...m.risk ? { risk: m.risk } : {},
    ...live && m.this_matchup ? { this_matchup: { delta: tmDelta(m.this_matchup), games: m.this_matchup.games, counted: m.this_matchup.counted_games, full_days: m.this_matchup.full_days } } : {},
    ...live && m.this_matchup?.timing ? { when: m.this_matchup.timing.text } : {},
    ...live && m.this_matchup?.drop_games_left ? { drop_games: m.this_matchup.drop_games_left.length } : {},
    ...live && m.this_matchup?.timing?.if_today && m.this_matchup.timing.games_kept > 0 ? { if_today: { games_lost: m.this_matchup.timing.games_kept, delta: each ? m.this_matchup.timing.if_today.delta_categories ?? 0 : m.this_matchup.timing.if_today.delta_points } } : {},
    ...live && m.horizon_drop !== undefined ? { horizon_drop: m.horizon_drop } : {},
    ...live && m.trade_offs?.costs.length ? { costs: m.trade_offs.costs } : {}
  })).map((r, i) => {
    const t = live ? o.moves[i].this_matchup : undefined;
    if (!live)
      return r;
    if (!t) {
      const { categories: _c, category_wins: _w, games: _g, ...rest } = r;
      return { ...rest, delta_points: 0, later: each ? r.category_wins ?? r.delta_points : r.delta_points, this_week_none: NONE_TEXT[o.moves[i].this_matchup_none ?? "not_scored"] };
    }
    const pct = t.categories_pct ?? {};
    const moved = c.categoryOrder.filter((k) => pct[k] && Math.abs(pct[k][1] - pct[k][0]) >= 2).sort((a, b) => Math.abs(pct[b][1] - pct[b][0]) - Math.abs(pct[a][1] - pct[a][0]));
    const { categories: _c, category_wins: _w, games: _g, ...rest } = r;
    const helps = moved.filter((k) => puntSet.has(k) && pct[k][1] > pct[k][0]);
    return {
      ...rest,
      delta_points: tmDelta(t),
      later: each ? r.category_wins ?? r.delta_points : r.delta_points,
      ...moved.length ? { this_week_categories: moved.slice(0, 2).map((k) => ({ name: k, before: pct[k][0], after: pct[k][1] })) } : {},
      ...helps.length ? { punt_helps: helps } : {}
    };
  });
  const full = live && rows.length > 0 && rows.every((r) => r.this_matchup && r.this_matchup.counted === 0);
  if (full) {
    const fullDays = [...new Set(rows.flatMap((r) => r.this_matchup.full_days))].sort();
    notes.unshift(lineupFullLine(fullDays));
  }
  const decided = decidedLines(status), gaps = [];
  const noGain = o.not_ranked.filter((u) => u.reason === "no-gain-from-add").length;
  const slot = o.not_ranked.filter((u) => u.reason === "breaks-slot").length;
  const parts = [];
  if (noGain)
    parts.push(`${noGain} other${noGain === 1 ? "" : "s"} add${noGain === 1 ? "s" : ""} nothing.`);
  if (slot)
    parts.push(`${slot} other${slot === 1 ? "" : "s"} leave${slot === 1 ? "s" : ""} a slot empty.`);
  const tmBase = live ? each ? o.this_matchup_baseline.expected_categories ?? 0 : o.this_matchup_baseline.week_win_pct : 0;
  const f = o.forced_drop;
  const forced = f ? { line: f.line, dropped: f.dropped, options: f.options.map((x) => ({ name: x.drop, delta: each ? Math.round((x.delta_categories ?? 0) * n * 100) / 100 : x.delta_points })) } : undefined;
  return {
    kind: "waiver",
    ...each ? { unit: "categories", matchups: n } : {},
    ...forced ? { forced } : {},
    ...live ? { matchups_label: n <= 1 ? "next matchup" : `next ${n} matchups` } : {},
    header: { team: c.teamName ?? "Your team", format: `${c.points ? "points" : `${c.categoryOrder.length} categories`}${c.daily ? ", daily lineups" : ""}`, horizon: live ? `this week${o.this_matchup_baseline.opponent ? ` vs ${o.this_matchup_baseline.opponent}` : ""}` : horizon },
    baseline: { ...live ? { this_matchup: tmBase, ...o.this_matchup_baseline.opponent ? { opponent: o.this_matchup_baseline.opponent } : {}, ...rows[0]?.this_matchup && !c.points ? { this_matchup_after: each ? Math.round((tmBase + rows[0].delta_points) * 100) / 100 : o.moves[0].this_matchup.week_win_pct } : {} } : {}, week_win_pct: o.baseline_week_win_pct, ...o.punt_fit ? { punt: { punted: o.punt_fit.punted, week_win_pct: o.punt_fit.baseline_week_win_pct } } : {}, ...each && o.each_punt_fit ? { each_punt: { punted: o.each_punt_fit.punted, kept: o.each_punt_fit.kept, expected_categories: o.each_punt_fit.baseline_expected_categories } } : {}, ...each ? { expected_categories: o.baseline_expected_categories } : {} },
    rows,
    games_label: (c.periodWeeks[0] ?? 1) !== 1 ? live ? "games next period" : "games this period" : live ? "games next week" : "games this week",
    more: noAdds ? 0 : Math.max(0, o.moves.length - rows.length) + o.not_ranked.filter((u) => u.reason === "below-top").length,
    ...parts.length && !noAdds ? { left_out: parts.join(" ") } : {},
    ...decided.length ? { decided } : {},
    ...gaps.length ? { live_gaps: gaps } : {},
    ...noAdds ? { none: NO_ADDS_LEFT } : rows.length === 0 ? { none: `No pickup raises your ${each ? "expected categories won" : "win chance"} ${live ? "this week" : horizon === "this week" || horizon === "this matchup period" ? horizon : `over the ${horizon}`}.` } : {},
    ...live ? { live: true, later_label: horizon } : {},
    ...c.points ? { points: true } : {},
    ...live && o.forecast ? { forecast: o.forecast.categories.map((x) => ({ category: x.category, forecast: FORECAST_TEXT[x.forecast], priority: x.priority, win_pct: x.win_pct })), flips_needed: o.forecast.flips_needed } : {},
    ...live && o.streaming_plan && !noAdds ? { plan: planCard(o.streaming_plan, each) } : {},
    notes
  };
}
function planCard(p, each) {
  const v = (x) => each ? x.expected_categories ?? 0 : x.week_win_pct;
  return {
    steps: p.steps.map((x) => ({ add: x.add, drop: x.drop, when: x.when, after: v(x), delta: each ? x.delta_categories ?? 0 : x.delta_points })),
    before: v(p.before),
    after: v(p.after),
    ...p.two_spots ? { two_spots: { after: v(p.two_spots), adds_used: p.two_spots.adds_used } } : {}
  };
}
var WAIVER_CSS = `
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
var STATUS_CSS = `
.fa-card .fa-role{color:var(--fa-loss)}
.fa-card .fa-risk{color:var(--fa-loss)}
.fa-card .fa-cstat{font-size:12px;color:var(--fa-muted);margin-top:12px;border-top:1px solid var(--fa-line);padding-top:10px;line-height:1.5}
.fa-card .fa-cstat b{font-weight:500;color:var(--fa-text)}
`;
var dir = (d) => d > 0 ? "fa-up" : d < 0 ? "fa-down" : "";
function renderLive(card, head) {
  const b = card.baseline, cats = card.unit === "categories";
  const unitOf = (x) => cats ? `${signed2(x)} categories` : card.points ? `${signed(x)} points` : `${signed(x)} points of win chance`;
  const level = (x) => cats ? `${x.toFixed(2)} expected categories won` : `${x}% chance to win the week`;
  let html = head + `<div class="fa-sub"><span>This week${b.opponent ? ` vs ${esc(b.opponent)}` : ""}: <b>${esc(level(b.this_matchup ?? 0))}</b>` + (b.this_matchup_after !== undefined ? ` → <b>${esc(cats ? b.this_matchup_after.toFixed(2) : `${b.this_matchup_after}%`)}</b> with the top move` : "") + `</span></div>`;
  if (card.forecast?.length)
    html += forecastHtml(card.forecast, card.flips_needed);
  if (card.none)
    html += `<div class="fa-wnone">${esc(card.none)}</div>`;
  else {
    const scale = Math.max(...card.rows.map((r) => Math.abs(r.delta_points)), cats ? 0.01 : 1);
    html += `<div class="fa-rowlabel">${cats ? "Change in expected categories won this week" : card.points ? "Change in expected points this week" : "Change in your chance to win this week (points of win chance)"}</div><div class="fa-wlist">` + card.rows.map((r, i) => {
      const w = Math.min(100, Math.max(0, r.delta_points) / scale * 100);
      const meta = [];
      if (r.this_week_categories?.length)
        meta.push(`<span>${r.this_week_categories.map((c) => `${esc(c.name)} <b class="${dir(c.after - c.before)}">${c.before}% → ${c.after}%</b>`).join(", ")} <small>chance to win</small></span>`);
      if (r.this_matchup)
        meta.push(`<span>${tmGames(r.this_matchup)}</span>`);
      if (r.when && r.drop !== null)
        meta.push(`<span><b>${esc(r.when)}</b>${r.drop_games !== undefined ? ` (${esc(r.drop)} has ${r.drop_games} game${r.drop_games === 1 ? "" : "s"} left)` : ""}</span>`);
      if (r.if_today)
        meta.push(`<span>Dropping ${esc(r.drop ?? "")} today gives up ${r.if_today.games_lost} game${r.if_today.games_lost === 1 ? "" : "s"}: <b class="${dir(r.if_today.delta)}">${esc(unitOf(r.if_today.delta))}</b></span>`);
      if (r.costs?.length)
        meta.push(`<span>Costs ${esc(r.costs.join(", "))}</span>`);
      if (r.horizon_drop !== undefined)
        meta.push(`<span>For later weeks the weaker drop is ${r.horizon_drop === null ? "an open spot" : esc(r.horizon_drop)}</span>`);
      if (r.punt_helps?.length)
        meta.push(`<span>Helps ${esc(r.punt_helps.join(", "))} this week (you usually punt ${r.punt_helps.length === 1 ? "it" : "them"})</span>`);
      if (r.later !== undefined)
        meta.push(`<span>${esc(cap(card.later_label ?? "later"))}: <b class="${dir(r.later)}">${cats ? `${signedWins(r.later)} categories` : `${signed(r.later)} points of win chance`}</b></span>`);
      if (r.role_change)
        meta.push(`<span class="fa-role">${esc(roleText(r.role_change))}</span>`);
      if (r.risk)
        meta.push(`<span class="fa-risk">Risk: ${esc(r.risk)}</span>`);
      return `<div class="fa-wrow"><div class="fa-wtop"><span class="fa-wname"><small>${i + 1}</small>Add ${esc(r.add)} <span class="fa-wdrop">→ ${r.drop === null ? "open roster spot" : `drop ${esc(r.drop)}`}</span></span>` + (r.this_week_none !== undefined ? `<span class="fa-wnum">${esc(r.this_week_none)}</span></div>` : `<span class="fa-wnum ${dir(r.delta_points)}">${unitOf(r.delta_points)}</span></div>`) + `<div class="fa-track"><div class="fa-fill fa-win" style="width:${w.toFixed(1)}%"></div></div>` + (meta.length ? `<div class="fa-wmeta">${meta.join("")}</div>` : "") + `</div>`;
    }).join("") + `</div>`;
    if (card.more)
      html += `<div class="fa-wline">${card.more} more pickup${card.more === 1 ? "" : "s"} ranked below these.</div>`;
    if (card.plan)
      html += planHtml(card.plan, unitOf, level);
  }
  if (card.left_out)
    html += `<div class="fa-wline">${esc(card.left_out)}</div>`;
  html += statusHtml(card);
  const notes = card.notes.length ? `<ul class="fa-notes">${card.notes.map((n) => `<li>${esc(cap(n))}</li>`).join("")}</ul>` : "";
  return `<div class="fa-card"><style>${CSS.trim()}${TEAM_CSS}${WAIVER_CSS}${STATUS_CSS}</style>${html}${notes}</div>`;
}
var PRIORITY_TEXT = { high: "High", medium: "Medium", low: "Low" };
function forecastHtml(rows, flips) {
  return `<div class="fa-rowlabel">This week's categories</div><table class="fa-wfc"><thead><tr><th>Category</th><th>Forecast</th><th>Streaming priority</th></tr></thead><tbody>` + rows.map((r) => `<tr><td>${esc(r.category)}</td><td>${esc(r.forecast)} <small>${r.win_pct}%</small></td><td class="fa-p-${r.priority}">${PRIORITY_TEXT[r.priority]}</td></tr>`).join("") + `</tbody></table>` + (flips ? `<div class="fa-wline">Flip ${flips} more categor${flips === 1 ? "y" : "ies"} to win most of them.</div>` : "");
}
function planHtml(p, unitOf, level) {
  const steps = p.steps.map((x, i) => `<li>${i === 0 ? "First" : "Then"}: add ${esc(x.add)}${x.drop === null ? "" : `, drop ${esc(x.drop)}`} <small>${esc(x.when)}</small> <b class="${dir(x.delta)}">${esc(unitOf(x.delta))}</b></li>`).join("");
  return `<div class="fa-rowlabel">Streaming plan</div><ol class="fa-wplan">${steps}</ol><div class="fa-wline">${esc(level(p.before))} now, ${esc(level(p.after))} with the plan.` + (p.two_spots ? ` A second streaming spot (${p.two_spots.adds_used} adds) gets ${esc(level(p.two_spots.after))}.` : "") + `</div>`;
}
function renderWaiverCard(card) {
  const h = card.header;
  let html = `<div class="fa-head"><span>${esc(h.team)} · ${esc(h.horizon)}</span><span class="fa-pill">${esc(h.format)}</span></div>`;
  const b = card.baseline;
  const cats = card.unit === "categories";
  const fd = card.forced;
  if (fd) {
    html += `<div class="fa-wforce"><b>${esc(fd.line)}</b>` + (fd.options.length ? `<div class="fa-wmeta"><span>Cheapest drop${fd.options.length === 1 ? "" : "s"} (${cats ? "category wins" : "points"}):</span>${fd.options.map((x) => `<span>${esc(x.name)} <b class="${dir(x.delta)}">${cats ? signedWins(x.delta) : signed(x.delta)}</b></span>`).join("")}</div>` : "") + (fd.dropped.length ? `<div class="fa-wmeta"><span>Moves below: after dropping ${esc(fd.dropped.join(", "))}</span></div>` : "") + `</div>`;
  }
  const val = (r) => cats ? r.category_wins ?? r.delta_points : r.delta_points;
  const sgn = (r) => cats ? `${signedWins(val(r))} categories` : `${signed(r.delta_points)} points`;
  const tm = b.this_matchup !== undefined ? `<span>This matchup now <b>${cats ? b.this_matchup.toFixed(2) : `${b.this_matchup}%`}</b></span>` : "";
  if (card.live)
    return renderLive(card, html);
  html += (cats && b.expected_categories !== undefined ? `<div class="fa-sub">${tm}<span>${tm ? "Later" : "Now"} <b>${b.expected_categories.toFixed(2)}</b> categories a week</span>` : `<div class="fa-sub">${tm}<span>Week win chance ${tm ? "later" : "now"} <b>${b.week_win_pct}%</b></span>`) + (b.punt ? `<span>With your stated punt (${esc(b.punt.punted.join(", "))}) <b>${b.punt.week_win_pct}%</b></span>` : "") + (b.each_punt ? `<span>With your stated punt (${esc(b.each_punt.punted.join(", "))}) <b>${b.each_punt.expected_categories.toFixed(2)}</b> of ${b.each_punt.kept}</span>` : "") + `</div>`;
  if (card.none) {
    html += `<div class="fa-wnone">${esc(card.none)}</div>`;
  } else {
    const scale = Math.max(...card.rows.map((r) => Math.abs(val(r))), cats ? 0.01 : 1);
    html += `<div class="fa-rowlabel">${cats ? `Category wins added, ${esc(card.matchups_label ?? matchupsLabel(card.matchups ?? 1))}` : `Change in your week win chance, ${esc(h.horizon)} (points)`}</div><div class="fa-wlist">` + card.rows.map((r, i) => {
      const w = Math.min(100, Math.max(0, val(r)) / scale * 100);
      const meta = [];
      if (r.this_matchup)
        meta.push(`<span>This matchup <b class="${dir(r.this_matchup.delta)}">${cats ? signedWins(r.this_matchup.delta) : signed(r.this_matchup.delta)}</b>, ${tmGames(r.this_matchup)}</span>`);
      if (r.games !== undefined)
        meta.push(`<span><b>${num(r.games)}</b> ${esc(r.games === 1 ? card.games_label.replace(/^games/, "game") : card.games_label)}</span>`);
      if (r.expected_points_delta !== undefined)
        meta.push(`<span>Expected week points <b class="${dir(r.expected_points_delta)}">${signed(r.expected_points_delta)}</b></span>`);
      if (r.categories?.length)
        meta.push(`<span>${r.categories.map((c) => `${esc(c.name)} <b class="${dir(c.delta_points)}">${c.pct ? `${c.pct[0]}% → ${c.pct[1]}%` : `${signedPct(c.delta_points)} win chance`}</b>`).join(", ")}</span>`);
      if (r.role_change)
        meta.push(`<span class="fa-role">${esc(roleText(r.role_change))}</span>`);
      if (r.risk)
        meta.push(`<span class="fa-risk">Risk: ${esc(r.risk)}</span>`);
      if (r.punt_categories)
        meta.push(`<span>With your stated punt <b class="${dir(r.punt_categories.delta)}">${signed2(r.punt_categories.delta)}</b> of ${r.punt_categories.kept}</span>`);
      if (r.punt_delta_points !== undefined)
        meta.push(`<span>With your stated punt <b class="${dir(r.punt_delta_points)}">${signed(r.punt_delta_points)}</b></span>`);
      return `<div class="fa-wrow"><div class="fa-wtop"><span class="fa-wname"><small>${i + 1}</small>Add ${esc(r.add)} <span class="fa-wdrop">→ ${r.drop === null ? "open roster spot" : `drop ${esc(r.drop)}`}</span></span>` + `<span class="fa-wnum ${dir(val(r))}">${sgn(r)}</span></div>` + `<div class="fa-track"><div class="fa-fill fa-win" style="width:${w.toFixed(1)}%"></div></div>` + (meta.length ? `<div class="fa-wmeta">${meta.join("")}</div>` : "") + `</div>`;
    }).join("") + `</div>`;
    if (card.more)
      html += `<div class="fa-wline">${card.more} more pickup${card.more === 1 ? "" : "s"} ranked below these.</div>`;
  }
  if (card.left_out)
    html += `<div class="fa-wline">${esc(card.left_out)}</div>`;
  html += statusHtml(card);
  const notes = card.notes.length ? `<ul class="fa-notes">${card.notes.map((n) => `<li>${esc(cap(n))}</li>`).join("")}</ul>` : "";
  const extra = card.decided || card.live_gaps || card.rows.some((r) => r.role_change) ? STATUS_CSS : "";
  return `<div class="fa-card"><style>${CSS.trim()}${TEAM_CSS}${WAIVER_CSS}${extra}</style>${html}${notes}</div>`;
}

// src/card-streaming.ts
var MAX_ALTERNATIVES = 4;
var dropParts = (m) => ({ ...m.il ? { il: m.il } : {}, ...m.drop_cost?.text ? { drop_cost: m.drop_cost.text } : {} });
var deltaOf = (m, each) => each ? m.delta_categories ?? 0 : m.delta_points;
var categoryGain = (m) => Object.values(m.categories_delta_points ?? {}).reduce((t, x) => t + x, 0);
var helpsOf = (m, each) => deltaOf(m, each) > 0 || deltaOf(m, each) === 0 && categoryGain(m) > 0;
var flatLine = (each, before) => each ? "None of these changes your expected categories won by 0.01 or more, so they are ranked by how much they raise your chances in single categories." : `None of these changes your week win chance (${before}% now), so they are ranked by how much they raise your chances in single categories.`;
var pickExtras = (m, status, each) => {
  const skip = (status ?? []).filter((x) => x.status === "decided").map((x) => x.category);
  const whole = each ? m.categories_delta ? wholePoints(m.categories_delta, m.delta_categories) : undefined : m.categories_delta_points ? Object.fromEntries(Object.entries(m.categories_delta_points).map(([k, v]) => [k, Math.round(v)])) : undefined;
  const cats = pickCategories(whole, [...CATEGORIES], skip, 3, 2).map((c) => m.categories_pct?.[c.name] ? { ...c, pct: m.categories_pct[c.name] } : c);
  return { ...cats.length ? { categories: cats } : {}, ...m.role_change ? { role_change: m.role_change } : {}, ...m.expected ? { expected: m.expected } : {} };
};
var altOf = (m, status, each) => {
  const x = pickExtras(m, status, each);
  return { add: m.add, drop: m.drop, delta_points: deltaOf(m, each), games: m.days_played.length, ...x.categories ? { categories: x.categories } : {}, ...x.role_change ? { role_change: x.role_change } : {}, ...dropParts(m), ...m.next_game ? { next_game: m.next_game } : {} };
};
var statusParts = (status) => {
  if (!status)
    return {};
  const decided = decidedLines(status), gaps = liveGaps(status);
  return { ...decided.length ? { decided } : {}, ...gaps.length ? { live_gaps: gaps } : {} };
};
var riskNotes = (s, risks) => [...new Set(risks.filter((x) => Boolean(x)).map((x) => `Risk: ${x}`)), ...s.doubtful_skipped?.length ? [doubtfulSkipNote(s.doubtful_skipped)] : []];
function buildDailyStreamingCard(d, c) {
  const s = d.streaming;
  if (!s)
    return;
  const each = s.baseline_expected_categories !== undefined;
  const helping = s.moves.filter((m) => helpsOf(m, each));
  const noAdds = s.adds_left === 0;
  const top = noAdds ? undefined : helping[0];
  const flat = top !== undefined && deltaOf(top, each) === 0 ? flatLine(each, each ? s.baseline_expected_categories : s.baseline_week_win_pct) : undefined;
  const sp = d.stream_plan;
  if (sp && top && sp.steps.length > 0)
    return buildPlanCard(d, sp, helping, c, each, flat);
  const notes = [];
  if (flat)
    notes.push(flat);
  if (each && c.eachPunt?.length)
    notes.push(eachPuntLine(c.eachPunt));
  if (c.scheduleIncomplete)
    notes.push(TBD_NOTE);
  if (s.il_full)
    notes.push(s.il_full);
  notes.push(...d.gtd_lines ?? []);
  notes.push(...c.notes ?? []);
  notes.push(...riskNotes(s, top ? [top.risk] : []));
  return {
    kind: "streaming",
    source: "daily",
    ...each ? { unit: "categories", matchups: 1 } : {},
    header: { team: c.teamName ?? "Your team", period: c.weekLabel ?? "this week" },
    adds: { used: top ? 1 : 0, ...s.adds_left !== undefined ? { left: s.adds_left } : {} },
    headline: each ? { label: "expected categories won with daily lineups", before: s.baseline_expected_categories, ...top ? { after: top.expected_categories, delta_points: top.delta_categories } : {} } : { label: d.label, before: s.baseline_week_win_pct, ...top ? { after: top.week_win_pct, delta_points: top.delta_points } : {} },
    plan: top ? [{ add: top.add, drop: top.drop, date: top.timing.by, games: top.days_played.length, game_days: top.days_played, ...pickExtras(top, c.status, each), timing: top.timing.text, ...dropParts(top) }] : [],
    games_label: "games left this week",
    alternatives: top ? helping.slice(1, 1 + MAX_ALTERNATIVES).map((m) => altOf(m, c.status, each)) : [],
    ...statusParts(c.status),
    ...noAdds ? { none: NO_ADDS } : !top && s.no_drop ? { none: "No drop is worth it." } : !top ? { none: s.no_move?.text ?? `No streamer raises your ${each ? "expected categories won" : "week win chance"}.` } : {},
    ...!top && !noAdds && s.moves.length ? { closest: s.moves.slice(0, 3).map((m) => ({ add: m.add, drop: m.drop, ...m.il ? { il: m.il } : {}, delta_points: deltaOf(m, each), games: m.days_played.length, ...m.next_game ? { next_game: m.next_game } : {} })) } : {},
    ...!top && !noAdds && s.no_move?.adds_note ? { adds_note: s.no_move.adds_note } : {},
    notes
  };
}
function buildPlanCard(d, sp, helping, c, each = false, flat) {
  const s = d.streaming;
  const notes = [];
  if (flat && (each ? (sp.each?.delta_categories ?? 0) === 0 : sp.delta_points === 0))
    notes.push(flat);
  if (each && c.eachPunt?.length)
    notes.push(eachPuntLine(c.eachPunt));
  if (c.scheduleIncomplete)
    notes.push(TBD_NOTE);
  if (s.il_full)
    notes.push(s.il_full);
  notes.push(...d.gtd_lines ?? []);
  notes.push(...c.notes ?? []);
  notes.push(...riskNotes(s, sp.steps.map((x) => x.risk)));
  const two = sp.timeline.length > 7;
  const e = each ? sp.each : undefined;
  return {
    kind: "streaming",
    source: "daily",
    ...e ? { unit: "categories", matchups: 1 } : {},
    header: { team: c.teamName ?? "Your team", period: c.weekLabel ?? (two ? "this matchup period" : "this week") },
    adds: { used: sp.adds_used, ...s.adds_left !== undefined ? { left: s.adds_left } : {} },
    headline: e ? { label: "expected categories won with daily lineups", before: e.no_moves, after: e.plan, delta_points: e.delta_categories } : { label: d.label, before: sp.no_moves_week_win_pct, after: sp.plan_week_win_pct, delta_points: sp.delta_points },
    plan: sp.steps.map((x) => ({
      add: x.add,
      drop: x.drop,
      date: x.date,
      games: x.days_played.length,
      game_days: x.days_played,
      ...pickExtras(x, c.status, each),
      timing: x.timing.text,
      ...dropParts(x),
      ...x.provisional ? { provisional: true } : {},
      ...x.for_games ? { for_games: true } : {},
      ...x.ownership ? { ownership: x.ownership } : {},
      ...x.backups?.length ? { backups: x.backups.map((b) => ({ add: b.add, games: b.days_played.length, vs_plan: each ? b.vs_plan_categories ?? 0 : b.vs_plan_points, ...pickExtras({ ...b, delta_points: b.delta_points }, c.status, each).categories ? { categories: pickExtras({ ...b, delta_points: b.delta_points }, c.status, each).categories } : {}, ...b.ownership ? { ownership: b.ownership } : {} })) } : {}
    })),
    games_label: sp.steps.length > 1 ? "games for you" : two ? "games left this period" : "games left this week",
    alternatives: helping.slice(1, 1 + MAX_ALTERNATIVES).map((m) => altOf(m, c.status, each)),
    ...statusParts(c.status),
    chances: e ? { no_moves: e.no_moves, single_add: e.single_add, plan: e.plan } : { no_moves: sp.no_moves_week_win_pct, single_add: sp.single_add_week_win_pct, plan: sp.plan_week_win_pct },
    timeline: sp.timeline,
    ...sp.games ? { games: sp.games } : {},
    ...sp.unused_adds ? { unused_adds: sp.unused_adds } : {},
    ...sp.spots && sp.spots.length > 2 ? { spots: sp.spots } : {},
    notes: sp.provisional_note ? [...notes, sp.provisional_note] : notes
  };
}
function buildWaiverStreamingCard(o, c) {
  const b = o.best_use_of_adds;
  if (!b)
    return;
  const horizon = horizonLabel(c.periodWeeks);
  const each = Boolean(c.each && b.delta_categories !== undefined && o.baseline_expected_categories !== undefined);
  const helps = b.moves.length > 0 && (each ? b.delta_categories > 0 : b.delta_points > 0);
  const within = horizon === "this week" || horizon === "this matchup period" ? horizon : `over the ${horizon}`;
  const notes = [];
  if (each && c.eachPunt?.length)
    notes.push(helps && b.each_punt_fit ? eachPuntLine(c.eachPunt, { overall: b.delta_categories, delta: b.each_punt_fit.delta_categories, kept: b.each_punt_fit.kept }) : eachPuntLine(c.eachPunt));
  if (o.schedule_incomplete)
    notes.push(TBD_NOTE);
  return {
    kind: "streaming",
    source: "waiver",
    ...each ? { unit: "categories", matchups: c.periodWeeks.length || 1 } : {},
    header: { team: c.teamName ?? "Your team", period: horizon },
    adds: { used: helps ? b.moves.length : 0, left: b.adds_left },
    headline: each ? { label: "expected categories won a week", before: o.baseline_expected_categories, ...helps ? { after: b.expected_categories, delta_points: b.delta_categories } : {} } : { label: "week win chance", before: o.baseline_week_win_pct, ...helps ? { after: b.week_win_pct, delta_points: b.delta_points } : {} },
    plan: helps ? b.moves.map((m) => ({ add: m.add, drop: m.drop, ...o.games_source === "schedule" ? { games: m.add_games } : {}, ...dropParts(m) })) : [],
    games_label: (c.periodWeeks[0] ?? 1) !== 1 ? "games this period" : "games this week",
    alternatives: [],
    ...helps && b.punt_fit && o.punt_fit ? { punt: { punted: o.punt_fit.punted, after: b.punt_fit.week_win_pct, delta_points: b.punt_fit.delta_points } } : {},
    ...b.adds_left === 0 ? { none: NO_ADDS } : !helps ? { none: `No add raises your ${each ? "expected categories won" : "win chance"} ${within}.` } : {},
    notes
  };
}
var WEEKDAYS3 = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
var MONTHS4 = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
var day = (d) => {
  const t = new Date(d + "T00:00:00Z");
  return `${WEEKDAYS3[t.getUTCDay()]} ${MONTHS4[t.getUTCMonth()]} ${t.getUTCDate()}`;
};
var weekday2 = (d) => WEEKDAYS3[new Date(d + "T00:00:00Z").getUTCDay()];
var dir2 = (d) => d > 0 ? "fa-up" : d < 0 ? "fa-down" : "";
var catsHtml = (cats) => cats.map((c) => `${esc(c.name)} <b class="${dir2(c.delta_points)}">${c.pct ? `${c.pct[0]}% → ${c.pct[1]}%` : `${signedPct(c.delta_points)} win chance`}</b>`).join(", ");
var dropText = (drop, il) => il ? `move ${esc(il)} to IL` : drop === null ? "open roster spot" : `drop ${esc(drop)}`;
var PLAN_CSS = `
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
var STREAM_CSS = `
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
var PICK_CSS = `
.fa-card .fa-acats{display:block;color:var(--fa-muted);font-size:12px;margin-top:3px}
.fa-card .fa-what b,.fa-card .fa-acats b{font-weight:500}
.fa-card .fa-role{color:var(--fa-loss)}
.fa-card .fa-cstat{font-size:12px;color:var(--fa-muted);margin-top:12px;border-top:1px solid var(--fa-line);padding-top:10px;line-height:1.5}
.fa-card .fa-cstat b{font-weight:500;color:var(--fa-text)}
`;
var SHORT = (n) => {
  const p = n.trim().split(/\s+/);
  return p.length > 1 && /^(jr\.?|sr\.?|ii|iii|iv)$/i.test(p[p.length - 1]) ? p[p.length - 2] : p[p.length - 1];
};
var T_LABEL = { counted: "Counted", not_counted: "Plays, not counted", no_game: "No game", past: "Already played" };
function timelineHtml(t) {
  let html = `<div class="fa-rowlabel">The streaming spot, day by day</div>`;
  for (let s = 0;s < t.length; s += 7) {
    const row = t.slice(s, s + 7);
    let g = row.map((x) => `<span class="fa-tday">${weekday2(x.date)}<br>${Number(x.date.slice(8, 10))}</span>`).join("");
    g += row.map((x) => `<span class="fa-tadd">${x.add ? "+ add" : ""}</span>`).join("");
    g += row.map((x) => {
      const blank = x.holder === null && x.state === "past";
      const who = blank ? "" : x.holder === null ? "open" : SHORT(x.holder);
      const tip = blank ? T_LABEL.past : `${x.holder ?? "Open roster spot"}: ${T_LABEL[x.state]}${x.add ? `, add ${x.add} today` : ""}`;
      return `<span class="fa-tcell fa-t-${x.state}${x.add ? " fa-tmove" : ""}" title="${esc(tip)}">${esc(who)}</span>`;
    }).join("");
    html += `<div class="fa-tl" style="grid-template-columns:repeat(7,minmax(0,1fr))">${g}</div>`;
  }
  const used = new Set(t.map((x) => x.state));
  const keys = ["counted", "not_counted", "no_game", "past"].filter((k) => used.has(k));
  html += `<div class="fa-keys">${keys.map((k) => `<span><span class="fa-tcell fa-t-${k}"></span>${T_LABEL[k]}</span>`).join("")}<span><span class="fa-tcell fa-tmove"></span>Add made that day</span></div>`;
  return html;
}
var pctText = (o) => o ? [o.pct_rostered !== undefined ? `${o.pct_rostered}% rostered` : "", o.pct_change !== undefined ? `${o.pct_change > 0 ? "+" : o.pct_change < 0 ? "−" : ""}${Math.abs(o.pct_change)} lately` : ""].filter(Boolean).join(", ") : "";
function gamesHtml(g) {
  const row = g.by_day;
  let html = `<div class="fa-rowlabel">Counted games: ${num(g.no_moves)} with no moves → ${num(g.plan)} with the plan (${g.added >= 0 ? "+" : "−"}${num(Math.abs(g.added))})</div>`;
  for (let s = 0;s < row.length; s += 7) {
    const r = row.slice(s, s + 7);
    let cells = r.map((x) => `<span class="fa-tday">${weekday2(x.date)}<br>${Number(x.date.slice(8, 10))}</span>`).join("");
    cells += r.map((x) => `<span class="fa-gday">${num(x.plan)}</span>`).join("");
    cells += r.map((x) => `<span class="fa-tadd">${x.plan > x.no_moves ? `+${num(x.plan - x.no_moves)}` : x.plan < x.no_moves ? `−${num(x.no_moves - x.plan)}` : ""}</span>`).join("");
    html += `<div class="fa-gl" style="grid-template-columns:repeat(7,minmax(0,1fr))">${cells}</div>`;
  }
  return html;
}
function spotsHtml(spots, cats) {
  const label = ["No moves", "One streaming spot", "Two streaming spots"];
  let html = `<div class="fa-rowlabel" style="margin-top:14px">One spot or two</div><div class="fa-alts">`;
  for (const o of spots) {
    const second = o.moves.filter((m) => m.spot === 2);
    const lines = second.length ? `<small class="fa-acats">${second.map((m) => `Spot 2, ${esc(day(m.date))}: add ${esc(m.add)} <span class="fa-was">→ ${dropText(m.drop)}</span>`).join("<br>")}</small>` : "";
    const res = cats && o.expected_categories !== undefined ? `${o.expected_categories.toFixed(2)} categories` : `${o.week_win_pct}%`;
    html += `<span>${label[o.spots]}${o.adds_used ? ` <span class="fa-wdrop">· ${o.adds_used} add${o.adds_used === 1 ? "" : "s"}</span>` : ""}${lines}</span><span class="fa-n fa-m">${num(o.games)} games${o.games_added ? ` (${o.games_added > 0 ? "+" : "−"}${num(Math.abs(o.games_added))})` : ""}</span><span class="fa-n">${res}</span>`;
  }
  return html + `</div>`;
}
function renderStreamingCard(card) {
  const { header: h, headline: hl, adds: a } = card;
  const cats = card.unit === "categories";
  const lvl = (x) => cats ? x.toFixed(2) : `${x}%`;
  const lvlU = (x) => cats ? `${x.toFixed(2)} categories` : `${x}%`;
  const n = card.matchups ?? 1;
  const sgn = (x) => cats ? signedWins(Math.round(x * n * 100) / 100) : signed(x);
  const withUnit = (x) => `${sgn(x)} ${cats ? "category wins" : "points"}`;
  const pill = card.none ? a.left !== undefined ? `${a.left} add${a.left === 1 ? "" : "s"} left` : "adds" : `uses ${a.used}${a.left !== undefined ? ` of ${a.left}` : ""} add${(a.left ?? a.used) === 1 ? "" : "s"}${a.left !== undefined ? " left" : ""}`;
  let html = `<div class="fa-head"><span>${esc(h.team)} · ${esc(card.source === "daily" ? `streaming, ${h.period}` : `best use of adds, ${h.period}`)}</span><span class="fa-pill">${esc(pill)}</span></div>${whatIfHtml(card.what_if)}`;
  if (hl.after === undefined) {
    html += `<div class="fa-big">${lvl(hl.before)}</div><div class="fa-label">${esc(cap(hl.label))} as the roster stands</div>`;
    html += `<div class="fa-sub"></div><div class="fa-wnone">${esc(card.none ?? "")}</div>`;
    if (card.adds_note)
      html += `<div class="fa-sub" style="margin-top:8px">${esc(card.adds_note)}</div>`;
    if (card.closest?.length) {
      html += `<div class="fa-rowlabel" style="margin-top:14px">Closest options</div><div class="fa-alts">` + card.closest.map((x) => `<span>${esc(x.add)} <span class="fa-wdrop">→ ${dropText(x.drop, x.il)}</span>${x.next_game ? `<small class="fa-acats">Next game ${esc(day(x.next_game))}</small>` : ""}</span><span class="fa-n fa-m">${x.games} game${x.games === 1 ? "" : "s"}</span><span class="fa-n ${dir2(x.delta_points)}">${withUnit(x.delta_points)}</span>`).join("") + `</div>`;
    }
  } else {
    const d = hl.delta_points;
    html += `<div class="fa-big"><span class="fa-was">${lvl(hl.before)}</span> → ${lvl(hl.after)}<span class="fa-chg ${dir2(d)}">${sgn(d)} ${cats ? `category wins ${matchupsLabel(n)}` : "points of win chance"}</span></div>` + `<div class="fa-label">${esc(cap(hl.label))}: now → with the plan</div>`;
    html += card.punt ? `<div class="fa-sub"><span>With your stated punt (${esc(card.punt.punted.join(", "))}) <b>${card.punt.after}%</b> <b class="${dir2(card.punt.delta_points)}">${signed(card.punt.delta_points)} points</b></span></div>` : card.chances ? `<div class="fa-sub"><span>No moves <b>${lvlU(card.chances.no_moves)}</b></span><span>Best single add <b>${lvlU(card.chances.single_add)}</b></span><span>The plan <b>${lvlU(card.chances.plan)}</b></span></div>` : `<div class="fa-sub"></div>`;
    if (card.timeline?.length)
      html += timelineHtml(card.timeline);
    if (card.games)
      html += gamesHtml(card.games);
    html += `<div class="fa-rowlabel">${card.plan.length === 1 ? "The move" : "The moves, in order"}</div><div class="fa-plan">` + card.plan.map((p, i) => {
      const when = p.date ? day(p.date) : `${i + 1}`;
      const days = p.game_days?.length ? `<div class="fa-gdays">${p.game_days.map((g) => `<span>${weekday2(g)}</span>`).join("")}</div>` : "";
      const label = p.games === 1 ? card.games_label.replace(/^games/, "game") : card.games_label;
      const games = p.games !== undefined ? `<b>${num(p.games)}</b> <small>${esc(label)}</small>` : "";
      const extra = (p.categories?.length ? `<small>${catsHtml(p.categories)}</small>` : "") + (p.expected && Object.keys(p.expected).length ? `<small>${esc(expectedText(p.expected, p.games))}</small>` : "") + (p.role_change ? `<small class="fa-role">${esc(roleText(p.role_change))}</small>` : "");
      const time = p.timing ? `<small class="fa-time">${esc(p.timing)}</small>` : "";
      const cost = p.drop_cost ? `<small class="fa-cost">${esc(p.drop_cost)}</small>` : "";
      const own = pctText(p.ownership);
      const prov = p.provisional ? `<small class="fa-prov">Provisional: ${esc(p.add)} may be gone by then.${p.for_games ? " Added for games." : ""}${own ? ` ${esc(own)}.` : ""}</small>` : p.for_games ? `<small class="fa-prov">Added for games.</small>` : "";
      const backs = p.backups?.length ? `<small class="fa-bk">Backups: ${p.backups.map((b) => `${esc(b.add)} (${num(b.games)} game${b.games === 1 ? "" : "s"}${b.categories?.length ? `, ${catsHtml(b.categories)}` : ""}${b.ownership ? `, ${esc(pctText(b.ownership))}` : ""})`).join(" · ")}</small>` : "";
      return `<span class="fa-when">${esc(when)}</span><div class="fa-what">${p.provisional ? "Maybe add" : "Add"} ${esc(p.add)} <span class="fa-was">→ ${dropText(p.drop, p.il)}</span>${time}${prov}${backs}${cost}${days}${extra}</div><span class="fa-g">${games}</span>`;
    }).join("") + `</div>`;
    if (card.unused_adds)
      html += `<div class="fa-sub" style="margin-top:8px">${esc(card.unused_adds)}</div>`;
    if (card.spots)
      html += spotsHtml(card.spots, cats);
    if (card.alternatives.length) {
      html += `<div class="fa-rowlabel" style="margin-top:14px">Other adds</div><div class="fa-alts">` + card.alternatives.map((x) => `<span>${esc(x.add)} <span class="fa-wdrop">→ ${dropText(x.drop, x.il)}</span>${x.next_game ? `<small class="fa-acats">Next game ${esc(day(x.next_game))}</small>` : ""}${x.drop_cost ? `<small class="fa-cost">${esc(x.drop_cost)}</small>` : ""}${x.categories?.length || x.role_change ? `<small class="fa-acats">${x.categories?.length ? catsHtml(x.categories) : ""}${x.role_change ? `${x.categories?.length ? " · " : ""}<span class="fa-role">${esc(roleText(x.role_change))}</span>` : ""}</small>` : ""}</span><span class="fa-n fa-m">${x.games} game${x.games === 1 ? "" : "s"}</span><span class="fa-n ${dir2(x.delta_points)}">${withUnit(x.delta_points)}</span>`).join("") + `</div>`;
    }
    html += statusHtml(card);
  }
  const notes = card.notes.length ? `<ul class="fa-notes">${card.notes.map((n) => `<li>${esc(cap(n))}</li>`).join("")}</ul>` : "";
  const extraCss = card.plan.some((p) => p.categories || p.expected || p.role_change) || card.alternatives.some((x) => x.categories || x.role_change || x.next_game) || card.closest?.some((x) => x.next_game) || card.decided || card.live_gaps ? PICK_CSS : "";
  const timeCss = card.plan.some((p) => p.timing) ? `
.fa-card .fa-what small.fa-time{color:var(--fa-text)}
` : "";
  const costCss = card.plan.some((p) => p.drop_cost) || card.alternatives.some((x) => x.drop_cost) ? `
.fa-card small.fa-cost{display:block;color:var(--fa-muted);font-size:12px}
` : "";
  return `<div class="fa-card"><style>${CSS.trim()}${TEAM_CSS}${STREAM_CSS}${card.timeline?.length ? PLAN_CSS : ""}${extraCss}${timeCss}${costCss}${card.what_if ? WHATIF_CSS : ""}</style>${html}${notes}</div>`;
}

// src/banked.ts
var liveScoreRead = (l) => l === "exact" || l === "estimated";
var ATTEMPTS_ESTIMATE_NOTE = "Banked attempts are estimated (each counted player's per-game attempts x team games already played, from the game counts you gave), then turned into made shots with the percentage you gave. " + "Measured on 2025-26 weeks: this overstates banked field-goal attempts by about 16% (typical miss 15%) and free-throw attempts by about 28% (typical miss 24%), because rest days and short absences are not known; " + "the effect on the week's final FG% is typically under 0.1 points and on FT% about 0.2 points (9 weeks in 10 within 0.4 and 1.0). Give made and attempted counts if the host shows them to make it exact.";
var FRESH_WEEK_NOTE = "The live score was not usable (the host gave neither made/attempted shots nor FG% and FT%, or other banked stats were missing), so this is a FRESH-WEEK estimate: the whole week is simulated from 0-0 and ignores what has already happened.";
var isNum = (v) => typeof v === "number" && Number.isFinite(v);
var asFraction = (p) => p > 1 ? p / 100 : p;
function shotRoute(side, kind) {
  const made = side?.[`${kind}m`], att = side?.[`${kind}a`], pct = side?.[`${kind}_pct`];
  if (isNum(made) && isNum(att))
    return "exact";
  if (isNum(pct) && pct >= 0 && pct <= 100)
    return "estimated";
  return "missing";
}
function liveScoreOf(sides, need) {
  let label = "exact";
  for (const s of sides)
    for (const k of ["fg", "ft"]) {
      if (!need[k])
        continue;
      const r = shotRoute(s, k);
      if (r === "missing")
        return "fresh-week";
      if (r === "estimated")
        label = "estimated";
    }
  return label;
}
function bankedShooting(side, played) {
  const one = (kind, att) => {
    if (shotRoute(side, kind) === "exact")
      return [side[`${kind}m`], side[`${kind}a`]];
    const pct = side[`${kind}_pct`];
    return isNum(pct) ? [asFraction(pct) * att, att] : [0, 0];
  };
  const [fgm, fga] = one("fg", played.fga), [ftm, fta] = one("ft", played.fta);
  return { fgm, fga, ftm, fta };
}

// src/periodover.ts
var isNum2 = (v) => typeof v === "number" && Number.isFinite(v);
var nextLabel = (label, steps) => {
  const m = label?.match(/^(.*?)(\d+)(\D*)$/);
  return m ? `${m[1]}${Number(m[2]) + steps}${m[3]}` : undefined;
};
var MONTHS5 = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
var shortDay = (d) => `${MONTHS5[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
var span = (p) => p.label ?? `${shortDay(p.start)} - ${shortDay(p.end)}`;
function baseOfSide(x, nineKeys) {
  const b = zeroBase();
  for (const k of Object.keys(b))
    if (isNum2(x[k]))
      b[k] = x[k];
  if (nineKeys && isNum2(x.tov))
    b.turnovers = x.tov;
  if (isNum2(x.reb) && !isNum2(x.oreb) && !isNum2(x.dreb)) {
    b.dreb = x.reb;
    b.oreb = 0;
  }
  return b;
}
function finalOf(input) {
  const sf = input.matchup.so_far;
  const cmp = (a, b, lower = false) => Math.abs(a - b) < 0.000000001 ? "tied" : a > b !== lower ? "won" : "lost";
  if (input.league.scoring) {
    const y = sf.you.points ?? 0, o = sf.opponent.points ?? 0;
    return { score: `${y.toFixed(1)}-${o.toFixed(1)}`, result: cmp(y, o), points: { you: y, opponent: o } };
  }
  const codes = input.league.categories ? parseCategories(input.league.categories) : [...STANDARD_NINE];
  const nine = isStandardNine(codes) || !input.league.categories;
  const value = (x, code) => {
    const pct = code === "FG%" ? x.fg_pct : code === "FT%" ? x.ft_pct : undefined;
    const made = code === "FG%" ? [x.fgm, x.fga] : code === "FT%" ? [x.ftm, x.fta] : undefined;
    if (made && !(isNum2(made[0]) && isNum2(made[1])) && isNum2(pct))
      return asFraction(pct);
    if (code === "PTS" && isNum2(x.pts))
      return x.pts;
    return categoryValue(code, baseOfSide(x, nine));
  };
  const categories = codes.map((c) => {
    const you = value(sf.you, c), opponent = value(sf.opponent, c);
    return { name: c, you: Math.round(you * 1000) / 1000, opponent: Math.round(opponent * 1000) / 1000, result: cmp(you, opponent, isLowerCategory(c)) };
  });
  const w = categories.filter((c) => c.result === "won").length, l = categories.filter((c) => c.result === "lost").length, t = categories.length - w - l;
  return { score: `${w}-${l}${t ? `-${t}` : ""}`, result: w > l ? "won" : w < l ? "lost" : "tied", categories };
}
function periodOver(input, snapshot) {
  const m = input.matchup;
  if (!m || input.league.format === "roto")
    return { input };
  const asOf = input.as_of ?? snapshot.generated_at.slice(0, 10);
  const day = m.daily?.from && m.daily.from > asOf ? m.daily.from : asOf;
  const periods = checkPeriods(input.league.matchup_periods, "league.matchup_periods");
  const first = periodAt(m.week_start ?? mondayOf(snapshot.generated_at), periods, m.period_end);
  if (day <= first.end)
    return { input };
  const ended = { start: first.start, end: first.end, ...m.week_label ? { label: m.week_label } : {} };
  if (m.so_far) {
    const final = finalOf(input);
    const { daily: _d, ...rest } = m;
    const so_far = { ...m.so_far, games_left: {} };
    delete so_far.remaining_share;
    const word = final.result === "tied" ? "tied" : final.result;
    return {
      input: { ...input, matchup: { ...rest, so_far } },
      over: { ended, final, note: `${span(ended)} is over: you ${word}, ${final.score}.` }
    };
  }
  let p = first, steps = 0;
  while (day > p.end && steps < 60) {
    const start = addDays(p.end, 1);
    p = periods.length || !m.period_end ? periodAt(start, periods) : periodAt(start, periods, addDays(start, first.days - 1));
    steps++;
  }
  const label = nextLabel(m.week_label, steps);
  const showing = { start: p.start, end: p.end, ...label ? { label } : {} };
  const { opponent: _o, opponent_name: _n, so_far: _s, ...rest } = m;
  const daily = m.daily ? { ...m.daily, ...m.daily.from && m.daily.from <= first.end ? { from: undefined } : {} } : undefined;
  if (daily && daily.from === undefined)
    delete daily.from;
  const next = {
    ...rest,
    week_start: p.start,
    ...label ? { week_label: label } : { week_label: undefined },
    ...m.period_end && !periods.length ? { period_end: p.end } : {},
    ...daily ? { daily } : {}
  };
  if (next.week_label === undefined)
    delete next.week_label;
  return { input: { ...input, matchup: next }, over: { ended, showing, note: `${span(ended)} is over; showing ${span(showing)}.` } };
}

// src/yahoo/vendor/reader.ts
function arr(v) {
  if (v === undefined || v === null || v === "")
    return [];
  return Array.isArray(v) ? v : [v];
}
function num2(v) {
  if (v === undefined || v === null || v === "" || v === "-")
    return null;
  const n = typeof v === "number" ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : null;
}
function str(v) {
  return v === undefined || v === null ? "" : String(v);
}
function content(parsed) {
  return parsed?.fantasy_content ?? {};
}
function leagueKeyOf(teamKey) {
  return teamKey.replace(/\.t\.\d+$/, "");
}
var LEAGUE_KEY_RE = /^\d+\.l\.\d+$/;
var TEAM_KEY_RE = /^\d+\.l\.\d+\.t\.\d+$/;
function assertLeagueKey(k) {
  if (!LEAGUE_KEY_RE.test(k))
    throw new Error("Bad league key");
  return k;
}
function assertTeamKey(k) {
  if (!TEAM_KEY_RE.test(k))
    throw new Error("Bad team key");
  return k;
}
function normaliseStatus(code) {
  const c = str(code).trim().toUpperCase();
  if (!c)
    return "OK";
  if (c === "O" || c === "OUT")
    return "O";
  if (c === "INJ" || c === "IL" || c === "IL+" || c === "IR")
    return "INJ";
  if (c === "SUSP")
    return "SUSP";
  if (c === "NA")
    return "NA";
  return "Q";
}
var IL_SLOTS = new Set(["IL", "IL+", "IR", "IR+"]);
function isIlSlot(slot) {
  return slot !== null && IL_SLOTS.has(slot.toUpperCase());
}
function parsePlayer(p) {
  const ranks = {};
  for (const r of arr(p?.player_ranks?.player_rank)) {
    const type = str(r?.rank_type);
    const season = str(r?.rank_season);
    const value = num2(r?.rank_value);
    if (type && value !== null)
      ranks[season ? `${type}_${season}` : type] = value;
  }
  const po = p?.percent_owned;
  return {
    player_key: str(p?.player_key),
    name: str(p?.name?.full) || `${str(p?.name?.first)} ${str(p?.name?.last)}`.trim(),
    nba_team: str(p?.editorial_team_abbr).toUpperCase(),
    positions: arr(p?.eligible_positions?.position).map(str).filter(Boolean),
    slot: p?.selected_position?.position !== undefined ? str(p.selected_position.position) : null,
    status: normaliseStatus(p?.status),
    status_code: str(p?.status),
    status_full: str(p?.status_full),
    injury_note: str(p?.injury_note),
    undroppable: str(p?.is_undroppable) === "1",
    has_recent_notes: str(p?.has_recent_player_notes) === "1",
    percent_owned: po ? num2(po.value) : null,
    percent_owned_delta: po ? num2(po.delta) : null,
    ranks,
    ownership: p?.ownership?.ownership_type !== undefined ? str(p.ownership.ownership_type) : null,
    owner_team_key: p?.ownership?.owner_team_key !== undefined ? str(p.ownership.owner_team_key) : null
  };
}
function parsePlayers(node) {
  return arr(node?.player).map(parsePlayer);
}
function parseMyTeams(parsed) {
  const out = [];
  for (const user of arr(content(parsed)?.users?.user)) {
    for (const game of arr(user?.games?.game)) {
      for (const t of arr(game?.teams?.team)) {
        const team_key = str(t?.team_key);
        if (!TEAM_KEY_RE.test(team_key))
          continue;
        out.push({ league_key: leagueKeyOf(team_key), team_key, team_name: str(t?.name) });
      }
    }
  }
  return out;
}
function parseMyLeagues(parsed) {
  const out = [];
  for (const user of arr(content(parsed)?.users?.user)) {
    for (const game of arr(user?.games?.game)) {
      for (const l of arr(game?.leagues?.league))
        out.push(parseLeagueInfo(l));
    }
  }
  return out;
}
function parseLeagueInfo(l) {
  return {
    league_key: str(l?.league_key),
    name: str(l?.name),
    season: num2(l?.season),
    scoring_type: str(l?.scoring_type),
    num_teams: num2(l?.num_teams)
  };
}
function parseRoster(parsed) {
  const team = content(parsed)?.team ?? {};
  return { team_key: str(team?.team_key), team_name: str(team?.name), players: parsePlayers(team?.roster?.players) };
}
function parseAllRosters(parsed) {
  return arr(content(parsed)?.league?.teams?.team).map((t) => ({
    team_key: str(t?.team_key),
    team_name: str(t?.name),
    players: parsePlayers(t?.roster?.players)
  }));
}
function parseLeaguePlayers(parsed) {
  return parsePlayers(content(parsed)?.league?.players);
}
function parseGameWeeks(parsed) {
  const game = content(parsed)?.game ?? {};
  return arr(game?.game_weeks?.game_week).map((w) => ({ week: num2(w?.week) ?? 0, start: str(w?.start), end: str(w?.end) })).filter((w) => w.week > 0);
}

// src/yahoo/map.ts
var str2 = (v) => v === undefined || v === null ? "" : String(v);
var num3 = (v) => {
  if (v === undefined || v === null || v === "" || v === "-")
    return null;
  const n = typeof v === "number" ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : null;
};
var content2 = (parsed) => parsed?.fantasy_content ?? {};
var YAHOO_NBA_STATS = {
  0: { name: "GP" },
  1: { name: "GS" },
  2: { name: "MIN", key: "minutes" },
  3: { name: "FGA", key: "fga" },
  4: { name: "FGM", key: "fgm" },
  5: { name: "FG%", key: "fg_pct" },
  6: { name: "FTA", key: "fta" },
  7: { name: "FTM", key: "ftm" },
  8: { name: "FT%", key: "ft_pct" },
  9: { name: "3PTA", key: "fg3a" },
  10: { name: "3PTM", key: "fg3m" },
  11: { name: "3PT%" },
  12: { name: "PTS", key: "pts" },
  13: { name: "OREB", key: "oreb" },
  14: { name: "DREB", key: "dreb" },
  15: { name: "REB", key: "reb" },
  16: { name: "AST", key: "ast" },
  17: { name: "ST", key: "stl" },
  18: { name: "BLK", key: "blk" },
  19: { name: "TO", key: "tov" },
  20: { name: "A/T" },
  21: { name: "PF", key: "pf" },
  27: { name: "DD", key: "dd" },
  28: { name: "TD", key: "td" }
};
var MADE_ATTEMPTED = {
  9004003: ["fgm", "fga"],
  9007006: ["ftm", "fta"],
  9010009: ["fg3m", "fg3a"]
};
var MADE_ATTEMPTED_TOTALS = {
  9004003: ["FGM", "FGA"],
  9007006: ["FTM", "FTA"],
  9010009: ["3PM", "3PA"]
};
function madeAttempted(v) {
  const m = /^\s*(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*$/.exec(str2(v));
  return m ? [Number(m[1]), Number(m[2])] : null;
}
function injuryTag(p) {
  switch (p.status) {
    case "OK":
      return;
    case "O":
      return "OUT";
    case "INJ":
      return "INJ";
    case "SUSP":
      return "SUSP";
    case "NA":
      return "NA";
    default: {
      const c = p.status_code.trim().toUpperCase();
      if (c === "OFS")
        return "OFS";
      if (c === "P")
        return "PROBABLE";
      if (c === "D")
        return "DOUBTFUL";
      return c === "GTD" || c === "DTD" || c === "Q" ? c : "GTD";
    }
  }
}
function seasonRank(p) {
  const seasons = Object.keys(p.ranks).filter((k) => /^S_\d{4}$/.test(k)).sort();
  const latest = seasons.at(-1);
  if (latest)
    return p.ranks[latest];
  return p.ranks.OR ?? p.ranks.AR;
}
function toPlayerRef(p, opts = {}) {
  const positions = p.positions.filter((x) => !/^(UTIL|IL\+?|IR\+?|BN|NA)$/i.test(x));
  const out = { name: p.name, player_key: p.player_key };
  if (positions.length)
    out.positions = positions;
  if (p.nba_team)
    out.nba_team = p.nba_team;
  if (isIlSlot(p.slot) && p.status !== "OK")
    out.status = "IL";
  else if (isIlSlot(p.slot))
    out.il_slot_but_healthy = true;
  if (p.slot)
    out.slot = p.slot;
  const tag = injuryTag(p);
  if (tag)
    out.injury = tag;
  if (p.status_code)
    out.yahoo_status = p.status_code;
  if (p.status_full)
    out.yahoo_status_full = p.status_full;
  if (p.injury_note)
    out.injury_note = p.injury_note;
  if (p.has_recent_notes)
    out.news_flag = true;
  if (opts.ranks) {
    const rank = seasonRank(p);
    if (rank !== undefined)
      out.rank = rank;
    if (p.percent_owned !== null)
      out.pct_rostered = p.percent_owned;
  }
  return out;
}
function toLeagueRosters(rosters, myTeamKey) {
  return rosters.filter((t) => t.team_key !== myTeamKey).map((t) => ({
    team: t.team_name,
    team_key: t.team_key,
    roster: t.players.map((p) => {
      const r = { name: p.name };
      const positions = p.positions.filter((x) => !/^(UTIL|IL\+?|IR\+?|BN|NA)$/i.test(x));
      if (positions.length)
        r.positions = positions;
      if (p.slot)
        r.slot = p.slot;
      if (isIlSlot(p.slot) && p.status !== "OK")
        r.status = "IL";
      const tag = injuryTag(p);
      if (tag)
        r.injury = tag;
      return r;
    })
  }));
}
function formatOf(scoringType) {
  switch (scoringType.trim().toLowerCase()) {
    case "head":
      return "h2h_each_category";
    case "headone":
      return "h2h_one_win";
    case "headpoint":
    case "point":
      return "points";
    case "roto":
      return "roto";
    default:
      return;
  }
}
var ymd = (s) => /^\d{4}-\d{2}-\d{2}$/.test(str2(s)) ? str2(s) : null;
var days = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000) + 1;
function longPeriods(weeks) {
  return weeks.filter((w) => ymd(w.start) && ymd(w.end) && days(w.start, w.end) > 7).map((w) => ({ start: w.start, end: w.end }));
}
function teamPeriods(parsedMatchups) {
  const seen = new Set;
  const out = [];
  for (const m of arr(content2(parsedMatchups)?.team?.matchups?.matchup)) {
    const start = ymd(m?.week_start), end = ymd(m?.week_end);
    if (!start || !end || days(start, end) <= 7 || seen.has(start))
      continue;
    seen.add(start);
    out.push({ start, end });
  }
  return out.sort((a, b) => a.start.localeCompare(b.start));
}
function linkedLeague(parsedSettings, weeks) {
  const l = content2(parsedSettings)?.league ?? {};
  const s = l?.settings ?? {};
  const notes = [];
  const positions = arr(s?.roster_positions?.roster_position).map((r) => ({ position: str2(r?.position), count: num3(r?.count) ?? 0 }));
  const slots = [];
  let bench = 0, il = 0, ilPlus = 0;
  for (const p of positions) {
    const pos = p.position.toUpperCase();
    if (pos === "BN")
      bench += p.count;
    else if (pos === "IL" || pos === "IR")
      il += p.count;
    else if (pos === "IL+" || pos === "IR+")
      ilPlus += p.count;
    else if (pos === "NA")
      notes.push(`The league has ${p.count} NA slot(s) (not-active players); they are not counted as roster spots.`);
    else
      for (let i = 0;i < p.count; i++)
        slots.push(pos === "UTIL" ? "UTIL" : pos);
  }
  const format = formatOf(str2(l?.scoring_type));
  if (!format)
    notes.push(`Yahoo scoring type "${str2(l?.scoring_type)}" is not one the analyst knows: ask the user how the league scores.`);
  const cats = arr(s?.stat_categories?.stats?.stat).filter((c) => str2(c?.is_only_display_stat) !== "1" && str2(c?.enabled) !== "0");
  const nameOf = new Map(cats.map((c) => [num3(c?.stat_id), str2(c?.display_name) || YAHOO_NBA_STATS[num3(c?.stat_id) ?? -1]?.name || str2(c?.name)]));
  const league = {
    teams: num3(l?.num_teams) ?? 0,
    roster_spots: slots.length + bench,
    slots,
    il_slots: il + ilPlus,
    matchup_periods: longPeriods(weeks)
  };
  if (il + ilPlus > 0) {
    league.il_eligible_statuses = ["OUT", "INJ"];
    if (ilPlus > 0)
      notes.push("The league has IL+ slots; which statuses IL+ accepts was not read (Yahoo's settings page shows it).");
  }
  if (format)
    league.format = format;
  if (format === "points") {
    const scoring = {};
    for (const m of arr(s?.stat_modifiers?.stats?.stat)) {
      const id = num3(m?.stat_id);
      const v = num3(m?.value);
      if (id === null || v === null)
        continue;
      scoring[nameOf.get(id) ?? YAHOO_NBA_STATS[id]?.name ?? `stat ${id}`] = v;
    }
    league.scoring = scoring;
  } else {
    league.categories = cats.map((c) => nameOf.get(num3(c?.stat_id)) ?? "");
  }
  const deadline = str2(l?.weekly_deadline);
  if (deadline === "" || deadline === "intraday")
    league.lineup_lock = "daily";
  else
    notes.push(`Lineup deadline "${deadline}" was not mapped: ask whether lineups lock daily or weekly.`);
  const end = ymd(l?.end_date);
  if (end)
    league.season_end = end;
  const start = ymd(l?.start_date);
  if (start)
    league.season_start = start;
  const playoffTeams = num3(s?.num_playoff_teams);
  const startWeek = str2(s?.uses_playoff) === "0" ? null : num3(s?.playoff_start_week);
  const firstWeek = startWeek !== null ? weeks.find((w) => w.week === startWeek)?.start ?? null : null;
  if (startWeek !== null && (firstWeek || playoffTeams !== null)) {
    league.playoffs = {};
    if (firstWeek)
      league.playoffs.first_week = firstWeek;
    if (playoffTeams !== null)
      league.playoffs.teams = playoffTeams;
  }
  const ratify = str2(s?.trade_ratify_type).toLowerCase();
  if (ratify === "vote")
    league.trade_review = "league_vote";
  else if (ratify === "commish" || ratify === "commissioner")
    league.trade_review = "commissioner";
  else if (ratify === "none")
    league.trade_review = "none";
  const endWeek = num3(l?.end_week);
  return {
    league_key: str2(l?.league_key),
    league_name: str2(l?.name),
    season: num3(l?.season),
    current_week: num3(l?.current_week),
    league,
    card: {
      starters: slots.length,
      bench_spots: bench,
      weekly_add_limit: num3(s?.max_weekly_adds),
      waivers: str2(s?.waiver_type) || null,
      uses_faab: str2(s?.uses_faab) === "1",
      trade_deadline: ymd(s?.trade_end_date),
      playoffs: { teams: playoffTeams, start_week: startWeek, first_week: firstWeek, weeks: startWeek !== null && endWeek !== null ? endWeek - startWeek + 1 : null }
    },
    notes
  };
}
function matchupGames(t) {
  const g = t?.team_remaining_games?.total;
  const done = num3(g?.completed_games), live = num3(g?.live_games), left = num3(g?.remaining_games);
  if (done === null || live === null || left === null)
    return null;
  const adds = str2(t?.roster_adds?.coverage_type) === "week" ? num3(t?.roster_adds?.value) : null;
  return { yahoo_completed: done, live, remaining: left, ...adds !== null ? { adds_used: adds } : {} };
}
function gamesPlayed(parsed) {
  return arr(content2(parsed)?.team?.roster?.players?.player).filter((p) => {
    const slot = str2(p?.selected_position?.position);
    if (!slot || isIlSlot(slot) || /^(BN|NA)$/i.test(slot))
      return false;
    return arr(p?.player_stats?.stats?.stat).some((st) => /[1-9]/.test(str2(st?.value)));
  }).length;
}
function perGame(stats, games) {
  return Object.fromEntries(Object.entries(stats).filter(([k]) => k !== "points" && !k.endsWith("_pct")).map(([k, v]) => [k, Math.round(v / games * 100) / 100]));
}
var todayNote = (today) => `Today's games (${today}) have stats in the live score. Unless every game today is final, use so_far_before_today with games_left counted from today.`;
function gamesBlock(games, played, soFar) {
  const side = (k) => ({
    ...games[k] ?? {},
    ...played ? { played: played[k], ...soFar && played[k] > 0 ? { per_game_played: perGame(soFar[k], played[k]) } : {} } : {}
  });
  return { you: side("you"), opponent: side("opponent") };
}
function teamStats(t) {
  const out = {};
  for (const st of arr(t?.team_stats?.stats?.stat)) {
    const id = num3(st?.stat_id);
    if (id === null)
      continue;
    const pair = MADE_ATTEMPTED[id];
    if (pair) {
      const ma = madeAttempted(st?.value);
      if (ma) {
        out[pair[0]] = ma[0];
        out[pair[1]] = ma[1];
      }
      continue;
    }
    const key = YAHOO_NBA_STATS[id]?.key;
    const v = num3(st?.value);
    if (key && v !== null && out[key] === undefined)
      out[key] = v;
  }
  const pts = num3(t?.team_points?.total);
  if (pts !== null)
    out.points = pts;
  if (out.tov === undefined && out.ast !== undefined) {
    const at = num3(arr(t?.team_stats?.stats?.stat).find((x) => num3(x?.stat_id) === 20)?.value);
    if (at !== null && at > 0) {
      out.tov = Math.round(out.ast / at);
      out.tov_from_ratio = 1;
    } else if (arr(t?.team_stats?.stats?.stat).some((x) => num3(x?.stat_id) === 20))
      out.tov_unknown = 1;
  }
  return out;
}
function dayStats(parsed) {
  const out = teamStats(content2(parsed)?.team ?? {});
  delete out.tov_from_ratio;
  delete out.tov_unknown;
  return out;
}
var PCT = [["fg_pct", "fgm", "fga"], ["ft_pct", "ftm", "fta"], ["fg3_pct", "fg3m", "fg3a"]];
function withoutToday(soFar, today) {
  const stats = {}, lost = [];
  const pctKeys = new Set(PCT.map((p) => p[0]));
  for (const [k, v] of Object.entries(soFar)) {
    if (pctKeys.has(k))
      continue;
    if (k === "points" && today.points === undefined)
      continue;
    stats[k] = Math.round((v - (today[k] ?? 0)) * 100) / 100;
  }
  for (const [pk, m, a] of PCT) {
    if (soFar[pk] === undefined)
      continue;
    if (stats[m] !== undefined && stats[a] !== undefined) {
      if (stats[a] > 0)
        stats[pk] = Math.round(stats[m] / stats[a] * 1000) / 1000;
    } else
      lost.push(pk);
  }
  return { stats, lost };
}
var playedAny = (x) => Object.entries(x).some(([k, v]) => k !== "points" && !k.endsWith("_pct") && v !== 0);
function linkedMatchup(parsed, myTeamKey, week) {
  const c = content2(parsed);
  const all = [...arr(c?.team?.matchups?.matchup), ...arr(c?.league?.scoreboard?.matchups?.matchup)];
  const mine = all.filter((m) => arr(m?.teams?.team).some((t) => str2(t?.team_key) === myTeamKey));
  const m = week !== undefined ? mine.find((x) => num3(x?.week) === week) : mine[0];
  if (!m)
    return null;
  const teams = arr(m?.teams?.team);
  const me = teams.find((t) => str2(t?.team_key) === myTeamKey);
  const opp = teams.find((t) => str2(t?.team_key) !== myTeamKey);
  const status = str2(m?.status);
  const you = me ? teamStats(me) : {};
  const them = opp ? teamStats(opp) : {};
  const fmt = formatOf(str2(c?.league?.scoring_type));
  if (fmt && fmt !== "points") {
    delete you.points;
    delete them.points;
  }
  const started = status === "midevent" || status === "postevent";
  const notes = [];
  if (you.tov_from_ratio || them.tov_from_ratio) {
    notes.push("Yahoo sends A/T but not turnovers for this league: turnovers so far are worked out from assists and A/T (off by 1 at most).");
    delete you.tov_from_ratio;
    delete them.tov_from_ratio;
  }
  if (you.tov_unknown || them.tov_unknown) {
    notes.push("Yahoo sends A/T but not turnovers, and A/T is blank or 0: turnovers so far could not be worked out and count from 0.");
    delete you.tov_unknown;
    delete them.tov_unknown;
  }
  const blank = (x) => Object.values(x).every((v) => v === 0);
  return {
    week: num3(m?.week),
    week_start: ymd(m?.week_start),
    period_end: ymd(m?.week_end),
    status,
    opponent_team_key: opp ? str2(opp?.team_key) : null,
    opponent_name: opp ? str2(opp?.name) : null,
    so_far: started && Object.keys(you).length && Object.keys(them).length && !(blank(you) && blank(them)) ? { you, opponent: them } : null,
    games: { you: matchupGames(me), opponent: matchupGames(opp) },
    notes
  };
}
function linkedStandings(parsed) {
  return arr(content2(parsed)?.league?.standings?.teams?.team).map((t) => {
    const ts = t?.team_standings ?? {};
    return {
      team_key: str2(t?.team_key),
      team: str2(t?.name),
      rank: num3(ts?.rank),
      wins: num3(ts?.outcome_totals?.wins) ?? 0,
      losses: num3(ts?.outcome_totals?.losses) ?? 0,
      ties: num3(ts?.outcome_totals?.ties) ?? 0,
      points_for: num3(ts?.points_for)
    };
  });
}
function rotoTotals(parsed, categories) {
  const nameOf = new Map(categories.map((c) => [c.stat_id, c.name]));
  return arr(content2(parsed)?.league?.standings?.teams?.team).map((t) => {
    const totals = {};
    for (const st of arr(t?.team_stats?.stats?.stat)) {
      const id = num3(st?.stat_id);
      if (id === null)
        continue;
      const pair = MADE_ATTEMPTED_TOTALS[id];
      if (pair) {
        const ma = madeAttempted(st?.value);
        if (ma) {
          totals[pair[0]] = ma[0];
          totals[pair[1]] = ma[1];
        }
        continue;
      }
      const name = nameOf.get(id);
      const v = num3(st?.value);
      if (name && v !== null)
        totals[name] = v;
    }
    return { team_key: str2(t?.team_key), team: str2(t?.name), totals };
  });
}
function scoredCategories(parsedSettings) {
  const s = content2(parsedSettings)?.league?.settings ?? {};
  return arr(s?.stat_categories?.stats?.stat).filter((c) => str2(c?.is_only_display_stat) !== "1" && str2(c?.enabled) !== "0").map((c) => ({ stat_id: num3(c?.stat_id) ?? -1, name: str2(c?.display_name) || YAHOO_NBA_STATS[num3(c?.stat_id) ?? -1]?.name || str2(c?.name) }));
}
function remainingMatchups(parsed, myTeamKey, playoffStartWeek) {
  const out = [];
  for (const m of arr(content2(parsed)?.team?.matchups?.matchup)) {
    const week = num3(m?.week);
    const start = ymd(m?.week_start);
    const status = str2(m?.status);
    if (week === null || !start || status === "postevent")
      continue;
    if (playoffStartWeek !== null && week >= playoffStartWeek)
      continue;
    if (str2(m?.is_playoffs) === "1" || str2(m?.is_consolation) === "1")
      continue;
    const opp = arr(m?.teams?.team).find((t) => str2(t?.team_key) !== myTeamKey);
    out.push({ week, week_start: start, opponent_team_key: opp ? str2(opp.team_key) : null, opponent_name: opp ? str2(opp.name) : null, status });
  }
  return out.sort((a, b) => a.week - b.week);
}
var statusWord = (code) => code || "healthy";
function statusChanges(prev, teamKey, players, now) {
  const fresh = prev && prev.team_key === teamKey && Date.parse(now) - Date.parse(prev.checked) < 30 * 86400000 ? prev : null;
  const state = { team_key: teamKey, checked: now, players: {} };
  const changes = [];
  for (const p of players) {
    const entry = { name: p.name, status: p.status_code, note: p.injury_note, news: p.has_recent_notes, seen: now };
    state.players[p.player_key] = entry;
    if (!fresh)
      continue;
    const was = fresh.players[p.player_key];
    if (!was) {
      changes.push({ name: p.name, player_key: p.player_key, from: "not on roster", to: statusWord(p.status_code), kind: "added" });
      continue;
    }
    if (was.status !== p.status_code) {
      const c = { name: p.name, player_key: p.player_key, from: statusWord(was.status), to: statusWord(p.status_code), kind: "status" };
      if (p.injury_note)
        c.injury_note = p.injury_note;
      changes.push(c);
    } else if (p.has_recent_notes && !was.news) {
      changes.push({ name: p.name, player_key: p.player_key, from: statusWord(was.status), to: statusWord(p.status_code), news: true, kind: "news" });
    }
  }
  if (fresh)
    for (const [key, was] of Object.entries(fresh.players)) {
      if (!state.players[key])
        changes.push({ name: was.name, player_key: key, from: statusWord(was.status), to: "not on roster", kind: "removed" });
    }
  return { changes, state, first_check: !fresh };
}

// src/shooting.ts
function shootingPct(a, kind) {
  const made = kind === "fg" ? a.fgm : a.ftm;
  const att = kind === "fg" ? a.fga : a.fta;
  if (typeof made === "number" && Number.isFinite(made) && Number.isFinite(att))
    return att > 0 ? made / att : null;
  const pct = kind === "fg" ? a.fg_pct : a.ft_pct;
  return typeof pct === "number" && Number.isFinite(pct) && Number.isFinite(att) && att > 0 ? pct : null;
}
function withShootingPct(a) {
  return { ...a, fg_pct: shootingPct(a, "fg") ?? 0, ft_pct: shootingPct(a, "ft") ?? 0 };
}

// src/history.ts
var RECENCY_WEIGHTS = [1, 0.6, 0.3];
var GAMES_CAP = 65;
var CURRENT_MIN_GAMES = 5;
var CONFIDENCE_MIN = { high: 100, medium: 50 };
var FIELDS = [
  "pts",
  "reb",
  "ast",
  "stl",
  "blk",
  "fg3m",
  "fg_pct",
  "ft_pct",
  "turnovers",
  "fga",
  "fta"
];
var MADE = ["fgm", "ftm", "oreb", "dreb", "pf", "fg3a", "dd_rate", "td_rate", "min"];
function seasonLabel(startYear) {
  return `${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`;
}
function startYear(season) {
  return Number(season.slice(0, 4));
}
function estimateAverages(h, reference, opts = {}) {
  const recency = opts.recency ?? RECENCY_WEIGHTS;
  const cap = opts.gamesCap ?? GAMES_CAP;
  const ref = startYear(reference);
  const acc = Object.fromEntries(FIELDS.map((f) => [f, 0]));
  let wSum = 0;
  const made = Object.fromEntries(MADE.map((f) => [f, { acc: 0, w: 0 }]));
  const shots = { fgm: 0, fga: 0, ftm: 0, fta: 0, fg: false, ft: false };
  const used = [];
  recency.forEach((r, back) => {
    const label = seasonLabel(ref - back);
    const s = h.seasons.find((x) => x.season === label);
    if (!s || !(s.gp > 0))
      return;
    const w = r * Math.min(s.gp, cap);
    for (const f of FIELDS)
      acc[f] += w * s.averages[f];
    for (const f of MADE) {
      const v = f === "min" ? s.mpg > 0 ? s.mpg : undefined : s.averages[f];
      if (typeof v === "number") {
        made[f].acc += w * v;
        made[f].w += w;
      }
    }
    if (typeof s.averages.fgm === "number") {
      shots.fgm += w * s.averages.fgm;
      shots.fga += w * s.averages.fga;
      shots.fg = true;
    }
    if (typeof s.averages.ftm === "number") {
      shots.ftm += w * s.averages.ftm;
      shots.fta += w * s.averages.fta;
      shots.ft = true;
    }
    wSum += w;
    used.push(label);
  });
  if (wSum === 0) {
    const cur = opts.current ? h.seasons.find((x) => x.season === opts.current) : undefined;
    if (cur && cur.gp >= CURRENT_MIN_GAMES) {
      const games = Math.min(cur.gp, cap);
      const confidence = games >= CONFIDENCE_MIN.high ? "high" : games >= CONFIDENCE_MIN.medium ? "medium" : "low";
      return { averages: withShootingPct(cur.averages), confidence, effectiveGames: games, seasonsUsed: [cur.season], currentSeasonOnly: true };
    }
    return { averages: null, confidence: "none", effectiveGames: 0, seasonsUsed: [] };
  }
  const averages = Object.fromEntries(FIELDS.map((f) => [f, acc[f] / wSum]));
  for (const f of MADE)
    if (made[f].w > 0)
      averages[f] = made[f].acc / made[f].w;
  if (shots.fg)
    averages.fg_pct = shots.fga > 0 ? shots.fgm / shots.fga : 0;
  if (shots.ft)
    averages.ft_pct = shots.fta > 0 ? shots.ftm / shots.fta : 0;
  const confidence = wSum >= CONFIDENCE_MIN.high ? "high" : wSum >= CONFIDENCE_MIN.medium ? "medium" : "low";
  return { averages, confidence, effectiveGames: wSum, seasonsUsed: used };
}

// src/baseline.ts
function std(xs, mean) {
  return Math.sqrt(xs.reduce((s, x) => s + (x - mean) ** 2, 0) / xs.length);
}
var avg2 = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
function buildBaseline(players, poolSize) {
  const pool = [...players].sort((a, b) => b.gp * b.mpg - a.gp * a.mpg).slice(0, poolSize);
  if (pool.length === 0)
    throw new Error("buildBaseline: no players");
  const col = (f) => pool.map(f);
  const pts = col((p) => p.averages.pts), reb = col((p) => p.averages.reb), ast = col((p) => p.averages.ast);
  const stl = col((p) => p.averages.stl), blk = col((p) => p.averages.blk), fg3m = col((p) => p.averages.fg3m);
  const tov = col((p) => p.averages.turnovers);
  const poolPct = (kind) => {
    let made = 0, att = 0;
    for (const p of pool) {
      const pct = shootingPct(p.averages, kind), a = kind === "fg" ? p.averages.fga : p.averages.fta;
      if (pct !== null && Number.isFinite(a) && a > 0) {
        made += pct * a;
        att += a;
      }
    }
    return att > 0 ? made / att : 0;
  };
  const m = {
    m_pts: avg2(pts),
    m_reb: avg2(reb),
    m_ast: avg2(ast),
    m_stl: avg2(stl),
    m_blk: avg2(blk),
    m_fg3m: avg2(fg3m),
    m_fg_pct: poolPct("fg"),
    m_ft_pct: poolPct("ft"),
    m_tov: avg2(tov)
  };
  const fgImpact = pool.map((p) => ((shootingPct(p.averages, "fg") ?? m.m_fg_pct) - m.m_fg_pct) * p.averages.fga);
  const ftImpact = pool.map((p) => ((shootingPct(p.averages, "ft") ?? m.m_ft_pct) - m.m_ft_pct) * p.averages.fta);
  return {
    means: m,
    stds: {
      s_pts: std(pts, m.m_pts),
      s_reb: std(reb, m.m_reb),
      s_ast: std(ast, m.m_ast),
      s_stl: std(stl, m.m_stl),
      s_blk: std(blk, m.m_blk),
      s_fg3m: std(fg3m, m.m_fg3m),
      s_tov: std(tov, m.m_tov),
      s_fg_imp: std(fgImpact, avg2(fgImpact)),
      s_ft_imp: std(ftImpact, avg2(ftImpact))
    }
  };
}
var BLEND_K = 40;
function blendWeight(teamGames, k = BLEND_K) {
  return Number.isFinite(teamGames) && teamGames > 0 ? teamGames / (teamGames + k) : 0;
}
function blendBaselines(last, current, w) {
  const mix = (a, b) => Object.fromEntries(Object.keys(a).map((k) => [k, (1 - w) * a[k] + w * b[k]]));
  return { means: mix(last.means, current.means), stds: mix(last.stds, current.stds) };
}
function seasonPool(snapshot, season) {
  const out = [];
  for (const p of snapshot.players) {
    const s = p.seasons.find((x) => x.season === season);
    if (s && s.mpg > 0 && s.gp > 0)
      out.push({ player_id: p.id, name: p.name, gp: s.gp, mpg: s.mpg, averages: s.averages });
  }
  return out;
}
function leagueBaseline(snapshot, poolSize, reference = snapshot.reference_season, teamGamesIn) {
  const pool = seasonPool(snapshot, reference);
  if (pool.length < poolSize)
    throw new Error(`snapshot has only ${pool.length} players for ${reference}; need at least ${poolSize}`);
  let baseline = buildBaseline(pool, poolSize);
  const currentSeason = seasonLabel(startYear(reference) + 1);
  const currentPool = seasonPool(snapshot, currentSeason);
  const teamGames = teamGamesIn ?? currentPool.reduce((m, p) => Math.max(m, p.gp), 0);
  const weightCurrent = currentPool.length >= poolSize ? blendWeight(teamGames) : 0;
  if (weightCurrent > 0)
    baseline = blendBaselines(baseline, buildBaseline(currentPool, poolSize), weightCurrent);
  return { baseline, pool, reference, currentSeason, currentPool, teamGames, weightCurrent };
}

// src/eachcat.ts
var SCORING_FORMATS = ["h2h_each_category", "h2h_one_win", "points", "roto"];
var FORMAT_ASSUMED_NOTE = 'Scoring format not set: assumed one win per week (Yahoo "Head-to-Head - One Win", ESPN "Most categories"). If every category counts in your standings (Yahoo "Head-to-Head - Categories", records like 24-29-1), set format "h2h_each_category" on the league card and ask again.';
function formatOf2(league) {
  const f = league.format;
  if (f !== undefined && f !== "h2h" && !SCORING_FORMATS.includes(f))
    throw new Error(`league.format must be one of ${SCORING_FORMATS.join(", ")} (got "${f}")`);
  if (league.tie_value !== undefined && !(typeof league.tie_value === "number" && league.tie_value >= 0 && league.tie_value <= 1))
    throw new Error("league.tie_value must be a number from 0 to 1 (what a tied category is worth in the standings; Yahoo and ESPN: 0.5)");
  const points = league.scoring !== undefined && league.scoring !== null;
  if (points)
    return {};
  if (f === "points")
    throw new Error('league.format "points" needs league.scoring (each stat and what it is worth)');
  if (f === "h2h_each_category")
    return { each: { tieValue: league.tie_value ?? DEFAULT_TIE_VALUE } };
  if (f === "h2h_one_win" || f === "roto")
    return {};
  return { note: FORMAT_ASSUMED_NOTE };
}
var r2 = (x) => Math.round(x * 100) / 100;
function eachOut(e, ties, codes) {
  const [top, topP] = e.results[0] ?? ["0-0-0", 0];
  return {
    expected_categories_won: r2(e.score),
    expected_wins: r2(e.wins),
    expected_losses: r2(e.losses),
    expected_ties: r2(e.ties),
    tie_value: e.tieValue,
    categories_total: codes.length,
    most_likely: top,
    most_likely_pct: Math.round(topP * 100),
    results_pct: e.results.slice(0, 8).map(([result, p]) => ({ result, pct: Math.round(p * 100) })),
    category_ties_pct: Object.fromEntries(codes.map((c) => [c, Math.round((ties[c] ?? 0) * 100)]))
  };
}
function categoryScores(wins, ties, tieValue) {
  return Object.fromEntries(Object.keys(wins).map((c) => [c, wins[c] + tieValue * (ties?.[c] ?? 0)]));
}
function eachWording(s) {
  return s.replace(/a weekly win chance \(more categories won than lost\)/g, "expected categories won").replace(/Each score is a weekly win chance/g, "Each score is expected categories won (a tie counts as the league counts it)").replace(/the average week win chance/g, "the average expected categories won a week").replace(/(your|the other team's|the weekly|the week|weekly|week) win chance/g, (_m, w) => w === "your" ? "your expected categories won" : w === "the other team's" ? "the other team's expected categories won" : "expected categories won");
}

// src/moves.ts
var objective = (s) => s.each?.score ?? s.weekWin;
var lineupOf = (env) => env.slotList ?? env.slots;
var fillerOf = (env, e = env.replacement) => env.slotList ? { ...e, positions: [ANY_POSITION] } : e;
var padding = (env, pad) => {
  const k = env.openFill ? Math.min(pad, env.openFill.count) : 0;
  return [...Array(k).fill(fillerOf(env, env.openFill?.entry)), ...Array(pad - k).fill(fillerOf(env))];
};
var gamesIn = (w) => (e) => w.gamesOf ? w.gamesOf(e) : w.gamesFor(e.team);
var plusWeekly = (a, b) => {
  const o = { ...a };
  for (const k of Object.keys(o))
    o[k] = a[k] + b[k];
  return o;
};
function rosterTotals(list, w, env) {
  const one = (players, gamesOf) => env.engine ? env.engine.totals(players, gamesOf, lineupOf(env)) : weeklyTotals(players.map((p) => ({ averages: p.averages, games: gamesOf(p), value: p.value, positions: p.positions })), lineupOf(env));
  if (!w.daily)
    return one(list, gamesIn(w));
  const on = list.map((p) => w.daily.gamesOn(p));
  let tot;
  for (const day of w.daily.days) {
    const playing = [], weight = new Map;
    list.forEach((p, i) => {
      const g = on[i].get(day) ?? 0;
      if (g > 0) {
        playing.push(p);
        weight.set(p, g);
      }
    });
    if (playing.length === 0)
      continue;
    const t = one(playing, (p) => weight.get(p));
    tot = tot === undefined ? t : env.engine ? env.engine.plus(tot, t) : plusWeekly(tot, t);
  }
  return tot ?? one([], () => 0);
}
function backOn(e, w) {
  const days = w.daily.days;
  if (e.avail) {
    const r = e.avail.returnDate;
    return r === null ? undefined : days.find((d) => d >= r);
  }
  const on = w.daily.gamesOn(e);
  return days.find((d) => (on.get(d) ?? 0) > 0);
}
var returning = (roster, env) => roster.filter((e) => e.il && env.weeks.some((w) => w.daily && backOn(e, w) !== undefined));
function rosterFit(roster, env) {
  if (env.rosterSpots === undefined || !env.weeks.some((w) => w.daily))
    return { dropped: [], filled: 0, back: [], sit: [] };
  const spots = env.rosterSpots;
  const active = roster.filter((e) => !e.il), back = returning(roster, env);
  const past = (list) => list.length > spots ? [...list].sort((a, b) => b.value - a.value).slice(spots) : [];
  const dropped = past(active);
  const gone = new Set(dropped);
  const sit = back.length ? past([...active, ...back]).filter((e) => !gone.has(e)) : [];
  return { dropped, filled: Math.max(0, spots - active.length - back.length), back, sit };
}
function fielded(roster, env) {
  let r = roster, size = env.slots;
  if (env.rosterSpots !== undefined && env.weeks.some((w) => w.daily)) {
    if (r.length > env.rosterSpots)
      r = [...r].sort((a, b) => b.value - a.value).slice(0, env.rosterSpots);
    size = Math.max(size, env.rosterSpots);
  }
  const pad = Math.max(0, size - r.length);
  return pad > 0 ? [...r, ...padding(env, pad)] : r;
}
var activeIn = (roster, w) => roster.some((e) => e.il) ? roster.filter((e) => !e.il || w.start !== null && gamesIn(w)(e) > 0) : roster;
function ilWeekTotals(roster, w, env) {
  if (!w.daily || env.rosterSpots === undefined)
    return rosterTotals(fielded(activeIn(roster, w), env), w, env);
  const active = roster.filter((e) => !e.il), il = roster.filter((e) => e.il).map((e) => ({ e, from: backOn(e, w) }));
  const groups = new Map;
  for (const day of w.daily.days) {
    const back = il.filter((x) => x.from !== undefined && x.from <= day).map((x) => x.e);
    const key = back.map((e) => e.id).join(",");
    if (!groups.has(key))
      groups.set(key, { list: fielded([...active, ...back], env), days: [] });
    groups.get(key).days.push(day);
  }
  let tot;
  for (const g of groups.values()) {
    const t = rosterTotals(g.list, { ...w, daily: { days: g.days, gamesOn: w.daily.gamesOn } }, env);
    tot = tot === undefined ? t : env.engine ? env.engine.plus(tot, t) : plusWeekly(tot, t);
  }
  return tot;
}
function scoreRoster(roster, env, simWeeks = env.simWeeks) {
  const all = roster.some((e) => e.il) ? undefined : fielded(roster, env);
  let week = 0, pts, puntWin = 0;
  const punt = { ...env.punt?.length ? { punt: env.punt } : {}, ...env.eachCategory ? { eachCategory: env.eachCategory } : {} };
  let each;
  let ties;
  const codes = env.engine?.codes ?? [...CATEGORIES];
  const cats = Object.fromEntries(codes.map((c) => [c, 0]));
  for (const w of env.weeks) {
    const mine = all ? rosterTotals(all, w, env) : ilWeekTotals(roster, w, env);
    const pw = w.periodWeeks && w.periodWeeks !== 1 ? { periodWeeks: w.periodWeeks } : {};
    const r = env.engine ? env.engine.simulate(mine, w.opponents, { weeks: simWeeks, seed: env.seed, slots: env.slots, ...pw, ...punt }) : simulateWeeks(mine, w.opponents, { weeks: simWeeks, seed: env.seed, slots: env.slots, ...pw, ...punt });
    week += r.weekWin;
    puntWin += r.puntWeekWin ?? 0;
    if (r.expectedPoints !== undefined)
      pts = (pts ?? 0) + r.expectedPoints;
    for (const c of codes)
      cats[c] += r.categories[c];
    if (r.each) {
      each = { wins: (each?.wins ?? 0) + r.each.wins, ties: (each?.ties ?? 0) + r.each.ties, score: (each?.score ?? 0) + r.each.score };
      ties ??= Object.fromEntries(codes.map((c) => [c, 0]));
      for (const c of codes)
        ties[c] += r.categoryTies?.[c] ?? 0;
    }
  }
  const n = env.weeks.length;
  for (const c of codes)
    cats[c] /= n;
  if (ties)
    for (const c of codes)
      ties[c] /= n;
  return {
    weekWin: week / n,
    categories: cats,
    ...pts !== undefined ? { points: pts / n } : {},
    ...env.punt?.length ? { puntWeekWin: puntWin / n } : {},
    ...each ? { each: { wins: each.wins / n, ties: each.ties / n, score: each.score / n, tieValue: env.eachCategory.tieValue }, ties } : {}
  };
}
var diff = (a, b) => Object.fromEntries(Object.keys(a.categories).map((c) => [c, a.categories[c] - b.categories[c]]));
var pointsDiff = (a, b) => a.points !== undefined && b.points !== undefined ? a.points - b.points : undefined;
var byTotalGain = (a, b) => b.delta - a.delta || b.addDelta - a.addDelta;
function entersLineup(roster, entry, env) {
  const pad = Math.max(0, env.slots - roster.length);
  const list = pad > 0 ? [...roster, ...padding(env, pad)] : roster;
  if (env.weeks.some((w) => w.daily)) {
    const list = fielded(roster, env);
    if (!list.includes(entry))
      return false;
    return env.weeks.some((w) => {
      if (!w.daily)
        return false;
      const on = new Map(list.map((p) => [p, w.daily.gamesOn(p)]));
      return w.daily.days.some((day) => {
        if (!(on.get(entry).get(day) > 0))
          return false;
        const playing = list.filter((p) => (on.get(p).get(day) ?? 0) > 0).map((p) => ({ p, value: p.value, positions: p.positions, games: 1 }));
        return pickLineup(playing, lineupOf(env)).some((s) => s.p === entry);
      });
    });
  }
  const seatable = list.map((p) => ({ p, value: p.value, positions: p.positions, games: Math.max(...env.weeks.map((w) => gamesIn(w)(p))) }));
  return pickLineup(seatable, lineupOf(env)).some((s) => s.p === entry);
}
function slotsBroken(before, after, env) {
  if (!env.slotList || !env.checkSlots)
    return [];
  const b = unfilledSlots(before, env.slotList), a = unfilledSlots(after, env.slotList);
  return a.length > b.length ? a : [];
}
function rankWaiverMoves(roster, candidates, env, opts = {}) {
  const droppable = opts.droppable ?? roster;
  const top = opts.top ?? 8;
  const quick = opts.quickWeeks ?? env.quickWeeks ?? Math.min(env.simWeeks, 3000);
  const drops = (env.openSpots ?? 0) > 0 ? [null] : [...droppable];
  const without = (drop) => drop ? roster.filter((p) => p.id !== drop.id) : roster;
  const dropEnv = (drop) => drop && env.rosterSpots !== undefined && roster.length <= env.rosterSpots ? { ...env, rosterSpots: env.rosterSpots - 1 } : env;
  const dropOnlyScore = (drop, weeks, cache) => {
    const k = drop ? drop.id : 0;
    if (!cache.has(k))
      cache.set(k, scoreRoster(without(drop), dropEnv(drop), weeks));
    return cache.get(k);
  };
  const dropOnlyAt = (drop, weeks, cache) => objective(dropOnlyScore(drop, weeks, cache));
  const measure = (cands, weeks, unranked) => {
    const dropOnlyQuick = new Map;
    const picks = [];
    for (const add of cands) {
      let pick = null;
      let broke = null;
      let slotSafe = false;
      for (const drop of drops) {
        const next = without(drop).concat(add);
        const empty = slotsBroken(roster, next, env);
        if (empty.length > 0) {
          broke = [...new Set([...broke ?? [], ...empty])];
          continue;
        }
        slotSafe = true;
        if (!entersLineup(next, add, env))
          continue;
        const win = objective(scoreRoster(next, env, weeks));
        if (!pick || win > pick.win || win === pick.win && (drop?.value ?? -Infinity) < (pick.drop?.value ?? -Infinity))
          pick = { add, drop, win };
      }
      if (!pick) {
        unranked.push(broke && !slotSafe ? { add, reason: "breaks-slot", empty_slots: broke } : { add, reason: "bench-only" });
        continue;
      }
      const addGain = pick.win - dropOnlyAt(pick.drop, weeks, dropOnlyQuick);
      if (addGain <= 0) {
        unranked.push({ add, reason: pick.win > dropOnlyAt(null, weeks, dropOnlyQuick) ? "drop-helps" : "no-gain-from-add", drop: pick.drop });
        continue;
      }
      picks.push({ ...pick, addGain });
    }
    return picks.sort((a, b) => b.win - a.win || b.addGain - a.addGain);
  };
  const unranked = [];
  let kept = candidates;
  if (opts.screen && candidates.length > opts.screen.keep) {
    const screened = measure(candidates, Math.min(quick, opts.screen.weeks), unranked);
    kept = screened.slice(0, opts.screen.keep).map((p) => p.add);
    for (const p of screened.slice(opts.screen.keep))
      unranked.push({ add: p.add, reason: "below-top" });
  }
  const picks = measure(kept, quick, unranked);
  const baseline = scoreRoster(roster, env);
  const dropOnlyFull = new Map;
  const moves = [];
  for (const { add, drop } of picks) {
    if (moves.length >= top) {
      unranked.push({ add, reason: "below-top" });
      continue;
    }
    const after = scoreRoster(without(drop).concat(add), env);
    const only = dropOnlyAt(drop, env.simWeeks, dropOnlyFull);
    const addDelta = objective(after) - only;
    if (addDelta <= 0) {
      unranked.push({ add, reason: objective(after) > objective(baseline) ? "drop-helps" : "no-gain-from-add", drop });
      continue;
    }
    if (objective(after) - objective(baseline) <= 0) {
      unranked.push({ add, reason: "no-gain-from-add", drop });
      continue;
    }
    moves.push({ add, drop, after, delta: objective(after) - objective(baseline), dropOnlyDelta: only - objective(baseline), dropOnly: dropOnlyScore(drop, env.simWeeks, dropOnlyFull), addDelta, categoryDelta: diff(after, baseline), ...pointsDiff(after, baseline) !== undefined ? { pointsDelta: pointsDiff(after, baseline) } : {} });
  }
  moves.sort(byTotalGain);
  return { baseline, moves, unranked, kept };
}
function rankForcedDrops(roster, over, env) {
  const active = roster.filter((e) => !e.il).length;
  const room = (extra) => env.rosterSpots !== undefined ? { ...env, rosterSpots: env.rosterSpots + extra } : env;
  const reference = scoreRoster(roster, env.rosterSpots !== undefined ? { ...env, rosterSpots: Math.max(env.rosterSpots, active) } : env);
  let cur = roster, options = [];
  const drops = [];
  for (let k = 0;k < over; k++) {
    const left = over - k - 1;
    const tried = cur.filter((e) => !e.il).flatMap((d) => {
      const next = cur.filter((p) => p.id !== d.id);
      if (slotsBroken(cur, next, env).length > 0)
        return [];
      const after = scoreRoster(next, room(left));
      return [{ drop: d, after, cost: objective(after) - objective(reference) }];
    }).sort((a, b) => b.cost - a.cost || a.drop.value - b.drop.value);
    if (tried.length === 0)
      break;
    if (k === 0)
      options = tried;
    drops.push(tried[0].drop);
    cur = cur.filter((p) => p.id !== tried[0].drop.id);
  }
  return { drops, options, reference };
}
function evaluateTrade(roster, give, get, env, afterEnv = env) {
  const giveIds = new Set(give.map((p) => p.id));
  const before = scoreRoster(roster, env);
  const next = roster.filter((p) => !giveIds.has(p.id)).concat(get);
  const after = scoreRoster(next, afterEnv);
  const fb = rosterFit(roster, env), fa = rosterFit(next, env);
  const wasDropped = new Set(fb.dropped.map((p) => p.id));
  const dropped = fa.dropped.filter((p) => !wasDropped.has(p.id)).map((p) => p.name), filled = Math.max(0, fa.filled - fb.filled);
  const onReturn = fa.back.length && fa.sit.length ? { back: fa.back.map((p) => p.name), over: fa.sit.length, sit: fa.sit.map((p) => p.name) } : undefined;
  return {
    before,
    after,
    delta: objective(after) - objective(before),
    categoryDelta: diff(after, before),
    ...pointsDiff(after, before) !== undefined ? { pointsDelta: pointsDiff(after, before) } : {},
    emptySlots: slotsBroken(roster, next, env),
    ...dropped.length || filled ? { rosterRule: { dropped, filled } } : {},
    ...onReturn ? { onReturn } : {}
  };
}
var swapGains = (dm, minGain = 0) => dm > 0 && dm >= minGain;
var swapFair = (dm, dt, minTheirs = 0, fairCost = 0) => dt >= minTheirs || minTheirs - dt <= fairCost && minTheirs - dt < dm;
var MAX_PACKAGE_PLAYERS = 3;
var PACKAGE_GIVES = 4;
var PACKAGE_GETS = 5;
function subsets(xs, max) {
  const out = [];
  const rec = (start, cur) => {
    if (cur.length)
      out.push(cur.slice());
    if (cur.length === max)
      return;
    for (let i = start;i < xs.length; i++) {
      cur.push(xs[i]);
      rec(i + 1, cur);
      cur.pop();
    }
  };
  rec(0, []);
  return out.sort((a, b) => a.length - b.length);
}
function searchTrades(mine, theirs, env, opts = {}) {
  const tEnv = opts.theirEnv ?? env;
  const quick = opts.quickWeeks ?? env.quickWeeks ?? Math.min(env.simWeeks, 2000);
  const minTheirs = opts.minTheirDelta ?? 0;
  const minGain = opts.minGain ?? 0, fairCost = opts.fairCost ?? 0;
  const mineScore = opts.score ?? objective;
  const maxPlayers = Math.max(1, Math.min(MAX_PACKAGE_PLAYERS, Math.floor(opts.maxPlayers ?? 1)));
  const giveSet = opts.give?.length ? new Set(opts.give) : undefined, getSet = opts.get?.length ? new Set(opts.get) : undefined;
  const gains = (dm) => swapGains(dm, minGain);
  const fair = (dm, dt) => swapFair(dm, dt, minTheirs, fairCost);
  const baseMine = mineScore(scoreRoster(mine, env, quick)), baseTheirs = objective(scoreRoster(theirs, tEnv, quick));
  const found = [];
  const near = [];
  const heldOut = [];
  let pairs = 0, slotBlocked = 0, helpYou = 0, tooSmall = 0;
  const bestGive = new Map, bestGet = new Map;
  const note = (m, id, v) => m.set(id, Math.max(m.get(id) ?? -Infinity, v));
  const tryOne = (gives, gets) => {
    const giveIds = new Set(gives.map((p) => p.id)), getIds = new Set(gets.map((p) => p.id));
    if (gets.some((g) => giveIds.has(g.id) || mine.some((p) => p.id === g.id)) || gives.some((g) => theirs.some((p) => p.id === g.id)))
      return;
    if (gives.some((p) => p.il) || gets.some((p) => p.il))
      return;
    if (opts.skipGet && gets.some((p) => opts.skipGet.has(p.id)))
      return;
    if (giveSet && !gives.some((p) => giveSet.has(p.id)))
      return;
    if (getSet && !gets.some((p) => getSet.has(p.id)))
      return;
    pairs++;
    const nextMine = mine.filter((p) => !giveIds.has(p.id)).concat(gets), nextTheirs = theirs.filter((p) => !getIds.has(p.id)).concat(gives);
    if (slotsBroken(mine, nextMine, env).length > 0 || slotsBroken(theirs, nextTheirs, env).length > 0) {
      slotBlocked++;
      return;
    }
    const dm = mineScore(scoreRoster(nextMine, opts.afterEnv ? opts.afterEnv(nextTheirs) : env, quick)) - baseMine;
    if (gives.length === 1 && gets.length === 1) {
      note(bestGive, gives[0].id, dm);
      note(bestGet, gets[0].id, dm);
    }
    if (dm <= 0)
      return;
    helpYou++;
    if (!gains(dm)) {
      tooSmall++;
      return;
    }
    const dt = objective(scoreRoster(nextTheirs, tEnv, quick)) - baseTheirs;
    if (fair(dm, dt)) {
      if (!gets.some((g) => opts.holdOut?.(g)))
        found.push({ gives, gets, dm, dt });
      else if (dt >= minTheirs)
        heldOut.push({ gives, gets, dm, dt });
    } else if (opts.nearMiss !== undefined && dt >= minTheirs - opts.nearMiss)
      near.push({ gives, gets, dm, dt });
  };
  for (const give of mine)
    for (const get of theirs)
      tryOne([give], [get]);
  if (maxPlayers > 1) {
    const pick = (side, best, asked, n) => {
      const ranked = side.filter((p) => !p.il && best.has(p.id)).sort((a, b) => best.get(b.id) - best.get(a.id));
      const askedFirst = asked ? side.filter((p) => asked.has(p.id) && !p.il) : [];
      return [...askedFirst, ...ranked.filter((p) => !asked?.has(p.id)).slice(0, n)];
    };
    const G = subsets(pick(mine, bestGive, giveSet, PACKAGE_GIVES), maxPlayers), T = subsets(pick(theirs, bestGet, getSet, PACKAGE_GETS), maxPlayers);
    for (const gs of G)
      for (const ts of T)
        if (gs.length > 1 || ts.length > 1)
          tryOne(gs, ts);
  }
  found.sort((a, b) => b.dm - a.dm);
  const top = opts.top ?? 5;
  const nextOf = (gives, gets) => {
    const ids = new Set(gets.map((p) => p.id));
    return theirs.filter((p) => !ids.has(p.id)).concat(gives);
  };
  const full = (list) => list.map(({ gives, gets }) => ({
    give: gives[0],
    get: gets[0],
    gives,
    gets,
    mine: evaluateTrade(mine, gives, gets, env, opts.afterEnv ? opts.afterEnv(nextOf(gives, gets)) : env),
    theirs: evaluateTrade(theirs, gets, gives, tEnv)
  }));
  const gainOf = (o) => mineScore(o.mine.after) - mineScore(o.mine.before);
  const holds = (o) => gains(gainOf(o)) && fair(gainOf(o), o.theirs.delta);
  const kept = full(found.slice(0, top * 2)).filter(holds).sort((a, b) => gainOf(b) - gainOf(a));
  const offers = kept.slice(0, top);
  if (opts.stats) {
    const st = opts.stats;
    Object.assign(st, {
      pairs,
      slotBlocked,
      helpYou,
      tooSmall,
      minGain,
      helpBoth: found.filter((x) => x.dt >= minTheirs).length,
      costThem: found.filter((x) => x.dt < minTheirs).length,
      rescored: Math.min(found.length, top * 2),
      held: kept.length,
      nearMisses: []
    });
    if (opts.holdOut) {
      heldOut.sort((a, b) => b.dm - a.dm);
      const room = Math.min(3, top);
      const key = (x) => x.gets.map((p) => p.id).join("+");
      const best = heldOut.filter((x, i) => heldOut.findIndex((y) => key(y) === key(x)) === i).slice(0, room * 2);
      st.heldOut = full(best).filter((o) => holds(o) && o.theirs.delta >= minTheirs).sort((a, b) => gainOf(b) - gainOf(a)).slice(0, room);
    }
    if (opts.nearMiss !== undefined && offers.length < top) {
      near.sort((a, b) => b.dm - a.dm);
      const room = Math.min(3, top - offers.length);
      st.nearMisses = full(near.slice(0, room * 2)).filter((o) => gains(gainOf(o)) && !fair(gainOf(o), o.theirs.delta) && o.theirs.delta >= minTheirs - opts.nearMiss).sort((a, b) => gainOf(b) - gainOf(a)).slice(0, room);
    }
  }
  return offers;
}

// src/dropguard.ts
var DROP_MARGIN = 1.5;
var weeksAfter = (snapshot, periodEnd, seasonEnd) => seasonWeeks(snapshot, mondayOf(addDays(periodEnd, 1))).filter((w) => !seasonEnd || w.start <= seasonEnd).length;
function costsMoreThanItGains(c, gain, weeksLeft) {
  if (!c || weeksLeft <= 0)
    return false;
  const perWeek = c.delta_categories !== undefined ? -c.delta_categories : -c.week_win_points;
  return perWeek * weeksLeft > gain;
}
function dropCostText(c) {
  const sign = (x) => x > 0 ? "+" : "−";
  if (c.delta_categories !== undefined) {
    const x = c.delta_categories;
    return Math.abs(x) < 0.1 ? "" : `${sign(x)}${Math.abs(x).toFixed(1)} cat/wk rest of season`;
  }
  const x = c.week_win_points;
  return Math.abs(x) < 1 ? "" : `${sign(x)}${Math.round(Math.abs(x))}% win chance/wk rest of season`;
}
function costOn(roster, d, a, env) {
  if (!d || !a)
    return;
  const r = evaluateTrade(roster, [d], [a], env);
  const pts = Math.round((r.after.weekWin - r.before.weekWin) * 1000) / 10;
  const cats = r.after.each && r.before.each ? Math.round((r.after.each.score - r.before.each.score) * 100) / 100 : undefined;
  const c = { week_win_points: pts, ...cats !== undefined ? { delta_categories: cats } : {} };
  return { ...c, text: dropCostText(c) };
}
function dropGuard(env, roster, estimated, weeksLeft = 0) {
  const cache = new Map;
  return {
    weeks_left: weeksLeft,
    value: (id) => estimated.get(id)?.value,
    cost(dropId, addId) {
      const k = `${dropId}:${addId}`;
      if (cache.has(k))
        return cache.get(k);
      const out = costOn(roster, roster.find((x) => x.id === dropId), estimated.get(addId), env);
      cache.set(k, out);
      return out;
    },
    costAfter(dropId, addId, outId) {
      const k = `${dropId}:${addId}:${outId}`;
      if (cache.has(k))
        return cache.get(k);
      const d = estimated.get(dropId);
      const out = d ? costOn([...roster.filter((x) => x.id !== outId), d], d, estimated.get(addId), env) : undefined;
      cache.set(k, out);
      return out;
    }
  };
}
var afterMatchup = (snapshot, periodEnd) => ({ ...snapshot, generated_at: `${addDays(periodEnd, 1)}T12:00:00Z` });
var DROP_COST_WEEKS = 2000;

// src/daily.ts
var BACKUPS = 3;
var VOLUME_TOLERANCE = { points: 0.01, categories: 0.05 };
var WEEKDAYS4 = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
var MONTHS6 = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
var dayName = (d) => {
  const t = new Date(d + "T00:00:00Z");
  return `${WEEKDAYS4[t.getUTCDay()]} ${MONTHS6[t.getUTCMonth()]} ${t.getUTCDate()}`;
};
function moveTiming(drop, start, firstAdd, playStart, nextDay, asOf, from = playStart, swap = false) {
  const by = nextDay ? addDays(start, -1) : start;
  const kept = drop ? [...drop.dates].filter(([x, w]) => w > 0 && x >= from && x >= playStart && x < start).map(([x]) => x).sort() : [];
  const lastPlayed = drop ? [...drop.dates].filter(([x, w]) => w > 0 && x >= from && x >= firstAdd && x <= by).map(([x]) => x).sort().pop() : undefined;
  const after = nextDay ? lastPlayed : kept[kept.length - 1];
  const today = by <= firstAdd;
  const when = (x) => x === asOf ? "tonight's games" : `${dayName(x)}'s games`;
  const n = swap ? 0 : kept.length;
  const text = today ? "Do today" : after ? `Do after ${when(after)}` : `Do by ${dayName(by)}`;
  return { by, ...after && !today ? { after } : {}, today, games_kept: n, text };
}
var categoryChance = (o) => o.categories ? Object.values(o.categories).reduce((t, x) => t + x, 0) : 0;
var scoreOf = (o) => o.each?.score ?? o.win + (o.expected ? 0 : categoryChance(o) * 0.000001);
function likelyFinal(o) {
  const r1 = (x) => Math.round(x * 10) / 10;
  if (o.expected)
    return { expected_points: { you: r1(o.expected.you), opponent: r1(o.expected.opponent), margin: r1(o.expected.you - o.expected.opponent) } };
  if (!o.distribution || o.distribution.length === 0)
    return {};
  const pct = o.distribution.map((x) => Math.round(x * 100));
  const total = o.distribution.length - 1;
  const k = o.distribution.reduce((best, x, i) => x > o.distribution[best] ? i : best, 0);
  return { categories: { most_likely: `${k}-${total - k}`, categories_won: k, categories_total: total, most_likely_pct: pct[k], distribution_pct: pct } };
}
function runDaily(input, snapshot, m, a) {
  const d = m.daily;
  const notes = [];
  if (input.league.lineup_lock === "weekly")
    throw new Error("this league locks lineups weekly (league.lineup_lock): nothing can be changed after the week starts, so there is no daily lineup to model. Ask for next week's lineup instead.");
  if (!snapshot.schedule?.days)
    throw new Error("matchup.daily needs the day-by-day NBA schedule: pass it as `schedule_days` (skills/matchup/scripts/season-days.mjs prints it) or use a data file that has `schedule.days`.");
  const weekEnd = a.weekEnd ?? addDays(a.weekStart, 6);
  const from = d.from ?? (a.hasBanked ? a.asOf : a.weekStart);
  const days = [];
  for (let x = from < a.weekStart ? a.weekStart : from;x <= weekEnd; x = addDays(x, 1))
    days.push(x);
  if (days.length === 0)
    throw new Error(`matchup.daily.from (${from}) is after the week ends (${weekEnd})`);
  const leftOnly = (team, games) => {
    if (!a.gamesLeft)
      return games;
    const ahead = games.filter((g) => g.date >= days[0]).map((g) => g.date).sort();
    const gone = new Set(ahead.slice(0, Math.max(0, ahead.length - a.gamesLeft(team))));
    return gone.size === 0 ? games : games.filter((g) => !gone.has(g.date));
  };
  const toRow = (r, all = false) => {
    const w = gameWeights(snapshot, r.entry.team, a.weekStart, a.gamesFor(r.entry.team), r.av, weekEnd);
    return { entry: r.entry, positions: r.positions, dates: new Map((all ? w.games : leftOnly(r.entry.team, w.games)).map((g) => [g.date, g.w])), active: r.active };
  };
  const base = a.me.rows.map((r) => toRow(r));
  const baseAll = a.gamesLeft ? a.me.rows.map((r) => toRow(r, true)) : base;
  const byName = (n) => {
    const h = resolvePlayer(n, snapshot.players);
    if (h.status !== "matched")
      throw new Error(`daily: "${n}" ${h.status === "ambiguous" ? "could be more than one player" : "was not found"}`);
    return h.player.id;
  };
  const idsOf = (list) => new Map((list ?? []).map((x) => [byName(x.name), new Set(x.days ?? days)]));
  const starts = idsOf(d.start), benches = idsOf(d.bench);
  for (const x of [...starts.values(), ...benches.values()])
    for (const day of x)
      if (day < days[0] || day > weekEnd)
        throw new Error(`daily: ${day} is outside the days left (${days[0]} to ${weekEnd})`);
  const BIG = 1e6;
  const setOf = (list) => new Map((list ?? []).map((x) => {
    if (x.date < a.weekStart || x.date > weekEnd)
      throw new Error(`daily: set lineup for ${x.date} is outside the week (${a.weekStart} to ${weekEnd})`);
    return [x.date, new Set(x.starters.map(byName))];
  }));
  const mySet = setOf(d.set_lineup), oppSet = setOf(d.opponent_set_lineup);
  const rosterIds = new Set(a.me.rows.map((r) => r.entry.id));
  const pickDay = (rows, day, mine = true) => {
    const set = (mine ? mySet : oppSet).get(day);
    const inSet = (r) => Boolean(set?.has(r.entry.id));
    const avail = rows.filter((r) => r.active && (!set || inSet(r) || mine && !rosterIds.has(r.entry.id)) && !(mine && benches.get(r.entry.id)?.has(day))).map((r) => ({ r, value: r.entry.value + (mine && starts.get(r.entry.id)?.has(day) ? BIG : 0) + (set && inSet(r) ? BIG : 0), positions: r.positions, games: r.dates.get(day) ?? 0 }));
    return fieldDay(avail, a.lineupSlots, (p) => p.games);
  };
  const dayLineups = (rows, mine = true) => {
    let tot = a.engine.empty(), games = 0;
    for (const day of days) {
      const picks = pickDay(rows, day, mine);
      tot = a.engine.plus(tot, a.engine.dayTotals(picks.map((p) => ({ entry: p.player.r.entry, weight: p.player.r.dates.get(day), positions: p.player.r.positions, name: p.player.r.entry.name }))));
      games += picks.reduce((s, p) => s + p.player.r.dates.get(day), 0);
    }
    return { tot, games };
  };
  const orows = a.opp ? a.opp.rows.map((r) => toRow(r)) : undefined;
  const orowsAll = a.opp && a.gamesLeft ? a.opp.rows.map((r) => toRow(r, true)) : orows;
  const oppFielded = () => {
    if (!orows)
      return;
    const od = dayLineups(orows, false);
    let g = 0;
    for (let x = a.weekStart;x <= weekEnd; x = addDays(x, 1))
      g += pickDay(orowsAll, x, false).reduce((u, p) => u + p.player.r.dates.get(x), 0);
    return { remaining: od.tot, share: g > 0 ? Math.min(1, od.games / g) : 1 };
  };
  const oppDay = oppFielded();
  const evaluate = (rows, weeks, fullGames, opponent = oppDay) => {
    const { tot, games } = dayLineups(rows);
    const share = fullGames > 0 ? Math.min(1, games / fullGames) : 1;
    const outcome = a.engine.outcome(tot, share, weeks, opponent ?? undefined);
    return { win: outcome.win, outcome, share, games };
  };
  const fullGamesOf = () => {
    let g = 0;
    for (let x = a.weekStart;x <= weekEnd; x = addDays(x, 1))
      g += pickDay(baseAll, x).reduce((s, p) => s + p.player.r.dates.get(x), 0);
    return g;
  };
  const fullGames = fullGamesOf();
  const baseEval = evaluate(base, a.weeks, fullGames);
  const lineup_by_day = days.map((date) => {
    const picks = pickDay(base, date);
    const in_ = new Set(picks.map((p) => p.player.r));
    return {
      date,
      starters: picks.map((p) => ({ name: p.player.r.entry.name, ...p.slot ? { slot: p.slot } : {} })),
      bench_with_game: base.filter((r) => r.active && (r.dates.get(date) ?? 0) > 0 && !in_.has(r)).map((r) => r.entry.name)
    };
  });
  const out = {
    from: days[0],
    days,
    label: "week win chance with daily lineups",
    baseline_week_win_pct: Math.round(baseEval.win * 100),
    likely_final: {},
    share_left: Math.round(baseEval.share * 100) / 100,
    rough: baseEval.share < 1 / 3,
    lineup_by_day,
    notes,
    compare_with_weekly: undefined,
    games_by_day: [],
    lineup_grid: undefined,
    inputs: undefined
  };
  if (out.rough)
    notes.push("Late in the week: rougher.");
  if (starts.size > 0 || benches.size > 0) {
    const savedS = new Map(starts), savedB = new Map(benches);
    starts.clear();
    benches.clear();
    const plain = evaluate(base, a.weeks, fullGames).win;
    for (const [k, v] of savedS)
      starts.set(k, v);
    for (const [k, v] of savedB)
      benches.set(k, v);
    out.changes = [{ label: "your starts and benches", week_win_pct: Math.round(baseEval.win * 100), delta_points: Math.round((baseEval.win - plain) * 1000) / 10 }];
    out.baseline_week_win_pct = Math.round(plain * 100);
    notes.push("baseline_week_win_pct is the best lineup each day with no forced starts or benches; the change shown is what your starts and benches do to it.");
  }
  {
    const savedS = new Map(starts), savedB = new Map(benches);
    starts.clear();
    benches.clear();
    const gamesIn = (rs) => rs.reduce((t, r) => t + days.reduce((u, x) => u + (r.dates.get(x) ?? 0), 0), 0);
    const round1 = (x) => Math.round(x * 10) / 10;
    const games = (chosen, rows, mine = true) => {
      const ids = new Set(chosen.map((c) => c.entry.id));
      const weekly = chosen.some((c) => c.counted) ? dayLineups(rows.filter((r) => ids.has(r.entry.id)), mine).games : gamesIn(chosen.map((c) => rows.find((r) => r.entry.id === c.entry.id)).filter((r) => r.active));
      const daily = dayLineups(rows, mine).games;
      return { weekly_lineup: round1(weekly), daily_lineup: round1(daily), from_bench: round1(daily - weekly) };
    };
    const plainEval = evaluate(base, a.weeks, fullGames), plain = plainEval.win;
    out.likely_final = likelyFinal(plainEval.outcome);
    if (plainEval.outcome.each)
      out.each_category = eachOut(plainEval.outcome.each, plainEval.outcome.ties ?? {}, Object.keys(plainEval.outcome.categories ?? {}));
    if (plainEval.outcome.categories && !plainEval.outcome.expected) {
      out.categories_pct = Object.fromEntries(Object.entries(plainEval.outcome.categories).map(([k, v]) => [k, Math.round(v * 100)]));
      if (plainEval.outcome.ties)
        out.categories_tie_pct = Object.fromEntries(Object.entries(plainEval.outcome.ties).map(([k, v]) => [k, Math.round(v * 100)]));
    }
    const savedMy = new Map(mySet), savedOpp = new Map(oppSet);
    mySet.clear();
    oppSet.clear();
    const held = (chosen, rows, rowsAll, mine) => {
      const ids = new Set(chosen.map((c) => c.entry.id));
      const { tot, games: g } = dayLineups(rows.filter((r) => ids.has(r.entry.id)), mine);
      const own = rowsAll.filter((r) => ids.has(r.entry.id));
      let full = 0;
      for (let x = a.weekStart;x <= weekEnd; x = addDays(x, 1))
        full += pickDay(own, x, mine).reduce((u, p) => u + p.player.r.dates.get(x), 0);
      return { remaining: tot, share: full > 0 ? Math.min(1, g / full) : 1 };
    };
    const mine = held(a.me.chosen, base, baseAll, true);
    const theirs = a.opp && orows ? held(a.opp.chosen, orows, orowsAll, false) : undefined;
    const weeklyLineups = a.engine.outcome(mine.remaining, mine.share, a.weeks, theirs).win;
    for (const [k, v] of savedMy)
      mySet.set(k, v);
    for (const [k, v] of savedOpp)
      oppSet.set(k, v);
    const yourBench = theirs ? evaluate(base, a.weeks, fullGames, theirs).win : plain;
    const r1p = (x) => Math.round(x * 1000) / 10;
    const cmp = {
      weekly_week_win_pct: Math.round(a.weeklyWin * 100),
      daily_week_win_pct: Math.round(plain * 100),
      your_games: games(a.me.chosen, base),
      weekly_lineups_week_win_pct: Math.round(weeklyLineups * 100),
      consistent: Math.abs(weeklyLineups - a.weeklyWin) * 100 <= CONSISTENCY_POINTS,
      gap_points: { weekly_lineups: r1p(weeklyLineups - a.weeklyWin), your_bench: r1p(yourBench - weeklyLineups), ...theirs ? { opponent_bench: r1p(plain - yourBench) } : {} }
    };
    if (a.opp && orows) {
      const og = games(a.opp.chosen, orows, false);
      cmp.opponent_games = og;
      cmp.you_only_daily_week_win_pct = Math.round(evaluate(base, a.weeks, fullGames, null).win * 100);
    }
    if (!cmp.consistent)
      notes.push(`WARNING: with both sides held to the weekly model's lineups the daily simulation gives ${cmp.weekly_lineups_week_win_pct}%, not the weekly ${cmp.weekly_week_win_pct}%: part of the gap is not explained by bench games. Check the games left and the live score (see inputs).`);
    out.inputs = {
      as_of: a.asOf,
      from: days[0],
      games_left: { you: round1(dayLineups(base).games), ...orows ? { opponent: round1(dayLineups(orows, false).games) } : {}, source: a.gamesLeft ? "so_far.games_left" : "schedule" },
      ...a.live ? { live_score: { you: liveOf(a.live.you), opponent: liveOf(a.live.opponent) } } : {}
    };
    const all = [];
    for (let x = a.weekStart;x <= weekEnd; x = addDays(x, 1))
      all.push(x);
    out.games_by_day = all.map((date) => ({ date, you: pickDay(base, date).length, ...orows ? { opponent: pickDay(orows, date, false).length } : {} }));
    const picksByDay = days.map((date) => new Map(pickDay(base, date).map((p) => [p.player.r, p.slot])));
    out.lineup_grid = {
      dates: days,
      players: base.map((r) => ({
        name: r.entry.name,
        cells: days.map((date, i) => {
          const picked = picksByDay[i];
          const w = r.dates.get(date);
          const state = picked.has(r) ? "counted" : w === undefined ? "no_game" : !r.active || w === 0 ? "out" : "not_counted";
          const slot = picked.get(r);
          return { state, ...slot ? { slot } : {}, ...mySet.get(date)?.has(r.entry.id) ? { in_set_lineup: true } : {} };
        })
      }))
    };
    for (const [k, v] of savedS)
      starts.set(k, v);
    for (const [k, v] of savedB)
      benches.set(k, v);
    out.compare_with_weekly = cmp;
    if (a.me.chosen.some((c) => c.counted))
      notes.push(`The weekly matchup number and the week win chance with daily lineups both field the best lineup every day (a player with no game that day never holds a counted slot). ${a.opp ? "Both rosters are fielded day by day. " : "No opponent roster was given: the typical opponents are fielded day by day too (positions ignored for them). "}See compare_with_weekly.`);
    else
      notes.push(`The weekly matchup number counts each lineup player's games all week; the week win chance with daily lineups fields the best lineup every day, so bench players start on days when starters have no game (you: ${cmp.your_games.from_bench >= 0 ? "+" : ""}${cmp.your_games.from_bench} games${cmp.opponent_games ? `, opponent: ${cmp.opponent_games.from_bench >= 0 ? "+" : ""}${cmp.opponent_games.from_bench} games` : ""}). ${a.opp ? "Both rosters are fielded day by day. " : "No opponent roster was given: the typical opponents are fielded day by day too (positions ignored for them). "}See compare_with_weekly.`);
  }
  if (mySet.size > 0 || oppSet.size > 0) {
    const savedS = new Map(starts), savedB = new Map(benches), savedMy = new Map(mySet), savedOpp = new Map(oppSet);
    starts.clear();
    benches.clear();
    const winWith = (keepMine, keepOpp) => {
      mySet.clear();
      oppSet.clear();
      if (keepMine)
        for (const [k, v] of savedMy)
          mySet.set(k, v);
      if (keepOpp)
        for (const [k, v] of savedOpp)
          oppSet.set(k, v);
      return evaluate(base, a.weeks, fullGamesOf(), oppFielded()).outcome;
    };
    const asSetO = winWith(true, true), yourBestO = winWith(false, true), bestO = winWith(false, false);
    const asSet = asSetO.win, yourBest = yourBestO.win, best = bestO.win;
    const round1 = (x) => Math.round(x * 10) / 10;
    const missed = [];
    const sideGames = (rows, set, side) => {
      let asSetG = 0, bestG = 0;
      for (const date of days) {
        mySet.clear();
        oppSet.clear();
        const bestPicks = pickDay(rows, date, side === "you");
        const bg = bestPicks.reduce((u, p) => u + p.player.r.dates.get(date), 0);
        const chosen = set.get(date);
        (side === "you" ? mySet : oppSet).clear();
        if (chosen)
          (side === "you" ? mySet : oppSet).set(date, chosen);
        const setPicks = pickDay(rows, date, side === "you");
        const sg = setPicks.reduce((u, p) => u + p.player.r.dates.get(date), 0);
        asSetG += sg;
        bestG += bg;
        if (chosen && bg > sg + 0.000000001) {
          const plays = (r) => (r.dates.get(date) ?? 0) > 0;
          const inSet = new Set(setPicks.map((p) => p.player.r));
          missed.push({
            side,
            date,
            starters_with_no_game: rows.filter((r) => chosen.has(r.entry.id) && !plays(r)).map((r) => r.entry.name),
            benched_with_game: bestPicks.map((p) => p.player.r).filter((r) => !inSet.has(r) && !chosen.has(r.entry.id)).map((r) => r.entry.name),
            games_lost: round1(bg - sg)
          });
        }
      }
      return { games_as_set: round1(asSetG), games_best: round1(bestG) };
    };
    const v = {
      as_set_week_win_pct: Math.round(asSet * 100),
      your_best_week_win_pct: Math.round(yourBest * 100),
      best_week_win_pct: Math.round(best * 100),
      ...asSetO.each && yourBestO.each && bestO.each ? { as_set_expected_categories: r2(asSetO.each.score), your_best_expected_categories: r2(yourBestO.each.score), best_expected_categories: r2(bestO.each.score) } : {},
      you: sideGames(base, savedMy, "you"),
      missed
    };
    if (orows)
      v.opponent = sideGames(orows, savedOpp, "opponent");
    mySet.clear();
    oppSet.clear();
    for (const [k, v2] of savedMy)
      mySet.set(k, v2);
    for (const [k, v2] of savedOpp)
      oppSet.set(k, v2);
    for (const [k, v2] of savedS)
      starts.set(k, v2);
    for (const [k, v2] of savedB)
      benches.set(k, v2);
    out.set_vs_best = v;
    if (oppSet.size > 0 && !orows)
      notes.push("opponent_set_lineup was given without the opponent's roster (matchup.opponent), so it is not used.");
    const headline = v.as_set_expected_categories !== undefined ? `Lineups as set on the site: ${v.as_set_expected_categories} expected categories won; with your best lineup each day ${v.your_best_expected_categories}; with both sides at their best each day ${v.best_expected_categories}.` : `Lineups as set on the site: ${v.as_set_week_win_pct}% to win the week; with your best lineup each day ${v.your_best_week_win_pct}%; with both sides at their best each day ${v.best_week_win_pct}%.`;
    notes.push(`${headline} ${missed.length > 0 ? `${missed.length} day(s) have a starter slot left to a player with no game while a benched player has one: see set_vs_best.missed.` : "No day has a starter slot left to a player with no game while a benched player has one."} This is a measurement only: the lineup is not changed.`);
  }
  if (d.stream) {
    const s = d.stream;
    const avail = resolveAvailability(input.availability, snapshot.players);
    for (const n of avail.notes)
      notes.push(n);
    const refOutcome = starts.size === 0 && benches.size === 0 ? baseEval.outcome : evaluate(base, a.weeks, fullGames).outcome;
    const ref = refOutcome.win, refScore = scoreOf(refOutcome);
    const firstAdd = a.asOf > days[0] ? a.asOf : days[0];
    const effective = s.adds_effective ?? input.league.adds_effective ?? "same_day";
    if (effective !== "same_day" && effective !== "next_day")
      throw new Error('adds_effective must be "same_day" or "next_day"');
    const nextDay = effective === "next_day";
    const playStart = nextDay ? addDays(firstAdd, 1) : firstAdd;
    const keepUntil = (r, start) => ({ ...r, dates: new Map([...r.dates].filter(([x]) => x < start)) });
    let candidates = s.candidates;
    let poolInfo;
    if (s.candidate_lists) {
      const open = new Set(days.filter((x) => x >= playStart && pickDay(base, x).length < slotCount(a.lineupSlots)));
      const gamesOf = (c) => {
        const h = resolvePlayer(c.name, snapshot.players);
        const e = h.status === "matched" ? a.estimated.get(h.player.id) : undefined;
        if (!e)
          return;
        const g = leftOnly(e.team, gameWeights(snapshot, e.team, a.weekStart, a.gamesFor(e.team), undefined, weekEnd).games).filter((x) => x.date >= playStart);
        return g.length === 0 ? 0 : g.filter((x) => open.has(x.date)).length + g.length / 100;
      };
      const built = buildPool(s.candidate_lists, { targets: parseTargets(s.targets, input.league.categories ? parseCategories(input.league.categories) : [...CATEGORIES]) ?? [], exclude: avail.excludeKeys, games: gamesOf });
      candidates = built.candidates;
      poolInfo = built.info;
    }
    if (!Array.isArray(candidates) || candidates.length === 0)
      throw new Error("daily.stream.candidates (or candidate_lists) must list at least one available player");
    const withAdd = (drop, add, on = base) => (nextDay ? on.map((r) => r === drop ? keepUntil(r, playStart) : r) : on.filter((r) => r !== drop)).concat(add);
    const timed = (drop, add, on = base) => {
      const now = withAdd(drop, add, on);
      const games = [...add.dates.keys()].sort();
      const start = games.find((x) => pickDay(now, x).some((p) => p.player.r === add)) ?? games[0];
      const t = moveTiming(drop, start, firstAdd, playStart, nextDay, a.asOf);
      if (start === playStart)
        return { rows: now, add, timing: t };
      const late = { ...add, dates: new Map([...add.dates].filter(([x]) => x >= start)) };
      return { rows: on.map((r) => r === drop ? keepUntil(r, start) : r).concat(late), add: late, timing: t, now };
    };
    const quick = Math.min(a.weeks, 2500);
    const keepIds = new Set((s.keep ?? []).map(byName));
    const onlyIds = s.droppable ? new Set(s.droppable.map(byName)) : undefined;
    let g;
    const guard = () => g ??= a.guard?.();
    const outRest = (r) => ![...r.dates].some(([x, w]) => w > 0 && x >= playStart);
    const ilRoom = a.il ? a.il.slots - a.il.used : 0;
    const ilOut = (r) => Boolean(a.il?.eligible.has(r.entry.id)) && outRest(r);
    const allowed = (d, c) => {
      if (keepIds.has(d.entry.id))
        return false;
      if (onlyIds)
        return onlyIds.has(d.entry.id);
      const vd = guard()?.value(d.entry.id), vc = guard()?.value(c.id);
      return vd === undefined || vc === undefined || vd <= vc + DROP_MARGIN;
    };
    const drops = [
      ...ilRoom > 0 ? base.filter((r) => r.active && ilOut(r)).map((r) => ({ row: null, il: r })) : [],
      ...base.filter((r) => r.active).map((r) => ({ row: r })),
      ...s.open_spot ? [{ row: null }] : []
    ];
    const everAllowed = new Set;
    const seasonBlocked = new Set;
    let bestAny = null;
    const options = [];
    const found = [];
    const pool = [];
    let simulated = 0;
    const noGameNames = [...poolInfo?.no_games ?? []];
    const doubtfulSkipped = new Set(poolInfo?.doubtful ?? []);
    const riskOf = new Map;
    for (const c of candidates) {
      if (taggedDoubtful(c.injury)) {
        doubtfulSkipped.add(c.name);
        continue;
      }
      const h = resolvePlayer(c.name, snapshot.players);
      if (h.status !== "matched") {
        notes.push(`WARNING: streaming candidate "${c.name}" ${h.status === "ambiguous" ? "could be more than one player" : "was not found"}; skipped.`);
        continue;
      }
      if (c.injury && taggedQuestionable(c.injury))
        riskOf.set(h.player.id, questionableRisk(h.player.name, c.injury));
      if (avail.exclude.has(h.player.id))
        continue;
      const e0 = a.estimated.get(h.player.id);
      if (!e0 || base.some((r) => r.entry.id === e0.id))
        continue;
      const e = avail.doubtful.has(e0.id) ? scaleEntry(e0, DOUBTFUL_SHARE) : e0;
      const w = leftOnly(e.team, gameWeights(snapshot, e.team, a.weekStart, a.gamesFor(e.team), undefined, weekEnd).games);
      const row = { entry: e, positions: parsePositions(c.positions), dates: new Map(w.filter((g) => g.date >= playStart).map((g) => [g.date, 1])), active: true };
      const own = typeof c.pct_rostered === "number" || typeof c.pct_change === "number" ? { ...typeof c.pct_rostered === "number" ? { pct_rostered: c.pct_rostered } : {}, ...typeof c.pct_change === "number" ? { pct_change: c.pct_change } : {} } : undefined;
      pool.push({ entry: e, positions: row.positions, games: w.map((g) => g.date), ...own ? { ownership: own } : {}, ...riskOf.has(e.id) ? { risk: riskOf.get(e.id) } : {} });
      if (row.dates.size === 0) {
        noGameNames.push(e.name);
        continue;
      }
      simulated++;
      for (const d of drops) {
        const ok = d.row === null || allowed(d.row, e);
        if (d.row && ok)
          everAllowed.add(d.row.entry.id);
        const m = timed(d.row, row);
        const score = scoreOf(evaluate(m.rows, quick, fullGames).outcome);
        if (!bestAny || score > bestAny.score)
          bestAny = { drop: d.row, score };
        if (!ok)
          continue;
        options.push({ c: m.add, drop: d.row, ...d.il ? { il: d.il } : {}, score, m });
      }
    }
    {
      const unit = refOutcome.each ? 1 : 100;
      const chosen = new Set;
      const want = s.top ?? 5;
      for (const o of [...options].sort((x, y) => y.score - x.score)) {
        if (found.length >= want)
          break;
        if (chosen.has(o.c.entry.id))
          continue;
        if (o.drop && !onlyIds && costsMoreThanItGains(guard()?.cost(o.drop.entry.id, o.c.entry.id), (o.score - refScore) * unit, guard()?.weeks_left ?? 0)) {
          seasonBlocked.add(o.drop.entry.name);
          continue;
        }
        chosen.add(o.c.entry.id);
        found.push(o);
      }
    }
    const top = found.slice(0, s.top ?? 5).map((f) => {
      const rows = f.m.rows;
      const o = evaluate(rows, a.weeks, fullGames).outcome;
      const t = f.m.timing;
      const today = f.m.now && t.games_kept > 0 ? evaluate(f.m.now, a.weeks, fullGames).outcome : undefined;
      const timing = today ? { ...t, if_today: { week_win_pct: Math.round(Math.min(today.win, o.win) * 100), delta_points: Math.min(0, Math.round((today.win - o.win) * 1000) / 10), ...today.each && o.each ? { delta_categories: Math.min(0, r2(today.each.score - o.each.score)) } : {} } } : t;
      const cost = f.drop ? guard()?.cost(f.drop.entry.id, f.c.entry.id) : undefined;
      const info = { ...f.il ? { il: f.il.entry.name } : {}, ...cost ? { drop_cost: cost } : {} };
      const days_played = [...f.c.dates.keys()].sort();
      const counted_days = days_played.filter((x) => pickDay(rows, x).some((q) => q.player.r === f.c));
      return { add: f.c.entry.name, drop: f.drop ? f.drop.entry.name : null, days_played, counted_days, full_days: days_played.filter((x) => !counted_days.includes(x)), win: o.win, score: scoreOf(o), outcome: o, f, rows, timing, info };
    }).sort((x, y) => y.score - x.score);
    const dropOptions = (() => {
      const t = top[0];
      if (!t)
        return;
      const unit = refOutcome.each ? 1 : 100;
      const list = options.filter((o) => o.c.entry.id === t.f.c.entry.id).sort((x, y) => y.score - x.score).slice(0, DROP_OPTIONS);
      if (list.length < 2)
        return;
      return list.map((o) => {
        const oc = o === t.f ? t.outcome : evaluate(o.m.rows, a.weeks, fullGames).outcome;
        const cost = o.drop ? guard()?.cost(o.drop.entry.id, o.c.entry.id) : undefined;
        const blocked = Boolean(o.drop && !onlyIds && costsMoreThanItGains(cost, (scoreOf(oc) - refScore) * unit, guard()?.weeks_left ?? 0));
        const eff = effectOf(oc, refOutcome);
        return {
          drop: o.drop ? o.drop.entry.name : null,
          ...o.il ? { il: o.il.entry.name } : {},
          delta_points: Math.round((oc.win - ref) * 1000) / 10,
          ...oc.each && refOutcome.each ? { delta_categories: r2(oc.each.score - refOutcome.each.score) } : {},
          ...eff.expected_points_delta !== undefined ? { expected_points_delta: eff.expected_points_delta } : {},
          ...cost ? { drop_cost: cost } : {},
          ...blocked ? { season_cost_blocked: true } : {}
        };
      });
    })();
    const live = a.categoryStatus?.filter((x) => x.status !== "decided").map((x) => x.category);
    const pickInfo = (e, daysPlayed) => ({
      ...e.basis?.role_change ? { role_change: e.basis.role_change } : {},
      ...live?.length ? { expected: expectedOver(e.averages, daysPlayed.length, live) } : {}
    });
    out.streaming = {
      ...s.adds_left !== undefined ? { adds_left: s.adds_left } : {},
      add_date: firstAdd,
      baseline_week_win_pct: Math.round(ref * 100),
      ...refOutcome.each ? { baseline_expected_categories: r2(refScore) } : {},
      moves: top.map((f) => ({
        add: f.add,
        drop: f.drop,
        days_played: f.days_played,
        counted_days: f.counted_days,
        full_days: f.full_days,
        week_win_pct: Math.round(f.win * 100),
        delta_points: Math.round((f.win - ref) * 1000) / 10,
        addable: s.adds_left === undefined || s.adds_left > 0,
        ...effectOf(f.outcome, refOutcome),
        ...pickInfo(f.f.c.entry, f.days_played),
        timing: f.timing,
        ...f.info,
        ...riskOf.has(f.f.c.entry.id) ? { risk: riskOf.get(f.f.c.entry.id) } : {},
        ...f.days_played.length ? { next_game: f.days_played[0] } : {},
        ...f.f.drop ? { drop_games_left: [...f.f.drop.dates].filter(([x, w]) => w > 0 && x >= firstAdd && x <= weekEnd).map(([x]) => x).sort() } : {}
      })),
      schedule_check: { from: playStart, to: weekEnd, checked: simulated + noGameNames.length, with_games: simulated, no_games: noGameNames },
      ...doubtfulSkipped.size ? { doubtful_skipped: [...doubtfulSkipped] } : {},
      ...poolInfo ? { pool: { ...poolInfo, simulated } } : {},
      ...dropOptions ? { drop_options: dropOptions } : {}
    };
    if (doubtfulSkipped.size)
      notes.push(doubtfulSkipNote([...doubtfulSkipped]));
    {
      const worst = bestAny;
      if (found.length === 0 && simulated > 0 && !s.open_spot && worst && worst.score > refScore)
        out.streaming.no_drop = true;
      if (a.il?.known && ilRoom <= 0 && worst?.drop && ilOut(worst.drop) && worst.score > refScore)
        out.streaming.il_full = `IL full (${a.il.used} of ${a.il.slots}): move one back or drop a bench player.`;
      const never = base.filter((r) => r.active && !everAllowed.has(r.entry.id)).map((r) => r.entry.name);
      if (simulated > 0 && never.length)
        out.streaming.never_dropped = never;
      if (seasonBlocked.size)
        out.streaming.season_cost_blocked = [...seasonBlocked];
    }
    {
      const helps = top.some((f) => f.score > refScore);
      if (!helps || s.adds_left === 0) {
        const n = simulated + noGameNames.length;
        const span = playStart === weekEnd ? `on ${dayName(playStart)}` : `from ${dayName(playStart)} to ${dayName(weekEnd)}`;
        const measure = refOutcome.each ? "expected categories won" : "week win chance";
        const players = (k) => `${k} available player${k === 1 ? "" : "s"}`;
        const full = top.length > 0 && top.every((f) => f.counted_days.length === 0);
        const nm = s.adds_left === 0 ? { reason: "no_adds", text: "You have no adds left this week, so no pickup can be made this matchup." } : out.streaming.no_drop ? { reason: "no_drop", text: "No drop is worth it." } : n === 0 ? { reason: "no_candidates", text: "No available player could be checked: every candidate given is on a roster, ruled out or not found." } : simulated === 0 ? { reason: "no_games", text: `None of the ${players(n)} checked ${n === 1 ? "has" : "have"} a game ${span}, the days an add made ${firstAdd === a.asOf ? "today" : `on ${dayName(firstAdd)}`} can play.` } : { reason: "no_gain", text: `${simulated === n ? n === 1 ? "The 1 available player checked has" : `All ${players(n)} checked have` : `${simulated} of the ${players(n)} checked ${simulated === 1 ? "has" : "have"}`} a game ${span}, but none raises your ${measure}${full ? ": your lineup is already full on the days they play" : ""}. The closest options are listed.` };
        if (s.adds_left !== undefined && s.adds_left > 0)
          nm.adds_note = "Adds left this week do not carry over to next week.";
        out.streaming.no_move = nm;
      }
    }
    if (s.moves_only)
      return out;
    const acquired = new Map;
    for (const x of s.acquired ?? []) {
      if (typeof x?.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(x.date))
        throw new Error("daily.stream.acquired needs {name, date} with date as YYYY-MM-DD");
      const r = base.find((b) => b.entry.id === byName(x.name));
      if (r)
        acquired.set(r.entry.name, x.date);
    }
    const planArgs = {
      ref,
      refScore,
      refOutcome,
      top: top[0],
      addsLeft: s.adds_left,
      effective,
      firstAdd,
      playStart,
      weekStart: a.weekStart,
      weekEnd,
      days,
      pool,
      quick,
      weeks: a.weeks,
      asOf: a.asOf,
      ...acquired.size ? { acquired } : {},
      base,
      dropInfo: (add) => {
        const t = top[0];
        if (add === t.f.c)
          return t.info;
        const cost = t.f.drop ? guard()?.cost(t.f.drop.entry.id, add.entry.id) : undefined;
        return { ...t.info.il ? { il: t.info.il } : {}, ...cost ? { drop_cost: cost } : {} };
      },
      laterCost: (dropped, add) => guard()?.costAfter(dropped.entry.id, add.entry.id, top[0].f.drop?.entry.id ?? null),
      seasonCheck: onlyIds ? undefined : { weeksLeft: guard()?.weeks_left ?? 0, unit: refOutcome.each ? 1 : 100 },
      evaluate: (rows, n) => evaluate(rows, n, fullGames).outcome,
      pickDay: (rows, date) => pickDay(rows, date).map((p) => p.player.r)
    };
    let mainCap;
    out.stream_plan = streamPlan({ ...planArgs, capture: (c) => {
      mainCap = c;
    } });
    const mainPlan = out.stream_plan;
    if (mainCap && mainPlan.steps.length > 0 && (s.adds_left === undefined || s.adds_left >= 2)) {
      const gamesIn = (rows) => days.reduce((t, x) => t + pickDay(rows, x).length, 0);
      const noGames = gamesIn(base);
      const mv = (spot, steps) => steps.map((x) => ({ spot, date: x.date, add: x.add, drop: x.drop, days_played: x.days_played }));
      const opt = (spots, used, win, o, rows, moves) => {
        const g = gamesIn(rows);
        return { spots, adds_used: used, week_win_pct: Math.round(win * 100), ...o?.each ? { expected_categories: r2(o.each.score) } : {}, games: g, games_added: Math.round((g - noGames) * 10) / 10, moves };
      };
      const options = [
        opt(0, 0, ref, refOutcome, base, []),
        opt(1, mainPlan.steps.length, mainCap.outcome.win, mainCap.outcome, mainCap.rows, mv(1, mainPlan.steps))
      ];
      const half = s.adds_left === undefined ? undefined : Math.ceil(s.adds_left / 2);
      let first;
      if (half === undefined || mainPlan.steps.length <= half && !mainPlan.steps.some((x) => x.for_games))
        first = { ...mainCap, plan: mainPlan };
      else {
        let cap;
        const pl = streamPlan({ ...planArgs, maxSteps: half, extras: false, capture: (c) => {
          cap = c;
        } });
        if (cap && pl.steps.length > 0)
          first = { ...cap, plan: pl };
      }
      if (first) {
        const idOf = (n) => pool.find((q) => q.entry.name === n)?.entry.id;
        const used1 = new Set(first.plan.steps.map((x) => idOf(x.add)));
        const baseIds = new Set(base.map((r) => r.entry.id));
        const firstDrop = first.plan.steps[0].drop;
        const ref2 = first.outcome, ref2Score = scoreOf(ref2), unit = refOutcome.each ? 1 : 100;
        const rest = pool.filter((q) => !used1.has(q.entry.id));
        const cand2 = [];
        for (const q of rest) {
          const row = { entry: q.entry, positions: q.positions, dates: new Map(q.games.filter((x) => x >= playStart).map((x) => [x, 1])), active: true };
          if (row.dates.size === 0)
            continue;
          for (const d of first.rows) {
            if (!baseIds.has(d.entry.id) || d.entry.name === firstDrop || !d.active || !allowed(d, q.entry))
              continue;
            const m = timed(d, row, first.rows);
            cand2.push({ c: m.add, drop: d, score: scoreOf(evaluate(m.rows, quick, fullGames).outcome), m });
          }
        }
        let top2;
        for (const o of cand2.sort((x, y) => y.score - x.score)) {
          if (!(o.score > ref2Score))
            break;
          if (!onlyIds && costsMoreThanItGains(guard()?.cost(o.drop.entry.id, o.c.entry.id), (o.score - ref2Score) * unit, guard()?.weeks_left ?? 0))
            continue;
          const oc = evaluate(o.m.rows, a.weeks, fullGames).outcome;
          top2 = { add: o.c.entry.name, drop: o.drop.entry.name, days_played: [...o.c.dates.keys()].sort(), win: oc.win, score: scoreOf(oc), outcome: oc, f: { c: o.c, drop: o.drop }, rows: o.m.rows, timing: o.m.timing };
          break;
        }
        let two;
        if (top2) {
          let cap2;
          const t2 = top2;
          const plan2 = streamPlan({
            ...planArgs,
            ref: ref2.win,
            refScore: ref2Score,
            refOutcome: ref2,
            top: t2,
            base: first.rows,
            pool: rest,
            extras: false,
            maxSteps: undefined,
            addsLeft: s.adds_left === undefined ? undefined : s.adds_left - first.plan.steps.length,
            dropInfo: () => ({}),
            laterCost: (dropped, add) => guard()?.costAfter(dropped.entry.id, add.entry.id, t2.f.drop?.entry.id ?? null),
            capture: (c) => {
              cap2 = c;
            }
          });
          if (cap2 && plan2.steps.length > 0)
            two = opt(2, first.plan.steps.length + plan2.steps.length, cap2.outcome.win, cap2.outcome, cap2.rows, [...mv(1, first.plan.steps), ...mv(2, plan2.steps)].sort((x, y) => x.date.localeCompare(y.date)));
          else
            two = opt(2, first.plan.steps.length, first.outcome.win, first.outcome, first.rows, mv(1, first.plan.steps));
        } else
          two = opt(2, first.plan.steps.length, first.outcome.win, first.outcome, first.rows, mv(1, first.plan.steps));
        options.push(two);
      }
      mainPlan.spots = options;
    }
    const entryOf = new Map(pool.map((x) => [x.entry.name, x.entry]));
    for (const st of out.stream_plan.steps) {
      const e = entryOf.get(st.add);
      if (e)
        Object.assign(st, pickInfo(e, st.days_played));
    }
    notes.push(`A streamer is added ${top[0] && !top[0].timing.today ? "on the day shown" : "now"} and kept for the rest of the week; dropping him again, and the add that takes, are not modelled. Positions are checked only when the league has slots and you gave them.`);
    if (s.adds_left === 0)
      notes.push("No adds left.");
  }
  return out;
}
var CONSISTENCY_POINTS = 3;
var DROP_OPTIONS = 6;
function effectOf(o, ref) {
  if (o.expected && ref.expected)
    return { expected_points_delta: Math.round((o.expected.you - ref.expected.you) * 10) / 10 };
  if (!o.categories || !ref.categories)
    return {};
  const points = {
    categories_delta_points: Object.fromEntries(Object.keys(o.categories).map((k) => [k, Math.round((o.categories[k] - (ref.categories[k] ?? 0)) * 1000) / 10])),
    categories_pct: Object.fromEntries(Object.keys(o.categories).map((k) => [k, [Math.round((ref.categories[k] ?? 0) * 100), Math.round(o.categories[k] * 100)]]))
  };
  if (!o.each || !ref.each)
    return points;
  const a = categoryScores(o.categories, o.ties, o.each.tieValue), b = categoryScores(ref.categories, ref.ties, ref.each.tieValue);
  return {
    ...points,
    expected_categories: r2(o.each.score),
    delta_categories: r2(o.each.score - ref.each.score),
    categories_delta: Object.fromEntries(Object.keys(a).map((k) => [k, r2(a[k] - (b[k] ?? 0))]))
  };
}
var liveOf = (x) => Object.fromEntries(Object.entries(x).filter(([, v]) => typeof v === "number"));
var PLAN_BEAM = 1;
var stepTiming = (t) => {
  const { if_today: _, ...rest } = t;
  return rest;
};
function streamPlan(p) {
  const r1 = (x) => Math.round(x * 1000) / 10;
  const single = p.top ? p.top.win : p.ref, singleScore = p.top ? p.top.score : p.refScore;
  const plan = {
    adds_effective: p.effective,
    ...p.addsLeft !== undefined ? { adds_left: p.addsLeft } : {},
    adds_used: 0,
    no_moves_week_win_pct: Math.round(p.ref * 100),
    single_add_week_win_pct: Math.round(single * 100),
    plan_week_win_pct: Math.round(p.ref * 100),
    delta_points: 0,
    gain_over_single_points: r1(p.ref - single),
    steps: [],
    timeline: []
  };
  const limit = Math.min(p.addsLeft ?? Infinity, p.maxSteps ?? Infinity);
  const each = (score) => p.refOutcome.each ? { no_moves: r2(p.refScore), single_add: r2(singleScore), plan: r2(score ?? p.refScore), delta_categories: r2((score ?? p.refScore) - p.refScore), gain_over_single_categories: r2((score ?? p.refScore) - singleScore) } : undefined;
  const e0 = each(null);
  if (e0)
    plan.each = e0;
  if (!p.top || limit < 1 || !(p.top.score > p.refScore))
    return plan;
  const nextDay = p.effective === "next_day";
  const dayOf = (start) => nextDay ? addDays(start, -1) : start;
  const drop = p.top.f.drop;
  const between = (r, from, to) => ({ ...r, dates: new Map([...r.dates].filter(([x]) => x >= from && (to === undefined || x < to))) });
  const build = (spans) => (!nextDay && spans[0].start === p.playStart ? p.base.filter((r) => r !== drop) : p.base.map((r) => r === drop ? between(r, "", spans[0].start) : r)).concat(spans.map((x, i) => between(x.c, x.start, spans[i + 1]?.start)));
  const t0 = p.top.timing, start0 = nextDay ? addDays(t0.by, 1) : t0.by;
  const first = { spans: [{ c: p.top.f.c, start: start0 }], used: new Set([p.top.f.c.entry.id]), score: p.top.score, win: p.top.win };
  const days = new Set(p.days);
  const options = (st, gate) => {
    const out = [];
    const firstStart = st.spans[0].start, last = st.spans[st.spans.length - 1];
    for (const c of p.pool) {
      if (st.used.has(c.entry.id))
        continue;
      const row = { entry: c.entry, positions: c.positions, dates: new Map(c.games.filter((g) => g <= p.weekEnd).map((g) => [g, 1])), active: true };
      for (const start of c.games.filter((g) => g <= p.weekEnd && days.has(g)).sort().reverse()) {
        let spans;
        if (dayOf(start) > dayOf(last.start))
          spans = [...st.spans, { c: row, start }];
        else if (start >= p.playStart && start < firstStart)
          spans = [{ c: row, start }, ...st.spans];
        else
          continue;
        if (gate && !gate(spans))
          continue;
        out.push({ spans, c: row, score: scoreOf(p.evaluate(build(spans), p.quick)) });
      }
    }
    return out;
  };
  let beam = [first], best = first;
  while (beam.length > 0 && best.spans.length < limit) {
    const next = [];
    for (const st of beam) {
      if (st.spans.length >= limit)
        continue;
      let tried = 0;
      const last = st.spans[st.spans.length - 1];
      for (const o of options(st).sort((x, y) => y.score - x.score)) {
        if (tried >= PLAN_BEAM)
          break;
        const outcome = p.evaluate(build(o.spans), p.weeks), score = scoreOf(outcome);
        if (!(score > st.score)) {
          tried++;
          continue;
        }
        const appended = o.spans[o.spans.length - 1].c === o.c;
        const [gone, kept] = appended ? [last.c, o.c] : [o.c, st.spans[0].c];
        if (p.seasonCheck && costsMoreThanItGains(p.laterCost?.(gone, kept), (score - st.score) * p.seasonCheck.unit, p.seasonCheck.weeksLeft))
          continue;
        tried++;
        next.push({ spans: o.spans, used: new Set([...st.used, o.c.entry.id]), score, win: outcome.win });
      }
    }
    next.sort((x, y) => y.score - x.score);
    beam = next.slice(0, PLAN_BEAM);
    if (beam[0] && beam[0].score > best.score)
      best = beam[0];
  }
  const gamesOf = (rows) => p.days.reduce((t, d) => t + p.pickDay(rows, d).length, 0);
  const forGames = new Set;
  let unused;
  if (p.extras !== false) {
    const tol = p.refOutcome.each ? VOLUME_TOLERANCE.categories : VOLUME_TOLERANCE.points;
    const floor = Math.max(best.score - tol, p.refScore);
    let g = gamesOf(build(best.spans));
    while (p.addsLeft !== undefined && best.spans.length < limit) {
      const cands = options(best, (sp2) => gamesOf(build(sp2)) > g).sort((x, y) => y.score - x.score);
      let took = false;
      for (const o of cands.slice(0, 3)) {
        if (o.score < floor - 0.000000001)
          break;
        const outcome = p.evaluate(build(o.spans), p.weeks), score = scoreOf(outcome);
        if (score < floor)
          continue;
        const last = best.spans[best.spans.length - 1];
        const appended = o.spans[o.spans.length - 1].c === o.c;
        const [gone, kept] = appended ? [last.c, o.c] : [o.c, best.spans[0].c];
        if (p.seasonCheck && costsMoreThanItGains(p.laterCost?.(gone, kept), 0, p.seasonCheck.weeksLeft))
          continue;
        best = { spans: o.spans, used: new Set([...best.used, o.c.entry.id]), score, win: outcome.win };
        forGames.add(o.c.entry.id);
        g = gamesOf(build(best.spans));
        took = true;
        break;
      }
      if (!took)
        break;
    }
    if (best.spans.length < limit && p.addsLeft !== undefined && p.maxSteps === undefined) {
      const more = options(best, (sp2) => gamesOf(build(sp2)) > g).sort((x, y) => y.score - x.score)[0];
      if (!more)
        unused = options(best).length > 0 ? "One streaming spot cannot take another counted game: no free agent plays more open-slot days than the streamer already does." : "No free agent has a game on a day after the last move.";
      else {
        const o = p.evaluate(build(more.spans), p.weeks), n = Math.round((gamesOf(build(more.spans)) - g) * 10) / 10;
        const cost = best.score - scoreOf(o);
        unused = `Another add would add ${n} counted game${n === 1 ? "" : "s"} but lower ${p.refOutcome.each ? `expected categories won by ${cost.toFixed(2)}` : `the week win chance by ${(cost * 100).toFixed(1)} points`}.`;
      }
    }
  }
  const sp = best.spans;
  let prev = { win: p.ref, outcome: p.refOutcome };
  const outs = [];
  for (let i = 0;i < sp.length; i++) {
    const x = sp[i], end = sp[i + 1]?.start;
    const outcome = i === 0 && x.c === p.top.f.c ? p.top.outcome : p.evaluate(build(sp.slice(0, i + 1)), p.weeks);
    const holder = i === 0 ? drop : sp[i - 1].c;
    const later = i > 0 ? p.laterCost?.(holder, x.c) : undefined;
    const timing = i === 0 && x.c === p.top.f.c ? stepTiming(t0) : moveTiming(holder ? between(holder, i === 0 ? "" : sp[i - 1].start, x.start) : null, x.start, p.firstAdd, p.playStart, nextDay, p.asOf, p.playStart, i > 0);
    plan.steps.push({
      date: dayOf(x.start),
      add: x.c.entry.name,
      drop: holder ? holder.entry.name : null,
      days_played: [...x.c.dates.keys()].filter((d) => d >= x.start && (end === undefined || d < end)).sort(),
      week_win_pct: Math.round(outcome.win * 100),
      delta_points: r1(outcome.win - prev.win),
      timing,
      ...effectOf(outcome, prev.outcome),
      ...i === 0 ? p.dropInfo(x.c) : later ? { drop_cost: later } : {},
      ...forGames.has(x.c.entry.id) ? { for_games: true } : {},
      ...p.pool.find((q) => q.entry.id === x.c.entry.id)?.ownership ? { ownership: p.pool.find((q) => q.entry.id === x.c.entry.id).ownership } : {},
      ...p.pool.find((q) => q.entry.id === x.c.entry.id)?.risk ? { risk: p.pool.find((q) => q.entry.id === x.c.entry.id).risk } : {},
      ...p.extras !== false && dayOf(x.start) > p.firstAdd ? { provisional: true } : {}
    });
    outs.push(outcome);
    prev = { win: outcome.win, outcome };
  }
  if (p.extras !== false) {
    const inPlan = new Set(sp.map((x) => x.c.entry.id));
    for (let i = 0;i < sp.length; i++) {
      const step = plan.steps[i];
      if (!step.provisional)
        continue;
      const x = sp[i];
      const ranked = [];
      for (const c of p.pool) {
        if (inPlan.has(c.entry.id) || !c.games.includes(x.start))
          continue;
        const row = { entry: c.entry, positions: c.positions, dates: new Map(c.games.filter((g) => g <= p.weekEnd).map((g) => [g, 1])), active: true };
        const spans = sp.map((s, j) => j === i ? { c: row, start: s.start } : s);
        ranked.push({ spans, row, ...c.ownership ? { own: c.ownership } : {}, score: scoreOf(p.evaluate(build(spans), p.quick)) });
      }
      const end = sp[i + 1]?.start;
      step.backups = ranked.sort((a, b) => b.score - a.score).slice(0, BACKUPS).map((b) => {
        const o = p.evaluate(build(b.spans.slice(0, i + 1)), p.weeks);
        const before = i === 0 ? { win: p.ref, outcome: p.refOutcome } : { win: outs[i - 1].win, outcome: outs[i - 1] };
        const eff = effectOf(o, before.outcome);
        return {
          add: b.row.entry.name,
          days_played: [...b.row.dates.keys()].filter((d) => d >= x.start && (end === undefined || d < end)).sort(),
          week_win_pct: Math.round(o.win * 100),
          delta_points: r1(o.win - before.win),
          ...eff,
          vs_plan_points: r1(o.win - outs[i].win),
          ...o.each && outs[i].each ? { vs_plan_categories: r2(o.each.score - outs[i].each.score) } : {},
          ...b.own ? { ownership: b.own } : {}
        };
      });
    }
    if (plan.steps.some((x) => x.provisional))
      plan.provisional_note = "Only today's move is firm: later steps name players who may be taken or gone by then. Run it again on each day, with the current free agents and the adds you have left, and the remaining days are re-planned.";
  }
  const rows = build(sp);
  const holderOn = (date) => {
    let h = drop ? drop.entry.name : null;
    if (date < p.firstAdd && (h === null || !p.acquired?.has(h) || date < p.acquired.get(h)))
      h = null;
    for (const x of sp)
      if (date >= x.start)
        h = x.c.entry.name;
    return h;
  };
  const counted = new Map(p.days.map((date) => [date, new Set(p.pickDay(rows, date).map((r) => r.entry.name))]));
  const byName = new Map(rows.map((r) => [r.entry.name, r]));
  const adds = new Map(sp.map((x) => [dayOf(x.start), x.c.entry.name]));
  for (let date = p.weekStart;date <= p.weekEnd; date = addDays(date, 1)) {
    const holder = holderOn(date);
    const row = holder === null ? undefined : byName.get(holder);
    const state = date < p.firstAdd ? "past" : holder !== null && counted.get(date)?.has(holder) ? "counted" : row && (row.dates.get(date) ?? 0) > 0 ? "not_counted" : "no_game";
    plan.timeline.push({ date, holder, state, ...adds.has(date) ? { add: adds.get(date) } : {} });
  }
  if (p.extras !== false) {
    const by_day = p.days.map((date) => ({ date, no_moves: p.pickDay(p.base, date).length, plan: p.pickDay(rows, date).length }));
    const no = by_day.reduce((t, x) => t + x.no_moves, 0), pl = by_day.reduce((t, x) => t + x.plan, 0);
    plan.games = { by_day, no_moves: no, plan: pl, added: pl - no };
    if (unused)
      plan.unused_adds = unused;
  }
  p.capture?.({ rows, outcome: prev.outcome });
  plan.adds_used = plan.steps.length;
  plan.plan_week_win_pct = Math.round(best.win * 100);
  plan.delta_points = r1(best.win - p.ref);
  plan.gain_over_single_points = r1(best.win - single);
  const eb = each(best.score);
  if (eb)
    plan.each = eb;
  return plan;
}
var DAILY_MOVES_NOTE = (slots, slotList) => `This league sets lineups daily, so each move is scored day by day: there is no fixed starter/bench line. ` + `Each day the players placed in the counted slots (your ${slots} starters${slotList ? `, by the league's slots ${slotList.join(" ")} and each player's positions` : ""}) count, and nobody else does that day: ` + `a bench player counts on days when he is placed in a counted slot because a player ahead of him has no game. Typical opponents are fielded the same way (positions ignored for them). ` + `Because every rostered player can count, roster spots matter: a side left with more players than the league's roster spots drops its lowest-valued player(s), and open roster spots are filled with replacement-level players, as could be added from waivers.`;
var DAILY_FALLBACK_NOTE = "This league sets lineups daily, but the data has no day-by-day NBA schedule for these weeks, so moves are scored with the weekly model (each lineup player's games all week; a bench player counts for nothing).";
function moveDays(snapshot, start, gamesFor, length = 7) {
  const sched = snapshot.schedule?.days;
  if (!start || !sched)
    return;
  const days = Array.from({ length }, (_, i) => addDays(start, i));
  if (!days.some((d) => sched[d] !== undefined))
    return;
  const byTeam = new Map;
  const byEntry = new WeakMap;
  const build = (team, av) => new Map(gameWeights(snapshot, team, start, gamesFor(team), av, days[days.length - 1]).games.filter((g) => g.w > 0).map((g) => [g.date, g.w]));
  const gamesOn = (e) => {
    if (e.avail) {
      let m = byEntry.get(e);
      if (!m)
        byEntry.set(e, m = build(e.team, e.avail));
      return m;
    }
    const k = e.team ?? "";
    let m = byTeam.get(k);
    if (!m)
      byTeam.set(k, m = build(e.team, undefined));
    return m;
  };
  return { days, gamesOn };
}
var opponentDays = (d) => ({ days: d.days, on: (team) => d.gamesOn({ team }) });
function typicalOpponentDays(input, snapshot, start, gamesFor, length) {
  if (input.league.lineup_lock !== "daily")
    return;
  const d = moveDays(snapshot, start, gamesFor, length);
  return d ? opponentDays(d) : undefined;
}

// src/gtd.ts
var GTD_GAP = 0.2;
var GTD_POINTS_GAP = 2;
var GTD_TAGS = new Set(["GTD", "DTD", "Q", "QUESTIONABLE", "DAY-TO-DAY"]);
var isPoints = (o) => o.expected_points !== undefined || o.daily?.likely_final.expected_points !== undefined;
function weekWinPct(o) {
  if (!isPoints(o))
    return;
  return o.daily ? o.daily.baseline_week_win_pct : o.week_win_pct;
}
function measureOf(o) {
  const w = weekWinPct(o);
  if (w !== undefined)
    return { measure: "week_win_pct", value: w };
  const e = expectedWins(o);
  return e === undefined ? undefined : { measure: "categories", value: e };
}
function expectedWins(o) {
  if (isPoints(o))
    return;
  const each = o.daily ? o.daily.each_category : o.each_category;
  if (each)
    return each.expected_categories_won;
  const pct = o.daily ? o.daily.categories_pct : o.categories;
  return pct ? Object.values(pct).reduce((t, x) => t + x / 100, 0) : undefined;
}
function gtdChecks(c) {
  if (!c.weekStart)
    return [];
  const base = measureOf(c.base);
  if (!base)
    return [];
  const { measure, value: plays } = base;
  const points = measure === "week_win_pct";
  const out = [];
  for (const r of c.roster) {
    const tag = r.injury?.trim().toUpperCase();
    if (r.status === "IL" || !tag || !GTD_TAGS.has(tag))
      continue;
    const hit = resolvePlayer(r.name, c.snapshot.players);
    if (hit.status !== "matched")
      continue;
    const team = hit.player.team;
    const from = c.asOf > c.weekStart ? c.asOf : c.weekStart;
    const games = gameWeights(c.snapshot, team, c.weekStart, c.gamesFor(team), undefined, c.periodEnd).games.map((g) => g.date).filter((d) => d >= from).sort();
    const date = c.daily ? games.includes(c.asOf) ? c.asOf : undefined : games[0];
    if (!date)
      continue;
    const alt = c.sitting(hit.player.name, date);
    const sits = measureOf(alt)?.value;
    if (sits === undefined)
      continue;
    const gap = plays - sits;
    const show = gap >= (points ? GTD_POINTS_GAP : GTD_GAP) - 0.000000001;
    let backup;
    if (c.daily && c.base.daily && alt.daily) {
      const b = c.base.daily.lineup_by_day.find((x) => x.date === date), a = alt.daily.lineup_by_day.find((x) => x.date === date);
      if (b && a && b.starters.some((s) => s.name === hit.player.name)) {
        const before = new Set(b.starters.map((s) => s.name));
        backup = a.starters.map((s) => s.name).find((n) => !before.has(n) && b.bench_with_game.includes(n));
      }
    }
    const short = hit.player.name;
    const lines = [
      ...show ? [points ? `${short} ${tag}: ${plays}% if he plays, ${sits}% if he sits.` : `${short} ${tag}: ${plays.toFixed(2)} if he plays, ${sits.toFixed(2)} if he sits.`] : [],
      ...backup ? [`If ${short} is ruled out, start ${backup}.`] : []
    ];
    out.push({ name: hit.player.name, tag, measure, date, plays: Math.round(plays * 100) / 100, sits: Math.round(sits * 100) / 100, show_both: show, ...backup ? { backup } : {}, lines });
  }
  return out;
}

// src/livewaiver.ts
var liveBaseline = (d, opponent) => d ? { week_win_pct: d.baseline_week_win_pct, ...d.each_category ? { expected_categories: d.each_category.expected_categories_won } : {}, ...opponent ? { opponent } : {} } : undefined;
function liveMoveInput(input, add, drop, alternatives = []) {
  const m = input.matchup;
  const droppable = drop === null ? [] : [drop, ...alternatives.filter((x) => x !== drop)];
  const { il_slots: _il, ...league } = input.league;
  return {
    ...input,
    league,
    waiver: undefined,
    trade: undefined,
    matchup: {
      ...m,
      daily: { ...m.daily ?? {}, stream: { candidates: [add], top: 1, moves_only: true, ...drop === null ? { droppable: [], open_spot: true } : { droppable } } }
    }
  };
}
function livePlanInput(input, adds, drops, o) {
  const m = input.matchup;
  const { il_slots: _il, ...league } = input.league;
  return {
    ...input,
    league,
    waiver: undefined,
    trade: undefined,
    matchup: {
      ...m,
      daily: {
        ...m.daily ?? {},
        stream: { candidates: adds, top: Math.max(1, adds.length), plan_only: true, droppable: drops, ...o.open_spot ? { open_spot: true } : {}, ...o.adds_left !== undefined ? { adds_left: o.adds_left } : {} }
      }
    }
  };
}
function thisMatchupOf(d, add, drop, alternatives = []) {
  const ok = (x) => x === drop || x !== null && drop !== null && alternatives.includes(x);
  const mv = d?.streaming?.moves.find((x) => x.add === add && ok(x.drop));
  if (!mv)
    return;
  const t = mv.timing;
  const others = (d?.streaming?.drop_options ?? []).filter((o) => o.drop !== mv.drop && ok(o.drop)).map((o) => ({ drop: o.drop, ...o.delta_categories !== undefined ? { delta_categories: o.delta_categories } : {}, delta_points: o.delta_points }));
  return {
    drop: mv.drop,
    ...t ? { timing: { text: t.text, ...t.after ? { after: t.after } : {}, by: t.by, games_kept: t.games_kept, ...t.if_today ? { if_today: t.if_today } : {} } } : {},
    ...mv.drop_games_left ? { drop_games_left: mv.drop_games_left } : {},
    ...others.length ? { other_drops: others } : {},
    games: mv.days_played.length,
    days_played: mv.days_played,
    counted_days: mv.counted_days,
    counted_games: mv.counted_days.length,
    full_days: mv.full_days,
    week_win_pct: mv.week_win_pct,
    delta_points: mv.delta_points,
    ...mv.expected_categories !== undefined ? { expected_categories: mv.expected_categories, delta_categories: mv.delta_categories } : {},
    ...mv.expected_points_delta !== undefined ? { expected_points_delta: mv.expected_points_delta } : {},
    ...mv.categories_pct ? { categories_pct: mv.categories_pct } : {}
  };
}
function liveMoveScore(d, add, drop, alternatives = []) {
  const t = thisMatchupOf(d, add, drop, alternatives);
  if (t)
    return t;
  return d?.streaming?.schedule_check?.no_games.includes(add) ? "no_game_left" : "not_scored";
}

// src/recent.ts
var WINDOW_KEYS = ["last7", "last14", "last15", "last30"];
var VALUE_WEIGHTS = { last7: 0.5, last14: 1, last30: 1, season: 1, last_season: 1, two_seasons_ago: 0.5 };
var VALUE_MIN_GAMES = 3;
var PAST_SEASON = { gamesCap: 40, untilGames: 30 };
var FULL_SEASON_MIN_GP = 20;
var ROLE_CHANGE_MPG = 10;
var ROLE_CHANGE_EARLIER_MIN_GAMES = 5;
var ROLE_CHANGE_MIN_GAMES = { last7: 2, last14: 99, last15: 4, last30: 99, season: 2 };
var LOW_CONFIDENCE_GAMES = 5;
function seasonGamesOf(players, current) {
  let m = 0;
  for (const p of players)
    for (const s of p.seasons)
      if (s.season === current && s.gp > m)
        m = s.gp;
  return m;
}
var COUNTING = ["pts", "reb", "ast", "stl", "blk", "fg3m", "turnovers", "fga", "fta", "fgm", "ftm", "oreb", "dreb", "pf", "fg3a", "dd_rate", "td_rate"];
var REQUIRED = new Set(["pts", "reb", "ast", "stl", "blk", "fg3m", "turnovers", "fga", "fta"]);
var PCT2 = [["fg_pct", "fgm", "fga"], ["ft_pct", "ftm", "fta"]];
var r12 = (x) => Math.round(x * 10) / 10;
function splitsFor(recent, current) {
  if (!recent || typeof recent !== "object" || recent.season !== current || typeof recent.windows !== "object" || !recent.windows)
    return null;
  const windows = {};
  for (const k of WINDOW_KEYS) {
    const w = recent.windows[k];
    if (w && Number.isFinite(w.days) && w.days > 0)
      windows[k] = w;
  }
  return Object.keys(windows).length ? { ...recent, windows } : null;
}
function validWindow(w) {
  return !!w && Number.isInteger(w.gp) && w.gp > 0 && Number.isFinite(w.mpg) && w.mpg > 0 && w.mpg <= 60 && !!w.averages && [...REQUIRED].every((f) => Number.isFinite(w.averages[f]));
}
function blendPieces(pieces) {
  const get = (x, f) => x.avg[f];
  const has = (f) => (x) => typeof get(x, f) === "number" && Number.isFinite(get(x, f));
  const avgOf = (f, keep) => {
    const den = pieces.reduce((t, x) => keep(x) ? t + x.w : t, 0);
    return den > 0 ? pieces.reduce((t, x) => keep(x) ? t + x.w * get(x, f) : t, 0) / den : undefined;
  };
  const out = {};
  for (const f of COUNTING) {
    const v = avgOf(f, has(f));
    if (v === undefined) {
      if (REQUIRED.has(f))
        out[f] = 0;
      continue;
    }
    out[f] = f === "dd_rate" || f === "td_rate" ? Math.min(1, v) : v;
  }
  for (const [f, made, att] of PCT2) {
    const hasMade = (x) => has(made)(x) && has(att)(x);
    if (pieces.some(hasMade)) {
      const den = pieces.reduce((t, x) => hasMade(x) ? t + x.w * get(x, att) : t, 0);
      out[f] = den > 0 ? pieces.reduce((t, x) => hasMade(x) ? t + x.w * get(x, made) : t, 0) / den : 0;
      continue;
    }
    const hasPct = (x) => has(f)(x) && has(att)(x);
    const den = pieces.reduce((t, x) => hasPct(x) ? t + x.w * get(x, att) : t, 0);
    out[f] = den > 0 ? pieces.reduce((t, x) => hasPct(x) ? t + x.w * get(x, f) * get(x, att) : t, 0) / den : 0;
  }
  out.min = pieces.reduce((t, x) => t + x.w * x.mpg, 0) / pieces.reduce((t, x) => t + x.w, 0);
  return out;
}
var AVERAGE_PLAYER = "average player";
var ROOKIE_PRIORS = new WeakMap;
var ymdPlus = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
function rookieAverageUntil(seasonStart) {
  const dow = new Date(`${seasonStart}T00:00:00Z`).getUTCDay();
  return ymdPlus(ymdPlus(seasonStart, -((dow + 6) % 7)), 13);
}
function rookieRuleFor(players, reference, asOf, seasonStart) {
  let byRef = ROOKIE_PRIORS.get(players);
  if (!byRef)
    ROOKIE_PRIORS.set(players, byRef = new Map);
  if (!byRef.has(reference)) {
    const lines = players.map((p) => p.seasons.find((s) => s.season === reference && s.gp >= FULL_SEASON_MIN_GP && s.mpg > 0)).filter((s) => !!s);
    if (!lines.length)
      byRef.set(reference, null);
    else {
      const mean = (f) => {
        const xs = lines.map(f).filter((x) => typeof x === "number" && Number.isFinite(x));
        return xs.length ? xs.reduce((t, x) => t + x, 0) / xs.length : undefined;
      };
      const prior = {};
      for (const f of COUNTING) {
        const m = mean((s) => s.averages[f]);
        if (m !== undefined)
          prior[f] = m;
      }
      for (const [f, made, att] of PCT2) {
        const pm = prior[made], pa = prior[att];
        prior[f] = pm !== undefined && pa ? pm / pa : mean((s) => s.averages[f]) ?? 0;
      }
      const mpg = mean((s) => s.mpg);
      prior.min = mpg;
      byRef.set(reference, { prior, mpg, players: lines.length });
    }
  }
  const base = byRef.get(reference);
  return base ? { ...base, asOf, ...seasonStart ? { averageUntil: rookieAverageUntil(seasonStart) } : {} } : undefined;
}
function estimateForm(p, o) {
  const cur = p.seasons.find((s) => s.season === o.current && s.gp > 0);
  const gS = cur?.gp ?? 0;
  const games = { season: gS };
  const ref = startYear(o.reference);
  const line = (back) => p.seasons.find((s) => s.season === seasonLabel(ref - back) && s.gp > 0 && s.mpg > 0);
  let last = line(0), older = line(1);
  const rookie = !p.seasons.some((s) => s.season !== o.current && s.gp > 0) ? o.rookie : undefined;
  if (rookie && rookie.averageUntil && rookie.asOf <= rookie.averageUntil) {
    const basis = { basis: "average_player", games, mpg: r12(rookie.mpg), confidence: "low", rookie: { counted_as: "average", until: rookie.averageUntil } };
    return { averages: { ...rookie.prior }, confidence: "low", effectiveGames: 0, seasonsUsed: [], basis };
  }
  if (rookie)
    last = { season: AVERAGE_PLAYER, gp: PAST_SEASON.gamesCap, mpg: rookie.mpg, averages: rookie.prior };
  const all = [];
  if (o.recent && gS > 0) {
    const fourteen = o.recent.windows.last14 ? "last14" : "last15";
    for (const [source, k] of [["last7", "last7"], ["last14", fourteen], ["last30", "last30"]]) {
      if (!o.recent.windows[k])
        continue;
      const w = p.recent?.[k];
      games[k] = validWindow(w) ? w.gp : 0;
      if (validWindow(w))
        all.push({ source, label: k, g: w.gp, mpg: w.mpg, avg: w.averages, w: VALUE_WEIGHTS[source] });
    }
  }
  if (cur && cur.mpg > 0)
    all.push({ source: "season", label: "season", g: gS, mpg: cur.mpg, avg: cur.averages, w: VALUE_WEIGHTS.season });
  if (last) {
    all.push({ source: "last_season", label: last.season, g: last.gp, mpg: last.mpg, avg: last.averages, w: VALUE_WEIGHTS.last_season });
    if (!rookie)
      games.last_season = last.gp;
  }
  if (older && !rookie) {
    all.push({ source: "two_seasons_ago", label: older.season, g: older.gp, mpg: older.mpg, avg: older.averages, w: VALUE_WEIGHTS.two_seasons_ago });
    games.two_seasons_ago = older.gp;
  }
  const enough = all.filter((x) => x.g >= VALUE_MIN_GAMES);
  const pieces = enough.length ? enough : all;
  if (pieces.length === 0 || !enough.length && !last && gS < CURRENT_MIN_GAMES) {
    return { averages: null, confidence: "none", effectiveGames: 0, seasonsUsed: [] };
  }
  const out = blendPieces(pieces);
  const minutes = out.min;
  const averages = out;
  const used = (src) => pieces.some((x) => x.source === src);
  const lastUsed = used("last_season"), olderUsed = used("two_seasons_ago");
  const cap = (g) => Math.min(g, PAST_SEASON.gamesCap);
  const effectiveGames = (used("season") ? gS : 0) + (lastUsed ? cap(last.gp) * VALUE_WEIGHTS.last_season : 0) + (olderUsed ? cap(older.gp) * VALUE_WEIGHTS.two_seasons_ago : 0);
  const pastUsed = lastUsed || olderUsed;
  const few = pastUsed && gS < LOW_CONFIDENCE_GAMES && (o.seasonGames ?? 0) >= LOW_CONFIDENCE_GAMES;
  const confidence = !enough.length ? "low" : gS >= PAST_SEASON.untilGames ? "high" : gS >= 15 || gS > 0 && pastUsed && !few ? "medium" : "low";
  const basis = { basis: pieces.map((x) => x.label).join("+"), games, mpg: r12(minutes), confidence };
  if (few) {
    basis.few_games = true;
    if (cur)
      basis.season_mpg = r12(cur.mpg);
  }
  if (!rookie && !lastUsed && olderUsed)
    basis.missed_season = { season: o.reference, from: older.season };
  if (rookie && lastUsed)
    basis.rookie = { counted_as: "fading", ...rookie.averageUntil ? { until: rookie.averageUntil } : {} };
  const leftOut = new Set(basis.missed_season ? WINDOW_KEYS.filter((k) => validWindow(p.recent?.[k]) && p.recent[k].gp < VALUE_MIN_GAMES) : []);
  const rc = roleChange(p, cur, rookie ? undefined : last ?? older, o.recent, leftOut);
  if (rc)
    basis.role_change = rc;
  const curUsed = pieces.some((x) => x.source === "season" || x.source === "last7" || x.source === "last14" || x.source === "last30");
  const seasonsUsed = [
    ...curUsed ? [o.current] : [],
    ...lastUsed ? [last.season] : [],
    ...olderUsed ? [older.season] : []
  ];
  const noCompleted = !p.seasons.some((s) => s.season !== o.current && s.gp > 0);
  return { averages, confidence, effectiveGames, seasonsUsed, ...gS > 0 && noCompleted && !rookie ? { currentSeasonOnly: true } : {}, basis };
}
function roleChange(p, cur, last, recent, leftOut = new Set) {
  const gS = cur?.gp ?? 0;
  const young = gS < PAST_SEASON.untilGames;
  const windows = [];
  if (recent && gS > 0)
    for (const k of ["last7", "last15"]) {
      const w = p.recent?.[k];
      if (validWindow(w) && recent.windows[k] && !leftOut.has(k))
        windows.push({ window: k, gp: w.gp, mpg: w.mpg });
    }
  if (young && !(last && last.mpg > 0)) {
    if (!cur || !(cur.mpg > 0))
      return;
    for (const c of windows) {
      if (c.gp < ROLE_CHANGE_MIN_GAMES[c.window] || c.gp > gS)
        continue;
      const rest = gS - c.gp;
      const earlier = rest >= ROLE_CHANGE_EARLIER_MIN_GAMES ? (cur.mpg * gS - c.mpg * c.gp) / rest : undefined;
      const from = earlier !== undefined && earlier > 0 ? earlier : cur.mpg;
      if (Math.abs(c.mpg - from) >= ROLE_CHANGE_MPG)
        return { from_mpg: r12(from), to_mpg: r12(c.mpg), window: c.window, vs: earlier !== undefined && earlier > 0 ? "earlier" : "season" };
    }
    return;
  }
  const from = young ? last?.mpg : cur?.mpg;
  if (!from || !(from > 0))
    return;
  const cands = [...windows];
  if (young && cur)
    cands.push({ window: "season", gp: cur.gp, mpg: cur.mpg });
  for (const c of cands) {
    if (c.gp < ROLE_CHANGE_MIN_GAMES[c.window])
      continue;
    if (Math.abs(c.mpg - from) >= ROLE_CHANGE_MPG)
      return { from_mpg: r12(from), to_mpg: r12(c.mpg), window: c.window, vs: young ? "last_season" : "season" };
  }
  return;
}
function lowConfidenceNote(b) {
  if (!b?.few_games)
    return;
  const g = b.games.season;
  if (g === 0 || b.season_mpg === undefined)
    return "no game this season: value is last season's";
  const far = Math.abs(b.mpg - b.season_mpg) >= ROLE_CHANGE_MPG ? `, projected ${b.mpg}` : "";
  return `${g} game${g === 1 ? "" : "s"} this season (${b.season_mpg} min${g === 1 ? "" : " a game"}${far}): value is mostly last season's`;
}
function missedSeasonNote(b) {
  if (!b?.missed_season)
    return;
  const g = b.games.season;
  const now = g > 0 ? ` and ${g} game${g === 1 ? "" : "s"} this season` : "";
  return `Missed ${b.missed_season.season}: valued from ${b.missed_season.from}${now}.`;
}
function formNote(horizon, recent) {
  const head = horizon === "pickup" ? "Players are valued on current form for the next week:" : "Players are valued on current form for the rest of the season:";
  const W = VALUE_WEIGHTS;
  const seasons = `this season ${W.season}, last season ${W.last_season}, two seasons ago ${W.two_seasons_ago}`;
  const rule = `a weighted average of per-game stats, any source with fewer than ${VALUE_MIN_GAMES} games left out and the rest rescaled; FG% and FT% are weighted made over weighted attempted.`;
  if (!recent)
    return `${head} ${seasons}, ${rule} This data file has no last-7/14/30-day splits, so the recent windows are left out.`;
  const fourteen = recent.windows.last14 ? "last 14 days" : "last 15 days (this file has no 14-day window)";
  return `${head} last 7 days ${W.last7}, ${fourteen} ${W.last14}, last 30 days ${W.last30}, ${seasons}, ${rule} Recent games through ${recent.through}. Each player's \`basis\` lists the sources used and the games in each.`;
}

// src/sofar.ts
var BASE = new Set(Object.keys(zeroBase()));
var KNOWN2 = new Set([...BASE, "points", "fg_pct", "ft_pct", "reb", "pts"]);
var WORD = {
  minutes: "minutes",
  fg3m: "3-pointers",
  fg3a: "3-point attempts",
  oreb: "rebounds",
  dreb: "rebounds",
  ast: "assists",
  stl: "steals",
  blk: "blocks",
  turnovers: "turnovers",
  pf: "fouls",
  dd: "double-doubles",
  td: "triple-doubles"
};
var isNum3 = (v) => typeof v === "number" && Number.isFinite(v);
var SO_FAR_ALIASES = { tov: "turnovers", to: "turnovers", min: "minutes", "3pm": "fg3m", "3pa": "fg3a" };
var cap2 = (x) => x.charAt(0).toUpperCase() + x.slice(1);
function prepareSoFar(you, opponent, need, codes) {
  const notes = [];
  const cardNotes = [];
  const split = !codes.includes("OREB") && !codes.includes("DREB");
  const label = { you: "your side", opponent: "the opponent" };
  const unalias = (x, s) => {
    const out = { ...x };
    for (const [alias, key] of Object.entries(SO_FAR_ALIASES)) {
      if (!(alias in out))
        continue;
      const v = out[alias];
      delete out[alias];
      if (!isNum3(out[key]))
        out[key] = v;
      else if (isNum3(v) && Math.abs(v - out[key]) > 0.5)
        notes.push(`so_far gives ${alias} (${v}) and ${key} (${out[key]}) for ${label[s]}: ${key} is used; check the numbers read from the page.`);
    }
    return out;
  };
  you = unalias(you, "you");
  opponent = unalias(opponent, "opponent");
  const sides = { you: { ...you }, opponent: { ...opponent } };
  const missing = new Map;
  const unknown = new Set;
  for (const s of ["you", "opponent"]) {
    const x = sides[s];
    for (const k of Object.keys(x))
      if (!KNOWN2.has(k))
        unknown.add(k);
    if (isNum3(x.reb)) {
      if (isNum3(x.oreb) !== isNum3(x.dreb)) {
        const [have, other] = isNum3(x.oreb) ? ["oreb", "dreb"] : ["dreb", "oreb"];
        if (x.reb >= x[have])
          x[other] = x.reb - x[have];
        else
          notes.push(`so_far.reb (${x.reb}) is less than so_far.${have} (${x[have]}) for ${label[s]}: reb is not used; check the numbers read from the page.`);
      }
      const hasSplit = isNum3(x.oreb) || isNum3(x.dreb);
      if (!hasSplit && split) {
        x.dreb = x.reb;
        x.oreb = 0;
      } else if (!hasSplit)
        notes.push(`so_far.reb is a total, but this league scores OREB or DREB on its own: send oreb and dreb for ${label[s]}.`);
      else if (isNum3(x.oreb) && isNum3(x.dreb) && Math.abs(x.oreb + x.dreb - x.reb) > 0.5)
        notes.push(`so_far.reb (${x.reb}) does not match oreb + dreb (${x.oreb + x.dreb}) for ${label[s]}: oreb and dreb are used; check the numbers read from the page.`);
    }
    if (isNum3(x.pts) && isNum3(x.fgm) && isNum3(x.fg3m) && isNum3(x.ftm)) {
      const made = 2 * x.fgm + x.fg3m + x.ftm;
      if (Math.abs(made - x.pts) > 0.5)
        notes.push(`so_far.pts (${x.pts}) does not match 2·FGM + 3PM + FTM (${made}) for ${label[s]}: the made shots are used; check the numbers read from the page.`);
    }
    for (const k of need) {
      if (k === "fgm" || k === "fga" || k === "ftm" || k === "fta")
        continue;
      if (!isNum3(x[k])) {
        x[k] = 0;
        missing.set(k, [...missing.get(k) ?? [], s]);
      }
    }
  }
  if (unknown.size) {
    notes.push(`so_far has key${unknown.size === 1 ? "" : "s"} the engine does not know (${[...unknown].join(", ")}): ignored.`);
    cardNotes.push(`Live score: ${[...unknown].join(", ")} not recognised, ignored.`);
  }
  const groups = new Map;
  for (const [k, who] of missing) {
    const g = who.length === 2 ? "" : ` for ${label[who[0]]}`;
    groups.set(g, [...groups.get(g) ?? [], k]);
  }
  for (const [g, keys] of groups) {
    const words = [...new Set(keys.map((k) => WORD[k] ?? k))];
    notes.push(`so_far is missing ${keys.join("/")}${g}: ${words.join(", ")} start${words.length === 1 && !words[0].endsWith("s") ? "s" : ""} from 0.`);
    cardNotes.push(soFarCardLine(words, g));
  }
  const shotsMissing = [];
  const needShot = { fg: need.includes("fgm") || need.includes("fga"), ft: need.includes("ftm") || need.includes("fta") };
  for (const k of ["fg", "ft"]) {
    if (!needShot[k])
      continue;
    const lack = ["you", "opponent"].filter((s) => shotRoute(sides[s], k) === "missing");
    if (!lack.length)
      continue;
    shotsMissing.push(k);
    const who = lack.length === 2 ? "" : ` for ${label[lack[0]]}`;
    notes.push(`so_far is missing ${k}m/${k}a and ${k}_pct${who}: ${k === "fg" ? "field goals" : "free throws"} start from 0.`);
    cardNotes.push(soFarCardLine([k === "fg" ? "field goals" : "free throws"], who));
  }
  const raw = { you, opponent };
  const unusable = need.length > 0 && ["you", "opponent"].some((s) => needShot.fg && needShot.ft && shotRoute(raw[s], "fg") === "missing" && shotRoute(raw[s], "ft") === "missing" || need.every((k) => !isNum3(raw[s][k])) && !isNum3(raw[s].fg_pct) && !isNum3(raw[s].ft_pct) && !isNum3(raw[s].reb));
  if (unusable) {
    const lacking = ["you", "opponent"].filter((s) => shotRoute(raw[s], "fg") === "missing" && shotRoute(raw[s], "ft") === "missing").map((s) => label[s]);
    const kept = notes.filter((n) => !n.startsWith("so_far is missing"));
    const keptCard = cardNotes.filter((n) => !n.includes("so far weren't read") && !n.includes("so far wasn't read"));
    return { you: sides.you, opponent: sides.opponent, cardNotes: [...keptCard, "Live score not used: no shooting was read, so the week starts from 0-0."], notes: [...kept, `so_far gives no shooting${lacking.length === 1 ? ` for ${lacking[0]}` : ""} (fgm/fga and ftm/fta, or fg_pct and ft_pct): the live score is not used.`], shotsMissing, unusable };
  }
  return { you: sides.you, opponent: sides.opponent, notes, cardNotes, shotsMissing, unusable };
}
function soFarCardLine(words, who) {
  const list = words.length === 1 ? words[0] : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
  const plural = words.length > 1 || list.endsWith("s");
  return `${cap2(list)} so far ${plural ? "weren't" : "wasn't"} read${who}: counted from 0.`;
}

// src/analyzeAny.ts
var band = (p) => p >= 85 ? "elite" : p >= 60 ? "strong" : p >= 40 ? "neutral" : "weak";
var OPTIONAL_FIELD = { fg3a: "fg3a", oreb: "oreb", dreb: "dreb", pf: "pf", dd: "dd_rate", td: "td_rate" };
function requireData(snapshot, codes) {
  for (const k of neededStats(codes)) {
    const f = OPTIONAL_FIELD[k];
    if (f && !snapshot.players.some((p) => p.seasons.some((s) => s.averages[f] !== undefined)))
      throw new Error(`the data file has no ${f} yet, which this league's categories need. It is added by the nightly update; try again after it runs.`);
  }
}
function mixBaseline(a, b, w) {
  return Object.fromEntries(Object.keys(a).map((c) => {
    const x = a[c], y = b[c];
    return [c, { mean: (1 - w) * x.mean + w * y.mean, std: (1 - w) * x.std + w * y.std, ...x.ratio !== undefined ? { ratio: (1 - w) * x.ratio + w * (y.ratio ?? x.ratio) } : {} }];
  }));
}
function estimateAll(snapshot, reference, current, valueOf, horizon) {
  const out = new Map;
  const recent = splitsFor(snapshot.recent, current), seasonGames = seasonGamesOf(snapshot.players, current);
  for (const p of snapshot.players) {
    const e = estimateForm(p, { reference, current, horizon, recent, seasonGames });
    if (!e.averages)
      continue;
    const base = baseOf(e.averages, []);
    out.set(p.id, { id: p.id, name: p.name, averages: e.averages, team: p.team, value: valueOf(base), confidence: e.confidence, effectiveGames: e.effectiveGames, base, ...e.basis ? { basis: e.basis } : {} });
  }
  return out;
}
var engineFor = (codes, weights) => ({
  codes,
  totals: (list, gamesOf, slots) => anyTotals(list.map((p) => ({ base: p.base, games: gamesOf(p), value: p.value, positions: p.positions })), slots),
  plus: (a, b) => plusAny(a, b),
  simulate: (me, opps, o) => {
    if (weights) {
      const p = simulatePoints(me, opps, weights, o);
      return { weekWin: p.weekWin, categories: Object.fromEntries(codes.map((c) => [c, 0])), expectedPoints: p.expectedMe };
    }
    const r = simulateAny(me, opps, codes, o);
    return { weekWin: r.weekWin, categories: r.categories, ...r.puntWeekWin !== undefined ? { puntWeekWin: r.puntWeekWin } : {}, ...r.each ? { each: r.each, categoryTies: r.categoryTies } : {} };
  }
});
function analyzeAny(input, snapshotIn, codes, weights) {
  const snapshot = withScheduleDays(input, snapshotIn);
  const { teams, roster_spots } = input.league;
  requireData(snapshot, codes);
  const reference = input.reference ?? snapshot.reference_season;
  const current = seasonLabel(startYear(reference) + 1);
  const poolSize = teams * roster_spots;
  const seasonPool = (season) => {
    const out = [];
    for (const p of snapshot.players) {
      const s = p.seasons.find((x) => x.season === season);
      if (s && s.mpg > 0 && s.gp > 0)
        out.push({ base: baseOf({ ...s.averages, min: s.mpg }, []), gp: s.gp, mpg: s.mpg });
    }
    return out;
  };
  const refPool = seasonPool(reference), curPool = seasonPool(current);
  if (refPool.length < poolSize)
    throw new Error(`snapshot has only ${refPool.length} players for ${reference}; need at least ${poolSize}`);
  let baseline = weights ? {} : buildAnyBaseline(refPool, codes, poolSize);
  const teamGames = input.team_games ?? curPool.reduce((m, p) => Math.max(m, p.gp), 0);
  const w = !weights && curPool.length >= poolSize ? blendWeight(teamGames) : 0;
  if (w > 0)
    baseline = mixBaseline(baseline, buildAnyBaseline(curPool, codes, poolSize), w);
  const valueOf = weights ? (b) => pointsOf(weights, b) : (b) => anyValue(b, codes, baseline);
  const pickHorizon = input.basis_horizon ?? "pickup";
  const estimated = estimateAll(snapshot, reference, current, valueOf, pickHorizon);
  const pool = [...estimated.values()].sort((a, b) => b.value - a.value);
  if (pool.length < poolSize)
    throw new Error(`snapshot has only ${pool.length} players; need at least ${poolSize}`);
  const estimatedRos = pickHorizon === "rest_of_season" ? estimated : estimateAll(snapshot, reference, current, valueOf, "rest_of_season");
  const poolRos = estimatedRos === estimated ? pool : [...estimatedRos.values()].sort((a, b) => b.value - a.value);
  const recent = splitsFor(snapshot.recent, current);
  const engine = engineFor(codes, weights);
  const seed = input.seed ?? 1;
  const assumptions = [
    weights ? `This is a head-to-head points league. Points = ${Object.entries(weights).map(([c, x]) => `${x} x ${c}`).join(" + ")}. Players are valued on fantasy points per game (and so are typical opponents, wherever they stand in for leaguemates' real rosters); the side with more points in the week wins.` : `This league scores ${codes.join(", ")}. Players are valued on those categories only (and so are typical opponents, wherever they stand in for leaguemates' real rosters).`,
    `${formNote("rest_of_season", recent)} Positions are ignored. Week-to-week luck was measured on 2025-26 weekly results for each base stat (made and attempted shots, rebounds by kind, assists, steals, blocks, turnovers, fouls, minutes); double-doubles and triple-doubles are sampled game by game from each player's own rate.`,
    ...w > 0 ? [`League baseline: ${Math.round((1 - w) * 100)}% ${reference}, ${Math.round(w * 100)}% ${current} (season blend after ${teamGames} games).`] : []
  ];
  const scheduleWeek = (start) => scheduleWeeks(snapshot).find((x) => x.start === start);
  const gamesIn = (games) => (team) => games && team ? games[team] ?? 0 : DEFAULT_WEEK_GAMES;
  const names = [];
  const thisMonday = mondayOf(snapshot.generated_at);
  const wk0 = scheduleWeek(thisMonday);
  lineupSetting(input, input.matchup?.lineup_slots ?? input.waiver?.lineup_slots ?? input.trade?.lineup_slots);
  const myEntries = resolveList(input.roster, snapshot, estimatedRos, names);
  const myActive = myEntries.filter((e) => !e.il);
  const counted0 = Math.max(roster_spots, myActive.length);
  const seasonGames = gamesIn(null);
  const typical0 = typicalAnyOpponents(poolRos, { teams, rosterSpots: roster_spots }, roster_spots, seasonGames, { leagues: 300, seed });
  const openSpots0 = Math.max(0, roster_spots - myActive.length);
  const fillers0 = [];
  if (openSpots0 > 0) {
    const drafted = poolRos.slice(0, teams * roster_spots);
    const mean = Object.fromEntries(Object.keys(drafted[0].base).map((k) => [k, drafted.reduce((t, p) => t + p.base[k], 0) / drafted.length]));
    const value = drafted.reduce((t, p) => t + p.value, 0) / drafted.length;
    for (let i = 0;i < openSpots0; i++)
      fillers0.push({ base: mean, games: seasonGames(), value });
  }
  const mine0 = anyTotals([...myActive.map((e) => ({ base: e.base, games: seasonGames(e.team), value: e.value, positions: e.positions })), ...fillers0], counted0);
  const ranking = weights ? [] : codes.map((c) => {
    const mineV = categoryValue(c, mine0.t);
    const worse = typical0.filter((o) => isLowerCategory(c) ? categoryValue(c, o.t) > mineV : categoryValue(c, o.t) < mineV).length;
    const percentile = Math.round(100 * worse / typical0.length);
    return { category: c, band: band(percentile), percentile };
  }).sort((a, b) => b.percentile - a.percentile);
  const out = {
    custom_categories: true,
    categories_used: codes,
    snapshot: { generated_at: snapshot.generated_at, reference_season: snapshot.reference_season },
    league: input.league,
    names,
    ranking,
    assumptions,
    warnings: [],
    percentile_basis: percentileBasis({
      teams,
      leagues: 300,
      counted: myActive.length,
      week: false,
      daily: input.league.lineup_lock === "daily",
      il: input.roster.filter((r) => r.status === "IL").map((r) => {
        const h = resolvePlayer(r.name, snapshot.players);
        return h.status === "matched" ? h.player.name : r.name;
      })
    })
  };
  if (weights) {
    const mine = pointsOf(weights, mine0.t);
    const percentile = Math.round(100 * typical0.filter((o) => pointsOf(weights, o.t) < mine).length / typical0.length);
    out.points = { weights, expected_week_points: Math.round(mine * 10) / 10, percentile, band: band(percentile) };
  }
  if (input.matchup)
    out.matchup = runAnyMatchup(input, snapshot, codes, estimated, pool, engine, wk0, thisMonday, weights, (snap) => {
      const w = { lineup_slots: input.matchup.lineup_slots, horizon_weeks: 2, weeks: DROP_COST_WEEKS };
      return anyMoveSetup({ ...input, league: { ...input.league, lineup_lock: "daily" }, waiver: w, trade: undefined }, snap, codes, estimatedRos, poolRos, engine, seed, "rest_of_season");
    });
  if (input.waiver || input.trade) {
    for (const m of [input.waiver, input.trade])
      parsePunt(m?.punt, codes, Boolean(weights));
    if (input.waiver) {
      const live = out.matchup ? liveWaiverOf(input, out.matchup, (add, drop, alts) => liveMoveScore(runAnyMatchup(liveMoveInput(input, add, drop, alts), snapshot, codes, estimated, pool, engine, wk0, thisMonday, weights, undefined, true).daily, add.name, drop, alts), (adds, drops, o) => runAnyMatchup(livePlanInput(input, adds, drops, o), snapshot, codes, estimated, pool, engine, wk0, thisMonday, weights, undefined, true).daily?.stream_plan) : undefined;
      const snap = live ? afterMatchup(snapshot, live.periodEnd) : snapshot;
      const rosGuard = (end, ids) => {
        const w = { lineup_slots: input.waiver.lineup_slots, horizon_weeks: 2, weeks: DROP_COST_WEEKS };
        const ros = anyMoveSetup({ ...input, waiver: w, trade: undefined }, afterMatchup(snapshot, end), codes, estimatedRos, poolRos, engine, seed, "rest_of_season");
        return dropGuard(ros.env, resolveList(input.roster, snapshot, ros.estimated, []).filter((p) => ids.has(p.id)), ros.estimated, weeksAfter(snapshot, end, input.league.season_end));
      };
      out.waiver = waiverWith(input, snapshot, anyMoveSetup(input, snap, codes, estimated, pool, engine, seed, pickHorizon), out.matchup?.category_status?.categories, live, rosGuard);
    }
    if (input.trade) {
      const t = tradeStart(input, snapshot);
      out.trade = tradeWith(t.input, t.snapshot, anyMoveSetup(t.input, t.snapshot, codes, estimatedRos, poolRos, engine, seed, "rest_of_season"));
    }
  }
  out.warnings = [...leftOutWarnings([out.names, out.matchup?.names, out.waiver?.names, out.trade?.names]), ...(out.matchup?.so_far_notes ?? []).map((n) => `WARNING: ${n}`)];
  return out;
}
function anyMoveSetup(input, snapshot, codes, estimated, pool, engine, seed, horizonOf) {
  const { teams, roster_spots } = input.league;
  const common = input.waiver ?? input.trade;
  const { slots, slotList } = lineupSetting(input, common.lineup_slots);
  const horizon = Math.max(1, Math.min(4, common.horizon_weeks ?? 2));
  const simWeeks = common.weeks ?? 6000;
  const replacement = pool[teams * roster_spots - 1];
  const { trade: openSpot, waiver: waiverSpot } = openSpotValue(input, snapshot, pool, estimated);
  const scheduled = beforePlayoffs(input, untilSeasonEnd(input, movePeriods(input, scheduleWeeks(snapshot), mondayOf(snapshot.generated_at)).list)).slice(0, horizon);
  const assumptions = [`Categories scored: ${codes.join(", ")}.`, formNote(horizonOf, splitsFor(snapshot.recent, seasonLabel(startYear(input.reference ?? snapshot.reference_season) + 1)))];
  const useDaily = dailyMoves(input, snapshot, scheduled, assumptions);
  const real = leaguemateRosters(input, estimated, snapshot);
  const mk = (start, games, p, rosters) => {
    const long = p && p.weeks !== 1 ? p : undefined;
    const gamesFor = (team) => games && team ? games[team] ?? 0 : DEFAULT_WEEK_GAMES;
    const gamesOf = (e) => e.avail && start && games ? gamesWithAvailability(snapshot, e.team, start, gamesFor(e.team), e.avail, long?.end).games : gamesFor(e.team);
    const daily = useDaily ? moveDays(snapshot, start, gamesFor, long ? Math.round(long.weeks * 7) : 7) : undefined;
    return { start, gamesFor, gamesOf, ...long ? { periodWeeks: long.weeks } : {}, opponents: typicalAnyOpponents(pool, { teams, rosterSpots: roster_spots }, slots, gamesFor, { leagues: 150, seed, ...daily ? { daily: opponentDays(daily), chances: { dd: codes.includes("DD"), td: codes.includes("TD") } } : {}, ...rosters ?? real ? { rosters: rosters ?? real } : {} }), ...daily ? { daily } : {} };
  };
  const rw = realWeeks(input, snapshot, estimated, mk);
  const mkYou = rw ? rw.you : mk;
  const weeks = scheduled.length > 0 ? scheduled.map((x) => mkYou(x.start, x.games, x)) : [mkYou(null, null)];
  const gamesSource = scheduled.length > 0 ? "schedule" : "assumed";
  for (const x of scheduled)
    if (x.tbd_slots)
      assumptions.push(`WARNING: ${x.tbd_slots} game slot(s) in the ${x.weeks !== 1 ? `matchup period ${x.start} to ${x.end}` : `week of ${x.start}`} are still "TBD" in the NBA schedule, so some teams' game counts may be too low.${x.weeks !== 1 ? " They are counted for nobody: no player gets a game for them." : ""}`);
  assumptions.push(gamesSource === "schedule" ? `Averaged over ${weeks.length} week(s) starting ${weeks[0].start}, counting each player's real games from the NBA schedule.` : `No schedule in the data, so every player gets an average week of ${DEFAULT_WEEK_GAMES} games.`, `Each score is a weekly win chance (more categories won than lost) ${rw ? "against real teams (below)" : opponentsText(real?.length, `${weeks[0].opponents.length} teams from simulated ${teams}-team drafts on this league's categories, positions ignored for them`)}, ${simWeeks} simulated weeks with a fixed seed. ` + `A move is scored by re-running the same weeks with the roster changed. Injuries, rest days and lineup moves during the week are not modelled (except an injury status read from the league page). An empty lineup spot is filled by a replacement-level player.` + (slotList ? ` Your lineup uses the league's slots (${slotList.join(" ")}); each week the best-fitting lineup is used.` : ""));
  periodsNote(assumptions, scheduled);
  if (useDaily)
    dailyWording(assumptions, slots, slotList);
  const each = formatOf2(input.league).each;
  const env = { slots, ...slotList ? { slotList } : {}, weeks, simWeeks, seed, replacement, engine, ...useDaily ? { rosterSpots: roster_spots } : {}, ...each ? { eachCategory: each } : {} };
  const season = seasonSetup(input, snapshot, env, mkYou, assumptions);
  horizonWording(assumptions, season);
  const realSt = rw ? realSetup(input, snapshot, rw, mk, env, season, scheduled) : undefined;
  if (rw || real)
    for (let i = 0;i < assumptions.length; i++)
      assumptions[i] = assumptions[i].replace("Typical opponents are fielded the same way (positions ignored for them).", "The opponents' rosters are fielded the same way (positions ignored for them).");
  if (rw)
    assumptions.push(realOpponentsNote(rw, season ? season.weeksUsed : weeks.map((x) => x.start ?? "")));
  return { env, openSpot, waiverSpot, ...season ? { season } : {}, ...realSt ? { real: realSt } : {}, ...real && !rw ? { leaguemates: real.length } : {}, estimated, weeksUsed: weeks.map((x) => x.start ?? "assumed"), gamesSource, scheduleIncomplete: scheduled.some((x) => (x.tbd_slots ?? 0) > 0), assumptions, ...scheduled[0] && scheduled[0].weeks !== 1 ? { firstPeriod: { start: scheduled[0].start, end: scheduled[0].end } } : {} };
}
var ZERO_BASE = () => ({
  minutes: 0,
  fgm: 0,
  fga: 0,
  ftm: 0,
  fta: 0,
  fg3m: 0,
  fg3a: 0,
  oreb: 0,
  dreb: 0,
  ast: 0,
  stl: 0,
  blk: 0,
  turnovers: 0,
  pf: 0,
  dd: 0,
  td: 0
});
function runAnyMatchup(input, snapshot, codes, estimated, pool, engine, wk0, thisMonday, weights, rosSetup, gtdOff = false) {
  const m = input.matchup;
  const { teams, roster_spots } = input.league;
  const { slots, slotList } = lineupSetting(input, m.lineup_slots, "matchup.lineup_slots");
  const lineupSlots = slotList ?? slots;
  const assumptions = [formNote(input.basis_horizon ?? "pickup", splitsFor(snapshot.recent, seasonLabel(startYear(input.reference ?? snapshot.reference_season) + 1)))];
  const sfIn = m.so_far;
  const need = weights ? [] : neededStats(codes);
  const needShots = { fg: need.includes("fgm") || need.includes("fga"), ft: need.includes("ftm") || need.includes("fta") };
  const mp = matchupPeriod(input, snapshot, m.week_start ?? thisMonday, (m.week_start ?? thisMonday) === thisMonday ? wk0 : undefined);
  if (sfIn) {
    if (!m.opponent || m.opponent.length === 0)
      throw new Error("matchup.so_far needs a real matchup.opponent");
    if (sfIn.games_left) {
      for (const [t, n] of Object.entries(sfIn.games_left))
        if (!(Number.isInteger(n) && n >= 0 && n <= mp.maxLeft))
          throw new Error(`matchup.so_far.games_left: ${t} must be a whole number of games from 0 to ${mp.maxLeft}`);
    } else if (!(sfIn.remaining_share >= 0 && sfIn.remaining_share <= 1))
      throw new Error("matchup.so_far needs games_left, or remaining_share between 0 and 1");
    if (weights) {
      for (const side of [sfIn.you, sfIn.opponent])
        if (!(typeof side?.points === "number"))
          throw new Error("matchup.so_far: points must be a number for both sides (this is a points league)");
    }
    for (const side of [sfIn.you, sfIn.opponent])
      for (const k of ["fgm", "fga", "ftm", "fta"])
        if (side?.[k] !== undefined && !(typeof side[k] === "number" && side[k] >= 0))
          throw new Error(`matchup.so_far: ${k} must be a number of 0 or more`);
  }
  const prep = sfIn ? prepareSoFar(sfIn.you, sfIn.opponent, need, codes) : undefined;
  const soFarNotes = prep?.notes ?? [];
  const sfReady = sfIn && prep && !prep.unusable ? { ...sfIn, you: prep.you, opponent: prep.opponent } : undefined;
  const shotsKnown = { fg: needShots.fg && !prep?.shotsMissing.includes("fg"), ft: needShots.ft && !prep?.shotsMissing.includes("ft") };
  const notStarted = mp.period.start > asOfOf(input, snapshot);
  const liveScore = sfReady ? prep.shotsMissing.length ? "estimated" : liveScoreOf([sfReady.you, sfReady.opponent], shotsKnown) : notStarted ? "not_started" : "fresh-week";
  const sf = sfReady;
  if (sfIn && !sf && !notStarted)
    assumptions.push(FRESH_WEEK_NOTE);
  for (const n of soFarNotes)
    assumptions.push(`WARNING: ${n}`);
  const weekStart = mp.weekStart;
  const week = mp.week;
  const pw = mp.long ? { periodWeeks: mp.period.weeks } : {};
  const gamesFor = (team) => week && team ? week.games[team] ?? 0 : DEFAULT_WEEK_GAMES * mp.period.weeks;
  const tbd = mp.tbd;
  if (mp.tbdNote)
    assumptions.unshift(mp.tbdNote);
  else if (tbd > 0)
    assumptions.push(`WARNING: ${tbd} game slot(s) in the week of ${weekStart} are still "TBD" in the NBA schedule, so some teams' game counts may be too low. Treat these numbers as rougher.`);
  const span = mp.long ? `the matchup period ${mp.period.start} to ${mp.period.end} (${mp.period.days} days)` : `the week of ${weekStart}`;
  assumptions.push(week ? `Games per player come from the NBA schedule for ${span}. Injuries and rest days are not modelled.` : mp.long ? `No schedule for ${span} in the data, so every player gets an average of ${DEFAULT_WEEK_GAMES} games a week.` : `No schedule for the week of ${weekStart} in the data, so every player gets an average week of ${DEFAULT_WEEK_GAMES} games.`);
  const leftFor = (team) => sf?.games_left && team ? sf.games_left[team] ?? 0 : 0;
  const ctx = {
    snapshot,
    estimated,
    gamesFor,
    weekStart: week ? weekStart : null,
    ...mp.long ? { weekEnd: mp.period.end } : {},
    asOf: asOfOf(input, snapshot),
    ramp: input.ramp,
    scenarios: m.scenarios ?? [],
    slots: lineupSlots,
    daily: input.league.lineup_lock === "daily",
    ...sf?.games_left ? { leftFor } : {},
    assumptions,
    ...input.il_returns ? { ilReturns: input.league.roster_spots, weekOf: weekStart } : {}
  };
  const toAny = (r, games) => r.chosen.map((x) => ({ base: x.entry.base, games: games(x), value: x.entry.value, positions: x.positions }));
  const sideOf = (list, label, side, lineup) => {
    const res = resolveSide(list, label, side, { ...ctx, ...lineup ? { lineup } : {} });
    const players = toAny(res, (x) => countedGames(x));
    const totals = anyTotals(players, res.slots);
    let remaining = totals, share = 1;
    if (sf) {
      if (!sf.games_left) {
        remaining = scaledAny(totals, sf.remaining_share);
        share = sf.remaining_share;
      } else {
        remaining = anyTotals(toAny(res, (x) => countedLeft(x)), res.slots);
        const full = res.chosen.reduce((s, x) => s + countedGames(x), 0), rest = res.chosen.reduce((s, x) => s + countedLeft(x), 0);
        share = full > 0 ? Math.min(1, rest / full) : 1;
      }
    }
    let banked;
    if (sf) {
      const given = side === "you" ? sf.you : sf.opponent;
      const playedGames = sf.games_left ? (x) => Math.max(0, countedGames(x) - countedLeft(x)) : (x) => countedGames(x) * (1 - sf.remaining_share);
      const played = anyTotals(toAny(res, playedGames), res.slots).t;
      const { fg_pct: _a, ft_pct: _b, ...rest } = given;
      banked = { ...rest, ...bankedShooting(given, { fga: played.fga, fta: played.fta }) };
    }
    return { totals, remaining, share, names: res.names, rows: res.playerRows, res, banked };
  };
  const me = sideOf(input.roster, "your", "you", m.lineup);
  let opponents;
  let names = me.names;
  let opp;
  if (m.opponent && m.opponent.length > 0) {
    const o = opp = sideOf(m.opponent, "opponent", "opponent");
    opponents = [o.totals];
    names = [...me.names, ...o.names.map((n) => ({ ...n, input: `${n.input} (opponent)` }))];
  } else {
    const days = typicalOpponentDays(input, snapshot, week ? weekStart : null, gamesFor, mp.period.days);
    opponents = typicalAnyOpponents(pool, { teams, rosterSpots: roster_spots }, slots, gamesFor, { leagues: 300, seed: input.seed ?? 1, ...days ? { daily: days, chances: { dd: codes.includes("DD"), td: codes.includes("TD") } } : {} });
    assumptions.push(`Typical opponents: ${opponents.length} teams from 300 simulated ${teams}-team drafts on this league's categories, each playing its best ${slots} players${days ? " each day among those with a game" : ""}. Positions are ignored for them${slotList ? "; your team uses the league's real slots" : ""}.`);
  }
  const weeks = m.weeks ?? DEFAULT_WEEKS;
  const bank = (b) => ({ ...ZERO_BASE(), ...Object.fromEntries(Object.entries(b).filter(([, v]) => typeof v === "number")) });
  const each = weights ? undefined : formatOf2(input.league).each;
  const simOpts = { weeks, seed: input.seed ?? 1, slots, ...pw, ...each ? { eachCategory: each } : {} };
  const simulate = (totals, remaining, share, n = weeks, od) => {
    const o = { ...simOpts, weeks: n };
    const opps = od && !sf ? [od.remaining] : opponents;
    const oRem = od ? od.remaining : opp?.remaining, oShare = od ? od.share : opp?.share;
    if (weights) {
      const pp = sf && opp ? { me: { banked: sf.you.points, remaining, share }, opponent: { banked: sf.opponent.points, remaining: oRem, share: oShare } } : undefined;
      const pr = simulatePoints(totals, opps, weights, { ...o, ...pp ? { progress: pp } : {} });
      return { weekWin: pr.weekWin, weekTie: pr.weekTie, weekLoss: pr.weekLoss, categories: {}, distribution: [], pr };
    }
    const progress = sf && opp ? { me: { banked: bank(me.banked), remaining, share }, opponent: { banked: bank(opp.banked), remaining: oRem, share: oShare } } : undefined;
    return { ...simulateAny(totals, opps, codes, { ...o, ...progress ? { progress } : {} }), pr: undefined };
  };
  const r = simulate(me.totals, me.remaining, me.share);
  const pr = r.pr;
  let recommended;
  if (me.res.recommended) {
    const alt = resolveSide(input.roster, "your", "you", { ...ctx, assumptions: [] });
    const altTotals = anyTotals(toAny(alt, (x) => countedGames(x)), alt.slots);
    let altRemaining = altTotals, altShare = 1;
    if (sf) {
      if (!sf.games_left) {
        altRemaining = scaledAny(altTotals, sf.remaining_share);
        altShare = sf.remaining_share;
      } else {
        altRemaining = anyTotals(toAny(alt, (x) => countedLeft(x)), alt.slots);
        const full = alt.chosen.reduce((s, x) => s + countedGames(x), 0), rest = alt.chosen.reduce((s, x) => s + countedLeft(x), 0);
        altShare = full > 0 ? Math.min(1, rest / full) : 1;
      }
    }
    const ra = simulate(altTotals, altRemaining, altShare);
    recommended = { players: alt.chosen.map((x) => ({ name: x.entry.name, ...alt.slotOf.has(x) ? { slot: alt.slotOf.get(x) } : {} })), week_win_pct: Math.round(ra.weekWin * 100), ..."each" in ra && ra.each ? { expected_categories_won: r2(ra.each.score) } : {} };
    assumptions.push(`Your lineup is not the best fit for the slots by this model. The recommendation is shown with its ${each ? "expected categories won" : "win chance"}; the numbers above use the lineup you gave.`);
  }
  if (sf)
    assumptions.push(sf.games_left ? `The ${mp.long ? "matchup period" : "week"} is under way: stats already banked are kept, and the games still to play (your lineup has ${Math.round(me.share * 100)}% of its ${mp.long ? "period" : "week"} left, theirs ${Math.round(opp.share * 100)}%) are simulated from each player's own team games left. Games in progress or already counted by the league site must not be in the games left.` : `The week is under way: stats already banked are kept, and the remaining ${Math.round(sf.remaining_share * 100)}% of each team's games are simulated. Every player is assumed to have that same share of his week left, which is rough when a team's games are lopsided.`);
  if (liveScore === "estimated" && sf && liveScoreOf([sf.you, sf.opponent], shotsKnown) === "estimated") {
    const madeCount = neededStats(codes.filter((c) => c !== "FG%" && c !== "FT%")).some((k) => k === "fgm" || k === "ftm");
    assumptions.push(`LIVE SCORE ESTIMATED: ${ATTEMPTS_ESTIMATE_NOTE}${madeCount ? " Points and made-shot categories in this league are counted from those estimated made shots, so they are rougher than the other banked stats." : ""}`);
  }
  const outQ = outQuestion(me.res, opp?.res);
  const availabilityApplied = [...me.res.rows, ...opp?.res.rows ?? []].some((x) => x.lost > 0 || x.av);
  if (availabilityApplied)
    assumptions.push("Some players' games were changed by an injury status read from the league page or by a scenario you gave. Scenarios and a return day are your assumptions, not measured facts; a ramp-up after a return (default 80% output for 3 games) is also an assumption.");
  let categoryStatus;
  if (opp && !weights && !m.daily?.stream?.moves_only && !m.daily?.stream?.plan_only) {
    const prog = (x) => sf ? { banked: bank(x.banked), remaining: x.remaining, share: x.share } : { banked: ZERO_BASE(), remaining: x.totals, share: 1 };
    const avail = resolveAvailability(input.availability, snapshot.players);
    const faLeft = (team) => sf?.games_left ? leftFor(team) : sf ? gamesFor(team) * sf.remaining_share : gamesFor(team);
    const adds = input.league.lineup_lock === "weekly" ? 0 : Math.min(m.daily?.stream?.adds_left ?? DEFAULT_TEST_ADDS, DEFAULT_TEST_ADDS);
    const free = adds > 0 ? testPool(estimated, { teams, roster_spots }, [...me.res.rows, ...opp.res.rows].map((x) => x.entry.id), avail, snapshot, m.daily?.stream?.candidates) : [];
    const has = (k) => !OPTIONAL_FIELD[k] || free.some((e) => e.averages[OPTIONAL_FIELD[k]] !== undefined);
    const untested = new Set(free.length ? codes.filter((c) => !neededStats([c]).every(has)) : []);
    const pool = free.map((e) => anyTotals([{ base: e.base, games: faLeft(e.team), value: e.value }], 1));
    const scale = luckScale(slots) * (mp.long ? periodLuck(mp.period.weeks) : 1);
    const sharePlayed = sf ? Math.max(0, Math.min(1 - me.share, 1 - opp.share)) : 0;
    categoryStatus = {
      share_played: Math.round(sharePlayed * 100) / 100,
      adds_tested: adds,
      categories: classifyWith({
        categories: codes,
        chance: r.categories,
        me: prog(me),
        opponent: prog(opp),
        pool,
        adds,
        sharePlayed,
        scale,
        simulate: (a, b) => simulateAny(a.remaining, [b.remaining], codes, { ...simOpts, progress: { me: a, opponent: b } }).categories
      }, anyStatusOps(untested))
    };
  }
  let daily;
  if (m.daily) {
    if (m.daily.from && m.daily.from > weekStart && !sf)
      throw new Error("matchup.daily.from is later than the week's start: give matchup.so_far with the stats already banked");
    const zero = () => ({ t: ZERO_BASE(), ddGames: [], tdGames: [] });
    const engine = {
      empty: zero,
      plus: (x, y) => {
        const o = zero();
        for (const k of Object.keys(o.t))
          o.t[k] = x.t[k] + y.t[k];
        o.ddGames = [...x.ddGames, ...y.ddGames];
        o.tdGames = [...x.tdGames, ...y.tdGames];
        return o;
      },
      dayTotals: (ps) => anyTotals(ps.map((p) => ({ base: p.entry.base, games: p.weight, value: p.entry.value, positions: p.positions })), lineupSlots),
      outcome: (remaining, share, n, od) => {
        const s = simulate(sf ? me.totals : remaining, remaining, share, n, od);
        return { win: s.weekWin, ...s.pr ? { expected: { you: s.pr.expectedMe, opponent: s.pr.expectedOpponent } } : { distribution: s.distribution, categories: s.categories, ..."categoryTies" in s ? { ties: s.categoryTies } : {}, ..."each" in s && s.each ? { each: s.each } : {} } };
      }
    };
    const guard = m.daily.stream && rosSetup ? () => {
      const st = rosSetup(afterMatchup(snapshot, mp.period.end));
      return dropGuard(st.env, resolveList(input.roster, snapshot, st.estimated, []), st.estimated, weeksAfter(snapshot, mp.period.end, input.league.season_end));
    } : undefined;
    daily = runDaily(input, snapshot, m, {
      ...categoryStatus ? { categoryStatus: categoryStatus.categories } : {},
      me: me.res,
      weekStart,
      ...mp.long ? { weekEnd: mp.period.end } : {},
      lineupSlots,
      weeks,
      engine,
      estimated,
      gamesFor,
      asOf: ctx.asOf,
      hasBanked: Boolean(sf),
      assumptions,
      ...opp ? { opp: opp.res } : {},
      weeklyWin: r.weekWin,
      ...sf?.games_left ? { gamesLeft: leftFor } : {},
      ...sf ? { live: { you: sf.you, opponent: sf.opponent } } : {},
      ...guard ? { guard } : {},
      il: injuredList(input, snapshot)
    });
  }
  if (mp.long)
    assumptions.push(PERIOD_LUCK_NOTE(mp.period));
  assumptions.push(`Week-to-week luck is measured on 2025-26 weekly results after removing game counts. ${weeks} simulated weeks, fixed seed. The simulation does not model ${availabilityApplied ? "other injuries, " : "injuries, "}lineup moves or streaming during the week${daily ? " except in the daily section" : ""}. ${weights ? "The side with more fantasy points wins; equal points are a tie." : "A week is won with more categories than the opponent; equal counts are a tie."}`);
  const pct = (x) => Math.round(x * 100);
  const out = {
    week_start: week ? weekStart : null,
    ...mp.long ? { matchup_period: { start: mp.period.start, end: mp.period.end, days: mp.period.days } } : {},
    games_source: week ? "schedule" : "assumed",
    schedule_incomplete: tbd > 0,
    opponent: m.opponent && m.opponent.length > 0 ? "roster" : "typical",
    lineup_slots: slots,
    weeks,
    so_far_counted: Boolean(sf),
    live_score: liveScore,
    ...soFarNotes.length ? { so_far_notes: soFarNotes } : {},
    categories_used: codes,
    categories: weights ? {} : Object.fromEntries(codes.map((c) => [c, pct(r.categories[c])])),
    ...pr ? { expected_points: { you: Math.round(pr.expectedMe * 10) / 10, opponent: Math.round(pr.expectedOpponent * 10) / 10, margin: Math.round((pr.expectedMe - pr.expectedOpponent) * 10) / 10 } } : {},
    week_win_pct: pct(r.weekWin),
    week_tie_pct: pct(r.weekTie),
    week_loss_pct: pct(r.weekLoss),
    ..."each" in r && r.each ? { each_category: eachOut(r.each, r.categoryTies, codes), each_category_prob: r.each } : {},
    distribution_pct: r.distribution.map(pct),
    rosters: { you: me.rows, ...opp ? { opponent: opp.rows } : {} },
    lineup_source: m.lineup && m.lineup.length > 0 ? "user" : "recommended",
    ...recommended ? { recommended_lineup: recommended } : {},
    availability_applied: availabilityApplied,
    ...outQ ? { out_players: outQ } : {},
    ...daily ? { daily } : {},
    week_win_prob: r.weekWin,
    week_tie_prob: r.weekTie,
    ...categoryStatus ? { category_status: categoryStatus } : {},
    names,
    assumptions,
    players_basis: playersBasis([input.roster, m.opponent, m.daily?.stream?.candidates], snapshot, estimated)
  };
  const gtd = gtdOff ? [] : gtdChecks({
    roster: input.roster,
    snapshot,
    asOf: ctx.asOf,
    weekStart: week ? weekStart : null,
    periodEnd: mp.period.end,
    gamesFor,
    daily: Boolean(daily),
    base: out,
    sitting: (name, date) => runAnyMatchup(sitOne(input, name, date), snapshot, codes, estimated, pool, engine, wk0, thisMonday, weights, undefined, true)
  });
  if (gtd.length) {
    out.gtd = gtd;
    if (daily)
      daily.gtd_lines = gtd.flatMap((g) => g.lines);
  }
  const gtdLines = gtd.flatMap((g) => g.lines);
  const soFarCard = prep?.cardNotes ?? [];
  const card = buildMatchupCard(out, {
    snapshot,
    periodEnd: mp.period.end,
    asOf: ctx.asOf,
    me: me.res,
    ...opp ? { opp: opp.res } : {},
    gamesFor,
    points: Boolean(weights),
    categoryOrder: codes,
    ...m.week_label ? { weekLabel: m.week_label } : {},
    ...m.opponent_name ? { opponentName: m.opponent_name } : {},
    ...gtdLines.length || soFarCard.length || outQ ? { notes: [...outQ?.question ? [outQ.question] : [], ...outQ?.lines ?? [], ...soFarCard, ...gtdLines] } : {}
  });
  const lineup_card = daily ? buildLineupCard(daily, { ...input.team_name ? { teamName: input.team_name } : {}, ...m.week_label ? { weekLabel: m.week_label } : {}, asOf: ctx.asOf, slots: lineupSlots, scheduleIncomplete: tbd > 0 }) : undefined;
  const streaming_card = daily ? buildDailyStreamingCard(daily, { ...input.team_name ? { teamName: input.team_name } : {}, ...m.week_label ? { weekLabel: m.week_label } : {}, scheduleIncomplete: tbd > 0, ...categoryStatus ? { status: categoryStatus.categories } : {}, ...soFarCard.length ? { notes: soFarCard } : {} }) : undefined;
  const whatIf = whatIfLine(me.res, opp?.res);
  if (whatIf) {
    for (const k of [card, lineup_card, streaming_card])
      if (k)
        k.what_if = whatIf;
  }
  return { ...out, card, ...lineup_card ? { lineup_card } : {}, ...streaming_card ? { streaming_card } : {} };
}

// src/draft.ts
var r13 = (x) => Math.round(x * 10) / 10;
var r22 = (x) => Math.round(x * 100) / 100;
var r3 = (x) => Math.round(x * 1000) / 1000;
function snakeTeam(pick, teams) {
  const round = Math.floor(pick / teams), k = pick % teams;
  return round % 2 === 0 ? k : teams - 1 - k;
}
function zOf(base, c, bl) {
  const d = categoryDefinition(c), b = bl[c];
  const lin = (x) => Object.entries(x).reduce((s, [k, w]) => s + w * base[k], 0);
  const z = d.den ? (lin(d.num) - b.ratio * lin(d.den)) / b.std : (lin(d.num) - b.mean) / b.std;
  return isLowerCategory(c) ? -z : z;
}
function draftValues(input, snapshot) {
  const { league } = input;
  const points = league.scoring ? parseWeights(league.scoring) : undefined;
  const codes = points ? Object.keys(points) : league.categories ? parseCategories(league.categories) : [...STANDARD_NINE];
  const fmt = formatOf2(league);
  const reference = input.reference ?? snapshot.reference_season;
  const current = seasonLabel(startYear(reference) + 1);
  const recent = splitsFor(snapshot.recent, current);
  const seasonGames = seasonGamesOf(snapshot.players, current);
  const needed = neededStats(codes);
  const est = [];
  for (const p of snapshot.players) {
    const e = estimateForm(p, { reference, current, horizon: "rest_of_season", recent, seasonGames });
    if (!e.averages)
      continue;
    let base;
    try {
      base = baseOf({ ...e.averages, min: e.averages.min ?? 0 }, needed);
    } catch {
      continue;
    }
    est.push({ id: p.id, name: p.name, base, gp: e.effectiveGames, mpg: e.averages.min ?? 0 });
  }
  const poolSize = league.teams * league.roster_spots;
  let players;
  let weights;
  if (points) {
    players = est.map((x) => {
      const v = pointsOf(points, x.base);
      return { id: x.id, name: x.name, base: x.base, fr: v, fv: v };
    });
  } else {
    const bl = buildAnyBaseline(est, codes, poolSize);
    weights = Object.fromEntries(codes.map((c) => [c, fvWeight(c)]));
    players = est.map((x) => {
      const k = codes.map((c) => weights[c] * zOf(x.base, c, bl));
      return { id: x.id, name: x.name, base: x.base, fv: k.reduce((s, v) => s + v, 0), fr: minusOne(codes.map((c) => weights[c] * squashZ(zOf(x.base, c, bl)))) };
    });
  }
  return {
    players,
    codes,
    ...points ? { points } : {},
    ...weights ? { weights } : {},
    ...fmt.each ? { each: fmt.each } : {},
    ...fmt.note ? { formatNote: fmt.note } : {},
    untracked: league.scoring ? untrackedScoring(league.scoring) : []
  };
}
var nameOf = (r) => typeof r === "string" ? r : r.name;
function draftHelp(input, snapshot) {
  const t0 = Date.now();
  const { league, draft } = input;
  const { teams, roster_spots } = league;
  if (!Number.isInteger(teams) || teams < 4 || teams > 30)
    throw new Error("league.teams must be a whole number from 4 to 30");
  if (!Number.isInteger(roster_spots) || roster_spots < 5 || roster_spots > 20)
    throw new Error("league.roster_spots must be a whole number from 5 to 20");
  if (!draft || !Number.isInteger(draft.my_slot) || draft.my_slot < 1 || draft.my_slot > teams)
    throw new Error(`draft.my_slot must be your first-round pick, 1 to ${teams}`);
  if (!Array.isArray(draft.picks))
    throw new Error("draft.picks must list every pick made so far, in order ([] before the first pick)");
  const total = teams * roster_spots;
  const me = draft.my_slot - 1;
  const now = draft.picks.length;
  if (now >= total)
    throw new Error("the draft is over: every roster spot is filled");
  if (snakeTeam(now, teams) !== me) {
    let k = now;
    while (k < total && snakeTeam(k, teams) !== me)
      k++;
    throw new Error(`pick ${now + 1} is not yours: your next pick is ${k + 1} (${k - now} picks from now). Ask again when you are on the clock.`);
  }
  const V = draftValues(input, snapshot);
  const assumptions = [], warnings = [];
  if (V.formatNote)
    warnings.push(`WARNING: ${V.formatNote}`);
  if (V.untracked.length)
    assumptions.push(`Scoring stats we have no data for are left out: ${V.untracked.join(", ")}.`);
  const byId = new Map(V.players.map((p) => [p.id, p]));
  const taken = new Set;
  const rosters = Array.from({ length: teams }, () => []);
  const notValued = [];
  const myRoster = [];
  draft.picks.forEach((r, i) => {
    const t = snakeTeam(i, teams);
    const m = resolvePlayer(nameOf(r), snapshot.players);
    const p = m.status === "matched" ? byId.get(m.player.id) : undefined;
    if (p)
      taken.add(p.id);
    rosters[t].push(p ?? null);
    if (t === me) {
      myRoster.push({ name: p?.name ?? nameOf(r), valued: Boolean(p) });
      if (!p)
        notValued.push(nameOf(r));
    }
  });
  const pos = new Map;
  const setPos = (name, raw) => {
    const m = resolvePlayer(name, snapshot.players);
    const ps = parsePositions(raw);
    if (m.status === "matched" && ps)
      pos.set(m.player.id, ps);
  };
  for (const [n, raw] of Object.entries(draft.my_positions ?? {}))
    setPos(n, raw);
  for (const r of draft.picks)
    if (typeof r !== "string" && r.positions)
      setPos(r.name, r.positions);
  let availableIds;
  if (draft.available?.length) {
    availableIds = new Set;
    for (const a of draft.available) {
      const m = resolvePlayer(a.name, snapshot.players);
      if (m.status === "matched" && byId.has(m.player.id) && !taken.has(m.player.id)) {
        availableIds.add(m.player.id);
        if (a.positions)
          setPos(a.name, a.positions);
      }
    }
  }
  const slotList = league.slots ? parseSlots(league.slots) : undefined;
  const nSlots = slotList?.length ?? roster_spots;
  const free = V.players.filter((p) => !taken.has(p.id) && (!availableIds || availableIds.has(p.id)));
  const byFr = [...V.players].sort((a, b) => b.fr - a.fr);
  const repl = byFr[Math.min(byFr.length - 1, total - 1)];
  const stand = (p) => p ?? { ...repl, id: -1, name: "replacement level" };
  const nCand = Math.max(1, Math.min(draft.candidates ?? 10, free.length));
  const cands = [...free].sort((a, b) => b.fv - a.fv).slice(0, nCand);
  if (cands.length === 0)
    throw new Error("no available player is in the data");
  const remainingPicks = total - now;
  const keep = Math.min(free.length, remainingPicks + 3 * teams);
  const poolFr = [...free].sort((a, b) => b.fr - a.fr).slice(0, keep);
  const poolFv = [...free].sort((a, b) => b.fv - a.fv).slice(0, keep);
  const simPool = [...new Set([...poolFr, ...poolFv, ...cands])];
  const useSlots = Boolean(slotList) && rosters[me].every((p) => p !== null && pos.has(p.id)) && simPool.every((p) => pos.has(p.id));
  const mySlots = useSlots ? slotList : nSlots;
  if (slotList && !useSlots)
    assumptions.push(`Your lineup is the best ${nSlots} players, positions not checked: positions were not given for every player (give the draft room's available list with positions to use the league's slots).`);
  if (useSlots)
    assumptions.push(`Your lineup is filled by the league's slots (${slotList.join(" ")}), positions from the draft room; leaguemates' lineups are their best ${nSlots}, positions not checked.`);
  const leagues = Math.max(4, Math.min(draft.leagues ?? 120, 2000));
  const weeks = Math.max(10, Math.min(draft.weeks ?? 150, 5000));
  const seed = draft.seed ?? 1;
  const g = DEFAULT_WEEK_GAMES;
  const asAny = (p, mine) => ({ base: p.base, games: g, value: p.fv, ...mine && useSlots && pos.has(p.id) ? { positions: pos.get(p.id) } : {} });
  const nextMine = (() => {
    let k = now + 1;
    while (k < total && snakeTeam(k, teams) !== me)
      k++;
    return k < total ? k : null;
  })();
  const score = (myList, opps, s) => {
    const mine = anyTotals(myList.map((p) => asAny(p, true)), mySlots);
    const o = opps.map((r) => anyTotals(r.map((p) => asAny(p, false)), nSlots));
    if (V.points)
      return 100 * simulatePoints(mine, o, V.points, { weeks, seed: s, slots: nSlots }).weekWin;
    const r = simulateAny(mine, o, V.codes, { weeks, seed: s, slots: nSlots, ...V.each ? { eachCategory: V.each } : {} });
    return V.each ? r.each.score : 100 * r.weekWin;
  };
  const frOrder = [...simPool].sort((a, b) => b.fr - a.fr);
  const fvOrder = [...simPool].sort((a, b) => b.fv - a.fv);
  const results = cands.map(() => []);
  const thereNext = cands.map(() => 0);
  for (let l = 0;l < leagues; l++) {
    for (let ci = 0;ci < cands.length; ci++) {
      const c = cands[ci];
      const rand = mulberry32(seed * 1000003 + l * 7919 + 17);
      const gone = new Set([c.id]);
      const team = rosters.map((r) => r.map(stand));
      team[me].push(c);
      const pickFrom = (order) => {
        const top = [];
        for (let i = 0;i < order.length && top.length < DEFAULT_PICK_WEIGHTS.length; i++)
          if (!gone.has(order[i].id))
            top.push(order[i]);
        const p = top[pickIndex(top.length, DEFAULT_PICK_WEIGHTS, rand)];
        gone.add(p.id);
        return p;
      };
      for (let k = now + 1;k < total; k++) {
        const t = snakeTeam(k, teams);
        team[t].push(pickFrom(t === me ? fvOrder : frOrder));
      }
      results[ci].push(score(team[me], team.filter((_, i) => i !== me), seed * 7 + l));
    }
  }
  if (nextMine !== null) {
    for (let l = 0;l < leagues; l++) {
      const rand = mulberry32(seed * 1000003 + l * 7919 + 17);
      const gone = new Set([cands[0].id]);
      for (let k = now + 1;k < nextMine; k++) {
        const top = [];
        for (let i = 0;i < frOrder.length && top.length < DEFAULT_PICK_WEIGHTS.length; i++)
          if (!gone.has(frOrder[i].id))
            top.push(frOrder[i]);
        gone.add(top[pickIndex(top.length, DEFAULT_PICK_WEIGHTS, rand)].id);
      }
      cands.forEach((c, ci) => {
        if (ci > 0 && !gone.has(c.id))
          thereNext[ci]++;
      });
    }
  }
  const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const means = results.map(mean);
  let best = 0;
  means.forEach((m, i) => {
    if (m > means[best])
      best = i;
  });
  const se = results.map((xs) => {
    const d = xs.map((x, l) => x - results[best][l]), md = mean(d);
    return Math.sqrt(d.reduce((s, x) => s + (x - md) ** 2, 0) / Math.max(1, d.length - 1) / d.length);
  });
  const round = (x) => V.each ? r22(x) : r13(x);
  const out = cands.map((c, i) => ({
    rank: 0,
    name: c.name,
    ...pos.has(c.id) ? { positions: pos.get(c.id) } : {},
    fantasy_value: r22(c.fv),
    fantasy_ranking: r22(c.fr),
    score: round(means[i]),
    gap: round(means[i] - means[best]),
    gap_noise: V.each ? r3(se[i]) : r13(se[i]),
    tied_with_best: i === best || means[best] - means[i] <= 2 * se[i],
    ...nextMine !== null && i > 0 ? { there_next_pick: Math.round(100 * thereNext[i] / leagues) / 100 } : {}
  }));
  const order = out.map((_, i) => i).sort((a, b) => means[b] - means[a]);
  const ranked = order.map((i, k) => ({ ...out[i], rank: k + 1 }));
  const tieGroup = ranked.filter((c) => c.tied_with_best).map((c) => c.name);
  const scoredBy = V.points ? "week_win_pct_points" : V.each ? "expected_categories" : "week_win_pct";
  assumptions.push(V.points ? "Shortlist: the best available by fantasy points per game in your league's scoring." : "Shortlist: the best available by Fantasy Value (category scores times fixed weights, `weights`: points, rebounds and assists count fully; steals, shooting percentages and turnovers least, because their weekly gaps are mostly luck).", `Each candidate: the rest of the draft finished ${leagues} times with him on your roster. Leaguemates take one of the best few left by ${V.points ? "points per game" : "Fantasy Ranking (Fantasy Value without each player's worst category, as a ranking list shows them)"}; your later picks one of the best few by ${V.points ? "points per game" : "Fantasy Value"}. Every candidate sees the same random draws.`, `Each finished league: your team against the others over ${weeks} simulated weeks at ${g} games per player, with the measured weekly luck. Values are rest-of-season form (before opening night: last season).`, "Not modelled: real drafters follow host rankings and ADP, not our values; future injuries; trades and role changes after the draft. Rookies have no NBA line and are not valued.");
  if (V.points)
    assumptions.push("Points leagues: in the back-test (docs/draft-help.md) the simulation's pick was not clearly better than simply taking the best available by points per game (+2 week-win points on average over three seasons, inside the noise). Treat the candidates inside a few points of each other as equal.");
  if (notValued.length)
    warnings.push(`Not in the data (not valued): ${notValued.join(", ")}. Each is counted as a replacement-level player.`);
  const unit = V.points || !V.each ? "week win chance" : "expected categories won a week";
  const tieText = tieGroup.length > 1 ? `; ${tieGroup.slice(1).join(", ")} ${tieGroup.length === 2 ? "is" : "are"} within the noise of him` : "";
  const say = `Pick ${now + 1}: ${ranked[0].name} adds the most to your season-long ${unit}${tieText}. Numbers are simulated drafts and weeks, not a guarantee.`;
  return {
    kind: "draft_help",
    pick: { overall: now + 1, round: Math.floor(now / teams) + 1, your_next: nextMine === null ? null : nextMine + 1, picks_until_next: nextMine === null ? null : nextMine - now },
    scored_by: scoredBy,
    ...V.points ? {} : { categories_used: V.codes },
    ...V.weights ? { weights: Object.fromEntries(Object.entries(V.weights).map(([k, v]) => [k, r22(v)])) } : {},
    candidates: ranked,
    top_choice: ranked[0].name,
    tie_group: tieGroup,
    your_roster: myRoster,
    not_valued: notValued,
    lineup: useSlots ? "slots" : "best_n",
    sims: { leagues, weeks, candidates: cands.length, ms: Date.now() - t0 },
    assumptions,
    warnings,
    say
  };
}

// src/stale.ts
var STALE_DAYS = 2;
var dayMs = 86400000;
var dayOf = (d) => Date.parse(d.slice(0, 10) + "T00:00:00Z");
var daysOld = (generatedAt, asOf) => Math.round((dayOf(asOf) - dayOf(generatedAt)) / dayMs);
function inSeason(snapshot, asOf) {
  const days = Object.keys(snapshot.schedule?.days ?? {}).sort();
  if (!days.length)
    return true;
  const t = dayOf(asOf);
  return t >= dayOf(days[0]) - 7 * dayMs && t <= dayOf(days[days.length - 1]);
}
var staleNote = (n) => `Data is ${n} days old.`;
var MONTHS7 = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
var bundledNote = (generatedAt) => `Offline copy of the data, from ${MONTHS7[Number(generatedAt.slice(5, 7)) - 1]} ${Number(generatedAt.slice(8, 10))}.`;
function cardsOf(out) {
  const o = out;
  const sub = (k, ...names) => names.map((n) => o[k]?.[n]);
  return [
    o.team_card,
    o.standings_card,
    ...sub("matchup", "card", "lineup_card", "streaming_card"),
    ...sub("waiver", "card", "streaming_card"),
    ...sub("trade", "card"),
    ...sub("outlook", "card")
  ].filter((c) => Boolean(c));
}
var addNote = (out, note) => {
  for (const c of cardsOf(out)) {
    c.notes ??= [];
    if (!c.notes.includes(note))
      c.notes.unshift(note);
  }
};
function markStale(out, snapshot, asOf) {
  const n = daysOld(snapshot.generated_at, asOf);
  if (n <= STALE_DAYS || !inSeason(snapshot, asOf) || out.stale_data)
    return;
  out.stale_data = { days_old: n };
  (out.warnings ??= []).unshift(`WARNING: the data is ${n} days old (from ${snapshot.generated_at.slice(0, 10)}): injuries, minutes and roles may have changed since. Tell the user before any number.`);
  addNote(out, staleNote(n));
}
function markBundled(out, snapshot) {
  if (out.snapshot)
    out.snapshot.source = "bundled";
  (out.warnings ??= []).unshift(`WARNING: the download failed, so this uses the copy of the data bundled with the plugin, from ${snapshot.generated_at.slice(0, 10)}. Tell the user.`);
  addNote(out, bundledNote(snapshot.generated_at));
}

// src/card-roto.ts
var MAX_ROWS2 = 6;
function notesOf(o) {
  const notes = [...o.warnings];
  if (o.basis.shooting_counts === "estimated")
    notes.push(SHOOTING_NOTE);
  return notes;
}
function buildRotoTradeCard(o, give, get) {
  const t = o.trade;
  if (t.unresolved?.length)
    return { kind: "roto-trade", header: { partner: t.partner, teams: o.league.teams, categories: o.categories_used.length, give, get }, unresolved: t.unresolved.map(unresolvedQuestion), notes: [] };
  const y = t.you;
  const top = o.basis.top;
  return {
    kind: "roto-trade",
    header: { partner: t.partner, teams: o.league.teams, categories: o.categories_used.length, give, get },
    headline: { delta_expected_points: y.delta_expected_points, before: y.before.expected_points, after: y.after.expected_points },
    place: { before: y.before.expected_place, after: y.after.expected_place },
    first: { before: y.before.first_pct, after: y.after.first_pct },
    top: { n: top, before: y.before.top_pct, after: y.after.top_pct },
    ...y.punt_fit ? { punt: { punted: y.punt_fit.punted, before: y.punt_fit.expected_points_before, after: y.punt_fit.expected_points_after, delta_expected_points: y.punt_fit.delta_expected_points } } : {},
    ...t.out_no_date ? (() => {
      const od = t.out_no_date, a = od.if_out_a_month.you;
      return { out_a_month: { players: od.players, back_next_week: od.back_next_week, return_date: od.out_a_month, delta_expected_points: a.delta_expected_points, before: a.before.expected_points, after: a.after.expected_points } };
    })() : {},
    partner_delta_expected_points: t.partner_side.delta_expected_points,
    categories: o.categories_used.filter((k) => (k in y.categories_delta)).map((k) => ({ name: k, delta: y.categories_delta[k] })),
    notes: [...notesOf(o), ...t.veto_note ? [t.veto_note.text] : []]
  };
}
function topCategories2(d, order, skip = []) {
  const list = order.filter((k) => (k in d) && !skip.includes(k) && d[k] !== 0).map((k) => ({ name: k, delta: d[k] }));
  list.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  return list.slice(0, 2).filter((c, i) => i === 0 || Math.abs(c.delta) >= 0.5);
}
var NONE_SCORED = "No free agents were scored, so this does not say whether a pickup would help. Send the free-agent lists and run it again.";
function buildRotoWaiverCard(o, teamName) {
  const w = o.waiver;
  const punted = w.punt_fit?.punted;
  const helping = w.moves.filter((m) => m.delta_expected_points > 0);
  const rows = helping.slice(0, MAX_ROWS2).map((m) => ({
    add: m.add,
    drop: m.drop,
    delta_expected_points: m.delta_expected_points,
    delta_first_pct: m.delta_first_pct,
    delta_top_pct: m.delta_top_pct,
    categories: topCategories2(m.categories_delta, o.categories_used, punted),
    ...m.punt_fit ? { punt_delta_expected_points: m.punt_fit.delta_expected_points } : {}
  }));
  const noGain = w.moves.length - helping.length;
  const b = w.baseline;
  return {
    kind: "roto-waiver",
    header: { team: teamName ?? o.team_check.team, categories: o.categories_used.length },
    baseline: { ...b, top: o.basis.top, ...w.punt_fit ? { punt: { punted: w.punt_fit.punted, expected_points: w.punt_fit.baseline_expected_points } } : {} },
    rows,
    more: Math.max(0, helping.length - rows.length),
    ...noGain && rows.length ? { left_out: `${noGain} other${noGain === 1 ? "" : "s"} add${noGain === 1 ? "s" : ""} nothing.` } : {},
    ...w.scored === 0 ? { none: NONE_SCORED } : w.none_improve || rows.length === 0 ? { none: "No pickup raises your expected roto points." } : {},
    notes: [...notesOf(o), ...helping.slice(0, MAX_ROWS2).flatMap((m) => m.risk ? [`Risk: ${m.risk}`] : []), ...w.doubtful_skipped?.length ? [doubtfulSkipNote(w.doubtful_skipped)] : []]
  };
}
var ROTO_CSS = `
.fa-card .fa-swap{display:grid;grid-template-columns:auto 1fr;gap:4px 12px;font-size:14px;margin-top:12px}
.fa-card .fa-swap span:nth-child(odd){color:var(--fa-muted)}
.fa-card .fa-hl{display:flex;align-items:flex-end;gap:12px 32px;flex-wrap:wrap}
.fa-card .fa-besides{display:flex;flex-direction:column;gap:8px}
.fa-card .fa-mid{font-size:22px;font-weight:500;line-height:1.2}
.fa-card .fa-up{color:var(--fa-win)}.fa-card .fa-down{color:var(--fa-loss)}
.fa-card .fa-div{position:relative;height:8px;background:var(--fa-soft);border-radius:4px}
.fa-card .fa-div::after{content:"";position:absolute;left:50%;top:-3px;bottom:-3px;width:1px;background:var(--fa-muted)}
.fa-card .fa-div .fa-fill{position:absolute;top:0;bottom:0}
.fa-card .fa-wlist{border-top:1px solid var(--fa-line);padding-top:4px}
.fa-card .fa-wrow{padding:10px 0;border-bottom:1px solid var(--fa-line)}
.fa-card .fa-wrow:last-child{border-bottom:0}
.fa-card .fa-wtop{display:flex;justify-content:space-between;align-items:baseline;gap:12px;font-size:14px;margin-bottom:6px}
.fa-card .fa-wname small{color:var(--fa-muted);font-size:12px;margin-right:6px;font-variant-numeric:tabular-nums}
.fa-card .fa-wdrop{color:var(--fa-muted)}
.fa-card .fa-wnum{font-variant-numeric:tabular-nums;font-weight:500;white-space:nowrap}
.fa-card .fa-wmeta{font-size:12px;color:var(--fa-muted);margin-top:6px;display:flex;gap:4px 14px;flex-wrap:wrap}
.fa-card .fa-wmeta b{font-weight:500;color:var(--fa-text)}
.fa-card .fa-wmeta b.fa-up{color:var(--fa-win)}.fa-card .fa-wmeta b.fa-down{color:var(--fa-loss)}
.fa-card .fa-wnone{font-size:16px;font-weight:500;border-top:1px solid var(--fa-line);padding-top:14px}
.fa-card .fa-wline{font-size:12px;color:var(--fa-muted);margin-top:10px}
`;
var dir3 = (d) => d > 0 ? "fa-up" : d < 0 ? "fa-down" : "";
var signed22 = (x) => x > 0 ? `+${x.toFixed(2)}` : x < 0 ? `−${(-x).toFixed(2)}` : "0.00";
var rp = (d) => `${signed(d)} roto points`;
var pct = (x) => `${x.toFixed(1)}%`;
var notesHtml = (n) => n.length ? `<ul class="fa-notes">${n.map((x) => `<li>${esc(cap(x))}</li>`).join("")}</ul>` : "";
var wrap = (html, notes) => `<div class="fa-card"><style>${CSS.trim()}${TEAM_CSS}${ROTO_CSS}</style>${html}${notesHtml(notes)}</div>`;
function renderRotoTradeCard(card) {
  const h = card.header;
  let html = `<div class="fa-head"><span>Trade with ${esc(h.partner)}</span><span class="fa-pill">roto, ${h.categories} categories</span></div>`;
  if (card.unresolved?.length)
    return wrap(html + card.unresolved.map((q) => `<div class="fa-mid">${esc(q)}</div>`).join(""), card.notes);
  html += `<div class="fa-swap"><span>You give</span><span>${esc(h.give.join(", "))}</span><span>You get</span><span>${esc(h.get.join(", "))}</span></div>`;
  const hl = card.headline;
  const placeDir = dir3(card.place.before - card.place.after);
  const mid = (cls, big, label) => `<div><div class="fa-mid ${cls}">${big}</div><div class="fa-label">${label}</div></div>`;
  const oa = card.out_a_month;
  const back = oa ? `, ${oa.players.join(", ")} back ${short(oa.back_next_week)}` : "";
  html += `<div class="fa-hl"><div><div class="fa-big ${dir3(hl.delta_expected_points)}">${rp(hl.delta_expected_points)}</div><div class="fa-label">Expected roto points, rest of season${esc(back)}: ${num(hl.before)} → ${num(hl.after)}</div></div>` + `<div class="fa-besides">${oa ? mid(dir3(oa.delta_expected_points), rp(oa.delta_expected_points), `Out a month (back ${short(oa.return_date)}): ${num(oa.before)} → ${num(oa.after)}`) : ""}${mid(placeDir, `${num(card.place.before)} → ${num(card.place.after)}`, `Expected place out of ${h.teams}`)}</div></div>`;
  const sub = [
    `<span>First <b>${pct(card.first.before)} → ${pct(card.first.after)}</b></span>`,
    `<span>Top ${card.top.n} <b>${pct(card.top.before)} → ${pct(card.top.after)}</b></span>`,
    `<span>${esc(h.partner)} <b class="${dir3(card.partner_delta_expected_points)}">${rp(card.partner_delta_expected_points)}</b></span>`
  ];
  if (card.punt)
    sub.push(`<span>With your stated punt (${esc(card.punt.punted.join(", "))}) <b class="${dir3(card.punt.delta_expected_points)}">${signed22(card.punt.delta_expected_points)}</b>: ${num(card.punt.before)} → ${num(card.punt.after)}</span>`);
  html += `<div class="fa-sub">${sub.join("")}</div>`;
  if (card.categories.length) {
    const scale = Math.max(1, ...card.categories.map((c) => Math.abs(c.delta)));
    html += `<div class="fa-rowlabel">Change in expected roto points by category (of ${h.teams})</div><div class="fa-rows">${card.categories.map((c) => {
      const w = Math.min(50, Math.abs(c.delta) / scale * 50);
      const tone = c.delta > 0 ? "win" : c.delta < 0 ? "loss" : "even";
      return `<span>${esc(c.name)}</span><div class="fa-div"><div class="fa-fill fa-${tone}" style="${c.delta >= 0 ? "left" : "right"}:50%;width:${w.toFixed(1)}%"></div></div><span class="fa-pct ${dir3(c.delta)}">${signed22(c.delta)}</span>`;
    }).join("")}</div>`;
  }
  return wrap(html, card.notes);
}
function renderRotoWaiverCard(card) {
  const { header: h, baseline: b } = card;
  let html = `<div class="fa-head"><span>${esc(h.team)} · rest of season</span><span class="fa-pill">roto, ${h.categories} categories</span></div>`;
  html += `<div class="fa-label" style="margin-top:12px">As the roster stands</div><div class="fa-sub" style="margin-top:4px"><span>Expected roto points <b>${num(b.expected_points)}</b></span><span>Expected place <b>${num(b.expected_place)}</b></span><span>First <b>${pct(b.first_pct)}</b></span><span>Top ${b.top} <b>${pct(b.top_pct)}</b></span>` + (b.punt ? `<span>With your stated punt (${esc(b.punt.punted.join(", "))}) <b>${num(b.punt.expected_points)}</b></span>` : "") + `</div>`;
  if (card.none) {
    html += `<div class="fa-wnone">${esc(card.none)}</div>`;
  } else {
    const scale = Math.max(...card.rows.map((r) => r.delta_expected_points), 0.5);
    html += `<div class="fa-rowlabel">Change in your expected roto points, rest of season</div><div class="fa-wlist">` + card.rows.map((r, i) => {
      const w = Math.min(100, r.delta_expected_points / scale * 100);
      const meta = [
        `<span>First <b class="${dir3(r.delta_first_pct)}">${signed(r.delta_first_pct)}</b></span>`,
        `<span>Top ${b.top} <b class="${dir3(r.delta_top_pct)}">${signed(r.delta_top_pct)}</b></span>`
      ];
      if (r.categories.length)
        meta.push(`<span>${r.categories.map((c) => `${esc(c.name)} <b class="${dir3(c.delta)}">${signed22(c.delta)}</b>`).join(", ")}</span>`);
      if (r.punt_delta_expected_points !== undefined)
        meta.push(`<span>With your stated punt <b class="${dir3(r.punt_delta_expected_points)}">${signed22(r.punt_delta_expected_points)}</b></span>`);
      return `<div class="fa-wrow"><div class="fa-wtop"><span class="fa-wname"><small>${i + 1}</small>Add ${esc(r.add)} <span class="fa-wdrop">→ ${r.drop === null ? "open roster spot" : `drop ${esc(r.drop)}`}</span></span>` + `<span class="fa-wnum fa-up">${signed(r.delta_expected_points)}</span></div>` + `<div class="fa-track"><div class="fa-fill fa-win" style="width:${w.toFixed(1)}%"></div></div><div class="fa-wmeta">${meta.join("")}</div></div>`;
    }).join("") + `</div>`;
    html += `<div class="fa-wline">First and top ${b.top}: change in chance, in percentage points.</div>`;
    if (card.more)
      html += `<div class="fa-wline">${card.more} more pickup${card.more === 1 ? "" : "s"} ranked below these.</div>`;
  }
  if (card.left_out)
    html += `<div class="fa-wline">${esc(card.left_out)}</div>`;
  return wrap(html, card.notes);
}

// src/rotoluck.ts
var ROTO_GAMES_K = 25;
var ROTO_LEAGUE_RATE = [[0.05, -0.07], [0.22, 0.33], [0.36, 0.42], [0.52, 0.55], [0.68, 0.66], [0.83, 0.68]];
var ROTO_GAMES_SD = { a: 1.942, b: 0.0053 };
var ROTO_LUCK_AB = {
  minutes: { a: 0.071, b: 0.022 },
  fgm: { a: 0.126, b: 0.04 },
  fga: { a: 0.103, b: 0.036 },
  ftm: { a: 0.229, b: 0.071 },
  fta: { a: 0.215, b: 0.067 },
  fg3m: { a: 0.199, b: 0.073 },
  fg3a: { a: 0.12, b: 0.057 },
  oreb: { a: 0.261, b: 0.058 },
  dreb: { a: 0.155, b: 0.04 },
  ast: { a: 0.192, b: 0.05 },
  stl: { a: 0.278, b: 0.058 },
  blk: { a: 0.361, b: 0.083 },
  turnovers: { a: 0.19, b: 0.055 },
  pf: { a: 0.171, b: 0.029 }
};
var ROTO_LUCK_CORRELATION = [
  [1, 0.568, 0.626, 0.314, 0.312, 0.379, 0.472, 0.225, 0.509, 0.428, 0.272, 0.208, 0.381, 0.269],
  [0.568, 1, 0.85, 0.353, 0.357, 0.527, 0.495, 0.144, 0.352, 0.256, 0.154, 0.158, 0.28, 0.138],
  [0.626, 0.85, 1, 0.428, 0.422, 0.487, 0.668, 0.153, 0.368, 0.299, 0.138, 0.198, 0.345, 0.109],
  [0.314, 0.353, 0.428, 1, 0.962, 0.099, 0.206, 0.19, 0.201, 0.154, 0.061, 0.091, 0.196, 0.053],
  [0.312, 0.357, 0.422, 0.962, 1, 0.085, 0.187, 0.206, 0.216, 0.164, 0.054, 0.088, 0.201, 0.043],
  [0.379, 0.527, 0.487, 0.099, 0.085, 1, 0.813, -0.048, 0.156, 0.169, 0.1, 0.087, 0.116, 0.086],
  [0.472, 0.495, 0.668, 0.206, 0.187, 0.813, 1, -0.025, 0.201, 0.208, 0.103, 0.147, 0.194, 0.071],
  [0.225, 0.144, 0.153, 0.19, 0.206, -0.048, -0.025, 1, 0.164, 0.068, 0.051, 0.064, 0.069, 0.131],
  [0.509, 0.352, 0.368, 0.201, 0.216, 0.156, 0.201, 0.164, 1, 0.333, 0.146, 0.19, 0.257, 0.11],
  [0.428, 0.256, 0.299, 0.154, 0.164, 0.169, 0.208, 0.068, 0.333, 1, 0.17, 0.114, 0.314, -0.016],
  [0.272, 0.154, 0.138, 0.061, 0.054, 0.1, 0.103, 0.051, 0.146, 0.17, 1, 0.057, 0.152, 0.083],
  [0.208, 0.158, 0.198, 0.091, 0.088, 0.087, 0.147, 0.064, 0.19, 0.114, 0.057, 1, 0.101, 0.097],
  [0.381, 0.28, 0.345, 0.196, 0.201, 0.116, 0.194, 0.069, 0.257, 0.314, 0.152, 0.101, 1, 0.127],
  [0.269, 0.138, 0.109, 0.053, 0.043, 0.086, 0.071, 0.131, 0.11, -0.016, 0.083, 0.097, 0.127, 1]
];

// src/roto.ts
function rankPoints(values, lower) {
  const better = (a, b) => lower ? a < b : a > b;
  const eps = 0.000000001;
  return values.map((v) => {
    let worse = 0, equal = 0;
    for (const w of values) {
      if (Math.abs(w - v) <= eps * Math.max(1, Math.abs(v)))
        equal++;
      else if (better(v, w))
        worse++;
    }
    return worse + (equal + 1) / 2;
  });
}
function rotoPoints(values, lower) {
  const byCategory = values.map((v, c) => rankPoints(v, lower[c]));
  const teams = values[0]?.length ?? 0;
  const total = Array.from({ length: teams }, (_, t) => byCategory.reduce((s, row) => s + row[t], 0));
  return { total, byCategory };
}
var interp = (table, x) => {
  if (x <= table[0][0])
    return table[0][1];
  for (let i = 1;i < table.length; i++) {
    const [x1, y1] = table[i], [x0, y0] = table[i - 1];
    if (x <= x1)
      return y0 + (y1 - y0) * (x - x0) / (x1 - x0);
  }
  return table[table.length - 1][1];
};
var MIN_LEAGUE_RATE = 0.3;
function expectedShare(gamesPlayed, teamGamesSoFar, teamGamesLeft) {
  const total = teamGamesSoFar + teamGamesLeft;
  const frac = total > 0 ? teamGamesLeft / total : 1;
  const rate = Math.max(MIN_LEAGUE_RATE, interp(ROTO_LEAGUE_RATE, frac));
  const s = (gamesPlayed + ROTO_GAMES_K * rate) / (Math.max(0, teamGamesSoFar) + ROTO_GAMES_K);
  return Math.min(1, Math.max(0, s));
}
var gamesSd = (teamGamesLeft) => teamGamesLeft > 0 ? Math.sqrt(ROTO_GAMES_SD.a * teamGamesLeft + ROTO_GAMES_SD.b * teamGamesLeft ** 2) : 0;
var hashInts = (...xs) => {
  let h = 2654435769;
  for (const x of xs) {
    h = Math.imul(h ^ (x | 0), 2246822507);
    h ^= h >>> 13;
    h = Math.imul(h, 3266489909);
    h ^= h >>> 16;
  }
  return h >>> 0;
};
var gaussian2 = (rand) => {
  let u = 0;
  while (u === 0)
    u = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
};
var idKey = (id) => Math.floor(id * 1000003);
function cholesky2(m) {
  const n = m.length;
  const L = Array.from({ length: n }, () => Array(n).fill(0));
  for (let i = 0;i < n; i++)
    for (let j = 0;j <= i; j++) {
      let s = m[i][j];
      for (let k = 0;k < j; k++)
        s -= L[i][k] * L[j][k];
      if (i === j) {
        if (s <= 0)
          throw new Error("ROTO_LUCK_CORRELATION is not positive definite");
        L[i][j] = Math.sqrt(s);
      } else
        L[i][j] = s / L[j][j];
    }
  return L;
}
var CHOL = cholesky2(ROTO_LUCK_CORRELATION);
var BASE_KEYS2 = Object.keys(zeroBase());
function prepareRoto(teams, codes, opts = {}) {
  if (teams.length < 2)
    throw new Error("a roto league needs at least 2 teams");
  const luck = opts.luck ?? true;
  const sims = luck ? opts.sims ?? 3000 : 1;
  const seed = opts.seed ?? 1;
  const lower = codes.map((c) => isLowerCategory(c));
  const C = codes.length;
  function row(team, s, ti) {
    const rest = zeroBase();
    let played = 0, n = 0;
    for (const p of team.players) {
      const G = p.teamGamesLeft, E = G * p.expShare;
      const games = luck && G > 0 ? Math.min(G, Math.max(0, E + gamesSd(G) * gaussian2(mulberry32(hashInts(seed, s, 7, idKey(p.id)))))) : E;
      for (const k of BASE_KEYS2)
        rest[k] += p.base[k] * games;
      if (G > 0) {
        played += games;
        n++;
      }
    }
    if (luck && n > 0) {
      const rng = mulberry32(hashInts(seed, s, 11, ti));
      const z = LUCK_STATS.map(() => gaussian2(rng));
      const perGame = Math.max(1, played / n);
      const scale = Math.sqrt(LUCK_REFERENCE_SLOTS / n);
      LUCK_STATS.forEach((k, i) => {
        const c = CHOL[i].reduce((sum, v, j) => sum + v * z[j], 0);
        const ab = ROTO_LUCK_AB[k];
        rest[k] = Math.max(0, rest[k] * (1 + Math.sqrt(ab.a * ab.a / perGame + ab.b * ab.b) * scale * c));
      });
      rest.dd = Math.max(0, rest.dd + Math.sqrt(rest.dd) * gaussian2(rng));
      rest.td = Math.max(0, rest.td + Math.sqrt(rest.td) * gaussian2(rng));
    }
    return codes.map((code) => {
      const b = team.banked[code] ?? { num: 0 };
      const part = categoryParts(code, rest);
      if (part.den === undefined)
        return b.num + part.num;
      const den = (b.den ?? 0) + part.den;
      return den > 0 ? (b.num + part.num) / den : 0;
    });
  }
  const cache = teams.map((t, ti) => Array.from({ length: sims }, (_, s) => row(t, s, ti)));
  const T = teams.length;
  return {
    codes,
    evaluate(overrides) {
      const rows = teams.map((_, ti) => overrides?.has(ti) ? Array.from({ length: sims }, (_, s) => row(overrides.get(ti), s, ti)) : cache[ti]);
      const points = Array(T).fill(0), place = Array.from({ length: T }, () => Array(T).fill(0));
      const catPts = Array.from({ length: T }, () => Array(C).fill(0)), finals = Array.from({ length: T }, () => Array(C).fill(0));
      for (let s = 0;s < sims; s++) {
        const total = Array(T).fill(0);
        for (let c = 0;c < C; c++) {
          const vals = rows.map((r) => r[s][c]);
          const rp = rankPoints(vals, lower[c]);
          for (let t = 0;t < T; t++) {
            total[t] += rp[t];
            catPts[t][c] += rp[t];
            finals[t][c] += vals[t];
          }
        }
        for (let t = 0;t < T; t++) {
          points[t] += total[t];
          let above = 0, equal = 0;
          for (let u = 0;u < T; u++) {
            if (Math.abs(total[u] - total[t]) < 0.000000001)
              equal++;
            else if (total[u] > total[t])
              above++;
          }
          for (let p = above;p < above + equal; p++)
            place[t][p] += 1 / equal;
        }
      }
      return {
        sims,
        codes,
        teams: teams.map((t, ti) => {
          const name = (overrides?.get(ti) ?? t).name;
          const pl = place[ti].map((x) => x / sims);
          return {
            name,
            expectedPoints: points[ti] / sims,
            expectedPlace: pl.reduce((s, x, p) => s + x * (p + 1), 0),
            place: pl,
            categoryPoints: catPts[ti].map((x) => x / sims),
            finalValues: finals[ti].map((x) => x / sims)
          };
        })
      };
    }
  };
}

// src/analyzeRoto.ts
var band2 = (frac) => frac >= 0.85 ? "elite" : frac >= 0.6 ? "strong" : frac >= 0.4 ? "neutral" : "weak";
var r14 = (x) => Math.round(x * 10) / 10;
var r23 = (x) => Math.round(x * 100) / 100;
var COMPONENT = {
  minutes: "MIN",
  fgm: "FGM",
  fga: "FGA",
  ftm: "FTM",
  fta: "FTA",
  fg3m: "3PM",
  fg3a: "3PA",
  oreb: "OREB",
  dreb: "DREB",
  ast: "AST",
  stl: "STL",
  blk: "BLK",
  turnovers: "TO",
  pf: "PF",
  dd: "DD",
  td: "TD"
};
function roto_projectAverages(p, reference, current, recent = null, seasonGames) {
  const e = estimateForm(p, { reference, current, horizon: "rest_of_season", recent, seasonGames });
  if (!e.averages)
    return null;
  return { averages: e.averages, confidence: e.confidence, effectiveGames: e.effectiveGames, ...e.basis ? { basis: e.basis } : {} };
}
var lastDay = (snapshot) => {
  const days = Object.keys(snapshot.schedule?.days ?? {}).sort();
  return days.length ? days[days.length - 1] : null;
};
function gamesLeftWith(dates, av) {
  if (!av)
    return dates.length;
  const back = av.returnDate;
  let n = 0, played = 0;
  for (const d of dates) {
    if (d >= av.outFrom && (back === null || d < back))
      continue;
    const inRamp = !!(av.ramp && back && d >= back && played < av.ramp.games);
    played++;
    n += inRamp ? av.ramp.share : 1;
  }
  return n;
}
function analyzeRoto(input, snapshotIn) {
  const lg = input.league;
  if (lg.scoring)
    throw new Error("roto leagues score categories: give league.categories (or none for the standard nine), not league.scoring");
  if (input.matchup)
    throw new Error("a roto league has no weekly matchup: ask for the team check, a waiver add or a trade");
  if (input.outlook)
    throw new Error("outlook is for head-to-head leagues; the roto team check already gives the finish chances for the rest of the season");
  const codes = lg.categories ? parseCategories(lg.categories) : [...STANDARD_NINE];
  const standings = lg.standings;
  if (!Array.isArray(standings) || standings.length < 4)
    throw new Error("a roto league needs league.standings: every team's name and season totals (at least 4 teams)");
  const meIdx = standings.findIndex((s) => s.me);
  if (meIdx < 0 || standings.filter((s) => s.me).length !== 1)
    throw new Error("mark your own team in league.standings with me: true (exactly one)");
  if (new Set(standings.map((s) => s.team)).size !== standings.length)
    throw new Error("league.standings: team names must be different");
  for (const [i, s] of standings.entries())
    if (i !== meIdx && (!Array.isArray(s.roster) || s.roster.length === 0))
      throw new Error(`league.standings: ${s.team} needs its roster (every team's roster is read to project the rest of the season)`);
  const snapshot = withScheduleDays(input, snapshotIn);
  const asOf = asOfOf(input, snapshot);
  const reference = input.reference ?? snapshot.reference_season;
  const current = seasonLabel(startYear(reference) + 1);
  const opt = input.roto ?? {};
  const top = Math.max(1, Math.min(standings.length, Math.floor(opt.top ?? 3)));
  const sims = Math.max(200, Math.floor(opt.sims ?? 3000));
  const moveSims = Math.max(200, Math.min(sims, 1500));
  const seed = input.seed ?? 1;
  const seasonEnd = opt.season_end ?? lastDay(snapshot);
  let gamesSource = "schedule";
  const hasDays = !!snapshot.schedule?.days && seasonEnd !== null;
  if (!hasDays && !opt.games_left)
    throw new Error("roto needs the games left: the data file's day-by-day NBA schedule (schedule.days) or roto.games_left per team");
  if (!hasDays)
    gamesSource = "given";
  const teamDates = (team) => {
    if (!team)
      return null;
    if (hasDays)
      return gameDays(snapshot, team, asOf, seasonEnd) ?? [];
    return opt.games_left[team] ?? null;
  };
  const teamLeft = (team) => {
    const d = teamDates(team);
    return d === null ? 0 : typeof d === "number" ? d : d.length;
  };
  const teamsWithGames = [...new Set(snapshot.players.map((p) => p.team).filter((t) => !!t))];
  const avgLeft = teamsWithGames.length ? teamsWithGames.reduce((s, t) => s + teamLeft(t), 0) / teamsWithGames.length : 0;
  const played = new Map;
  for (const p of snapshot.players) {
    const c = p.seasons.find((s) => s.season === current);
    if (p.team && c)
      played.set(p.team, Math.max(played.get(p.team) ?? 0, c.gp));
  }
  const gpOf = new Map;
  for (const p of snapshot.players)
    gpOf.set(p.id, p.seasons.find((s) => s.season === current)?.gp ?? 0);
  const estimated = new Map;
  const recent = splitsFor(snapshot.recent, current), seasonGames = seasonGamesOf(snapshot.players, current);
  for (const p of snapshot.players) {
    const e = roto_projectAverages(p, reference, current, recent, seasonGames);
    if (!e)
      continue;
    estimated.set(p.id, { id: p.id, name: p.name, averages: e.averages, team: p.team, value: 0, confidence: e.confidence, effectiveGames: e.effectiveGames, base: baseOf(e.averages, []), ...e.basis ? { basis: e.basis } : {} });
  }
  const names = [];
  const notes = [];
  const noTeam = new Set;
  const toPlayer = (e) => {
    const dates = teamDates(e.team);
    let left, teamLeftN;
    if (dates === null) {
      left = teamLeftN = Math.round(avgLeft);
      if (!e.team)
        noTeam.add(e.name);
    } else if (typeof dates === "number") {
      left = teamLeftN = dates;
      if (e.avail)
        notes.push(`${e.name}: no day-by-day schedule, so his injury window is not applied`);
    } else {
      left = gamesLeftWith(dates, e.avail);
      teamLeftN = dates.length;
    }
    const n0 = e.team && played.get(e.team) || input.team_games || 0;
    const share = expectedShare(gpOf.get(e.id) ?? 0, n0, teamLeftN);
    return { id: e.id, base: e.base, teamGamesLeft: left, expShare: share };
  };
  const ctx = { asOf, ramp: input.ramp, notes };
  const rosterOf = (list, suffix = "") => resolveList(list, snapshot, estimated, names, suffix, ctx);
  const entries = standings.map((s, i) => rosterOf(i === meIdx ? input.roster : s.roster, i === meIdx ? "" : ` (${s.team})`));
  let estimatedShooting = false;
  const bankedOf = (ti) => {
    const s = standings[ti];
    const totals = new Map;
    for (const [k, v] of Object.entries(s.totals ?? {})) {
      const c = categoryCode(k);
      if (!c)
        continue;
      if (!Number.isFinite(v))
        throw new Error(`league.standings: ${s.team}: ${k} must be a number`);
      totals.set(c, v);
    }
    const out = {};
    for (const c of codes) {
      const rk = ratioKeys(c);
      if (!rk) {
        if (!totals.has(c))
          throw new Error(`league.standings: ${s.team} has no ${c} total`);
        out[c] = { num: totals.get(c) };
        continue;
      }
      const nC = COMPONENT[rk.num], dC = COMPONENT[rk.den];
      if (totals.has(nC) && totals.has(dC)) {
        out[c] = { num: totals.get(nC), den: totals.get(dC) };
        continue;
      }
      if (!totals.has(c))
        throw new Error(`league.standings: ${s.team} needs ${nC} and ${dC} (or the ${c} value) for ${c}`);
      const den = entries[ti].reduce((sum, e) => sum + e.base[rk.den] * (gpOf.get(e.id) ?? 0), 0);
      const raw = totals.get(c);
      const ratio = c.endsWith("%") ? asFraction(raw) : raw;
      out[c] = { num: ratio * den, den };
      estimatedShooting = true;
    }
    return out;
  };
  const teams = standings.map((s, ti) => ({ name: s.team, banked: bankedOf(ti), players: entries[ti].map(toPlayer) }));
  const lowerFlags = codes.map((c) => isLowerCategory(c));
  const N = teams.length;
  const value = (t, c) => {
    const b = t.banked[c];
    return b.den !== undefined ? b.den > 0 ? b.num / b.den : 0 : b.num;
  };
  const current_ = rotoPoints(codes.map((c) => teams.map((t) => value(t, c))), lowerFlags);
  const sim = prepareRoto(teams, codes, { sims, seed });
  const base = sim.evaluate();
  const finish = (r, ti) => ({
    expected_points: r14(r.teams[ti].expectedPoints),
    expected_place: r14(r.teams[ti].expectedPlace),
    first_pct: r14(100 * r.teams[ti].place[0]),
    top_pct: r14(100 * r.teams[ti].place.slice(0, top).reduce((s, x) => s + x, 0))
  });
  const me = base.teams[meIdx];
  const categories = codes.map((c, ci) => ({
    category: c,
    current_total: r23(value(teams[meIdx], c)),
    current_rank: N + 1 - current_.byCategory[ci][meIdx],
    projected_total: r23(me.finalValues[ci]),
    expected_rank: r14(N + 1 - me.categoryPoints[ci]),
    expected_points: r14(me.categoryPoints[ci]),
    band: band2((me.categoryPoints[ci] - 1) / (N - 1))
  }));
  const table = base.teams.map((t, ti) => ({ team: t.name, current_points: r14(current_.total[ti]), ...(() => {
    const f = finish(base, ti);
    return { expected_points: f.expected_points, expected_place: f.expected_place, first_pct: f.first_pct, top_pct: f.top_pct, finish_pct: t.place.map((x) => r14(100 * x)) };
  })() })).sort((a, b) => b.expected_points - a.expected_points);
  const assumptions = [
    `Roto: every team is ranked in each of ${codes.join(", ")} on season totals; best of ${N} teams earns ${N} points, worst 1, tied teams split the points, most points wins. Finish chances come from ${sims} simulated rest-of-seasons with a fixed seed.`,
    `Each team's final totals = the totals so far + each player's per-game averages x games he is expected to play. ${formNote("rest_of_season", recent)} Percentages and ratios are computed from made and attempted counts.`,
    `Games left come from the NBA schedule (${gamesSource === "schedule" ? `${asOf} to ${seasonEnd}` : "the games_left you gave"}). Each player is expected to play a share of them: his games so far shrunk toward the league rate for this point of the season (an ASSUMPTION measured on 2025-26 and calibrated in the back-test, not a prediction about any one player). A known injury window or return date from the league page removes those games; a ramp-up after a return (default 80% output for 3 games) is also an assumption.`,
    `Luck was measured on 2025-26: how many games each player really plays, and per-game variation of each base stat, with their correlations. It shrinks as fewer games remain, but a large part stays (injuries and role changes).`,
    `Other teams hold the rosters you gave: no trades, adds or drops by them are modelled. Not modelled: a bench or daily lineup limits (every rostered player counts), games-played caps, positions, injured-list rules, and the playoffs.`,
    estimatedShooting ? `SHOOTING ESTIMATED: the host gave only percentages for some teams, so banked attempts were estimated as each rostered player's per-game attempts x games played this season. This is rougher than the made and attempted counts; the back-test measures how rough.` : `Made and attempted counts were given, so percentage categories are exact up to now.`,
    ...noTeam.size ? [`No NBA team in the data for ${[...noTeam].join(", ")}: an average number of games left is used for them.`] : [],
    ...notes
  ];
  const out = {
    roto: true,
    categories_used: codes,
    snapshot: { generated_at: snapshot.generated_at, reference_season: snapshot.reference_season },
    league: { teams: N, roster_spots: lg.roster_spots, format: "roto" },
    basis: { as_of: asOf, season_end: seasonEnd ?? "given", top, sims, shooting_counts: estimatedShooting ? "estimated" : "exact", games_source: gamesSource },
    names,
    warnings: [],
    assumptions,
    team_check: {
      team: teams[meIdx].name,
      current_points: r14(current_.total[meIdx]),
      expected_points: r14(me.expectedPoints),
      expected_place: r14(me.expectedPlace),
      finish_pct: me.place.map((x) => r14(100 * x)),
      first_pct: finish(base, meIdx).first_pct,
      top_pct: finish(base, meIdx).top_pct,
      categories,
      table
    }
  };
  const wPunt = parsePunt(input.waiver?.punt, codes), tPunt = parsePunt(input.trade?.punt, codes);
  const withoutPunt = (r, ti, punted) => r.teams[ti].expectedPoints - punted.reduce((s, c) => s + r.teams[ti].categoryPoints[codes.indexOf(c)], 0);
  for (const p of [wPunt, tPunt])
    if (p)
      assumptions.push(`Punt fit uses the categories you stated you punt (${p.join(", ")}): it is your expected roto points with them left out of your total, and the change in each other category. This is your stated strategy, not a finding. Places and finish chances are not recomputed for it; the overall numbers do not change.`);
  const moveSim = input.waiver || input.trade ? prepareRoto(teams, codes, { sims: moveSims, seed }) : null;
  const moveBase = moveSim?.evaluate();
  const delta = (a, ti, b) => {
    const x = finish(a, ti), y = finish(b, ti);
    return { delta_expected_points: r23(x.expected_points - y.expected_points), delta_first_pct: r14(x.first_pct - y.first_pct), delta_top_pct: r14(x.top_pct - y.top_pct) };
  };
  const catDelta = (a, ti, b) => Object.fromEntries(codes.map((c, ci) => [c, r23(a.teams[ti].categoryPoints[ci] - b.teams[ti].categoryPoints[ci])]));
  let candList;
  if (input.waiver && moveSim && moveBase) {
    const w = input.waiver;
    const mine = entries[meIdx], myPlayers = teams[meIdx].players;
    const openSpot = mine.length < lg.roster_spots;
    const moves = [];
    const wNames = [];
    const avail = resolveAvailability(input.availability, snapshot.players);
    candList = w.candidates ?? [];
    let poolInfo;
    if (w.candidate_lists) {
      const built = buildPool(w.candidate_lists, {
        targets: parseTargets(w.targets, codes) ?? [],
        exclude: avail.excludeKeys,
        games: (c) => {
          const h = resolvePlayer(c.name, snapshot.players);
          const e = h.status === "matched" ? estimated.get(h.player.id) : undefined;
          return e?.team ? teamLeft(e.team) : undefined;
        },
        value: (c) => {
          const h = resolvePlayer(c.name, snapshot.players);
          return h.status === "matched" ? estimated.get(h.player.id)?.value : undefined;
        }
      });
      candList = built.candidates;
      poolInfo = built.info;
    }
    const dq = withoutDoubtful(candList);
    candList = dq.kept;
    const doubtfulSkipped = [...new Set([...poolInfo?.doubtful ?? [], ...dq.doubtful])];
    if (doubtfulSkipped.length)
      assumptions.push(doubtfulSkipNote(doubtfulSkipped));
    const mineIds = new Set(mine.map((e) => e.id));
    const seen = new Set;
    for (const cand of candList) {
      const [ce] = resolveList([cand], snapshot, estimated, wNames, " (candidate)", ctx);
      if (!ce || mineIds.has(ce.id) || avail.exclude.has(ce.id) || seen.has(ce.id))
        continue;
      seen.add(ce.id);
      const add = toPlayer(ce);
      let best = null;
      const options = [...openSpot ? [null] : [], ...mine.map((_, i) => i)];
      for (const d of options) {
        const roster = d === null ? [...myPlayers, add] : myPlayers.map((p, i) => i === d ? add : p);
        const r = moveSim.evaluate(new Map([[meIdx, { ...teams[meIdx], players: roster }]]));
        const dl = delta(r, meIdx, moveBase);
        const mv = {
          add: ce.name,
          drop: d === null ? null : mine[d].name,
          expected_points: finish(r, meIdx).expected_points,
          ...dl,
          categories_delta: catDelta(r, meIdx, moveBase),
          ...wPunt ? { punt_fit: { expected_points: r14(withoutPunt(r, meIdx, wPunt)), delta_expected_points: r23(withoutPunt(r, meIdx, wPunt) - withoutPunt(moveBase, meIdx, wPunt)) } } : {}
        };
        if (!best || mv.delta_expected_points > best.delta_expected_points)
          best = mv;
      }
      if (best && cand.injury && taggedQuestionable(cand.injury))
        best.risk = questionableRisk(ce.name, cand.injury);
      if (best)
        moves.push(best);
    }
    names.push(...wNames);
    moves.sort((a, b) => b.delta_expected_points - a.delta_expected_points);
    out.waiver = {
      baseline: finish(moveBase, meIdx),
      moves: moves.slice(0, Math.max(1, w.top ?? 8)),
      none_improve: moves.length > 0 && moves.every((m) => m.delta_expected_points <= 0),
      scored: moves.length,
      ...poolInfo ? { pool: { ...poolInfo, simulated: moves.length } } : {},
      ...doubtfulSkipped.length ? { doubtful_skipped: doubtfulSkipped } : {},
      ...wPunt ? { punt_fit: { punted: wPunt, baseline_expected_points: r14(withoutPunt(moveBase, meIdx, wPunt)) } } : {}
    };
  }
  let tradeNames;
  if (input.trade && moveSim && moveBase) {
    const t = input.trade;
    const partnerIdx = standings.findIndex((s) => s.team === t.partner);
    if (!t.partner || partnerIdx < 0 || partnerIdx === meIdx)
      throw new Error("trade.partner must be the name of another team in league.standings (its roster is changed by the trade too)");
    if (!t.give?.length || !t.get?.length)
      throw new Error("trade needs give and get (names)");
    const unresolved = unresolvedTradeNames(t, snapshot.players);
    if (unresolved.length) {
      for (const [list, sfx] of [[t.give, " (give)"], [t.get, " (get)"]])
        resolveList(list, snapshot, estimated, names, sfx);
      out.trade = { partner: teams[partnerIdx].name, unresolved };
    } else {
      const tNames = [];
      const carry = (from) => (e) => {
        if (e.avail)
          return e;
        const r = from.find((x) => x.id === e.id);
        return r?.avail ? { ...e, avail: r.avail } : e;
      };
      const give = resolveList(t.give, snapshot, estimated, tNames, " (give)", ctx).map(carry(entries[meIdx])), get = resolveList(t.get, snapshot, estimated, tNames, " (get)", ctx).map(carry(entries[partnerIdx]));
      names.push(...tNames);
      tradeNames = { give: give.map((e) => e.name), get: get.map((e) => e.name) };
      checkTradeSides(give, get, new Set(resolveList(input.roster.map((r) => ({ name: r.name })), snapshot, estimated, []).map((e) => e.id)));
      const wanted = (list, from, team) => list.filter((e) => !from.some((x) => x.id === e.id)).map((e) => `WARNING: ${e.name} is not on ${team}'s roster as given.`);
      out.warnings.push(...wanted(get, entries[partnerIdx], teams[partnerIdx].name));
      const gone = (rosterEntries, players, out_) => players.filter((_, i) => !out_.some((x) => x.id === rosterEntries[i].id));
      const mineAfter = [...gone(entries[meIdx], teams[meIdx].players, give), ...get.map(toPlayer)];
      const theirsAfter = [...gone(entries[partnerIdx], teams[partnerIdx].players, get), ...give.map(toPlayer)];
      const r = moveSim.evaluate(new Map([[meIdx, { ...teams[meIdx], players: mineAfter }], [partnerIdx, { ...teams[partnerIdx], players: theirsAfter }]]));
      out.trade = {
        partner: teams[partnerIdx].name,
        you: {
          before: finish(moveBase, meIdx),
          after: finish(r, meIdx),
          ...delta(r, meIdx, moveBase),
          categories_delta: catDelta(r, meIdx, moveBase),
          ...tPunt ? { punt_fit: {
            punted: tPunt,
            expected_points_before: r14(withoutPunt(moveBase, meIdx, tPunt)),
            expected_points_after: r14(withoutPunt(r, meIdx, tPunt)),
            delta_expected_points: r23(withoutPunt(r, meIdx, tPunt) - withoutPunt(moveBase, meIdx, tPunt)),
            categories_delta: Object.fromEntries(Object.entries(catDelta(r, meIdx, moveBase)).filter(([c]) => !tPunt.includes(c)))
          } } : {}
        },
        partner_side: { before: finish(moveBase, partnerIdx), after: finish(r, partnerIdx), ...delta(r, partnerIdx, moveBase) }
      };
      const outs = [...give, ...get].filter((e) => e.avail?.assumedReturn);
      if (outs.length) {
        const back = nextMonday(asOf), month = addDays(asOf, OUT_A_MONTH_DAYS);
        const ids = new Set(outs.map((e) => e.id));
        const L = (list) => list.map((e) => ids.has(e.id) && e.avail?.assumedReturn ? { ...e, avail: { ...e.avail, returnDate: month } } : e);
        const team = (ti, list) => ({ ...teams[ti], players: L(list).map(toPlayer) });
        const keep = (list, out_) => list.filter((e) => !out_.some((x) => x.id === e.id));
        const b = moveSim.evaluate(new Map([[meIdx, team(meIdx, entries[meIdx])], [partnerIdx, team(partnerIdx, entries[partnerIdx])]]));
        const a = moveSim.evaluate(new Map([[meIdx, team(meIdx, [...keep(entries[meIdx], give), ...get])], [partnerIdx, team(partnerIdx, [...keep(entries[partnerIdx], get), ...give])]]));
        const players = outs.map((e) => e.name);
        out.trade.out_no_date = {
          players,
          back_next_week: back,
          out_a_month: month,
          if_out_a_month: {
            you: { before: finish(b, meIdx), after: finish(a, meIdx), ...delta(a, meIdx, b), categories_delta: catDelta(a, meIdx, b) },
            partner_side: { before: finish(b, partnerIdx), after: finish(a, partnerIdx), ...delta(a, partnerIdx, b) }
          }
        };
        const one = players.length === 1;
        assumptions.push(`${players.join(", ")} ${one ? "is" : "are"} tagged OUT with no return date. The trade numbers assume ${one ? "him" : "them"} back next week (${back}); \`trade.out_no_date.if_out_a_month\` scores the same trade with ${one ? "him" : "them"} out a month (back ${month}). Both are assumptions; a return date in the request replaces them.`);
      }
      const look = looker(null, [t.give, t.get, input.roster, ...standings.map((s) => s.roster ?? [])], snapshot.players);
      const veto = vetoNote(give.map(look), get.map(look), input.league.trade_review);
      if (veto)
        out.trade.veto_note = veto;
    }
  }
  out.warnings = [...out.warnings, ...leftOutWarnings([names])];
  out.players_basis = playersBasis([input.roster, candList, input.trade?.give, input.trade?.get], snapshot, estimated);
  if (out.waiver)
    out.waiver.card = buildRotoWaiverCard(out, input.team_name);
  if (out.trade)
    out.trade.card = buildRotoTradeCard(out, tradeNames?.give ?? [], tradeNames?.get ?? []);
  return out;
}

// src/fantasyValue.ts
var ENGINE_VERSION = "0.4.0";
function safeDivide(num, den) {
  return Number.isFinite(den) && den !== 0 && Number.isFinite(num) ? num / den : 0;
}
function categoryZ(a, b) {
  const { means: m, stds: s } = b;
  const fgp = shootingPct(a, "fg") ?? m.m_fg_pct, ftp = shootingPct(a, "ft") ?? m.m_ft_pct;
  return {
    PTS: safeDivide(a.pts - m.m_pts, s.s_pts),
    REB: safeDivide(a.reb - m.m_reb, s.s_reb),
    AST: safeDivide(a.ast - m.m_ast, s.s_ast),
    STL: safeDivide(a.stl - m.m_stl, s.s_stl),
    BLK: safeDivide(a.blk - m.m_blk, s.s_blk),
    "3PM": safeDivide(a.fg3m - m.m_fg3m, s.s_fg3m),
    "FG%": safeDivide((fgp - m.m_fg_pct) * a.fga, s.s_fg_imp),
    "FT%": safeDivide((ftp - m.m_ft_pct) * a.fta, s.s_ft_imp),
    TO: -safeDivide(a.turnovers - m.m_tov, s.s_tov)
  };
}

// src/assess.ts
var MONTHS8 = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
var dayLabel = (d) => `${MONTHS8[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
var sentence = (s) => `${s[0].toUpperCase()}${s.slice(1)}.`;
function roleNote(rc) {
  const where = rc.window === "season" ? "this season" : `the ${rc.window === "last7" ? "last 7" : rc.window === "last15" ? "last 15" : "last 30"} days`;
  return `Role ${rc.to_mpg < rc.from_mpg ? "shrank" : "grew"}: ${rc.to_mpg} minutes a game in ${where}, against ${rc.from_mpg} ${rc.vs === "season" ? "for the season" : rc.vs === "earlier" ? "earlier this season" : "last season"}; valued on the new minutes.`;
}
var DEFAULT_CUTOFFS = { elite: 85, strong: 60, neutral: 40 };
function bandFor(percentile, cut = DEFAULT_CUTOFFS) {
  if (percentile >= cut.elite)
    return "elite";
  if (percentile >= cut.strong)
    return "strong";
  if (percentile >= cut.neutral)
    return "neutral";
  return "weak";
}
function percentileOf(sortedAsc, x) {
  let below = 0, equal = 0;
  for (const v of sortedAsc) {
    if (v < x)
      below++;
    else if (v === x)
      equal++;
    else
      break;
  }
  return (below + 0.5 * equal) / sortedAsc.length * 100;
}
var at = (xs, p) => xs[Math.min(xs.length - 1, Math.floor(p / 100 * xs.length))];
function assessTeam(roster, baseline, benchmark, opts) {
  const cut = opts.cutoffs ?? DEFAULT_CUTOFFS;
  const spots = benchmark.lineupSlots;
  const zero = Object.fromEntries(CATEGORIES.map((c) => [c, 0]));
  const rows = roster.map((r) => {
    const est = r.estimate ?? estimateAverages(r.history, opts.reference, { current: opts.current });
    const z = est.averages ? categoryZ(est.averages, baseline) : null;
    const status = r.status ?? "active";
    const value = fantasyValueOf(z ?? benchmark.poolMean);
    return { r, est, z, status, value };
  });
  const actives = rows.filter((x) => x.status === "active").sort((a, b) => b.value - a.value);
  const counted = new Set(actives);
  const assumptions = [];
  const players = rows.map((x) => {
    let note = "";
    const rk = x.est.basis?.rookie;
    if (x.status === "IL")
      note = "On IL: not counted.";
    else if (rk?.counted_as === "average")
      note = `Rookie: counted as last season's average player until ${dayLabel(rk.until)}, then his own games fade in.`;
    else if (rk)
      note = `Rookie: his ${x.est.basis.games.season} game${x.est.basis.games.season === 1 ? "" : "s"} fade in over last season's average player (fully his own at 15 games; 25 for steals, blocks and threes).`;
    else if (x.est.confidence === "none")
      note = "No NBA data (rookie or no recent games): counted as an average rostered player.";
    else if (x.est.currentSeasonOnly)
      note = `No completed NBA seasons: judged on this season only (${x.est.effectiveGames.toFixed(0)} games, ${x.est.seasonsUsed[0]}). Small sample, treat with care.`;
    else if (x.est.basis?.few_games)
      note = sentence(lowConfidenceNote(x.est.basis));
    else if (x.est.basis?.missed_season)
      note = missedSeasonNote(x.est.basis);
    else if (x.est.confidence === "low")
      note = `Small sample (${x.est.effectiveGames.toFixed(0)} effective games): treat with care.`;
    else if (x.est.basis?.role_change)
      note = roleNote(x.est.basis.role_change);
    else if (!x.est.basis && !x.est.seasonsUsed.includes(opts.reference))
      note = `Estimated from ${x.est.seasonsUsed.join(", ")}; he did not play ${opts.reference}.`;
    return {
      name: x.r.name,
      status: x.status,
      counted: x.status === "active" && counted.has(x),
      confidence: x.est.confidence,
      effectiveGames: x.est.effectiveGames,
      seasonsUsed: x.est.seasonsUsed,
      z: x.z,
      note,
      ...x.est.basis ? { basis: x.est.basis } : {}
    };
  });
  const sums = { ...zero };
  for (const x of actives)
    for (const c of CATEGORIES)
      sums[c] += x.z ? x.z[c] : benchmark.poolMean[c];
  if (benchmark.ratesAsRates) {
    const avg = benchmark.poolMeanShots;
    const shots = (x) => x.est.averages ? { fgm: x.est.averages.fgm ?? x.est.averages.fga * x.est.averages.fg_pct, fga: x.est.averages.fga, ftm: x.est.averages.ftm ?? x.est.averages.fta * x.est.averages.ft_pct, fta: x.est.averages.fta } : avg;
    const lineup = actives.map(shots);
    for (let i = 0;i < spots - lineup.length; i++)
      lineup.push(avg);
    for (const [c, made, att] of RATE_CATEGORIES) {
      const a = lineup.reduce((t, x) => t + x[att], 0);
      sums[c] = a > 0 ? lineup.reduce((t, x) => t + x[made], 0) / a : 0;
    }
  }
  const empty = spots - Math.min(spots, actives.length);
  if (!benchmark.ratesAsRates)
    for (let i = 0;i < empty; i++)
      for (const c of CATEGORIES)
        sums[c] += benchmark.poolMean[c];
  else
    for (let i = 0;i < empty; i++)
      for (const c of CATEGORIES)
        if (c !== "FG%" && c !== "FT%")
          sums[c] += benchmark.poolMean[c];
  if (empty > 0)
    assumptions.push(`${empty} empty roster spot(s) counted as an average rostered player.`);
  const currentOnly = players.filter((p) => p.counted && rows.find((x) => x.r.name === p.name)?.est.currentSeasonOnly).length;
  if (currentOnly > 0)
    assumptions.push(`${currentOnly} player(s) with no completed NBA seasons are judged on this season only; small samples can swing.`);
  const noData = players.filter((p) => p.counted && p.confidence === "none").length;
  if (noData > 0)
    assumptions.push(`${noData} player(s) with no NBA data counted as an average rostered player.`);
  assumptions.push(opts.basisNote ?? `Players are estimated from their last three seasons, weighted by recency (${RECENCY_WEIGHTS.join(" / ")}) and games played (capped at ${GAMES_CAP} per season). Aging and role changes are not modelled.`, `Benchmark: ${benchmark.settings.teams} teams x ${benchmark.settings.rosterSpots} roster spots, ${benchmark.leagues} simulated snake drafts, each pick one of the best ${benchmark.pickWeights.length} remaining. Positions are ignored.`, `Season-long strength, not this week: every active player on each team is summed, bench included (${spots} roster spots; IL players left out). No schedule, game counts or luck are included, so a category's band can differ from this week's matchup win chance, most when a heavy or light week of games or luck is involved.`, "Daily lineup limits are not modelled.", ...benchmark.ratesAsRates ? ["FG% and FT% are ranked by the team's rate (made / attempted over the active roster), the same footing the weekly matchup uses, not by a sum of per-player scores."] : [], `Bands by percentile among simulated teams: elite >= ${cut.elite}, strong >= ${cut.strong}, neutral >= ${cut.neutral}, otherwise weak.`);
  const categories = {};
  for (const c of CATEGORIES) {
    const b = benchmark.teamSums[c];
    const percentile = percentileOf(b, sums[c]);
    categories[c] = { total: sums[c], percentile, band: bandFor(percentile, cut), benchmark: { p15: at(b, 15), median: at(b, 50), p85: at(b, 85) } };
  }
  return { categories, players, assumptions, engine_version: ENGINE_VERSION };
}

// src/forecast.ts
var LIKELY_WIN = 70;
var LIKELY_LOSS = 30;
function forecastOf(s) {
  if (s.status === "decided")
    return s.decided_for === "you" ? "won" : "lost";
  if (s.win_pct >= LIKELY_WIN)
    return "likely_win";
  if (s.win_pct <= LIKELY_LOSS)
    return "likely_loss";
  return "close";
}
function priorityOf(s) {
  const f = forecastOf(s);
  if (f === "won" || f === "lost")
    return { priority: "low", why: "decided" };
  if (f === "close")
    return { priority: "high", why: "close" };
  if (f === "likely_loss")
    return s.reach_pct !== undefined && s.reach_pct > LIKELY_LOSS ? { priority: "medium", why: "reachable" } : { priority: "low", why: "out_of_reach" };
  return s.reach_pct !== undefined && s.reach_pct < LIKELY_WIN ? { priority: "medium", why: "at_risk" } : { priority: "low", why: "safe" };
}
var RANK = { high: 0, medium: 1, low: 2 };
function buildForecast(status) {
  const categories = status.map((s) => {
    const p = priorityOf(s);
    return { category: s.category, forecast: forecastOf(s), ...p, win_pct: s.win_pct, ...s.projected ? { projected: s.projected } : {}, ...s.attempts ? { attempts: s.attempts } : {} };
  });
  const likely = categories.filter((c) => c.forecast === "won" || c.forecast === "likely_win").length;
  const total = categories.length;
  return {
    categories,
    targets: targetOrder(categories).filter((c) => c.priority !== "low").map((c) => c.category),
    likely_wins: likely,
    flips_needed: Math.max(0, Math.floor(total / 2) + 1 - likely),
    total
  };
}
function targetOrder(rows) {
  return [...rows].sort((a, b) => RANK[a.priority] - RANK[b.priority] || Math.abs(a.win_pct - 50) - Math.abs(b.win_pct - 50));
}
var TRADE_OFF_POINTS = 2;
function tradeOffs(pct, targets) {
  if (!pct)
    return;
  const moved = Object.entries(pct).map(([k, [a, b]]) => ({ k, d: b - a }));
  const gains = moved.filter((x) => x.d >= TRADE_OFF_POINTS).sort((a, b) => b.d - a.d).map((x) => x.k);
  const costs = moved.filter((x) => x.d <= -TRADE_OFF_POINTS).sort((a, b) => a.d - b.d).map((x) => x.k);
  return { gains, costs, targets_hit: gains.filter((k) => targets.includes(k)) };
}
function reforecast(before, after) {
  return before.categories.map((row) => {
    if (row.forecast === "won" || row.forecast === "lost" || after[row.category] === undefined)
      return row;
    const win_pct = after[row.category];
    const s = { status: "in_play", win_pct };
    const { projected: _p, attempts: _a, ...rest } = row;
    return { ...rest, win_pct, forecast: forecastOf(s), ...priorityOf(s) };
  });
}
var TWO_SPOTS_MIN = 0.05;
function waiverPlanOf(p, forecast) {
  if (!p || p.steps.length === 0)
    return;
  const steps = p.steps.map((s) => {
    const t = tradeOffs(s.categories_pct, []);
    return {
      add: s.add,
      drop: s.drop,
      when: s.timing.text,
      date: s.date,
      ...s.provisional ? { provisional: true } : {},
      ...s.expected_categories !== undefined ? { expected_categories: s.expected_categories, delta_categories: s.delta_categories } : {},
      week_win_pct: s.week_win_pct,
      delta_points: s.delta_points,
      gains: t?.gains ?? [],
      costs: t?.costs ?? []
    };
  });
  const last = p.steps[p.steps.length - 1].categories_pct;
  const one = p.spots?.find((x) => x.spots === 1), two = p.spots?.find((x) => x.spots === 2);
  const better = one && two && (two.expected_categories !== undefined && one.expected_categories !== undefined ? two.expected_categories - one.expected_categories >= TWO_SPOTS_MIN : two.week_win_pct > one.week_win_pct);
  return {
    steps,
    adds_used: p.adds_used,
    ...p.adds_left !== undefined ? { adds_left: p.adds_left } : {},
    before: { week_win_pct: p.no_moves_week_win_pct, ...p.each ? { expected_categories: p.each.no_moves } : {} },
    after: { week_win_pct: p.plan_week_win_pct, ...p.each ? { expected_categories: p.each.plan } : {} },
    ...forecast && last ? { forecast_after: reforecast(forecast, Object.fromEntries(Object.entries(last).map(([k, v]) => [k, v[1]]))) } : {},
    ...better ? { two_spots: { week_win_pct: two.week_win_pct, ...two.expected_categories !== undefined ? { expected_categories: two.expected_categories } : {}, adds_used: two.adds_used, moves: two.moves.map((m) => ({ add: m.add, drop: m.drop, date: m.date })) } } : {}
  };
}

// src/espn-return.ts
var outWithoutDate = (r) => !r.return_date && !outForSeason(r.injury) && (outNoDate(r.injury, r.return_date) || r.status === "IL");
function withEspnReturnDates(input, snapshot, asOf) {
  const feed = snapshot.injuries?.players;
  if (!feed?.length)
    return { input, used: [] };
  const byId = new Map;
  for (const e of feed) {
    if (!e.return_date || !/^\d{4}-\d{2}-\d{2}$/.test(e.return_date) || e.return_date <= asOf)
      continue;
    let h = resolvePlayer(e.team ? `${e.name} ${e.team}` : e.name, snapshot.players);
    if (h.status !== "matched")
      h = resolvePlayer(e.name, snapshot.players);
    if (h.status === "matched")
      byId.set(h.player.id, e.return_date);
  }
  if (!byId.size)
    return { input, used: [] };
  const used = new Map;
  const copy = structuredClone(input);
  const visit = (x) => {
    if (Array.isArray(x)) {
      for (const v of x)
        visit(v);
      return;
    }
    if (!x || typeof x !== "object")
      return;
    const o = x;
    if (typeof o.name === "string" && (o.injury !== undefined || o.status !== undefined) && outWithoutDate(o)) {
      const h = resolvePlayer(o.name, snapshot.players);
      const d = h.status === "matched" ? byId.get(h.player.id) : undefined;
      if (d) {
        o.return_date = d;
        used.set(o.name.toLowerCase(), { name: o.name, return_date: d });
      }
    }
    for (const v of Object.values(o))
      if (v && typeof v === "object")
        visit(v);
  };
  visit(copy);
  return { input: copy, used: [...used.values()] };
}
function espnReturnLine(used, snapshot) {
  if (!used.length)
    return;
  const asOf = snapshot.injuries?.fetched_at?.slice(0, 10);
  const list = used.map((u) => `${u.name} ${shortDate(u.return_date)}`).join(", ");
  return `ESPN return date used for ${list} (Yahoo gives no return date; ESPN injury report${asOf ? ` as of ${shortDate(asOf)}` : ""}).`;
}
function espnTag(e) {
  const f = (e.fantasy_status ?? "").trim().toUpperCase();
  if (f)
    return f;
  const s = (e.status ?? "").trim().toLowerCase();
  if (!s)
    return null;
  if (/season/.test(s))
    return "OFS";
  if (s === "out")
    return "OUT";
  if (s === "doubtful")
    return "D";
  if (s === "questionable")
    return "Q";
  if (s === "probable")
    return "P";
  if (/day.?to.?day/.test(s))
    return "DTD";
  if (/suspen/.test(s))
    return "SUSP";
  return null;
}
var SKIP_KEYS = new Set(["scenarios", "availability", "league"]);
function withEspnStatuses(input, snapshot, asOf) {
  if (input.host_status)
    return { input, used: [] };
  const feed = snapshot.injuries?.players;
  if (!feed?.length)
    return { input, used: [] };
  const byId = new Map;
  for (const e of feed) {
    const tag = espnTag(e);
    if (!tag)
      continue;
    let h = resolvePlayer(e.team ? `${e.name} ${e.team}` : e.name, snapshot.players);
    if (h.status !== "matched")
      h = resolvePlayer(e.name, snapshot.players);
    if (h.status !== "matched")
      continue;
    const date = e.return_date && /^\d{4}-\d{2}-\d{2}$/.test(e.return_date) && e.return_date > asOf ? e.return_date : undefined;
    byId.set(h.player.id, { tag, ...date ? { date } : {} });
  }
  if (!byId.size)
    return { input, used: [] };
  const used = new Map;
  const copy = structuredClone(input);
  const visit = (x) => {
    if (Array.isArray(x)) {
      for (const v of x)
        visit(v);
      return;
    }
    if (!x || typeof x !== "object")
      return;
    const o = x;
    if (typeof o.name === "string" && o.injury === undefined && o.status !== "IL" && o.return_date === undefined && o.plays === undefined) {
      const h = resolvePlayer(o.name, snapshot.players);
      const st = h.status === "matched" ? byId.get(h.player.id) : undefined;
      if (st) {
        o.injury = st.tag;
        if (st.date)
          o.return_date = st.date;
        used.set(o.name.toLowerCase(), { name: o.name, injury: st.tag, ...st.date ? { return_date: st.date } : {} });
      }
    }
    for (const [k, v] of Object.entries(o))
      if (v && typeof v === "object" && !SKIP_KEYS.has(k))
        visit(v);
  };
  visit(copy);
  return { input: copy, used: [...used.values()] };
}
var TAG_WORDS = { OUT: "out", O: "out", OFS: "out for the season", D: "doubtful", Q: "questionable", P: "probable", GTD: "game-time decision", DTD: "day-to-day", SUSP: "suspended" };
function espnStatusLine(used, snapshot) {
  if (!used.length)
    return;
  const asOf = snapshot.injuries?.fetched_at?.slice(0, 10);
  const list = used.map((u) => `${u.name} (${TAG_WORDS[u.injury] ?? u.injury}${u.return_date ? `, ESPN return date ${shortDate(u.return_date)}` : ""})`).join(", ");
  return `ESPN injury status used for ${list}: no status came with ${used.length === 1 ? "this player" : "these players"} from the league (ESPN injury report${asOf ? ` as of ${shortDate(asOf)}` : ""}).`;
}

// src/card-standings.ts
function buildRotoStandingsCard(o) {
  const me = o.team_check.team;
  const rows = o.team_check.table.map((r, i) => ({ r, i })).sort((a, b) => a.r.expected_place - b.r.expected_place || a.i - b.i).map(({ r }) => ({
    team: r.team,
    me: r.team === me,
    current_points: r.current_points,
    expected_points: r.expected_points,
    expected_place: r.expected_place,
    first_pct: r.first_pct,
    top_pct: r.top_pct
  }));
  const notes = [];
  if (o.basis.shooting_counts === "estimated")
    notes.push(SHOOTING_NOTE);
  return {
    kind: "roto-standings",
    header: { teams: o.league.teams, categories: o.categories_used.length, top: o.basis.top },
    max_points: o.league.teams * o.categories_used.length,
    rows,
    notes
  };
}
var STANDINGS_CSS = `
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
function renderRotoStandingsCard(card) {
  const h = card.header;
  let html = `<div class="fa-head"><span>Expected final standings</span><span class="fa-pill">roto, ${h.teams} teams, ${h.categories} categories</span></div>`;
  const heads = ["Expected place", "Team", "Points now", "Expected points", "First", `Top ${h.top}`];
  html += `<div class="fa-st">` + heads.map((x, i) => `<span class="fa-sth${i === 0 ? " fa-first" : ""}${i === 5 ? " fa-last" : ""}${i === 2 || i >= 4 ? " fa-r" : ""}">${esc(x)}</span>`).join("");
  html += card.rows.map((r) => {
    const me = r.me ? " fa-me" : "";
    const w = Math.max(0, Math.min(100, r.expected_points / card.max_points * 100));
    return `<span class="fa-first${me}">${num(r.expected_place)}</span>` + `<span class="fa-t${me}">${esc(r.team)}</span>` + `<span class="fa-r fa-m${me}">${num(r.current_points)}</span>` + `<div class="fa-bar${me}"><div class="fa-track"><div class="fa-fill ${r.me ? "fa-mine" : "fa-even"}" style="width:${w.toFixed(1)}%"></div></div><span>${num(r.expected_points)}</span></div>` + `<span class="fa-r${me}">${r.first_pct.toFixed(1)}%</span>` + `<span class="fa-r fa-last${me}">${r.top_pct.toFixed(1)}%</span>`;
  }).join("") + `</div>`;
  const notes = card.notes.length ? `<ul class="fa-notes">${card.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : "";
  return `<div class="fa-card fa-wide"><style>${CSS.trim()}${TEAM_CSS}${STANDINGS_CSS}</style>${html}${notes}</div>`;
}

// src/teampunt.ts
var r24 = (x) => Math.round(x * 100) / 100;
function teamPuntView(o, punted, codes) {
  const kept = codes.filter((c) => !punted.includes(c));
  const view = { punted, kept, ranking: o.ranking.filter((r) => kept.includes(r.category)) };
  const m = o.matchup;
  if (m) {
    const categories_win_pct = Object.fromEntries(kept.filter((c) => (c in m.categories)).map((c) => [c, m.categories[c]]));
    const ec = m.each_category;
    const expected = ec ? kept.reduce((t, c) => t + ((m.categories[c] ?? 0) + ec.tie_value * (ec.category_ties_pct[c] ?? 0)) / 100, 0) : undefined;
    view.week = { categories_win_pct, ...expected !== undefined ? { expected_categories: r24(expected) } : {}, of: kept.length };
  }
  if (o.players) {
    view.players = o.players.filter((p) => p.status === "active" && p.z).map((p) => ({
      name: p.name,
      counted: p.counted,
      value: r24(kept.reduce((t, c) => t + (p.z[c] ?? 0), 0)),
      overall: r24(codes.reduce((t, c) => t + (p.z[c] ?? 0), 0))
    })).sort((a, b) => a.value - b.value);
  }
  return view;
}
function teamPuntLine(v) {
  const e = v.league?.expected_categories ?? v.week?.expected_categories;
  return `Punting ${v.punted.join(", ")}: ${e !== undefined ? `${e.toFixed(2)} of ${v.kept.length} kept categories expected a week; ` : ""}rows show the ${v.kept.length} kept.`;
}

// src/leaguerank.ts
var r25 = (x) => Math.round(x * 100) / 100;
var r32 = (x) => Math.round(x * 1000) / 1000;
function scheduleDays(snapshot, from, weeks) {
  const sched = snapshot.schedule?.days;
  if (!sched)
    return;
  const days = Array.from({ length: 7 * weeks }, (_, i) => addDays(from, i)).filter((d) => sched[d] !== undefined);
  if (days.length === 0)
    return;
  const cache = new Map;
  return {
    days,
    on: (team) => {
      const k = team ?? "";
      let m = cache.get(k);
      if (!m)
        cache.set(k, m = new Map(days.filter((d) => team && sched[d].includes(team)).map((d) => [d, 1])));
      return m;
    }
  };
}
function leagueRank(input, snapshot, codes, slots, each, opts = {}) {
  const weeks = opts.weeks ?? 4;
  const from = mondayOf(input.as_of ?? snapshot.generated_at.slice(0, 10));
  const sched = scheduleDays(snapshot, from, weeks);
  if (!sched)
    return;
  const lastSched = sched.days[sched.days.length - 1];
  const spanDays = Math.round((Date.parse(lastSched) - Date.parse(from)) / 86400000) + 1;
  const weeksCounted = Math.round(spanDays / 7 * 10) / 10;
  const daily = input.league.lineup_lock === "daily";
  const reference = input.reference ?? snapshot.reference_season;
  const current = seasonLabel(startYear(reference) + 1);
  const recent = splitsFor(snapshot.recent, current);
  const seasonGames = seasonGamesOf(snapshot.players, current);
  const needed = neededStats(codes);
  const est = new Map;
  for (const p of snapshot.players) {
    const e = estimateForm(p, { reference, current, horizon: "rest_of_season", recent, seasonGames });
    if (!e.averages)
      continue;
    let base;
    try {
      base = baseOf({ ...e.averages, min: e.averages.min ?? 0 }, needed);
    } catch {
      continue;
    }
    est.set(p.id, { base, gp: e.effectiveGames, mpg: e.averages.min ?? 0, team: p.team });
  }
  const { teams, roster_spots } = input.league;
  const baseline = buildAnyBaseline([...est.values()], codes, teams * roster_spots);
  const playerOf = (id) => {
    const x = est.get(id);
    return x ? { base: x.base, team: x.team, value: anyValue(x.base, codes, baseline) } : undefined;
  };
  const rookieRule = rookieRuleFor(snapshot.players, reference, input.as_of ?? snapshot.generated_at.slice(0, 10), input.league.season_start);
  const rosteredOf = (pl) => {
    if (!rookieRule || pl.seasons.some((s) => s.season !== current && s.gp > 0))
      return playerOf(pl.id);
    const e = estimateForm(pl, { reference, current, horizon: "rest_of_season", recent, seasonGames, rookie: rookieRule });
    if (!e.averages)
      return;
    try {
      const base = baseOf({ ...e.averages, min: e.averages.min ?? 0 }, needed);
      return { base, team: pl.team, value: anyValue(base, codes, baseline) };
    } catch {
      return;
    }
  };
  const asOf = input.as_of ?? snapshot.generated_at.slice(0, 10);
  const backNext = nextMonday(asOf);
  const ramp = input.ramp === false ? null : input.ramp ?? DEFAULT_RAMP;
  const lastDay = addDays(from, 7 * weeks - 1);
  const il = [];
  const availabilityOf = (r) => {
    const onIL = r.status === "IL";
    if (outForSeason(r.injury) && !r.return_date)
      return null;
    const tag = onIL ? "OUT" : r.injury;
    const h = availabilityFromHost(tag, r.return_date, asOf, ramp);
    if (!h.av)
      return;
    return onIL ? { ...h.av, outFrom: from < h.av.outFrom ? from : h.av.outFrom } : h.av;
  };
  const leftOut = [];
  const rosterOf = (team, list, mine = false) => {
    const out = [], miss = [];
    for (const r of list) {
      const av = availabilityOf(r);
      const m = resolvePlayer(r.name, snapshot.players);
      const name = m.status === "matched" ? m.player.name : r.name;
      if (av === null) {
        if (r.status === "IL")
          il.push({ mine, name, season: true });
        continue;
      }
      const p = m.status === "matched" ? rosteredOf(m.player) : undefined;
      if (!p) {
        miss.push(r.name);
        continue;
      }
      if (av) {
        const w = new Map(gameWeights(snapshot, p.team, from, sched.on(p.team).size, av, lastDay).games.map((g) => [g.date, g.w]));
        out.push({ ...p, out: { av, w, il: r.status === "IL" } });
        if (r.status === "IL" || av.assumedReturn)
          il.push({ mine, name, date: av.returnDate ?? undefined, source: r.return_date ? "given" : "assumed" });
      } else
        out.push(p);
    }
    if (miss.length)
      leftOut.push({ team, players: miss });
    return out;
  };
  const present = (p, day) => !p.out || day < p.out.av.outFrom || p.out.av.returnDate !== null && day >= p.out.av.returnDate;
  const weightOn = (p, day) => p.out ? p.out.w.get(day) ?? 0 : 1;
  const totalsOf = (r) => {
    const cap = Math.max(roster_spots, r.filter((p) => !p.out?.il).length);
    const sorted = [...r].sort((a, b) => b.value - a.value);
    let t;
    if (daily) {
      const sum = zeroBase(), ddGames = [], tdGames = [];
      const ons = sorted.map((p) => sched.on(p.team));
      for (const day of sched.days) {
        let onRoster = 0, started = 0;
        for (let j = 0;j < sorted.length && started < slots; j++) {
          const p = sorted[j];
          if (!present(p, day))
            continue;
          if (++onRoster > cap)
            break;
          const g = (ons[j].get(day) ?? 0) * weightOn(p, day);
          if (!(g > 0))
            continue;
          started++;
          for (const k of Object.keys(sum))
            sum[k] += p.base[k] * g;
          if (p.base.dd > 0)
            ddGames.push(p.base.dd * g);
          if (p.base.td > 0)
            tdGames.push(p.base.td * g);
        }
      }
      t = { t: sum, ddGames, tdGames };
    } else if (!r.some((p) => p.out)) {
      t = anyTotals(r.map((p) => ({ base: p.base, games: sched.on(p.team).size, value: p.value })), cap);
    } else {
      let acc;
      for (let k = 0;k < weeks; k++) {
        const wDays = sched.days.filter((d) => d >= addDays(from, 7 * k) && d <= addDays(from, 7 * k + 6));
        if (!wDays.length)
          continue;
        const end = addDays(from, 7 * k + 6);
        const on = sorted.filter((p) => !p.out || present(p, end)).slice(0, cap);
        const week = anyTotals(on.map((p) => ({ base: p.base, value: p.value, games: wDays.reduce((s, d) => s + (sched.on(p.team).get(d) ?? 0) * weightOn(p, d), 0) })), cap);
        acc = acc ? plusAny(acc, week) : week;
      }
      t = acc ?? { t: zeroBase(), ddGames: [], tdGames: [] };
    }
    return scaledAny(t, 7 / spanDays);
  };
  const youName = input.team_name ?? "Your team";
  const mine = totalsOf(rosterOf(youName, input.roster, true));
  const others = input.league_rosters?.filter((t) => t.roster.length > 0);
  const real = Boolean(others && others.length >= 2);
  const field = real ? others.map((x) => ({ team: x.team, t: totalsOf(rosterOf(x.team, x.roster)) })) : draftLeagues([...est.keys()].map((id) => playerOf(id)).filter(Boolean), { teams, rosterSpots: roster_spots }, { leagues: 40, seed: input.seed ?? 1 }, "leagueRank").flat().map((r, i) => ({ team: `typical ${i + 1}`, t: totalsOf(r) }));
  const value = (c, t) => categoryValue(c, t.t);
  const better = (c, a, b) => isLowerCategory(c) ? a < b : a > b;
  const categories = codes.map((c) => {
    const you = value(c, mine), vals = field.map((x) => value(c, x.t));
    const avg = vals.reduce((s, v) => s + v, 0) / vals.length;
    const row = { category: c, you: r32(you), league_avg: r32(avg) };
    if (real)
      row.rank = 1 + vals.filter((v) => better(c, v, you)).length;
    else
      row.percentile = Math.round((100 * vals.filter((v) => better(c, you, v)).length + 50 * vals.filter((v) => v === you).length) / vals.length);
    return row;
  });
  const sims = opts.sims ?? 2000;
  const punt = opts.punt?.length ? opts.punt : undefined;
  const kept = codes.filter((c) => !punt?.includes(c));
  const round = (x) => each ? r25(x) : Math.round(x);
  const score = (me, opp) => {
    const r = simulateAny(me, opp, codes, { weeks: sims, seed: input.seed ?? 1, slots, ...each ? { eachCategory: each } : {}, ...punt ? { punt } : {} });
    const all = each ? r.each.score : r.weekWin * 100;
    const keptScore = !punt ? undefined : each ? kept.reduce((t, c) => t + (r.categories[c] ?? 0) + each.tieValue * (r.categoryTies[c] ?? 0), 0) : (r.puntWeekWin ?? 0) * 100;
    return { all, kept: keptScore };
  };
  const you = score(mine, field.map((x) => x.t));
  const headline = each ? { expected_categories: r25(you.all), of: codes.length } : { week_win_pct: Math.round(you.all) };
  if (punt)
    headline.punt = { punted: punt, of: kept.length, ...each ? { expected_categories: r25(you.kept) } : { week_win_pct: Math.round(you.kept) } };
  let table;
  if (real) {
    const all = [{ team: youName, t: mine, you: true }, ...field];
    table = all.map((x, i) => {
      const s = i === 0 ? you : score(x.t, all.filter((_, j) => j !== i).map((y) => y.t));
      return { team: x.team, value: round(s.all), ...s.kept !== undefined ? { punt_value: round(s.kept) } : {}, ..."you" in x ? { you: true } : {} };
    }).sort((a, b) => b.value - a.value);
    headline.rank = 1 + table.filter((x) => !x.you && x.value > round(you.all)).length;
    if (headline.punt)
      headline.punt.rank = 1 + table.filter((x) => !x.you && x.punt_value > round(you.kept)).length;
  }
  const weeksText = Number.isInteger(weeksCounted) ? `${weeksCounted} week${weeksCounted === 1 ? "" : "s"}` : `${spanDays} days`;
  const lineupText = daily ? `the whole active roster with daily lineups (the best ${slots} with a game each day)` : `every active player's games each week, bench included`;
  const say = real ? `Ranked among the ${field.length + 1} teams in your league, every roster counted the same way: ${lineupText}, over the next ${weeksText} of the real schedule. Every number is per week: the average week over that span.` : `Compared with typical teams from simulated ${teams}-team drafts (your leaguemates' rosters were not read), every team counted the same way: ${lineupText}, over the next ${weeksText} of the real schedule. Every number is per week: the average week over that span.`;
  const backIL = il.filter((x) => x.mine && !x.season).map((x) => ({ name: x.name, date: x.date, source: x.source }));
  const seasonOut = il.filter((x) => x.mine && x.season).map((x) => x.name);
  const mateAssumed = real ? il.filter((x) => !x.mine && !x.season && x.source === "assumed").length : 0;
  const list = (src) => backIL.filter((x) => x.source === src).map((x) => `${x.name} ${shortDate(x.date)}`).join(", ");
  const ilNote = backIL.length || seasonOut.length || mateAssumed ? [
    ...backIL.length ? [`League rank counts injured players from the day they are back: ${[list("given") && `${list("given")} (return dates given)`, list("assumed") && `${list("assumed")} (no return date: assumed back next week, ${shortDate(backNext)})`].filter(Boolean).join("; ")}.`] : [],
    ...seasonOut.length ? [`Out for the season, not counted: ${seasonOut.join(", ")}.`] : [],
    ...mateAssumed ? [`${mateAssumed} injured leaguemate player${mateAssumed === 1 ? "" : "s"} with no return date ${mateAssumed === 1 ? "is" : "are"} assumed back next week too.`] : []
  ].join(" ") : undefined;
  return {
    source: real ? "leaguemates" : "simulated",
    teams: real ? field.length + 1 : field.length,
    lineup: daily ? "daily" : "weekly",
    slots,
    from,
    weeks: weeksCounted,
    unit: "per_week",
    categories,
    headline,
    ...table ? { table } : {},
    ...leftOut.length ? { left_out: leftOut } : {},
    ...backIL.length ? { back_from_il: backIL } : {},
    ...seasonOut.length ? { out_for_season: seasonOut } : {},
    ...mateAssumed ? { leaguemates_assumed_back: mateAssumed } : {},
    ...ilNote ? { il_note: ilNote } : {},
    say
  };
}

// src/card-outlook.ts
var ordinal2 = (n) => {
  const m = n % 100, s = m >= 11 && m <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th";
  return `${n}${s}`;
};
function standingOf(inp) {
  const others = inp.standings;
  if (!others)
    return;
  const r = inp.record;
  const mine = r.wins + 0.5 * (r.ties ?? 0);
  let above = 0, tied = 0;
  for (const o of others) {
    const pts = o.wins + 0.5 * (o.ties ?? 0);
    if (pts > mine)
      above++;
    else if (pts === mine) {
      const a = o.tiebreak_value, b = r.tiebreak_value;
      if (a === undefined || b === undefined || a === b)
        tied++;
      else if (a > b)
        above++;
    }
  }
  return `${tied ? "tied " : ""}${ordinal2(above + 1)} of ${others.length + 1}`;
}
var recordText = (x) => [x.wins, x.losses, x.ties].map((v) => Math.round(v)).join("–");
function buildOutlookCard(o, inp, c) {
  const r = inp.record;
  const each = o.each_category;
  const notes = [];
  if (o.schedule_incomplete)
    notes.push(TBD_NOTE);
  const card = {
    kind: "outlook",
    header: {
      team: c.teamName ?? "Your team",
      format: c.format,
      record: [r.wins, r.losses, ...r.ties ? [r.ties] : []].join("–"),
      ...inp.standings ? { standing: standingOf(inp) } : {}
    },
    projected_wins: o.expected_final_wins,
    ...o.expected_final_record ? { projected_record: recordText(o.expected_final_record) } : {},
    weeks: o.per_week.map((w, i) => {
      const name = inp.remaining[i]?.week_start === w.week_start ? inp.remaining[i]?.opponent_name : undefined;
      const typical = w.opponent === "typical";
      return {
        start: w.week_start,
        end: periodAt(w.week_start, c.periods ?? []).end,
        opponent: name ?? (typical ? "Typical team" : "Opponent"),
        typical,
        win_pct: w.win_pct,
        ...w.current ? { current: w.current } : {},
        tone: each && w.expected_categories !== undefined ? toneOf(Math.round(w.expected_categories / each.categories * 100)) : toneOf(w.win_pct),
        ...each && w.expected_categories !== undefined ? { expected_categories: w.expected_categories, categories: each.categories, most_likely: w.most_likely } : {}
      };
    }),
    notes
  };
  if (o.playoffs) {
    const p = o.playoffs, P = inp.playoffs.teams;
    let b = 1;
    while (b < P)
      b *= 2;
    const missed = Math.round(p.seed_pct.slice(P).reduce((a, x) => a + x, 0) * 10) / 10;
    card.playoffs = {
      make_pct: p.make_pct,
      ...b > P ? { bye_pct: p.bye_pct } : {},
      title_pct: p.title_pct,
      seeds: [
        ...p.seed_pct.slice(0, P).map((pct, k) => ({ label: ordinal2(k + 1), pct, in: true })),
        ...p.seed_pct.length > P ? [{ label: "Missed", pct: missed, in: false }] : []
      ]
    };
  }
  if (o.out_no_date) {
    const x = o.out_no_date, a = x.if_out_a_month;
    card.out_a_month = {
      players: x.players,
      back_next_week: x.back_next_week,
      return_date: x.out_a_month,
      projected_wins: a.expected_final_wins,
      ...a.expected_final_record ? { projected_record: recordText(a.expected_final_record) } : {},
      ...a.playoffs_make_pct !== undefined ? { make_pct: a.playoffs_make_pct } : {},
      ...a.title_pct !== undefined ? { title_pct: a.title_pct } : {}
    };
  }
  if (o.move) {
    const rows = (m) => ({
      wins: { before: o.expected_final_wins, after: m.expected_final_wins, delta: m.delta_wins },
      ...o.expected_final_record && m.expected_final_record ? { records: { before: recordText(o.expected_final_record), after: recordText(m.expected_final_record) } } : {},
      ...o.playoffs && m.playoffs_make_pct !== undefined ? { playoff: { before: o.playoffs.make_pct, after: m.playoffs_make_pct, delta: m.delta_playoff_points } } : {},
      ...o.playoffs && m.title_pct !== undefined ? { title: { before: o.playoffs.title_pct, after: m.title_pct, delta: m.delta_title_points } } : {}
    });
    const m = o.move, x = m.if_out_a_month;
    card.move = {
      label: m.label,
      ...rows(m),
      ...m.il_full?.length ? { il_full: ilFullNote(m.il_full) } : {},
      ...titleNote(m) ? { title_note: titleNote(m) } : {},
      ...x ? { out_a_month: { players: x.players, back_next_week: x.back_next_week, return_date: x.out_a_month, ...rows(x) } } : {}
    };
  }
  return card;
}
var TITLE_NOTE_POINTS = 1;
var FLAT_WINS = 0.25;
function titleNote(m) {
  const t = m.delta_title_points;
  if (t === undefined || m.round_delta_points === undefined || m.week_delta_points === undefined || Math.abs(t) < TITLE_NOTE_POINTS)
    return;
  const flat = Math.abs(m.delta_wins) < FLAT_WINS;
  if (!flat && Math.sign(m.delta_wins) === Math.sign(t))
    return;
  return `The title chance goes ${t > 0 ? "up" : "down"} while the projected wins ${flat ? "stay about flat" : `go ${m.delta_wins > 0 ? "up" : "down"}`}: playoff rounds are played against a typical team in the playoff weeks, where this move changes your win chance by ${signed(m.round_delta_points)} points a round, against ${signed(m.week_delta_points)} points a week over the rest of the regular season.`;
}
var esc2 = (s) => s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
var MONTHS9 = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
var short3 = (d) => `${MONTHS9[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
var one = (x) => Number.isInteger(x) ? String(x) : x.toFixed(1);
var dirClass2 = (d) => d > 0 ? "fa-up" : d < 0 ? "fa-down" : "";
var OUTLOOK_CSS = `
.fa-card .fa-hl{display:flex;align-items:flex-end;gap:12px 32px;flex-wrap:wrap}
.fa-card .fa-mid{font-size:22px;font-weight:500;line-height:1.2}
.fa-card .fa-up{color:var(--fa-win)}.fa-card .fa-down{color:var(--fa-loss)}
.fa-card .fa-rows.fa-seeds{grid-template-columns:auto 1fr auto;margin-bottom:16px}
.fa-card .fa-weeks{display:grid;grid-template-columns:repeat(auto-fill,minmax(78px,1fr));gap:4px}
.fa-card .fa-wk{border-radius:6px;padding:6px 6px;font-size:12px;min-width:0;background:var(--fa-soft)}
.fa-card .fa-wk small{display:block;color:var(--fa-muted);font-size:11px}
.fa-card .fa-wk .fa-opp{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.fa-card .fa-wk .fa-opp.fa-typ{font-style:italic;color:var(--fa-muted)}
.fa-card .fa-wk b{display:block;font-weight:500;font-size:15px;font-variant-numeric:tabular-nums}
.fa-card .fa-wk.fa-wk-win{background:var(--fa-win-bg)}.fa-card .fa-wk.fa-wk-win b{color:var(--fa-win)}
.fa-card .fa-wk.fa-wk-loss{background:var(--fa-loss-bg)}.fa-card .fa-wk.fa-wk-loss b{color:var(--fa-loss)}
.fa-card .fa-assume{font-size:13px;color:var(--fa-muted);margin:-6px 0 16px}
.fa-card .fa-move{border-top:1px solid var(--fa-line);margin-top:16px;padding-top:12px}
.fa-card .fa-mv{display:grid;grid-template-columns:auto 1fr auto;gap:6px 16px;font-size:14px;font-variant-numeric:tabular-nums;margin-top:8px}
.fa-card .fa-mv span:nth-child(3n+1){color:var(--fa-muted)}
.fa-card .fa-mv span:nth-child(3n){text-align:right}
.fa-card .fa-mvnote{margin:8px 0 0}
.fa-card .fa-mvh{font-size:13px;font-weight:500;margin-top:10px}
`;
function renderOutlookCard(card) {
  const h = card.header;
  const projLabel = card.projected_record ? "Projected record" : "Projected wins";
  const proj = card.projected_record ?? one(card.projected_wins);
  const where = [h.record, h.standing].filter(Boolean).join(", ");
  let html = `<div class="fa-head"><span>${esc2(h.team)} · ${esc2(where)}</span><span class="fa-pill">${esc2(h.format)}</span></div>`;
  const oa = card.out_a_month;
  const assume = oa ? `<div class="fa-assume">${esc2(oa.players.join(", "))}: OUT, no return date. Assumes back ${short3(oa.back_next_week)}. Out a month (back ${short3(oa.return_date)}): ` + [...oa.make_pct !== undefined ? [`playoffs ${one(oa.make_pct)}%`] : [], oa.projected_record ? `projected record ${oa.projected_record}` : `${one(oa.projected_wins)} projected wins`, ...oa.title_pct !== undefined ? [`title ${one(oa.title_pct)}%`] : []].join(", ") + `.</div>` : "";
  const p = card.playoffs;
  if (p) {
    html += `<div class="fa-hl"><div><div class="fa-big">${one(p.make_pct)}%</div><div class="fa-label">Chance to make the playoffs</div></div>` + `<div><div class="fa-mid">${proj}</div><div class="fa-label">${projLabel}</div></div></div>`;
    const sub = [...p.bye_pct !== undefined ? [`<span>Bye <b>${one(p.bye_pct)}%</b></span>`] : [], `<span>Title <b>${one(p.title_pct)}%</b></span>`];
    html += `<div class="fa-sub">${sub.join("")}</div>${assume}`;
    html += `<div class="fa-rowlabel">Chance of each seed</div><div class="fa-rows fa-seeds">${p.seeds.map((s) => `<span>${esc2(s.label)}</span><div class="fa-track"><div class="fa-fill fa-${s.in ? "win" : "loss"}" style="width:${Math.max(0, Math.min(100, s.pct))}%"></div></div><span class="fa-pct">${one(s.pct)}%</span>`).join("")}</div>`;
  } else {
    html += `<div class="fa-big">${proj}</div><div class="fa-label">${projLabel}</div><div class="fa-sub"></div>${assume}`;
  }
  if (card.weeks.length) {
    const typ = card.weeks.some((w) => w.typical);
    const cats = card.weeks.some((w) => w.expected_categories !== undefined);
    html += `<div class="fa-rowlabel">${cats ? "Expected categories won each remaining matchup" : "Win chance each remaining matchup"}${typ ? " (in italics: a typical team, roster not read)" : ""}</div><div class="fa-weeks">${card.weeks.map((w) => {
      const dates = w.end > addDays(w.start, 6) ? `${short3(w.start)}–${short3(w.end)}` : short3(w.start);
      const tag = w.current === "live" ? " · live" : w.current === "fresh" ? " · fresh week" : "";
      return `<div class="fa-wk fa-wk-${w.tone}"><small>${dates}${tag}</small><span class="fa-opp${w.typical ? " fa-typ" : ""}" title="${esc2(w.opponent)}">${esc2(w.opponent)}</span><b>${w.expected_categories !== undefined ? `${w.expected_categories.toFixed(1)} of ${w.categories}` : `${w.win_pct}%`}</b></div>`;
    }).join("")}</div>`;
  }
  const m = card.move;
  if (m) {
    const row = (label, x, unit) => `<span>${label}</span><span>${one(x.before)}${unit} → ${one(x.after)}${unit}</span><span class="${dirClass2(x.delta)}">${signed(x.delta)}</span>`;
    const grid = (r) => `<div class="fa-mv">` + (r.playoff ? row("Playoff chance", r.playoff, "%") : "") + (r.records ? `<span>Projected record</span><span>${r.records.before} → ${r.records.after}</span><span class="${dirClass2(r.wins.delta)}">${signedWins(r.wins.delta)} category wins</span>` : row("Projected wins", r.wins, "")) + (r.title ? row("Title chance", r.title, "%") : "") + `</div>`;
    const oa = m.out_a_month;
    html += `<div class="fa-move"><div class="fa-label">With the move: ${esc2(m.label)}</div>` + (oa ? `<div class="fa-mvh">${esc2(oa.players.join(", "))} back ${short3(oa.back_next_week)}</div>${grid(m)}<div class="fa-mvh">${esc2(oa.players.join(", "))} out a month (back ${short3(oa.return_date)})</div>${grid(oa)}` : grid(m)) + (m.title_note ? `<div class="fa-assume fa-mvnote">${esc2(m.title_note)}</div>` : "") + (m.il_full ? `<div class="fa-assume fa-mvnote">${esc2(m.il_full)}</div>` : "") + `</div>`;
  }
  const notes = card.notes.length ? `<ul class="fa-notes">${card.notes.map((n) => `<li>${esc2(n)}</li>`).join("")}</ul>` : "";
  return `<div class="fa-card"><style>${CSS.trim()}${TEAM_CSS}${OUTLOOK_CSS}</style>${html}${notes}</div>`;
}

// src/refs.ts
var isRef = (x) => typeof x === "object" && x !== null && !Array.isArray(x) && typeof x.name === "string" && x.name.trim() !== "";
function refOf(field, x) {
  if (typeof x === "string" && x.trim() !== "")
    return { name: x };
  if (isRef(x))
    return x;
  throw new Error(`${field}: must be a name or {name}`);
}
function refsOf(field, x) {
  if (!Array.isArray(x))
    throw new Error(`${field}: must be a list of names or {name}`);
  return x.map((v) => {
    if (typeof v === "string" && v.trim() !== "")
      return { name: v };
    if (isRef(v))
      return v;
    throw new Error(`${field}: each item must be a name or {name}`);
  });
}
var nameOf2 = (field, x) => refOf(field, x).name;
var namesOf = (field, x) => refsOf(field, x).map((r) => r.name);
function normalizeMoves(input) {
  let out = input;
  const t = input.trade;
  if (t && (t.give !== undefined || t.get !== undefined))
    out = { ...out, trade: { ...t, ...t.give !== undefined ? { give: refsOf("trade.give", t.give) } : {}, ...t.get !== undefined ? { get: refsOf("trade.get", t.get) } : {} } };
  const w = input.waiver;
  if (w && w.candidates !== undefined && Array.isArray(w.candidates))
    out = { ...out, waiver: { ...w, candidates: refsOf("waiver.candidates", w.candidates) } };
  const m = input.outlook?.move;
  if (m !== undefined) {
    if (typeof m !== "object" || m === null || Array.isArray(m))
      throw new Error("outlook.move: must be an object with add/drop or give/get");
    const mv = {
      ...m,
      ...m.add !== undefined ? { add: refOf("outlook.move.add", m.add) } : {},
      ...m.drop !== undefined ? { drop: nameOf2("outlook.move.drop", m.drop) } : {},
      ...m.give !== undefined ? { give: namesOf("outlook.move.give", m.give) } : {},
      ...m.get !== undefined ? { get: refsOf("outlook.move.get", m.get) } : {}
    };
    out = { ...out, outlook: { ...input.outlook, move: mv } };
  }
  return out;
}

// src/outlook.ts
function resultSampler(e) {
  const res = e.results.map(([k]) => k.split("-").map(Number));
  const cum = [];
  let acc = 0;
  for (const [, p] of e.results)
    cum.push(acc += p);
  return (rand) => {
    const u = rand() * acc;
    let i = 0;
    while (i < cum.length - 1 && u >= cum[i])
      i++;
    return res[i];
  };
}
var nextPow2 = (n) => {
  let b = 1;
  while (b < n)
    b *= 2;
  return b;
};
function playOut(inp, chances, playoffChances, runs, seed, each) {
  const rand = mulberry32(seed);
  const myW0 = inp.record.wins, myT0 = inp.record.ties ?? 0, myL0 = inp.record.losses;
  const tv = each ? each.tieValue : 0.5;
  const mine = each ? each.weeks.map(resultSampler) : chances.map((c) => (r) => {
    const u = r();
    return u < c.win ? [1, 0, 0] : u < c.win + c.tie ? [0, 0, 1] : [0, 1, 0];
  });
  const tieRate = each && each.weeks.length ? each.weeks.reduce((a, w) => a + w.ties, 0) / (each.weeks.length * each.categories) : 0;
  const otherWeek = each ? (r) => {
    let w = 0, t = 0;
    for (let k = 0;k < each.categories; k++) {
      const u = r();
      if (u < tieRate)
        t++;
      else if (u < tieRate + (1 - tieRate) / 2)
        w++;
    }
    return [w, t];
  } : (r) => [r() < 0.5 ? 1 : 0, 0];
  let sumLoss = 0, sumTies = 0;
  const others = inp.standings ?? [];
  const n = others.length + 1;
  const P = inp.playoffs.teams;
  const B = nextPow2(P), byes = B - P, rounds = Math.log2(B);
  const left = chances.length;
  const finalWins = new Map;
  let sumWins = 0, make = 0, bye = 0, tiebreak = 0, title = 0;
  const seeds = Array(n).fill(0);
  const reach = Array(rounds).fill(0), won = Array(rounds).fill(0);
  for (let r = 0;r < runs; r++) {
    let w = myW0, t = myT0, l = myL0;
    for (const wk of mine) {
      const [a, b, c] = wk(rand);
      w += a;
      l += b;
      t += c;
    }
    sumWins += w;
    sumLoss += l;
    sumTies += t;
    finalWins.set(w, (finalWins.get(w) ?? 0) + 1);
    if (!inp.standings)
      continue;
    const myPts = w + tv * t;
    let above = 0, tied = 0, aboveOnTie = 0;
    const myTb = inp.record.tiebreak_value;
    for (const o of others) {
      let ow = o.wins, ot = o.ties ?? 0;
      for (let i = 0;i < left; i++) {
        const [a, b] = otherWeek(rand);
        ow += a;
        ot += b;
      }
      const pts = ow + tv * ot;
      if (pts > myPts)
        above++;
      else if (pts === myPts) {
        tied++;
        const tb = o.tiebreak_value;
        if (tb === undefined || myTb === undefined || tb === myTb) {
          if (rand() < 0.5)
            aboveOnTie++;
        } else if (tb > myTb)
          aboveOnTie++;
      }
    }
    const seed0 = above + aboveOnTie + 1;
    seeds[Math.min(seed0, n) - 1]++;
    const inPlayoffs = seed0 <= P;
    if (tied > 0 && above + 1 <= P && above + tied + 1 > P)
      tiebreak++;
    if (!inPlayoffs)
      continue;
    make++;
    if (seed0 <= byes)
      bye++;
    let alive = true;
    for (let k = seed0 <= byes ? 1 : 0;k < rounds && alive; k++) {
      reach[k]++;
      const p = playoffChances[k] ?? playoffChances[playoffChances.length - 1] ?? 0.5;
      if (rand() < p) {
        won[k]++;
        if (k === rounds - 1)
          title++;
      } else
        alive = false;
    }
  }
  const pct = (x) => Math.round(x / runs * 1000) / 10;
  return {
    finalWins,
    summary: {
      expected_final_wins: Math.round(sumWins / runs * 100) / 100,
      ...each ? { expected_final_record: { wins: Math.round(sumWins / runs * 10) / 10, losses: Math.round(sumLoss / runs * 10) / 10, ties: Math.round(sumTies / runs * 10) / 10 } } : {},
      ...inp.standings ? { playoffs: {
        make_pct: pct(make),
        bye_pct: pct(bye),
        seed_pct: seeds.map(pct),
        tiebreak_decides_pct: pct(tiebreak),
        round_win_pct: reach.map((rc, k) => rc > 0 ? Math.round(won[k] / rc * 1000) / 10 : 0),
        title_pct: pct(title)
      } } : {}
    }
  };
}
function runOutlook(inp, roster, weekWin, seed = 1, each, opts) {
  if (!inp.record || ![inp.record.wins, inp.record.losses].every((x) => Number.isInteger(x) && x >= 0))
    throw new Error("outlook.record needs whole wins and losses");
  if (!Array.isArray(inp.remaining) || inp.remaining.length === 0)
    throw new Error("outlook.remaining must list the weeks you still play (week_start, and the opponent's roster when known)");
  if (inp.remaining.length > 30)
    throw new Error("outlook.remaining has more than 30 weeks");
  if (!inp.playoffs || !Number.isInteger(inp.playoffs.teams) || inp.playoffs.teams < 1 || !/^\d{4}-\d{2}-\d{2}$/.test(inp.playoffs.first_week ?? ""))
    throw new Error("outlook.playoffs needs teams and first_week (YYYY-MM-DD, a Monday)");
  if (inp.standings && inp.playoffs.teams > inp.standings.length + 1)
    throw new Error("outlook.playoffs.teams is larger than the league (standings lists the other teams)");
  const weeks = inp.weeks ?? 2000;
  const runs = inp.runs ?? 5000;
  const assumptions = [];
  const rounds = Math.log2(nextPow2(inp.playoffs.teams));
  const sim = (r) => {
    const per = inp.remaining.map((w) => ({ w, ...weekWin(w.week_start, r, w.opponent, weeks) }));
    const playoff = Array.from({ length: rounds }, (_, k) => weekWin(addDays(inp.playoffs.first_week, 7 * k), r, undefined, weeks).win);
    const eachWeeks = each ? per.map((x) => {
      if (!x.each)
        throw new Error("outlook: an each-category league needs each week's category result");
      return x.each;
    }) : undefined;
    const { summary, finalWins } = playOut(inp, per.map((x) => ({ win: x.win, tie: x.tie })), playoff, runs, seed, each && eachWeeks ? { weeks: eachWeeks, categories: each.categories, tieValue: each.tieValue } : undefined);
    return { per, playoff, summary, finalWins };
  };
  const base = sim(roster);
  const pct1 = (x) => Math.round(x * 1000) / 10;
  if (base.summary.playoffs)
    base.summary.playoffs.round_week_win_pct = base.playoff.map(pct1);
  const total = [...base.finalWins.values()].reduce((a, b) => a + b, 0);
  const finalWinsPct = Object.fromEntries([...base.finalWins.entries()].sort((a, b) => a[0] - b[0]).map(([k, v]) => [String(k), Math.round(v / total * 1000) / 10]));
  const out = {
    weeks_left: inp.remaining.length,
    ...base.summary,
    per_week: base.per.map((x) => ({
      week_start: x.w.week_start,
      opponent: x.w.opponent && x.w.opponent.length > 0 ? "roster" : "typical",
      win_pct: Math.round(x.win * 100),
      tie_pct: Math.round(x.tie * 100),
      games_source: x.source,
      ...x.incomplete ? { schedule_incomplete: true } : {},
      ...x.current ? { current: x.current } : {},
      ...each && x.each ? { expected_categories: Math.round(x.each.score * 100) / 100, most_likely: x.each.results[0]?.[0] ?? "" } : {}
    })),
    ...each ? { each_category: { categories: each.categories, tie_value: each.tieValue } } : {},
    schedule_incomplete: base.per.some((x) => x.incomplete),
    final_wins_pct: finalWinsPct,
    ...inp.playoffs.tiebreaker ? { tiebreaker: inp.playoffs.tiebreaker } : {},
    assumptions
  };
  if (inp.move) {
    const norm = (mv) => ({
      ...mv.add !== undefined ? { add: refOf("outlook.move.add", mv.add) } : {},
      ...mv.drop !== undefined ? { drop: nameOf2("outlook.move.drop", mv.drop) } : {},
      ...mv.give !== undefined ? { give: namesOf("outlook.move.give", mv.give) } : {},
      ...mv.get !== undefined ? { get: refsOf("outlook.move.get", mv.get) } : {}
    });
    const score = (raw) => {
      const mv = norm(raw);
      const drop = new Set([...mv.drop ? [mv.drop] : [], ...mv.give ?? []].map((s) => s.toLowerCase()));
      const next = [...roster.filter((p) => !drop.has(p.name.toLowerCase())), ...mv.add ? [mv.add] : [], ...mv.get ?? []];
      const run = sim(next), m = run.summary;
      const mean = (xs) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
      const weekDelta = mean(run.per.map((x, i) => x.win - base.per[i].win));
      const roundDelta = mean(run.playoff.map((x, i) => x - base.playoff[i]));
      const label = [mv.add ? `add ${mv.add.name}` : "", mv.drop ? `drop ${mv.drop}` : "", mv.give?.length ? `give ${mv.give.join(", ")}` : "", mv.get?.length ? `get ${mv.get.map((g) => g.name).join(", ")}` : ""].filter(Boolean).join(", ");
      return {
        label,
        expected_final_wins: m.expected_final_wins,
        delta_wins: Math.round((m.expected_final_wins - base.summary.expected_final_wins) * 100) / 100,
        ...m.expected_final_record ? { expected_final_record: m.expected_final_record } : {},
        ...m.playoffs ? {
          playoffs_make_pct: m.playoffs.make_pct,
          title_pct: m.playoffs.title_pct,
          delta_playoff_points: Math.round((m.playoffs.make_pct - base.summary.playoffs.make_pct) * 10) / 10,
          delta_title_points: Math.round((m.playoffs.title_pct - base.summary.playoffs.title_pct) * 10) / 10,
          round_week_win_pct: run.playoff.map(pct1),
          round_delta_points: pct1(roundDelta)
        } : {},
        week_delta_points: pct1(weekDelta)
      };
    };
    out.move = score(inp.move);
    if (opts?.moveIfOutAMonth) {
      const { label: _l, ...alt } = score(opts.moveIfOutAMonth.move);
      out.move.if_out_a_month = { players: opts.moveIfOutAMonth.players, back_next_week: opts.moveIfOutAMonth.back_next_week, out_a_month: opts.moveIfOutAMonth.out_a_month, ...alt };
    }
  }
  assumptions.push(`Each remaining week's win chance is the weekly simulation for your roster as it stands (${weeks} simulated weeks each): no future adds, drops, trades or injuries are assumed.`, `Season simulated ${runs} times with a fixed seed. Weeks with no schedule in the data use an average week of games and are marked "assumed".`);
  if (each) {
    const r = inp.record, n = r.wins + r.losses + (r.ties ?? 0);
    assumptions.push(`Every category is its own win, loss or tie in this league's standings (${each.categories} a week; a tie counts ${each.tieValue} of a win). Each remaining week adds a category result drawn from that week's simulated results; other teams' categories are fair coin flips, with ties at your average tie rate. Playoff rounds are won by taking more categories.`);
    if (n % each.categories !== 0)
      assumptions.unshift(`WARNING: your record (${r.wins}-${r.losses}-${r.ties ?? 0}, ${n} results) is not a multiple of ${each.categories} categories. In this league the record counts every category: check that it is the category record from the standings.`);
  }
  if (inp.standings) {
    assumptions.push("Other teams' remaining results are fair coin flips: their rosters are not known, so a team that is strong or weak this season is not credited for it. This understates the gap at the top and bottom of the table.", `Seeds are decided by record (a tie counts half). A tie in the record is settled by the league's tiebreaker${inp.playoffs.tiebreaker ? ` (${inp.playoffs.tiebreaker})` : ""} only as far as it is known now; otherwise by a coin flip. "tiebreak_decides_pct" is how often your spot hung on such a tie.`, `Playoff rounds use a typical opponent in each round's week (the real opponent is not known until seeding). ${nextPow2(inp.playoffs.teams) - inp.playoffs.teams} top seed(s) get a first-round bye in a bracket of ${nextPow2(inp.playoffs.teams)}.`);
  } else
    assumptions.push("No standings were given, so only your regular-season wins are projected. Give every other team's record for the playoff chance.");
  return out;
}

// src/analyze.ts
function unresolvedTradeNames(t, players) {
  const out = [];
  for (const side of ["give", "get"])
    for (const r of t[side] ?? []) {
      const h = resolvePlayer(r.name, players);
      if (h.status === "matched")
        continue;
      out.push({ input: r.name, side, status: h.status, candidates: (h.status === "ambiguous" ? h.candidates : h.closest).map((p) => p.name) });
    }
  return out;
}
var TEAM_CHECK_DAILY_NOTE = "Every active player counts here, bench included, as if each plays all his games; the daily limit on starters is not applied to these percentiles. This check does not measure one player's value; the waiver and trade tools score that with daily lineups.";
function percentileBasis(o) {
  const benchmark = `teams from ${o.leagues} simulated ${o.teams}-team snake drafts (a benchmark of a league the same size, not a rank in your league)`;
  const counted = `all ${o.counted} of your active players, bench included${o.week ? ", with this week's games" : ""}`;
  const left = [
    ...o.il.length ? [`${o.il.join(", ")} (IL)`] : [],
    ...o.bench?.length ? [`${o.bench.join(", ")} (bench)`] : []
  ];
  return {
    benchmark,
    counted_players: o.counted,
    counted,
    excluded_il: o.il,
    ...o.bench ? { excluded_bench: o.bench } : {},
    say: `Each percentile is your team's standing among ${benchmark}. It counts ${counted}${left.length ? `; left out: ${left.join("; ")}` : ""}. The 1st percentile means weaker than almost every simulated team, not last place in your league.`,
    ...o.daily ? { daily_lineups_note: TEAM_CHECK_DAILY_NOTE } : {}
  };
}
function check(input) {
  const { teams, roster_spots } = input.league ?? {};
  if (!Number.isInteger(teams) || teams < 4 || teams > 30)
    throw new Error("league.teams must be a whole number from 4 to 30");
  if (!Number.isInteger(roster_spots) || roster_spots < 5 || roster_spots > 20)
    throw new Error("league.roster_spots must be a whole number from 5 to 20 (active slots, not IL)");
  if (!Array.isArray(input.roster) || input.roster.length === 0)
    throw new Error("roster must list at least one player");
  if (input.roster.length > 40)
    throw new Error("roster has more than 40 players");
  const ss = input.league.season_start;
  if (ss !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(ss))
    throw new Error("league.season_start must be a date (YYYY-MM-DD): the league's first day");
}
function leagueEnd(input) {
  const o = input.outlook;
  if (!o)
    return input;
  const end = seasonEndOf(input), lp = input.league.playoffs;
  const remaining = end && o.remaining ? o.remaining.filter((w) => w.week_start <= end) : o.remaining;
  const playoffs = lp && (lp.first_week || lp.teams) ? { ...lp.teams ? { teams: lp.teams } : {}, ...lp.first_week ? { first_week: lp.first_week } : {}, ...o.playoffs } : o.playoffs;
  return { ...input, outlook: { ...o, remaining, ...playoffs ? { playoffs } : {} } };
}
function analyzeLeague(inputIn, snapshotIn) {
  if (inputIn.draft)
    return draftHelp(inputIn, snapshotIn);
  const normalized = leagueEnd(normalizeMoves(inputIn));
  check(normalized);
  const espnSt = withEspnStatuses(normalized, snapshotIn, asOfOf(normalized, snapshotIn));
  const espn = withEspnReturnDates(espnSt.input, snapshotIn, asOfOf(normalized, snapshotIn));
  const input = espn.input;
  const espnLine = [espnStatusLine(espnSt.used, snapshotIn), espnReturnLine(espn.used, snapshotIn)].filter(Boolean).join(" ") || undefined;
  if (input.league.format === "roto") {
    const r = analyzeRoto(input, snapshotIn);
    if (espnLine)
      r.assumptions.unshift(espnLine);
    const over = overfull(input);
    if (over)
      r.warnings.unshift(`WARNING: ${overLine(over)}`);
    r.team_card = buildTeamCheckCard(r, input.team_name);
    if (over)
      r.team_card.notes = r.team_card.notes.map((n) => n.replace(/^WARNING: /, ""));
    r.standings_card = buildRotoStandingsCard(r);
    if (espnLine)
      r.team_card.notes.push(espnLine);
    if (input.as_of)
      markStale(r, snapshotIn, input.as_of);
    return r;
  }
  const snapshot = withScheduleDays(input, snapshotIn);
  const fmt = formatOf2(input.league);
  const po = periodOver(input, snapshot);
  const out = dispatch(po.input, snapshot);
  if (po.over && out.matchup) {
    out.matchup.period_over = po.over;
    out.matchup.card.header.note = po.over.note;
    if (po.over.final)
      out.matchup.card.final = po.over.final;
    out.matchup.assumptions.unshift(po.over.final ? `The matchup period ${po.over.ended.start} to ${po.over.ended.end} is over: the live score given is the final.` : `The matchup period ${po.over.ended.start} to ${po.over.ended.end} is over, so ${po.over.showing.start} to ${po.over.showing.end} is shown, against typical opponents: the opponent read was the ended period's. Read the new opponent from the league page to compare with them.`);
  }
  if (input.outlook)
    out.outlook = outlookFor(input, snapshot);
  if (espnLine) {
    out.assumptions.unshift(espnLine);
    if (espn.used.length)
      out.espn_return_dates = espn.used;
    if (espnSt.used.length)
      out.espn_statuses = espnSt.used;
    if (out.matchup) {
      out.matchup.assumptions.unshift(espnLine);
      const dates = new Map(espn.used.map((u) => [u.name.toLowerCase(), u.return_date]));
      for (const r of [...out.matchup.rosters.you, ...out.matchup.rosters.opponent ?? []]) {
        const d = dates.get(r.name.toLowerCase());
        if (d && !r.note)
          r.note = `OUT: ESPN return date ${shortDate(d)}`;
      }
      out.matchup.card.notes = [...out.matchup.card.notes ?? [], espnLine];
      if (out.matchup.lineup_card)
        out.matchup.lineup_card.notes = [...out.matchup.lineup_card.notes, espnLine];
    }
  }
  if (fmt.note)
    out.warnings.unshift(`WARNING: ${fmt.note}`);
  const over = overfull(input);
  const overText = over ? overLine(over) : undefined;
  if (overText) {
    out.warnings.unshift(`WARNING: ${overText}`);
    if (out.matchup) {
      out.matchup.card.notes = [overText, ...out.matchup.card.notes ?? []];
      if (out.matchup.lineup_card)
        out.matchup.lineup_card.notes = [overText, ...out.matchup.lineup_card.notes];
    }
  }
  const teamPunt = parsePunt(input.punt, "custom_categories" in out ? out.categories_used : CATEGORIES, "custom_categories" in out && Boolean(out.points));
  const teamCheckOnly = !input.waiver && !input.trade && !input.outlook && !input.basis_horizon && !input.matchup?.opponent;
  const pointsOut = "custom_categories" in out && Boolean(out.points);
  if (teamCheckOnly && !pointsOut && (input.league_rosters?.length || input.league.lineup_lock === "daily")) {
    const codes = "custom_categories" in out ? out.categories_used : [...CATEGORIES];
    const slots = lineupSetting(input, input.matchup?.lineup_slots).slots;
    const lr = leagueRank(input, snapshot, codes, slots, fmt.each, { ...teamPunt ? { punt: teamPunt } : {} });
    if (lr)
      out.league_rank = lr;
  }
  if (teamPunt) {
    out.punt_view = teamPuntView(out, teamPunt, "custom_categories" in out ? out.categories_used : CATEGORIES);
    if (out.league_rank?.headline.punt)
      out.punt_view.league = { source: out.league_rank.source, ...out.league_rank.headline.punt };
    out.assumptions.push(`Your stated punt (${teamPunt.join(", ")}): \`punt_view\` counts the team over the ${out.punt_view.kept.length} kept categories only (percentiles, weekly chances, expected categories won, and${"custom_categories" in out ? "" : " the players ranked weakest first"}); the overall numbers count every category. This is your stated strategy, not a finding.`);
  }
  out.team_card = buildTeamCheckCard(out, input.team_name);
  if (out.league_rank) {
    applyLeagueRank(out.team_card, out.league_rank);
    const lrk = out.league_rank;
    if (lrk.il_note)
      out.team_card.notes.unshift(lrk.il_note);
    if ("players" in out && Array.isArray(out.players) && (lrk.back_from_il || lrk.out_for_season)) {
      const key = (n) => {
        const h = resolvePlayer(n, snapshot.players);
        return (h.status === "matched" ? h.player.name : n).toLowerCase();
      };
      const back = new Map((lrk.back_from_il ?? []).map((x) => [x.name.toLowerCase(), x]));
      const season = new Set((lrk.out_for_season ?? []).map((x) => x.toLowerCase()));
      for (const p of out.players) {
        if (p.status !== "IL")
          continue;
        const b = back.get(key(p.name));
        if (b)
          p.note = `On IL: not in the percentiles; the league rank counts him from ${shortDate(b.date)} (${b.source === "given" ? "return date given" : "no return date: assumed back next week"}).`;
        else if (season.has(key(p.name)))
          p.note = "On IL, out for the season: not counted.";
      }
    }
    for (const l of out.league_rank.left_out ?? [])
      out.team_card.notes.push(`${l.team}: ${l.players.join(", ")} not found, left out.`);
  }
  if (out.punt_view) {
    const kept = new Set(out.punt_view.kept);
    out.team_card.rows = out.team_card.rows.filter((r) => kept.has(r.name));
    out.team_card.notes.push(teamPuntLine(out.punt_view));
  }
  if (out.league_rank?.source === "leaguemates")
    leaguematesOnly(out);
  const rookies = ("players" in out && Array.isArray(out.players) ? out.players : []).filter((p) => p.basis?.rookie?.counted_as === "average");
  if (rookies.length)
    out.team_card.notes.push(`Rookie${rookies.length === 1 ? "" : "s"} counted as last season's average player until ${shortDate(rookies[0].basis.rookie.until)}: ${rookies.map((p) => p.name).join(", ")}.`);
  if (espnLine)
    out.team_card.notes.push(espnLine);
  if (overText)
    out.team_card.notes = out.team_card.notes.map((n) => n === `WARNING: ${overText}` ? overText : n);
  if (input.as_of)
    markStale(out, snapshotIn, input.as_of);
  return out;
}
var SIMULATED_ONLY = /^(Benchmark: |Bands by percentile|Season-long strength|Daily lineup limits are not modelled|FG% and FT% are ranked by the team's rate|Your stated punt )/;
function leaguematesOnly(out) {
  delete out.categories;
  delete out.ranking;
  delete out.percentile_basis;
  delete out.matchup;
  const lr = out.league_rank;
  const pv = out.punt_view;
  if (pv) {
    delete pv.ranking;
    delete pv.week;
  }
  const assumptions = out.assumptions.filter((a) => !SIMULATED_ONLY.test(a));
  if (pv)
    assumptions.push(`Your stated punt (${pv.punted.join(", ")}): \`punt_view.league\` counts the team over the ${pv.kept.length} kept categories only, against your leaguemates; the overall numbers count every category. This is your stated strategy, not a finding.`);
  assumptions.push(lr.say);
  out.assumptions = assumptions;
  for (const p of out.players ?? []) {
    p.note = p.note.replace("On IL: not in the percentiles; the league rank counts him", "On IL: the league rank counts him");
  }
}
function outlookFor(input, snapshot) {
  const periods = checkPeriods(input.league.matchup_periods, "league.matchup_periods");
  const seen = new Set;
  const remaining = (input.outlook.remaining ?? []).filter((w) => {
    const start = periodAt(w.week_start, periods).start;
    if (seen.has(start))
      return false;
    seen.add(start);
    return true;
  });
  const asOf0 = asOfOf(input, snapshot);
  const first = remaining[0], firstP = first ? periodAt(first.week_start, periods) : undefined;
  const current = first && firstP && firstP.start < asOf0 && asOf0 <= firstP.end ? first : undefined;
  const sfIn = input.outlook.so_far;
  const preAssume = [];
  if (sfIn) {
    if (!current)
      preAssume.push(`outlook.so_far not used: the first week in outlook.remaining (${first?.week_start ?? "none"}) is not a matchup period under way on ${asOf0}.`);
    else if (!current.opponent?.length)
      throw new Error("outlook.so_far needs the current opponent's roster: outlook.remaining[0].opponent");
  }
  const weekWin = (weekStart, roster, opponent, weeks) => {
    const isCurrent = current !== undefined && weekStart === current.week_start && Boolean(opponent?.length);
    const live = isCurrent && sfIn ? sfIn : undefined;
    const o = analyzeLeague({
      ...input,
      outlook: undefined,
      waiver: undefined,
      trade: undefined,
      leagues: 30,
      roster,
      basis_horizon: "rest_of_season",
      il_returns: true,
      matchup: { week_start: weekStart, weeks, ...opponent ? { opponent } : {}, ...live ? { so_far: live } : {}, ...input.matchup?.lineup_slots ? { lineup_slots: input.matchup.lineup_slots } : {} }
    }, snapshot);
    const cur = current !== undefined && weekStart === current.week_start ? { current: live && liveScoreRead(o.matchup.live_score) ? "live" : "fresh" } : {};
    return { win: o.matchup.week_win_prob, tie: o.matchup.week_tie_prob ?? 0, source: o.matchup.games_source, ...o.matchup.schedule_incomplete ? { incomplete: true } : {}, ...o.matchup.each_category_prob ? { each: o.matchup.each_category_prob } : {}, ...cur };
  };
  const asOf = asOfOf(input, snapshot), backNext = nextMonday(asOf), backMonth = addDays(asOf, OUT_A_MONTH_DAYS);
  const noDate = (r) => !r.return_date && !outForSeason(r.injury) && (outNoDate(r.injury, r.return_date) || r.status === "IL");
  const pin = (d) => (r) => noDate(r) ? { ...r, return_date: d } : r;
  const pinned = remaining.map((w) => w.opponent ? { ...w, opponent: w.opponent.map(pin(backNext)) } : w);
  const mv0 = input.outlook.move;
  let ilFullMove = [];
  const mv = (() => {
    if (!mv0 || !mv0.add && !mv0.get?.length)
      return mv0;
    const recv = [...mv0.add ? [mv0.add] : [], ...mv0.get ?? []];
    const sentNames = new Set([...mv0.drop ? [mv0.drop] : [], ...mv0.give ?? []].map((x) => x.toLowerCase()));
    const sentIL = input.roster.filter((r) => r.status === "IL" && sentNames.has(r.name.toLowerCase())).length;
    const p = placeReceived(recv.map((r) => ({ name: r.name, ref: r, out: Boolean(availabilityFromHost(r.status === "IL" && !r.injury ? "OUT" : r.injury, r.return_date, asOf0, null).av) })), input.roster, sentIL, input.league);
    ilFullMove = p.full;
    const place = (r, i) => {
      if (p.il[i])
        return { ...r, status: "IL" };
      if (r.status === "IL") {
        const { status: _s, ...rest } = r;
        return rest.injury ? rest : { ...rest, injury: "OUT" };
      }
      return r;
    };
    const nAdd = mv0.add ? 1 : 0;
    return { ...mv0, ...mv0.add ? { add: place(mv0.add, 0) } : {}, ...mv0.get ? { get: mv0.get.map((g, i) => place(g, nAdd + i)) } : {} };
  })();
  const withMove = (d) => mv ? { ...mv, ...mv.add ? { add: pin(d)(mv.add) } : {}, ...mv.get ? { get: mv.get.map(pin(d)) } : {} } : undefined;
  const outs = input.roster.filter(noDate).map((r) => r.name);
  const received = [...mv?.add ? [mv.add] : [], ...mv?.get ?? []].filter(noDate).map((r) => r.name);
  const fmtEach = formatOf2(input.league).each;
  const each = fmtEach ? { categories: input.league.categories ? parseCategories(input.league.categories).length : CATEGORIES.length, tieValue: fmtEach.tieValue } : undefined;
  const out = runOutlook({ ...input.outlook, remaining: pinned, ...mv ? { move: withMove(backNext) } : {} }, input.roster.map(pin(backNext)), weekWin, input.seed ?? 1, each, received.length ? { moveIfOutAMonth: { move: withMove(backMonth), players: received, back_next_week: backNext, out_a_month: backMonth } } : undefined);
  if (outs.length) {
    const { move: _m, ...noMove } = input.outlook;
    const alt = runOutlook({ ...noMove, remaining: pinned }, input.roster.map(pin(backMonth)), weekWin, input.seed ?? 1, each);
    out.out_no_date = {
      players: outs,
      back_next_week: backNext,
      out_a_month: backMonth,
      if_out_a_month: {
        expected_final_wins: alt.expected_final_wins,
        ...alt.expected_final_record ? { expected_final_record: alt.expected_final_record } : {},
        ...alt.playoffs ? { playoffs_make_pct: alt.playoffs.make_pct, title_pct: alt.playoffs.title_pct } : {}
      }
    };
    out.assumptions.unshift(`${outs.join(", ")} ${outs.length === 1 ? "is" : "are"} tagged OUT with no return date. The numbers above assume ${outs.length === 1 ? "him" : "them"} back next week (${backNext}); \`out_no_date.if_out_a_month\` plays the season out with ${outs.length === 1 ? "him" : "them"} out a month (back ${backMonth}). Both are assumptions; a return date in the request replaces them.`);
  }
  if (ilFullMove.length && out.move) {
    out.move.il_full = ilFullMove;
    out.assumptions.unshift(`${ilFullNote(ilFullMove)} Your injured-list slots are all taken, so with the move ${ilFullMove.length === 1 ? "he is" : "they are"} counted in an active roster spot.`);
  }
  if (received.length)
    out.assumptions.unshift(`${received.join(", ")} (from the move) ${received.length === 1 ? "is" : "are"} tagged OUT with no return date. \`move\` assumes ${received.length === 1 ? "him" : "them"} back next week (${backNext}); \`move.if_out_a_month\` is the same move with ${received.length === 1 ? "him" : "them"} out a month (back ${backMonth}), your own roster as in the headline. Both are assumptions; a return date in the request replaces them.`);
  out.assumptions.unshift(...preAssume);
  if (remaining.length < (input.outlook.remaining ?? []).length)
    out.assumptions.unshift(`Matchup periods longer than a week count as one matchup: ${(input.outlook.remaining ?? []).length - remaining.length} listed week(s) inside one were left out.`);
  const format = input.league.scoring ? "points" : `${input.league.categories?.length ?? 9} categories`;
  out.card = buildOutlookCard(out, { ...input.outlook, remaining }, { ...input.team_name ? { teamName: input.team_name } : {}, format, periods });
  const il = input.roster.filter((r) => r.status === "IL");
  const nameOf = (r) => {
    const h = resolvePlayer(r.name, snapshot.players);
    return h.status === "matched" ? h.player.name : r.name;
  };
  const backIL = il.filter((r) => !(outForSeason(r.injury) && !r.return_date)).map((r) => ({ name: nameOf(r), date: r.return_date ?? backNext, source: r.return_date ? "given" : "assumed" }));
  const seasonOut = il.filter((r) => outForSeason(r.injury) && !r.return_date).map(nameOf);
  if (backIL.length || seasonOut.length) {
    if (backIL.length)
      out.back_from_il = backIL;
    if (seasonOut.length)
      out.out_for_season = seasonOut;
    const list = (src) => backIL.filter((x) => x.source === src).map((x) => `${x.name} ${shortDate(x.date)}`).join(", ");
    const line = [
      ...backIL.length ? [`Back from IL: ${[list("given") && `${list("given")} (your dates)`, list("assumed") && `${list("assumed")} (no return date: assumed back next week, also scored out a month)`].filter(Boolean).join("; ")}.`] : [],
      ...seasonOut.length ? [`Out for the season: ${seasonOut.join(", ")}.`] : []
    ].join(" ");
    out.assumptions.unshift(`${line} From the week a player is back he is in your active roster; when that passes your ${input.league.roster_spots} roster spots, your lowest-valued active player sits out.`);
    out.card.notes.unshift(line);
  }
  return out;
}
function dispatch(input, snapshot) {
  if (input.league.scoring && input.league.categories)
    throw new Error("give league.categories or league.scoring, not both");
  if (input.league.scoring) {
    const w = parseWeights(input.league.scoring);
    const out = analyzeAny(input, snapshot, Object.keys(w), w);
    const skipped = untrackedScoring(input.league.scoring);
    if (skipped.length)
      out.assumptions.push(`NOT SCORED: ${skipped.join(", ")}. We have no data for these rare events (about 0.4% of a typical week's points), so they are left out of every number here.`);
    return out;
  }
  if (input.league.categories) {
    const codes = parseCategories(input.league.categories);
    if (!isStandardNine(codes))
      return analyzeAny(input, snapshot, codes);
  }
  return analyze(input, snapshot);
}
function analyze(input, snapshotIn) {
  check(input);
  const snapshot = withScheduleDays(input, snapshotIn);
  const reference = input.reference ?? snapshot.reference_season;
  const { teams, roster_spots } = input.league;
  const lb = leagueBaseline(snapshot, teams * roster_spots, reference, input.team_games);
  const { pool, currentSeason, currentPool, teamGames, weightCurrent: w } = lb;
  let baseline = lb.baseline;
  const blendInfo = { reference_season: reference, current_season: w > 0 ? currentSeason : null, team_games: w > 0 ? teamGames : 0, weight_current: w };
  const simSeasonGames = seasonGamesOf(snapshot.players, currentSeason);
  const simRecent = splitsFor(snapshot.recent, currentSeason);
  const simForm = [];
  for (const sp of snapshot.players) {
    const e = estimateForm(sp, { reference, current: currentSeason, horizon: "rest_of_season", recent: simRecent, seasonGames: simSeasonGames });
    if (e.averages)
      simForm.push({ player_id: sp.id, averages: e.averages });
  }
  const sim = simForm.map((p) => {
    const z = categoryZ(p.averages, baseline);
    const a = p.averages;
    return {
      id: p.player_id,
      z,
      total: fantasyValueOf(z),
      shots: { fgm: a.fgm ?? a.fga * a.fg_pct, fga: a.fga, ftm: a.ftm ?? a.fta * a.ft_pct, fta: a.fta }
    };
  });
  const benchmark = simulateBenchmark(sim, { teams, rosterSpots: roster_spots }, { leagues: input.leagues ?? 500, seed: input.seed ?? 1, lineupSlots: roster_spots });
  const names = [];
  const seasonGames = seasonGamesOf(snapshot.players, currentSeason);
  const rookie = rookieRuleFor(snapshot.players, reference, asOfOf(input, snapshot), input.league.season_start);
  const roster = input.roster.map((r) => {
    const m = resolvePlayer(r.name, snapshot.players);
    const status = r.status === "IL" ? "IL" : undefined;
    if (m.status === "matched") {
      names.push({ input: r.name, status: "matched", matched: m.player.name });
      const estimate = estimateForm(m.player, { reference, current: currentSeason, horizon: "rest_of_season", recent: splitsFor(snapshot.recent, currentSeason), seasonGames, rookie });
      return { name: m.player.name, status, history: historyOf(m.player), estimate };
    }
    names.push(unmatchedName(r.name, m));
    return { name: r.name, status, history: { player_id: null, name: r.name, seasons: [] } };
  });
  const result = assessTeam(roster, baseline, benchmark, { reference, current: currentPool.length > 0 ? currentSeason : undefined, basisNote: formNote("rest_of_season", splitsFor(snapshot.recent, currentSeason)) });
  if (w > 0)
    result.assumptions.push(`League baseline: ${Math.round((1 - w) * 100)}% ${reference}, ${Math.round(w * 100)}% ${currentSeason} (season blend after ${teamGames} games, w = g/(g+40)).`);
  for (const n of names) {
    if (n.status === "ambiguous")
      result.assumptions.push(`"${n.input}" could be more than one player; counted as an average player until clarified.`);
    if (n.status === "not_found")
      result.assumptions.push(`"${n.input}" was not found (misspelled, or a rookie not in the data yet); counted as an average player.`);
  }
  const ranking = CATEGORIES.map((c) => ({ category: c, band: result.categories[c].band, percentile: Math.round(result.categories[c].percentile) })).sort((a, b) => b.percentile - a.percentile);
  const matchup = input.matchup ? runMatchup(input, snapshot, reference, currentSeason, baseline, names) : undefined;
  const live = input.waiver && matchup ? liveWaiverOf(input, matchup, (add, drop, alts) => liveMoveScore(runMatchup(liveMoveInput(input, add, drop, alts), snapshot, reference, currentSeason, baseline, [], true).daily, add.name, drop, alts), (adds, drops, o) => runMatchup(livePlanInput(input, adds, drops, o), snapshot, reference, currentSeason, baseline, [], true).daily?.stream_plan) : undefined;
  const waiver = input.waiver ? runWaiver(input, snapshot, reference, currentSeason, baseline, matchup?.category_status?.categories, live) : undefined;
  const trade = input.trade ? runTrade(input, snapshot, reference, currentSeason, baseline) : undefined;
  return {
    ...result,
    snapshot: { generated_at: snapshot.generated_at, reference_season: snapshot.reference_season },
    baseline: blendInfo,
    league: input.league,
    names,
    ranking,
    percentile_basis: percentileBasis({
      teams,
      leagues: benchmark.leagues,
      counted: result.players.filter((p) => p.counted).length,
      week: false,
      il: result.players.filter((p) => p.status === "IL").map((p) => p.name),
      daily: input.league.lineup_lock === "daily"
    }),
    warnings: [...leftOutWarnings([names, matchup?.names, waiver?.names, trade?.names]), ...(matchup?.so_far_notes ?? []).map((n) => `WARNING: ${n}`)],
    ...matchup ? { matchup } : {},
    ...waiver ? { waiver } : {},
    ...trade ? { trade } : {}
  };
}
function leftOutWarnings(lists) {
  const seen = new Set, out = [];
  for (const n of lists.flatMap((l) => l ?? [])) {
    if (n.status === "matched" || seen.has(n.input))
      continue;
    seen.add(n.input);
    out.push(n.status === "ambiguous" ? `WARNING: "${n.input}" could be ${n.candidates?.map((c) => c.name).join(", ") ?? "more than one player"}; left out of the numbers until you say which.` : `WARNING: "${n.input}" was not found${n.closest?.length ? ` (closest: ${n.closest.map((c) => c.name).join(", ")})` : ""}; left out of the numbers until you say which player.`);
  }
  return out;
}
function lineupSetting(input, lineupSlots, label = "lineup_slots") {
  const { roster_spots } = input.league;
  if (input.league.slots) {
    const list = parseSlots(input.league.slots);
    if (lineupSlots !== undefined && lineupSlots !== list.length)
      throw new Error(`${label} (${lineupSlots}) does not match league.slots (${list.length} slots): give one or the other`);
    return { slots: list.length, slotList: list };
  }
  const slots = lineupSlots ?? roster_spots;
  if (!Number.isInteger(slots) || slots < 1 || slots > 20)
    throw new Error(`${label} must be a whole number from 1 to 20`);
  return { slots };
}
var asOfOf = (input, snapshot) => input.as_of ?? snapshot.generated_at.slice(0, 10);
function withScheduleDays(input, snapshot) {
  const given = input.schedule_days;
  if (!given)
    return snapshot;
  const dates = Object.keys(given).sort();
  const own = snapshot.schedule?.days;
  if (dates.length === 0 || !own)
    return { ...snapshot, schedule: { source: snapshot.schedule?.source ?? "request", ...snapshot.schedule, days: given } };
  const lo = dates[0], hi = dates[dates.length - 1];
  const keep = Object.keys(own).filter((d) => d < lo || d > hi);
  const days = Object.fromEntries([...keep, ...dates].sort().map((d) => [d, given[d] ?? own[d]]));
  return { ...snapshot, schedule: { source: snapshot.schedule?.source ?? "request", ...snapshot.schedule, days } };
}
function scheduleEnd(snapshot) {
  const days = Object.keys(snapshot.schedule?.days ?? {}).sort();
  const weeks = snapshot.schedule?.weeks ?? [];
  const lastDay = days[days.length - 1] ?? "", lastWeek = weeks.length ? addDays(weeks[weeks.length - 1].start, 6) : "";
  return lastWeek > lastDay ? lastWeek : lastDay;
}
function regularSeasonEnd(snapshot) {
  const end = scheduleEnd(snapshot);
  const today = snapshot.generated_at.slice(0, 10);
  const y = String(Number(today.slice(0, 4)) + (Number(today.slice(5, 7)) >= 8 ? 1 : 0));
  if (end.slice(0, 4) === y && end.slice(5, 7) >= "03")
    return end;
  const apr12 = `${y}-04-12`;
  return addDays(apr12, -new Date(apr12 + "T00:00:00Z").getUTCDay());
}
function seasonEndOf(input) {
  const e = input.league.season_end;
  if (e === undefined)
    return;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e))
    throw new Error("league.season_end must be a date (YYYY-MM-DD): the last day of the fantasy playoffs");
  return e;
}
var untilSeasonEnd = (input, list) => {
  const e = seasonEndOf(input);
  return e ? list.filter((w) => w.start <= e) : list;
};
var beforePlayoffs = (input, list) => {
  const pf = input.trade ? input.league.playoffs?.first_week : undefined;
  return pf ? list.filter((w) => w.start < pf) : list;
};
function tradeStart(input, snapshot) {
  const asOf = asOfOf(input, snapshot);
  const period = periodAt(mondayOf(asOf), checkPeriods(input.league.matchup_periods, "league.matchup_periods"));
  return { input: { ...input, as_of: asOf }, snapshot: afterMatchup(snapshot, period.end) };
}
function matchupPeriod(input, snapshot, weekStartIn, fallback) {
  const periods = checkPeriods(input.league.matchup_periods, "league.matchup_periods");
  const period = periodAt(weekStartIn, periods, input.matchup?.period_end);
  if (period.days === 7) {
    const week = scheduleWeeks(snapshot).find((w) => w.start === weekStartIn) ?? fallback;
    return { period, long: false, weekStart: weekStartIn, ...week ? { week } : {}, tbd: week?.tbd_slots ?? 0, maxLeft: 7 };
  }
  const pg = periodGames(snapshot, scheduleWeeks(snapshot), period);
  return {
    period,
    long: true,
    weekStart: period.start,
    ...pg ? { week: { games: pg.games, ...pg.tbd ? { tbd_slots: pg.tbd } : {} } } : {},
    tbd: pg?.tbd ?? 0,
    ...pg?.tbd ? { tbdNote: PERIOD_TBD_NOTE(pg.tbd, period, pg.tbdDays) } : {},
    maxLeft: period.days
  };
}
function periodsNote(assumptions, scheduled) {
  const long = scheduled.filter((w) => w.weeks !== 1);
  if (long.length === 0)
    return;
  assumptions.push(`Each entry of the horizon is one matchup period: ${long.map((w) => `${w.start} to ${w.end}`).join(", ")} ${long.length === 1 ? "is" : "are"} longer than a week and count${long.length === 1 ? "s" : ""} as one matchup with all ${long.length === 1 ? "its" : "their"} games. ` + PERIOD_LUCK_NOTE(periodFrom(long[0].start, long[0].end)).replace(/^This matchup period runs [^:]*: games, the share left and luck all cover the whole period\. /, ""));
}
function movePeriods(input, weeks, first) {
  const periods = checkPeriods(input.league.matchup_periods, "league.matchup_periods");
  const start = periods.length ? periodAt(first, periods).start : first;
  return { list: mergeIntoPeriods(weeks.filter((w) => w.start >= start), periods), first: start };
}
var NINE_SO_FAR_KEYS = new Set(["pts", "reb", "ast", "stl", "blk", "fg3m", "tov", "fgm", "fga", "ftm", "fta", "fg_pct", "ft_pct"]);
var NINE_SO_FAR_ALIASES = { turnovers: "tov", to: "tov", "3pm": "fg3m", points: "pts" };
var SO_FAR_META = new Set(["you", "opponent", "games_left", "remaining_share"]);
function nineSoFar(sf, notes, card) {
  const unknown = new Set;
  const label = { you: "your side", opponent: "the opponent" };
  const side = (x, w) => {
    if (!x || typeof x !== "object")
      return x;
    const out = {};
    for (const [k, v] of Object.entries(x))
      if (NINE_SO_FAR_KEYS.has(k))
        out[k] = v;
    for (const [k, v] of Object.entries(x)) {
      if (NINE_SO_FAR_KEYS.has(k))
        continue;
      const to = NINE_SO_FAR_ALIASES[k];
      if (!to) {
        unknown.add(k);
        continue;
      }
      if (out[to] === undefined)
        out[to] = v;
      else if (typeof v === "number" && typeof out[to] === "number" && Math.abs(v - out[to]) > 0.5)
        notes.push(`so_far gives ${k} (${v}) and ${to} (${out[to]}) for ${label[w]}: ${to} is used; check the numbers read from the page.`);
    }
    return out;
  };
  const out = { ...sf, you: side(sf.you, "you"), opponent: side(sf.opponent, "opponent") };
  for (const k of Object.keys(sf))
    if (!SO_FAR_META.has(k))
      unknown.add(k);
  if (unknown.size) {
    notes.push(`so_far has key${unknown.size === 1 ? "" : "s"} the engine does not know (${[...unknown].join(", ")}): ignored.`);
    card.push(`Live score: ${[...unknown].join(", ")} not recognised, ignored.`);
  }
  return out;
}
function runMatchup(input, snapshot, reference, currentSeason, baseline, mineNames, gtdOff = false) {
  const m = input.matchup;
  const { teams, roster_spots } = input.league;
  const { slots, slotList } = lineupSetting(input, m.lineup_slots, "matchup.lineup_slots");
  const lineupSlots = slotList ?? slots;
  if (slotList) {
    const none = (list) => (list ?? []).filter((r) => r.status !== "IL" && !parsePositions(r.positions)).map((r) => r.name);
    const you = none(input.roster), them = none(m.opponent);
    if (you.length || them.length)
      throw new Error(`positions_missing: the league has named lineup slots, so every active player needs his positions, and none were sent for ${[...you.length ? [`your roster: ${you.join(", ")}`] : [], ...them.length ? [`the opponent: ${them.join(", ")}`] : []].join("; ")}. Without them a player can only fill a UTIL slot and the result is wrong. Read them from the league host (the Yahoo connector sends them) and run again; no result is shown.`);
  }
  const assumptions = [];
  const mp = matchupPeriod(input, snapshot, m.week_start ?? mondayOf(snapshot.generated_at));
  const soFarNotes = [], soFarCard = [];
  const sfIn = m.so_far ? nineSoFar(m.so_far, soFarNotes, soFarCard) : undefined;
  if (sfIn) {
    if (!m.opponent || m.opponent.length === 0)
      throw new Error("matchup.so_far needs a real matchup.opponent");
    if (sfIn.games_left) {
      for (const [t, n] of Object.entries(sfIn.games_left))
        if (!(Number.isInteger(n) && n >= 0 && n <= mp.maxLeft))
          throw new Error(`matchup.so_far.games_left: ${t} must be a whole number of games from 0 to ${mp.maxLeft}`);
    } else if (!(sfIn.remaining_share >= 0 && sfIn.remaining_share <= 1))
      throw new Error("matchup.so_far needs games_left, or remaining_share between 0 and 1");
    for (const side of [sfIn.you, sfIn.opponent])
      for (const k of ["pts", "reb", "ast", "stl", "blk", "fg3m", "tov", "fgm", "fga", "ftm", "fta"])
        if (side?.[k] !== undefined && !(typeof side[k] === "number" && side[k] >= 0))
          throw new Error(`matchup.so_far: ${k} must be a number of 0 or more for both sides`);
  }
  const countKeys = ["pts", "reb", "ast", "stl", "blk", "fg3m", "tov"];
  const usable = Boolean(sfIn) && ["you", "opponent"].every((w) => countKeys.every((k) => typeof sfIn[w]?.[k] === "number"));
  const notStarted = mp.period.start > asOfOf(input, snapshot);
  const liveScore = sfIn && usable ? liveScoreOf([sfIn.you, sfIn.opponent], { fg: true, ft: true }) : notStarted ? "not_started" : "fresh-week";
  const sf = liveScoreRead(liveScore) ? sfIn : undefined;
  if (sfIn && !sf && !notStarted) {
    assumptions.push(FRESH_WEEK_NOTE);
    const lack = ["you", "opponent"].flatMap((w) => countKeys.filter((k) => typeof sfIn[w]?.[k] !== "number").map((k) => `${k}${w === "you" ? "" : " (opponent)"}`));
    if (lack.length)
      soFarCard.push(`Live score not used (missing ${lack.join(", ")}): the week starts from 0-0.`);
  }
  for (const n of soFarNotes)
    assumptions.push(`WARNING: ${n}`);
  const weekStart = mp.weekStart;
  const week = mp.week;
  const pw = mp.long ? { periodWeeks: mp.period.weeks } : {};
  const gamesFor = (team) => week && team ? week.games[team] ?? 0 : DEFAULT_WEEK_GAMES * mp.period.weeks;
  const fromSchedule = Boolean(week);
  const tbd = mp.tbd;
  const span = mp.long ? `the matchup period ${mp.period.start} to ${mp.period.end} (${mp.period.days} days)` : `the week of ${weekStart}`;
  assumptions.push(fromSchedule ? `Games per player come from the NBA schedule for ${span}. Injuries and rest days are not modelled${m.scenarios?.length ? " except the scenarios you gave" : ""}.` : mp.long ? `No schedule for ${span} in the data, so every player gets an average of ${DEFAULT_WEEK_GAMES} games a week. A real period with more or fewer games changes the picture.` : `No schedule for the week of ${weekStart} in the data, so every player gets an average week of ${DEFAULT_WEEK_GAMES} games. A real week with more or fewer games changes the picture.`);
  const horizon = input.basis_horizon ?? "pickup";
  const estimated = estimatePlayers(snapshot, reference, currentSeason, baseline, horizon);
  assumptions.push(formNote(horizon, splitsFor(snapshot.recent, currentSeason)));
  if (tbd > 0)
    assumptions.unshift(mp.tbdNote ?? `WARNING: ${tbd} game slot(s) in the week of ${weekStart} are still "TBD" in the NBA schedule, so some teams' game counts may be too low. Check the real schedule and treat these numbers as rougher.`);
  const leftFor = (team) => sf?.games_left && team ? sf.games_left[team] ?? 0 : 0;
  const ctx = {
    snapshot,
    estimated,
    gamesFor,
    weekStart: fromSchedule ? weekStart : null,
    ...mp.long ? { weekEnd: mp.period.end } : {},
    asOf: asOfOf(input, snapshot),
    ramp: input.ramp,
    scenarios: m.scenarios ?? [],
    slots: lineupSlots,
    daily: input.league.lineup_lock === "daily",
    ...sf?.games_left ? { leftFor } : {},
    assumptions,
    ...input.il_returns ? { ilReturns: roster_spots, weekOf: weekStart } : {}
  };
  const toWeekly = (s) => s.chosen.map((x) => ({ averages: x.entry.averages, games: countedGames(x), value: x.entry.value, positions: x.positions }));
  const weeklyOf = (list, label, side) => {
    const res = resolveSide(list, label, side, { ...ctx, ...side === "you" && m.lineup ? { lineup: m.lineup } : {} });
    const players = toWeekly(res);
    const totals = weeklyTotals(players, res.slots);
    if (!sf)
      return { totals, remaining: totals, share: 1, names: res.names, rows: res.playerRows, res };
    const given = side === "you" ? sf.you : sf.opponent;
    const bankedOf = (playedGames) => {
      const pl = weeklyTotals(res.chosen.map((x, i) => ({ ...players[i], games: playedGames(x) })), res.slots);
      const { fg_pct: _a, ft_pct: _b, ...rest } = given;
      return { ...rest, ...bankedShooting(given, pl) };
    };
    if (!sf.games_left)
      return { totals, remaining: scaledTotals(totals, sf.remaining_share), share: sf.remaining_share, names: res.names, rows: res.playerRows, res, banked: bankedOf((x) => countedGames(x) * (1 - sf.remaining_share)) };
    const left = res.chosen.map((x, i) => ({ ...players[i], games: countedLeft(x) }));
    const full = res.chosen.reduce((s, x) => s + countedGames(x), 0), rest = res.chosen.reduce((s, x) => s + countedLeft(x), 0);
    return { totals, remaining: weeklyTotals(left, res.slots), share: full > 0 ? Math.min(1, rest / full) : 1, names: res.names, rows: res.playerRows, res, banked: bankedOf((x) => Math.max(0, countedGames(x) - countedLeft(x))) };
  };
  const me = weeklyOf(input.roster, "your", "you");
  let opponents;
  let names = me.names;
  let opp;
  if (m.opponent && m.opponent.length > 0) {
    const o = opp = weeklyOf(m.opponent, "opponent", "opponent");
    opponents = [o.totals];
    names = [...me.names, ...o.names.map((n) => ({ ...n, input: `${n.input} (opponent)` }))];
  } else {
    const pool = [...estimated.values()];
    const days = typicalOpponentDays(input, snapshot, week ? weekStart : null, gamesFor, mp.period.days);
    opponents = typicalOpponents(pool, { teams, rosterSpots: roster_spots }, slots, gamesFor, { leagues: 300, seed: input.seed ?? 1, ...days ? { daily: days } : {} });
    assumptions.push(`Typical opponents: ${opponents.length} teams from ${300} simulated ${teams}-team drafts, each playing its best ${slots} players${days ? " each day among those with a game" : ""}. Positions are ignored for them${slotList ? "; your team uses the league's real slots" : ""}.`);
  }
  const weeks = m.weeks ?? DEFAULT_WEEKS;
  const each = formatOf2(input.league).each;
  const ec = each ? { eachCategory: each } : {};
  const progressOf = (a) => ({ me: { banked: a.banked, remaining: a.remaining, share: a.share }, opponent: { banked: opp.banked, remaining: opp.remaining, share: opp.share } });
  const r = simulateWeeks(me.totals, opponents, {
    weeks,
    seed: input.seed ?? 1,
    slots,
    ...pw,
    ...ec,
    ...sf && opp ? { progress: progressOf(me) } : {}
  });
  let recommended;
  if (me.res.recommended) {
    const altRes = resolveSide(input.roster, "your", "you", { ...ctx, assumptions: [] });
    const altTotals = weeklyTotals(toWeekly(altRes), altRes.slots);
    const altLeft = altRes.chosen.map((x, i) => ({ ...toWeekly(altRes)[i], games: countedLeft(x) }));
    const altFull = altRes.chosen.reduce((s, x) => s + countedGames(x), 0), altRest = altRes.chosen.reduce((s, x) => s + countedLeft(x), 0);
    const altSide = sf && opp ? { remaining: sf.games_left ? weeklyTotals(altLeft, altRes.slots) : scaledTotals(altTotals, sf.remaining_share), share: sf.games_left ? altFull > 0 ? Math.min(1, altRest / altFull) : 1 : sf.remaining_share } : undefined;
    const ra = simulateWeeks(altTotals, opponents, {
      weeks,
      seed: input.seed ?? 1,
      slots,
      ...pw,
      ...ec,
      ...sf && opp && altSide ? { progress: progressOf({ ...me, remaining: altSide.remaining, share: altSide.share }) } : {}
    });
    recommended = { players: altRes.chosen.map((x) => ({ name: x.entry.name, ...altRes.slotOf.has(x) ? { slot: altRes.slotOf.get(x) } : {} })), week_win_pct: Math.round(ra.weekWin * 100), ...ra.each ? { expected_categories_won: r2(ra.each.score) } : {} };
    assumptions.push(`Your lineup is not the best fit for the slots by this model. The recommendation is shown with its ${each ? "expected categories won" : "win chance"}; the numbers above use the lineup you gave.`);
  }
  if (sf)
    assumptions.push(sf.games_left ? `The ${mp.long ? "matchup period" : "week"} is under way: stats already banked are kept, and the games still to play (your lineup has ${Math.round(me.share * 100)}% of its ${mp.long ? "period" : "week"} left, theirs ${Math.round(opp.share * 100)}%) are simulated from each player's own team games left, per-game averages and luck. Games in progress or already counted by the league site must not be in the games left.` : `The week is under way: stats already banked are kept, and the remaining ${Math.round(sf.remaining_share * 100)}% of each team's games are simulated from per-game averages plus luck. Every player is assumed to have that same share of his week left, which is rough when a team's games are lopsided.`);
  if (liveScore === "estimated")
    assumptions.push(`LIVE SCORE ESTIMATED: ${ATTEMPTS_ESTIMATE_NOTE}`);
  const outQ = outQuestion(me.res, opp?.res);
  const availabilityApplied = [...me.res.rows, ...opp?.res.rows ?? []].some((x) => x.lost > 0 || x.av);
  if (availabilityApplied)
    assumptions.push("Some players' games were changed by an injury status read from the league page or by a scenario you gave. Scenarios and a return day are your assumptions, not measured facts; a ramp-up after a return (default 80% output for 3 games) is also an assumption.");
  let categoryStatus;
  if (opp && !m.daily?.stream?.moves_only && !m.daily?.stream?.plan_only) {
    const zeroT = () => ({ pts: 0, reb: 0, ast: 0, stl: 0, blk: 0, fg3m: 0, tov: 0, fgm: 0, fga: 0, ftm: 0, fta: 0 });
    const prog = (x) => sf ? { banked: x.banked, remaining: x.remaining, share: x.share } : { banked: zeroT(), remaining: x.totals, share: 1 };
    const avail = resolveAvailability(input.availability, snapshot.players);
    const faLeft = (team) => sf?.games_left ? leftFor(team) : sf ? gamesFor(team) * sf.remaining_share : gamesFor(team);
    const adds = input.league.lineup_lock === "weekly" ? 0 : Math.min(m.daily?.stream?.adds_left ?? DEFAULT_TEST_ADDS, DEFAULT_TEST_ADDS);
    const pool = adds > 0 ? testPool(estimated, { teams, roster_spots }, [...me.res.rows, ...opp.res.rows].map((x) => x.entry.id), avail, snapshot, m.daily?.stream?.candidates).map((e) => weeklyTotals([{ averages: e.averages, games: faLeft(e.team), value: e.value }], 1)) : [];
    const scale = luckScale(slots) * (mp.long ? periodLuck(mp.period.weeks) : 1);
    const sharePlayed = sf ? Math.max(0, Math.min(1 - me.share, 1 - opp.share)) : 0;
    categoryStatus = {
      share_played: Math.round(sharePlayed * 100) / 100,
      adds_tested: adds,
      categories: classifyCategories({
        categories: [...CATEGORIES],
        chance: r.categories,
        me: prog(me),
        opponent: prog(opp),
        pool,
        adds,
        sharePlayed,
        scale,
        simulate: (a, b) => simulateWeeks(a.remaining, [b.remaining], { weeks, seed: input.seed ?? 1, slots, ...pw, ...ec, progress: { me: a, opponent: b } }).categories
      })
    };
  }
  let daily;
  if (m.daily) {
    if (m.daily.from && m.daily.from > weekStart && !sf)
      throw new Error("matchup.daily.from is later than the week's start: give matchup.so_far with the stats already banked (counts, or at least FG% and FT%)");
    const zero = () => ({ pts: 0, reb: 0, ast: 0, stl: 0, blk: 0, fg3m: 0, tov: 0, fgm: 0, fga: 0, ftm: 0, fta: 0 });
    const engine = {
      empty: zero,
      plus: (x, y) => {
        const o = zero();
        for (const k of Object.keys(o))
          o[k] = x[k] + y[k];
        return o;
      },
      dayTotals: (ps) => weeklyTotals(ps.map((p) => ({ averages: p.entry.averages, games: p.weight, value: p.entry.value, positions: p.positions })), lineupSlots),
      outcome: (remaining, share, n, od) => {
        const s = simulateWeeks(sf ? me.totals : remaining, od && !sf ? [od.remaining] : opponents, {
          weeks: n,
          seed: input.seed ?? 1,
          slots,
          ...pw,
          ...ec,
          ...sf && opp ? { progress: { me: { banked: me.banked, remaining, share }, opponent: { banked: opp.banked, remaining: od ? od.remaining : opp.remaining, share: od ? od.share : opp.share } } } : {}
        });
        return { win: s.weekWin, distribution: s.distribution, categories: s.categories, ties: s.categoryTies, ...s.each ? { each: s.each } : {} };
      }
    };
    const guard = m.daily.stream ? () => {
      const w = { lineup_slots: m.lineup_slots, horizon_weeks: 2, weeks: DROP_COST_WEEKS };
      const st = moveSetup({ ...input, league: { ...input.league, lineup_lock: "daily" }, waiver: w, trade: undefined }, w, afterMatchup(snapshot, mp.period.end), reference, currentSeason, baseline, "rest_of_season");
      return dropGuard(st.env, resolveList(input.roster, snapshot, st.estimated, []), st.estimated, weeksAfter(snapshot, mp.period.end, input.league.season_end));
    } : undefined;
    daily = runDaily(input, snapshot, m, {
      ...categoryStatus ? { categoryStatus: categoryStatus.categories } : {},
      me: me.res,
      weekStart,
      ...mp.long ? { weekEnd: mp.period.end } : {},
      lineupSlots,
      weeks,
      engine,
      estimated,
      gamesFor,
      asOf: ctx.asOf,
      hasBanked: Boolean(sf),
      assumptions,
      ...opp ? { opp: opp.res } : {},
      weeklyWin: r.weekWin,
      ...sf?.games_left ? { gamesLeft: leftFor } : {},
      ...sf ? { live: { you: sf.you, opponent: sf.opponent } } : {},
      ...guard ? { guard } : {},
      il: injuredList(input, snapshot)
    });
  }
  if (mp.long)
    assumptions.push(PERIOD_LUCK_NOTE(mp.period));
  assumptions.push(`Week-to-week luck is measured on 2025-26 weekly results after removing game counts. ${weeks} simulated weeks, fixed seed, so the same inputs give the same answer. ` + `The simulation does not model ${availabilityApplied ? "other injuries, " : "injuries, "}lineup moves or streaming during the week${daily ? " except in the daily section" : ""}.`);
  const pct = (x) => Math.round(x * 100);
  const out = {
    week_start: week ? weekStart : null,
    ...mp.long ? { matchup_period: { start: mp.period.start, end: mp.period.end, days: mp.period.days } } : {},
    games_source: fromSchedule ? "schedule" : "assumed",
    schedule_incomplete: tbd > 0,
    opponent: m.opponent && m.opponent.length > 0 ? "roster" : "typical",
    lineup_slots: slots,
    weeks,
    so_far_counted: Boolean(sf),
    ...soFarNotes.length ? { so_far_notes: soFarNotes } : {},
    live_score: liveScore,
    categories: Object.fromEntries(CATEGORIES.map((c) => [c, pct(r.categories[c])])),
    week_win_pct: pct(r.weekWin),
    ...r.each ? { each_category: eachOut(r.each, r.categoryTies, CATEGORIES), each_category_prob: r.each } : {},
    distribution_pct: r.distribution.map(pct),
    rosters: { you: me.rows, ...opp ? { opponent: opp.rows } : {} },
    lineup_source: m.lineup && m.lineup.length > 0 ? "user" : "recommended",
    ...recommended ? { recommended_lineup: recommended } : {},
    availability_applied: availabilityApplied,
    ...outQ ? { out_players: outQ } : {},
    ...daily ? { daily } : {},
    week_win_prob: r.weekWin,
    week_tie_prob: 0,
    ...categoryStatus ? { category_status: categoryStatus } : {},
    names,
    assumptions,
    players_basis: playersBasis([input.roster, m.opponent, m.daily?.stream?.candidates], snapshot, estimated)
  };
  const gtd = gtdOff ? [] : gtdChecks({
    roster: input.roster,
    snapshot,
    asOf: ctx.asOf,
    weekStart: fromSchedule ? weekStart : null,
    periodEnd: mp.period.end,
    gamesFor,
    daily: Boolean(daily),
    base: out,
    sitting: (name, date) => runMatchup(sitOne(input, name, date), snapshot, reference, currentSeason, baseline, [], true)
  });
  if (gtd.length) {
    out.gtd = gtd;
    if (daily)
      daily.gtd_lines = gtd.flatMap((g) => g.lines);
  }
  const gtdLines = gtd.flatMap((g) => g.lines);
  const card = buildMatchupCard(out, {
    snapshot,
    periodEnd: mp.period.end,
    asOf: ctx.asOf,
    me: me.res,
    ...opp ? { opp: opp.res } : {},
    gamesFor,
    points: false,
    categoryOrder: [...CATEGORIES],
    ...m.week_label ? { weekLabel: m.week_label } : {},
    ...m.opponent_name ? { opponentName: m.opponent_name } : {},
    ...gtdLines.length || soFarCard.length || outQ ? { notes: [...outQ?.question ? [outQ.question] : [], ...outQ?.lines ?? [], ...soFarCard, ...gtdLines] } : {}
  });
  const lineup_card = daily ? buildLineupCard(daily, { ...input.team_name ? { teamName: input.team_name } : {}, ...m.week_label ? { weekLabel: m.week_label } : {}, asOf: ctx.asOf, slots: lineupSlots, scheduleIncomplete: tbd > 0 }) : undefined;
  const streaming_card = daily ? buildDailyStreamingCard(daily, { ...input.team_name ? { teamName: input.team_name } : {}, ...m.week_label ? { weekLabel: m.week_label } : {}, scheduleIncomplete: tbd > 0, ...categoryStatus ? { status: categoryStatus.categories } : {}, ...soFarCard.length ? { notes: soFarCard } : {} }) : undefined;
  const whatIf = whatIfLine(me.res, opp?.res);
  if (whatIf) {
    for (const k of [card, lineup_card, streaming_card])
      if (k)
        k.what_if = whatIf;
  }
  return { ...out, card, ...lineup_card ? { lineup_card } : {}, ...streaming_card ? { streaming_card } : {} };
}
function sitOne(input, name, date) {
  const m = input.matchup;
  return {
    ...input,
    matchup: { ...m, scenarios: [...m.scenarios ?? [], { name, out_from: date, out_until: date, ramp: false }], ...m.daily ? { daily: { ...m.daily, stream: undefined } } : {} }
  };
}
var TEST_POOL_SIZE = 250;
function testPool(estimated, league, rostered, avail, snapshot, extra) {
  const skip = new Set([...rostered, ...avail.exclude]);
  const ranked = [...estimated.values()].sort((a, b) => b.value - a.value).slice(league.teams * league.roster_spots, league.teams * league.roster_spots + TEST_POOL_SIZE);
  const extraIds = (extra ?? []).map((c) => resolvePlayer(c.name, snapshot.players)).flatMap((h) => h.status === "matched" ? [h.player.id] : []);
  const out = new Map;
  for (const e of [...ranked, ...extraIds.map((id) => estimated.get(id)).filter((e) => Boolean(e))])
    if (!skip.has(e.id))
      out.set(e.id, avail.doubtful.has(e.id) ? scaleEntry(e, DOUBTFUL_SHARE) : e);
  return [...out.values()];
}
function estimatePlayers(snapshot, reference, currentSeason, baseline, horizon) {
  const out = new Map;
  const recent = splitsFor(snapshot.recent, currentSeason), seasonGames = seasonGamesOf(snapshot.players, currentSeason);
  for (const p of snapshot.players) {
    const e = estimateForm(p, { reference, current: currentSeason, horizon, recent, seasonGames });
    if (!e.averages)
      continue;
    const z = categoryZ(e.averages, baseline);
    out.set(p.id, { id: p.id, name: p.name, averages: e.averages, team: p.team, value: fantasyValueOf(z), confidence: e.confidence, effectiveGames: e.effectiveGames, ...e.basis ? { basis: e.basis } : {} });
  }
  return out;
}
function playersBasis(lists, snapshot, estimated) {
  const out = {};
  for (const r of lists.flatMap((l) => l ?? [])) {
    const hit = resolvePlayer(r.name, snapshot.players);
    const b = hit.status === "matched" ? estimated.get(hit.player.id)?.basis : undefined;
    if (b && hit.status === "matched")
      out[hit.player.name] = b;
  }
  return out;
}
function realTeams(input, snapshot, estimated) {
  const t = input.trade, lr = t?.league_rosters;
  if (!t || !lr?.length)
    return;
  const teams = new Map(lr.map((x) => [x.team, resolveList(x.roster, snapshot, estimated, [])]));
  let partner = lr.find((x) => x.partner)?.team;
  if (!partner && t.other_roster?.length) {
    const ids = new Set(resolveList(t.other_roster, snapshot, estimated, []).map((p) => p.id));
    const best = [...teams].map(([n, r]) => [n, r.filter((p) => ids.has(p.id)).length]).sort((a, b) => b[1] - a[1])[0];
    if (best && best[1] > 0)
      partner = best[0];
  }
  const schedule = new Map;
  for (const w of t.schedule ?? []) {
    if (!teams.has(w.opponent))
      throw new Error(`trade.schedule names "${w.opponent}", which is not a team in trade.league_rosters`);
    schedule.set(w.week_start, w.opponent);
  }
  return { teams, ...partner ? { partner } : {}, schedule, mine: resolveList(input.roster, snapshot, estimated, []) };
}
function realWeeks(input, snapshot, estimated, mk) {
  const real = realTeams(input, snapshot, estimated);
  if (!real)
    return;
  const all = [...real.teams.values()];
  const others = [...real.teams].filter(([n]) => n !== real.partner).map(([, r]) => r).concat([real.mine]);
  const meta = new Map;
  const you = (s, g, p) => {
    if (s)
      meta.set(s, { games: g, ...p ? { p } : {} });
    const o = s ? real.schedule.get(s) : undefined;
    return mk(s, g, p, o ? [real.teams.get(o)] : all);
  };
  return { you, them: (s, g, p) => mk(s, g, p, others), real, meta };
}
function realSetup(input, snapshot, rw, mk, env, season, scheduled) {
  const real = rw.real;
  const partnerEnv = { ...env, weeks: scheduled.length > 0 ? scheduled.map((w) => rw.them(w.start, w.games, w)) : [rw.them(null, null)] };
  const partnerSeason = season ? seasonSetup(input, snapshot, partnerEnv, rw.them)?.env : undefined;
  const meets = new Set([...real.schedule].filter(([, o]) => o === real.partner).map(([w]) => w));
  const base = real.partner ? real.teams.get(real.partner) ?? [] : [];
  const baseIds = new Set(base.map((p) => p.id));
  const mineById = new Map(real.mine.map((p) => [p.id, p]));
  const aligned = (next) => {
    const ids = new Set(next.map((p) => p.id));
    return base.filter((p) => ids.has(p.id)).concat(next.flatMap((p) => baseIds.has(p.id) || !mineById.has(p.id) ? [] : [mineById.get(p.id)]));
  };
  const swap = (e, next) => ({ ...e, weeks: e.weeks.map((w) => {
    if (!w.start || !meets.has(w.start))
      return w;
    const m = rw.meta.get(w.start);
    return m ? mk(w.start, m.games, m.p, [aligned(next)]) : w;
  }) });
  return {
    basis: (season ? season.weeksUsed : env.weeks.map((w) => w.start ?? "")).some((w) => real.schedule.has(w)) ? "schedule" : "league_average",
    partnerEnv,
    ...partnerSeason ? { partnerSeason } : {},
    ...meets.size > 0 ? { after: (next) => ({ env: swap(env, next), ...season ? { season: swap(season.env, next) } : {} }) } : {}
  };
}
function realOpponentsNote(rw, weeksUsed) {
  const real = rw.real, n = real.teams.size;
  const met = weeksUsed.filter((w) => real.schedule.has(w)).length;
  return (met > 0 ? `Your side is judged against your real opponent each week from your league's schedule (${met} of ${weeksUsed.length} week(s)${met < weeksUsed.length ? "; the rest against the average of the league's other " + n + " teams" : ""}).` : `Your side is judged against the average of the league's other ${n} teams (${real.schedule.size ? "the remaining schedule sent meets none of these weeks" : "no remaining schedule was sent"}).`) + ` The other team's side against the average of every team but theirs, yours included. Every roster as it is today (players on an injured-list slot count for nothing; no other trades, adds or drops modelled); in a week you face the trade partner, they have their roster after the trade.`;
}
function seasonSetup(input, snapshot, near, mk, assumptions) {
  if (!input.trade || input.trade.horizon === "weeks")
    return;
  const first = mondayOf(snapshot.generated_at);
  const list = beforePlayoffs(input, untilSeasonEnd(input, movePeriods(input, seasonWeeks(snapshot, movePeriods(input, [], first).first), first).list));
  if (list.length === 0)
    return;
  const end = seasonEndOf(input);
  const pf = input.league.playoffs?.first_week;
  const short = list.length < near.weeks.length;
  const lastWeek = pf ? addDays(mondayOf(pf), -7) : mondayOf(end ?? regularSeasonEnd(snapshot));
  const seasonLeft = Math.max(1, Math.round((Date.parse(lastWeek + "T00:00:00Z") - Date.parse(list[0].start + "T00:00:00Z")) / (7 * 86400000)) + 1);
  const scored = short ? near.weeks.reduce((a, w) => a + (w.periodWeeks ?? 1), 0) : Math.round(list.reduce((a, w) => a + (w.weeks ?? 1), 0));
  if (scored < seasonLeft)
    assumptions?.unshift(`WARNING: Only ${scored} of ${seasonLeft} weeks scored: schedule missing after ${shortDate(scheduleEnd(snapshot))}.`);
  if (!end && !pf)
    assumptions?.push(`Rest of season counted to the NBA season end, ${shortDate(regularSeasonEnd(snapshot))}.`);
  if (short)
    return;
  const sims = Math.max(300, Math.ceil(near.simWeeks * near.weeks.length / list.length));
  const quickWeeks = Math.max(100, Math.ceil(Math.min(near.simWeeks, 2000) * near.weeks.length / list.length));
  const weeks = list.map((w) => mk(w.start, w.games, w));
  const tbd = list.filter((w) => (w.tbd_slots ?? 0) > 0);
  const merged = list.filter((w) => w.weeks !== 1);
  const note = (merged.length ? `Matchup periods longer than a week (${merged.map((w) => `${w.start} to ${w.end}`).join(", ")}) count as one matchup each, with all their games and the luck scaled for their length. ` : "") + `Headline numbers are per week: the average week win chance over the ${list.length} matchup(s) of the ${pf ? "fantasy regular season" : end ? "fantasy season" : "NBA regular season"} left from the next week, ${shortDate(list[0].start)} to ${shortDate(list[list.length - 1].end)} (the week under way is left out${pf ? `, and so are the fantasy playoffs from ${shortDate(pf)}` : ""}), each week with its real games from the day-by-day schedule; ${sims} simulated weeks each with a fixed seed. ` + `\`next_weeks\` gives the same for the next ${near.weeks.length} week(s) only.` + (tbd.length ? ` WARNING: ${tbd.length} of those weeks still have "TBD" game slots, so some teams' game counts may be too low.` : "");
  return { env: { ...near, weeks, simWeeks: sims, quickWeeks }, weeksUsed: list.map((w) => w.start), scheduleIncomplete: tbd.length > 0, note, span: { start: list[0].start, end: list[list.length - 1].end } };
}
function horizonWording(assumptions, season) {
  if (!season)
    return;
  const i = assumptions.findIndex((a) => a.startsWith("Averaged over "));
  const m = i >= 0 ? /^Averaged over (\d+) week\(s\) starting (\S+), counting/.exec(assumptions[i]) : null;
  if (!m)
    return;
  const w = season.weeksUsed;
  assumptions[i] = `Two horizons, each counting every player's real games from the NBA schedule: the headline numbers are per week over the rest of the regular season (${w.length} matchup(s), ${shortDate(season.span.start)} to ${shortDate(season.span.end)}); \`next_weeks\` covers the next ${m[1]} week(s) starting ${m[2]}.`;
}
function openSpotValue(input, snapshot, pool, estimated) {
  const { teams, roster_spots } = input.league;
  const replacement = pool[teams * roster_spots - 1];
  const idOf = (n) => {
    const h = resolvePlayer(n, snapshot.players);
    return h.status === "matched" ? h.player.id : undefined;
  };
  const named = new Set([...input.roster, ...input.trade?.other_roster ?? [], ...input.matchup?.opponent ?? []].map((r) => idOf(r.name)).filter((x) => x !== undefined));
  const cands = (input.waiver?.candidates ?? []).map((c) => idOf(c.name)).filter((x) => x !== undefined && !named.has(x)).map((id) => estimated.get(id)).filter((e) => Boolean(e));
  const fas = cands.length >= STREAM_SPOT.players ? cands : poolFreeAgents(pool, teams * roster_spots, named);
  return {
    trade: input.league.lineup_lock === "daily" ? streamingSpot(fas, replacement) : replacement,
    waiver: streamingSpot(fas, replacement, 1)
  };
}
function leaguemateRosters(input, estimated, snapshot) {
  const out = [];
  for (const t of input.league_rosters ?? []) {
    const r = [];
    for (const p of t.roster) {
      if (p.status === "IL" || outForSeason(p.injury) && !p.return_date)
        continue;
      const h = resolvePlayer(p.name, snapshot.players);
      const e = h.status === "matched" ? estimated.get(h.player.id) : undefined;
      if (e)
        r.push(e);
    }
    if (r.length)
      out.push(r);
  }
  return out.length ? out : undefined;
}
var opponentsText = (real, typical) => real ? `against your ${real} leaguemates' real rosters (each week's opponent one of them, equally likely; positions ignored for them)` : `against typical opponents (${typical})`;
function moveSetup(input, common, snapshot, reference, currentSeason, baseline, basisHorizon) {
  const { teams, roster_spots } = input.league;
  const { slots, slotList } = lineupSetting(input, common.lineup_slots);
  const horizon = Math.max(1, Math.min(4, common.horizon_weeks ?? 2));
  const simWeeks = common.weeks ?? 6000;
  const estimated = estimatePlayers(snapshot, reference, currentSeason, baseline, basisHorizon);
  const pool = [...estimated.values()].sort((a, b) => b.value - a.value);
  if (pool.length < teams * roster_spots)
    throw new Error(`snapshot has only ${pool.length} players; need at least ${teams * roster_spots}`);
  const replacement = pool[teams * roster_spots - 1];
  const { trade: openSpot, waiver: waiverSpot } = openSpotValue(input, snapshot, pool, estimated);
  const scheduled = beforePlayoffs(input, untilSeasonEnd(input, movePeriods(input, scheduleWeeks(snapshot), mondayOf(snapshot.generated_at)).list)).slice(0, horizon);
  const assumptions = [formNote(basisHorizon, splitsFor(snapshot.recent, currentSeason))];
  const seed = input.seed ?? 1;
  const useDaily = dailyMoves(input, snapshot, scheduled, assumptions);
  const real = leaguemateRosters(input, estimated, snapshot);
  const mk = (start, games, p, rosters) => {
    const long = p && p.weeks !== 1 ? p : undefined;
    const gamesFor = (team) => games && team ? games[team] ?? 0 : DEFAULT_WEEK_GAMES;
    const gamesOf = (e) => e.avail && start && games ? gamesWithAvailability(snapshot, e.team, start, gamesFor(e.team), e.avail, long?.end).games : gamesFor(e.team);
    const daily = useDaily ? moveDays(snapshot, start, gamesFor, long ? Math.round(long.weeks * 7) : 7) : undefined;
    return { start, gamesFor, gamesOf, ...long ? { periodWeeks: long.weeks } : {}, opponents: typicalOpponents(pool, { teams, rosterSpots: roster_spots }, slots, gamesFor, { leagues: 150, seed, ...daily ? { daily: opponentDays(daily) } : {}, ...rosters ?? real ? { rosters: rosters ?? real } : {} }), ...daily ? { daily } : {} };
  };
  const rw = realWeeks(input, snapshot, estimated, mk);
  const mkYou = rw ? rw.you : mk;
  const weeks = scheduled.length > 0 ? scheduled.map((w) => mkYou(w.start, w.games, w)) : [mkYou(null, null)];
  const gamesSource = scheduled.length > 0 ? "schedule" : "assumed";
  for (const w of scheduled)
    if (w.tbd_slots)
      assumptions.push(`WARNING: ${w.tbd_slots} game slot(s) in the ${w.weeks !== 1 ? `matchup period ${w.start} to ${w.end}` : `week of ${w.start}`} are still "TBD" in the NBA schedule, so some teams' game counts may be too low.${w.weeks !== 1 ? " They are counted for nobody: no player gets a game for them." : ""}`);
  assumptions.push(gamesSource === "schedule" ? `Averaged over ${weeks.length} week(s) starting ${weeks[0].start}, counting each player's real games from the NBA schedule.` : `No schedule in the data, so every player gets an average week of ${DEFAULT_WEEK_GAMES} games.`, `Each score is a weekly win chance ${rw ? "against real teams (below)" : opponentsText(real?.length, `${weeks[0].opponents.length} teams from simulated ${teams}-team drafts, positions ignored for them`)}, ${simWeeks} simulated weeks with a fixed seed. ` + `A move is scored by re-running the same weeks with the roster changed, so the difference is the move's effect. Injuries, rest days and lineup moves during the week are not modelled (except an injury status read from the league page, below). An empty lineup spot is filled by a replacement-level player.` + (slotList ? ` Your lineup uses the league's slots (${slotList.join(" ")}); each week the best-fitting lineup is used.` : ""));
  periodsNote(assumptions, scheduled);
  if (useDaily)
    dailyWording(assumptions, slots, slotList);
  const each = formatOf2(input.league).each;
  const env = { slots, ...slotList ? { slotList } : {}, weeks, simWeeks, seed, replacement, ...useDaily ? { rosterSpots: roster_spots } : {}, ...each ? { eachCategory: each } : {} };
  const season = seasonSetup(input, snapshot, env, mkYou, assumptions);
  horizonWording(assumptions, season);
  const realSt = rw ? realSetup(input, snapshot, rw, mk, env, season, scheduled) : undefined;
  if (rw || real)
    for (let i = 0;i < assumptions.length; i++)
      assumptions[i] = assumptions[i].replace("Typical opponents are fielded the same way (positions ignored for them).", "The opponents' rosters are fielded the same way (positions ignored for them).");
  if (rw)
    assumptions.push(realOpponentsNote(rw, season ? season.weeksUsed : weeks.map((w) => w.start ?? "")));
  return { env, openSpot, waiverSpot, ...season ? { season } : {}, ...realSt ? { real: realSt } : {}, ...real && !rw ? { leaguemates: real.length } : {}, estimated, weeksUsed: weeks.map((w) => w.start ?? "assumed"), gamesSource, scheduleIncomplete: scheduled.some((w) => (w.tbd_slots ?? 0) > 0), assumptions, ...scheduled[0] && scheduled[0].weeks !== 1 ? { firstPeriod: { start: scheduled[0].start, end: scheduled[0].end } } : {} };
}
function dailyMoves(input, snapshot, scheduled, assumptions) {
  if (input.league.lineup_lock !== "daily")
    return false;
  const ok = scheduled.length > 0 && scheduled.every((w) => moveDays(snapshot, w.start, (t) => t ? w.games[t] ?? 0 : 0));
  if (!ok)
    assumptions.push(DAILY_FALLBACK_NOTE);
  return ok;
}
function dailyWording(assumptions, slots, slotList) {
  for (let i = 0;i < assumptions.length; i++)
    assumptions[i] = assumptions[i].replace("Injuries, rest days and lineup moves during the week are not modelled", "Injuries and rest days are not modelled").replace("each week the best-fitting lineup is used.", "each day the best-fitting lineup among the players who play is used.");
  assumptions.push(DAILY_MOVES_NOTE(slots, slotList));
}
function resolveList(list, snapshot, estimated, names, suffix = "", ctx) {
  const out = [];
  for (const r of list) {
    const hit = resolvePlayer(r.name, snapshot.players);
    if (hit.status === "matched") {
      names.push({ input: r.name + suffix, status: "matched", matched: hit.player.name });
      const e = estimated.get(hit.player.id);
      const il = r.status === "IL";
      if (e && (!il || ctx?.ilBack && !(outForSeason(r.injury) && !r.return_date))) {
        const positions = parsePositions(r.positions);
        let avail;
        if (ctx) {
          const h = availabilityFromHost(il && !r.injury ? "OUT" : r.injury, r.return_date, ctx.asOf, ctx.ramp === false ? null : ctx.ramp ?? DEFAULT_RAMP, ctx.period);
          avail = h.av;
          if (h.flag && !ctx.notes.includes(`${hit.player.name}: ${h.flag}`))
            ctx.notes.push(`${hit.player.name}: ${h.flag}`);
        }
        out.push(positions || avail || il ? { ...e, ...positions ? { positions } : {}, ...avail ? { avail } : {}, ...il ? { il: true } : {} } : e);
      }
    } else
      names.push(unmatchedName(r.name + suffix, hit));
  }
  return out;
}
var pct1 = (x) => Math.round(x * 1000) / 10;
var catDelta = (d) => Object.fromEntries(Object.keys(d).map((c) => [c, pct1(d[c])]));
var sideOf = (r, punted) => ({ ...side(r.before, r.after, r.delta, r.categoryDelta, r.emptySlots, r.pointsDelta, punted), ...r.rosterRule ? { roster_rule: r.rosterRule } : {}, ...r.onReturn ? { on_return: r.onReturn } : {} });
var eachCatDelta = (a, b, tieValue) => {
  const x = categoryScores(a.categories, a.ties, tieValue), y = categoryScores(b.categories, b.ties, tieValue);
  return Object.fromEntries(Object.keys(x).map((c) => [c, r2(x[c] - y[c])]));
};
var keptScore = (x, punted) => {
  if (!x.each)
    return 0;
  const s = categoryScores(x.categories, x.ties, x.each.tieValue);
  return Object.keys(s).filter((c) => !punted.includes(c)).reduce((t, c) => t + s[c], 0);
};
var eachPuntFit = (b, a, punted) => {
  const kept = Object.keys(a.categories).filter((c) => !punted.includes(c)).length;
  const x = keptScore(b, punted), y = keptScore(a, punted);
  return { punted, kept, before_expected_categories: r2(x), after_expected_categories: r2(y), delta_categories: r2(y - x) };
};
var catPct = (b, a) => {
  const k = Object.keys(a.categories ?? {}).filter((c) => b.categories?.[c] !== undefined);
  return k.length ? { categories_pct: Object.fromEntries(k.map((c) => [c, [Math.round(b.categories[c] * 100), Math.round(a.categories[c] * 100)]])) } : {};
};
var side = (b, a, delta, cd, empty = [], pointsDelta, punted) => ({
  before_week_win_pct: Math.round(b.weekWin * 100),
  after_week_win_pct: Math.round(a.weekWin * 100),
  delta_points: pct1(a.each ? a.weekWin - b.weekWin : delta),
  ...a.each && b.each ? { before_expected_categories: r2(b.each.score), after_expected_categories: r2(a.each.score), delta_categories: r2(delta), categories_delta: eachCatDelta(a, b, a.each.tieValue) } : {},
  ...pointsDelta !== undefined ? { expected_week_points_delta: Math.round(pointsDelta * 10) / 10 } : { categories_delta_points: catDelta(cd), ...catPct(b, a) },
  ...empty.length ? { empty_slots: empty } : {},
  ...punted && a.each && b.each ? { each_punt_fit: eachPuntFit(b, a, punted) } : {},
  ...punted && b.puntWeekWin !== undefined && a.puntWeekWin !== undefined ? {
    punt_fit: {
      punted,
      before_week_win_pct: Math.round(b.puntWeekWin * 100),
      after_week_win_pct: Math.round(a.puntWeekWin * 100),
      delta_points: pct1(a.puntWeekWin - b.puntWeekWin),
      categories_delta_points: unpunted(catDelta(cd), punted)
    }
  } : {}
});
var unpunted = (d, punted) => Object.fromEntries(Object.entries(d).filter(([c]) => !punted.includes(c)));
function parsePunt(punt, codes, pointsLeague = false) {
  if (punt === undefined || punt === null)
    return;
  if (!Array.isArray(punt) || punt.some((x) => typeof x !== "string"))
    throw new Error('punt must be a list of category names, for example ["FT%", "TO"]');
  if (pointsLeague)
    throw new Error("This is a points league: there are no categories to punt, so punt is not accepted. Leave it out; moves are scored on expected fantasy points.");
  if (punt.length === 0)
    return;
  const unknown = punt.filter((n) => !categoryCode(n));
  if (unknown.length)
    throw new Error(`punt: unknown categor${unknown.length === 1 ? "y" : "ies"} ${unknown.join(", ")}. This league's categories: ${codes.join(" ")}.`);
  const mapped = [...new Set(punt.map((n) => categoryCode(n)))];
  const notIn = mapped.filter((c) => !codes.includes(c));
  if (notIn.length)
    throw new Error(`punt: ${notIn.join(", ")} ${notIn.length === 1 ? "is" : "are"} not one of this league's categories (${codes.join(" ")}).`);
  if (mapped.length >= codes.length)
    throw new Error("punt names every category of this league: nothing would be left to win. Punt only the categories you have chosen to give up.");
  return codes.filter((c) => mapped.includes(c));
}
var PLAN_MOVES = 6;
var LIVE_DROP_ALTERNATIVES = 2;
var PARTIAL_PLAN = "The streaming plan over these moves was skipped: the time allowed ran out.";
function liveDropAlternatives(roster, add, drop) {
  return roster.filter((p) => p.id !== drop.id && p.id !== add.id && p.value <= drop.value + DROP_MARGIN).sort((a, b) => a.value - b.value).slice(0, LIVE_DROP_ALTERNATIVES).map((p) => p.name);
}
var LIVE_WAIVER_NOTE = "Two numbers per move, never blended: `this_matchup` is this matchup on the live score (the streaming plan's number for the same move, games from as_of only); the other numbers cover the weeks after this matchup, against typical opponents.";
var liveWaiverNote = (leaguemates) => leaguemates ? LIVE_WAIVER_NOTE.replace("against typical opponents.", `against your ${leaguemates} leaguemates' real rosters.`) : LIVE_WAIVER_NOTE;
var EACH_PUNT_NOTE = "Your stated punt (issue #98): a punted category is one you have chosen to stop valuing, so beside each overall change (every category, which ranks the moves) `each_punt_fit` gives expected categories won a week over the kept categories only, and its change. This is your stated strategy, not a finding.";
var puntNote = (punted) => `Punt fit uses the categories you stated you punt (${punted.join(", ")}): they are counted as lost every week, and per-category changes list only the others. This is your stated strategy, not a finding. The overall numbers above it do not change.`;
function runWaiver(input, snapshot, reference, currentSeason, baseline, status, live) {
  const w = input.waiver;
  checkWaiverCandidates(w);
  const snap = live ? afterMatchup(snapshot, live.periodEnd) : snapshot;
  const rosGuard = (end, ids) => {
    const g = { lineup_slots: w.lineup_slots, horizon_weeks: 2, weeks: DROP_COST_WEEKS };
    const ros = moveSetup({ ...input, waiver: g, trade: undefined }, g, afterMatchup(snapshot, end), reference, currentSeason, baseline, "rest_of_season");
    return dropGuard(ros.env, resolveList(input.roster, snapshot, ros.estimated, []).filter((p) => ids.has(p.id)), ros.estimated, weeksAfter(snapshot, end, input.league.season_end));
  };
  return waiverWith(input, snapshot, moveSetup(input, w, snap, reference, currentSeason, baseline, input.basis_horizon ?? "pickup"), status, live, rosGuard);
}
function liveWaiverOf(input, m, score, plan) {
  const base = liveBaseline(m.daily, input.matchup?.opponent_name);
  if (!m.so_far_counted || !base || !m.week_start || input.league.lineup_lock === "weekly")
    return;
  return { periodEnd: m.matchup_period?.end ?? addDays(m.week_start, 6), baseline: base, score, ...plan ? { plan } : {} };
}
var ord2 = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10 > 3 ? 0 : n % 10]}`;
var MODEL_LIMIT = "This model counts a bench player as sitting all week; it does not model days when starters are off, so any value he would give on those days is not counted.";
var DAILY_LIMIT = "In this daily league there is no fixed starter/bench line: each day the players placed in the counted slots count, and he is credited on every day he would be placed in one.";
function explainUnranked(u, roster, slots, daily = false) {
  const base = { add: u.add.name, reason: u.reason, label: "not counted by this model", lineup_slots: slots };
  if (u.reason === "below-top") {
    return { ...base, explanation: `${u.add.name} would help, but less than the moves listed; ask for a longer list to see him.` };
  }
  if (u.reason === "drop-helps" && u.drop) {
    return { ...base, would_replace: u.drop.name, explanation: `Swapping ${u.add.name} for ${u.drop.name} helps, but only because ${u.drop.name} is removed: dropping him with nobody added does as well or better, so ${u.add.name} himself adds nothing.` };
  }
  if (u.reason === "breaks-slot") {
    const e = u.empty_slots ?? [];
    return { ...base, empty_slots: e, explanation: `Not recommended: every drop that makes room for ${u.add.name} would leave your ${e.join(", ")} slot${e.length === 1 ? "" : "s"} with nobody eligible. Your league requires those slots to be filled.` };
  }
  const size = roster.length + 1;
  const rank = 1 + roster.filter((p) => p.value > u.add.value).length;
  const r = { ...base, rank_if_added: rank, roster_size_with_add: size };
  if (daily) {
    const by = `He would rank ${ord2(rank)} of ${size} on your roster by production.`;
    if (u.reason === "bench-only")
      return { ...r, explanation: `${by} On none of the days modelled would he be placed in one of your ${slots} counted slots: every day he plays, players ahead of him fill them. ${DAILY_LIMIT}` };
    if (u.drop === null)
      return { ...r, explanation: `${by} He would fit on an open roster spot with nobody dropped, but that spot is already counted at the average of the top 5 free agents, and the days he would be placed in a counted slot are not above that. ${DAILY_LIMIT}` };
    return { ...r, would_replace: u.drop.name, explanation: `${by} Swapping him for ${u.drop.name}, the player he would most plausibly replace, does not improve your weekly win chance: what he adds on the days he would be placed in a counted slot is not above what you give up. ${DAILY_LIMIT}` };
  }
  if (u.reason === "bench-only") {
    return { ...r, explanation: `He would rank ${ord2(rank)} of ${size} on your roster by weekly production, outside your ${slots} counted lineup spots, so this model counts him as a bench player. ${MODEL_LIMIT}` };
  }
  if (u.drop === null)
    return { ...r, explanation: `He would fit on an open roster spot with nobody dropped, but that spot is already counted at the average of the top 5 free agents, and in this model he is not above that. ${MODEL_LIMIT}` };
  const drop = u.drop;
  const dropRank = 1 + roster.filter((p) => p.value > drop.value).length + (u.add.value > drop.value ? 1 : 0);
  return { ...r, would_replace: drop.name, would_replace_rank: dropRank, explanation: `He would rank ${ord2(rank)} of ${size} by weekly production. The player he would most plausibly replace, ${drop.name}, ranks ${ord2(dropRank)}; in this model the swap does not improve your weekly win chance (his counted production is not above what you give up). ${MODEL_LIMIT}` };
}
function injuredList(input, snapshot) {
  const eligible = new Set;
  for (const r of input.roster) {
    if (r.status === "IL" || !ilEligible(r.injury, input.league.il_eligible_statuses))
      continue;
    const h = resolvePlayer(r.name, snapshot.players);
    if (h.status === "matched")
      eligible.add(h.player.id);
  }
  return { slots: input.league.il_slots ?? 0, used: input.roster.filter((r) => r.status === "IL").length, eligible, known: input.league.il_slots !== undefined };
}
function planIL(input, ilOpenGiven) {
  const { roster_spots, il_slots, il_eligible_statuses } = input.league;
  const hasRule = (il_eligible_statuses ?? []).length > 0;
  const activate = [];
  const back = input.roster.map((r) => {
    if (r.status !== "IL" || !hasRule || !r.injury?.trim() || ilEligible(r.injury, il_eligible_statuses))
      return r;
    activate.push(r.name);
    const rest = { ...r };
    delete rest.status;
    return rest;
  });
  const inIL = back.filter((r) => r.status === "IL").length;
  let open = ilOpenGiven ?? (il_slots !== undefined ? Math.max(0, il_slots - inIL) : 0);
  const moved = [];
  const roster = back.map((r) => {
    if (r.status !== "IL" && open > 0 && ilEligible(r.injury, il_eligible_statuses)) {
      open--;
      moved.push(r.name);
      return { ...r, status: "IL" };
    }
    return r;
  });
  const active = roster.filter((r) => r.status !== "IL").length;
  return { roster, moved, openSpots: Math.max(0, roster_spots - active), over: Math.max(0, active - roster_spots), activate };
}
function overfull(input) {
  const p = planIL(input);
  if (p.over <= 0)
    return;
  return { players: input.league.roster_spots + p.over, spots: input.league.roster_spots, drop: p.over, activate: p.activate };
}
var overLine = (o) => `${o.players} players for ${o.spots} spots: drop ${o.drop}${o.activate.length ? ` to activate ${o.activate.join(" and ")}` : ""}.`;
var screens = (w) => w.screen_to !== undefined && Number.isInteger(w.screen_to) && w.screen_to > 0;
function checkWaiverCandidates(w) {
  if (w.candidate_lists !== undefined)
    return;
  if (!Array.isArray(w.candidates) || w.candidates.length === 0)
    throw new Error("waiver.candidates must list at least one available player");
  if (w.candidates.length > POOL_CAP)
    throw new Error(`waiver.candidates has more than ${POOL_CAP} players; send the best available`);
}
var horizonEnd = (env) => {
  const last = env.weeks[env.weeks.length - 1];
  return last?.start ? addDays(last.start, Math.round(7 * (last.periodWeeks ?? 1)) - 1) : undefined;
};
function waiverWith(input, snapshot, st, status, live, rosGuard) {
  const w = input.waiver;
  const names = [];
  const notes = [];
  const asOf = asOfOf(input, snapshot);
  const plan = planIL(input, w.il_open);
  const ctx = { asOf, ramp: input.ramp, notes, ...st.firstPeriod ? { period: st.firstPeriod } : {} };
  let roster = resolveList(plan.roster, snapshot, st.estimated, names, "", ctx);
  const mine = new Set(roster.map((p) => p.id));
  const avail = resolveAvailability(input.availability, snapshot.players);
  const w0first = st.env.weeks[0];
  let candList = w.candidates ?? [];
  let poolInfo;
  if (w.candidate_lists) {
    const built = buildPool(w.candidate_lists, {
      targets: parseTargets(w.targets, st.env.engine?.codes ?? CATEGORIES) ?? [],
      exclude: avail.excludeKeys,
      ...screens(w) ? { cap: SCREENED_POOL_CAP } : {},
      games: (c) => {
        if (!w0first.start)
          return;
        const h = resolvePlayer(c.name, snapshot.players);
        const e = h.status === "matched" ? st.estimated.get(h.player.id) : undefined;
        return e ? w0first.gamesFor(e.team) : undefined;
      },
      value: (c) => {
        const h = resolvePlayer(c.name, snapshot.players);
        return h.status === "matched" ? st.estimated.get(h.player.id)?.value : undefined;
      }
    });
    candList = built.candidates;
    poolInfo = built.info;
    if (candList.length === 0)
      throw new Error("waiver.candidate_lists left no candidate (all tagged Out, Doubtful, excluded or without games)");
  }
  const dq = withoutDoubtful(candList);
  candList = dq.kept;
  const doubtfulSkipped = [...new Set([...poolInfo?.doubtful ?? [], ...dq.doubtful])];
  if (candList.length === 0)
    throw new Error(`waiver: no candidate left to suggest (${doubtfulSkipNote(doubtfulSkipped)})`);
  const riskById = new Map;
  for (const c of candList) {
    if (!c.injury || !taggedQuestionable(c.injury))
      continue;
    const h = resolvePlayer(c.name, snapshot.players);
    if (h.status === "matched")
      riskById.set(h.player.id, c.injury);
  }
  const cands = resolveList(candList, snapshot, st.estimated, names, " (available)", ctx).filter((p) => !mine.has(p.id) && !avail.exclude.has(p.id)).map((p) => avail.doubtful.has(p.id) ? scaleEntry(p, DOUBTFUL_SHARE) : p);
  if (roster.length === 0)
    throw new Error("none of the roster players could be matched");
  const extra = [];
  const slotMode = Boolean(st.env.slotList);
  const noPos = roster.filter((p) => !p.positions).map((p) => p.name);
  const checkSlots = slotMode && noPos.length === 0;
  if (slotMode && noPos.length > 0)
    extra.push(`WARNING: no positions were given for ${noPos.join(", ")}, so they can only fill a UTIL slot and the check that a move leaves no required slot empty is OFF. Give each player's positions from your league page.`);
  const noPosC = cands.filter((p) => !p.positions).map((p) => p.name);
  if (slotMode && noPosC.length > 0)
    extra.push(`WARNING: no positions were given for ${noPosC.length} available player(s) (${noPosC.slice(0, 5).join(", ")}${noPosC.length > 5 ? ", ..." : ""}): they can only fill a UTIL slot.`);
  if (plan.moved.length > 0)
    extra.push(`Assumed moved to your injured list (the league lets their status in, and slots are open): ${plan.moved.join(", ")}. That frees ${plan.moved.length} roster spot(s).`);
  const each = st.env.eachCategory;
  const punted = each ? undefined : parsePunt(w.punt, st.env.engine?.codes ?? CATEGORIES);
  const eachPunt = each ? parsePunt(w.punt, st.env.engine?.codes ?? CATEGORIES) : undefined;
  const spot = plan.openSpots > 0 ? cands.length >= STREAM_SPOT.players ? streamingSpot(cands, st.env.replacement, 1) : st.waiverSpot : undefined;
  const env = { ...st.env, openSpots: plan.openSpots, checkSlots, ...punted ? { punt: punted } : {}, ...spot ? { openFill: { entry: spot, count: plan.openSpots } } : {} };
  const ilCount = input.roster.filter((r) => r.status === "IL").length;
  if (input.league.il_slots !== undefined && ilCount > 0 && input.league.roster_spots === input.roster.length)
    extra.unshift(PHANTOM_SPOTS);
  let forced;
  if (plan.over > 0) {
    const f = rankForcedDrops(roster, plan.over, env);
    const o = { players: input.league.roster_spots + plan.over, spots: input.league.roster_spots, drop: plan.over, activate: plan.activate };
    const gone = new Set(f.drops.map((p) => p.id));
    forced = {
      ...o,
      line: overLine(o),
      dropped: f.drops.map((p) => p.name),
      options: f.options.slice(0, FORCED_OPTIONS).map((x) => ({ drop: x.drop.name, delta_points: pct1(x.after.weekWin - f.reference.weekWin), ...x.after.each && f.reference.each ? { delta_categories: r2(x.cost) } : {} }))
    };
    if (gone.size)
      roster = roster.filter((p) => !gone.has(p.id));
    extra.unshift(`WARNING: ${forced.line} Cheapest drop: ${forced.dropped.join(", ") || "none found"}. Every move below is scored on the roster after that drop.`);
  }
  const t0 = performance.now();
  const budget = typeof w.time_budget_ms === "number" && w.time_budget_ms >= 0 ? w.time_budget_ms : undefined;
  const overBudget = () => budget !== undefined && performance.now() - t0 > budget;
  const partial = [];
  const screen = screens(w) ? { keep: w.screen_to, weeks: SCREEN_WEEKS } : undefined;
  const { baseline: base, moves, unranked, kept } = rankWaiverMoves(roster, cands, env, { top: w.top ?? 8, ...screen ? { screen } : {} });
  const winPct = (x) => Math.round(x * 100);
  const puntOf = (after) => punted && after.puntWeekWin !== undefined && base.puntWeekWin !== undefined ? { week_win_pct: winPct(after.puntWeekWin), delta_points: pct1(after.puntWeekWin - base.puntWeekWin) } : undefined;
  const eachPuntOf = (after) => {
    if (!eachPunt || !after.each || !base.each)
      return;
    const f = eachPuntFit(base, after, eachPunt);
    return { kept: f.kept, expected_categories: f.after_expected_categories, delta_categories: f.delta_categories };
  };
  const w0 = st.env.weeks[0];
  const gamesFirst = (e) => Math.round((w0.gamesOf ? w0.gamesOf(e) : w0.gamesFor(e.team)) * 10) / 10;
  let bestUse;
  if (w.adds_left !== undefined) {
    if (!Number.isInteger(w.adds_left) || w.adds_left < 0)
      throw new Error("waiver.adds_left must be a whole number of 0 or more");
    if (w.adds_left === 0)
      bestUse = { adds_left: 0, moves: [], week_win_pct: winPct(base.weekWin), delta_points: 0, ...base.each ? { expected_categories: r2(base.each.score), delta_categories: 0 } : {}, note: "You have no adds left this week, so no pickup can be made this matchup." };
    else {
      let cur = roster, left = (screen ? kept.slice(0, GROUP_FROM) : kept).slice(), spots = plan.openSpots;
      const picked = [];
      const end = horizonEnd(st.env);
      let guardMade, guardTried = false;
      const guard = () => {
        if (!guardTried && rosGuard && end) {
          guardTried = true;
          guardMade = rosGuard(end, new Set(roster.map((p) => p.id)));
        }
        return guardMade;
      };
      const onRoster = new Set(roster.map((p) => p.id));
      const horizonWeeks = st.env.weeks.reduce((n, x) => n + (x.periodWeeks ?? 1), 0);
      const unit = each ? 1 : 100;
      const costOf = (drop, add) => {
        const g = guard();
        if (!g)
          return;
        if (onRoster.has(drop.id))
          return g.cost(drop.id, add.id);
        const earlier = picked.find((p) => p.add.id === drop.id);
        return g.costAfter(drop.id, add.id, earlier?.drop?.id ?? null);
      };
      const blocked = new Map;
      const want = Math.min(w.adds_left, 5);
      let reused, cut;
      for (let i = 0;i < want; i++) {
        if (i > 0 && overBudget()) {
          cut = partialGroup(picked.length, w.adds_left);
          partial.push(cut);
          break;
        }
        let m;
        let cost;
        for (;; ) {
          const droppable = cur.filter((p) => !blocked.has(p.id));
          const first = i === 0 && !blocked.size;
          const short = { simWeeks: Math.min(env.simWeeks, GROUP_PICK_WEEKS), quickWeeks: Math.min(env.quickWeeks ?? env.simWeeks, GROUP_QUICK_WEEKS) };
          const r = first ? { moves } : rankWaiverMoves(cur, left, { ...env, openSpots: spots, ...i > 0 ? short : {} }, { top: i > 0 ? GROUP_PICK_TOP : 8, droppable });
          m = r.moves.slice().sort((a, b) => b.delta - a.delta)[0];
          cost = m?.drop ? costOf(m.drop, m.add) : undefined;
          if (!m || !m.drop || !costsMoreThanItGains(cost, m.delta * unit * horizonWeeks, guard()?.weeks_left ?? 0))
            break;
          blocked.set(m.drop.id, m.drop.name);
          m = undefined;
        }
        if (!m)
          break;
        if (i === 0)
          reused = !blocked.size ? m : undefined;
        picked.push({ add: m.add, drop: m.drop, ...cost ? { cost } : {} });
        cur = (m.drop ? cur.filter((p) => p.id !== m.drop.id) : cur).concat(m.add);
        if (!m.drop)
          spots--;
        left = left.filter((p) => p.id !== m.add.id);
      }
      const after = picked.length === 1 && reused ? reused.after : scoreRoster(cur, env);
      const pf = picked.length > 0 ? puntOf(after) : undefined;
      const none = picked.length === 0 ? { note: `No add helps this week: every candidate move lowers or leaves unchanged your ${each ? "expected categories won" : "weekly win chance"}.` } : {};
      bestUse = {
        adds_left: w.adds_left,
        moves: picked.map((p) => ({ add: p.add.name, drop: p.drop?.name ?? null, add_games: gamesFirst(p.add), ...p.cost ? { drop_cost: p.cost } : {} })),
        ...blocked.size ? { season_cost_blocked: [...blocked.values()] } : {},
        week_win_pct: winPct(after.weekWin),
        delta_points: pct1(after.weekWin - base.weekWin),
        ...after.each && base.each ? { expected_categories: r2(after.each.score), delta_categories: r2(after.each.score - base.each.score), categories_delta: eachCatDelta(after, base, after.each.tieValue) } : {},
        ...none,
        ...cut ? { note: cut } : picked.length > 0 && moves.length > w.adds_left ? { note: `You have ${w.adds_left} add(s) left and ${moves.length} ranked moves: this is the best group of moves within your adds, chosen by re-simulating the combined roster.` } : {},
        ...pf ? { punt_fit: pf } : {},
        ...picked.length > 0 && eachPuntOf(after) ? { each_punt_fit: eachPuntOf(after) } : {}
      };
    }
  }
  const liveScores = [];
  if (live) {
    for (let i = 0;i < moves.length; i++) {
      if (overBudget()) {
        partial.push(partialMatchup(moves.slice(i).map((m) => m.add.name)));
        for (let j = i;j < moves.length; j++)
          liveScores.push("time_limit");
        break;
      }
      const e = moves[i].add, d = moves[i].drop;
      liveScores.push(live.score({ name: e.name, ...e.positions ? { positions: e.positions } : {} }, d?.name ?? null, d ? liveDropAlternatives(roster, e, d) : []));
    }
  }
  const out = {
    weeks_used: st.weeksUsed,
    games_source: st.gamesSource,
    schedule_incomplete: st.scheduleIncomplete,
    baseline_week_win_pct: winPct(base.weekWin),
    ...base.each ? { baseline_expected_categories: r2(base.each.score) } : {},
    moves: moves.map((m) => ({
      add: m.add.name,
      drop: m.drop?.name ?? null,
      week_win_pct: winPct(m.after.weekWin),
      ...m.after.each ? {
        delta_points: pct1(m.after.weekWin - base.weekWin),
        drop_only_points: pct1(m.dropOnly.weekWin - base.weekWin),
        add_effect_points: pct1(m.after.weekWin - m.dropOnly.weekWin),
        expected_categories: r2(m.after.each.score),
        delta_categories: r2(m.delta),
        drop_only_categories: r2(m.dropOnlyDelta),
        add_effect_categories: r2(m.addDelta),
        categories_delta: eachCatDelta(m.after, base, m.after.each.tieValue)
      } : { delta_points: pct1(m.delta), drop_only_points: pct1(m.dropOnlyDelta), add_effect_points: pct1(m.addDelta) },
      add_confidence: m.add.confidence ?? "none",
      add_games_basis: Math.round(m.add.effectiveGames ?? 0),
      add_games: gamesFirst(m.add),
      ...m.add.basis ? { add_basis: m.add.basis } : {},
      ...m.pointsDelta !== undefined ? { expected_week_points_delta: Math.round(m.pointsDelta * 10) / 10 } : { categories_delta_points: catDelta(m.categoryDelta), ...catPct(base, m.after) },
      ...eachPuntOf(m.after) ? { each_punt_fit: eachPuntOf(m.after) } : {},
      ...riskById.has(m.add.id) ? { risk: questionableRisk(m.add.name, riskById.get(m.add.id)) } : {},
      ...punted && puntOf(m.after) ? { punt_fit: { ...puntOf(m.after), categories_delta_points: unpunted(catDelta(m.categoryDelta), punted) } } : {}
    })),
    ...punted && base.puntWeekWin !== undefined ? { punt_fit: { punted, baseline_week_win_pct: winPct(base.puntWeekWin) } } : {},
    ...eachPunt && base.each ? { each_punt_fit: { punted: eachPunt, kept: eachPuntFit(base, base, eachPunt).kept, baseline_expected_categories: r2(keptScore(base, eachPunt)) } } : {},
    ...bestUse ? { best_use_of_adds: bestUse } : {},
    il_moves: plan.moved,
    open_spots: plan.openSpots,
    ...forced ? { forced_drop: forced } : {},
    injury_notes: notes,
    not_ranked: unranked.map((u) => explainUnranked(u, roster, st.env.slots, st.env.weeks.some((w) => w.daily))),
    players_basis: playersBasis([input.roster, candList], snapshot, st.estimated),
    ...poolInfo ? { pool: { ...poolInfo, simulated: cands.length } } : {},
    ...doubtfulSkipped.length ? { doubtful_skipped: doubtfulSkipped } : {},
    names,
    assumptions: [...spot ? openSpotWording(st.assumptions) : st.assumptions, ...extra, ...doubtfulSkipped.length ? [doubtfulSkipNote(doubtfulSkipped)] : [], ...poolInfo?.ranked_by === "blended_value" ? [blendPoolNote(poolInfo.windows ?? [], poolInfo.rank_only_windows ?? [])] : [], ...avail.notes, "Moves are ranked by the total change in your weekly win chance, so an add into an open spot can rank above a swap. A player who would not enter your lineup, or who adds nothing beyond removing the drop, is listed as not ranked.", ...punted ? [puntNote(punted)] : [], ...each && w.punt?.length ? [EACH_PUNT_NOTE] : []]
  };
  if (live) {
    out.this_matchup_baseline = live.baseline;
    for (let i = 0;i < out.moves.length; i++) {
      const t = liveScores[i];
      if (typeof t === "object")
        out.moves[i].this_matchup = t;
      else if (t)
        out.moves[i].this_matchup_none = t;
    }
    const byThisMatchup = (w.rank_by ?? "this_matchup") === "this_matchup";
    if (byThisMatchup) {
      const key = (m) => m.this_matchup ? m.this_matchup.delta_categories ?? m.this_matchup.expected_points_delta ?? m.this_matchup.delta_points : -Infinity;
      out.moves.sort((a, b) => key(b) - key(a));
      for (const m of out.moves) {
        const td = m.this_matchup?.drop;
        if (td !== undefined && td !== m.drop) {
          m.horizon_drop = m.drop;
          m.drop = td;
        }
      }
    }
    if (status?.length && !input.league.scoring) {
      const fc = buildForecast(status);
      out.forecast = fc;
      for (const m of out.moves) {
        const t = tradeOffs(m.this_matchup?.categories_pct, fc.targets);
        if (t)
          m.trade_offs = t;
      }
    }
    if (live.plan) {
      const picks = out.moves.filter((m) => m.this_matchup && (m.this_matchup.delta_categories ?? m.this_matchup.expected_points_delta ?? m.this_matchup.delta_points) > 0).slice(0, PLAN_MOVES);
      if (picks.length && w.adds_left !== 0) {
        if (overBudget())
          partial.push(PARTIAL_PLAN);
        else {
          const entry = new Map(cands.map((c) => [c.name, c]));
          const adds = picks.map((m) => {
            const e = entry.get(m.add);
            return { name: m.add, ...e?.positions ? { positions: e.positions } : {} };
          });
          const drops = [...new Set(picks.map((m) => m.drop).filter((x) => x !== null))];
          const sp = waiverPlanOf(live.plan(adds, drops, { ...w.adds_left !== undefined ? { adds_left: w.adds_left } : {}, open_spot: picks.some((m) => m.drop === null) }), out.forecast);
          if (sp)
            out.streaming_plan = sp;
        }
      }
    }
    out.assumptions.unshift(liveWaiverNote(st.leaguemates));
  }
  if (partial.length)
    out.partial = partial;
  if (each) {
    out.assumptions = out.assumptions.map(eachWording);
    for (const n of out.not_ranked)
      n.explanation = eachWording(n.explanation);
    if (out.best_use_of_adds?.note)
      out.best_use_of_adds.note = eachWording(out.best_use_of_adds.note);
  }
  out.card = buildWaiverCard(out, {
    categoryOrder: [...st.env.engine?.codes ?? CATEGORIES],
    points: Boolean(input.league.scoring),
    daily: st.env.weeks.some((w) => w.daily),
    each: Boolean(each),
    teamName: input.team_name,
    periodWeeks: st.env.weeks.map((w) => w.periodWeeks ?? 1),
    leftOut: leftOutWarnings([names]).map((x) => x.replace(/^WARNING: /, "")),
    ...status ? { status } : {},
    ...live ? { live: true } : input.matchup?.so_far ? { liveScore: true } : {},
    ...eachPunt ? { eachPunt } : {}
  });
  const streaming_card = buildWaiverStreamingCard(out, { teamName: input.team_name, periodWeeks: st.env.weeks.map((w) => w.periodWeeks ?? 1), each: Boolean(each), ...eachPunt ? { eachPunt } : {} });
  if (streaming_card)
    out.streaming_card = streaming_card;
  return out;
}
function checkTradeSides(give, get, myIds) {
  const both = give.filter((p) => get.some((q) => q.id === p.id));
  if (both.length > 0)
    throw new Error(`${both.map((p) => p.name).join(", ")} ${both.length === 1 ? "is" : "are"} on both sides of the trade: a player cannot be given and acquired in the same trade.`);
  const notMine = give.filter((p) => !myIds.has(p.id));
  if (notMine.length > 0)
    throw new Error(`${notMine.map((p) => p.name).join(", ")} ${notMine.length === 1 ? "is" : "are"} not on your roster: you do not have ${notMine.length === 1 ? "him" : "them"} to give.`);
  const already = get.filter((p) => myIds.has(p.id));
  if (already.length > 0)
    throw new Error(`${already.map((p) => p.name).join(", ")} ${already.length === 1 ? "is" : "are"} already on your roster: a trade can only bring in players from another team.`);
}
var withVeto = (v) => v ? { veto_note: v } : {};
var withMarket = (m) => m?.leans ? { market: m } : {};
var NEAR_MISS_POINTS = 2;
var NEAR_MISS_CATEGORIES = 0.05;
var MIN_GAIN_POINTS = 1;
var MIN_GAIN_CATEGORIES = 0.02;
var assumedBack = (e) => Boolean(e.avail?.assumedReturn);
var outAMonth = (outs, back) => {
  const ids = new Set(outs.map((p) => p.id));
  return (list) => list.map((e) => ids.has(e.id) && e.avail?.assumedReturn ? { ...e, avail: { ...e.avail, returnDate: back } } : e);
};
var outNote = (names, next, month, where) => `${names.join(", ")} ${names.length === 1 ? "is" : "are"} tagged OUT with no return date. The headline numbers assume ${names.length === 1 ? "him" : "them"} back next week (${next}); ${where} scores the same trade with ${names.length === 1 ? "him" : "them"} out a month (back ${month}). Both are assumptions; a return date in the request replaces them.`;
var lowConfidence = (list) => list.flatMap((e) => {
  const n = lowConfidenceNote(e.basis);
  return n ? [`${e.name}: ${n}`] : [];
});
var isLowConfidence = (e) => e.basis?.few_games === true;
function searchExplain(s, listed, top, each = false, packages = false, size = packages ? 2 : 1) {
  const one = (k) => k === 1;
  const win = each ? "expected categories won" : "week win chance";
  const amount = (pts, cats) => each ? `${cats} categories a week` : `${pts} point${pts === 1 ? "" : "s"}`;
  const parts = [`${s.pairs} ${packages ? "" : "one-for-one "}swap${one(s.pairs) ? " was" : "s were"} scored${s.slotBlocked ? ` (${s.slotBlocked} left out because a required lineup slot would be empty)` : ""}.`];
  const small = s.tooSmall ?? 0, cost = s.costThem ?? 0;
  const asWell = (n) => one(n) ? "leaves the other team at least as well off" : "leave the other team at least as well off";
  const both = `${s.helpBoth < top && s.helpBoth + cost < top ? "only " : ""}${s.helpBoth}`;
  const lower = cost ? `${s.helpBoth === 0 ? ", but" : ", and"} ${cost} ${s.helpBoth === 0 ? "" : "more "}cost${one(cost) ? "s" : ""} them a little, less than ${one(cost) ? "it gains" : "they gain"} you (at most ${amount(NEAR_MISS_POINTS, NEAR_MISS_CATEGORIES)}), so ${one(cost) ? "it is an offer" : "they are offers"} too` : "";
  const noneBoth = (n) => s.helpBoth === 0 ? cost ? `none ${asWell(1)}` : one(n) ? "it leaves the other team worse off" : "every one leaves the other team worse off" : `${both} ${asWell(s.helpBoth)}`;
  if (s.helpYou === 0)
    parts.push(`None raises your ${win}.`);
  else if (small) {
    const rest = s.helpYou - small;
    parts.push(`${s.helpYou} ${one(s.helpYou) ? "raises" : "raise"} your ${win}; ${small === s.helpYou ? one(small) ? "it does" : "all do" : `${small} of ${one(s.helpYou) ? "it" : "those"} do${one(small) ? "es" : ""}`} so by less than ${amount(MIN_GAIN_POINTS, MIN_GAIN_CATEGORIES)}, too little to propose.`);
    if (rest > 0)
      parts.push(`Of the other ${rest}, ${noneBoth(rest)}${lower}.`);
  } else
    parts.push(`${s.helpYou} ${one(s.helpYou) ? "raises" : "raise"} your ${win}; ${s.helpBoth === 0 ? noneBoth(s.helpYou) : `${both} of ${one(s.helpYou) ? "it" : "those"} ${asWell(s.helpBoth)}`}${lower}.`);
  if (s.held < s.rescored)
    parts.push(`A closer check with more simulated weeks keeps ${s.held} of the best ${s.rescored}.`);
  parts.push(listed >= top ? `The best ${top} are listed.` : listed === 0 ? `So no ${size > 1 ? `swap of up to ${size} players a side` : "one-for-one swap"} with this team helps both sides right now.` : `So ${listed} offer${one(listed) ? " is" : "s are"} listed, not the ${top} asked for.`);
  const k = s.nearMisses.length;
  if (k)
    parts.push(`${k} near-miss${one(k) ? " helps" : "es help"} you but ${one(k) ? "lowers" : "lower"} the other team's ${win} as much or more, by up to ${amount(NEAR_MISS_POINTS, NEAR_MISS_CATEGORIES)}: listed apart in \`near_misses\`, not as offers.`);
  const h = s.heldOut?.length ?? 0;
  if (h)
    parts.push(`${h} swap${one(h) ? "" : "s"} that help${one(h) ? "s" : ""} both sides would bring you a player with few games this season, valued mostly on last season: listed apart in \`near_misses\`, not as offers.`);
  return parts.join(" ");
}
function runTrade(input, snapshot, reference, currentSeason, baseline) {
  const t = tradeStart(input, snapshot);
  return tradeWith(t.input, t.snapshot, moveSetup(t.input, input.trade, t.snapshot, reference, currentSeason, baseline, "rest_of_season"));
}
function inheritRefs(list, roster, snapshot) {
  const idOf = (n) => {
    const h = resolvePlayer(n, snapshot.players);
    return h.status === "matched" ? h.player.id : undefined;
  };
  const ids = roster.map((r) => idOf(r.name));
  return list.map((r) => {
    const id = idOf(r.name);
    const i = id !== undefined ? ids.indexOf(id) : roster.findIndex((x) => x.name.trim().toLowerCase() === r.name.trim().toLowerCase());
    const m = i >= 0 ? roster[i] : undefined;
    if (!m)
      return r;
    const out = { ...r };
    for (const k of ["injury", "status", "return_date", "positions", "rank", "pct_rostered"])
      if (out[k] === undefined && m[k] !== undefined)
        out[k] = m[k];
    return out;
  });
}
var FORCED_OPTIONS = 5;
var SCREEN_WEEKS = 600;
var GROUP_FROM = 12;
var GROUP_PICK_WEEKS = 1500;
var GROUP_QUICK_WEEKS = 600;
var GROUP_PICK_TOP = 3;
var partialGroup = (done, addsLeft) => `Time limit: the group of adds covers ${done} of your ${addsLeft} adds left; the rest was not worked out this run. The group shown is measured in full. Ask again for the rest.`;
var partialMatchup = (adds) => `Time limit: this matchup's number was not worked out for ${adds.join(", ")}; their other numbers are measured in full. Ask about one by name for it.`;
var PHANTOM_SPOTS = "WARNING: Roster spots may include IL slots: open spots may be wrong.";
var openSpotWording = (a) => a.map((x) => x.replace("An empty lineup spot is filled by a replacement-level player.", "An open roster spot is valued at the average of the top 5 free agents.").replace("and open roster spots are filled with replacement-level players, as could be added from waivers.", "and an open roster spot is valued at the average of the top 5 free agents."));
var streamWording = (a, st) => st && st.openSpot === st.env.replacement ? a : a.map((x) => x.replace("An empty lineup spot is filled by a replacement-level player.", "An open roster or lineup spot is valued as a streaming spot: the average of the top 5 free agents, with 1.33 times a held player's games.").replace("and open roster spots are filled with replacement-level players, as could be added from waivers.", "and an open roster spot is valued as a streaming spot (the average of the top 5 free agents, with 1.33 times a held player's games)."));
var nameList = (ps) => ps.map((p) => p.name).join(" + ");
function tradeWith(input, snapshot, st) {
  const t0 = input.trade;
  const t = { ...t0, ...t0.give ? { give: inheritRefs(t0.give, input.roster, snapshot) } : {}, ...t0.get && t0.other_roster ? { get: inheritRefs(t0.get, t0.other_roster, snapshot) } : {} };
  const names = [];
  const notes = [];
  const ctx = { asOf: asOfOf(input, snapshot), ramp: input.ramp, notes, ilBack: true };
  const mine = resolveList(input.roster, snapshot, st.estimated, names, "", ctx);
  const theirs = t.other_roster ? resolveList(t.other_roster, snapshot, st.estimated, names, " (other team)", ctx) : [];
  if (mine.length === 0)
    throw new Error("none of the roster players could be matched");
  const slotMode = Boolean(st.env.slotList);
  const noPos = [...mine, ...theirs].filter((p) => !p.positions).map((p) => p.name);
  const checkSlots = slotMode && noPos.length === 0;
  const each = st.env.eachCategory;
  const punted = each ? undefined : parsePunt(t.punt, st.env.engine?.codes ?? CATEGORIES);
  const eachPunt = each ? parsePunt(t.punt, st.env.engine?.codes ?? CATEGORIES) : undefined;
  const extra = { checkSlots, ...punted ? { punt: punted } : {} };
  const eachNotes = (o) => {
    if (!each)
      return o;
    o.assumptions = o.assumptions.map(eachWording);
    if (t.punt?.length)
      o.assumptions.push(EACH_PUNT_NOTE);
    return o;
  };
  const nearEnv = { ...st.env, ...extra, replacement: st.openSpot };
  const env = st.season ? { ...st.season.env, ...extra, replacement: st.openSpot } : nearEnv;
  const real = st.real;
  const theirNear = real ? { ...real.partnerEnv, ...extra, replacement: st.openSpot } : nearEnv;
  const theirEnv = real ? st.season && real.partnerSeason ? { ...real.partnerSeason, ...extra, replacement: st.openSpot } : theirNear : env;
  const afterOf = (nextTheirs, near) => {
    const a = real?.after?.(nextTheirs);
    if (!a)
      return near ? nearEnv : env;
    return near || !st.season || !a.season ? { ...a.env, ...extra, replacement: st.openSpot } : { ...a.season, ...extra, replacement: st.openSpot };
  };
  const theirsAfter = (theirRoster, gets, gives) => {
    const ids = new Set(gets.map((p) => p.id));
    return theirRoster.filter((p) => !ids.has(p.id)).concat(gives);
  };
  const youSide = (m, gives, gets, th, near = false) => evaluateTrade(m, gives, gets, near ? nearEnv : env, afterOf(theirsAfter(th, gets, gives), near));
  const themSide = (th, gets, gives, near = false) => evaluateTrade(th, gets, gives, near ? theirNear : theirEnv);
  const slotNote = slotMode ? [checkSlots ? "Trades that would leave a required lineup slot with nobody eligible are not recommended." : `WARNING: no positions were given for ${noPos.slice(0, 6).join(", ")}${noPos.length > 6 ? ", ..." : ""}, so they only fill UTIL and the check for empty required slots is OFF.`] : [];
  const base = {
    horizon: st.season ? "rest_of_season" : "next_weeks",
    ...st.season ? { horizon_span: st.season.span } : {},
    opponents: real ? real.basis : "typical",
    weeks_used: st.season ? st.season.weeksUsed : st.weeksUsed,
    games_source: st.gamesSource,
    schedule_incomplete: st.season ? st.season.scheduleIncomplete : st.scheduleIncomplete,
    injury_notes: notes,
    names
  };
  const horizonNote = st.season ? [st.season.note] : [...t.horizon !== "weeks" ? ["The data has no day-by-day schedule to the end of the season, so the trade is scored over the next weeks only."] : []];
  const daily = env.rosterSpots !== undefined && env.weeks.some((w) => w.daily);
  const monthBack = addDays(ctx.asOf, OUT_A_MONTH_DAYS);
  const cardContext = (extraCtx = {}) => ({
    categoryOrder: [...st.env.engine?.codes ?? CATEGORIES],
    points: Boolean(input.league.scoring),
    daily,
    nearWeeks: st.weeksUsed.length,
    each: Boolean(each),
    leftOut: leftOutWarnings([names]).map((w) => w.replace(/^WARNING: /, "")),
    ...eachPunt ? { eachPunt } : {},
    ...extraCtx
  });
  if (t.search) {
    if (theirs.length === 0)
      throw new Error("trade.search needs trade.other_roster");
    const myAll = new Set(resolveList(input.roster.map((r) => ({ name: r.name })), snapshot, st.estimated, []).map((p) => p.id));
    const shared = theirs.filter((p) => myAll.has(p.id));
    const top = t.top ?? 5;
    const stats = {};
    const pickIds = (list, pool, sfx) => {
      if (!list?.length)
        return;
      const got = resolveList(list, snapshot, st.estimated, names, sfx);
      const ids = got.map((p) => p.id).filter((id) => pool.some((q) => q.id === id));
      if (ids.length < list.length)
        throw new Error(`trade.search: every ${sfx.includes("give") ? "give" : "get"} player must be on ${sfx.includes("give") ? "your roster" : "trade.other_roster"} (${list.map((r) => typeof r === "string" ? r : r.name).join(", ")})`);
      return ids;
    };
    const giveIds = pickIds(t.give, mine, " (give)"), getIds = pickIds(t.get, theirs, " (get)");
    let maxPlayers = Math.max(1, Math.min(3, Math.floor(t.max_players ?? 1)));
    const injuryOf = new Map;
    for (const r of t.other_roster ?? []) {
      if (typeof r === "string" || !r.injury)
        continue;
      const h = resolvePlayer(r.name, snapshot.players);
      if (h.status === "matched")
        injuryOf.set(h.player.id, r.injury);
    }
    const skipGet = new Set(theirs.filter((p) => taggedDoubtful(injuryOf.get(p.id)) && !getIds?.includes(p.id)).map((p) => p.id));
    const doubtfulNote = skipGet.size ? [doubtfulSkipNote(theirs.filter((p) => skipGet.has(p.id)).map((p) => p.name))] : [];
    const riskOf = (gets) => gets.filter((p) => taggedQuestionable(injuryOf.get(p.id))).map((p) => questionableRisk(p.name, injuryOf.get(p.id)));
    const puntScore = eachPunt ? (x) => keptScore(x, eachPunt) : punted ? (x) => x.puntWeekWin ?? x.weekWin : undefined;
    const runSearch = (mp, into) => searchTrades(mine, theirs.filter((p) => !myAll.has(p.id)), env, {
      ...puntScore ? { score: puntScore } : {},
      ...giveIds ? { give: giveIds } : {},
      ...getIds ? { get: getIds } : {},
      maxPlayers: mp,
      top,
      stats: into,
      nearMiss: each ? NEAR_MISS_CATEGORIES : NEAR_MISS_POINTS / 100,
      ...real ? { theirEnv, afterEnv: (next) => afterOf(next, false) } : {},
      minGain: each ? MIN_GAIN_CATEGORIES : MIN_GAIN_POINTS / 100,
      fairCost: each ? NEAR_MISS_CATEGORIES : NEAR_MISS_POINTS / 100,
      ...skipGet.size ? { skipGet } : {},
      ...t.include_low_confidence ? {} : { holdOut: isLowConfidence }
    });
    let offers = runSearch(maxPlayers, stats);
    let widened = false;
    if (offers.length === 0 && t.max_players === undefined) {
      const wide = {};
      const more = runSearch(2, wide);
      widened = true;
      maxPlayers = 2;
      offers = more;
      Object.assign(stats, wide);
    }
    const look = looker(st.estimated, [input.roster, t.other_roster ?? []], snapshot.players);
    const sharedNote = shared.length > 0 ? [`${shared.map((p) => p.name).join(", ")} ${shared.length === 1 ? "is" : "are"} listed on both your roster and the other team's, so ${shared.length === 1 ? "he was" : "they were"} left out of the search. Check both rosters on your league page.`] : [];
    const searched = {
      mode: "search",
      ...base,
      offers: offers.map((o) => {
        const nm = st.season ? youSide(mine, o.gives, o.gets, theirs, true) : undefined, nt = st.season ? themSide(theirs, o.gets, o.gives, true) : undefined;
        return {
          give: nameList(o.gives),
          get: nameList(o.gets),
          you: sideOf(o.mine, punted ?? eachPunt),
          other_team: sideOf(o.theirs),
          ...nm && nt ? { next_weeks: { you: sideOf(nm, punted ?? eachPunt), other_team: sideOf(nt) } } : {},
          ...withVeto(vetoNote(o.gives.map(look), o.gets.map(look), input.league.trade_review)),
          ...withMarket(tradeMarket(o.gives.map(look), o.gets.map(look))),
          ...(() => {
            const outs = [...o.gives, ...o.gets].filter(assumedBack);
            if (!outs.length)
              return {};
            const L = outAMonth(outs, monthBack);
            return { if_out_a_month: { players: outs.map((p) => p.name), you: sideOf(youSide(L(mine), L(o.gives), L(o.gets), L(theirs)), punted ?? eachPunt), other_team: sideOf(themSide(L(theirs), L(o.gets), L(o.gives))) } };
          })(),
          ...lowConfidence(o.gets).length ? { low_confidence: lowConfidence(o.gets) } : {},
          ...riskOf(o.gets).length ? { risk: riskOf(o.gets) } : {}
        };
      }),
      explain: `${widened ? "No one-for-one swap helps both sides, so swaps of up to 2 players a side were tried too. " : ""}${searchExplain(stats, offers.length, top, Boolean(each), maxPlayers > 1, maxPlayers)}`,
      assumptions: [
        ...streamWording(st.assumptions, st),
        ...horizonNote,
        ...slotNote,
        ...sharedNote,
        ...doubtfulNote,
        each ? `Offers are ${maxPlayers > 1 ? `swaps of up to ${maxPlayers} players a side` : "one-for-one swaps"} that raise your expected categories won by at least ${MIN_GAIN_CATEGORIES} a week, and either do not lower the other team's or lower it by less than they raise yours (at most ${NEAR_MISS_CATEGORIES} a week; each offer's \`other_team\` says how much). They model the two rosters only: what the other owner actually values, and positions, are not modelled.` : `Offers are ${maxPlayers > 1 ? `swaps of up to ${maxPlayers} players a side` : "one-for-one swaps"} that raise your weekly win chance by at least ${MIN_GAIN_POINTS} point, and either do not lower the other team's or lower it by less than they raise yours (at most ${NEAR_MISS_POINTS} points; each offer's \`other_team\` says how much). They model the two rosters only: what the other owner actually values, and positions, are not modelled.`,
        ...punted ? [puntNote(punted)] : [],
        ...puntScore ? [`Issue #120: with your stated punt (${(eachPunt ?? punted).join(", ")}), offers are chosen and ranked by ${eachPunt ? "expected categories won over your kept categories" : "your week win chance with the punted categories counted as lost"} (\`${eachPunt ? "each_punt_fit" : "punt_fit"}\`); the overall change (every category) stays beside it.`] : [],
        ...giveIds || getIds ? [`Every offer ${[giveIds ? `gives at least one of ${t.give.map((r) => typeof r === "string" ? r : r.name).join(", ")}` : "", getIds ? `gets at least one of ${t.get.map((r) => typeof r === "string" ? r : r.name).join(", ")}` : ""].filter(Boolean).join(" and ")}.`] : [],
        ...maxPlayers > 1 ? [`Packages (up to ${maxPlayers} players a side) are built from the best few players of each side in the one-for-one pass${giveIds || getIds ? " and every player asked for" : ""}, so not every package is tried. When you get more players than you give, you will need to drop someone: that drop is not chosen or counted here.`] : []
      ]
    };
    const listApart = (o) => {
      const nm = st.season ? youSide(mine, o.gives, o.gets, theirs, true) : undefined, nt = st.season ? themSide(theirs, o.gets, o.gives, true) : undefined;
      return { give: nameList(o.gives), get: nameList(o.gets), you: sideOf(o.mine, punted ?? eachPunt), other_team: sideOf(o.theirs), ...nm && nt ? { next_weeks: { you: sideOf(nm, punted ?? eachPunt), other_team: sideOf(nt) } } : {} };
    };
    if (stats.heldOut?.length) {
      searched.near_misses = stats.heldOut.map((o) => ({ ...listApart(o), reason: "low_confidence", low_confidence: lowConfidence(o.gets) }));
      searched.assumptions.push('Swaps that would bring you a player with few games this season (fewer than 5; his value rests mostly on last season) are not offers: they are listed apart in `near_misses` with `reason` "low_confidence". Set `include_low_confidence` to list them as offers.');
    }
    if (stats.nearMisses.length) {
      searched.near_misses = [...searched.near_misses ?? [], ...stats.nearMisses.map(listApart)];
      searched.assumptions.push(each ? `Near-misses (\`near_misses\`) help you but lower the other team's expected categories won as much or more, by up to ${NEAR_MISS_CATEGORIES} categories a week, so they are not offers; they are listed apart and the offers' order is unchanged.` : `Near-misses (\`near_misses\`) help you but lower the other team's week win chance as much or more, by up to ${NEAR_MISS_POINTS} points, so they are not offers; they are listed apart and the offers' order is unchanged.`);
    }
    const outsListed = [...new Set((searched.offers ?? []).flatMap((x) => x.if_out_a_month?.players ?? []))];
    if (outsListed.length) {
      searched.out_no_date = { players: outsListed, back_next_week: nextMonday(ctx.asOf), out_a_month: monthBack };
      searched.assumptions.push(outNote(outsListed, nextMonday(ctx.asOf), monthBack, "each offer's `if_out_a_month`"));
    }
    searched.players_basis = playersBasis([input.roster, t.other_roster], snapshot, st.estimated);
    eachNotes(searched);
    searched.card = buildTradeCard(searched, cardContext({ top }));
    return searched;
  }
  if (!t.give?.length || !t.get?.length)
    throw new Error("trade needs give and get (or search with other_roster)");
  const unresolved = unresolvedTradeNames(t, snapshot.players);
  if (unresolved.length) {
    for (const [list, sfx] of [[t.give, " (give)"], [t.get, " (get)"]])
      resolveList(list, snapshot, st.estimated, names, sfx);
    const out = { mode: "evaluate", ...base, unresolved, assumptions: [] };
    out.card = buildTradeCard(out, cardContext());
    return out;
  }
  const given = resolveList(t.give, snapshot, st.estimated, names, " (give)", { ...ctx, notes: [...notes] }).map((g) => {
    const m = mine.find((x) => x.id === g.id);
    return m?.avail ? { ...g, avail: m.avail } : g;
  });
  const got = resolveList(t.get, snapshot, st.estimated, names, " (get)", ctx);
  const ilFull = { you: [], other_team: [] };
  const refOf = (refs) => {
    const by = new Map;
    for (const r of refs) {
      const h = resolvePlayer(r.name, snapshot.players);
      if (h.status === "matched")
        by.set(h.player.id, r);
    }
    return by;
  };
  const giveRef = refOf(t.give), getRef = refOf(t.get);
  const receive = (list, refs, ownRoster, sent, who) => {
    const p = placeReceived(list.map((e) => ({ name: e.name, out: Boolean(e.avail), ...refs.get(e.id) ? { ref: refs.get(e.id) } : {} })), ownRoster, sent.filter((e) => e.il).length, input.league);
    ilFull[who].push(...p.full);
    return list.map((e, i) => ({ ...e, il: p.il[i] }));
  };
  const get = receive(got, getRef, input.roster, given, "you");
  const giveToThem = receive(given, giveRef, t.other_roster ?? [], got, "other_team");
  const give = given;
  const myIds = new Set(resolveList(input.roster.map((r) => ({ name: r.name })), snapshot, st.estimated, []).map((p) => p.id));
  checkTradeSides(give, get, myIds);
  const look = looker(st.estimated, [t.give, t.get, input.roster, t.other_roster ?? []], snapshot.players);
  const veto = vetoNote(give.map(look), get.map(look), input.league.trade_review);
  const you = youSide(mine, give, get, theirs.length ? theirs : [], false);
  const out = { mode: "evaluate", ...base, you: sideOf(you, punted ?? eachPunt), assumptions: [...streamWording(st.assumptions, st), ...horizonNote, ...slotNote, ...punted ? [puntNote(punted)] : []] };
  if (theirs.length > 0) {
    const them = themSide(theirs, get, giveToThem);
    out.other_team = sideOf(them);
  }
  if (st.season) {
    const ny = youSide(mine, give, get, theirs, true);
    out.next_weeks = { weeks_used: st.weeksUsed, you: sideOf(ny, punted ?? eachPunt) };
    if (theirs.length > 0) {
      const nt = themSide(theirs, get, giveToThem, true);
      out.next_weeks.other_team = sideOf(nt);
    }
  }
  const outs = [...give, ...get].filter(assumedBack);
  if (outs.length) {
    const L = outAMonth(outs, monthBack);
    const alt = { you: sideOf(youSide(L(mine), L(give), L(get), L(theirs)), punted ?? eachPunt) };
    if (theirs.length > 0)
      alt.other_team = sideOf(themSide(L(theirs), L(get), L(giveToThem)));
    if (st.season) {
      alt.next_weeks = { you: sideOf(youSide(L(mine), L(give), L(get), L(theirs), true), punted ?? eachPunt) };
      if (theirs.length > 0)
        alt.next_weeks.other_team = sideOf(themSide(L(theirs), L(get), L(giveToThem), true));
    }
    const outNames = outs.map((p) => p.name);
    out.out_no_date = { players: outNames, back_next_week: outs[0].avail.returnDate, out_a_month: monthBack, if_out_a_month: alt };
    out.assumptions.push(outNote(outNames, outs[0].avail.returnDate, monthBack, "`out_no_date.if_out_a_month`"));
  }
  if (ilFull.you.length || ilFull.other_team.length) {
    out.il_full = { ...ilFull.you.length ? { you: ilFull.you } : {}, ...ilFull.other_team.length ? { other_team: ilFull.other_team } : {} };
    if (ilFull.you.length)
      out.assumptions.unshift(`${ilFullNote(ilFull.you)} Your injured-list slots are all taken, so ${ilFull.you.length === 1 ? "he is" : "they are"} counted in an active roster spot${daily ? " and your lowest-valued player is left off (see `you.roster_rule`)" : ""}.`);
    if (ilFull.other_team.length)
      out.assumptions.unshift(`IL full for the other team: they'd need to free a spot for ${ilFull.other_team.join(", ")}, so ${ilFull.other_team.length === 1 ? "he is" : "they are"} counted in an active roster spot${daily ? " and their lowest-valued player is left off (see `other_team.roster_rule`)" : ""}.`);
  }
  if (veto)
    out.veto_note = veto;
  Object.assign(out, withMarket(tradeMarket(give.map(look), get.map(look))));
  if (lowConfidence(get).length)
    out.low_confidence = lowConfidence(get);
  out.players_basis = playersBasis([t.give, t.get], snapshot, st.estimated);
  eachNotes(out);
  out.card = buildTradeCard(out, cardContext({ give: give.map((p) => p.name), get: get.map((p) => p.name) }));
  return out;
}

// src/yahoo/run-common.ts
class AnalysisError extends Error {
}
var addDays3 = (d, n) => {
  const x = new Date(d + "T00:00:00Z");
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
var daysBetween = (a, b) => {
  const out = [];
  for (let d = a;d <= b; d = addDays3(d, 1))
    out.push(d);
  return out;
};
function applySaid(said, mine, theirs, snapshot) {
  const idOf = (n) => {
    const h = resolvePlayer(n, snapshot.players);
    return h.status === "matched" ? h.player.id : null;
  };
  for (const x of said) {
    const id = idOf(x.name);
    const hit = [...x.side === "opponent" ? [] : mine, ...x.side === "you" ? [] : theirs].find((p) => p.name.toLowerCase() === x.name.toLowerCase() || id !== null && idOf(p.name) === id);
    if (!hit)
      throw new AnalysisError(`"${x.name}" is not on ${x.side === "you" ? "your roster" : x.side === "opponent" ? "the opponent's roster" : theirs.length ? "either roster" : "your roster"}.`);
    if (x.plays !== undefined)
      hit.plays = x.plays;
    if (x.return_date !== undefined)
      hit.return_date = x.return_date;
  }
}
function fillUntaken(soFar) {
  const out = { you: { ...soFar.you }, opponent: { ...soFar.opponent } };
  for (const [m, a, pct] of [["fgm", "fga", "fg_pct"], ["ftm", "fta", "ft_pct"]])
    for (const [x, other] of [[out.you, out.opponent], [out.opponent, out.you]])
      if (x[a] === undefined && x[pct] === undefined && other[a] !== undefined) {
        x[m] = 0;
        x[a] = 0;
      }
  return out;
}
function refOf2(p) {
  const r = toPlayerRef(p);
  const out = { name: r.name };
  if (r.positions)
    out.positions = r.positions;
  if (r.status === "IL")
    out.status = "IL";
  if (r.injury)
    out.injury = r.injury;
  return out;
}
function runEngine(request, snapshot) {
  try {
    return analyzeLeague({ ...request, host_status: true }, snapshot);
  } catch (e) {
    throw new AnalysisError(e instanceof Error ? e.message : String(e));
  }
}
function finishOut(out, snapshot, bundled, today) {
  markStale(out, snapshot, today);
  if (bundled)
    markBundled(out, snapshot);
  return out;
}
function renderCards(out) {
  const c = {};
  if (out.team_card)
    c.team_check = renderTeamCheckCard(out.team_card);
  if (out.standings_card)
    c.standings = renderRotoStandingsCard(out.standings_card);
  const m = out.matchup;
  if (m?.card)
    c.matchup = renderMatchupCard(m.card);
  if (m?.lineup_card)
    c.lineup = renderLineupCard(m.lineup_card);
  const stream = m?.streaming_card ?? out.waiver?.streaming_card;
  if (stream)
    c.streaming = renderStreamingCard(stream);
  const t = out.trade?.card;
  if (t)
    c.trade = t.kind === "roto-trade" ? renderRotoTradeCard(t) : renderTradeCard(t);
  const w = out.waiver?.card;
  if (w)
    c.waiver = w.kind === "roto-waiver" ? renderRotoWaiverCard(w) : renderWaiverCard(w);
  if (out.outlook?.card)
    c.outlook = renderOutlookCard(out.outlook.card);
  return c;
}
var r26 = (x) => typeof x === "number" ? Math.round(x * 100) / 100 : x;
var CARD_KEYS = ["team_card", "standings_card", "card", "lineup_card", "streaming_card"];
function trimResult(out) {
  const t = { ...out };
  for (const k of CARD_KEYS)
    delete t[k];
  delete t.categories;
  delete t.pool;
  if (Array.isArray(t.names)) {
    const odd = t.names.filter((n) => n?.status !== "matched");
    if (odd.length)
      t.names = odd;
    else
      delete t.names;
  }
  if (Array.isArray(t.players))
    t.players = t.players.map((p) => {
      const q = { name: p.name, status: p.status };
      if (p.counted !== undefined)
        q.counted = p.counted;
      if (p.confidence !== undefined)
        q.confidence = p.confidence;
      if (p.z && typeof p.z === "object")
        q.z = Object.fromEntries(Object.entries(p.z).map(([k, v]) => [k, r26(v)]));
      if (p.note)
        q.note = p.note;
      for (const k of ["role_change", "missed_season"])
        if (p.basis?.[k] !== undefined)
          q[k] = p.basis[k];
      return q;
    });
  for (const k of ["matchup", "trade", "waiver", "outlook"])
    if (t[k] && typeof t[k] === "object") {
      const s = { ...t[k] };
      for (const c of CARD_KEYS)
        delete s[c];
      t[k] = s;
    }
  return t;
}

// src/yahoo/matchup-run.ts
var starters = (players) => players.filter((p) => p.slot && !/^(BN|NA)$/i.test(p.slot) && !isIlSlot(p.slot));
var lineupOf2 = (players) => starters(players).map((p) => `${p.player_key}:${p.slot}`).sort().join("|");
async function prepareYahooMatchup(a, d) {
  const done = (result) => ({ ready: false, result });
  const today = d.today;
  const { league, notes: leagueNotes, weekly_add_limit } = await d.reads.league(a.league_key, a.team_key);
  if (league.format === "roto")
    throw new AnalysisError("This is a roto league: it has no weekly matchup. Use the team check instead.");
  const m = await d.reads.matchup(a.team_key, a.week);
  if (!m.found)
    return done(m);
  if (m.so_far)
    m.so_far = fillUntaken(m.so_far);
  const notes = (m.notes ?? []).filter((n) => n !== todayNote(today));
  const oppKey = m.opponent_team_key;
  if (!oppKey)
    return done({ found: true, note: "Yahoo names no opponent for this matchup, so there is nothing to analyse.", ...m });
  notes.push(...leagueNotes);
  if (m.period_end && m.period_end < today)
    return done({
      found: true,
      over: true,
      week: m.week,
      week_start: m.week_start,
      period_end: m.period_end,
      opponent_name: m.opponent_name,
      ...m.so_far ? { final: finalOf({ league, roster: [], matchup: { so_far: m.so_far } }) } : {},
      so_far: m.so_far,
      games: m.games,
      notes: [...notes, "This matchup period is over: the live score is the final score."]
    });
  const [me, opp] = [await d.reads.roster(a.team_key), await d.reads.roster(oppKey)];
  if (!me.players.length || !opp.players.length)
    return done({
      found: true,
      analyzed: false,
      week: m.week,
      opponent_name: m.opponent_name,
      note: `${me.players.length ? "The opponent has" : opp.players.length ? "Your team has" : "Both teams have"} no players on the roster, so there is no matchup to analyse. The league may not have drafted yet, or it is inactive this season.`
    });
  let from = m.week_start && m.week_start > today ? m.week_start : today;
  const end = m.period_end ?? addDays3(from, 6);
  const { snapshot, bundled } = await d.snapshot();
  const periodStart = m.week_start && m.week_start < from ? m.week_start : from;
  let gl, scheduleDays;
  try {
    gl = await d.schedule.gamesLeft(from, end, today);
    if (gl.today?.state === "final") {
      from = addDays3(today, 1);
      gl = await d.schedule.gamesLeft(from, end, today);
    }
    scheduleDays = await d.schedule.days(periodStart, end);
  } catch {
    const own = snapshot.schedule?.days;
    if (!own)
      throw new AnalysisError("The NBA schedule could not be read, and the data file has no day-by-day schedule: try again in a minute.");
    from = m.week_start && m.week_start > today ? m.week_start : today;
    scheduleDays = Object.fromEntries(Object.entries(own).filter(([x]) => x >= periodStart && x <= end));
    const games = {};
    for (const [x, teams] of Object.entries(scheduleDays))
      if (x >= from)
        for (const t of teams)
          games[t] = (games[t] ?? 0) + 1;
    gl = { games };
    notes.push("The live NBA schedule could not be read, so the data file's schedule was used and today's games are counted as still to play.");
  }
  const beforeToday = m.so_far && m.so_far_before_today && gl.today?.state !== "final";
  let soFar = beforeToday ? fillUntaken(m.so_far_before_today) : m.so_far;
  if (beforeToday && !playedAny(soFar.you) && !playedAny(soFar.opponent))
    soFar = null;
  if (!beforeToday) {
    for (let i = notes.length - 1;i >= 0; i--)
      if (notes[i].includes("so_far_before_today leaves"))
        notes.splice(i, 1);
  }
  const daily = league.lineup_lock === "daily";
  const setMine = [], setOpp = [];
  const unset = { you: [], opponent: [] };
  if (daily && from <= end) {
    const on = async (day) => day === today ? new Map([[a.team_key, me.players], [oppKey, opp.players]]) : d.reads.rosters([a.team_key, oppKey], day);
    const range = daysBetween(from, end);
    const [firstRead, ...dayReads] = await Promise.all([from > today ? on(addDays3(from, -1)) : Promise.resolve(null), ...range.map(on)]);
    const byDay = new Map(range.map((x, i) => [x, dayReads[i]]));
    const first = firstRead;
    const before = { you: lineupOf2(first?.get(a.team_key) ?? []), opponent: lineupOf2(first?.get(oppKey) ?? []) };
    const known = (players) => starters(players).map((p) => p.name).filter((n) => resolvePlayer(n, snapshot.players).status === "matched");
    for (const day of range) {
      const both = byDay.get(day);
      for (const [side, key, list] of [["you", a.team_key, setMine], ["opponent", oppKey, setOpp]]) {
        const players = both.get(key) ?? [], now = lineupOf2(players), copy = now === before[side];
        before[side] = now;
        if (!now || !scheduleDays[day]?.length)
          continue;
        if (day > today && copy)
          unset[side].push(day);
        else
          list.push({ date: day, starters: known(players) });
      }
    }
    if (setOpp.some((x) => x.date > today))
      notes.push("The opponent's lineup for days to come is what Yahoo shows now; they can still change it.");
    if (unset.you.length || unset.opponent.length)
      notes.push(`Not set on Yahoo yet (the same lineup as the day before), so the best lineup is used: ${[...unset.you.length ? [`your team ${unset.you.join(", ")}`] : [], ...unset.opponent.length ? [`the opponent ${unset.opponent.join(", ")}`] : []].join("; ")}.`);
  }
  const mine = me.players.map(refOf2), theirs = opp.players.map(refOf2);
  applySaid([...a.plays ?? [], ...a.return_dates ?? []], mine, theirs, snapshot);
  const request = {
    league,
    roster: mine,
    as_of: today,
    schedule_days: scheduleDays,
    matchup: {
      opponent: theirs,
      ...m.week_start ? { week_start: m.week_start } : {},
      ...m.period_end ? { period_end: m.period_end } : {},
      opponent_name: m.opponent_name ?? opp.team_name,
      week_label: `Week ${m.week}`,
      ...soFar ? { so_far: { ...soFar, games_left: gl.games } } : {},
      ...a.scenarios ? { scenarios: a.scenarios } : {},
      ...a.lineup ? { lineup: a.lineup } : {},
      ...daily ? { daily: {
        from,
        ...setMine.length ? { set_lineup: setMine } : {},
        ...setOpp.length ? { opponent_set_lineup: setOpp } : {},
        ...a.start?.length ? { start: a.start } : {},
        ...a.bench?.length ? { bench: a.bench } : {}
      } } : {},
      ...a.weeks ? { weeks: a.weeks } : {}
    },
    ...a.availability ? { availability: a.availability } : {},
    team_name: me.team_name
  };
  const read = {
    today,
    week: m.week,
    period: [m.week_start, m.period_end],
    counted_from: from,
    today_state: gl.today?.state ?? null,
    live_score: soFar ? beforeToday ? "so_far_before_today" : "so_far" : "none",
    set_lineup_days: { you: setMine.length, opponent: setOpp.length },
    days_not_set: unset
  };
  return { ready: true, request, notes, snapshot, bundled, m, league, weekly_add_limit, daily, from, end, read };
}
async function analyzeYahooMatchup(a, d) {
  const p = await prepareYahooMatchup(a, d);
  if (!p.ready)
    return p.result;
  const { request, notes, snapshot, bundled, m, weekly_add_limit, daily, from, end, read } = p;
  const today = d.today;
  const run = () => runEngine(request, snapshot);
  let out = run();
  if (a.streaming && daily && from <= end) {
    const open = (out.matchup?.category_status?.categories ?? []).filter((c) => c.status !== "decided").map((c) => c.category);
    const fa = await d.reads.freeAgents(a.league_key, [...open.slice(0, 9), "yahoo_rank"]);
    notes.push(...fa.notes);
    const used = m.games?.you?.adds_used;
    request.matchup.daily.stream = {
      candidate_lists: fa.lists,
      ...typeof weekly_add_limit === "number" && used !== undefined ? { adds_left: Math.max(0, weekly_add_limit - used) } : {},
      ...a.targets?.length ? { targets: a.targets } : {},
      ...a.keep?.length ? { keep: a.keep } : {}
    };
    out = run();
  } else if (a.streaming && !daily)
    notes.push("This league sets lineups weekly, so there is no day-by-day streaming plan.");
  finishOut(out, snapshot, bundled, today);
  const mo = out.matchup ?? {};
  const cards = a.cards ? {
    ...mo.card ? { matchup: renderMatchupCard(mo.card) } : {},
    ...mo.lineup_card ? { lineup: renderLineupCard(mo.lineup_card) } : {},
    ...mo.streaming_card ? { streaming: renderStreamingCard(mo.streaming_card) } : {}
  } : {};
  const { lineup_card: _l, streaming_card: _s, ...shown } = mo;
  const { players: _p, team_card: _t, categories: _c, ...rest } = out;
  const analysis = { ...rest, matchup: a.cards ? shown : mo };
  return {
    found: true,
    so_far: m.so_far,
    games: m.games,
    analysis,
    ...a.cards ? { cards_html: cards } : {},
    notes,
    read
  };
}

// src/yahoo/tools.ts
import { fileURLToPath } from "node:url";

// node_modules/fast-xml-parser/src/util.js
var nameStartChar = ":A-Za-z_\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD";
var nameChar = nameStartChar + "\\-.\\d\\u00B7\\u0300-\\u036F\\u203F-\\u2040";
var nameRegexp = "[" + nameStartChar + "][" + nameChar + "]*";
var regexName = new RegExp("^" + nameRegexp + "$");
function getAllMatches(string, regex) {
  const matches = [];
  let match = regex.exec(string);
  while (match) {
    const allmatches = [];
    allmatches.startIndex = regex.lastIndex - match[0].length;
    const len = match.length;
    for (let index = 0;index < len; index++) {
      allmatches.push(match[index]);
    }
    matches.push(allmatches);
    match = regex.exec(string);
  }
  return matches;
}
var isName = function(string) {
  const match = regexName.exec(string);
  return !(match === null || typeof match === "undefined");
};
function isExist(v) {
  return typeof v !== "undefined";
}
var DANGEROUS_PROPERTY_NAMES = [
  "hasOwnProperty",
  "toString",
  "valueOf",
  "__defineGetter__",
  "__defineSetter__",
  "__lookupGetter__",
  "__lookupSetter__"
];
var criticalProperties = ["__proto__", "constructor", "prototype"];

// node_modules/fast-xml-parser/src/validator.js
var defaultOptions = {
  allowBooleanAttributes: false,
  unpairedTags: []
};
function validate(xmlData, options) {
  options = Object.assign({}, defaultOptions, options);
  const tags = [];
  let tagFound = false;
  let reachedRoot = false;
  if (xmlData[0] === "\uFEFF") {
    xmlData = xmlData.substr(1);
  }
  for (let i = 0;i < xmlData.length; i++) {
    if (xmlData[i] === "<" && xmlData[i + 1] === "?") {
      i += 2;
      i = readPI(xmlData, i);
      if (i.err)
        return i;
    } else if (xmlData[i] === "<") {
      let tagStartPos = i;
      i++;
      if (xmlData[i] === "!") {
        i = readCommentAndCDATA(xmlData, i);
        continue;
      } else {
        let closingTag = false;
        if (xmlData[i] === "/") {
          closingTag = true;
          i++;
        }
        let tagName = "";
        for (;i < xmlData.length && xmlData[i] !== ">" && xmlData[i] !== " " && xmlData[i] !== "\t" && xmlData[i] !== `
` && xmlData[i] !== "\r"; i++) {
          tagName += xmlData[i];
        }
        tagName = tagName.trim();
        if (tagName[tagName.length - 1] === "/") {
          tagName = tagName.substring(0, tagName.length - 1);
          i--;
        }
        if (!validateTagName(tagName)) {
          let msg;
          if (tagName.trim().length === 0) {
            msg = "Invalid space after '<'.";
          } else {
            msg = "Tag '" + tagName + "' is an invalid name.";
          }
          return getErrorObject("InvalidTag", msg, getLineNumberForPosition(xmlData, i));
        }
        const result = readAttributeStr(xmlData, i);
        if (result === false) {
          return getErrorObject("InvalidAttr", "Attributes for '" + tagName + "' have open quote.", getLineNumberForPosition(xmlData, i));
        }
        let attrStr = result.value;
        i = result.index;
        if (attrStr[attrStr.length - 1] === "/") {
          const attrStrStart = i - attrStr.length;
          attrStr = attrStr.substring(0, attrStr.length - 1);
          const isValid = validateAttributeString(attrStr, options);
          if (isValid === true) {
            tagFound = true;
          } else {
            return getErrorObject(isValid.err.code, isValid.err.msg, getLineNumberForPosition(xmlData, attrStrStart + isValid.err.line));
          }
        } else if (closingTag) {
          if (!result.tagClosed) {
            return getErrorObject("InvalidTag", "Closing tag '" + tagName + "' doesn't have proper closing.", getLineNumberForPosition(xmlData, i));
          } else if (attrStr.trim().length > 0) {
            return getErrorObject("InvalidTag", "Closing tag '" + tagName + "' can't have attributes or invalid starting.", getLineNumberForPosition(xmlData, tagStartPos));
          } else if (tags.length === 0) {
            return getErrorObject("InvalidTag", "Closing tag '" + tagName + "' has not been opened.", getLineNumberForPosition(xmlData, tagStartPos));
          } else {
            const otg = tags.pop();
            if (tagName !== otg.tagName) {
              let openPos = getLineNumberForPosition(xmlData, otg.tagStartPos);
              return getErrorObject("InvalidTag", "Expected closing tag '" + otg.tagName + "' (opened in line " + openPos.line + ", col " + openPos.col + ") instead of closing tag '" + tagName + "'.", getLineNumberForPosition(xmlData, tagStartPos));
            }
            if (tags.length == 0) {
              reachedRoot = true;
            }
          }
        } else {
          const isValid = validateAttributeString(attrStr, options);
          if (isValid !== true) {
            return getErrorObject(isValid.err.code, isValid.err.msg, getLineNumberForPosition(xmlData, i - attrStr.length + isValid.err.line));
          }
          if (reachedRoot === true) {
            return getErrorObject("InvalidXml", "Multiple possible root nodes found.", getLineNumberForPosition(xmlData, i));
          } else if (options.unpairedTags.indexOf(tagName) !== -1) {} else {
            tags.push({ tagName, tagStartPos });
          }
          tagFound = true;
        }
        for (i++;i < xmlData.length; i++) {
          if (xmlData[i] === "<") {
            if (xmlData[i + 1] === "!") {
              i++;
              i = readCommentAndCDATA(xmlData, i);
              continue;
            } else if (xmlData[i + 1] === "?") {
              i = readPI(xmlData, ++i);
              if (i.err)
                return i;
            } else {
              break;
            }
          } else if (xmlData[i] === "&") {
            const afterAmp = validateAmpersand(xmlData, i);
            if (afterAmp == -1)
              return getErrorObject("InvalidChar", "char '&' is not expected.", getLineNumberForPosition(xmlData, i));
            i = afterAmp;
          } else {
            if (reachedRoot === true && !isWhiteSpace(xmlData[i])) {
              return getErrorObject("InvalidXml", "Extra text at the end", getLineNumberForPosition(xmlData, i));
            }
          }
        }
        if (xmlData[i] === "<") {
          i--;
        }
      }
    } else {
      if (isWhiteSpace(xmlData[i])) {
        continue;
      }
      return getErrorObject("InvalidChar", "char '" + xmlData[i] + "' is not expected.", getLineNumberForPosition(xmlData, i));
    }
  }
  if (!tagFound) {
    return getErrorObject("InvalidXml", "Start tag expected.", 1);
  } else if (tags.length == 1) {
    return getErrorObject("InvalidTag", "Unclosed tag '" + tags[0].tagName + "'.", getLineNumberForPosition(xmlData, tags[0].tagStartPos));
  } else if (tags.length > 0) {
    return getErrorObject("InvalidXml", "Invalid '" + JSON.stringify(tags.map((t) => t.tagName), null, 4).replace(/\r?\n/g, "") + "' found.", { line: 1, col: 1 });
  }
  return true;
}
function isWhiteSpace(char) {
  return char === " " || char === "\t" || char === `
` || char === "\r";
}
function readPI(xmlData, i) {
  const start = i;
  for (;i < xmlData.length; i++) {
    if (xmlData[i] == "?" || xmlData[i] == " ") {
      const tagname = xmlData.substr(start, i - start);
      if (i > 5 && tagname === "xml") {
        return getErrorObject("InvalidXml", "XML declaration allowed only at the start of the document.", getLineNumberForPosition(xmlData, i));
      } else if (xmlData[i] == "?" && xmlData[i + 1] == ">") {
        i++;
        break;
      } else {
        continue;
      }
    }
  }
  return i;
}
function readCommentAndCDATA(xmlData, i) {
  if (xmlData.length > i + 5 && xmlData[i + 1] === "-" && xmlData[i + 2] === "-") {
    for (i += 3;i < xmlData.length; i++) {
      if (xmlData[i] === "-" && xmlData[i + 1] === "-" && xmlData[i + 2] === ">") {
        i += 2;
        break;
      }
    }
  } else if (xmlData.length > i + 8 && xmlData[i + 1] === "D" && xmlData[i + 2] === "O" && xmlData[i + 3] === "C" && xmlData[i + 4] === "T" && xmlData[i + 5] === "Y" && xmlData[i + 6] === "P" && xmlData[i + 7] === "E") {
    let angleBracketsCount = 1;
    for (i += 8;i < xmlData.length; i++) {
      if (xmlData[i] === "<") {
        angleBracketsCount++;
      } else if (xmlData[i] === ">") {
        angleBracketsCount--;
        if (angleBracketsCount === 0) {
          break;
        }
      }
    }
  } else if (xmlData.length > i + 9 && xmlData[i + 1] === "[" && xmlData[i + 2] === "C" && xmlData[i + 3] === "D" && xmlData[i + 4] === "A" && xmlData[i + 5] === "T" && xmlData[i + 6] === "A" && xmlData[i + 7] === "[") {
    for (i += 8;i < xmlData.length; i++) {
      if (xmlData[i] === "]" && xmlData[i + 1] === "]" && xmlData[i + 2] === ">") {
        i += 2;
        break;
      }
    }
  }
  return i;
}
var doubleQuote = '"';
var singleQuote = "'";
function readAttributeStr(xmlData, i) {
  let attrStr = "";
  let startChar = "";
  let tagClosed = false;
  for (;i < xmlData.length; i++) {
    if (xmlData[i] === doubleQuote || xmlData[i] === singleQuote) {
      if (startChar === "") {
        startChar = xmlData[i];
      } else if (startChar !== xmlData[i]) {} else {
        startChar = "";
      }
    } else if (xmlData[i] === ">") {
      if (startChar === "") {
        tagClosed = true;
        break;
      }
    }
    attrStr += xmlData[i];
  }
  if (startChar !== "") {
    return false;
  }
  return {
    value: attrStr,
    index: i,
    tagClosed
  };
}
function scanAttributeTokens(attrStr) {
  const tokens = [];
  const len = attrStr.length;
  let i = 0;
  while (i < len) {
    const tokenStart = i;
    while (i < len && isWhiteSpace(attrStr[i]))
      i++;
    if (i >= len)
      break;
    if (attrStr[i] === "=") {
      i++;
      continue;
    }
    const leadingWs = attrStr.slice(tokenStart, i);
    const nameStart = i;
    while (i < len && !isWhiteSpace(attrStr[i]) && attrStr[i] !== "=")
      i++;
    const name = attrStr.slice(nameStart, i);
    let equalsGroup;
    let j = i;
    while (j < len && isWhiteSpace(attrStr[j]))
      j++;
    if (j < len && attrStr[j] === "=") {
      equalsGroup = attrStr.slice(i, j + 1);
      i = j + 1;
    }
    let quoteChar;
    let value;
    let k = i;
    while (k < len && isWhiteSpace(attrStr[k]))
      k++;
    if (k < len && (attrStr[k] === '"' || attrStr[k] === "'")) {
      const valueStart = k + 1;
      const closeIdx = attrStr.indexOf(attrStr[k], valueStart);
      if (closeIdx !== -1) {
        quoteChar = attrStr[k];
        value = attrStr.slice(valueStart, closeIdx);
        i = closeIdx + 1;
      }
    }
    const token = { startIndex: tokenStart };
    token[1] = leadingWs;
    token[2] = name;
    token[3] = equalsGroup;
    token[4] = quoteChar !== undefined ? true : undefined;
    token[5] = quoteChar;
    token[6] = value;
    tokens.push(token);
  }
  return tokens;
}
function validateAttributeString(attrStr, options) {
  const matches = scanAttributeTokens(attrStr);
  const attrNames = {};
  for (let i = 0;i < matches.length; i++) {
    if (matches[i][1].length === 0) {
      return getErrorObject("InvalidAttr", "Attribute '" + matches[i][2] + "' has no space in starting.", getPositionFromMatch(matches[i]));
    } else if (matches[i][3] !== undefined && matches[i][4] === undefined) {
      return getErrorObject("InvalidAttr", "Attribute '" + matches[i][2] + "' is without value.", getPositionFromMatch(matches[i]));
    } else if (matches[i][3] === undefined && !options.allowBooleanAttributes) {
      return getErrorObject("InvalidAttr", "boolean attribute '" + matches[i][2] + "' is not allowed.", getPositionFromMatch(matches[i]));
    }
    const attrName = matches[i][2];
    if (!validateAttrName(attrName)) {
      return getErrorObject("InvalidAttr", "Attribute '" + attrName + "' is an invalid name.", getPositionFromMatch(matches[i]));
    }
    if (!Object.prototype.hasOwnProperty.call(attrNames, attrName)) {
      attrNames[attrName] = 1;
    } else {
      return getErrorObject("InvalidAttr", "Attribute '" + attrName + "' is repeated.", getPositionFromMatch(matches[i]));
    }
  }
  return true;
}
function validateNumberAmpersand(xmlData, i) {
  let re = /\d/;
  if (xmlData[i] === "x") {
    i++;
    re = /[\da-fA-F]/;
  }
  for (;i < xmlData.length; i++) {
    if (xmlData[i] === ";")
      return i;
    if (!xmlData[i].match(re))
      break;
  }
  return -1;
}
function validateAmpersand(xmlData, i) {
  i++;
  if (xmlData[i] === ";")
    return -1;
  if (xmlData[i] === "#") {
    i++;
    return validateNumberAmpersand(xmlData, i);
  }
  let count = 0;
  for (;i < xmlData.length; i++, count++) {
    if (xmlData[i].match(/\w/) && count < 20)
      continue;
    if (xmlData[i] === ";")
      break;
    return -1;
  }
  return i;
}
function getErrorObject(code, message, lineNumber) {
  return {
    err: {
      code,
      msg: message,
      line: lineNumber.line || lineNumber,
      col: lineNumber.col
    }
  };
}
function validateAttrName(attrName) {
  return isName(attrName);
}
function validateTagName(tagname) {
  return isName(tagname);
}
function getLineNumberForPosition(xmlData, index) {
  const lines = xmlData.substring(0, index).split(/\r?\n/);
  return {
    line: lines.length,
    col: lines[lines.length - 1].length + 1
  };
}
function getPositionFromMatch(match) {
  return match.startIndex + match[1].length;
}

// node_modules/@nodable/entities/src/entities.js
var CURRENCY = {
  cent: "¢",
  pound: "£",
  curren: "¤",
  yen: "¥",
  euro: "€",
  dollar: "$",
  fnof: "ƒ",
  inr: "₹",
  af: "؋",
  birr: "ብር",
  peso: "₱",
  rub: "₽",
  won: "₩",
  yuan: "¥",
  cedil: "¸"
};
var XML = {
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  quot: '"'
};
var COMMON_HTML = {
  nbsp: " ",
  copy: "©",
  reg: "®",
  trade: "™",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  laquo: "«",
  raquo: "»",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  bull: "•",
  para: "¶",
  sect: "§",
  deg: "°",
  frac12: "½",
  frac14: "¼",
  frac34: "¾"
};

// node_modules/@nodable/entities/src/EntityDecoder.js
var ENTITY_ACTION = Object.freeze({
  ALLOW: "allow",
  BLOCK: "block",
  THROW: "throw"
});
var SPECIAL_CHARS = new Set("!?\\\\/[]$%{}^&*()<>|+");
function validateEntityName(name) {
  if (name[0] === "#") {
    throw new Error(`[EntityReplacer] Invalid character '#' in entity name: "${name}"`);
  }
  for (const ch of name) {
    if (SPECIAL_CHARS.has(ch)) {
      throw new Error(`[EntityReplacer] Invalid character '${ch}' in entity name: "${name}"`);
    }
  }
  return name;
}
function mergeEntityMaps(...maps) {
  const out = Object.create(null);
  for (const map of maps) {
    if (!map)
      continue;
    for (const key of Object.keys(map)) {
      const raw = map[key];
      if (typeof raw === "string") {
        out[key] = raw;
      } else if (raw && typeof raw === "object" && raw.val !== undefined) {
        const val = raw.val;
        if (typeof val === "string") {
          out[key] = val;
        }
      }
    }
  }
  return out;
}
var LIMIT_TIER_EXTERNAL = "external";
var LIMIT_TIER_BASE = "base";
var LIMIT_TIER_ALL = "all";
function parseLimitTiers(raw) {
  if (!raw || raw === LIMIT_TIER_EXTERNAL)
    return new Set([LIMIT_TIER_EXTERNAL]);
  if (raw === LIMIT_TIER_ALL)
    return new Set([LIMIT_TIER_ALL]);
  if (raw === LIMIT_TIER_BASE)
    return new Set([LIMIT_TIER_BASE]);
  if (Array.isArray(raw))
    return new Set(raw);
  return new Set([LIMIT_TIER_EXTERNAL]);
}
var NCR_LEVEL = Object.freeze({ allow: 0, leave: 1, remove: 2, throw: 3 });
var XML10_ALLOWED_C0 = new Set([9, 10, 13]);
function parseNCRConfig(ncr) {
  if (!ncr) {
    return { xmlVersion: 1, onLevel: NCR_LEVEL.allow, nullLevel: NCR_LEVEL.remove };
  }
  const xmlVersion = ncr.xmlVersion === 1.1 ? 1.1 : 1;
  const onLevel = NCR_LEVEL[ncr.onNCR] ?? NCR_LEVEL.allow;
  const nullLevel = NCR_LEVEL[ncr.nullNCR] ?? NCR_LEVEL.remove;
  const clampedNull = Math.max(nullLevel, NCR_LEVEL.remove);
  return { xmlVersion, onLevel, nullLevel: clampedNull };
}

class EntityDecoder {
  constructor(options = {}) {
    this._limit = options.limit || {};
    this._maxTotalExpansions = this._limit.maxTotalExpansions || 0;
    this._maxExpandedLength = this._limit.maxExpandedLength || 0;
    this._postCheck = typeof options.postCheck === "function" ? options.postCheck : (r) => r;
    this._limitTiers = parseLimitTiers(this._limit.applyLimitsTo ?? LIMIT_TIER_EXTERNAL);
    this._numericAllowed = options.numericAllowed ?? true;
    this._baseMap = mergeEntityMaps(XML, options.namedEntities || null);
    this._externalMap = Object.create(null);
    this._inputMap = Object.create(null);
    this._totalExpansions = 0;
    this._expandedLength = 0;
    this._removeSet = new Set(options.remove && Array.isArray(options.remove) ? options.remove : []);
    this._leaveSet = new Set(options.leave && Array.isArray(options.leave) ? options.leave : []);
    const ncrCfg = parseNCRConfig(options.ncr);
    this._ncrXmlVersion = ncrCfg.xmlVersion;
    this._ncrOnLevel = ncrCfg.onLevel;
    this._ncrNullLevel = ncrCfg.nullLevel;
    this._onExternalEntity = typeof options.onExternalEntity === "function" ? options.onExternalEntity : null;
    this._onInputEntity = typeof options.onInputEntity === "function" ? options.onInputEntity : null;
  }
  _applyRegistrationHook(hook, name, value, context) {
    if (!hook)
      return true;
    const action = hook(name, value);
    if (action === ENTITY_ACTION.BLOCK)
      return false;
    if (action === ENTITY_ACTION.THROW) {
      throw new Error(`[EntityDecoder] Registration of ${context} entity "&${name};" was rejected by hook`);
    }
    return true;
  }
  setExternalEntities(map) {
    if (map) {
      for (const key of Object.keys(map)) {
        validateEntityName(key);
      }
    }
    if (!this._onExternalEntity) {
      this._externalMap = mergeEntityMaps(map);
      return;
    }
    const flat = mergeEntityMaps(map);
    const filtered = Object.create(null);
    for (const [name, value] of Object.entries(flat)) {
      if (this._applyRegistrationHook(this._onExternalEntity, name, value, "external")) {
        filtered[name] = value;
      }
    }
    this._externalMap = filtered;
  }
  addExternalEntity(key, value) {
    validateEntityName(key);
    if (typeof value === "string" && value.indexOf("&") === -1) {
      if (this._applyRegistrationHook(this._onExternalEntity, key, value, "external")) {
        this._externalMap[key] = value;
      }
    }
  }
  addInputEntities(map) {
    this._totalExpansions = 0;
    this._expandedLength = 0;
    if (!this._onInputEntity) {
      this._inputMap = mergeEntityMaps(map);
      return;
    }
    const flat = mergeEntityMaps(map);
    const filtered = Object.create(null);
    for (const [name, value] of Object.entries(flat)) {
      if (this._applyRegistrationHook(this._onInputEntity, name, value, "input")) {
        filtered[name] = value;
      }
    }
    this._inputMap = filtered;
  }
  reset() {
    this._inputMap = Object.create(null);
    this._totalExpansions = 0;
    this._expandedLength = 0;
    return this;
  }
  setXmlVersion(version) {
    this._ncrXmlVersion = version === 1.1 ? 1.1 : 1;
  }
  decode(str) {
    if (typeof str !== "string" || str.length === 0)
      return str;
    if (str.indexOf("&") === -1)
      return str;
    const original = str;
    const chunks = [];
    const len = str.length;
    let last = 0;
    let i = 0;
    const limitExpansions = this._maxTotalExpansions > 0;
    const limitLength = this._maxExpandedLength > 0;
    const checkLimits = limitExpansions || limitLength;
    while (i < len) {
      if (str.charCodeAt(i) !== 38) {
        i++;
        continue;
      }
      let j = i + 1;
      while (j < len && str.charCodeAt(j) !== 59 && j - i <= 32)
        j++;
      if (j >= len || str.charCodeAt(j) !== 59) {
        i++;
        continue;
      }
      const token = str.slice(i + 1, j);
      if (token.length === 0) {
        i++;
        continue;
      }
      let replacement;
      let tier;
      if (this._removeSet.has(token)) {
        replacement = "";
        if (tier === undefined) {
          tier = LIMIT_TIER_EXTERNAL;
        }
      } else if (this._leaveSet.has(token)) {
        i++;
        continue;
      } else if (token.charCodeAt(0) === 35) {
        const ncrResult = this._resolveNCR(token);
        if (ncrResult === undefined) {
          i++;
          continue;
        }
        replacement = ncrResult;
        tier = LIMIT_TIER_BASE;
      } else {
        const resolved = this._resolveName(token);
        replacement = resolved?.value;
        tier = resolved?.tier;
      }
      if (replacement === undefined) {
        i++;
        continue;
      }
      if (i > last)
        chunks.push(str.slice(last, i));
      chunks.push(replacement);
      last = j + 1;
      i = last;
      if (checkLimits && this._tierCounts(tier)) {
        if (limitExpansions) {
          this._totalExpansions++;
          if (this._totalExpansions > this._maxTotalExpansions) {
            throw new Error(`[EntityReplacer] Entity expansion count limit exceeded: ` + `${this._totalExpansions} > ${this._maxTotalExpansions}`);
          }
        }
        if (limitLength) {
          const delta = replacement.length - (token.length + 2);
          if (delta > 0) {
            this._expandedLength += delta;
            if (this._expandedLength > this._maxExpandedLength) {
              throw new Error(`[EntityReplacer] Expanded content length limit exceeded: ` + `${this._expandedLength} > ${this._maxExpandedLength}`);
            }
          }
        }
      }
    }
    if (last < len)
      chunks.push(str.slice(last));
    const result = chunks.length === 0 ? str : chunks.join("");
    return this._postCheck(result, original);
  }
  _tierCounts(tier) {
    if (this._limitTiers.has(LIMIT_TIER_ALL))
      return true;
    return this._limitTiers.has(tier);
  }
  _resolveName(name) {
    if (name in this._inputMap)
      return { value: this._inputMap[name], tier: LIMIT_TIER_EXTERNAL };
    if (name in this._externalMap)
      return { value: this._externalMap[name], tier: LIMIT_TIER_EXTERNAL };
    if (name in this._baseMap)
      return { value: this._baseMap[name], tier: LIMIT_TIER_BASE };
    return;
  }
  _classifyNCR(cp) {
    if (cp === 0)
      return this._ncrNullLevel;
    if (cp >= 55296 && cp <= 57343)
      return NCR_LEVEL.remove;
    if (this._ncrXmlVersion === 1) {
      if (cp >= 1 && cp <= 31 && !XML10_ALLOWED_C0.has(cp))
        return NCR_LEVEL.remove;
    }
    return -1;
  }
  _applyNCRAction(action, token, cp) {
    switch (action) {
      case NCR_LEVEL.allow:
        return String.fromCodePoint(cp);
      case NCR_LEVEL.remove:
        return "";
      case NCR_LEVEL.leave:
        return;
      case NCR_LEVEL.throw:
        throw new Error(`[EntityDecoder] Prohibited numeric character reference ` + `&${token}; (U+${cp.toString(16).toUpperCase().padStart(4, "0")})`);
      default:
        return String.fromCodePoint(cp);
    }
  }
  _resolveNCR(token) {
    const second = token.charCodeAt(1);
    let cp;
    if (second === 120 || second === 88) {
      cp = parseInt(token.slice(2), 16);
    } else {
      cp = parseInt(token.slice(1), 10);
    }
    if (Number.isNaN(cp) || cp < 0 || cp > 1114111)
      return;
    const minimum = this._classifyNCR(cp);
    if (!this._numericAllowed && minimum < NCR_LEVEL.remove)
      return;
    const effective = minimum === -1 ? this._ncrOnLevel : Math.max(this._ncrOnLevel, minimum);
    return this._applyNCRAction(effective, token, cp);
  }
}
// node_modules/fast-xml-parser/src/xmlparser/OptionsBuilder.js
var defaultOnDangerousProperty = (name) => {
  if (DANGEROUS_PROPERTY_NAMES.includes(name)) {
    return "__" + name;
  }
  return name;
};
var defaultOptions2 = {
  preserveOrder: false,
  attributeNamePrefix: "@_",
  attributesGroupName: false,
  textNodeName: "#text",
  ignoreAttributes: true,
  removeNSPrefix: false,
  allowBooleanAttributes: false,
  parseTagValue: true,
  parseAttributeValue: false,
  trimValues: true,
  cdataPropName: false,
  numberParseOptions: {
    hex: true,
    leadingZeros: true,
    eNotation: true,
    unicode: false
  },
  tagValueProcessor: function(tagName, val) {
    return val;
  },
  attributeValueProcessor: function(attrName, val) {
    return val;
  },
  stopNodes: [],
  alwaysCreateTextNode: false,
  isArray: () => false,
  commentPropName: false,
  unpairedTags: [],
  processEntities: true,
  htmlEntities: false,
  entityDecoder: null,
  ignoreDeclaration: false,
  ignorePiTags: false,
  transformTagName: false,
  transformAttributeName: false,
  updateTag: function(tagName, jPath, attrs) {
    return tagName;
  },
  captureMetaData: false,
  maxNestedTags: 100,
  strictReservedNames: true,
  jPath: true,
  onDangerousProperty: defaultOnDangerousProperty
};
function validatePropertyName(propertyName, optionName) {
  if (typeof propertyName !== "string") {
    return;
  }
  const normalized = propertyName.toLowerCase();
  if (DANGEROUS_PROPERTY_NAMES.some((dangerous) => normalized === dangerous.toLowerCase())) {
    throw new Error(`[SECURITY] Invalid ${optionName}: "${propertyName}" is a reserved JavaScript keyword that could cause prototype pollution`);
  }
  if (criticalProperties.some((dangerous) => normalized === dangerous.toLowerCase())) {
    throw new Error(`[SECURITY] Invalid ${optionName}: "${propertyName}" is a reserved JavaScript keyword that could cause prototype pollution`);
  }
}
function normalizeProcessEntities(value, htmlEntities) {
  if (typeof value === "boolean") {
    return {
      enabled: value,
      maxEntitySize: 1e4,
      maxExpansionDepth: 1e4,
      maxTotalExpansions: Infinity,
      maxExpandedLength: 1e5,
      maxEntityCount: 1000,
      allowedTags: null,
      tagFilter: null,
      appliesTo: "all"
    };
  }
  if (typeof value === "object" && value !== null) {
    return {
      enabled: value.enabled !== false,
      maxEntitySize: Math.max(1, value.maxEntitySize ?? 1e4),
      maxExpansionDepth: Math.max(1, value.maxExpansionDepth ?? 1e4),
      maxTotalExpansions: Math.max(1, value.maxTotalExpansions ?? Infinity),
      maxExpandedLength: Math.max(1, value.maxExpandedLength ?? 1e5),
      maxEntityCount: Math.max(1, value.maxEntityCount ?? 1000),
      allowedTags: value.allowedTags ?? null,
      tagFilter: value.tagFilter ?? null,
      appliesTo: value.appliesTo ?? "all"
    };
  }
  return normalizeProcessEntities(true);
}
var buildOptions = function(options) {
  const built = Object.assign({}, defaultOptions2, options);
  const propertyNameOptions = [
    { value: built.attributeNamePrefix, name: "attributeNamePrefix" },
    { value: built.attributesGroupName, name: "attributesGroupName" },
    { value: built.textNodeName, name: "textNodeName" },
    { value: built.cdataPropName, name: "cdataPropName" },
    { value: built.commentPropName, name: "commentPropName" }
  ];
  for (const { value, name } of propertyNameOptions) {
    if (value) {
      validatePropertyName(value, name);
    }
  }
  if (built.onDangerousProperty === null) {
    built.onDangerousProperty = defaultOnDangerousProperty;
  }
  built.processEntities = normalizeProcessEntities(built.processEntities, built.htmlEntities);
  built.unpairedTagsSet = new Set(built.unpairedTags);
  if (built.stopNodes && Array.isArray(built.stopNodes)) {
    built.stopNodes = built.stopNodes.map((node) => {
      if (typeof node === "string" && node.startsWith("*.")) {
        return ".." + node.substring(2);
      }
      return node;
    });
  }
  return built;
};

// node_modules/fast-xml-parser/src/xmlparser/xmlNode.js
var METADATA_SYMBOL;
if (typeof Symbol !== "function") {
  METADATA_SYMBOL = "@@xmlMetadata";
} else {
  METADATA_SYMBOL = Symbol("XML Node Metadata");
}

class XmlNode {
  constructor(tagname) {
    this.tagname = tagname;
    this.child = [];
    this[":@"] = Object.create(null);
  }
  add(key, val) {
    if (key === "__proto__")
      key = "#__proto__";
    this.child.push({ [key]: val });
  }
  addChild(node, startIndex) {
    if (node.tagname === "__proto__")
      node.tagname = "#__proto__";
    if (node[":@"] && Object.keys(node[":@"]).length > 0) {
      this.child.push({ [node.tagname]: node.child, [":@"]: node[":@"] });
    } else {
      this.child.push({ [node.tagname]: node.child });
    }
    this.addStartIndex(startIndex);
  }
  addStartIndex(startIndex) {
    if (startIndex !== undefined) {
      this.child[this.child.length - 1][METADATA_SYMBOL] = { startIndex };
    }
  }
  addEndIndex(endIndex) {
    const lastChild = this.child[this.child.length - 1];
    if (lastChild !== undefined && lastChild[METADATA_SYMBOL] !== undefined && lastChild[METADATA_SYMBOL].endIndex === undefined) {
      lastChild[METADATA_SYMBOL].endIndex = endIndex;
    }
  }
  static getMetaDataSymbol() {
    return METADATA_SYMBOL;
  }
}

// node_modules/xml-naming/src/index.js
var nameStartChar10 = ":A-Za-z_" + "À-ÖØ-öø-˿" + "Ͱ-ͽ" + "Ϳ-҆҈-῿" + "‌-‍" + "⁰-↏" + "Ⰰ-⿯" + "、-퟿" + "豈-﷏" + "ﷰ-�";
var nameChar10 = nameStartChar10 + "\\-\\.\\d" + "·" + "̀-ͯ" + "‿-⁀";
var nameStartChar11 = ":A-Za-z_" + "À-˿" + "Ͱ-ͽ" + "Ϳ-҆҈-῿" + "‌-‍" + "⁰-↏" + "Ⰰ-⿯" + "、-퟿" + "豈-﷏" + "ﷰ-�" + "\uD800\uDC00-\uDB7F\uDFFF";
var nameChar11 = nameStartChar11 + "\\-\\.\\d" + "·" + "̀-ͯ" + "҇" + "‿-⁀";
var XML_WS = "\\x20\\x09\\x0D\\x0A";
var buildRegexes = (startChar, char, flags = "") => {
  const ncStart = startChar.replace(":", "");
  const ncChar = char.replace(":", "");
  const ncNamePat = `[${ncStart}][${ncChar}]*`;
  return {
    name: new RegExp(`^[${startChar}][${char}]*$`, flags),
    ncName: new RegExp(`^${ncNamePat}$`, flags),
    qName: new RegExp(`^${ncNamePat}(?::${ncNamePat})?$`, flags),
    nmToken: new RegExp(`^[${char}]+$`, flags),
    nmTokens: new RegExp(`^[${char}]+(?:[${XML_WS}]+[${char}]+)*$`, flags)
  };
};
var regexes10 = buildRegexes(nameStartChar10, nameChar10);
var regexes11 = buildRegexes(nameStartChar11, nameChar11, "u");
var nameStartCharAscii = ":A-Za-z_";
var nameCharAscii = nameStartCharAscii + "\\-\\.\\d";
var regexesAscii = buildRegexes(nameStartCharAscii, nameCharAscii);
var getRegexes = (xmlVersion = "1.0", asciiOnly = false) => {
  if (asciiOnly)
    return regexesAscii;
  return xmlVersion === "1.1" ? regexes11 : regexes10;
};
var qName = (str, { xmlVersion = "1.0", asciiOnly = false } = {}) => typeof str === "string" && getRegexes(xmlVersion, asciiOnly).qName.test(str);

// node_modules/fast-xml-parser/src/xmlparser/DocTypeReader.js
class DocTypeReader {
  constructor(options, xmlVersion) {
    this.suppressValidationErr = !options;
    this.options = options;
    this.xmlVersion = xmlVersion || 1;
  }
  setXmlVersion(xmlVersion = 1) {
    this.xmlVersion = xmlVersion;
  }
  readDocType(xmlData, i) {
    const entities = Object.create(null);
    let entityCount = 0;
    if (xmlData[i + 3] === "O" && xmlData[i + 4] === "C" && xmlData[i + 5] === "T" && xmlData[i + 6] === "Y" && xmlData[i + 7] === "P" && xmlData[i + 8] === "E") {
      i = i + 9;
      let angleBracketsCount = 1;
      let hasBody = false, comment = false;
      let quoteChar = null;
      let exp = "";
      for (;i < xmlData.length; i++) {
        if (quoteChar !== null) {
          if (xmlData[i] === quoteChar)
            quoteChar = null;
          exp += xmlData[i];
          continue;
        }
        if (!hasBody && !comment && (xmlData[i] === '"' || xmlData[i] === "'")) {
          quoteChar = xmlData[i];
          exp += xmlData[i];
          continue;
        }
        if (xmlData[i] === "<" && !comment) {
          if (hasBody && hasSeq(xmlData, "!ENTITY", i)) {
            i += 7;
            let entityName, val;
            [entityName, val, i] = this.readEntityExp(xmlData, i + 1, this.suppressValidationErr);
            if (val.indexOf("&") === -1) {
              if (this.options.enabled !== false && this.options.maxEntityCount != null && entityCount >= this.options.maxEntityCount) {
                throw new Error(`Entity count (${entityCount + 1}) exceeds maximum allowed (${this.options.maxEntityCount})`);
              }
              entities[entityName] = val;
              entityCount++;
            }
          } else if (hasBody && hasSeq(xmlData, "!ELEMENT", i)) {
            i += 8;
            const { index } = this.readElementExp(xmlData, i + 1);
            i = index;
          } else if (hasBody && hasSeq(xmlData, "!ATTLIST", i)) {
            i += 8;
          } else if (hasBody && hasSeq(xmlData, "!NOTATION", i)) {
            i += 9;
            const { index } = this.readNotationExp(xmlData, i + 1, this.suppressValidationErr);
            i = index;
          } else if (hasSeq(xmlData, "!--", i))
            comment = true;
          else
            throw new Error(`Invalid DOCTYPE`);
          angleBracketsCount++;
          exp = "";
        } else if (xmlData[i] === ">") {
          if (comment) {
            if (xmlData[i - 1] === "-" && xmlData[i - 2] === "-") {
              comment = false;
              angleBracketsCount--;
            }
          } else {
            angleBracketsCount--;
          }
          if (angleBracketsCount === 0) {
            break;
          }
        } else if (xmlData[i] === "[") {
          hasBody = true;
        } else {
          exp += xmlData[i];
        }
      }
      if (quoteChar !== null || angleBracketsCount !== 0) {
        throw new Error(`Unclosed DOCTYPE`);
      }
    } else {
      throw new Error(`Invalid Tag instead of DOCTYPE`);
    }
    return { entities, i };
  }
  readEntityExp(xmlData, i) {
    i = skipWhitespace(xmlData, i);
    const startIndex = i;
    while (i < xmlData.length && !/\s/.test(xmlData[i]) && xmlData[i] !== '"' && xmlData[i] !== "'") {
      i++;
    }
    let entityName = xmlData.substring(startIndex, i);
    validateEntityName2(entityName, { xmlVersion: this.xmlVersion });
    i = skipWhitespace(xmlData, i);
    if (!this.suppressValidationErr) {
      if (xmlData.substring(i, i + 6).toUpperCase() === "SYSTEM") {
        throw new Error("External entities are not supported");
      } else if (xmlData[i] === "%") {
        throw new Error("Parameter entities are not supported");
      }
    }
    let entityValue = "";
    [i, entityValue] = this.readIdentifierVal(xmlData, i, "entity");
    if (this.options.enabled !== false && this.options.maxEntitySize != null && entityValue.length > this.options.maxEntitySize) {
      throw new Error(`Entity "${entityName}" size (${entityValue.length}) exceeds maximum allowed size (${this.options.maxEntitySize})`);
    }
    i--;
    return [entityName, entityValue, i];
  }
  readNotationExp(xmlData, i) {
    i = skipWhitespace(xmlData, i);
    const startIndex = i;
    while (i < xmlData.length && !/\s/.test(xmlData[i])) {
      i++;
    }
    let notationName = xmlData.substring(startIndex, i);
    !this.suppressValidationErr && validateEntityName2(notationName, { xmlVersion: this.xmlVersion });
    i = skipWhitespace(xmlData, i);
    const identifierType = xmlData.substring(i, i + 6).toUpperCase();
    if (!this.suppressValidationErr && identifierType !== "SYSTEM" && identifierType !== "PUBLIC") {
      throw new Error(`Expected SYSTEM or PUBLIC, found "${identifierType}"`);
    }
    i += identifierType.length;
    i = skipWhitespace(xmlData, i);
    let publicIdentifier = null;
    let systemIdentifier = null;
    if (identifierType === "PUBLIC") {
      [i, publicIdentifier] = this.readIdentifierVal(xmlData, i, "publicIdentifier");
      i = skipWhitespace(xmlData, i);
      if (xmlData[i] === '"' || xmlData[i] === "'") {
        [i, systemIdentifier] = this.readIdentifierVal(xmlData, i, "systemIdentifier");
      }
    } else if (identifierType === "SYSTEM") {
      [i, systemIdentifier] = this.readIdentifierVal(xmlData, i, "systemIdentifier");
      if (!this.suppressValidationErr && !systemIdentifier) {
        throw new Error("Missing mandatory system identifier for SYSTEM notation");
      }
    }
    return { notationName, publicIdentifier, systemIdentifier, index: --i };
  }
  readIdentifierVal(xmlData, i, type) {
    let identifierVal = "";
    const startChar = xmlData[i];
    if (startChar !== '"' && startChar !== "'") {
      throw new Error(`Expected quoted string, found "${startChar}"`);
    }
    i++;
    const startIndex = i;
    while (i < xmlData.length && xmlData[i] !== startChar) {
      i++;
    }
    identifierVal = xmlData.substring(startIndex, i);
    if (xmlData[i] !== startChar) {
      throw new Error(`Unterminated ${type} value`);
    }
    i++;
    return [i, identifierVal];
  }
  readElementExp(xmlData, i) {
    i = skipWhitespace(xmlData, i);
    const startIndex = i;
    while (i < xmlData.length && !/\s/.test(xmlData[i])) {
      i++;
    }
    let elementName = xmlData.substring(startIndex, i);
    if (!this.suppressValidationErr && !qName(elementName, { xmlVersion: this.xmlVersion })) {
      throw new Error(`Invalid element name: "${elementName}"`);
    }
    i = skipWhitespace(xmlData, i);
    let contentModel = "";
    if (xmlData[i] === "E" && hasSeq(xmlData, "MPTY", i))
      i += 4;
    else if (xmlData[i] === "A" && hasSeq(xmlData, "NY", i))
      i += 2;
    else if (xmlData[i] === "(") {
      i++;
      const startIndex = i;
      while (i < xmlData.length && xmlData[i] !== ")") {
        i++;
      }
      contentModel = xmlData.substring(startIndex, i);
      if (xmlData[i] !== ")") {
        throw new Error("Unterminated content model");
      }
    } else if (!this.suppressValidationErr) {
      throw new Error(`Invalid Element Expression, found "${xmlData[i]}"`);
    }
    return {
      elementName,
      contentModel: contentModel.trim(),
      index: i
    };
  }
  readAttlistExp(xmlData, i) {
    i = skipWhitespace(xmlData, i);
    let startIndex = i;
    while (i < xmlData.length && !/\s/.test(xmlData[i])) {
      i++;
    }
    let elementName = xmlData.substring(startIndex, i);
    validateEntityName2(elementName, { xmlVersion: this.xmlVersion });
    i = skipWhitespace(xmlData, i);
    startIndex = i;
    while (i < xmlData.length && !/\s/.test(xmlData[i])) {
      i++;
    }
    let attributeName = xmlData.substring(startIndex, i);
    if (!validateEntityName2(attributeName, { xmlVersion: this.xmlVersion })) {
      throw new Error(`Invalid attribute name: "${attributeName}"`);
    }
    i = skipWhitespace(xmlData, i);
    let attributeType = "";
    if (xmlData.substring(i, i + 8).toUpperCase() === "NOTATION") {
      attributeType = "NOTATION";
      i += 8;
      i = skipWhitespace(xmlData, i);
      if (xmlData[i] !== "(") {
        throw new Error(`Expected '(', found "${xmlData[i]}"`);
      }
      i++;
      let allowedNotations = [];
      while (i < xmlData.length && xmlData[i] !== ")") {
        const startIndex = i;
        while (i < xmlData.length && xmlData[i] !== "|" && xmlData[i] !== ")") {
          i++;
        }
        let notation = xmlData.substring(startIndex, i);
        notation = notation.trim();
        if (!validateEntityName2(notation, { xmlVersion: this.xmlVersion })) {
          throw new Error(`Invalid notation name: "${notation}"`);
        }
        allowedNotations.push(notation);
        if (xmlData[i] === "|") {
          i++;
          i = skipWhitespace(xmlData, i);
        }
      }
      if (xmlData[i] !== ")") {
        throw new Error("Unterminated list of notations");
      }
      i++;
      attributeType += " (" + allowedNotations.join("|") + ")";
    } else {
      const startIndex = i;
      while (i < xmlData.length && !/\s/.test(xmlData[i])) {
        i++;
      }
      attributeType += xmlData.substring(startIndex, i);
      const validTypes = ["CDATA", "ID", "IDREF", "IDREFS", "ENTITY", "ENTITIES", "NMTOKEN", "NMTOKENS"];
      if (!this.suppressValidationErr && !validTypes.includes(attributeType.toUpperCase())) {
        throw new Error(`Invalid attribute type: "${attributeType}"`);
      }
    }
    i = skipWhitespace(xmlData, i);
    let defaultValue = "";
    if (xmlData.substring(i, i + 8).toUpperCase() === "#REQUIRED") {
      defaultValue = "#REQUIRED";
      i += 8;
    } else if (xmlData.substring(i, i + 7).toUpperCase() === "#IMPLIED") {
      defaultValue = "#IMPLIED";
      i += 7;
    } else {
      [i, defaultValue] = this.readIdentifierVal(xmlData, i, "ATTLIST");
    }
    return {
      elementName,
      attributeName,
      attributeType,
      defaultValue,
      index: i
    };
  }
}
var skipWhitespace = (data, index) => {
  while (index < data.length && /\s/.test(data[index])) {
    index++;
  }
  return index;
};
function hasSeq(data, seq, i) {
  for (let j = 0;j < seq.length; j++) {
    if (seq[j] !== data[i + j + 1])
      return false;
  }
  return true;
}
function validateEntityName2(name, xmlVersion) {
  if (qName(name, { xmlVersion }))
    return name;
  else
    throw new Error(`Invalid entity name ${name}`);
}

// node_modules/anynum/digitTable.js
var SCRIPT_ZEROS = [
  48,
  1632,
  1776,
  2406,
  2534,
  2662,
  2790,
  2918,
  3046,
  3174,
  3302,
  3430,
  3558,
  3664,
  3792,
  3872,
  4160,
  4240,
  6112,
  6160,
  6470,
  6608,
  6784,
  6800,
  6992,
  7088,
  7232,
  7248,
  65296,
  120782,
  120792,
  120802,
  120812,
  120822,
  66720,
  68912,
  69734,
  69872,
  69942,
  70096,
  70384,
  70736,
  70864,
  71248,
  71360,
  71472,
  71904,
  72016,
  72688,
  72784,
  73040,
  73120,
  73552,
  92768,
  92864,
  93008,
  123200,
  123632,
  124144,
  125264,
  130032
];
var NOT_DIGIT = 255;
var HIGH_MAP = new Map;
var LOW_MAX = 65535;
var LOW_MIN = 1632;
var TABLE_OFFSET = LOW_MIN;
var TABLE_SIZE = LOW_MAX - LOW_MIN + 1;
var TABLE = new Uint8Array(TABLE_SIZE).fill(NOT_DIGIT);
for (const zero of SCRIPT_ZEROS) {
  for (let d = 0;d < 10; d++) {
    const cp = zero + d;
    if (cp <= LOW_MAX) {
      TABLE[cp - TABLE_OFFSET] = d;
    } else {
      HIGH_MAP.set(cp, d);
    }
  }
}

// node_modules/anynum/anynum.js
var CHAR_0 = 48;
var CHAR_9 = 57;
var CHAR_MINUS = 45;
var MINUS_SET = new Set([8722, 65293, 65123]);
function anynum(str) {
  if (typeof str !== "string")
    return str;
  const len = str.length;
  if (len === 0)
    return str;
  let firstHit = -1;
  for (let i = 0;i < len; i++) {
    const cc = str.charCodeAt(i);
    if (cc >= CHAR_0 && cc <= CHAR_9 || cc === CHAR_MINUS)
      continue;
    if (cc < TABLE_OFFSET) {
      if (MINUS_SET.has(cc)) {
        firstHit = i;
        break;
      }
      continue;
    }
    if (cc >= 55296 && cc <= 56319) {
      if (i + 1 < len) {
        const low = str.charCodeAt(i + 1);
        if (low >= 56320 && low <= 57343) {
          const cp = 65536 + (cc - 55296 << 10) + (low - 56320);
          if (HIGH_MAP.has(cp)) {
            firstHit = i;
            break;
          }
        }
      }
      continue;
    }
    if (TABLE[cc - TABLE_OFFSET] !== NOT_DIGIT || MINUS_SET.has(cc)) {
      firstHit = i;
      break;
    }
  }
  if (firstHit === -1)
    return str;
  const chars = [];
  if (firstHit > 0)
    chars.push(str.slice(0, firstHit));
  for (let i = firstHit;i < len; i++) {
    const cc = str.charCodeAt(i);
    if (cc >= CHAR_0 && cc <= CHAR_9 || cc === CHAR_MINUS) {
      chars.push(str[i]);
      continue;
    }
    if (cc < TABLE_OFFSET) {
      chars.push(MINUS_SET.has(cc) ? "-" : str[i]);
      continue;
    }
    if (cc >= 55296 && cc <= 56319) {
      if (i + 1 < len) {
        const low = str.charCodeAt(i + 1);
        if (low >= 56320 && low <= 57343) {
          const cp = 65536 + (cc - 55296 << 10) + (low - 56320);
          const d = HIGH_MAP.get(cp);
          if (d !== undefined) {
            chars.push(String.fromCharCode(d + 48));
            i++;
            continue;
          }
        }
      }
      chars.push(str[i]);
      continue;
    }
    if (MINUS_SET.has(cc)) {
      chars.push("-");
      continue;
    }
    const d = TABLE[cc - TABLE_OFFSET];
    chars.push(d !== NOT_DIGIT ? String.fromCharCode(d + 48) : str[i]);
  }
  return chars.join("");
}
var anynum_default = anynum;

// node_modules/strnum/strnum.js
var hexRegex = /^[-+]?0x[a-fA-F0-9]+$/;
var binRegex = /^0b[01]+$/;
var octRegex = /^0o[0-7]+$/;
var numRegex = /^([\-\+])?(0*)([0-9]*(\.[0-9]*)?)$/;
var consider = {
  hex: true,
  binary: false,
  octal: false,
  leadingZeros: true,
  decimalPoint: ".",
  eNotation: true,
  infinity: "original",
  unicode: false
};
function toNumber(str, options = {}) {
  options = Object.assign({}, consider, options);
  if (!str || typeof str !== "string")
    return str;
  let trimmedStr = str.trim();
  if (trimmedStr.length === 0)
    return str;
  else if (options.skipLike !== undefined && options.skipLike.test(trimmedStr))
    return str;
  else if (trimmedStr === "0")
    return 0;
  if (options.unicode) {
    trimmedStr = anynum_default(trimmedStr);
    if (trimmedStr === "0")
      return 0;
  }
  if (options.hex && hexRegex.test(trimmedStr)) {
    return parse_int(trimmedStr, 16);
  } else if (options.binary && binRegex.test(trimmedStr)) {
    return parse_int(trimmedStr, 2);
  } else if (options.octal && octRegex.test(trimmedStr)) {
    return parse_int(trimmedStr, 8);
  } else if (!isFinite(trimmedStr)) {
    const num = Number(trimmedStr);
    if (Number.isNaN(num))
      return str;
    return handleInfinity(str, num, options);
  } else if (trimmedStr.includes("e") || trimmedStr.includes("E")) {
    return resolveEnotation(str, trimmedStr, options);
  } else {
    const match = numRegex.exec(trimmedStr);
    if (match) {
      const sign = match[1] || "";
      const leadingZeros = match[2];
      let numTrimmedByZeros = trimZeros(match[3]);
      const decimalAdjacentToLeadingZeros = sign ? trimmedStr[leadingZeros.length + 1] === "." : trimmedStr[leadingZeros.length] === ".";
      if (!options.leadingZeros && (leadingZeros.length > 1 || leadingZeros.length === 1 && !decimalAdjacentToLeadingZeros)) {
        return str;
      } else {
        const num = Number(trimmedStr);
        const parsedStr = String(num);
        if (num === 0)
          return num;
        if (parsedStr.search(/[eE]/) !== -1) {
          if (options.eNotation)
            return num;
          else
            return str;
        } else if (trimmedStr.indexOf(".") !== -1) {
          if (parsedStr === "0")
            return num;
          else if (parsedStr === numTrimmedByZeros)
            return num;
          else if (parsedStr === `${sign}${numTrimmedByZeros}`)
            return num;
          else
            return str;
        }
        let n = leadingZeros ? numTrimmedByZeros : trimmedStr;
        if (leadingZeros) {
          return n === parsedStr || sign + n === parsedStr ? num : str;
        } else {
          return n === parsedStr || n === sign + parsedStr ? num : str;
        }
      }
    } else {
      return str;
    }
  }
}
var eNotationRegx = /^([-+])?(0*)(\d*(\.\d*)?[eE][-\+]?\d+)$/;
function resolveEnotation(str, trimmedStr, options) {
  if (!options.eNotation)
    return str;
  const notation = trimmedStr.match(eNotationRegx);
  if (notation) {
    let sign = notation[1] || "";
    const eChar = notation[3].indexOf("e") === -1 ? "E" : "e";
    const leadingZeros = notation[2];
    const eAdjacentToLeadingZeros = sign ? trimmedStr[leadingZeros.length + 1] === eChar : trimmedStr[leadingZeros.length] === eChar;
    if (leadingZeros.length > 1 && eAdjacentToLeadingZeros)
      return str;
    else if (leadingZeros.length === 1 && (notation[3].startsWith(`.${eChar}`) || notation[3][0] === eChar)) {
      return Number(trimmedStr);
    } else if (leadingZeros.length > 0) {
      if (options.leadingZeros && !eAdjacentToLeadingZeros) {
        return Number(trimmedStr);
      } else
        return str;
    } else {
      return Number(trimmedStr);
    }
  } else {
    return str;
  }
}
function trimZeros(numStr) {
  if (numStr && numStr.indexOf(".") !== -1) {
    let end = numStr.length;
    while (end > 0 && numStr.charCodeAt(end - 1) === 48)
      end--;
    numStr = numStr.slice(0, end);
    if (numStr === ".")
      numStr = "0";
    else if (numStr[0] === ".")
      numStr = "0" + numStr;
    else if (numStr[numStr.length - 1] === ".")
      numStr = numStr.substring(0, numStr.length - 1);
    return numStr;
  }
  return numStr;
}
function parse_int(numStr, base) {
  const str = numStr.trim();
  if (base === 2 || base === 8)
    numStr = str.substring(2);
  if (parseInt)
    return parseInt(numStr, base);
  else if (Number.parseInt)
    return Number.parseInt(numStr, base);
  else if (window && window.parseInt)
    return window.parseInt(numStr, base);
  else
    throw new Error("parseInt, Number.parseInt, window.parseInt are not supported");
}
function handleInfinity(str, num, options) {
  const isPositive = num === Infinity;
  switch (options.infinity.toLowerCase()) {
    case "null":
      return null;
    case "infinity":
      return num;
    case "string":
      return isPositive ? "Infinity" : "-Infinity";
    case "original":
    default:
      return str;
  }
}

// node_modules/fast-xml-parser/src/ignoreAttributes.js
function getIgnoreAttributesFn(ignoreAttributes) {
  if (typeof ignoreAttributes === "function") {
    return ignoreAttributes;
  }
  if (Array.isArray(ignoreAttributes)) {
    return (attrName) => {
      for (const pattern of ignoreAttributes) {
        if (typeof pattern === "string" && attrName === pattern) {
          return true;
        }
        if (pattern instanceof RegExp && pattern.test(attrName)) {
          return true;
        }
      }
    };
  }
  return () => false;
}

// node_modules/path-expression-matcher/src/Expression.js
class Expression {
  constructor(pattern, options = {}, data) {
    this.pattern = pattern;
    this.separator = options.separator || ".";
    this.segments = this._parse(pattern);
    this.data = data;
    this._hasDeepWildcard = this.segments.some((seg) => seg.type === "deep-wildcard");
    this._hasAttributeCondition = this.segments.some((seg) => seg.attrName !== undefined);
    this._hasPositionSelector = this.segments.some((seg) => seg.position !== undefined);
  }
  _parse(pattern) {
    const segments = [];
    let i = 0;
    let currentPart = "";
    while (i < pattern.length) {
      if (pattern[i] === this.separator) {
        if (i + 1 < pattern.length && pattern[i + 1] === this.separator) {
          if (currentPart.trim()) {
            segments.push(this._parseSegment(currentPart.trim()));
            currentPart = "";
          }
          segments.push({ type: "deep-wildcard" });
          i += 2;
        } else {
          if (currentPart.trim()) {
            segments.push(this._parseSegment(currentPart.trim()));
          }
          currentPart = "";
          i++;
        }
      } else {
        currentPart += pattern[i];
        i++;
      }
    }
    if (currentPart.trim()) {
      segments.push(this._parseSegment(currentPart.trim()));
    }
    return segments;
  }
  _parseSegment(part) {
    const segment = { type: "tag" };
    let bracketContent = null;
    let withoutBrackets = part;
    const bracketMatch = part.match(/^([^\[]+)(\[[^\]]*\])(.*)$/);
    if (bracketMatch) {
      withoutBrackets = bracketMatch[1] + bracketMatch[3];
      if (bracketMatch[2]) {
        const content = bracketMatch[2].slice(1, -1);
        if (content) {
          bracketContent = content;
        }
      }
    }
    let namespace = undefined;
    let tagAndPosition = withoutBrackets;
    if (withoutBrackets.includes("::")) {
      const nsIndex = withoutBrackets.indexOf("::");
      namespace = withoutBrackets.substring(0, nsIndex).trim();
      tagAndPosition = withoutBrackets.substring(nsIndex + 2).trim();
      if (!namespace) {
        throw new Error(`Invalid namespace in pattern: ${part}`);
      }
    }
    let tag = undefined;
    let positionMatch = null;
    if (tagAndPosition.includes(":")) {
      const colonIndex = tagAndPosition.lastIndexOf(":");
      const tagPart = tagAndPosition.substring(0, colonIndex).trim();
      const posPart = tagAndPosition.substring(colonIndex + 1).trim();
      const isPositionKeyword = ["first", "last", "odd", "even"].includes(posPart) || /^nth\(\d+\)$/.test(posPart);
      if (isPositionKeyword) {
        tag = tagPart;
        positionMatch = posPart;
      } else {
        tag = tagAndPosition;
      }
    } else {
      tag = tagAndPosition;
    }
    if (!tag) {
      throw new Error(`Invalid segment pattern: ${part}`);
    }
    segment.tag = tag;
    if (namespace) {
      segment.namespace = namespace;
    }
    if (bracketContent) {
      if (bracketContent.includes("=")) {
        const eqIndex = bracketContent.indexOf("=");
        segment.attrName = bracketContent.substring(0, eqIndex).trim();
        segment.attrValue = bracketContent.substring(eqIndex + 1).trim();
      } else {
        segment.attrName = bracketContent.trim();
      }
    }
    if (positionMatch) {
      const nthMatch = positionMatch.match(/^nth\((\d+)\)$/);
      if (nthMatch) {
        segment.position = "nth";
        segment.positionValue = parseInt(nthMatch[1], 10);
      } else {
        segment.position = positionMatch;
      }
    }
    return segment;
  }
  get length() {
    return this.segments.length;
  }
  hasDeepWildcard() {
    return this._hasDeepWildcard;
  }
  hasAttributeCondition() {
    return this._hasAttributeCondition;
  }
  hasPositionSelector() {
    return this._hasPositionSelector;
  }
  toString() {
    return this.pattern;
  }
}

// node_modules/path-expression-matcher/src/ExpressionSet.js
class ExpressionSet {
  constructor() {
    this._byDepthAndTag = new Map;
    this._wildcardByDepth = new Map;
    this._deepWildcards = [];
    this._deepByTerminalTag = new Map;
    this._patterns = new Set;
    this._sealed = false;
  }
  add(expression) {
    if (this._sealed) {
      throw new TypeError("ExpressionSet is sealed. Create a new ExpressionSet to add more expressions.");
    }
    if (this._patterns.has(expression.pattern))
      return this;
    this._patterns.add(expression.pattern);
    if (expression.hasDeepWildcard()) {
      const lastSeg = expression.segments[expression.segments.length - 1];
      if (lastSeg && lastSeg.type !== "deep-wildcard" && lastSeg.tag !== "*") {
        const tag = lastSeg.tag;
        if (!this._deepByTerminalTag.has(tag))
          this._deepByTerminalTag.set(tag, []);
        this._deepByTerminalTag.get(tag).push(expression);
      } else {
        this._deepWildcards.push(expression);
      }
      return this;
    }
    const depth = expression.length;
    const lastSeg = expression.segments[expression.segments.length - 1];
    const tag = lastSeg?.tag;
    if (!tag || tag === "*") {
      if (!this._wildcardByDepth.has(depth))
        this._wildcardByDepth.set(depth, []);
      this._wildcardByDepth.get(depth).push(expression);
    } else {
      const key = `${depth}:${tag}`;
      if (!this._byDepthAndTag.has(key))
        this._byDepthAndTag.set(key, []);
      this._byDepthAndTag.get(key).push(expression);
    }
    return this;
  }
  addAll(expressions) {
    for (const expr of expressions)
      this.add(expr);
    return this;
  }
  has(expression) {
    return this._patterns.has(expression.pattern);
  }
  get size() {
    return this._patterns.size;
  }
  seal() {
    this._sealed = true;
    return this;
  }
  get isSealed() {
    return this._sealed;
  }
  matchesAny(matcher) {
    return this.findMatch(matcher) !== null;
  }
  findMatch(matcher) {
    const depth = matcher.getDepth();
    const tag = matcher.getCurrentTag();
    const exactKey = `${depth}:${tag}`;
    const exactBucket = this._byDepthAndTag.get(exactKey);
    if (exactBucket) {
      for (let i = 0;i < exactBucket.length; i++) {
        if (matcher.matches(exactBucket[i]))
          return exactBucket[i];
      }
    }
    const wildcardBucket = this._wildcardByDepth.get(depth);
    if (wildcardBucket) {
      for (let i = 0;i < wildcardBucket.length; i++) {
        if (matcher.matches(wildcardBucket[i]))
          return wildcardBucket[i];
      }
    }
    const deepBucket = this._deepByTerminalTag.get(tag);
    if (deepBucket) {
      for (let i = 0;i < deepBucket.length; i++) {
        if (matcher.matches(deepBucket[i]))
          return deepBucket[i];
      }
    }
    for (let i = 0;i < this._deepWildcards.length; i++) {
      if (matcher.matches(this._deepWildcards[i]))
        return this._deepWildcards[i];
    }
    return null;
  }
}

// node_modules/path-expression-matcher/src/Matcher.js
class MatcherView {
  constructor(matcher) {
    this._matcher = matcher;
  }
  get separator() {
    return this._matcher.separator;
  }
  getCurrentTag() {
    const path = this._matcher.path;
    return path.length > 0 ? path[path.length - 1].tag : undefined;
  }
  getCurrentNamespace() {
    const path = this._matcher.path;
    return path.length > 0 ? path[path.length - 1].namespace : undefined;
  }
  getAttrValue(attrName) {
    const path = this._matcher.path;
    if (path.length === 0)
      return;
    return path[path.length - 1].values?.[attrName];
  }
  hasAttr(attrName) {
    const path = this._matcher.path;
    if (path.length === 0)
      return false;
    const current = path[path.length - 1];
    return current.values !== undefined && attrName in current.values;
  }
  getAnyParentAttr(attrName) {
    return this._matcher.getAnyParentAttr(attrName);
  }
  hasAnyParentAttr(attrName) {
    return this._matcher.hasAnyParentAttr(attrName);
  }
  getPosition() {
    const path = this._matcher.path;
    if (path.length === 0)
      return -1;
    return path[path.length - 1].position ?? 0;
  }
  getCounter() {
    const path = this._matcher.path;
    if (path.length === 0)
      return -1;
    return path[path.length - 1].counter ?? 0;
  }
  getIndex() {
    return this.getPosition();
  }
  getDepth() {
    return this._matcher.path.length;
  }
  toString(separator, includeNamespace = true) {
    return this._matcher.toString(separator, includeNamespace);
  }
  toArray() {
    return this._matcher.path.map((n) => n.tag);
  }
  matches(expression) {
    return this._matcher.matches(expression);
  }
  matchesAny(exprSet) {
    return exprSet.matchesAny(this._matcher);
  }
}

class Matcher {
  constructor(options = {}) {
    this.separator = options.separator || ".";
    this.path = [];
    this.siblingStacks = [];
    this._pathStringCache = null;
    this._view = new MatcherView(this);
    this._keptAttrs = [];
  }
  push(tagName, attrValues = null, namespace = null, options = null) {
    this._pathStringCache = null;
    if (this.path.length > 0) {
      this.path[this.path.length - 1].values = undefined;
    }
    const currentLevel = this.path.length;
    let level = this.siblingStacks[currentLevel];
    if (!level) {
      level = { counts: new Map, total: 0 };
      this.siblingStacks[currentLevel] = level;
    }
    const siblingKey = namespace ? `${namespace}:${tagName}` : tagName;
    const counter = level.counts.get(siblingKey) || 0;
    const position = level.total;
    level.counts.set(siblingKey, counter + 1);
    level.total++;
    const node = {
      tag: tagName,
      position,
      counter
    };
    if (namespace !== null && namespace !== undefined) {
      node.namespace = namespace;
    }
    if (attrValues !== null && attrValues !== undefined) {
      node.values = attrValues;
    }
    this.path.push(node);
    const depth = this.path.length;
    const keep = options !== null ? options.keep : null;
    if (keep !== null && keep !== undefined && keep.length > 0 && attrValues) {
      for (let i = 0;i < keep.length; i++) {
        const name = keep[i];
        if (attrValues[name] !== undefined) {
          this._keptAttrs.push({ depth, name, value: attrValues[name] });
        }
      }
    }
  }
  pop() {
    if (this.path.length === 0)
      return;
    this._pathStringCache = null;
    const node = this.path.pop();
    if (this.siblingStacks.length > this.path.length + 1) {
      this.siblingStacks.length = this.path.length + 1;
    }
    const poppedDepth = this.path.length + 1;
    while (this._keptAttrs.length > 0 && this._keptAttrs[this._keptAttrs.length - 1].depth >= poppedDepth) {
      this._keptAttrs.pop();
    }
    return node;
  }
  updateCurrent(attrValues) {
    if (this.path.length > 0) {
      const current = this.path[this.path.length - 1];
      if (attrValues !== null && attrValues !== undefined) {
        current.values = attrValues;
      }
    }
  }
  getCurrentTag() {
    return this.path.length > 0 ? this.path[this.path.length - 1].tag : undefined;
  }
  getCurrentNamespace() {
    return this.path.length > 0 ? this.path[this.path.length - 1].namespace : undefined;
  }
  getAttrValue(attrName) {
    if (this.path.length === 0)
      return;
    return this.path[this.path.length - 1].values?.[attrName];
  }
  hasAttr(attrName) {
    if (this.path.length === 0)
      return false;
    const current = this.path[this.path.length - 1];
    return current.values !== undefined && attrName in current.values;
  }
  getAnyParentAttr(attrName) {
    const kept = this._keptAttrs;
    for (let i = kept.length - 1;i >= 0; i--) {
      if (kept[i].name === attrName)
        return kept[i].value;
    }
    return;
  }
  hasAnyParentAttr(attrName) {
    const kept = this._keptAttrs;
    for (let i = kept.length - 1;i >= 0; i--) {
      if (kept[i].name === attrName)
        return true;
    }
    return false;
  }
  getPosition() {
    if (this.path.length === 0)
      return -1;
    return this.path[this.path.length - 1].position ?? 0;
  }
  getCounter() {
    if (this.path.length === 0)
      return -1;
    return this.path[this.path.length - 1].counter ?? 0;
  }
  getIndex() {
    return this.getPosition();
  }
  getDepth() {
    return this.path.length;
  }
  toString(separator, includeNamespace = true) {
    const sep = separator || this.separator;
    const isDefault = sep === this.separator && includeNamespace === true;
    if (isDefault) {
      if (this._pathStringCache !== null) {
        return this._pathStringCache;
      }
      const result = this.path.map((n) => n.namespace ? `${n.namespace}:${n.tag}` : n.tag).join(sep);
      this._pathStringCache = result;
      return result;
    }
    return this.path.map((n) => includeNamespace && n.namespace ? `${n.namespace}:${n.tag}` : n.tag).join(sep);
  }
  toArray() {
    return this.path.map((n) => n.tag);
  }
  reset() {
    this._pathStringCache = null;
    this.path = [];
    this.siblingStacks = [];
    this._keptAttrs = [];
  }
  matches(expression) {
    const segments = expression.segments;
    if (segments.length === 0) {
      return false;
    }
    if (expression.hasDeepWildcard()) {
      return this._matchWithDeepWildcard(segments);
    }
    return this._matchSimple(segments);
  }
  _matchSimple(segments) {
    if (this.path.length !== segments.length) {
      return false;
    }
    for (let i = 0;i < segments.length; i++) {
      if (!this._matchSegment(segments[i], this.path[i], i === this.path.length - 1)) {
        return false;
      }
    }
    return true;
  }
  _matchWithDeepWildcard(segments) {
    let pathIdx = this.path.length - 1;
    let segIdx = segments.length - 1;
    while (segIdx >= 0 && pathIdx >= 0) {
      const segment = segments[segIdx];
      if (segment.type === "deep-wildcard") {
        segIdx--;
        if (segIdx < 0) {
          return true;
        }
        const nextSeg = segments[segIdx];
        let found = false;
        for (let i = pathIdx;i >= 0; i--) {
          if (this._matchSegment(nextSeg, this.path[i], i === this.path.length - 1)) {
            pathIdx = i - 1;
            segIdx--;
            found = true;
            break;
          }
        }
        if (!found) {
          return false;
        }
      } else {
        if (!this._matchSegment(segment, this.path[pathIdx], pathIdx === this.path.length - 1)) {
          return false;
        }
        pathIdx--;
        segIdx--;
      }
    }
    return segIdx < 0;
  }
  _matchSegment(segment, node, isCurrentNode) {
    if (segment.tag !== "*" && segment.tag !== node.tag) {
      return false;
    }
    if (segment.namespace !== undefined) {
      if (segment.namespace !== "*" && segment.namespace !== node.namespace) {
        return false;
      }
    }
    if (segment.attrName !== undefined) {
      if (!isCurrentNode) {
        return false;
      }
      if (!node.values || !(segment.attrName in node.values)) {
        return false;
      }
      if (segment.attrValue !== undefined) {
        if (String(node.values[segment.attrName]) !== String(segment.attrValue)) {
          return false;
        }
      }
    }
    if (segment.position !== undefined) {
      if (!isCurrentNode) {
        return false;
      }
      const counter = node.counter ?? 0;
      if (segment.position === "first" && counter !== 0) {
        return false;
      } else if (segment.position === "odd" && counter % 2 !== 1) {
        return false;
      } else if (segment.position === "even" && counter % 2 !== 0) {
        return false;
      } else if (segment.position === "nth" && counter !== segment.positionValue) {
        return false;
      }
    }
    return true;
  }
  matchesAny(exprSet) {
    return exprSet.matchesAny(this);
  }
  snapshot() {
    return {
      path: this.path.map((node) => ({ ...node })),
      siblingStacks: this.siblingStacks.map((level) => level ? { counts: new Map(level.counts), total: level.total } : level),
      keptAttrs: this._keptAttrs.map((entry) => ({ ...entry }))
    };
  }
  restore(snapshot) {
    this._pathStringCache = null;
    this.path = snapshot.path.map((node) => ({ ...node }));
    this.siblingStacks = snapshot.siblingStacks.map((level) => level ? { counts: new Map(level.counts), total: level.total } : level);
    this._keptAttrs = (snapshot.keptAttrs || []).map((entry) => ({ ...entry }));
  }
  readOnly() {
    return this._view;
  }
}

// node_modules/is-unsafe/src/contexts/html.js
var HTML_PATTERNS = [
  {
    id: "html-script-open",
    description: "<script opening tag",
    pattern: /<script[\s>/]/i
  },
  {
    id: "html-script-close",
    description: "</script closing tag",
    pattern: /<\/script[\s>]/i
  },
  {
    id: "html-javascript-protocol",
    description: "javascript: URI scheme (with optional whitespace/encoding)",
    pattern: /j[\t\n\r ]*a[\t\n\r ]*v[\t\n\r ]*a[\t\n\r ]*s[\t\n\r ]*c[\t\n\r ]*r[\t\n\r ]*i[\t\n\r ]*p[\t\n\r ]*t[\t\n\r ]*:/i
  },
  {
    id: "html-vbscript-protocol",
    description: "vbscript: URI scheme",
    pattern: /vbscript[\t\n\r ]*:/i
  },
  {
    id: "html-data-html",
    description: "data:text/html URI — can execute scripts in browsers",
    pattern: /data[\t\n\r ]*:[\t\n\r ]*text\/html/i
  },
  {
    id: "html-data-xhtml",
    description: "data:application/xhtml+xml URI",
    pattern: /data[\t\n\r ]*:[\t\n\r ]*application\/xhtml/i
  },
  {
    id: "html-data-svg",
    description: "data:image/svg+xml URI — can execute scripts",
    pattern: /data[\t\n\r ]*:[\t\n\r ]*image\/svg\+xml/i
  },
  {
    id: "html-inline-event-handler",
    description: "Inline event handler attributes: onclick=, onerror=, onload=, etc.",
    pattern: /\bon\w{1,30}\s*=/i
  },
  {
    id: "html-entity-obfuscated-script",
    description: "HTML-entity-encoded <script (e.g. &#x3C;script or &lt;script)",
    pattern: /(?:&#x0*3[Cc];?|&#0*60;?|&lt;)\s*script/i
  },
  {
    id: "html-entity-obfuscated-javascript",
    description: 'HTML-entity-encoded javascript: (partial — catches common &#106; or &#x6a; for "j")',
    pattern: /(?:&#x0*6[Aa];?|&#0*106;?)\s*(?:&#x0*61;?|a)[\s\S]{0,80}script\s*:/i
  },
  {
    id: "html-style-expression",
    description: "CSS expression() — IE-era code execution in style attributes",
    pattern: /style[\s\S]{0,20}expression\s*\(/i
  },
  {
    id: "html-object-embed",
    description: "<object or <embed tags that can load active content",
    pattern: /<(?:object|embed)[\s>/]/i
  },
  {
    id: "html-base-tag",
    description: "<base href= — can hijack all relative URLs on a page",
    pattern: /<base[\s>]/i
  },
  {
    id: "html-meta-refresh",
    description: '<meta http-equiv="refresh" — can redirect users',
    pattern: /<meta[\s\S]{0,40}http-equiv[\s\S]{0,20}refresh/i
  },
  {
    id: "html-srcdoc",
    description: "srcdoc= attribute on iframes — embeds HTML that can run scripts",
    pattern: /srcdoc\s*=/i
  },
  {
    id: "html-iframe",
    description: "<iframe tag",
    pattern: /<iframe[\s>/]/i
  },
  {
    id: "html-form",
    description: "<form tag — can be used for phishing / credential harvesting injection",
    pattern: /<form[\s>/]/i
  }
];
var html_default = HTML_PATTERNS;
// node_modules/is-unsafe/src/contexts/xml.js
var XML_PATTERNS = [
  {
    id: "xml-cdata-injection",
    description: "CDATA section injection: <![CDATA[ breaks out of text node context",
    pattern: /<!\[CDATA\[/i
  },
  {
    id: "xml-cdata-close",
    description: "CDATA close sequence: ]]> can terminate an enclosing CDATA section",
    pattern: /\]\]>/
  },
  {
    id: "xml-processing-instruction",
    description: "XML processing instruction: <?xml-stylesheet or <?php etc.",
    pattern: /<\?(?:xml[\- ]|php|asp)/i
  },
  {
    id: "xml-doctype-injection",
    description: "DOCTYPE declaration embedded in content — can define entities",
    pattern: /<!DOCTYPE(?:[\s[]|$)/i
  },
  {
    id: "xml-entity-system",
    description: "SYSTEM keyword — used in external entity declarations (XXE)",
    pattern: /\bSYSTEM\s+["']/i
  },
  {
    id: "xml-entity-public",
    description: "PUBLIC keyword — used in external entity declarations (XXE)",
    pattern: /\bPUBLIC\s+["']/i
  },
  {
    id: "xml-entity-declaration",
    description: "<!ENTITY declaration — defines entities, potential XXE or entity expansion",
    pattern: /<!ENTITY[\s%]/i
  },
  {
    id: "xml-billion-laughs",
    description: "Entity reference chaining / billion laughs: repeated &eX; style references",
    pattern: /(?:&\w{1,20};){3,}/
  },
  {
    id: "xml-namespace-confusion",
    description: "xmlns: attribute injection — can redefine namespaces to confuse parsers",
    pattern: /\bxmlns(?::\w{1,40})?\s*=/i
  },
  {
    id: "xml-comment-injection",
    description: "<!-- comment injection — can hide content from some parsers",
    pattern: /<!--/
  },
  {
    id: "xml-comment-close",
    description: "--> closes an enclosing XML comment",
    pattern: /-->/
  },
  {
    id: "xml-pi-close",
    description: "?> closes an enclosing processing instruction",
    pattern: /\?>/
  }
];
var xml_default = XML_PATTERNS;
// node_modules/is-unsafe/src/contexts/svg.js
var SVG_PATTERNS = [
  {
    id: "svg-script-element",
    description: "<script element inside SVG executes JavaScript",
    pattern: /<script[\s>/]/i
  },
  {
    id: "svg-xlink-href-javascript",
    description: "xlink:href with javascript: — classic SVG XSS via <a> or <use>",
    pattern: /xlink\s*:\s*href\s*=\s*["']?\s*javascript\s*:/i
  },
  {
    id: "svg-href-javascript",
    description: "href= with javascript: in SVG context (<a>, <animate>, etc.)",
    pattern: /href\s*=\s*["']?\s*javascript\s*:/i
  },
  {
    id: "svg-foreignobject",
    description: "<foreignObject embeds HTML inside SVG — can execute scripts",
    pattern: /<foreignObject[\s>/]/i
  },
  {
    id: "svg-use-external",
    description: "<use xlink:href or href pointing to external resource (non-fragment URL)",
    pattern: /<use[\s\S]{0,60}(?:xlink\s*:\s*)?href\s*=\s*(?:["'][^#]|[^"'#\s>])/i
  },
  {
    id: "svg-animate-href",
    description: '<animate attributeName="href" — can dynamically change href to javascript:',
    pattern: /<animate[\s\S]{0,80}attributeName\s*=\s*["'][\s]*href["']/i
  },
  {
    id: "svg-animate-xlinkhref",
    description: '<animate attributeName="xlink:href"',
    pattern: /<animate[\s\S]{0,80}attributeName\s*=\s*["'][\s]*xlink\s*:\s*href["']/i
  },
  {
    id: "svg-set-javascript",
    description: '<set to="javascript:..." — sets an attribute to a javascript: URI',
    pattern: /<set[\s\S]{0,80}to\s*=\s*["']?\s*javascript\s*:/i
  },
  {
    id: "svg-event-handler",
    description: "SVG-specific event handler attributes: onload=, onerror=, onactivate=, etc.",
    pattern: /\bon(?:load|error|activate|begin|end|repeat|focus|blur|click|mouse\w{1,20}|key\w{1,20})\s*=/i
  },
  {
    id: "svg-handler-generic",
    description: "Generic on* handler catch-all for SVG attributes",
    pattern: /\bon\w{1,30}\s*=/i
  },
  {
    id: "svg-filter-feimage",
    description: "<feImage href= — filter primitive that can load external resources",
    pattern: /<feImage[\s\S]{0,80}(?:xlink\s*:\s*)?href\s*=/i
  },
  {
    id: "svg-image-external",
    description: "<image xlink:href with http/https or javascript protocol",
    pattern: /<image[\s\S]{0,80}(?:xlink\s*:\s*)?href\s*=\s*["']?\s*(?:https?|javascript)\s*:/i
  },
  {
    id: "svg-style-javascript",
    description: "style= attribute containing javascript: (e.g. background:url(javascript:...))",
    pattern: /style\s*=[\s\S]{0,60}javascript\s*:/i
  }
];
var svg_default = SVG_PATTERNS;

// node_modules/is-unsafe/src/contexts/sql.js
var SQL_PATTERNS = [
  {
    id: "sql-block-comment-open",
    description: "SQL block comment open: /* ... */ — unusual in legitimate user text",
    pattern: /\/\*/
  },
  {
    id: "sql-union-select",
    description: "UNION SELECT — most common SQL injection aggregation attack",
    pattern: /\bUNION\s{1,20}(?:ALL\s{1,20})?SELECT\b/i
  },
  {
    id: "sql-drop-table",
    description: "DROP TABLE — destructive DDL injection",
    pattern: /\bDROP\s{1,20}TABLE\b/i
  },
  {
    id: "sql-drop-database",
    description: "DROP DATABASE — destructive DDL injection",
    pattern: /\bDROP\s{1,20}DATABASE\b/i
  },
  {
    id: "sql-insert-into",
    description: "INSERT INTO — data injection",
    pattern: /\bINSERT\s{1,20}INTO\b/i
  },
  {
    id: "sql-delete-from",
    description: "DELETE FROM — data deletion injection",
    pattern: /\bDELETE\s{1,20}FROM\b/i
  },
  {
    id: "sql-update-set",
    description: "UPDATE ... SET — data modification injection",
    pattern: /\bUPDATE\b[\s\S]{1,60}\bSET\b/i
  },
  {
    id: "sql-exec-xp",
    description: "EXEC xp_ — MSSQL extended stored procedure execution",
    pattern: /\bEXEC(?:UTE)?\s{1,20}xp_/i
  },
  {
    id: "sql-tautology-string",
    description: `Classic string tautology: ' OR '1'='1 or " OR "1"="1"`,
    pattern: /'\s{0,10}OR\s{0,10}'[^']{0,20}'\s*=\s*'[^']{0,20}/i
  },
  {
    id: "sql-tautology-numeric",
    description: "Numeric tautology: OR 1=1",
    pattern: /\bOR\s{1,10}1\s*=\s*1\b/i
  },
  {
    id: "sql-always-true-zero",
    description: "Numeric tautology: OR 0=0",
    pattern: /\bOR\s{1,10}0\s*=\s*0\b/i
  },
  {
    id: "sql-sleep-benchmark",
    description: "Time-based blind injection: SLEEP() or BENCHMARK()",
    pattern: /\b(?:SLEEP|BENCHMARK)\s*\(/i
  },
  {
    id: "sql-waitfor-delay",
    description: "MSSQL time-based blind injection: WAITFOR DELAY",
    pattern: /\bWAITFOR\s{1,20}DELAY\b/i
  },
  {
    id: "sql-char-function",
    description: "CHAR() function — used to obfuscate injected strings",
    pattern: /\bCHAR\s*\(\s*\d{1,3}/i
  },
  {
    id: "sql-information-schema",
    description: "INFORMATION_SCHEMA — reconnaissance query for table/column enumeration",
    pattern: /\bINFORMATION_SCHEMA\b/i
  }
];
var sql_default = SQL_PATTERNS;

// node_modules/is-unsafe/src/contexts/shell.js
var SHELL_PATTERNS = [
  {
    id: "shell-path-traversal-unix",
    description: "Unix path traversal: ../  — climbing the directory tree",
    pattern: /\.\.\//
  },
  {
    id: "shell-path-traversal-windows",
    description: "Windows path traversal: ..\\ — climbing the directory tree",
    pattern: /\.\.\\/
  },
  {
    id: "shell-path-traversal-encoded",
    description: "URL-encoded path traversal: %2e%2e or %2f variants",
    pattern: /%2e%2e|%2f\.\.|\.\.%2f/i
  },
  {
    id: "shell-null-byte",
    description: "Null byte injection: \\x00 or %00 — truncates strings in C-backed functions",
    pattern: /\x00|%00/
  },
  {
    id: "shell-semicolon",
    description: "Semicolon command separator: cmd1; cmd2",
    pattern: /;/
  },
  {
    id: "shell-pipe",
    description: "Pipe operator: cmd1 | cmd2",
    pattern: /\|/
  },
  {
    id: "shell-and-operator",
    description: "AND operator: cmd1 && cmd2",
    pattern: /&&/
  },
  {
    id: "shell-or-operator",
    description: "OR operator: cmd1 || cmd2",
    pattern: /\|\|/
  },
  {
    id: "shell-backtick",
    description: "Backtick command substitution: `cmd`",
    pattern: /`/
  },
  {
    id: "shell-dollar-paren",
    description: "Dollar-paren command substitution: $(cmd)",
    pattern: /\$\(/
  },
  {
    id: "shell-dollar-brace",
    description: "Dollar-brace variable expansion: ${var} — can be abused for injection",
    pattern: /\$\{/
  },
  {
    id: "shell-redirect-out",
    description: "Output redirection: cmd > file or cmd >> file",
    pattern: />{1,2}/
  },
  {
    id: "shell-redirect-in",
    description: "Input redirection: cmd < file",
    pattern: /</
  },
  {
    id: "shell-newline-injection",
    description: "Newline injection: \\n or \\r — can inject new shell commands",
    pattern: /[\n\r]/
  },
  {
    id: "shell-glob-star",
    description: "Glob expansion: * or ? — can expand to unintended files",
    pattern: /[/\\][*?]/
  },
  {
    id: "shell-absolute-root",
    description: "Absolute root path injection: string starting with / or \\ (Windows UNC)",
    pattern: /^(?:\/|\\\\)/
  },
  {
    id: "shell-windows-drive",
    description: "Windows drive letter path injection: C:\\ or D:/",
    pattern: /^[a-zA-Z]:[/\\]/
  },
  {
    id: "shell-curl-wget",
    description: "curl/wget with URL or flags — can exfiltrate data or download payloads",
    pattern: /\b(?:curl|wget)\s+(?:https?:\/\/|ftp:\/\/|-)/i
  }
];
var shell_default = SHELL_PATTERNS;

// node_modules/is-unsafe/src/contexts/redos.js
var REDOS_PATTERNS = [
  {
    id: "redos-nested-quantifier-plus",
    description: "Nested + quantifier inside a group with outer quantifier: (a+)+, (.+b)*, etc.",
    pattern: /\([^)]*\+[^)]*\)[+*]/
  },
  {
    id: "redos-nested-quantifier-star",
    description: "Nested * quantifier: (a*)* or (a*)+ — catastrophic backtracking",
    pattern: /\([^)]*\*[^)]*\)[*+]/
  },
  {
    id: "redos-nested-groups",
    description: "Doubly nested quantified groups: ((a+)+) — guaranteed catastrophic",
    pattern: /\(\([^)]{0,40}\)[+*]\)[+*]/
  },
  {
    id: "redos-alternation-overlap",
    description: "Overlapping alternation under quantifier: (a|a)+ — ambiguous NFA paths",
    pattern: /\(([^|()]{1,20})\|(?:\1)(?:\|[^|()]{1,20}){0,5}\)[+*?]{1,2}/
  },
  {
    id: "redos-star-plus-concat",
    description: "(x*x)+ pattern — triggers super-linear backtracking",
    pattern: /\([^)]{0,10}\*[^)]{0,10}\)[+*]/
  },
  {
    id: "redos-dot-star-greedy",
    description: "(.*){n,} or (.+){n,} — repeated greedy dot quantifiers",
    pattern: /\(\.[*+]\)\{?\d/
  },
  {
    id: "redos-large-repetition",
    description: "Very large fixed or range repetition count {1000,} or {1000,n} — denial of service via backtracking",
    pattern: /\{\d{4,}(?:,\d*)?\}/
  },
  {
    id: "redos-catastrophic-alternation",
    description: "Long alternation with many similar branches — polynomial backtracking risk",
    pattern: /\([^)]{0,200}(?:\|[^|)]{0,50}){9,}\)/
  }
];
var redos_default = REDOS_PATTERNS;

// node_modules/is-unsafe/src/contexts/nosql.js
var sep = `["'\\s]*:`;
var NOSQL_PATTERNS = [
  {
    id: "nosql-where-operator",
    description: "$where — executes arbitrary JavaScript server-side in MongoDB",
    pattern: new RegExp(`\\$where${sep}`, "i")
  },
  {
    id: "nosql-ne-operator",
    description: '$ne — "not equal" operator used to bypass equality checks',
    pattern: new RegExp(`\\$ne${sep}`, "i")
  },
  {
    id: "nosql-gt-operator",
    description: '$gt — "greater than" used to bypass password/value checks',
    pattern: new RegExp(`\\$gte?${sep}`, "i")
  },
  {
    id: "nosql-lt-operator",
    description: '$lt / $lte — "less than" bypass variants',
    pattern: new RegExp(`\\$lte?${sep}`, "i")
  },
  {
    id: "nosql-regex-operator",
    description: "$regex — can be used to extract data character by character (blind injection)",
    pattern: new RegExp(`\\$regex${sep}`, "i")
  },
  {
    id: "nosql-or-operator",
    description: "$or — logical OR; used to create always-true conditions",
    pattern: new RegExp(`\\$or${sep}\\s*\\[`, "i")
  },
  {
    id: "nosql-and-operator",
    description: "$and — logical AND operator injection",
    pattern: new RegExp(`\\$and${sep}\\s*\\[`, "i")
  },
  {
    id: "nosql-nor-operator",
    description: "$nor — logical NOR operator injection",
    pattern: new RegExp(`\\$nor${sep}\\s*\\[`, "i")
  },
  {
    id: "nosql-exists-operator",
    description: "$exists — can enumerate fields to determine schema",
    pattern: new RegExp(`\\$exists${sep}`, "i")
  },
  {
    id: "nosql-in-operator",
    description: "$in — matches any value in a list; can enumerate values",
    pattern: new RegExp(`\\$in${sep}\\s*\\[`, "i")
  },
  {
    id: "nosql-expr-operator",
    description: "$expr — allows aggregation expressions in queries (MongoDB 3.6+)",
    pattern: new RegExp(`\\$expr${sep}`, "i")
  },
  {
    id: "nosql-function-operator",
    description: "$function — executes arbitrary JavaScript in MongoDB 4.4+",
    pattern: new RegExp(`\\$function${sep}`, "i")
  },
  {
    id: "nosql-accumulator-operator",
    description: "$accumulator — custom aggregation with arbitrary JS execution",
    pattern: new RegExp(`\\$accumulator${sep}`, "i")
  },
  {
    id: "nosql-proto-pollution",
    description: "__proto__ — prototype pollution via object key injection",
    pattern: /__proto__/
  },
  {
    id: "nosql-constructor-prototype",
    description: "constructor.prototype — alternative prototype pollution vector (dot notation or JSON key)",
    pattern: /constructor[\s"':.,{\[]*prototype/i
  },
  {
    id: "nosql-proto-bracket",
    description: '["__proto__"] — bracket-notation prototype pollution',
    pattern: /\[["']__proto__["']\]/
  }
];
var nosql_default = NOSQL_PATTERNS;

// node_modules/is-unsafe/src/contexts/log.js
var LOG_PATTERNS = [
  {
    id: "log-crlf-injection",
    description: "CRLF injection: literal \\r or \\n embeds fake log lines",
    pattern: /[\r\n]/
  },
  {
    id: "log-url-encoded-crlf",
    description: "URL-encoded CRLF: %0d, %0a, %0D, %0A — decoded by some log parsers",
    pattern: /%0[dDaA]/
  },
  {
    id: "log-unicode-newline",
    description: "Unicode newline variants: U+2028 (line separator), U+2029 (paragraph separator)",
    pattern: /[\u2028\u2029]/
  },
  {
    id: "log-log4shell-jndi",
    description: "Log4Shell: ${jndi:...} triggers remote code execution in Apache Log4j",
    pattern: /\$\{jndi\s*:/i
  },
  {
    id: "log-log4shell-obfuscated",
    description: "Obfuscated Log4Shell: ${::-j}... lookup-bypass prefix used to evade WAF detection",
    pattern: /\$\{::-/
  },
  {
    id: "log-log4j-lookup",
    description: "Log4j lookup syntax: ${env:...}, ${sys:...}, ${ctx:...} — data exfiltration",
    pattern: /\$\{(?:env|sys|ctx|main|map|sd|web|docker|k8s|spring)\s*:/i
  },
  {
    id: "log-ssti-double-brace",
    description: "SSTI double-brace: {{expression}} — Jinja2, Twig, Handlebars, etc.",
    pattern: /\{\{[\s\S]{0,80}\}\}/
  },
  {
    id: "log-ssti-hash-brace",
    description: "SSTI hash-brace: #{expression} — Thymeleaf, Velocity, Ruby ERB",
    pattern: /#\{[\s\S]{0,80}\}/
  },
  {
    id: "log-ssti-dollar-brace",
    description: "SSTI/EL injection: ${expression with operators or method calls} — JSP EL, Freemarker, SpEL",
    pattern: /\$\{[^}]*(?:\.|\(|\*|\+|\bclass\b|\bruntime\b|\bprocess\b|\bexec\b)[^}]{0,80}\}/i
  },
  {
    id: "log-ssti-percent-tag",
    description: "SSTI ERB/ASP tag: <%= expression %> — Ruby ERB, ASP",
    pattern: /<%=[\s\S]{0,80}%>/
  },
  {
    id: "log-null-byte",
    description: "Null byte: \\x00 or %00 — can truncate log entries in C-backed loggers",
    pattern: /\x00|%00/
  },
  {
    id: "log-ansi-escape",
    description: "ANSI escape sequence: ESC[ — can manipulate terminal output when logs are tailed",
    pattern: /\x1b\[/
  }
];
var log_default = LOG_PATTERNS;

// node_modules/is-unsafe/src/contexts/sql-strict.js
var SQL_STRICT_EXTRA = [
  {
    id: "sql-line-comment",
    description: "SQL line comment: -- followed by whitespace or end of string",
    pattern: /--(?:\s|$)/
  },
  {
    id: "sql-stacked-query",
    description: "Stacked queries: semicolon immediately followed by a SQL keyword",
    pattern: /;\s{0,10}(?:SELECT|INSERT|UPDATE|DELETE|DROP|CREATE|ALTER|EXEC)\b/i
  },
  {
    id: "sql-hex-encoding",
    description: "Hex-encoded string injection: 0x41414141 style (MySQL)",
    pattern: /\b0x[0-9a-f]{4,}/i
  }
];
var SQL_STRICT_PATTERNS = [...sql_default, ...SQL_STRICT_EXTRA];
var sql_strict_default = SQL_STRICT_PATTERNS;

// node_modules/is-unsafe/src/util/decode-entities.js
var NAMED = Object.freeze({
  colon: ":",
  Tab: "\t",
  NewLine: `
`
});
var ENTITY_RE = /&(?:#[xX]0*([0-9a-fA-F]{1,6});?|#0*([0-9]{1,7});?|([a-zA-Z][a-zA-Z0-9]{1,15});)/g;
function decodeEntities(input) {
  if (input.indexOf("&") === -1)
    return input;
  return input.replace(ENTITY_RE, (match, hex, dec, name) => {
    if (name !== undefined) {
      return Object.prototype.hasOwnProperty.call(NAMED, name) ? NAMED[name] : match;
    }
    const cp = hex !== undefined ? parseInt(hex, 16) : parseInt(dec, 10);
    if (!Number.isFinite(cp) || cp > 1114111)
      return match;
    return String.fromCodePoint(cp);
  });
}

// node_modules/is-unsafe/src/index.js
html_default.label = "HTML";
xml_default.label = "XML";
svg_default.label = "SVG";
html_default.decodeEntities = true;
xml_default.decodeEntities = true;
svg_default.decodeEntities = true;
sql_default.label = "SQL";
sql_strict_default.label = "SQL-STRICT";
shell_default.label = "SHELL";
redos_default.label = "REDOS";
nosql_default.label = "NOSQL";
log_default.label = "LOG";
var VALID_CONTEXTS = Object.freeze({
  HTML: html_default,
  XML: xml_default,
  SVG: svg_default,
  SQL: sql_default,
  "SQL-STRICT": sql_strict_default,
  SHELL: shell_default,
  REDOS: redos_default,
  NOSQL: nosql_default,
  LOG: log_default
});
function assertString(value) {
  if (typeof value !== "string") {
    throw new TypeError(`is-unsafe: first argument must be a string, got ${typeof value}`);
  }
}
function assertContext(context) {
  if (context instanceof RegExp)
    return;
  if (Array.isArray(context)) {
    if (context.length === 0) {
      throw new TypeError("is-unsafe: context must not be an empty array");
    }
    if (Array.isArray(context[0])) {
      for (const list of context) {
        if (!Array.isArray(list) || list.length === 0) {
          throw new TypeError("is-unsafe: each context in the array must be a non-empty pattern array (PatternList)");
        }
      }
    }
    return;
  }
  throw new TypeError(`is-unsafe: second argument must be a PatternList (e.g. HTML), ` + `an array of PatternLists (e.g. [HTML, XML]), or a RegExp. Got: ${typeof context}`);
}
function normalise(context) {
  if (context instanceof RegExp)
    return { lists: null, regex: context };
  if (Array.isArray(context[0]))
    return { lists: context, regex: null };
  return { lists: [context], regex: null };
}
function decodedCopy(value, list) {
  if (!list.decodeEntities)
    return null;
  const decoded = decodeEntities(value);
  return decoded === value ? null : decoded;
}
function matchList(value, list) {
  const label = list.label ?? "CUSTOM";
  const decoded = decodedCopy(value, list);
  for (const rule of list) {
    if (rule.pattern.test(value) || decoded !== null && rule.pattern.test(decoded)) {
      return { context: label, id: rule.id, description: rule.description, pattern: rule.pattern };
    }
  }
  return null;
}
function isUnsafe(value, context) {
  assertString(value);
  assertContext(context);
  const { lists, regex } = normalise(context);
  if (regex)
    return regex.test(value);
  for (const list of lists) {
    if (matchList(value, list) !== null)
      return true;
  }
  return false;
}

// node_modules/fast-xml-parser/src/xmlparser/OrderedObjParser.js
function extractRawAttributes(prefixedAttrs, options) {
  if (!prefixedAttrs)
    return {};
  const attrs = options.attributesGroupName ? prefixedAttrs[options.attributesGroupName] : prefixedAttrs;
  if (!attrs)
    return {};
  const rawAttrs = {};
  for (const key in attrs) {
    if (key.startsWith(options.attributeNamePrefix)) {
      const rawName = key.substring(options.attributeNamePrefix.length);
      rawAttrs[rawName] = attrs[key];
    } else {
      rawAttrs[key] = attrs[key];
    }
  }
  return rawAttrs;
}
function extractNamespace(rawTagName) {
  if (!rawTagName || typeof rawTagName !== "string")
    return;
  const colonIndex = rawTagName.indexOf(":");
  if (colonIndex !== -1 && colonIndex > 0) {
    const ns = rawTagName.substring(0, colonIndex);
    if (ns !== "xmlns") {
      return ns;
    }
  }
  return;
}

class OrderedObjParser {
  constructor(options, externalEntities) {
    this.options = options;
    this.currentNode = null;
    this.tagsNodeStack = [];
    this.parseXml = parseXml;
    this.parseTextData = parseTextData;
    this.resolveNameSpace = resolveNameSpace;
    this.buildAttributesMap = buildAttributesMap;
    this.isItStopNode = isItStopNode;
    this.replaceEntitiesValue = replaceEntitiesValue;
    this.readStopNodeData = readStopNodeData;
    this.saveTextToParentTag = saveTextToParentTag;
    this.addChild = addChild;
    this.ignoreAttributesFn = getIgnoreAttributesFn(this.options.ignoreAttributes);
    this.entityExpansionCount = 0;
    this.currentExpandedLength = 0;
    this.doctypefound = false;
    let namedEntities = { ...XML };
    if (this.options.entityDecoder) {
      this.entityDecoder = this.options.entityDecoder;
    } else {
      if (typeof this.options.htmlEntities === "object")
        namedEntities = this.options.htmlEntities;
      else if (this.options.htmlEntities === true)
        namedEntities = { ...COMMON_HTML, ...CURRENCY };
      this.entityDecoder = new EntityDecoder({
        namedEntities: { ...namedEntities, ...externalEntities },
        numericAllowed: this.options.htmlEntities,
        limit: {
          maxTotalExpansions: this.options.processEntities.maxTotalExpansions,
          maxExpandedLength: this.options.processEntities.maxExpandedLength,
          applyLimitsTo: this.options.processEntities.appliesTo
        },
        onInputEntity: (name, value) => isUnsafe(value, [html_default, xml_default]) ? ENTITY_ACTION.BLOCK : ENTITY_ACTION.ALLOW
      });
    }
    this.matcher = new Matcher;
    this.readonlyMatcher = this.matcher.readOnly();
    this.isCurrentNodeStopNode = false;
    this.stopNodeExpressionsSet = new ExpressionSet;
    const stopNodesOpts = this.options.stopNodes;
    if (stopNodesOpts && stopNodesOpts.length > 0) {
      for (let i = 0;i < stopNodesOpts.length; i++) {
        const stopNodeExp = stopNodesOpts[i];
        if (typeof stopNodeExp === "string") {
          this.stopNodeExpressionsSet.add(new Expression(stopNodeExp));
        } else if (stopNodeExp instanceof Expression) {
          this.stopNodeExpressionsSet.add(stopNodeExp);
        }
      }
      this.stopNodeExpressionsSet.seal();
    }
  }
}
function parseTextData(val, tagName, jPath, dontTrim, hasAttributes, isLeafNode, escapeEntities) {
  const options = this.options;
  if (val !== undefined) {
    if (options.trimValues && !dontTrim) {
      val = val.trim();
    }
    if (val.length > 0) {
      if (!escapeEntities)
        val = this.replaceEntitiesValue(val, tagName, jPath);
      const jPathOrMatcher = options.jPath ? jPath.toString() : jPath;
      const newval = options.tagValueProcessor(tagName, val, jPathOrMatcher, hasAttributes, isLeafNode);
      if (newval === null || newval === undefined) {
        return val;
      } else if (typeof newval !== typeof val || newval !== val) {
        return newval;
      } else if (options.trimValues) {
        return parseValue(val, options.parseTagValue, options.numberParseOptions);
      } else {
        const trimmedVal = val.trim();
        if (trimmedVal === val) {
          return parseValue(val, options.parseTagValue, options.numberParseOptions);
        } else {
          return val;
        }
      }
    }
  }
}
function resolveNameSpace(tagname) {
  if (this.options.removeNSPrefix) {
    const tags = tagname.split(":");
    const prefix = tagname.charAt(0) === "/" ? "/" : "";
    if (tags[0] === "xmlns") {
      return "";
    }
    if (tags.length === 2) {
      tagname = prefix + tags[1];
    }
  }
  return tagname;
}
var attrsRegx = /([^\s=]+)\s*(=\s*(?:"([^"]*)"|'([^']*)'))?/gm;
function attrValue(match) {
  return match[3] !== undefined ? match[3] : match[4];
}
function buildAttributesMap(attrStr, jPath, tagName, force = false) {
  const options = this.options;
  if (force === true || options.ignoreAttributes !== true && typeof attrStr === "string") {
    const matches = getAllMatches(attrStr, attrsRegx);
    const len = matches.length;
    const attrs = {};
    const processedVals = new Array(len);
    let hasRawAttrs = false;
    const rawAttrsForMatcher = {};
    for (let i = 0;i < len; i++) {
      const attrName = this.resolveNameSpace(matches[i][1]);
      const oldVal = attrValue(matches[i]);
      if (attrName.length && oldVal !== undefined) {
        let val = oldVal;
        if (options.trimValues)
          val = val.trim();
        val = this.replaceEntitiesValue(val, tagName, this.readonlyMatcher);
        processedVals[i] = val;
        rawAttrsForMatcher[attrName] = val;
        hasRawAttrs = true;
      }
    }
    if (hasRawAttrs && typeof jPath === "object" && jPath.updateCurrent) {
      jPath.updateCurrent(rawAttrsForMatcher);
    }
    const jPathStr = options.jPath ? jPath.toString() : this.readonlyMatcher;
    let hasAttrs = false;
    for (let i = 0;i < len; i++) {
      const attrName = this.resolveNameSpace(matches[i][1]);
      if (this.ignoreAttributesFn(attrName, jPathStr))
        continue;
      let aName = options.attributeNamePrefix + attrName;
      if (attrName.length) {
        if (options.transformAttributeName) {
          aName = options.transformAttributeName(aName);
        }
        aName = sanitizeName(aName, options);
        if (attrValue(matches[i]) !== undefined) {
          const oldVal = processedVals[i];
          const newVal = options.attributeValueProcessor(attrName, oldVal, jPathStr);
          if (newVal === null || newVal === undefined) {
            attrs[aName] = oldVal;
          } else if (typeof newVal !== typeof oldVal || newVal !== oldVal) {
            attrs[aName] = newVal;
          } else {
            attrs[aName] = parseValue(oldVal, options.parseAttributeValue, options.numberParseOptions);
          }
          hasAttrs = true;
        } else if (options.allowBooleanAttributes) {
          attrs[aName] = true;
          hasAttrs = true;
        }
      }
    }
    if (!hasAttrs)
      return;
    if (options.attributesGroupName && !options.preserveOrder) {
      const attrCollection = {};
      attrCollection[options.attributesGroupName] = attrs;
      return attrCollection;
    }
    return attrs;
  }
}
var parseXml = function(xmlData) {
  const options = this.options;
  const crlfPositions = options.captureMetaData ? [] : undefined;
  xmlData = xmlData.replace(/\r\n?/g, options.captureMetaData ? (newline, index) => {
    if (newline.length === 2) {
      crlfPositions.push(index - crlfPositions.length);
    }
    return `
`;
  } : `
`);
  const xmlObj = new XmlNode("!xml");
  let currentNode = xmlObj;
  let textData = "";
  this.matcher.reset();
  this.entityDecoder.reset();
  this.entityExpansionCount = 0;
  this.currentExpandedLength = 0;
  this.doctypefound = false;
  const docTypeReader = new DocTypeReader(options.processEntities);
  const xmlLen = xmlData.length;
  for (let i = 0;i < xmlLen; i++) {
    const ch = xmlData[i];
    if (ch === "<") {
      const c1 = xmlData.charCodeAt(i + 1);
      if (c1 === 47) {
        const closeIndex = findClosingIndex(xmlData, ">", i, "Closing Tag is not closed.");
        let tagName = xmlData.substring(i + 2, closeIndex).trim();
        if (options.removeNSPrefix) {
          const colonIndex = tagName.indexOf(":");
          if (colonIndex !== -1) {
            tagName = tagName.substr(colonIndex + 1);
          }
        }
        tagName = transformTagName(options.transformTagName, tagName, "", options).tagName;
        if (currentNode) {
          textData = this.saveTextToParentTag(textData, currentNode, this.readonlyMatcher);
        }
        const lastTagName = this.matcher.getCurrentTag();
        if (tagName && options.unpairedTagsSet.has(tagName)) {
          throw new Error(`Unpaired tag can not be used as closing tag: </${tagName}>`);
        }
        if (lastTagName && options.unpairedTagsSet.has(lastTagName)) {
          this.matcher.pop();
          this.tagsNodeStack.pop();
        }
        this.matcher.pop();
        this.isCurrentNodeStopNode = false;
        currentNode = this.tagsNodeStack.pop() || xmlObj;
        if (options.captureMetaData && currentNode) {
          currentNode.addEndIndex(getOriginalIndex(closeIndex + 1, crlfPositions));
        }
        textData = "";
        i = closeIndex;
      } else if (c1 === 63) {
        let tagData = readTagExp(xmlData, i, false, "?>");
        if (!tagData)
          throw new Error("Pi Tag is not closed.");
        textData = this.saveTextToParentTag(textData, currentNode, this.readonlyMatcher);
        const attsMap = this.buildAttributesMap(tagData.tagExp, this.matcher, tagData.tagName, true);
        if (attsMap) {
          const ver = attsMap[this.options.attributeNamePrefix + "version"];
          this.entityDecoder.setXmlVersion(Number(ver) || 1);
          docTypeReader.setXmlVersion(Number(ver) || 1);
        }
        if (options.ignoreDeclaration && tagData.tagName === "?xml" || options.ignorePiTags) {} else {
          const childNode = new XmlNode(tagData.tagName);
          childNode.add(options.textNodeName, "");
          if (tagData.tagName !== tagData.tagExp && tagData.attrExpPresent && options.ignoreAttributes !== true) {
            childNode[":@"] = attsMap;
          }
          const startIndex = options.captureMetaData ? getOriginalIndex(i, crlfPositions) : i;
          this.addChild(currentNode, childNode, this.readonlyMatcher, startIndex);
          if (options.captureMetaData) {
            currentNode.addEndIndex(getOriginalIndex(tagData.closeIndex + 2, crlfPositions));
          }
        }
        i = tagData.closeIndex + 1;
      } else if (c1 === 33 && xmlData.charCodeAt(i + 2) === 45 && xmlData.charCodeAt(i + 3) === 45) {
        const endIndex = findClosingIndex(xmlData, "-->", i + 4, "Comment is not closed.");
        if (options.commentPropName) {
          const comment = xmlData.substring(i + 4, endIndex - 2);
          textData = this.saveTextToParentTag(textData, currentNode, this.readonlyMatcher);
          currentNode.add(options.commentPropName, [{ [options.textNodeName]: comment }]);
        }
        i = endIndex;
      } else if (c1 === 33 && xmlData.charCodeAt(i + 2) === 68) {
        if (this.doctypefound)
          throw new Error("Multiple DOCTYPE declarations found.");
        this.doctypefound = true;
        const result = docTypeReader.readDocType(xmlData, i);
        this.entityDecoder.addInputEntities(result.entities);
        i = result.i;
      } else if (c1 === 33 && xmlData.charCodeAt(i + 2) === 91) {
        const closeIndex = findClosingIndex(xmlData, "]]>", i, "CDATA is not closed.") - 2;
        const tagExp = xmlData.substring(i + 9, closeIndex);
        textData = this.saveTextToParentTag(textData, currentNode, this.readonlyMatcher);
        let val = this.parseTextData(tagExp, currentNode.tagname, this.readonlyMatcher, true, false, true, true);
        if (val == undefined)
          val = "";
        if (options.cdataPropName) {
          currentNode.add(options.cdataPropName, [{ [options.textNodeName]: tagExp }]);
        } else {
          currentNode.add(options.textNodeName, val);
        }
        i = closeIndex + 2;
      } else {
        let result = readTagExp(xmlData, i, options.removeNSPrefix);
        if (!result) {
          const context = xmlData.substring(Math.max(0, i - 50), Math.min(xmlLen, i + 50));
          throw new Error(`readTagExp returned undefined at position ${i}. Context: "${context}"`);
        }
        let tagName = result.tagName;
        const rawTagName = result.rawTagName;
        let tagExp = result.tagExp;
        let attrExpPresent = result.attrExpPresent;
        let closeIndex = result.closeIndex;
        ({ tagName, tagExp } = transformTagName(options.transformTagName, tagName, tagExp, options));
        if (options.strictReservedNames && (tagName === options.commentPropName || tagName === options.cdataPropName || tagName === options.textNodeName || tagName === options.attributesGroupName)) {
          throw new Error(`Invalid tag name: ${tagName}`);
        }
        if (currentNode && textData) {
          if (currentNode.tagname !== "!xml") {
            textData = this.saveTextToParentTag(textData, currentNode, this.readonlyMatcher, false);
          }
        }
        const lastTag = currentNode;
        if (lastTag && options.unpairedTagsSet.has(lastTag.tagname)) {
          currentNode = this.tagsNodeStack.pop();
          this.matcher.pop();
        }
        let isSelfClosing = false;
        if (tagExp.length > 0 && tagExp.lastIndexOf("/") === tagExp.length - 1) {
          isSelfClosing = true;
          if (tagName[tagName.length - 1] === "/") {
            tagName = tagName.substr(0, tagName.length - 1);
            tagExp = tagName;
          } else {
            tagExp = tagExp.substr(0, tagExp.length - 1);
          }
          attrExpPresent = tagName !== tagExp;
        }
        let prefixedAttrs = null;
        let rawAttrs = {};
        let namespace = undefined;
        namespace = extractNamespace(rawTagName);
        if (tagName !== xmlObj.tagname) {
          this.matcher.push(tagName, {}, namespace);
        }
        if (tagName !== tagExp && attrExpPresent) {
          prefixedAttrs = this.buildAttributesMap(tagExp, this.matcher, tagName);
          if (prefixedAttrs) {
            rawAttrs = extractRawAttributes(prefixedAttrs, options);
          }
        }
        if (tagName !== xmlObj.tagname) {
          this.isCurrentNodeStopNode = this.isItStopNode();
        }
        const startIndex = options.captureMetaData ? getOriginalIndex(i, crlfPositions) : i;
        if (this.isCurrentNodeStopNode) {
          let tagContent = "";
          if (isSelfClosing) {
            i = result.closeIndex;
          } else if (options.unpairedTagsSet.has(tagName)) {
            i = result.closeIndex;
          } else {
            const result = this.readStopNodeData(xmlData, rawTagName, closeIndex + 1);
            if (!result)
              throw new Error(`Unexpected end of ${rawTagName}`);
            i = result.i;
            tagContent = result.tagContent;
          }
          const childNode = new XmlNode(tagName);
          if (prefixedAttrs) {
            childNode[":@"] = prefixedAttrs;
          }
          childNode.add(options.textNodeName, tagContent);
          this.matcher.pop();
          this.isCurrentNodeStopNode = false;
          this.addChild(currentNode, childNode, this.readonlyMatcher, startIndex);
          if (options.captureMetaData) {
            currentNode.addEndIndex(getOriginalIndex(i + 1, crlfPositions));
          }
        } else {
          if (isSelfClosing) {
            ({ tagName, tagExp } = transformTagName(options.transformTagName, tagName, tagExp, options));
            const childNode = new XmlNode(tagName);
            if (prefixedAttrs) {
              childNode[":@"] = prefixedAttrs;
            }
            this.addChild(currentNode, childNode, this.readonlyMatcher, startIndex);
            if (options.captureMetaData) {
              currentNode.addEndIndex(getOriginalIndex(closeIndex + 1, crlfPositions));
            }
            this.matcher.pop();
            this.isCurrentNodeStopNode = false;
          } else if (options.unpairedTagsSet.has(tagName)) {
            const childNode = new XmlNode(tagName);
            if (prefixedAttrs) {
              childNode[":@"] = prefixedAttrs;
            }
            this.addChild(currentNode, childNode, this.readonlyMatcher, startIndex);
            if (options.captureMetaData) {
              currentNode.addEndIndex(getOriginalIndex(result.closeIndex + 1, crlfPositions));
            }
            this.matcher.pop();
            this.isCurrentNodeStopNode = false;
            i = result.closeIndex;
            continue;
          } else {
            const childNode = new XmlNode(tagName);
            if (this.tagsNodeStack.length > options.maxNestedTags) {
              throw new Error("Maximum nested tags exceeded");
            }
            this.tagsNodeStack.push(currentNode);
            if (prefixedAttrs) {
              childNode[":@"] = prefixedAttrs;
            }
            this.addChild(currentNode, childNode, this.readonlyMatcher, startIndex);
            currentNode = childNode;
          }
          textData = "";
          i = closeIndex;
        }
      }
    } else {
      textData += xmlData[i];
    }
  }
  return xmlObj.child;
};
function getOriginalIndex(index, crlfPositions) {
  let low = 0;
  let high = crlfPositions.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (crlfPositions[middle] < index)
      low = middle + 1;
    else
      high = middle;
  }
  return index + low;
}
function addChild(currentNode, childNode, matcher, startIndex) {
  if (!this.options.captureMetaData)
    startIndex = undefined;
  const jPathOrMatcher = this.options.jPath ? matcher.toString() : matcher;
  const result = this.options.updateTag(childNode.tagname, jPathOrMatcher, childNode[":@"]);
  if (result === false) {} else if (typeof result === "string") {
    childNode.tagname = result;
    currentNode.addChild(childNode, startIndex);
  } else {
    currentNode.addChild(childNode, startIndex);
  }
}
function replaceEntitiesValue(val, tagName, jPath) {
  const entityConfig = this.options.processEntities;
  if (!entityConfig || !entityConfig.enabled) {
    return val;
  }
  if (entityConfig.allowedTags) {
    const jPathOrMatcher = this.options.jPath ? jPath.toString() : jPath;
    const allowed = Array.isArray(entityConfig.allowedTags) ? entityConfig.allowedTags.includes(tagName) : entityConfig.allowedTags(tagName, jPathOrMatcher);
    if (!allowed) {
      return val;
    }
  }
  if (entityConfig.tagFilter) {
    const jPathOrMatcher = this.options.jPath ? jPath.toString() : jPath;
    if (!entityConfig.tagFilter(tagName, jPathOrMatcher)) {
      return val;
    }
  }
  return this.entityDecoder.decode(val);
}
function saveTextToParentTag(textData, parentNode, matcher, isLeafNode) {
  if (textData) {
    if (isLeafNode === undefined)
      isLeafNode = parentNode.child.length === 0;
    textData = this.parseTextData(textData, parentNode.tagname, matcher, false, parentNode[":@"] ? Object.keys(parentNode[":@"]).length !== 0 : false, isLeafNode);
    if (textData !== undefined && textData !== "")
      parentNode.add(this.options.textNodeName, textData);
    textData = "";
  }
  return textData;
}
function isItStopNode() {
  if (this.stopNodeExpressionsSet.size === 0)
    return false;
  return this.matcher.matchesAny(this.stopNodeExpressionsSet);
}
function tagExpWithClosingIndex(xmlData, i, closingChar = ">") {
  const len = xmlData.length;
  const closeCode0 = closingChar.charCodeAt(0);
  const closeCode1 = closingChar.length > 1 ? closingChar.charCodeAt(1) : -1;
  let result = "";
  let segmentStart = i;
  for (let index = i;index < len; index++) {
    const code = xmlData.charCodeAt(index);
    if (code === 34 || code === 39) {
      index = xmlData.indexOf(xmlData[index], index + 1);
      if (index === -1)
        return;
    } else if (code === closeCode0) {
      if (closeCode1 !== -1) {
        if (xmlData.charCodeAt(index + 1) === closeCode1) {
          result += xmlData.substring(segmentStart, index);
          return { data: result, index };
        }
      } else {
        result += xmlData.substring(segmentStart, index);
        return { data: result, index };
      }
    } else if (code === 9) {
      result += xmlData.substring(segmentStart, index) + " ";
      segmentStart = index + 1;
    }
  }
}
function findClosingIndex(xmlData, str, i, errMsg) {
  const closingIndex = xmlData.indexOf(str, i);
  if (closingIndex === -1) {
    throw new Error(errMsg);
  } else {
    return closingIndex + str.length - 1;
  }
}
function findClosingChar(xmlData, char, i, errMsg) {
  const closingIndex = xmlData.indexOf(char, i);
  if (closingIndex === -1)
    throw new Error(errMsg);
  return closingIndex;
}
function readTagExp(xmlData, i, removeNSPrefix, closingChar = ">") {
  const result = tagExpWithClosingIndex(xmlData, i + 1, closingChar);
  if (!result)
    return;
  let tagExp = result.data;
  const closeIndex = result.index;
  const separatorIndex = tagExp.search(/\s/);
  let tagName = tagExp;
  let attrExpPresent = true;
  if (separatorIndex !== -1) {
    tagName = tagExp.substring(0, separatorIndex);
    tagExp = tagExp.substring(separatorIndex + 1).trimStart();
  }
  const rawTagName = tagName;
  if (removeNSPrefix) {
    const colonIndex = tagName.indexOf(":");
    if (colonIndex !== -1) {
      tagName = tagName.substr(colonIndex + 1);
      attrExpPresent = tagName !== result.data.substr(colonIndex + 1);
    }
  }
  return {
    tagName,
    tagExp,
    closeIndex,
    attrExpPresent,
    rawTagName
  };
}
function readStopNodeData(xmlData, tagName, i) {
  const startIndex = i;
  let openTagCount = 1;
  let lenient = false;
  let nextGt = -1;
  const xmllen = xmlData.length;
  for (;i < xmllen; i++) {
    if (xmlData[i] === "<") {
      const c1 = xmlData.charCodeAt(i + 1);
      if (c1 === 47) {
        const closeIndex = findClosingChar(xmlData, ">", i, `${tagName} is not closed`);
        let closeTagName = xmlData.substring(i + 2, closeIndex).trim();
        if (closeTagName === tagName) {
          openTagCount--;
          if (openTagCount === 0) {
            return {
              tagContent: xmlData.substring(startIndex, i),
              i: closeIndex
            };
          }
        }
        i = closeIndex;
      } else if (c1 === 63) {
        const closeIndex = findClosingIndex(xmlData, "?>", i + 1, "StopNode is not closed.");
        i = closeIndex;
      } else if (c1 === 33 && xmlData.charCodeAt(i + 2) === 45 && xmlData.charCodeAt(i + 3) === 45) {
        const closeIndex = findClosingIndex(xmlData, "-->", i + 3, "StopNode is not closed.");
        i = closeIndex;
      } else if (c1 === 33 && xmlData.charCodeAt(i + 2) === 91) {
        const closeIndex = findClosingIndex(xmlData, "]]>", i, "StopNode is not closed.") - 2;
        i = closeIndex;
      } else {
        const tagData = lenient ? undefined : readTagExp(xmlData, i, false);
        if (tagData) {
          const openTagName = tagData.tagName;
          if (openTagName === tagName && tagData.tagExp[tagData.tagExp.length - 1] !== "/") {
            openTagCount++;
          }
          i = tagData.closeIndex;
        } else {
          lenient = true;
          if (nextGt < i) {
            nextGt = xmlData.indexOf(">", i);
            if (nextGt === -1)
              return;
          }
          const nextLt = xmlData.indexOf("<", i + 1);
          if (nextLt === -1 || nextLt > nextGt) {
            const exp = xmlData.substring(i + 1, nextGt);
            const sep = exp.search(/\s/);
            const name = sep === -1 ? exp : exp.substring(0, sep);
            if (name === tagName && exp[exp.length - 1] !== "/")
              openTagCount++;
            i = nextGt;
          }
        }
      }
    }
  }
}
function parseValue(val, shouldParse, options) {
  if (shouldParse && typeof val === "string") {
    const newval = val.trim();
    if (newval === "true")
      return true;
    else if (newval === "false")
      return false;
    else
      return toNumber(val, options);
  } else {
    if (isExist(val)) {
      return val;
    } else {
      return "";
    }
  }
}
function transformTagName(fn, tagName, tagExp, options) {
  if (fn) {
    const newTagName = fn(tagName);
    if (tagExp === tagName) {
      tagExp = newTagName;
    }
    tagName = newTagName;
  }
  tagName = sanitizeName(tagName, options);
  return { tagName, tagExp };
}
function sanitizeName(name, options) {
  if (criticalProperties.includes(name)) {
    throw new Error(`[SECURITY] Invalid name: "${name}" is a reserved JavaScript keyword that could cause prototype pollution`);
  } else if (DANGEROUS_PROPERTY_NAMES.includes(name)) {
    return options.onDangerousProperty(name);
  }
  return name;
}

// node_modules/fast-xml-parser/src/xmlparser/node2json.js
var METADATA_SYMBOL2 = XmlNode.getMetaDataSymbol();
function stripAttributePrefix(attrs, prefix) {
  if (!attrs || typeof attrs !== "object")
    return {};
  if (!prefix)
    return attrs;
  const rawAttrs = {};
  for (const key in attrs) {
    if (key.startsWith(prefix)) {
      const rawName = key.substring(prefix.length);
      rawAttrs[rawName] = attrs[key];
    } else {
      rawAttrs[key] = attrs[key];
    }
  }
  return rawAttrs;
}
function prettify(node, options, matcher, readonlyMatcher) {
  return compress(node, options, matcher, readonlyMatcher);
}
function compress(arr, options, matcher, readonlyMatcher) {
  let text;
  const compressedObj = {};
  for (let i = 0;i < arr.length; i++) {
    const tagObj = arr[i];
    const property = propName(tagObj);
    if (property !== undefined && property !== options.textNodeName) {
      const rawAttrs = stripAttributePrefix(tagObj[":@"] || {}, options.attributeNamePrefix);
      matcher.push(property, rawAttrs);
    }
    if (property === options.textNodeName) {
      if (text === undefined)
        text = tagObj[property];
      else
        text += "" + tagObj[property];
    } else if (property === undefined) {
      continue;
    } else if (tagObj[property]) {
      let val = compress(tagObj[property], options, matcher, readonlyMatcher);
      const isLeaf = isLeafTag(val, options);
      if (Object.keys(val).length === 0 && options.alwaysCreateTextNode) {
        val[options.textNodeName] = "";
      }
      if (tagObj[":@"]) {
        assignAttributes(val, tagObj[":@"], readonlyMatcher, options);
      } else if (Object.keys(val).length === 1 && val[options.textNodeName] !== undefined && !options.alwaysCreateTextNode) {
        val = val[options.textNodeName];
      } else if (Object.keys(val).length === 0) {
        if (options.alwaysCreateTextNode)
          val[options.textNodeName] = "";
        else
          val = "";
      }
      if (tagObj[METADATA_SYMBOL2] !== undefined && typeof val === "object" && val !== null) {
        val[METADATA_SYMBOL2] = tagObj[METADATA_SYMBOL2];
      }
      if (compressedObj[property] !== undefined && Object.prototype.hasOwnProperty.call(compressedObj, property)) {
        if (!Array.isArray(compressedObj[property])) {
          compressedObj[property] = [compressedObj[property]];
        }
        compressedObj[property].push(val);
      } else {
        const jPathOrMatcher = options.jPath ? readonlyMatcher.toString() : readonlyMatcher;
        if (options.isArray(property, jPathOrMatcher, isLeaf)) {
          compressedObj[property] = [val];
        } else {
          compressedObj[property] = val;
        }
      }
      if (property !== undefined && property !== options.textNodeName) {
        matcher.pop();
      }
    }
  }
  if (typeof text === "string") {
    if (text.length > 0)
      compressedObj[options.textNodeName] = text;
  } else if (text !== undefined)
    compressedObj[options.textNodeName] = text;
  return compressedObj;
}
function propName(obj) {
  const keys = Object.keys(obj);
  for (let i = 0;i < keys.length; i++) {
    const key = keys[i];
    if (key !== ":@")
      return key;
  }
}
function assignAttributes(obj, attrMap, readonlyMatcher, options) {
  if (attrMap) {
    const keys = Object.keys(attrMap);
    const len = keys.length;
    for (let i = 0;i < len; i++) {
      const atrrName = keys[i];
      const rawAttrName = atrrName.startsWith(options.attributeNamePrefix) ? atrrName.substring(options.attributeNamePrefix.length) : atrrName;
      const jPathOrMatcher = options.jPath ? readonlyMatcher.toString() + "." + rawAttrName : readonlyMatcher;
      if (options.isArray(atrrName, jPathOrMatcher, true, true)) {
        obj[atrrName] = [attrMap[atrrName]];
      } else {
        obj[atrrName] = attrMap[atrrName];
      }
    }
  }
}
function isLeafTag(obj, options) {
  const { textNodeName } = options;
  const propCount = Object.keys(obj).length;
  if (propCount === 0) {
    return true;
  }
  if (propCount === 1 && (obj[textNodeName] || typeof obj[textNodeName] === "boolean" || obj[textNodeName] === 0)) {
    return true;
  }
  return false;
}

// node_modules/fast-xml-parser/src/xmlparser/XMLParser.js
class XMLParser {
  constructor(options) {
    this.externalEntities = {};
    this.options = buildOptions(options);
  }
  parse(xmlData, validationOption) {
    if (typeof xmlData !== "string" && xmlData.toString) {
      if (xmlData instanceof Uint8Array && !(typeof Buffer !== "undefined" && Buffer.isBuffer(xmlData))) {
        xmlData = new TextDecoder("utf-8", { ignoreBOM: true }).decode(xmlData);
      } else {
        xmlData = xmlData.toString();
      }
    } else if (typeof xmlData !== "string") {
      throw new Error("XML data is accepted in String or Bytes[] form.");
    }
    if (validationOption) {
      if (validationOption === true)
        validationOption = {};
      const result = validate(xmlData, validationOption);
      if (result !== true) {
        throw Error(`${result.err.msg}:${result.err.line}:${result.err.col}`);
      }
    }
    const orderedObjParser = new OrderedObjParser(this.options, this.externalEntities);
    const orderedResult = orderedObjParser.parseXml(xmlData);
    if (this.options.preserveOrder || orderedResult === undefined)
      return orderedResult;
    else
      return prettify(orderedResult, this.options, orderedObjParser.matcher, orderedObjParser.readonlyMatcher);
  }
  addEntity(key, value) {
    if (value.indexOf("&") !== -1) {
      throw new Error("Entity value can't have '&'");
    } else if (key.indexOf("&") !== -1 || key.indexOf(";") !== -1) {
      throw new Error("An entity must be set without '&' and ';'. Eg. use '#xD' for '&#xD;'");
    } else if (value === "&") {
      throw new Error("An entity with value '&' is not permitted");
    } else {
      this.externalEntities[key] = value;
    }
  }
  static getMetaDataSymbol() {
    return XmlNode.getMetaDataSymbol();
  }
}

// src/yahoo/vendor/client.ts
var YAHOO_TOKEN_URL = "https://api.login.yahoo.com/oauth2/get_token";
var YAHOO_FANTASY_BASE = "https://fantasysports.yahooapis.com/fantasy/v2";
var xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  parseTagValue: true,
  trimValues: true
});

class YahooClient {
  tokens;
  clientId;
  clientSecret;
  lastRequestAt = 0;
  minRequestSpacingMs = 1000;
  constructor(opts) {
    this.tokens = opts.tokens;
    this.clientId = opts.clientId;
    this.clientSecret = opts.clientSecret;
  }
  getTokens() {
    return this.tokens;
  }
  refreshing = null;
  ensureFreshToken() {
    if (Date.now() < this.tokens.expires_at - 60000)
      return Promise.resolve();
    if (!this.refreshing) {
      this.refreshing = this.refresh().finally(() => {
        this.refreshing = null;
      });
    }
    return this.refreshing;
  }
  async refresh() {
    const body = new URLSearchParams({
      client_id: this.clientId,
      client_secret: this.clientSecret,
      redirect_uri: "oob",
      refresh_token: this.tokens.refresh_token,
      grant_type: "refresh_token"
    });
    const res = await fetch(YAHOO_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body
    });
    if (!res.ok) {
      throw new Error(`Yahoo token refresh failed: ${res.status} ${await res.text()}`);
    }
    const json = await res.json();
    this.tokens = {
      access_token: json.access_token,
      refresh_token: json.refresh_token ?? this.tokens.refresh_token,
      expires_at: Date.now() + json.expires_in * 1000
    };
  }
  gate = Promise.resolve();
  throttle() {
    const next = this.gate.then(async () => {
      const elapsed = Date.now() - this.lastRequestAt;
      if (elapsed < this.minRequestSpacingMs) {
        await new Promise((r) => setTimeout(r, this.minRequestSpacingMs - elapsed));
      }
      this.lastRequestAt = Date.now();
    });
    this.gate = next.catch(() => {});
    return next;
  }
  async get(path, retries = 4) {
    await this.ensureFreshToken();
    const url = path.startsWith("http") ? path : `${YAHOO_FANTASY_BASE}${path}`;
    let lastErr;
    for (let attempt = 0;attempt < retries; attempt++) {
      await this.throttle();
      const res = await fetch(url, {
        headers: {
          Authorization: `Bearer ${this.tokens.access_token}`,
          Accept: "application/xml"
        },
        cache: "no-store"
      });
      if (res.ok) {
        return parseYahooXml(await res.text());
      }
      if (res.status === 999 || res.status === 429 || res.status >= 500) {
        lastErr = new Error(`Yahoo transient error ${res.status}`);
        await new Promise((r) => setTimeout(r, backoffMs(attempt, res.headers.get("retry-after"))));
        continue;
      }
      throw new Error(`Yahoo error ${res.status}: ${(await res.text()).slice(0, 300)}`);
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  }
}
function parseYahooXml(text) {
  return stripPersonalFields(xml.parse(text));
}
function backoffMs(attempt, retryAfter) {
  const s = Number(retryAfter);
  if (Number.isFinite(s) && s > 0)
    return Math.min(s, 30) * 1000;
  return Math.min(2000 * 2 ** attempt, 20000);
}
function stripPersonalFields(node) {
  if (Array.isArray(node)) {
    for (const item of node)
      stripPersonalFields(item);
  } else if (node && typeof node === "object") {
    const obj = node;
    for (const key of Object.keys(obj)) {
      if (key === "email" || key === "emails")
        delete obj[key];
      else
        stripPersonalFields(obj[key]);
    }
  }
  return node;
}
function buildAuthorizeUrl(opts) {
  const params = new URLSearchParams({
    client_id: opts.clientId,
    redirect_uri: opts.redirectUri,
    response_type: "code",
    scope: "fspt-r",
    state: opts.state
  });
  return `https://api.login.yahoo.com/oauth2/request_auth?${params}`;
}
async function exchangeCode(opts) {
  const body = new URLSearchParams({
    client_id: opts.clientId,
    client_secret: opts.clientSecret,
    redirect_uri: opts.redirectUri,
    code: opts.code,
    grant_type: "authorization_code"
  });
  const res = await fetch(YAHOO_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body
  });
  if (!res.ok) {
    throw new Error(`Yahoo code exchange failed: ${res.status} ${await res.text()}`);
  }
  const json = await res.json();
  return {
    access_token: json.access_token,
    refresh_token: json.refresh_token,
    expires_at: Date.now() + json.expires_in * 1000
  };
}

// src/yahoo/broker.ts
var DEFAULT_BROKER = "https://fantasy-league-history-sable.vercel.app";
function brokerBase() {
  const v = (process.env.FANTASY_ANALYST_YAHOO_BROKER ?? "").trim();
  if (v.toLowerCase() === "off")
    return null;
  const base = v || DEFAULT_BROKER;
  return /^https:\/\/[^/\s]+/.test(base) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?/.test(base) ? base.replace(/\/+$/, "") : null;
}
var brokerStartUrl = (base) => `${base}/api/plugin/yahoo/start`;
async function post(base, path, body) {
  const res = await fetch(`${base}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000)
  });
  if (!res.ok) {
    const why = res.status === 401 || res.status === 400 ? "Yahoo refused it (the code was used or expired, or the sign-in was revoked): sign in again" : `HTTP ${res.status}`;
    throw new Error(`Sign-in service: ${why}.`);
  }
  const j = await res.json();
  if (!j.access_token || !j.refresh_token)
    throw new Error("Sign-in service: no token in its answer.");
  return { access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Date.now() + (j.expires_in ?? 3600) * 1000 };
}
var brokerExchange = (base, code) => post(base, "/api/plugin/yahoo/token", { code });
var brokerRefresh = (base, refreshToken) => post(base, "/api/plugin/yahoo/refresh", { refresh_token: refreshToken });
async function freshViaBroker(base, t) {
  if (t.expires_at - Date.now() > 5 * 60000 && t.access_token)
    return t;
  const n = await brokerRefresh(base, t.refresh_token);
  return { ...n, refresh_token: n.refresh_token || t.refresh_token };
}

// src/yahoo/loopback.ts
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
var current = null;
var pendingLoopback = () => current;
var page = (title, body) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>body{font-family:-apple-system,BlinkMacSystemFont,"Helvetica Neue",Arial,sans-serif;max-width:34rem;margin:4rem auto;padding:0 1.5rem;color:#1d1d1f}h1{font-size:1.6rem}</style></head>
<body><h1>${title}</h1><p>${body}</p></body></html>`;
var same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
async function startLoopback(onCode, ttlMs = 30 * 60000) {
  if ((process.env.FANTASY_ANALYST_YAHOO_LOOPBACK ?? "").toLowerCase() === "off")
    return null;
  current?.close();
  const n = randomBytes(18).toString("base64url").replace(/[-_]/g, "x");
  let settle;
  const done = new Promise((ok, fail) => {
    settle = { ok, fail };
  });
  done.catch(() => {});
  let finished = false;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const send = (status, title, body) => {
      res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
      res.end(page(title, body));
    };
    if (url.pathname !== "/yahoo/callback" || finished)
      return send(404, "Nothing here", "This sign-in link is no longer waiting. Start again from your AI chat.");
    const code = url.searchParams.get("code") ?? "", got = url.searchParams.get("n") ?? "";
    if (!same(got, n) || !/^[A-Za-z0-9._~-]{4,200}$/.test(code))
      return send(400, "Sign-in not accepted", "This hand-off doesn't match the sign-in your AI chat started. Start again from your AI chat, or paste the code into it.");
    finished = true;
    try {
      await onCode(code);
      send(200, "Yahoo is connected", "You can close this tab and go back to your AI chat.");
      settle.ok();
    } catch (e) {
      send(502, "Yahoo sign-in didn't finish", "Start again from your AI chat.");
      settle.fail(e instanceof Error ? e : new Error(String(e)));
    }
    close();
  });
  const close = (signedIn = false) => {
    clearTimeout(timer);
    server.close();
    if (current === self)
      current = null;
    if (!finished) {
      finished = true;
      if (signedIn)
        settle.ok();
      else
        settle.fail(new Error("The sign-in link expired. Start again."));
    }
  };
  const timer = setTimeout(() => close(), ttlMs);
  timer.unref?.();
  try {
    await new Promise((ok, fail) => {
      server.once("error", fail);
      server.listen(0, "127.0.0.1", () => ok());
    });
  } catch {
    clearTimeout(timer);
    return null;
  }
  server.unref();
  const addr = server.address();
  const self = { port: typeof addr === "object" && addr ? addr.port : 0, n, done, close };
  current = self;
  return self;
}
var withHandoff = (startUrl, l) => `${startUrl}?port=${l.port}&n=${l.n}`;

// src/yahoo/session.ts
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
var home = () => process.env.FANTASY_ANALYST_HOME || join(homedir(), ".fantasy-analyst");
var tokenPath = () => join(home(), "yahoo-token.json");
var appPath = () => join(home(), "yahoo-app.json");
var statusPath = () => join(home(), "yahoo-status.json");
function appKeys() {
  const id = process.env.YAHOO_CLIENT_ID || process.env.YAHOO_CONSUMER_KEY;
  const secret = process.env.YAHOO_CLIENT_SECRET || process.env.YAHOO_CONSUMER_SECRET;
  if (id && secret)
    return { clientId: id, clientSecret: secret, source: "environment" };
  const f = readJson(appPath());
  if (f?.client_id && f?.client_secret)
    return { clientId: f.client_id, clientSecret: f.client_secret, source: "file" };
  return null;
}
function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}
function writePrivate(path, data) {
  mkdirSync(home(), { recursive: true, mode: 448 });
  writeFileSync(path, JSON.stringify(data, null, 2) + `
`, { mode: 384 });
  try {
    chmodSync(path, 384);
  } catch {}
}
function loadSignIn() {
  const own = readJson(tokenPath());
  if (own?.refresh_token) {
    const { via, ...tokens } = own;
    return { tokens: { ...tokens, expires_at: tokens.expires_at ?? 0 }, source: "own", via: via === "site" ? "site" : "app" };
  }
  const ext = process.env.YAHOO_OAUTH2_FILE;
  if (ext) {
    const t = readJson(ext);
    if (t?.refresh_token)
      return { tokens: { access_token: t.access_token ?? "", refresh_token: t.refresh_token, expires_at: 0 }, source: "external", via: "app" };
  }
  return null;
}
function saveSignIn(tokens, via = "app") {
  writePrivate(tokenPath(), { ...tokens, via });
}
function signOut() {
  const gone = [];
  for (const p of [tokenPath(), statusPath()])
    if (existsSync(p)) {
      rmSync(p);
      gone.push(p);
    }
  return gone;
}
function readStatus() {
  return readJson(statusPath());
}

// src/yahoo/waiver-run.ts
var BLEND_WINDOWS = ["last7", "last30", "season"];
var RANK_ONLY_WINDOWS = ["last30", "season"];
var MAX_CONSIDER = 5;
var POINTS_SORTS = 3;
var MAX_CATEGORY_SORTS = 8;
var SCREEN_TO = 30;
var RUN_BUDGET_MS = 45000;
var MIN_CALC_MS = 5000;
function positionsCheck(league, roster, candidates) {
  if (!Array.isArray(league.slots) || !league.slots.length)
    return;
  const you = roster.filter((r) => r.status !== "IL" && !parsePositions(r.positions)).map((r) => r.name);
  const fa = [...new Set(candidates.filter((c) => !parsePositions(c.positions)).map((c) => c.name))];
  if (you.length || fa.length)
    throw new AnalysisError(`positions_missing: the league has named lineup slots, and Yahoo sent no positions for ${[
      ...you.length ? [`your roster: ${you.join(", ")}`] : [],
      ...fa.length ? [`free agents: ${fa.join(", ")}`] : []
    ].join("; ")}. Without them a player can only fill a UTIL slot and the result would be wrong, so nothing was run.`);
}
function sortOrder(cats) {
  return targetOrder(cats.filter((c) => c.status !== "decided").map((c) => ({ category: c.category, win_pct: c.win_pct, ...priorityOf(c) }))).map((c) => c.category);
}
function sortsFor(league, open, targets) {
  if (league.format === "points") {
    const w = Object.entries(league.scoring ?? {}).filter(([k, v]) => v > 0 && categoryCode(k)).sort((a, b) => b[1] - a[1]);
    return [...w.slice(0, POINTS_SORTS).map(([k]) => k), "yahoo_rank"];
  }
  const code = (c) => categoryCode(c);
  const want = new Set(targets.map(code));
  const cats = (open ?? (league.categories ?? [])).filter((c) => !["TO", "PF"].includes(code(c) ?? ""));
  const ordered = [...cats.filter((c) => want.has(code(c))), ...cats.filter((c) => !want.has(code(c)))];
  return [...ordered.slice(0, MAX_CATEGORY_SORTS), "yahoo_rank"];
}
async function considered(d, leagueKey, names, notes) {
  if (!names.length)
    return null;
  if (names.length > MAX_CONSIDER)
    throw new AnalysisError(`At most ${MAX_CONSIDER} players can be named at once; ${names.length} were.`);
  const players = [];
  for (const name of names) {
    const hits = await d.reads.search(leagueKey, name);
    const norm = (x) => x.replace(/['\u2019\u2018`\u00b4]/g, "").trim().toLowerCase();
    const exact = hits.filter((h) => norm(h.name) === norm(name));
    const pick = exact.length === 1 ? exact : hits;
    if (pick.length === 0)
      throw new AnalysisError(`names: Yahoo finds no player called "${name}". Ask the user who they meant.`);
    if (pick.length > 1)
      throw new AnalysisError(`names: "${name}" could be ${pick.slice(0, 5).map((h) => h.name).join(" or ")}. Ask the user which one.`);
    const p = pick[0];
    if (p.owner !== null) {
      notes.push(`${p.name} is not available in this league (already on a roster), so he was not checked.`);
      continue;
    }
    players.push({ name: p.name, ...p.positions?.length ? { positions: p.positions } : {}, ...p.injury ? { injury: p.injury } : {}, ...p.on_waivers ? { on_waivers: true } : {} });
  }
  return players.length ? { by: "asked by the user", asked: true, players } : null;
}
function trimWaiver(w, asked) {
  const { card: _c, streaming_card: _s, players_basis: _pb, names: _n, ...rest } = w;
  if (Array.isArray(rest.not_ranked))
    rest.not_ranked = rest.not_ranked.map((u) => ({ add: u.add, reason: u.reason, ...asked.has(String(u.add).toLowerCase()) ? { explanation: u.explanation } : {} }));
  if (Array.isArray(rest.moves))
    rest.moves = rest.moves.map((m) => {
      const { add_basis: b, ...x } = m;
      return b?.role_change ? { ...x, role_change: b.role_change } : x;
    });
  return rest;
}
async function analyzeYahooWaiver(a, d) {
  const today = d.today;
  const t0 = performance.now();
  let calcMs = 0;
  const calc = (r, snap) => {
    const t = performance.now();
    try {
      return runEngine(r, snap);
    } finally {
      calcMs += performance.now() - t;
    }
  };
  let leagueRead;
  const reads = { ...d.reads, league: async (lk, tk) => leagueRead ??= await d.reads.league(lk, tk) };
  const { league, notes: leagueNotes, weekly_add_limit } = await reads.league(a.league_key, a.team_key);
  const notes = [...leagueNotes];
  const windows = a.window ? [a.window] : [...BLEND_WINDOWS];
  const roto = league.format === "roto";
  let request, snapshot, bundled, adds_left, read = { today };
  let open = null;
  const prepared = roto ? null : await prepareYahooMatchup({ team_key: a.team_key, league_key: a.league_key, ...a.availability ? { availability: a.availability } : {}, ...a.weeks ? { weeks: a.weeks } : {} }, { ...d, reads });
  if (prepared?.ready) {
    ({ request, snapshot, bundled } = prepared);
    notes.push(...prepared.notes.filter((n) => !leagueNotes.includes(n)));
    read = { ...prepared.read, matchup: true };
    const used = prepared.m.games?.you?.adds_used;
    if (typeof weekly_add_limit === "number" && used !== undefined)
      adds_left = Math.max(0, weekly_add_limit - used);
    const first = calc(request, snapshot);
    const cats = first.matchup?.category_status?.categories ?? [];
    if (cats.length)
      open = sortOrder(cats);
  } else {
    if (prepared && !prepared.ready) {
      const r = prepared.result;
      notes.push(r.over ? "This matchup period is over, so the moves are scored on the weeks to come." : r.note ? String(r.note) : "No matchup this week, so the moves are scored on the weeks to come.");
    }
    const me = await reads.roster(a.team_key);
    if (!me.players.length)
      return { found: true, analyzed: false, note: "No players on this roster: the league may not have drafted yet, or it is inactive this season." };
    ({ snapshot, bundled } = await d.snapshot());
    request = { league, roster: me.players.map(refOf2), as_of: today, team_name: me.team_name, ...a.availability ? { availability: a.availability } : {} };
    if (roto) {
      const [totals, all] = [await reads.rotoTotals(a.league_key), await reads.allRosters(a.league_key)];
      const byKey = new Map(all.map((t) => [t.team_key, t.players]));
      request.league = { ...request.league, standings: totals.map((t) => t.team_key === a.team_key ? { team: t.team, me: true, totals: t.totals } : { team: t.team, totals: t.totals, roster: (byKey.get(t.team_key) ?? []).map(refOf2) }) };
    } else {
      try {
        const sched = await d.schedule.days(today, typeof league.season_end === "string" ? league.season_end : today);
        if (Object.keys(sched).length)
          request.schedule_days = sched;
      } catch {}
    }
    read = { today, matchup: false };
  }
  const sorts = sortsFor(league, open, a.targets ?? []);
  const freeAgents = async () => {
    if (a.window)
      return reads.freeAgents(a.league_key, sorts, windows);
    const [full, rank] = await Promise.all([reads.freeAgents(a.league_key, sorts, ["last7"]), reads.freeAgents(a.league_key, ["yahoo_rank"], [...RANK_ONLY_WINDOWS])]);
    return { lists: [...full.lists, ...rank.lists], notes: [...new Set([...full.notes, ...rank.notes])] };
  };
  const [fa, asked, mates] = await Promise.all([
    freeAgents(),
    considered(d, a.league_key, a.consider ?? [], notes),
    roto ? Promise.resolve(undefined) : reads.allRosters(a.league_key).catch(() => {
      return;
    })
  ]);
  if (mates) {
    const others = toLeagueRosters(mates, a.team_key);
    if (others.length)
      request.league_rosters = others;
    else
      notes.push("Your leaguemates' rosters could not be read, so moves after this matchup are scored against typical teams.");
  } else if (!roto)
    notes.push("Your leaguemates' rosters could not be read, so moves after this matchup are scored against typical teams.");
  notes.unshift(...fa.notes);
  const lists = [...fa.lists];
  if (asked)
    lists.push(asked);
  positionsCheck(league, request.roster, lists.flatMap((l) => l.players));
  const waiver = {
    candidate_lists: lists,
    ...adds_left !== undefined && !roto ? { adds_left } : {},
    ...a.targets?.length ? { targets: a.targets } : {},
    ...a.punt?.length ? { punt: a.punt } : {},
    ...a.horizon_weeks ? { horizon_weeks: a.horizon_weeks } : {},
    ...a.top ? { top: a.top } : {},
    ...a.rank_by ? { rank_by: a.rank_by } : {},
    ...a.weeks ? { weeks: a.weeks } : {},
    screen_to: SCREEN_TO,
    time_budget_ms: Math.max(MIN_CALC_MS, RUN_BUDGET_MS - (performance.now() - t0))
  };
  request.waiver = waiver;
  const out = finishOut(calc(request, snapshot), snapshot, bundled, today);
  const total = performance.now() - t0;
  const w = out.waiver ?? {};
  const cards = a.cards ? renderCards({ waiver: w }) : {};
  const status = out.matchup?.category_status;
  return {
    found: true,
    waiver: trimWaiver(w, new Set((asked?.players ?? []).map((p) => String(p.name).toLowerCase()))),
    ...status ? { category_status: status } : {},
    ...out.warnings?.length ? { warnings: out.warnings } : {},
    ...out.stale_data ? { stale_data: out.stale_data } : {},
    ...out.snapshot?.source ? { snapshot: out.snapshot } : {},
    ...a.cards ? { cards_html: cards } : {},
    notes,
    read: {
      ...read,
      windows,
      sorts: [...new Set(fa.lists.map((l) => l.by))],
      ...asked ? { asked: asked.players.map((p) => p.name) } : {},
      ...adds_left !== undefined ? { adds_left } : {},
      seconds: { reading: Math.round((total - calcMs) / 100) / 10, calculator: Math.round(calcMs / 100) / 10 }
    }
  };
}

// src/yahoo/team-check-run.ts
var healthyInIl = (players) => players.filter((p) => isIlSlot(p.slot) && p.status === "OK").map((p) => `${p.name} sits in an IL slot but Yahoo lists him healthy, so he counts as an active player: the roster is one over until he is moved back or someone is dropped.`);
function missingPositions(league, mine, others) {
  if (!Array.isArray(league.slots) || !league.slots.some((s) => s !== "UTIL"))
    return null;
  const none = (list) => list.filter((r) => r.status !== "IL" && !parsePositions(r.positions)).map((r) => r.name);
  const parts = [
    ...none(mine).length ? [`your roster: ${none(mine).join(", ")}`] : [],
    ...others.flatMap((t) => none(t.roster).length ? [`${t.team}: ${none(t.roster).join(", ")}`] : [])
  ];
  return parts.length ? `positions_missing: Yahoo sent no positions for ${parts.join("; ")}. The league has named lineup slots, so a player without positions could only fill UTIL and the result would be wrong: no result is shown. Look the player up with yahoo_players; ask the user only if Yahoo has none.` : null;
}
function trimTeamCheck(t) {
  if (t.matchup) {
    const { players_basis: _b, each_category_prob: _p, names, ...m } = t.matchup;
    const odd = Array.isArray(names) ? names.filter((n) => n?.status !== "matched") : [];
    t.matchup = { ...m, ...odd.length ? { names: odd } : {} };
  }
  return t;
}
async function analyzeYahooTeamCheck(a, d) {
  const today = d.today;
  const { league, notes: leagueNotes } = await d.reads.league(a.league_key, a.team_key);
  const notes = [...leagueNotes];
  const all = await d.reads.allRosters(a.league_key);
  const me = all.find((t) => t.team_key === a.team_key);
  if (!me)
    throw new AnalysisError(`Team ${a.team_key} is not in league ${a.league_key}: read yahoo_my_teams for the right keys.`);
  if (!me.players.length)
    return { analyzed: false, note: "No players on your roster: the league may not have drafted yet, or it is inactive this season. There is nothing to check." };
  notes.push(...healthyInIl(me.players));
  const { snapshot, bundled } = await d.snapshot();
  const mine = me.players.map(refOf2);
  applySaid((a.return_dates ?? []).map((x) => ({ ...x, side: "you" })), mine, [], snapshot);
  const roto = league.format === "roto";
  const others = roto || a.league_rank !== false ? toLeagueRosters(all, a.team_key).filter((t) => t.roster.length) : [];
  const stop = missingPositions(league, mine, roto ? [] : others);
  if (stop)
    throw new AnalysisError(stop);
  const request = { league: { ...league }, roster: mine, as_of: today, team_name: me.team_name };
  if (a.punt?.length)
    request.punt = a.punt;
  if (roto) {
    const totals = rotoTotals(await d.reads.standings(a.league_key), scoredCategories(await d.reads.settings(a.league_key)));
    const byKey = new Map(others.map((t) => [t.team_key, t]));
    if (!totals.some((t) => t.team_key === a.team_key))
      throw new AnalysisError("Your team is not in the league's standings, so the roto projection cannot run.");
    request.league.standings = totals.map((t) => t.team_key === a.team_key ? { team: t.team, me: true, totals: t.totals } : { team: t.team, totals: t.totals, roster: byKey.get(t.team_key)?.roster ?? [] });
    request.team_name = totals.find((t) => t.team_key === a.team_key).team;
  } else {
    if (others.length >= 2 && !league.scoring)
      request.league_rosters = others;
    else {
      const d0 = new Date(today + "T00:00:00Z");
      d0.setUTCDate(d0.getUTCDate() - (d0.getUTCDay() + 6) % 7);
      request.matchup = { week_start: d0.toISOString().slice(0, 10) };
      if (others.length)
        request.league_rosters = others;
    }
  }
  const out = finishOut(runEngine(request, snapshot), snapshot, bundled, today);
  const cards = a.cards ? renderCards(out) : undefined;
  if (cards) {
    delete cards.matchup;
    delete cards.lineup;
    delete cards.streaming;
  }
  return {
    analyzed: true,
    analysis: trimTeamCheck(trimResult(out)),
    ...cards ? { cards_html: cards } : {},
    notes,
    read: { today, format: league.format ?? null, team: me.team_name, players: me.players.length, leaguemates: others.length, ...a.punt?.length ? { punt: a.punt } : {} }
  };
}

// src/yahoo/trade-run.ts
var norm3 = (s) => s.trim().toLowerCase();
function refOf3(p) {
  const r = toPlayerRef(p, { ranks: true });
  const out = refOf2(p);
  if (r.rank !== undefined)
    out.rank = r.rank;
  if (r.pct_rostered !== undefined)
    out.pct_rostered = r.pct_rostered;
  return out;
}
function onRoster(typed, roster, snapshot) {
  const exact = roster.find((r) => norm3(r.name) === norm3(typed));
  if (exact)
    return exact;
  const h = resolvePlayer(typed, snapshot.players);
  if (h.status !== "matched")
    return;
  return roster.find((r) => {
    const x = resolvePlayer(r.name, snapshot.players);
    return x.status === "matched" && x.player.id === h.player.id;
  });
}
function namedPartner(partner, teams, myKey) {
  const others = teams.filter((t) => t.team_key !== myKey);
  const hit = others.find((t) => t.team_key === partner) ?? others.find((t) => norm3(t.team_name) === norm3(partner));
  if (hit)
    return hit;
  const part = others.filter((t) => norm3(t.team_name).includes(norm3(partner)));
  if (part.length === 1)
    return part[0];
  if (teams.some((t) => t.team_key === partner && t.team_key === myKey))
    throw new AnalysisError("That is your own team: name the other team in the trade.");
  throw new AnalysisError(`No single team in this league is called "${partner}". The teams: ${others.map((t) => t.team_name).join(", ")}.`);
}
async function analyzeYahooTrade(a, d) {
  const give = (a.give ?? []).map(String).filter((x) => x.trim()), get = (a.get ?? []).map(String).filter((x) => x.trim());
  if (!a.search && (!give.length || !get.length))
    throw new AnalysisError("Name the players the user gives and gets, or set search: true with the other team as partner.");
  const { league, notes: leagueNotes, remaining } = await d.reads.league(a.league_key, a.team_key);
  const notes = [...leagueNotes];
  const roto = league.format === "roto";
  if (roto && a.search)
    throw new AnalysisError("Trade search is not available in a roto league: name the players to give and get.");
  const teams = await d.reads.allRosters(a.league_key);
  const meRaw = teams.find((t) => t.team_key === a.team_key);
  if (!meRaw || !meRaw.players.length)
    return { found: true, analyzed: false, note: "Your team has no players on the roster, so there is no trade to analyse. The league may not have drafted yet, or it is inactive this season." };
  const { snapshot, bundled } = await d.snapshot();
  let partnerRaw;
  if (a.partner)
    partnerRaw = namedPartner(String(a.partner), teams, a.team_key);
  else if (get.length) {
    const holders = get.map((n) => teams.filter((t) => t.team_key !== a.team_key && onRoster(n, t.players.map((p) => ({ name: p.name })), snapshot)));
    const missing = get.filter((_, i) => holders[i].length === 0);
    if (missing.length) {
      const unresolved = unresolvedTradeNames({ give: give.map((name) => ({ name })), get: get.map((name) => ({ name })) }, snapshot.players);
      if (unresolved.length)
        return { found: true, analyzed: false, trade: { mode: "evaluate", unresolved }, notes };
      const onMine = missing.filter((n) => onRoster(n, meRaw.players.map((p) => ({ name: p.name })), snapshot));
      if (onMine.length)
        throw new AnalysisError(`${onMine.join(", ")} ${onMine.length === 1 ? "is" : "are"} already on your roster: a trade can only bring in players from another team.`);
      throw new AnalysisError(`${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} not on any team in this league (a free agent can be added, not traded for).`);
    }
    const keys = new Set(holders.map((h) => h[0].team_key));
    if (keys.size > 1)
      throw new AnalysisError(`The players to get are on different teams (${[...new Set(holders.map((h) => h[0].team_name))].join(", ")}): a trade is with one team.`);
    partnerRaw = holders[0][0];
  } else
    throw new AnalysisError("A trade search needs the other team: pass partner (its name or team key).");
  if (!partnerRaw.players.length)
    return { found: true, analyzed: false, note: `${partnerRaw.team_name} has no players on the roster, so there is no trade to analyse.` };
  const partner = partnerRaw;
  const both = await d.reads.withRanks(a.league_key, [...meRaw.players, ...partner.players]);
  const ranked = new Map(both.map((p) => [p.player_key, p]));
  const mine = meRaw.players.map((p) => refOf3(ranked.get(p.player_key) ?? p));
  const theirs = partner.players.map((p) => refOf3(ranked.get(p.player_key) ?? p));
  for (const x of a.return_dates ?? []) {
    const hit = onRoster(x.name, mine, snapshot) ?? onRoster(x.name, theirs, snapshot);
    if (!hit)
      throw new AnalysisError(`"${x.name}" is not on your roster or ${partner.team_name}'s.`);
    hit.return_date = x.return_date;
  }
  const pick = (names, roster) => names.map((n) => onRoster(n, roster, snapshot) ?? { name: n });
  const giveRefs = pick(give, mine), getRefs = pick(get, theirs);
  const trade = {
    ...giveRefs.length ? { give: giveRefs } : {},
    ...getRefs.length ? { get: getRefs } : {},
    ...a.search ? { search: true } : {},
    ...a.max_players ? { max_players: a.max_players } : {},
    ...a.top ? { top: a.top } : {},
    ...a.punt?.length ? { punt: a.punt } : {},
    ...a.include_low_confidence ? { include_low_confidence: true } : {},
    ...a.horizon ? { horizon: a.horizon } : {},
    ...a.horizon_weeks ? { horizon_weeks: a.horizon_weeks } : {},
    ...a.weeks ? { weeks: a.weeks } : {}
  };
  let request;
  if (roto) {
    const totals = await d.reads.rotoTotals(a.league_key);
    const byKey = new Map(teams.map((t) => [t.team_key, t]));
    const standings = totals.map((t) => {
      const r = byKey.get(t.team_key);
      if (t.team_key === a.team_key)
        return { team: t.team, me: true, totals: t.totals };
      return { team: t.team, totals: t.totals, roster: t.team_key === partner.team_key ? theirs : (r?.players ?? []).map(refOf3) };
    });
    if (!standings.some((s) => s.me))
      throw new AnalysisError("Your team is not in this league's standings.");
    request = {
      league: { ...league, standings },
      roster: mine,
      as_of: d.today,
      team_name: meRaw.team_name,
      trade: { ...trade, partner: totals.find((t) => t.team_key === partner.team_key)?.team ?? partner.team_name }
    };
  } else {
    const others = teams.filter((t) => t.team_key !== a.team_key);
    const dup = (n) => others.filter((t) => t.team_name === n).length > 1;
    const label = new Map(others.map((t) => [t.team_key, dup(t.team_name) ? `${t.team_name} (${t.team_key})` : t.team_name]));
    const league_rosters = others.map((t) => ({ team: label.get(t.team_key), ...t.team_key === partner.team_key ? { partner: true, roster: theirs } : { roster: t.players.map(refOf3) } }));
    const schedule = (remaining ?? []).filter((w) => w.opponent_team_key && label.has(w.opponent_team_key)).map((w) => ({ week_start: w.week_start, opponent: label.get(w.opponent_team_key) }));
    request = {
      league,
      roster: mine,
      as_of: d.today,
      team_name: meRaw.team_name,
      trade: { ...trade, other_roster: theirs, league_rosters, ...schedule.length ? { schedule } : {} }
    };
  }
  const out = finishOut(runEngine(request, snapshot), snapshot, bundled, d.today);
  return {
    found: true,
    partner: partner.team_name,
    ...trimmed(out, a.cards === true),
    notes,
    read: { today: d.today, format: league.format ?? "h2h", your_players: mine.length, partner_players: theirs.length, give: giveRefs.map((r) => r.name), get: getRefs.map((r) => r.name) }
  };
}
function trimmed(out, cards) {
  const all = trimResult(out);
  const t = { ...all.trade ?? {} };
  if (Array.isArray(t.names)) {
    const odd = t.names.filter((n) => n?.status !== "matched");
    if (odd.length)
      t.names = odd;
    else
      delete t.names;
  }
  if (t.mode === "search" && t.players_basis) {
    const named = new Set;
    for (const o of [...t.offers ?? [], ...t.near_misses ?? []])
      for (const s of [o.give, o.get])
        if (typeof s === "string")
          for (const n of s.split(" + "))
            named.add(n);
    t.players_basis = Object.fromEntries(Object.entries(t.players_basis).filter(([k]) => named.has(k)));
  }
  const res = { analysis: { trade: t, ...all.warnings?.length ? { warnings: all.warnings } : {}, ...all.stale_data ? { stale_data: all.stale_data } : {}, ...all.snapshot ? { snapshot: all.snapshot } : {} } };
  if (cards) {
    const c = renderCards(out);
    if (c.trade)
      res.cards_html = { trade: c.trade };
  }
  return res;
}

// src/yahoo/outlook-run.ts
var stop = (note, extra = {}) => ({ found: true, analyzed: false, note, ...extra });
async function analyzeYahooOutlook(a, d) {
  const today = d.today;
  const lg = await d.reads.league(a.league_key, a.team_key);
  const league = lg.league;
  if (league.format === "roto")
    throw new AnalysisError("This is a roto league: it has no weekly matchups or playoff bracket. Use the team check instead.");
  const notes = [...lg.notes];
  const standings = await d.reads.standings(a.league_key);
  if (standings.length && standings.every((t) => t.wins + t.losses + t.ties === 0 && t.rank === null))
    return stop("Every team is 0-0 with no rank: the league may not have drafted yet, or it is inactive this season, so there is no outlook to run.");
  if (!lg.playoffs.teams || !lg.playoffs.first_week)
    return stop("Yahoo shows no playoffs for this league (no playoff teams or first playoff week), so there is no playoff outlook to run.");
  const periods = league.matchup_periods ?? [];
  const endOf = (start) => periods.find((p) => p.start <= start && start <= p.end)?.end ?? addDays3(start, 6);
  const remaining = lg.remaining.filter((w) => endOf(w.week_start) >= today);
  if (!remaining.length)
    return stop("No regular-season matchups are left: the regular season is over.", { playoffs: lg.playoffs });
  const all = await d.reads.rosters(a.league_key);
  const mine = all.find((t) => t.team_key === a.team_key);
  if (!mine?.players.length)
    return stop("Your team has no players on the roster: the league may not have drafted yet, or it is inactive this season.");
  const byKey = new Map(all.map((t) => [t.team_key, t]));
  const { snapshot, bundled } = await d.snapshot();
  const first = remaining[0];
  let soFar;
  let live = "none";
  if (first.week_start < today) {
    const m = await d.reads.matchup(a.team_key);
    if (m.found && m.so_far && m.week_start === first.week_start && m.period_end && today <= m.period_end) {
      let from = today;
      let gl = await d.schedule.gamesLeft(from, m.period_end, today).catch(() => null);
      if (gl?.today?.state === "final") {
        from = addDays3(today, 1);
        gl = from <= m.period_end ? await d.schedule.gamesLeft(from, m.period_end, today).catch(() => null) : { games: {} };
      }
      if (!gl) {
        const games = {};
        for (const [x, teams] of Object.entries(snapshot.schedule?.days ?? {}))
          if (x >= today && x <= m.period_end)
            for (const t of teams)
              games[t] = (games[t] ?? 0) + 1;
        gl = { games };
        notes.push("The live NBA schedule could not be read, so the data file's schedule was used and today's games are counted as still to play.");
      }
      const beforeToday = m.so_far_before_today && gl.today?.state !== "final";
      const score = beforeToday ? fillUntaken(m.so_far_before_today) : fillUntaken(m.so_far);
      if (!beforeToday || playedAny(score.you) || playedAny(score.opponent)) {
        soFar = { ...score, games_left: gl.games };
        live = beforeToday ? "so_far_before_today" : "so_far";
      }
      for (const n of m.notes ?? [])
        if (n !== todayNote(today) && (beforeToday || !n.includes("so_far_before_today leaves")))
          notes.push(n);
    } else
      notes.push("Yahoo sent no live score for the week under way, so it is scored from 0-0.");
  }
  const end = league.season_end;
  const own = snapshot.schedule?.days ?? {};
  const last = Object.keys(own).sort().at(-1);
  let scheduleDays;
  if (end && (!last || last < end)) {
    const from = last && last >= today ? addDays3(last, 1) : today;
    try {
      scheduleDays = await d.schedule.days(from, end);
    } catch {
      notes.push(`The NBA schedule after ${last ?? today} could not be read: those weeks use an average week of games.`);
    }
  }
  const roster = mine.players.map(refOf2);
  const idOf = (n) => {
    const h = resolvePlayer(n, snapshot.players);
    return h.status === "matched" ? h.player.id : null;
  };
  const same = (x, y) => x.toLowerCase() === y.toLowerCase() || idOf(x) !== null && idOf(x) === idOf(y);
  const onMine = (n, what) => {
    const hit = roster.find((p) => same(p.name, n));
    if (!hit)
      throw new AnalysisError(`${what}: "${n}" is not on your roster.`);
    return hit.name;
  };
  const elsewhere = async (n) => {
    for (const t of all) {
      if (t.team_key === a.team_key)
        continue;
      const p = t.players.find((x) => same(x.name, n));
      if (p)
        return refOf2(p);
    }
    const found = await d.reads.search(a.league_key, n);
    const p = found.find((x) => same(x.name, n)) ?? (found.length === 1 ? found[0] : undefined);
    if (!p)
      throw new AnalysisError(`"${n}" was not found in this league on Yahoo${found.length ? ` (closest: ${found.slice(0, 3).map((x) => x.name).join(", ")})` : ""}.`);
    return refOf2(p);
  };
  let move;
  if (a.move) {
    const mv = a.move;
    move = {
      ...mv.add ? { add: await elsewhere(mv.add) } : {},
      ...mv.drop ? { drop: onMine(mv.drop, "drop") } : {},
      ...mv.give?.length ? { give: mv.give.map((n) => onMine(n, "give")) } : {},
      ...mv.get?.length ? { get: await Promise.all(mv.get.map(elsewhere)) } : {}
    };
    if (!move.add && !move.get?.length && !move.drop && !move.give?.length)
      move = undefined;
  }
  for (const r of a.return_dates ?? []) {
    const hit = [...roster, ...move?.add && typeof move.add === "object" ? [move.add] : [], ...move?.get ?? []].find((p) => same(p.name, r.name));
    if (!hit)
      throw new AnalysisError(`return_dates: "${r.name}" is not on your roster or in the move.`);
    hit.return_date = r.return_date;
  }
  const record = standings.find((t) => t.team_key === a.team_key);
  const request = {
    league,
    roster,
    as_of: today,
    ...scheduleDays && Object.keys(scheduleDays).length ? { schedule_days: scheduleDays } : {},
    outlook: {
      record: record ? { wins: record.wins, losses: record.losses, ties: record.ties } : { wins: 0, losses: 0, ties: 0 },
      standings: standings.filter((t) => t.team_key !== a.team_key).map((t) => ({ team: t.team, wins: t.wins, losses: t.losses, ties: t.ties })),
      remaining: remaining.map((w) => {
        const r = w.opponent_team_key ? byKey.get(w.opponent_team_key) : undefined;
        return { week_start: w.week_start, ...w.opponent_name ? { opponent_name: w.opponent_name } : {}, ...r?.players.length ? { opponent: r.players.map(refOf2) } : {} };
      }),
      playoffs: { teams: lg.playoffs.teams, first_week: lg.playoffs.first_week },
      ...soFar ? { so_far: soFar } : {},
      ...move ? { move } : {},
      ...a.weeks ? { weeks: a.weeks } : {},
      ...a.runs ? { runs: a.runs } : {}
    },
    team_name: mine.team_name
  };
  if (!record)
    notes.push("Your team is not in Yahoo's standings: your record was taken as 0-0.");
  const out = finishOut(runEngine(request, snapshot), snapshot, bundled, today);
  const outlook = trimResult({ outlook: out.outlook }).outlook;
  return {
    found: true,
    analyzed: true,
    team_name: mine.team_name,
    record: request.outlook.record,
    outlook,
    ...a.cards && out.outlook?.card ? { cards_html: { outlook: renderCards({ outlook: out.outlook }).outlook } } : {},
    warnings: out.warnings ?? [],
    ...out.stale_data ? { stale_data: out.stale_data } : {},
    ...bundled ? { snapshot: out.snapshot } : {},
    notes,
    read: {
      today,
      weeks_left: remaining.length,
      first_week: first.week_start,
      live_score: live,
      opponents_read: request.outlook.remaining.filter((w) => w.opponent).length,
      ...scheduleDays ? { schedule_read_from_nba: Object.keys(scheduleDays).length } : {},
      ...move ? { move } : {}
    }
  };
}

// src/schedule.ts
var FIX = { WSH: "WAS", NY: "NYK", GS: "GSW", NO: "NOP", SA: "SAS", UTAH: "UTA" };
var dates = (from, to) => {
  const out = [];
  for (let d = new Date(from + "T00:00:00Z");d <= new Date(to + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + 1))
    out.push(d.toISOString().slice(0, 10));
  if (out.length > 400)
    throw new Error("range longer than 400 days");
  return out;
};
function espnSchedule(fetcher = (u) => fetch(u, { signal: AbortSignal.timeout(20000) })) {
  const events = async (date) => {
    const res = await fetcher(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=${date.replaceAll("-", "")}`);
    if (!res.ok)
      throw new Error(`schedule request failed for ${date}: ${res.status}`);
    return (await res.json()).events ?? [];
  };
  const teamsOf = (e) => (e.competitions?.[0]?.competitors ?? []).map((c) => FIX[c.team.abbreviation] ?? c.team.abbreviation);
  return {
    async days(from, to) {
      const out = {};
      for (const d of dates(from, to)) {
        const teams = new Set((await events(d)).flatMap(teamsOf));
        if (teams.size)
          out[d] = [...teams].sort();
      }
      return out;
    },
    async gamesLeft(from, to, today) {
      const games = {};
      let state;
      for (const d of dates(from, to)) {
        const ev = await events(d);
        if (d === today) {
          const st = ev.map((e) => e.status?.type?.state);
          state = st.length === 0 ? "no_games" : st.every((x) => x === "post") ? "final" : st.every((x) => x === "pre") ? "not_started" : "in_progress";
        }
        for (const e of ev)
          for (const t of teamsOf(e))
            games[t] = (games[t] ?? 0) + 1;
      }
      return { games, ...state ? { today: { date: today, state } } : {} };
    }
  };
}

// src/snapshot-load.ts
import { readFileSync as readFileSync2, realpathSync } from "node:fs";
var same2 = (a, b) => {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return false;
  }
};
var STATUS_MAX_AGE_HOURS = 36;
function withStatusTable(snapshot, doc, now = new Date) {
  if (!doc || doc.source !== "espn" || !Array.isArray(doc.players) || !doc.players.length || typeof doc.as_of !== "string")
    return snapshot;
  const asOf = Date.parse(doc.as_of);
  if (!Number.isFinite(asOf) || asOf > now.getTime() + 5 * 60000 || now.getTime() - asOf > STATUS_MAX_AGE_HOURS * 3600000)
    return snapshot;
  const current = snapshot.injuries?.fetched_at ? Date.parse(snapshot.injuries.fetched_at) : NaN;
  if (Number.isFinite(current) && current >= asOf)
    return snapshot;
  const players = doc.players.filter((p) => p && typeof p.name === "string" && p.name && p.status !== "HEALTHY").map((p) => ({
    name: p.name,
    team: p.team ?? null,
    espn_id: p.espn_id != null ? String(p.espn_id) : null,
    status: p.status_raw ?? null,
    fantasy_status: p.fantasy_status ?? null,
    return_date: p.return_date ?? null,
    body_part: p.body_part ?? null,
    reported: p.reported_at ?? null
  }));
  if (!players.length)
    return snapshot;
  return { ...snapshot, injuries: { source: "espn", fetched_at: doc.as_of, players } };
}
var statusUrlFor = (src) => src.startsWith("https://") && src.endsWith("/snapshot.json") ? src.slice(0, -"snapshot.json".length) + "player_status.json" : null;
async function fetchStatus(url) {
  if (!url)
    return null;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}
async function loadSnapshot(src, bundledPath) {
  if (!src.startsWith("https://"))
    return { snapshot: JSON.parse(readFileSync2(src, "utf8")), bundled: same2(src, bundledPath) };
  const status = fetchStatus(statusUrlFor(src));
  try {
    const r = await fetch(src, { signal: AbortSignal.timeout(20000) });
    if (!r.ok)
      throw new Error(`could not download the snapshot (HTTP ${r.status})`);
    const snapshot = await r.json();
    return { snapshot: withStatusTable(snapshot, await status), bundled: false };
  } catch (e) {
    let local;
    try {
      local = JSON.parse(readFileSync2(bundledPath, "utf8"));
    } catch {
      throw e;
    }
    return { snapshot: local, bundled: true };
  }
}

// src/yahoo/read-tools.ts
var ATTRIBUTION = "Fantasy data provided by Yahoo Fantasy (https://sports.yahoo.com/fantasy/)";
var NOT_STARTED = "Every team is 0-0 with no rank: the league may not have drafted yet, or it is inactive this season. Do not run the outlook here.";
var notStarted = (rows) => rows.length > 0 && rows.every((t) => t.wins + t.losses + t.ties === 0 && t.rank === null);
var EMPTY_ROSTER = "No players on this roster: the league may not have drafted yet, or it is inactive this season.";
var SORT_STAT = {
  MIN: 2,
  FGA: 3,
  FGM: 4,
  "FG%": 5,
  FTA: 6,
  FTM: 7,
  "FT%": 8,
  "3PA": 9,
  "3PM": 10,
  "3P%": 11,
  PTS: 12,
  OREB: 13,
  DREB: 14,
  REB: 15,
  AST: 16,
  STL: 17,
  BLK: 18,
  TO: 19,
  "A/T": 20,
  PF: 21,
  DD: 27,
  TD: 28
};
var WINDOWS = { last7: "lastweek", last30: "lastmonth", season: "season" };
var s = (type, description, extra = {}) => ({ type, description, ...extra });
var obj = (properties, required = []) => ({ type: "object", properties, required, additionalProperties: false });
var LEAGUE = s("string", "Yahoo league key, e.g. 466.l.12345 (from yahoo_my_teams).");
var TEAM = s("string", "Yahoo team key, e.g. 466.l.12345.t.3 (from yahoo_my_teams).");
var ymd2 = (d) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : undefined;
var easternToday = (now = new Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
var gameKeyOf = (leagueKey) => leagueKey.split(".l.")[0];
async function myTeams(y) {
  const teams = parseMyTeams(await y.get("/users;use_login=1/games;game_keys=nba/teams"));
  const leagues = parseMyLeagues(await y.get("/users;use_login=1/games;game_keys=nba/leagues"));
  const byKey = new Map(leagues.map((l) => [l.league_key, l]));
  return teams.map((t) => {
    const l = byKey.get(t.league_key);
    return {
      league_key: t.league_key,
      league_name: l?.name ?? t.league_key,
      team_key: t.team_key,
      team_name: t.team_name,
      teams: l?.num_teams ?? null,
      format: formatOf(l?.scoring_type ?? "") ?? l?.scoring_type ?? null,
      season: l?.season ?? null
    };
  });
}
async function leagueOf(y, leagueKey, teamKey, matchups) {
  const settings = await y.get(`/league/${assertLeagueKey(leagueKey)}/settings`);
  const weeks = parseGameWeeks(await y.get(`/game/${gameKeyOf(assertLeagueKey(leagueKey))}/game_weeks`));
  const linked = linkedLeague(settings, weeks);
  const sched = matchups ?? (teamKey ? await y.get(`/team/${assertTeamKey(teamKey)}/matchups`) : undefined);
  if (sched)
    linked.league.matchup_periods = teamPeriods(sched);
  else
    linked.notes.push("Two-week periods are Yahoo's NBA-wide weeks: pass team_key to read this league's own schedule.");
  return { settings, weeks, linked };
}
async function roster(y, teamKey, date) {
  const path = `/team/${assertTeamKey(teamKey)}/roster`;
  if (ymd2(date))
    return parseRoster(await y.get(`${path};date=${date}`));
  try {
    return parseRoster(await y.get(`${path};date=${easternToday()}`));
  } catch {
    return parseRoster(await y.get(path));
  }
}
async function teamsRoster(y, teamKeys, date) {
  const parsed = await y.get(`/teams;team_keys=${teamKeys.map(assertTeamKey).join(",")}/roster;date=${date}`);
  return new Map(arr(parsed?.fantasy_content?.teams?.team).map((team) => {
    const r = parseRoster({ fantasy_content: { team } });
    return [r.team_key, r.players];
  }));
}
async function readPlayed(y, you, opponent, from, to) {
  const out = { you: 0, opponent: 0 };
  for (let day = from;day <= to; day = addDays(day, 1))
    for (const [side, key] of [["you", you], ["opponent", opponent]])
      out[side] += gamesPlayed(await y.get(`/team/${assertTeamKey(key)}/roster;date=${day}/players/stats;type=date;date=${day}`));
  return out;
}
async function allRosters(y, leagueKey) {
  const path = `/league/${assertLeagueKey(leagueKey)}/teams/roster`;
  try {
    return parseAllRosters(await y.get(`${path};date=${easternToday()}`));
  } catch {
    return parseAllRosters(await y.get(path));
  }
}
var healthyInIl2 = (players) => players.filter((p) => isIlSlot(p.slot) && p.status === "OK").map((p) => `${p.name} sits in an IL slot but Yahoo lists him healthy, so he counts as an active player: the roster is one over until he is moved back or someone is dropped.`);
async function withRanks(y, leagueKey, players) {
  const extra = new Map;
  for (let i = 0;i < players.length; i += 25) {
    const keys = players.slice(i, i + 25).map((p) => p.player_key).filter((k) => /^\d+\.p\.\d+$/.test(k));
    if (!keys.length)
      continue;
    const got = parseLeaguePlayers(await y.get(`/league/${assertLeagueKey(leagueKey)}/players;player_keys=${keys.join(",")};out=percent_owned,ranks`));
    for (const p of got)
      extra.set(p.player_key, p);
  }
  return players.map((p) => {
    const e = extra.get(p.player_key);
    return e ? { ...p, ranks: e.ranks, percent_owned: e.percent_owned, percent_owned_delta: e.percent_owned_delta } : p;
  });
}
async function freeAgentLists(y, leagueKey, sorts, window2, status) {
  const notes = [];
  const asked = [];
  for (const by of sorts) {
    let sort;
    if (by === "yahoo_rank" || by === "pct_rostered")
      sort = "AR";
    else {
      const code = categoryCode(by);
      const id = code ? SORT_STAT[code] : undefined;
      if (id === undefined) {
        notes.push(`"${by}" is not a category Yahoo can sort by: skipped.`);
        continue;
      }
      sort = String(id);
      if (code === "TO" || code === "PF") {
        notes.push(`${by} is lower-is-better: a list sorted by fewest is players who have not played, so it was skipped (the other lists cover it).`);
        continue;
      }
    }
    asked.push({ by, sort });
  }
  const lists = await Promise.all(asked.map(async ({ by, sort }) => {
    const players = parseLeaguePlayers(await y.get(`/league/${leagueKey}/players;status=${status};sort=${sort};sort_type=${WINDOWS[window2]};count=25;out=percent_owned,ranks,ownership`));
    return {
      by: sort === "AR" ? "yahoo_rank" : by,
      window: window2,
      players: players.map((p) => ({ ...toPlayerRef(p, { ranks: true }), ...p.ownership === "waivers" ? { on_waivers: true } : {} }))
    };
  }));
  return { lists, notes };
}
async function freeAgentsOver(y, leagueKey, sorts, windows, status) {
  const each = await Promise.all(windows.map((w) => freeAgentLists(y, leagueKey, sorts, w, status)));
  return { lists: each.flatMap((r) => r.lists), notes: [...new Set(each.flatMap((r) => r.notes))] };
}
var APOS = /['’‘`´]/g;
var HAS_APOS = /['’‘`´]/;
async function searchPlayers(y, leagueKey, name) {
  const clean = name.replace(/[^\p{L}\p{N} .'’‘`´-]/gu, "").trim();
  if (!clean)
    return null;
  const words = clean.split(/\s+/);
  const q = HAS_APOS.test(clean) ? words.filter((w) => !HAS_APOS.test(w)).sort((a, b) => b.length - a.length)[0] ?? clean.replace(APOS, "") : clean;
  const found = parseLeaguePlayers(await y.get(`/league/${assertLeagueKey(leagueKey)}/players;search=${encodeURIComponent(q)};out=percent_owned,ranks,ownership`));
  if (q === clean)
    return found;
  const norm = (x) => x.replace(APOS, "").toLowerCase();
  const whole = found.filter((p) => norm(p.name).includes(norm(clean)));
  return whole.length ? whole : found;
}
var SNAPSHOT_URL = "https://storage.googleapis.com/fantasy-survivors-analyst-data/snapshot.json";
var depsOverride;
var bundledSnapshot = "";
var setBundledSnapshot = (path) => {
  bundledSnapshot = path;
};
var runDeps = () => ({
  schedule: espnSchedule(),
  snapshot: () => loadSnapshot(SNAPSHOT_URL, bundledSnapshot),
  today: easternToday(),
  ...depsOverride
});
function readsFor(y) {
  return {
    matchup: (t, week) => READ_TOOLS.find((x) => x.name === "yahoo_matchup").run({ team_key: t, games_played: true, ...week ? { week } : {} }, y),
    roster: (t, date) => roster(y, t, date),
    rosters: (keys, date) => teamsRoster(y, keys, date),
    league: async (leagueKey, t) => {
      const l = await leagueOf(y, leagueKey, t);
      return { league: l.linked.league, notes: l.linked.notes, weekly_add_limit: l.linked.card.weekly_add_limit, card: l.linked.card };
    },
    freeAgents: (leagueKey, sorts, windows) => freeAgentsOver(y, leagueKey, sorts, windows ?? ["last7"], "FA"),
    allRosters: (leagueKey) => allRosters(y, leagueKey),
    standings: (leagueKey) => y.get(`/league/${assertLeagueKey(leagueKey)}/standings`),
    settings: (leagueKey) => y.get(`/league/${assertLeagueKey(leagueKey)}/settings`)
  };
}
var READ_TOOLS = [
  {
    name: "yahoo_my_teams",
    description: "The signed-in user's Yahoo NBA teams this season: league key, league name, team key, team name, number of teams, format. 2 Yahoo calls.",
    inputSchema: obj({}),
    yahoo: true,
    async run(_a, y) {
      return { teams: await myTeams(y) };
    }
  },
  {
    name: "yahoo_league",
    description: "A league's settings, ready for every analyze.mjs request's `league` (teams, roster_spots, slots, il_slots, format, categories or scoring, matchup_periods, season_end, playoffs, trade_review, lineup_lock) plus the rest of the league card. Pass the user's team_key so two-week periods come from this league's own schedule. Read it live each session instead of saving it. 3 Yahoo calls (2 without team_key).",
    inputSchema: obj({ league_key: LEAGUE, team_key: TEAM }, ["league_key"]),
    yahoo: true,
    async run(a, y) {
      return (await leagueOf(y, String(a.league_key), a.team_key ? String(a.team_key) : undefined)).linked;
    }
  },
  {
    name: "yahoo_roster",
    description: `One team's roster for a date (default today): each player with positions, IL slot as status "IL", the injury tag (Yahoo O -> OUT; Q, GTD, DTD and unknown codes are questionable), Yahoo's own status words and body part, and a news flag. with_ranks adds Yahoo's season rank and % rostered (for trades; 1 more call per 25 players). Use for the user's team, a trade partner or an opponent.`,
    inputSchema: obj({ team_key: TEAM, date: s("string", "YYYY-MM-DD; default today."), with_ranks: s("boolean", "Add rank and pct_rostered (trades).") }, ["team_key"]),
    yahoo: true,
    async run(a, y) {
      const teamKey = String(a.team_key);
      const r = await roster(y, teamKey, a.date);
      const players = a.with_ranks ? await withRanks(y, leagueKeyOf(teamKey), r.players) : r.players;
      const notes = players.length ? healthyInIl2(players) : [EMPTY_ROSTER];
      return { team_key: r.team_key, team_name: r.team_name, roster: players.map((p) => toPlayerRef(p, { ranks: Boolean(a.with_ranks) })), notes };
    }
  },
  {
    name: "yahoo_league_rosters",
    description: "Every other team's roster in the league in one call, as the team check's `league_rosters` (team name, player names with positions, IL, injury tag; no stats). Players keep their positions and slot, so a team read here can be an opponent without losing them. Also lists the team keys, for reading one team with yahoo_roster.",
    inputSchema: obj({ league_key: LEAGUE, my_team_key: TEAM }, ["league_key", "my_team_key"]),
    yahoo: true,
    async run(a, y) {
      const all = await allRosters(y, String(a.league_key));
      return { league_rosters: toLeagueRosters(all, String(a.my_team_key)), teams: all.map((t) => ({ team_key: t.team_key, team: t.team_name, players: t.players.length })) };
    }
  },
  {
    name: "yahoo_matchup",
    description: "The user's matchup for a week (default the current one): opponent name and roster, week_start, period_end (two-week periods), and the live score banked so far for both sides as `matchup.so_far.you` / `.opponent` (made and attempted shots when Yahoo sends them). When today's games already have stats, also `so_far_before_today` (the score without today): use it, with games_left counted from today, unless every game today is final (games-left.mjs prints `today.state`). games_left still comes from skills/matchup/scripts/games-left.mjs. `games`: live and remaining games and Yahoo's completed count, which includes starters who sat out; with games_played true also the games actually played and each stat per game played (2 more calls per day so far). For a win chance use yahoo_analyze_matchup instead. 2 Yahoo calls (4 during a game day).",
    inputSchema: obj({ team_key: TEAM, week: s("integer", "Matchup week number; default the current week."), games_played: s("boolean", "true: count the games actually played (per-game questions).") }, ["team_key"]),
    yahoo: true,
    async run(a, y) {
      const teamKey = assertTeamKey(String(a.team_key));
      const week = Number.isInteger(a.week) && a.week > 0 ? Number(a.week) : undefined;
      const path = week ? `/league/${leagueKeyOf(teamKey)}/scoreboard;week=${week}` : `/league/${leagueKeyOf(teamKey)}/scoreboard`;
      const m = linkedMatchup(await y.get(path), teamKey, week);
      if (!m)
        return { found: false, note: "No matchup for this team that week (a bye, or the playoffs are over)." };
      const opp = m.opponent_team_key ? await roster(y, m.opponent_team_key) : null;
      const notes = [...m.notes];
      const today = easternToday();
      let beforeToday;
      if (m.so_far && m.status === "midevent" && m.opponent_team_key && m.week_start && m.period_end && m.week_start <= today && today <= m.period_end) {
        const tYou = dayStats(await y.get(`/team/${teamKey}/stats;type=date;date=${today}`));
        const tOpp = dayStats(await y.get(`/team/${assertTeamKey(m.opponent_team_key)}/stats;type=date;date=${today}`));
        if (playedAny(tYou) || playedAny(tOpp)) {
          const a = withoutToday(m.so_far.you, tYou), b = withoutToday(m.so_far.opponent, tOpp);
          beforeToday = { you: a.stats, opponent: b.stats };
          notes.push(todayNote(today));
          const lost = [...new Set([...a.lost, ...b.lost])];
          if (lost.length)
            notes.push(`Yahoo sent only ${lost.join(", ")} (no made/attempted), so so_far_before_today leaves ${lost.length === 1 ? "it" : "them"} out.`);
        }
      }
      if (opp && opp.players.length === 0 && !m.so_far)
        notes.push(`${EMPTY_ROSTER} The matchup has no stats yet.`);
      if (m.so_far && m.so_far.you.fgm === undefined && m.so_far.you.fg_pct !== undefined)
        notes.push("Yahoo sent shooting percentages only: the live score is estimated.");
      else if (!m.so_far && m.status !== "preevent")
        notes.push("Yahoo sent no live stats for this matchup.");
      const played = a.games_played && m.so_far && m.opponent_team_key && m.week_start && m.period_end ? await readPlayed(y, teamKey, m.opponent_team_key, m.week_start, today < m.period_end ? today : m.period_end) : null;
      return {
        found: true,
        week: m.week,
        week_start: m.week_start,
        period_end: m.period_end,
        status: m.status,
        today,
        games: gamesBlock(m.games, played, m.so_far),
        opponent_name: m.opponent_name,
        opponent_team_key: m.opponent_team_key,
        opponent: opp ? opp.players.map((p) => toPlayerRef(p)) : null,
        so_far: m.so_far,
        ...beforeToday ? { so_far_before_today: beforeToday } : {},
        notes
      };
    }
  },
  {
    name: "yahoo_analyze_matchup",
    description: "The whole matchup analysis in one call, done in code (issue #168): reads both rosters with positions, each side's real set lineup for every day left, the live score, the games played and the games left from Yahoo and the NBA schedule, runs the calculator, and returns its result. `games`: for each side the games actually played, Yahoo's own count (`yahoo_completed`, which includes starters who sat out), live and remaining, and each stat per game played. Use it for any Yahoo matchup question instead of reading rosters and retyping them into analyze.mjs. `plays` answers the OUT-players question (`analysis.matchup.out_players`); `scenarios`, `lineup` and `availability` are what only the user knows. With `cards` true the drawn cards come back as HTML in `cards_html`: show each exactly as written. A finished matchup returns `final` (the categories won and lost) and the totals. A player with no position stops the run and is named. Coming days not set on Yahoo yet are named in `notes` and use the best lineup. Takes 15 to 45 seconds (1 Yahoo call a second).",
    inputSchema: obj({
      team_key: TEAM,
      week: s("integer", "Matchup week number; default the current week."),
      scenarios: s("array", `The user's assumptions, e.g. [{"name":"Player","returns":"2026-12-18"}, {"side":"opponent","name":"Player","out_until":"2026-12-17"}].`, { items: { type: "object" } }),
      lineup: s("array", "Names of the starters the user sets, when different from the lineup on Yahoo.", { items: { type: "string" } }),
      availability: s("object", "{exclude:[names], doubtful:[names]} from what the user says."),
      plays: s("array", "[{name, plays:true|false}] for each OUT player not in an IL slot, after asking the user.", { items: { type: "object" } }),
      return_dates: s("array", '[{name, side?: "you"|"opponent", return_date: "YYYY-MM-DD"}] when the user says when a player is back. Otherwise an OUT player with no date takes ESPN\'s published return date from the data file when ESPN has one (output `espn_return_dates`; say "ESPN return date").', { items: { type: "object" } }),
      start: s("array", 'Daily leagues: players to start, [{name, days: ["YYYY-MM-DD"]}].', { items: { type: "object" } }),
      bench: s("array", "Daily leagues: players to sit, same shape.", { items: { type: "object" } }),
      streaming: s("boolean", "true: also read the free agents in the categories still open and rank streaming pickups, with the adds left this week."),
      targets: s("array", "Streaming: categories the user is going for.", { items: { type: "string" } }),
      keep: s("array", "Streaming: players never to drop.", { items: { type: "string" } }),
      cards: s("boolean", "true when the chat can draw visuals: also returns the cards as HTML in cards_html."),
      weeks: s("integer", "Simulated weeks (default 10000).")
    }, ["team_key"]),
    yahoo: true,
    async run(a, y) {
      const teamKey = assertTeamKey(String(a.team_key));
      const reads = readsFor(y);
      const side = (p) => p.side === "you" || p.side === "opponent" ? { side: p.side } : {};
      return analyzeYahooMatchup({
        team_key: teamKey,
        league_key: leagueKeyOf(teamKey),
        ...Number.isInteger(a.week) ? { week: Number(a.week) } : {},
        ...Array.isArray(a.scenarios) ? { scenarios: a.scenarios } : {},
        ...Array.isArray(a.lineup) ? { lineup: a.lineup.map(String) } : {},
        ...a.availability && typeof a.availability === "object" ? { availability: a.availability } : {},
        ...Array.isArray(a.plays) ? { plays: a.plays.map((p) => ({ name: String(p.name), ...side(p), plays: Boolean(p.plays) })) } : {},
        ...Array.isArray(a.return_dates) ? { return_dates: a.return_dates.map((p) => {
          if (!ymd2(p.return_date))
            throw new AnalysisError(`return_dates: "${String(p.return_date)}" is not a date (YYYY-MM-DD).`);
          return { name: String(p.name), ...side(p), return_date: String(p.return_date) };
        }) } : {},
        ...a.cards === true ? { cards: true } : {},
        ...a.streaming === true ? { streaming: true } : {},
        ...Array.isArray(a.start) ? { start: a.start } : {},
        ...Array.isArray(a.bench) ? { bench: a.bench } : {},
        ...Array.isArray(a.targets) ? { targets: a.targets.map(String) } : {},
        ...Array.isArray(a.keep) ? { keep: a.keep.map(String) } : {},
        ...Number.isInteger(a.weeks) ? { weeks: Number(a.weeks) } : {}
      }, { reads, ...runDeps() });
    }
  },
  {
    name: "yahoo_analyze_trade",
    description: "The whole trade analysis in one call, done in code (issue #174): reads every roster in the league with positions, IL and injury tags, Yahoo's rank and % rostered for both sides (and in a roto league the standings), finds the other team, builds the calculator's request and runs it. Use it for any Yahoo trade question instead of reading rosters and retyping them into analyze.mjs. Pass only what the user says: `give` and `get` as they named the players (the other team is the one that has every `get` player, or name it in `partner`), `search` true with `partner` for trade ideas (`give` / `get` then name players every offer must include; `max_players` for packages), a stated `punt`, `return_dates`. A name that matches no single player comes back unscored as `trade.unresolved`: ask which player. With `cards` true the trade card comes back as HTML in `cards_html.trade`: show it exactly as written. Takes 5 to 60 seconds.",
    inputSchema: obj({
      team_key: TEAM,
      partner: s("string", "The other team: its name as Yahoo shows it, or its team key. Needed for a search; for an evaluation, found from the get players when left out."),
      give: s("array", "Players the user gives, as they named them.", { items: { type: "string" } }),
      get: s("array", "Players the user gets, as they named them.", { items: { type: "string" } }),
      search: s("boolean", "true: search offers with the partner (give / get then mean players every offer must include)."),
      max_players: s("integer", "Search: the most players a side may have (1 to 3, default 1)."),
      top: s("integer", "Search: how many offers (default 5)."),
      punt: s("array", "Only categories the user has stated they punt.", { items: { type: "string" } }),
      include_low_confidence: s("boolean", "Search: also offer swaps bringing a player with few games this season (only when the user asks)."),
      horizon: s("string", '"weeks" only when the user asks about the next few weeks alone; default the rest of the season.', { enum: ["season", "weeks"] }),
      horizon_weeks: s("integer", "Near-term weeks shown beside the rest of the season (default 2, at most 4)."),
      return_dates: s("array", '[{name, return_date: "YYYY-MM-DD"}] when the user says when a player is back. Otherwise an OUT player with no date takes ESPN\'s published return date from the data file when ESPN has one (output `espn_return_dates`; say "ESPN return date").', { items: { type: "object" } }),
      cards: s("boolean", "true when the chat can draw visuals: also returns the trade card as HTML in cards_html."),
      weeks: s("integer", "Simulated weeks per score (default 6000).")
    }, ["team_key"]),
    yahoo: true,
    async run(a, y) {
      const teamKey = assertTeamKey(String(a.team_key));
      const leagueKey = leagueKeyOf(teamKey);
      const strs = (x) => Array.isArray(x) ? x.map(String) : undefined;
      const int = (x) => Number.isInteger(x) && Number(x) > 0 ? Number(x) : undefined;
      const base = readsFor(y);
      const reads = {
        league: async (lk, t) => {
          const sched = await y.get(`/team/${assertTeamKey(t)}/matchups`);
          const { linked } = await leagueOf(y, lk, t, sched);
          return { league: linked.league, notes: linked.notes, remaining: remainingMatchups(sched, t, linked.card.playoffs.start_week) };
        },
        allRosters: base.allRosters,
        withRanks: (lk, players) => withRanks(y, lk, players),
        rotoTotals: async (lk) => rotoTotals(await base.standings(lk), scoredCategories(await base.settings(lk)))
      };
      const { schedule: _s, ...deps } = runDeps();
      return analyzeYahooTrade({
        team_key: teamKey,
        league_key: leagueKey,
        ...typeof a.partner === "string" && a.partner.trim() ? { partner: a.partner.trim() } : {},
        ...strs(a.give) ? { give: strs(a.give) } : {},
        ...strs(a.get) ? { get: strs(a.get) } : {},
        ...a.search === true ? { search: true } : {},
        ...int(a.max_players) ? { max_players: int(a.max_players) } : {},
        ...int(a.top) ? { top: int(a.top) } : {},
        ...strs(a.punt) ? { punt: strs(a.punt) } : {},
        ...a.include_low_confidence === true ? { include_low_confidence: true } : {},
        ...a.horizon === "weeks" || a.horizon === "season" ? { horizon: a.horizon } : {},
        ...int(a.horizon_weeks) ? { horizon_weeks: int(a.horizon_weeks) } : {},
        ...Array.isArray(a.return_dates) ? { return_dates: a.return_dates.map((p) => {
          if (!ymd2(p.return_date))
            throw new AnalysisError(`return_dates: "${String(p.return_date)}" is not a date (YYYY-MM-DD).`);
          return { name: String(p.name), return_date: String(p.return_date) };
        }) } : {},
        ...a.cards === true ? { cards: true } : {},
        ...int(a.weeks) ? { weeks: int(a.weeks) } : {}
      }, { reads, ...deps });
    }
  },
  {
    name: "yahoo_team_check",
    description: "The whole team check in one call, done in code (issue #172): reads the league's settings and every team's roster from Yahoo (yours with positions, IL slots and injury tags; in a roto league also every team's season totals from the standings), builds the calculator's request, runs it and returns a trimmed result in `analysis` (percentiles in `ranking` and `percentile_basis`, the week win chance in `matchup`, the rank among the leaguemates in `league_rank`; roto: `team_check`). Use it for any Yahoo team check instead of reading rosters and retyping them into analyze.mjs. `punt` and `return_dates` are what only the user says. With `cards` true the team-check card (and in roto the standings card) come back as HTML in `cards_html`: show each exactly as written. A player with no position stops the run and is named. About 5 Yahoo calls (7 in roto), 5 to 15 seconds.",
    inputSchema: obj({
      team_key: TEAM,
      punt: s("array", "Categories the user says they punt (their own choice; never suggest one).", { items: { type: "string" } }),
      return_dates: s("array", '[{name, return_date: "YYYY-MM-DD"}] when the user says when one of their players is back. Otherwise an OUT player with no date takes ESPN\'s published return date from the data file when ESPN has one (output `espn_return_dates`; say "ESPN return date").', { items: { type: "object" } }),
      league_rank: s("boolean", "false: skip the leaguemates' rosters (no rank in the league). Default true."),
      cards: s("boolean", "true when the chat can draw visuals: also returns the cards as HTML in cards_html.")
    }, ["team_key"]),
    yahoo: true,
    async run(a, y) {
      const teamKey = assertTeamKey(String(a.team_key));
      return analyzeYahooTeamCheck({
        team_key: teamKey,
        league_key: leagueKeyOf(teamKey),
        ...Array.isArray(a.punt) && a.punt.length ? { punt: a.punt.map(String) } : {},
        ...Array.isArray(a.return_dates) ? { return_dates: a.return_dates.map((p) => {
          if (!ymd2(p.return_date))
            throw new AnalysisError(`return_dates: "${String(p.return_date)}" is not a date (YYYY-MM-DD).`);
          return { name: String(p.name), return_date: String(p.return_date) };
        }) } : {},
        ...a.league_rank === false ? { league_rank: false } : {},
        ...a.cards === true ? { cards: true } : {}
      }, { reads: readsFor(y), ...runDeps() });
    }
  },
  {
    name: "yahoo_analyze_waiver",
    description: "The whole waiver check in one call, done in code (issue #173): reads your roster with positions, this week's matchup (live score, real opponent, set lineups) and the free-agent lists itself, sorted by the categories still open in the matchup (every category without one; the top scoring stats in a points league) plus Yahoo's rank, each over the last 7 days, last 30 days and season, then ordered by each player's blended value, works out the adds left this week, runs the calculator, and returns the ranked pickups with their best drop. Use it for any Yahoo pickup, drop or streaming-spot question instead of reading lists and retyping them into analyze.mjs. Pass only what the user says: `targets`, a stated `punt`, players they are thinking of adding (`consider`, looked up on Yahoo by name), `availability`. Roto leagues read every team's totals and roster too. With `cards` true the waiver and streaming cards come back as HTML in `cards_html`: show each exactly as written. A player with no position stops the run and is named; a name Yahoo cannot pin to one player stops it with the choices. Screens every candidate on a short run and measures the best 30 in full, so it usually takes 30 to 50 seconds; `read.seconds` says how long reading and the calculator took.",
    inputSchema: obj({
      team_key: TEAM,
      targets: s("array", "Categories the user says they are going for.", { items: { type: "string" } }),
      punt: s("array", "Categories the user has STATED they punt (never suggest one).", { items: { type: "string" } }),
      consider: s("array", `Players the user is thinking of adding, by name (at most ${MAX_CONSIDER}).`, { items: { type: "string" }, maxItems: MAX_CONSIDER }),
      availability: s("object", "{exclude:[names], doubtful:[names]} from what the user says."),
      window: s("string", "Only when the user asks for one window: last7 (the 7 days through yesterday), last30 or season. Default: all three, merged and ordered by each player's blended value (issue #214).", { enum: ["last7", "last30", "season"] }),
      horizon_weeks: s("integer", "Weeks the moves are scored over, this week first (default 2, at most 4)."),
      rank_by: s("string", 'Default (live matchup): ranked by this matchup. "horizon" only when the user asks about the weeks after this matchup.', { enum: ["horizon", "this_matchup"] }),
      top: s("integer", "How many moves to return (default 8)."),
      cards: s("boolean", "true when the chat can draw visuals: also returns the cards as HTML in cards_html."),
      weeks: s("integer", "Simulated weeks (default 10000).")
    }, ["team_key"]),
    yahoo: true,
    async run(a, y) {
      const teamKey = assertTeamKey(String(a.team_key));
      const leagueKey = leagueKeyOf(teamKey);
      const window2 = a.window in WINDOWS ? a.window : undefined;
      const base = readsFor(y);
      const reads = {
        ...base,
        matchup: (t, week) => READ_TOOLS.find((x) => x.name === "yahoo_matchup").run({ team_key: t, ...week ? { week } : {} }, y),
        freeAgents: (lk, sorts, windows) => freeAgentsOver(y, lk, sorts, windows ?? [window2 ?? "last7"], "A"),
        rotoTotals: async (lk) => rotoTotals(await base.standings(lk), scoredCategories(await base.settings(lk))),
        search: async (lk, name) => {
          const found = await searchPlayers(y, lk, name);
          return (found ?? []).slice(0, 5).map((p) => {
            const r = toPlayerRef(p);
            return {
              name: p.name,
              ...r.positions ? { positions: r.positions } : {},
              ...r.injury ? { injury: r.injury } : {},
              ...p.ownership === "waivers" ? { on_waivers: true } : {},
              owner: p.ownership === "team" ? p.owner_team_key ?? "team" : null
            };
          });
        }
      };
      const list = (v) => Array.isArray(v) ? v.map(String) : undefined;
      return analyzeYahooWaiver({
        team_key: teamKey,
        league_key: leagueKey,
        ...window2 ? { window: window2 } : {},
        ...list(a.targets) ? { targets: list(a.targets) } : {},
        ...list(a.punt) ? { punt: list(a.punt) } : {},
        ...list(a.consider) ? { consider: list(a.consider) } : {},
        ...a.availability && typeof a.availability === "object" ? { availability: a.availability } : {},
        ...Number.isInteger(a.horizon_weeks) ? { horizon_weeks: Number(a.horizon_weeks) } : {},
        ...a.rank_by === "this_matchup" || a.rank_by === "horizon" ? { rank_by: a.rank_by } : {},
        ...Number.isInteger(a.top) ? { top: Number(a.top) } : {},
        ...Number.isInteger(a.weeks) ? { weeks: Number(a.weeks) } : {},
        ...a.cards === true ? { cards: true } : {}
      }, { reads, ...runDeps() });
    }
  },
  {
    name: "yahoo_free_agents",
    description: "Available players in the user's league, one list per sort, ready for `waiver.candidate_lists` or `matchup.daily.stream.candidate_lists`. `sorts`: category names as the league names them (each list sorted by that stat over the window) and/or \"yahoo_rank\" (Yahoo's actual rank over the window, the fallback list). Windows (checked live, issue #142): last7 = the 7 days through yesterday, last30 = the 30 days through yesterday (Yahoo's day, Pacific time), not fantasy weeks or calendar months; today's games are never in them. 25 players per list, 1 Yahoo call per list. Each player has positions, injury tag, rank, pct_rostered and whether he is on waivers.",
    inputSchema: obj({
      league_key: LEAGUE,
      sorts: s("array", 'Category names and/or "yahoo_rank".', { items: { type: "string" }, maxItems: 10 }),
      window: s("string", "last7 (default: the 7 days through yesterday), last30 (30 days through yesterday) or season.", { enum: ["last7", "last30", "season"] }),
      free_agents_only: s("boolean", "true: free agents only, no players on waivers (streaming).")
    }, ["league_key", "sorts"]),
    yahoo: true,
    async run(a, y) {
      const leagueKey = assertLeagueKey(String(a.league_key));
      const window2 = a.window in WINDOWS ? a.window : "last7";
      const status = a.free_agents_only ? "FA" : "A";
      const { lists, notes } = await freeAgentLists(y, leagueKey, (Array.isArray(a.sorts) ? a.sorts : []).slice(0, 10).map(String), window2, status);
      return { candidate_lists: lists, notes };
    }
  },
  {
    name: "yahoo_players",
    description: "Look up players by name in the league's context: Yahoo status and body part, news flag, season rank, % rostered and who has him (free agent, waivers, or which team). Up to 10 names, 1 Yahoo call each.",
    inputSchema: obj({ league_key: LEAGUE, names: s("array", "Player names.", { items: { type: "string" }, maxItems: 10 }) }, ["league_key", "names"]),
    yahoo: true,
    async run(a, y) {
      const leagueKey = assertLeagueKey(String(a.league_key));
      const out = [];
      for (const name of (Array.isArray(a.names) ? a.names : []).slice(0, 10).map(String)) {
        const found = await searchPlayers(y, leagueKey, name);
        if (!found)
          continue;
        out.push({ query: name, matches: found.slice(0, 5).map((p) => ({ ...toPlayerRef(p, { ranks: true }), owner: p.ownership === "team" ? p.owner_team_key : p.ownership })) });
      }
      return { players: out };
    }
  },
  {
    name: "yahoo_standings",
    description: "League standings: each team's rank and record (outlook `standings`, `record`). In a roto league also each team's season totals by category, ready for `league.standings` (add rosters from yahoo_league_rosters and mark your team me: true). 1 Yahoo call (2 in roto).",
    inputSchema: obj({ league_key: LEAGUE }, ["league_key"]),
    yahoo: true,
    async run(a, y) {
      const leagueKey = assertLeagueKey(String(a.league_key));
      const parsed = await y.get(`/league/${leagueKey}/standings`);
      const scoring = String(parsed?.fantasy_content?.league?.scoring_type ?? "");
      const out = { standings: linkedStandings(parsed) };
      if (notStarted(out.standings))
        out.notes = [NOT_STARTED];
      if (formatOf(scoring) === "roto") {
        const settings = await y.get(`/league/${leagueKey}/settings`);
        out.roto_totals = rotoTotals(parsed, scoredCategories(settings));
      }
      return out;
    }
  },
  {
    name: "yahoo_analyze_outlook",
    description: "The whole season outlook in one call, done in code (issue #175): reads the user's record, every team's record, the remaining regular-season matchups with each opponent's roster (positions kept), the playoffs, the live score of the week under way and the NBA schedule, runs the calculator, and returns `outlook` (projected wins, playoff, seed, bye and title chances, each remaining week's win chance). Use it for any Yahoo playoff or outlook question instead of yahoo_outlook plus analyze.mjs. `move` compares a change by names only (add/drop or give/get): every player is read from Yahoo. `return_dates` are what the user says about a player's return. With `cards` true the outlook card comes back as HTML in `cards_html.outlook`: show it exactly as written. A league not started, with no playoffs or with the regular season over returns `analyzed: false` and a plain `note`. A player with no position stops the run and is named. Takes 20 to 90 seconds.",
    inputSchema: obj({
      team_key: TEAM,
      move: s("object", "A change to compare, names only: {add, drop} or {give: [names], get: [names]}.", { properties: { add: { type: "string" }, drop: { type: "string" }, give: { type: "array", items: { type: "string" } }, get: { type: "array", items: { type: "string" } } }, additionalProperties: false }),
      return_dates: s("array", '[{name, return_date: "YYYY-MM-DD"}] when the user says when one of their players (or one the move brings in) is back.', { items: { type: "object" } }),
      cards: s("boolean", "true when the chat can draw visuals: also returns the outlook card as HTML in cards_html.outlook."),
      weeks: s("integer", "Simulated weeks per remaining week (default 2000)."),
      runs: s("integer", "Simulated seasons (default 5000).")
    }, ["team_key"]),
    yahoo: true,
    async run(a, y) {
      const teamKey = assertTeamKey(String(a.team_key));
      const shared = readsFor(y);
      const reads = {
        league: async (leagueKey, t) => {
          const sched = await y.get(`/team/${assertTeamKey(t)}/matchups`);
          const { linked } = await leagueOf(y, leagueKey, t, sched);
          return { league: linked.league, notes: linked.notes, playoffs: { teams: linked.card.playoffs.teams, first_week: linked.card.playoffs.first_week }, remaining: remainingMatchups(sched, t, linked.card.playoffs.start_week) };
        },
        standings: async (leagueKey) => linkedStandings(await shared.standings(leagueKey)),
        rosters: shared.allRosters,
        matchup: (t) => READ_TOOLS.find((x) => x.name === "yahoo_matchup").run({ team_key: t }, y),
        search: async (leagueKey, name) => await searchPlayers(y, leagueKey, name) ?? []
      };
      const names = (v) => Array.isArray(v) ? v.map(String) : undefined;
      const mv = a.move && typeof a.move === "object" ? a.move : undefined;
      return analyzeYahooOutlook({
        team_key: teamKey,
        league_key: leagueKeyOf(teamKey),
        ...mv ? { move: { ...mv.add ? { add: String(mv.add) } : {}, ...mv.drop ? { drop: String(mv.drop) } : {}, ...names(mv.give) ? { give: names(mv.give) } : {}, ...names(mv.get) ? { get: names(mv.get) } : {} } } : {},
        ...Array.isArray(a.return_dates) ? { return_dates: a.return_dates.map((p) => {
          if (!ymd2(p.return_date))
            throw new AnalysisError(`return_dates: "${String(p.return_date)}" is not a date (YYYY-MM-DD).`);
          return { name: String(p.name), return_date: String(p.return_date) };
        }) } : {},
        ...a.cards === true ? { cards: true } : {},
        ...Number.isInteger(a.weeks) ? { weeks: Number(a.weeks) } : {},
        ...Number.isInteger(a.runs) ? { runs: Number(a.runs) } : {}
      }, { reads, ...runDeps() });
    }
  },
  {
    name: "yahoo_outlook",
    description: "What the outlook reads, as raw lists, for a request built by hand (pasted or checked by the user): the user's record, every other team's record, the remaining regular-season matchups with each opponent's name and roster, and the playoffs. For the outlook itself use yahoo_analyze_outlook instead. 5 Yahoo calls.",
    inputSchema: obj({ team_key: TEAM }, ["team_key"]),
    yahoo: true,
    async run(a, y) {
      const teamKey = assertTeamKey(String(a.team_key));
      const leagueKey = leagueKeyOf(teamKey);
      const sched = await y.get(`/team/${teamKey}/matchups`);
      const { linked } = await leagueOf(y, leagueKey, teamKey, sched);
      const standings = linkedStandings(await y.get(`/league/${leagueKey}/standings`));
      const remaining = remainingMatchups(sched, teamKey, linked.card.playoffs.start_week);
      const rosters = new Map((await allRosters(y, leagueKey)).map((t) => [t.team_key, t]));
      const me = standings.find((t) => t.team_key === teamKey);
      if (notStarted(standings))
        linked.notes.unshift(NOT_STARTED);
      return {
        league: linked.league,
        outlook: {
          record: me ? { wins: me.wins, losses: me.losses, ties: me.ties } : null,
          standings: standings.filter((t) => t.team_key !== teamKey).map((t) => ({ team: t.team, wins: t.wins, losses: t.losses, ties: t.ties })),
          remaining: remaining.map((m) => {
            const r = m.opponent_team_key ? rosters.get(m.opponent_team_key) : undefined;
            return { week_start: m.week_start, ...m.opponent_name ? { opponent_name: m.opponent_name } : {}, ...r ? { opponent: r.players.map((p) => toPlayerRef(p)) } : {} };
          }),
          playoffs: { teams: linked.card.playoffs.teams, first_week: linked.card.playoffs.first_week }
        },
        notes: linked.notes
      };
    }
  }
];
function retry401(y, waitMs = 1000) {
  return {
    async get(path) {
      try {
        return await y.get(path);
      } catch (e) {
        if (!(e instanceof Error) || !/^Yahoo error 401\b/.test(e.message))
          throw e;
        await new Promise((r) => setTimeout(r, waitMs));
        return y.get(path);
      }
    }
  };
}

// src/yahoo/tools.ts
var REDIRECT = "oob";

class NotSignedIn extends Error {
}
setBundledSnapshot(fileURLToPath(new URL("../../team-check/data/snapshot.json", import.meta.url)));
var WAIT_MS = 120000;
var finishWithSite = (_site, tokens) => saveSignIn(tokens, "site");
var TOOLS = [
  {
    name: "yahoo_connection",
    description: "Whether the Yahoo connector is set up and signed in. No Yahoo call. Start here.",
    inputSchema: obj({}),
    yahoo: false,
    async run() {
      const keys = appKeys();
      const site = brokerBase();
      const sign = loadSignIn();
      const route = keys ? `your own Yahoo app (${keys.source})` : site ? "Yahoo sign-in through the League History site" : null;
      return {
        route: route ?? "none: no Yahoo app keys and the sign-in site is turned off",
        signed_in: Boolean(sign),
        next: !route ? "Fall back to reading Yahoo pages (reading-a-league.md)." : !sign ? "Call yahoo_sign_in." : "Call yahoo_my_teams."
      };
    }
  },
  {
    name: "yahoo_sign_in",
    description: "Step 1 of a one-time Yahoo sign-in: returns a link. The user opens it, signs in to Yahoo and approves read-only Fantasy Sports access. With `connects_by_itself` true the sign-in then finishes on its own (the page hands it back to this computer): call yahoo_finish_sign_in with no code, which waits for it. Otherwise, or if the user pastes a code anyway, call yahoo_finish_sign_in with the code.",
    inputSchema: obj({}),
    yahoo: false,
    async run() {
      const keys = appKeys();
      if (keys)
        return {
          url: buildAuthorizeUrl({ clientId: keys.clientId, redirectUri: REDIRECT, state: "fantasy-analyst" }),
          tell_user: "Open this link, sign in to Yahoo, approve read-only Fantasy Sports access, and paste the code Yahoo shows here."
        };
      const site = brokerBase();
      if (!site)
        throw new Error("No Yahoo sign-in route (no app keys, and the sign-in site is turned off): read Yahoo pages instead.");
      const lb = await startLoopback(async (code) => {
        finishWithSite(site, await freshViaBroker(site, await brokerExchange(site, code)));
      });
      if (lb)
        return {
          url: withHandoff(brokerStartUrl(site), lb),
          connects_by_itself: true,
          tell_user: "Open this link, sign in to Yahoo and approve read-only Fantasy Sports access. It connects by itself: come back here when the page says Yahoo is connected. If it shows a code instead, paste the code here. The site only swaps the code for your sign-in and keeps nothing."
        };
      return {
        url: brokerStartUrl(site),
        connects_by_itself: false,
        tell_user: "Open this link, sign in to Yahoo and approve read-only Fantasy Sports access. The page then shows a code: paste it here. The site only swaps the code for your sign-in and keeps nothing."
      };
    }
  },
  {
    name: "yahoo_finish_sign_in",
    description: "Step 2 of the Yahoo sign-in: exchanges the code the user pasted for a sign-in kept on this computer only (~/.fantasy-analyst, private to the user), then lists the user's NBA teams. With no code, waits (up to 2 minutes) for the sign-in to connect by itself after yahoo_sign_in returned connects_by_itself.",
    inputSchema: obj({ code: s("string", "The code Yahoo showed after approval. Leave out to wait for the sign-in to connect by itself.") }),
    yahoo: false,
    async run(args) {
      const raw = args.code === undefined || args.code === null ? "" : String(args.code).trim();
      if (!raw) {
        const lb = pendingLoopback();
        if (!lb)
          throw new Error("No sign-in is waiting: call yahoo_sign_in first, or pass the code the page showed.");
        let timer;
        const waited = await Promise.race([
          lb.done.then(() => "done"),
          new Promise((ok) => {
            timer = setTimeout(() => ok("timeout"), WAIT_MS);
          })
        ]).finally(() => clearTimeout(timer));
        if (waited === "timeout")
          return { signed_in: false, waiting: true, tell_user: "Not connected yet. Finish the Yahoo page (sign in, Agree); if it shows a code, paste it here." };
        const saved = loadSignIn();
        if (!saved)
          throw new Error("The sign-in did not save. Start again.");
        const client = new YahooClient({ tokens: saved.tokens, clientId: "site", clientSecret: "" });
        return { signed_in: true, teams: await myTeams(client) };
      }
      const code = raw;
      if (!/^[A-Za-z0-9._~-]{4,200}$/.test(code))
        throw new Error("That does not look like a Yahoo code: paste exactly what Yahoo showed.");
      const keys = appKeys();
      const site = keys ? null : brokerBase();
      if (!keys && !site)
        throw new Error("No Yahoo sign-in route.");
      const tokens = keys ? await exchangeCode({ clientId: keys.clientId, clientSecret: keys.clientSecret, redirectUri: REDIRECT, code }) : await freshViaBroker(site, await brokerExchange(site, code));
      saveSignIn(tokens, keys ? "app" : "site");
      pendingLoopback()?.close(true);
      const client = new YahooClient({ tokens, clientId: keys?.clientId ?? "site", clientSecret: keys?.clientSecret ?? "" });
      return { signed_in: true, teams: await myTeams(client) };
    }
  },
  {
    name: "yahoo_sign_out",
    description: "Deletes the Yahoo sign-in and the saved status-alert state from this computer.",
    inputSchema: obj({}),
    yahoo: false,
    async run() {
      return { removed: signOut().length > 0 };
    }
  },
  ...READ_TOOLS,
  {
    name: "yahoo_status_changes",
    description: "Status alerts for the user's own players: what changed since the last check (a new status such as O or GTD, a player back to healthy, a new Yahoo news flag, players added or dropped). The first check only records. Keeps the user's own players' status codes on this computer for at most 30 days. 1 Yahoo call.",
    inputSchema: obj({ team_key: TEAM }, ["team_key"]),
    yahoo: true,
    async run(a, y) {
      const teamKey = assertTeamKey(String(a.team_key));
      const r = await roster(y, teamKey);
      const now = new Date().toISOString();
      const file = readStatus();
      const teams = {};
      for (const [k, v] of Object.entries(file?.teams ?? {}))
        if (Date.parse(now) - Date.parse(v.checked) < 30 * 86400000)
          teams[k] = v;
      const { changes, state, first_check } = statusChanges(teams[teamKey] ?? null, teamKey, r.players, now);
      teams[teamKey] = state;
      writePrivate(statusPath(), { teams });
      return { first_check, changes, checked: state.checked, ...r.players.length ? {} : { notes: [EMPTY_ROSTER] } };
    }
  }
];
async function runTool(name, args, getter) {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool)
    throw new Error(`Unknown tool ${name}`);
  if (!tool.yahoo)
    return tool.run(args ?? {}, getter);
  if (getter)
    return { ...await tool.run(args ?? {}, getter), attribution: ATTRIBUTION };
  const keys = appKeys();
  const sign = loadSignIn();
  const site = brokerBase();
  if (!sign)
    throw new NotSignedIn(keys || site ? "Not signed in to Yahoo: call yahoo_sign_in." : "No Yahoo sign-in route: read Yahoo pages instead (reading-a-league.md).");
  let tokens = sign.tokens;
  const viaSite = sign.via === "site" || !keys;
  if (viaSite) {
    if (!site)
      throw new NotSignedIn("The Yahoo sign-in site is turned off: read Yahoo pages instead (reading-a-league.md).");
    tokens = await freshViaBroker(site, tokens);
  }
  const client = new YahooClient({ tokens, clientId: keys?.clientId ?? "site", clientSecret: keys?.clientSecret ?? "" });
  try {
    return { ...await tool.run(args ?? {}, retry401(client)), attribution: ATTRIBUTION };
  } finally {
    const t = client.getTokens();
    if (t.access_token !== sign.tokens.access_token || t.refresh_token !== sign.tokens.refresh_token)
      saveSignIn(t, viaSite ? "site" : "app");
  }
}

// src/yahoo/server.ts
var SERVER = { name: "fantasy-analyst-yahoo-league-reader", title: "Yahoo league reader for Fantasy Analyst", version: "0.1.0" };
var PROTOCOL = "2025-06-18";
var send = (m) => {
  process.stdout.write(JSON.stringify(m) + `
`);
};
var reply = (id, result) => send({ jsonrpc: "2.0", id, result });
var fail = (id, code, message) => send({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
function errorText(e) {
  const msg = e instanceof Error ? e.message : String(e);
  return msg.replace(/(access_token|refresh_token|client_secret)["'=:\s]+[^\s"',&]+/gi, "$1=…").slice(0, 400);
}
async function handle(m) {
  if (m.id === undefined)
    return;
  switch (m.method) {
    case "initialize": {
      const asked = typeof m.params?.protocolVersion === "string" ? m.params.protocolVersion : PROTOCOL;
      return reply(m.id, {
        protocolVersion: asked,
        capabilities: { tools: {} },
        serverInfo: SERVER,
        instructions: "Yahoo Fantasy basketball, read-only, live. Start with yahoo_connection. Show Yahoo data only in this chat; do not save it."
      });
    }
    case "ping":
      return reply(m.id, {});
    case "tools/list":
      return reply(m.id, { tools: TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, annotations: { readOnlyHint: !["yahoo_finish_sign_in", "yahoo_sign_out"].includes(t.name) } })) });
    case "tools/call": {
      const name = String(m.params?.name ?? "");
      if (!TOOLS.some((t) => t.name === name))
        return fail(m.id, -32602, `Unknown tool ${name}`);
      try {
        const out = await runTool(name, m.params?.arguments ?? {});
        return reply(m.id, { content: [{ type: "text", text: JSON.stringify(out) }] });
      } catch (e) {
        const text = e instanceof NotSignedIn || e instanceof AnalysisError ? e.message : `Yahoo read failed: ${errorText(e)}. Fall back to reading Yahoo pages (reading-a-league.md).`;
        return reply(m.id, { content: [{ type: "text", text }], isError: true });
      }
    }
    default:
      return fail(m.id, -32601, `Method not found: ${m.method}`);
  }
}
function serve() {
  const rl = createInterface({ input: process.stdin });
  rl.on("line", (line) => {
    if (!line.trim())
      return;
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      return fail(null, -32700, "Parse error");
    }
    handle(m).catch((e) => fail(m.id, -32603, errorText(e)));
  });
}

// src/yahoo/main.ts
serve();
