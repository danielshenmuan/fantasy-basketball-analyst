import { doubtfulSkipNote } from "./pool";
import { CSS, SHOOTING_NOTE, TEAM_CSS, cap, esc, num, short, signed, unresolvedQuestion } from "./card";
import type { RotoFinish, RotoOutput } from "./analyzeRoto";

/**
 * Roto trade and waiver cards: exactly the numbers the inline visual shows, all taken from the roto output (nothing recomputed).
 * Roto has no weekly win chance: a move is the change in the user's expected final roto points, the expected place and the
 * chances to finish first and in the top places, and the change in expected roto points in each category.
 */
type Finish = { expected_points: number; expected_place: number; first_pct: number; top_pct: number };

export interface RotoTradeCard {
  kind: "roto-trade";
  header: { partner: string; teams: number; categories: number; give: string[]; get: string[] };
  /**
   * Issue #113: one question per give or get name that matched no single player. The trade is not scored, so the card then has
   * only these questions: no headline, place, finish chances or category bars.
   */
  unresolved?: string[];
  /** Change in your expected final roto points, with before and after. */
  headline?: { delta_expected_points: number; before: number; after: number };
  /** Expected place before and after (lower is better), and the finish chances before and after. */
  place?: { before: number; after: number };
  first?: { before: number; after: number };
  top?: { n: number; before: number; after: number };
  /** Only with a stated punt: your expected roto points with the punted categories left out, before and after. */
  punt?: { punted: string[]; before: number; after: number; delta_expected_points: number };
  /** Issue #55: players in the trade tagged OUT with no return date. The headline assumes them back next week; this is the same change with them out a month. */
  out_a_month?: { players: string[]; back_next_week: string; return_date: string; delta_expected_points: number; before: number; after: number };
  /** The other team's change in expected roto points. */
  partner_delta_expected_points?: number;
  /** Change in your expected roto points in each category, in the league's order. */
  categories?: { name: string; delta: number }[];
  notes: string[];
}

export interface RotoWaiverCard {
  kind: "roto-waiver";
  header: { team: string; categories: number };
  /** The team as it stands. */
  baseline: Finish & { top: number; punt?: { punted: string[]; expected_points: number } };
  /** The engine's moves that raise expected roto points, in its order, at most six. */
  rows: {
    add: string; drop: string | null;
    delta_expected_points: number; delta_first_pct: number; delta_top_pct: number;
    /** The one or two categories this move changes most (punted ones left out when a punt was stated). */
    categories: { name: string; delta: number }[];
    punt_delta_expected_points?: number;
  }[];
  /** Ranked moves that raise expected roto points, below the ones shown. */
  more: number;
  /** One line: candidates whose best move adds nothing to expected roto points. */
  left_out?: string;
  none?: string;
  notes: string[];
}

const MAX_ROWS = 6;

function notesOf(o: RotoOutput): string[] {
  const notes = [...o.warnings];
  if (o.basis.shooting_counts === "estimated") notes.push(SHOOTING_NOTE);
  return notes;
}

export function buildRotoTradeCard(o: RotoOutput, give: string[], get: string[]): RotoTradeCard {
  const t = o.trade!;
  // Issue #113: a name that matches no single player: no number at all, only the question.
  if (t.unresolved?.length) return { kind: "roto-trade", header: { partner: t.partner, teams: o.league.teams, categories: o.categories_used.length, give, get }, unresolved: t.unresolved.map(unresolvedQuestion), notes: [] };
  const y = t.you!;
  const top = o.basis.top;
  return {
    kind: "roto-trade",
    header: { partner: t.partner, teams: o.league.teams, categories: o.categories_used.length, give, get },
    headline: { delta_expected_points: y.delta_expected_points, before: y.before.expected_points, after: y.after.expected_points },
    place: { before: y.before.expected_place, after: y.after.expected_place },
    first: { before: y.before.first_pct, after: y.after.first_pct },
    top: { n: top, before: y.before.top_pct, after: y.after.top_pct },
    ...(y.punt_fit ? { punt: { punted: y.punt_fit.punted, before: y.punt_fit.expected_points_before, after: y.punt_fit.expected_points_after, delta_expected_points: y.punt_fit.delta_expected_points } } : {}),
    ...(t.out_no_date ? (() => {
      const od = t.out_no_date, a = od.if_out_a_month.you;
      return { out_a_month: { players: od.players, back_next_week: od.back_next_week, return_date: od.out_a_month, delta_expected_points: a.delta_expected_points, before: a.before.expected_points, after: a.after.expected_points } };
    })() : {}),
    partner_delta_expected_points: t.partner_side!.delta_expected_points,
    categories: o.categories_used.filter((k) => k in y.categories_delta).map((k) => ({ name: k, delta: y.categories_delta[k]! })),
    notes: [...notesOf(o), ...(t.veto_note ? [t.veto_note.text] : [])],
  };
}

/** The one or two categories a move changes most: the largest by size; the second only when it is 0.5 roto points or more. */
function topCategories(d: Record<string, number>, order: string[], skip: string[] = []): { name: string; delta: number }[] {
  const list = order.filter((k) => k in d && !skip.includes(k) && d[k] !== 0).map((k) => ({ name: k, delta: d[k]! }));
  list.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  return list.slice(0, 2).filter((c, i) => i === 0 || Math.abs(c.delta) >= 0.5);
}

/** Issue #107: no free agent was scored (none sent, or every one tagged Out, excluded, without games left or already yours). */
export const NONE_SCORED = "No free agents were scored, so this does not say whether a pickup would help. Send the free-agent lists and run it again.";

export function buildRotoWaiverCard(o: RotoOutput, teamName?: string): RotoWaiverCard {
  const w = o.waiver!;
  const punted = w.punt_fit?.punted;
  const helping = w.moves.filter((m) => m.delta_expected_points > 0);
  const rows = helping.slice(0, MAX_ROWS).map((m) => ({
    add: m.add, drop: m.drop, delta_expected_points: m.delta_expected_points, delta_first_pct: m.delta_first_pct, delta_top_pct: m.delta_top_pct,
    categories: topCategories(m.categories_delta, o.categories_used, punted),
    ...(m.punt_fit ? { punt_delta_expected_points: m.punt_fit.delta_expected_points } : {}),
  }));
  const noGain = w.moves.length - helping.length;
  const b: RotoFinish = w.baseline;
  return {
    kind: "roto-waiver",
    header: { team: teamName ?? o.team_check.team, categories: o.categories_used.length },
    baseline: { ...b, top: o.basis.top, ...(w.punt_fit ? { punt: { punted: w.punt_fit.punted, expected_points: w.punt_fit.baseline_expected_points } } : {}) },
    rows,
    more: Math.max(0, helping.length - rows.length),
    ...(noGain && rows.length ? { left_out: `${noGain} other${noGain === 1 ? "" : "s"} add${noGain === 1 ? "s" : ""} nothing.` } : {}),
    ...(w.scored === 0 ? { none: NONE_SCORED } : w.none_improve || rows.length === 0 ? { none: "No pickup raises your expected roto points." } : {}),
    notes: [...notesOf(o), ...helping.slice(0, MAX_ROWS).flatMap((m) => (m.risk ? [`Risk: ${m.risk}`] : [])), ...(w.doubtful_skipped?.length ? [doubtfulSkipNote(w.doubtful_skipped)] : [])],
  };
}

const ROTO_CSS = `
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

const dir = (d: number) => (d > 0 ? "fa-up" : d < 0 ? "fa-down" : "");
/** Category roto points, two decimals as the engine gives them ("+0.52", "−1.35", "0.00"). */
const signed2 = (x: number) => (x > 0 ? `+${x.toFixed(2)}` : x < 0 ? `−${(-x).toFixed(2)}` : "0.00");
const rp = (d: number) => `${signed(d)} roto points`;
const pct = (x: number) => `${x.toFixed(1)}%`;
const notesHtml = (n: string[]) => (n.length ? `<ul class="fa-notes">${n.map((x) => `<li>${esc(cap(x))}</li>`).join("")}</ul>` : "");
const wrap = (html: string, notes: string[]) => `<div class="fa-card"><style>${CSS.trim()}${TEAM_CSS}${ROTO_CSS}</style>${html}${notesHtml(notes)}</div>`;

export function renderRotoTradeCard(card: RotoTradeCard): string {
  const h = card.header;
  let html = `<div class="fa-head"><span>Trade with ${esc(h.partner)}</span><span class="fa-pill">roto, ${h.categories} categories</span></div>`;
  if (card.unresolved?.length) return wrap(html + card.unresolved.map((q) => `<div class="fa-mid">${esc(q)}</div>`).join(""), card.notes);
  html += `<div class="fa-swap"><span>You give</span><span>${esc(h.give.join(", "))}</span><span>You get</span><span>${esc(h.get.join(", "))}</span></div>`;
  const hl = card.headline!;
  // A lower place is better: the colour follows the direction of the change for the user.
  const placeDir = dir(card.place!.before - card.place!.after);
  const mid = (cls: string, big: string, label: string) => `<div><div class="fa-mid ${cls}">${big}</div><div class="fa-label">${label}</div></div>`;
  // Issue #55: OUT with no return date. The headline names the return it assumes; out a month sits beside it.
  const oa = card.out_a_month;
  const back = oa ? `, ${oa.players.join(", ")} back ${short(oa.back_next_week)}` : "";
  html += `<div class="fa-hl"><div><div class="fa-big ${dir(hl.delta_expected_points)}">${rp(hl.delta_expected_points)}</div><div class="fa-label">Expected roto points, rest of season${esc(back)}: ${num(hl.before)} → ${num(hl.after)}</div></div>` +
    `<div class="fa-besides">${oa ? mid(dir(oa.delta_expected_points), rp(oa.delta_expected_points), `Out a month (back ${short(oa.return_date)}): ${num(oa.before)} → ${num(oa.after)}`) : ""}${mid(placeDir, `${num(card.place!.before)} → ${num(card.place!.after)}`, `Expected place out of ${h.teams}`)}</div></div>`;
  const sub = [
    `<span>First <b>${pct(card.first!.before)} → ${pct(card.first!.after)}</b></span>`,
    `<span>Top ${card.top!.n} <b>${pct(card.top!.before)} → ${pct(card.top!.after)}</b></span>`,
    `<span>${esc(h.partner)} <b class="${dir(card.partner_delta_expected_points!)}">${rp(card.partner_delta_expected_points!)}</b></span>`,
  ];
  if (card.punt) sub.push(`<span>With your stated punt (${esc(card.punt.punted.join(", "))}) <b class="${dir(card.punt.delta_expected_points)}">${signed2(card.punt.delta_expected_points)}</b>: ${num(card.punt.before)} → ${num(card.punt.after)}</span>`);
  html += `<div class="fa-sub">${sub.join("")}</div>`;
  if (card.categories!.length) {
    const scale = Math.max(1, ...card.categories!.map((c) => Math.abs(c.delta)));
    html += `<div class="fa-rowlabel">Change in expected roto points by category (of ${h.teams})</div><div class="fa-rows">${card.categories!.map((c) => {
      const w = Math.min(50, (Math.abs(c.delta) / scale) * 50);
      const tone = c.delta > 0 ? "win" : c.delta < 0 ? "loss" : "even";
      return `<span>${esc(c.name)}</span><div class="fa-div"><div class="fa-fill fa-${tone}" style="${c.delta >= 0 ? "left" : "right"}:50%;width:${w.toFixed(1)}%"></div></div><span class="fa-pct ${dir(c.delta)}">${signed2(c.delta)}</span>`;
    }).join("")}</div>`;
  }
  return wrap(html, card.notes);
}

export function renderRotoWaiverCard(card: RotoWaiverCard): string {
  const h = card.header, b = card.baseline;
  let html = `<div class="fa-head"><span>${esc(h.team)} · rest of season</span><span class="fa-pill">roto, ${h.categories} categories</span></div>`;
  html += `<div class="fa-label" style="margin-top:12px">As the roster stands</div><div class="fa-sub" style="margin-top:4px"><span>Expected roto points <b>${num(b.expected_points)}</b></span><span>Expected place <b>${num(b.expected_place)}</b></span><span>First <b>${pct(b.first_pct)}</b></span><span>Top ${b.top} <b>${pct(b.top_pct)}</b></span>` +
    (b.punt ? `<span>With your stated punt (${esc(b.punt.punted.join(", "))}) <b>${num(b.punt.expected_points)}</b></span>` : "") + `</div>`;
  if (card.none) {
    html += `<div class="fa-wnone">${esc(card.none)}</div>`;
  } else {
    const scale = Math.max(...card.rows.map((r) => r.delta_expected_points), 0.5);
    html += `<div class="fa-rowlabel">Change in your expected roto points, rest of season</div><div class="fa-wlist">` + card.rows.map((r, i) => {
      const w = Math.min(100, (r.delta_expected_points / scale) * 100);
      const meta = [
        `<span>First <b class="${dir(r.delta_first_pct)}">${signed(r.delta_first_pct)}</b></span>`,
        `<span>Top ${b.top} <b class="${dir(r.delta_top_pct)}">${signed(r.delta_top_pct)}</b></span>`,
      ];
      if (r.categories.length) meta.push(`<span>${r.categories.map((c) => `${esc(c.name)} <b class="${dir(c.delta)}">${signed2(c.delta)}</b>`).join(", ")}</span>`);
      if (r.punt_delta_expected_points !== undefined) meta.push(`<span>With your stated punt <b class="${dir(r.punt_delta_expected_points)}">${signed2(r.punt_delta_expected_points)}</b></span>`);
      return `<div class="fa-wrow"><div class="fa-wtop"><span class="fa-wname"><small>${i + 1}</small>Add ${esc(r.add)} <span class="fa-wdrop">→ ${r.drop === null ? "open roster spot" : `drop ${esc(r.drop)}`}</span></span>` +
        `<span class="fa-wnum fa-up">${signed(r.delta_expected_points)}</span></div>` +
        `<div class="fa-track"><div class="fa-fill fa-win" style="width:${w.toFixed(1)}%"></div></div><div class="fa-wmeta">${meta.join("")}</div></div>`;
    }).join("") + `</div>`;
    html += `<div class="fa-wline">First and top ${b.top}: change in chance, in percentage points.</div>`;
    if (card.more) html += `<div class="fa-wline">${card.more} more pickup${card.more === 1 ? "" : "s"} ranked below these.</div>`;
  }
  if (card.left_out) html += `<div class="fa-wline">${esc(card.left_out)}</div>`;
  return wrap(html, card.notes);
}
