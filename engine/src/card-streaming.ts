import { CSS, TEAM_CSS, cap, esc, num, signed } from "./card";
import { horizonLabel } from "./card-waiver";
import type { DailyOutput } from "./daily";
import type { WaiverOutput } from "./analyze";

/**
 * The streaming card: the best use of the user's adds, exactly as the engine chose it (nothing recomputed). Two sources:
 * `daily.streaming` (daily-lock matchup: the engine's best streamer, added on a given day and kept for the rest of the week, with
 * the next ones it ranked) and `waiver.best_use_of_adds` (the group of adds the engine picked within the adds left, in its order).
 * Advice only: the user makes the moves on the league site.
 */
export interface StreamingCard {
  kind: "streaming";
  source: "daily" | "waiver";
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
  }[];
  /** "games this week", "games this period", "games left this week". */
  games_label: string;
  /** Daily only: the next streamers the engine ranked, each instead of the plan's add (one add each), at most four. */
  alternatives: { add: string; drop: string | null; delta_points: number; games: number }[];
  /** Only with a stated punt (waiver): the week win chance with the punted categories counted as lost, with the plan, and its change. */
  punt?: { punted: string[]; after: number; delta_points: number };
  /** When the plan does not help, or no add is left: the plain sentence the card shows instead of a plan. */
  none?: string;
  /** Only warnings that change what a number means. */
  notes: string[];
}

const MAX_ALTERNATIVES = 4;

export interface DailyStreamingContext { teamName?: string; weekLabel?: string; scheduleIncomplete?: boolean }

/** From `daily.streaming`: undefined when the request had no `daily.stream`. */
export function buildDailyStreamingCard(d: DailyOutput, c: DailyStreamingContext): StreamingCard | undefined {
  const s = d.streaming;
  if (!s) return undefined;
  const helping = s.moves.filter((m) => m.delta_points > 0);
  const noAdds = s.adds_left === 0;
  const top = noAdds ? undefined : helping[0];
  const notes: string[] = [];
  if (c.scheduleIncomplete) notes.push("The NBA schedule for this week still has games with a team to be announced, so some game counts may be low.");
  return {
    kind: "streaming", source: "daily",
    header: { team: c.teamName ?? "Your team", period: c.weekLabel ?? "this week" },
    adds: { used: top ? 1 : 0, ...(s.adds_left !== undefined ? { left: s.adds_left } : {}) },
    headline: { label: d.label, before: s.baseline_week_win_pct, ...(top ? { after: top.week_win_pct, delta_points: top.delta_points } : {}) },
    plan: top ? [{ add: top.add, drop: top.drop, date: s.add_date, games: top.days_played.length, game_days: top.days_played }] : [],
    games_label: "games left this week",
    alternatives: top ? helping.slice(1, 1 + MAX_ALTERNATIVES).map((m) => ({ add: m.add, drop: m.drop, delta_points: m.delta_points, games: m.days_played.length })) : [],
    ...(noAdds ? { none: "You have no adds left this week." } : !top ? { none: "No streamer raises your week win chance." } : {}),
    notes,
  };
}

export interface WaiverStreamingContext { teamName?: string; periodWeeks: number[] }

/** From `waiver.best_use_of_adds`: undefined when the request gave no `adds_left`. */
export function buildWaiverStreamingCard(o: WaiverOutput, c: WaiverStreamingContext): StreamingCard | undefined {
  const b = o.best_use_of_adds;
  if (!b) return undefined;
  const horizon = horizonLabel(c.periodWeeks);
  const helps = b.moves.length > 0 && b.delta_points > 0;
  const within = horizon === "this week" || horizon === "this matchup period" ? horizon : `over the ${horizon}`;
  const notes: string[] = [];
  if (o.schedule_incomplete) notes.push("The NBA schedule for these weeks still has games with a team to be announced, so some game counts may be low.");
  return {
    kind: "streaming", source: "waiver",
    header: { team: c.teamName ?? "Your team", period: horizon },
    adds: { used: helps ? b.moves.length : 0, left: b.adds_left },
    headline: { label: "week win chance", before: o.baseline_week_win_pct, ...(helps ? { after: b.week_win_pct, delta_points: b.delta_points } : {}) },
    plan: helps ? b.moves.map((m) => ({ add: m.add, drop: m.drop, ...(o.games_source === "schedule" ? { games: m.add_games } : {}) })) : [],
    games_label: (c.periodWeeks[0] ?? 1) !== 1 ? "games this period" : "games this week",
    alternatives: [],
    ...(helps && b.punt_fit && o.punt_fit ? { punt: { punted: o.punt_fit.punted, after: b.punt_fit.week_win_pct, delta_points: b.punt_fit.delta_points } } : {}),
    ...(b.adds_left === 0 ? { none: "You have no adds left this week." } : !helps ? { none: `No add raises your win chance ${within}.` } : {}),
    notes,
  };
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (d: string) => { const t = new Date(d + "T00:00:00Z"); return `${WEEKDAYS[t.getUTCDay()]} ${MONTHS[t.getUTCMonth()]} ${t.getUTCDate()}`; };
const weekday = (d: string) => WEEKDAYS[new Date(d + "T00:00:00Z").getUTCDay()]!;
const dir = (d: number) => (d > 0 ? "fa-up" : d < 0 ? "fa-down" : "");
const dropText = (drop: string | null) => (drop === null ? "open roster spot" : `drop ${esc(drop)}`);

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

/** The streaming card as a self-contained HTML fragment, in the same look as the other cards. */
export function renderStreamingCard(card: StreamingCard): string {
  const h = card.header, hl = card.headline, a = card.adds;
  const pill = card.none
    ? (a.left !== undefined ? `${a.left} add${a.left === 1 ? "" : "s"} left` : "adds")
    : `uses ${a.used}${a.left !== undefined ? ` of ${a.left}` : ""} add${(a.left ?? a.used) === 1 ? "" : "s"}${a.left !== undefined ? " left" : ""}`;
  let html = `<div class="fa-head"><span>${esc(h.team)} · ${esc(card.source === "daily" ? `streaming, ${h.period}` : `best use of adds, ${h.period}`)}</span><span class="fa-pill">${esc(pill)}</span></div>`;
  if (hl.after === undefined) {
    html += `<div class="fa-big">${hl.before}%</div><div class="fa-label">${esc(cap(hl.label))} as the roster stands</div>`;
    html += `<div class="fa-sub"></div><div class="fa-wnone">${esc(card.none ?? "")}</div>`;
  } else {
    const d = hl.delta_points!;
    html += `<div class="fa-big"><span class="fa-was">${hl.before}%</span> → ${hl.after}%<span class="fa-chg ${dir(d)}">${signed(d)} points</span></div>` +
      `<div class="fa-label">${esc(cap(hl.label))}: now → with the plan</div>`;
    html += card.punt
      ? `<div class="fa-sub"><span>With your stated punt (${esc(card.punt.punted.join(", "))}) <b>${card.punt.after}%</b> <b class="${dir(card.punt.delta_points)}">${signed(card.punt.delta_points)}</b></span></div>`
      : `<div class="fa-sub"></div>`;
    html += `<div class="fa-rowlabel">${card.plan.length === 1 ? "The move" : "The moves, in order"}</div><div class="fa-plan">` + card.plan.map((p, i) => {
      const when = p.date ? day(p.date) : `${i + 1}`;
      const days = p.game_days?.length ? `<div class="fa-gdays">${p.game_days.map((g) => `<span>${weekday(g)}</span>`).join("")}</div>` : "";
      const games = p.games !== undefined ? `<b>${num(p.games)}</b> <small>${esc(card.games_label)}</small>` : "";
      return `<span class="fa-when">${esc(when)}</span><div class="fa-what">Add ${esc(p.add)} <span class="fa-was">→ ${dropText(p.drop)}</span>${days}</div><span class="fa-g">${games}</span>`;
    }).join("") + `</div>`;
    if (card.alternatives.length) {
      html += `<div class="fa-rowlabel" style="margin-top:14px">Or instead, ranked next (week win chance change)</div><div class="fa-alts">` + card.alternatives.map((x) =>
        `<span>${esc(x.add)} <span class="fa-wdrop">→ ${dropText(x.drop)}</span></span><span class="fa-n fa-m">${x.games} games</span><span class="fa-n ${dir(x.delta_points)}">${signed(x.delta_points)}</span>`).join("") + `</div>`;
    }
  }
  const notes = card.notes.length ? `<ul class="fa-notes">${card.notes.map((n) => `<li>${esc(cap(n))}</li>`).join("")}</ul>` : "";
  return `<div class="fa-card"><style>${CSS.trim()}${TEAM_CSS}${STREAM_CSS}</style>${html}${notes}</div>`;
}
