import { CARD_CSS, TBD_NOTE, TEAM_CARD_CSS, signed, signedWins, toneOf } from "./card";
import { addDays } from "./availability";
import { ilFullNote } from "./ilroom";
import { periodAt, type MatchupPeriod } from "./period";
import type { OutlookInput, OutlookOutput } from "./outlook";

// ---------------------------------------------------------------------------------------------------------------------
// Outlook card: the rest of the season and the playoffs, read from the outlook output the engine already returns (nothing
// recomputed). Same look as the matchup, team-check and trade cards.

/**
 * The outlook card: exactly the numbers the inline visual shows. The playoff chance with projected wins, the bye and title
 * chances, the chance of each seed, one box per remaining matchup with its win chance, and the move when one was asked.
 * Without standings there are no playoff numbers: projected wins lead.
 */
export interface OutlookCard {
  kind: "outlook";
  header: {
    /** The team's name as the league shows it; "Your team" when none was given. */
    team: string;
    /** The league format, in plain words: "9 categories", "8 categories" or "points". */
    format: string;
    /** Record so far: "5–3" or "5–3–1". */
    record: string;
    /** Current place by record ("4th of 12", "tied 4th of 12"), when standings were given. */
    standing?: string;
  };
  /** Projected final regular-season wins (record so far plus the rest of the season). Each-category leagues: category wins. */
  projected_wins: number;
  /** Each-category leagues (issue #51): the projected final category record, whole numbers, "120–100–6". */
  projected_record?: string;
  /** Needs standings. */
  playoffs?: {
    make_pct: number;
    /** Only when the bracket gives byes. */
    bye_pct?: number;
    title_pct: number;
    /** Chance of each playoff seed 1..N, then of missing the playoffs. */
    seeds: { label: string; pct: number; in: boolean }[];
  };
  /** One box per remaining matchup, in order. A two-week period is one box with both weeks' dates. */
  weeks: { start: string; end: string; opponent: string; typical: boolean; win_pct: number; tone: "win" | "loss" | "even";
    /** Each-category leagues (issue #51): expected categories won that week, of `categories`, and the most likely result. */
    expected_categories?: number; categories?: number; most_likely?: string;
    /** Issue #78: the matchup period under way: from the live score ("live") or from 0-0 ("fresh", shown "fresh week"). */
    current?: "live" | "fresh" }[];
  /** `outlook.move`: before → after, with the engine's own deltas. */
  move?: {
    label: string;
    /** Each-category leagues (issue #51): category wins, and the records before and after. */
    wins: { before: number; after: number; delta: number };
    records?: { before: string; after: string };
    playoff?: { before: number; after: number; delta: number };
    title?: { before: number; after: number; delta: number };
    /**
     * Issue #77: the move brings in a player tagged OUT with no return date. The rows above assume him back `back_next_week`;
     * these, back `return_date` (out a month). Your own roster is as in the headline either way.
     */
    /** Issue #80: the trade card's IL-full line. */
    il_full?: string;
    /** Issue #186: why the title chance moves apart from the projected wins (playoff rounds against a typical team). */
    title_note?: string;
    out_a_month?: { players: string[]; back_next_week: string; return_date: string; wins: { before: number; after: number; delta: number };
      records?: { before: string; after: string }; playoff?: { before: number; after: number; delta: number }; title?: { before: number; after: number; delta: number } };
  };
  /** Issue #52: your players tagged OUT with no return date: the headline assumes them back next week; the same numbers with them out a month. */
  out_a_month?: { players: string[]; back_next_week: string; return_date: string; projected_wins: number; projected_record?: string; make_pct?: number; title_pct?: number };
  /** Only notes that change what a number means. */
  notes: string[];
}

export interface OutlookCardContext {
  /** The team's name (a label only). */
  teamName?: string;
  /** "9 categories", "8 categories" or "points". */
  format: string;
  /** The league's matchup periods (issue #43): a two-week period's box shows both weeks. */
  periods?: MatchupPeriod[];
}

const ordinal = (n: number) => {
  const m = n % 100, s = m >= 11 && m <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${s}`;
};

/** Current place by record (a tie counts half a win), with today's tiebreak values settling ties where both are known. */
function standingOf(inp: OutlookInput): string | undefined {
  const others = inp.standings;
  if (!others) return undefined;
  const r = inp.record;
  const mine = r.wins + 0.5 * (r.ties ?? 0);
  let above = 0, tied = 0;
  for (const o of others) {
    const pts = o.wins + 0.5 * (o.ties ?? 0);
    if (pts > mine) above++;
    else if (pts === mine) {
      const a = o.tiebreak_value, b = r.tiebreak_value;
      if (a === undefined || b === undefined || a === b) tied++;
      else if (a > b) above++;
    }
  }
  return `${tied ? "tied " : ""}${ordinal(above + 1)} of ${others.length + 1}`;
}

/** Builds the outlook card from the outlook output and the request it answered (record, standings, opponents' names). */
const recordText = (x: { wins: number; losses: number; ties: number }) => [x.wins, x.losses, x.ties].map((v) => Math.round(v)).join("–");

export function buildOutlookCard(o: OutlookOutput, inp: OutlookInput, c: OutlookCardContext): OutlookCard {
  const r = inp.record;
  const each = o.each_category;
  const notes: string[] = [];
  if (o.schedule_incomplete) notes.push(TBD_NOTE);
  const card: OutlookCard = {
    kind: "outlook",
    header: {
      team: c.teamName ?? "Your team", format: c.format,
      record: [r.wins, r.losses, ...(r.ties ? [r.ties] : [])].join("–"),
      ...(inp.standings ? { standing: standingOf(inp) } : {}),
    },
    projected_wins: o.expected_final_wins,
    ...(o.expected_final_record ? { projected_record: recordText(o.expected_final_record) } : {}),
    weeks: o.per_week.map((w, i) => {
      const name = inp.remaining[i]?.week_start === w.week_start ? inp.remaining[i]?.opponent_name : undefined;
      const typical = w.opponent === "typical";
      return {
        start: w.week_start, end: periodAt(w.week_start, c.periods ?? []).end,
        opponent: name ?? (typical ? "Typical team" : "Opponent"), typical, win_pct: w.win_pct, ...(w.current ? { current: w.current } : {}),
        // Each category: the tone follows expected categories won against half of them.
        tone: each && w.expected_categories !== undefined ? toneOf(Math.round((w.expected_categories / each.categories) * 100)) : toneOf(w.win_pct),
        ...(each && w.expected_categories !== undefined ? { expected_categories: w.expected_categories, categories: each.categories, most_likely: w.most_likely } : {}),
      };
    }),
    notes,
  };
  if (o.playoffs) {
    const p = o.playoffs, P = inp.playoffs.teams;
    let b = 1;
    while (b < P) b *= 2;
    const missed = Math.round(p.seed_pct.slice(P).reduce((a, x) => a + x, 0) * 10) / 10;
    card.playoffs = {
      make_pct: p.make_pct, ...(b > P ? { bye_pct: p.bye_pct } : {}), title_pct: p.title_pct,
      seeds: [
        ...p.seed_pct.slice(0, P).map((pct, k) => ({ label: ordinal(k + 1), pct, in: true })),
        ...(p.seed_pct.length > P ? [{ label: "Missed", pct: missed, in: false }] : []),
      ],
    };
  }
  if (o.out_no_date) {
    const x = o.out_no_date, a = x.if_out_a_month;
    card.out_a_month = {
      players: x.players, back_next_week: x.back_next_week, return_date: x.out_a_month, projected_wins: a.expected_final_wins,
      ...(a.expected_final_record ? { projected_record: recordText(a.expected_final_record) } : {}),
      ...(a.playoffs_make_pct !== undefined ? { make_pct: a.playoffs_make_pct } : {}), ...(a.title_pct !== undefined ? { title_pct: a.title_pct } : {}),
    };
  }
  if (o.move) {
    type R = { expected_final_wins: number; delta_wins: number; expected_final_record?: { wins: number; losses: number; ties: number }; playoffs_make_pct?: number; title_pct?: number; delta_playoff_points?: number; delta_title_points?: number };
    const rows = (m: R) => ({
      wins: { before: o.expected_final_wins, after: m.expected_final_wins, delta: m.delta_wins },
      ...(o.expected_final_record && m.expected_final_record ? { records: { before: recordText(o.expected_final_record), after: recordText(m.expected_final_record) } } : {}),
      ...(o.playoffs && m.playoffs_make_pct !== undefined ? { playoff: { before: o.playoffs.make_pct, after: m.playoffs_make_pct, delta: m.delta_playoff_points! } } : {}),
      ...(o.playoffs && m.title_pct !== undefined ? { title: { before: o.playoffs.title_pct, after: m.title_pct, delta: m.delta_title_points! } } : {}),
    });
    const m = o.move, x = m.if_out_a_month;
    card.move = {
      label: m.label, ...rows(m), ...(m.il_full?.length ? { il_full: ilFullNote(m.il_full) } : {}),
      ...(titleNote(m) ? { title_note: titleNote(m)! } : {}),
      ...(x ? { out_a_month: { players: x.players, back_next_week: x.back_next_week, return_date: x.out_a_month, ...rows(x) } } : {}),
    };
  }
  return card;
}

/** Issue #186: the title chance can move by a point or more while the projected wins stay flat or go the other way. */
export const TITLE_NOTE_POINTS = 1, FLAT_WINS = 0.25;
export function titleNote(m: { delta_wins: number; delta_title_points?: number; week_delta_points?: number; round_delta_points?: number }): string | undefined {
  const t = m.delta_title_points;
  if (t === undefined || m.round_delta_points === undefined || m.week_delta_points === undefined || Math.abs(t) < TITLE_NOTE_POINTS) return undefined;
  const flat = Math.abs(m.delta_wins) < FLAT_WINS;
  if (!flat && Math.sign(m.delta_wins) === Math.sign(t)) return undefined;
  return `The title chance goes ${t > 0 ? "up" : "down"} while the projected wins ${flat ? "stay about flat" : `go ${m.delta_wins > 0 ? "up" : "down"}`}: playoff rounds are played against a typical team in the playoff weeks, where this move changes your win chance by ${signed(m.round_delta_points)} points a round, against ${signed(m.week_delta_points)} points a week over the rest of the regular season.`;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const short = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
const one = (x: number) => (Number.isInteger(x) ? String(x) : x.toFixed(1));
const dirClass = (d: number) => (d > 0 ? "fa-up" : d < 0 ? "fa-down" : "");

/** Styles the outlook card adds to the shared styles: the seed bars, the week strip, the move table. */
const OUTLOOK_CSS = `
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

/** The outlook card as a self-contained HTML fragment (one root element with scoped styles; no script, no external files). */
export function renderOutlookCard(card: OutlookCard): string {
  const h = card.header;
  // Each-category leagues (issue #51): the projected category record leads where projected wins would.
  const projLabel = card.projected_record ? "Projected record" : "Projected wins";
  const proj = card.projected_record ?? one(card.projected_wins);
  const where = [h.record, h.standing].filter(Boolean).join(", ");
  let html = `<div class="fa-head"><span>${esc(h.team)} · ${esc(where)}</span><span class="fa-pill">${esc(h.format)}</span></div>`;
  // Issue #52: OUT with no return date, stated right under the numbers it changes.
  const oa = card.out_a_month;
  const assume = oa ? `<div class="fa-assume">${esc(oa.players.join(", "))}: OUT, no return date. Assumes back ${short(oa.back_next_week)}. Out a month (back ${short(oa.return_date)}): ` +
    [...(oa.make_pct !== undefined ? [`playoffs ${one(oa.make_pct)}%`] : []), oa.projected_record ? `projected record ${oa.projected_record}` : `${one(oa.projected_wins)} projected wins`, ...(oa.title_pct !== undefined ? [`title ${one(oa.title_pct)}%`] : [])].join(", ") + `.</div>` : "";
  const p = card.playoffs;
  if (p) {
    html += `<div class="fa-hl"><div><div class="fa-big">${one(p.make_pct)}%</div><div class="fa-label">Chance to make the playoffs</div></div>` +
      `<div><div class="fa-mid">${proj}</div><div class="fa-label">${projLabel}</div></div></div>`;
    const sub = [...(p.bye_pct !== undefined ? [`<span>Bye <b>${one(p.bye_pct)}%</b></span>`] : []), `<span>Title <b>${one(p.title_pct)}%</b></span>`];
    html += `<div class="fa-sub">${sub.join("")}</div>${assume}`;
    html += `<div class="fa-rowlabel">Chance of each seed</div><div class="fa-rows fa-seeds">${p.seeds.map((s) =>
      `<span>${esc(s.label)}</span><div class="fa-track"><div class="fa-fill fa-${s.in ? "win" : "loss"}" style="width:${Math.max(0, Math.min(100, s.pct))}%"></div></div><span class="fa-pct">${one(s.pct)}%</span>`).join("")}</div>`;
  } else {
    html += `<div class="fa-big">${proj}</div><div class="fa-label">${projLabel}</div><div class="fa-sub"></div>${assume}`;
  }
  if (card.weeks.length) {
    const typ = card.weeks.some((w) => w.typical);
    const cats = card.weeks.some((w) => w.expected_categories !== undefined);
    html += `<div class="fa-rowlabel">${cats ? "Expected categories won each remaining matchup" : "Win chance each remaining matchup"}${typ ? " (in italics: a typical team, roster not read)" : ""}</div><div class="fa-weeks">${card.weeks.map((w) => {
      const dates = w.end > addDays(w.start, 6) ? `${short(w.start)}–${short(w.end)}` : short(w.start);
      const tag = w.current === "live" ? " · live" : w.current === "fresh" ? " · fresh week" : "";
      return `<div class="fa-wk fa-wk-${w.tone}"><small>${dates}${tag}</small><span class="fa-opp${w.typical ? " fa-typ" : ""}" title="${esc(w.opponent)}">${esc(w.opponent)}</span><b>${w.expected_categories !== undefined ? `${w.expected_categories.toFixed(1)} of ${w.categories}` : `${w.win_pct}%`}</b></div>`;
    }).join("")}</div>`;
  }
  const m = card.move;
  if (m) {
    const row = (label: string, x: { before: number; after: number; delta: number }, unit: string) =>
      `<span>${label}</span><span>${one(x.before)}${unit} → ${one(x.after)}${unit}</span><span class="${dirClass(x.delta)}">${signed(x.delta)}</span>`;
    type Rows = Pick<NonNullable<OutlookCard["move"]>, "wins" | "records" | "playoff" | "title">;
    const grid = (r: Rows) => `<div class="fa-mv">` + (r.playoff ? row("Playoff chance", r.playoff, "%") : "") +
      (r.records ? `<span>Projected record</span><span>${r.records.before} → ${r.records.after}</span><span class="${dirClass(r.wins.delta)}">${signedWins(r.wins.delta)} category wins</span>` : row("Projected wins", r.wins, "")) + (r.title ? row("Title chance", r.title, "%") : "") + `</div>`;
    const oa = m.out_a_month;
    // Issue #77: a received player OUT with no date: the move both ways, each under its own line.
    html += `<div class="fa-move"><div class="fa-label">With the move: ${esc(m.label)}</div>` + (oa
      ? `<div class="fa-mvh">${esc(oa.players.join(", "))} back ${short(oa.back_next_week)}</div>${grid(m)}<div class="fa-mvh">${esc(oa.players.join(", "))} out a month (back ${short(oa.return_date)})</div>${grid(oa)}`
      : grid(m)) + (m.title_note ? `<div class="fa-assume fa-mvnote">${esc(m.title_note)}</div>` : "") + (m.il_full ? `<div class="fa-assume fa-mvnote">${esc(m.il_full)}</div>` : "") + `</div>`;
  }
  const notes = card.notes.length ? `<ul class="fa-notes">${card.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : "";
  return `<div class="fa-card"><style>${CARD_CSS.trim()}${TEAM_CARD_CSS}${OUTLOOK_CSS}</style>${html}${notes}</div>`;
}

