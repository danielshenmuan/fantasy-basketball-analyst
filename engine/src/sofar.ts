import { zeroBase, type BaseKey } from "./anycat";
import { shotRoute, type ShootingInput } from "./banked";

/**
 * Issue #63: the live score of a custom-category or points league as the host shows it. Totals the page shows that are not base
 * stats are taken (`reb` as the rebound total when the league has no OREB / DREB category, or with one half to give the other; `pts` as a check on the made shots),
 * a missing stat counts from 0 and is named, an unknown key is named, and the live score is never dropped for one key.
 */
export type SoFarSide = Record<string, number | undefined> & ShootingInput & { points?: number };

const BASE = new Set<string>(Object.keys(zeroBase()));
const KNOWN = new Set<string>([...BASE, "points", "fg_pct", "ft_pct", "reb", "pts"]);
/** What a missing stat means for the user, in the note. */
const WORD: Partial<Record<BaseKey, string>> = {
  minutes: "minutes", fg3m: "3-pointers", fg3a: "3-point attempts", oreb: "rebounds", dreb: "rebounds", ast: "assists", stl: "steals",
  blk: "blocks", turnovers: "turnovers", pf: "fouls", dd: "double-doubles", td: "triple-doubles",
};
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
/**
 * Issue #108: other names for a base stat, as the nine-category path and the hosts' pages spell them (`tov` is the key in the
 * matchup skill's own example). Taken as that stat; the base key wins when both are sent.
 */
export const SO_FAR_ALIASES: Readonly<Record<string, BaseKey>> = { tov: "turnovers", to: "turnovers", min: "minutes", "3pm": "fg3m", "3pa": "fg3a" };
const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);

export interface SoFarPrepared {
  you: SoFarSide; opponent: SoFarSide;
  /** Plain warnings: what was missing, unknown or did not add up. */
  notes: string[];
  /** Issue #108: the same warnings in one short line each, for the cards (a stat counted from 0, a key ignored). */
  cardNotes: string[];
  /** Shot types neither side can bank (no counts, no percentage): they count from 0. */
  shotsMissing: ("fg" | "ft")[];
  /** Nothing usable at all for a side: the live score is not used. */
  unusable: boolean;
}

/**
 * `need`: the base stats the league's categories use (none in a points league); `codes`: the league's categories.
 * Returns copies of both sides with `reb` split, missing needed stats set to 0, and the notes.
 */
export function prepareSoFar(you: SoFarSide, opponent: SoFarSide, need: BaseKey[], codes: string[]): SoFarPrepared {
  const notes: string[] = [];
  const cardNotes: string[] = [];
  const split = !codes.includes("OREB") && !codes.includes("DREB");
  const label = { you: "your side", opponent: "the opponent" } as const;
  // Issue #108: other names for a base stat are read as that stat, before anything else looks at the keys.
  const unalias = (x: SoFarSide, s: "you" | "opponent"): SoFarSide => {
    const out: SoFarSide = { ...x };
    for (const [alias, key] of Object.entries(SO_FAR_ALIASES)) {
      if (!(alias in out)) continue;
      const v = out[alias];
      delete out[alias];
      if (!isNum(out[key])) out[key] = v;
      else if (isNum(v) && Math.abs(v - out[key]!) > 0.5) notes.push(`so_far gives ${alias} (${v}) and ${key} (${out[key]}) for ${label[s]}: ${key} is used; check the numbers read from the page.`);
    }
    return out;
  };
  you = unalias(you, "you");
  opponent = unalias(opponent, "opponent");
  const sides = { you: { ...you }, opponent: { ...opponent } } as Record<"you" | "opponent", SoFarSide>;
  const missing = new Map<string, ("you" | "opponent")[]>();
  const unknown = new Set<string>();
  for (const s of ["you", "opponent"] as const) {
    const x = sides[s];
    for (const k of Object.keys(x)) if (!KNOWN.has(k)) unknown.add(k);
    // REB as the page shows it: the total.
    if (isNum(x.reb)) {
      // One half plus the total (Yahoo shows OREB and REB, no DREB): the other half is the difference.
      if (isNum(x.oreb) !== isNum(x.dreb)) {
        const [have, other] = isNum(x.oreb) ? (["oreb", "dreb"] as const) : (["dreb", "oreb"] as const);
        if (x.reb >= x[have]!) x[other] = x.reb - x[have]!;
        else notes.push(`so_far.reb (${x.reb}) is less than so_far.${have} (${x[have]}) for ${label[s]}: reb is not used; check the numbers read from the page.`);
      }
      const hasSplit = isNum(x.oreb) || isNum(x.dreb);
      if (!hasSplit && split) { x.dreb = x.reb; x.oreb = 0; }
      else if (!hasSplit) notes.push(`so_far.reb is a total, but this league scores OREB or DREB on its own: send oreb and dreb for ${label[s]}.`);
      else if (isNum(x.oreb) && isNum(x.dreb) && Math.abs(x.oreb + x.dreb - x.reb) > 0.5) notes.push(`so_far.reb (${x.reb}) does not match oreb + dreb (${x.oreb + x.dreb}) for ${label[s]}: oreb and dreb are used; check the numbers read from the page.`);
    }
    // PTS as a check on the made shots.
    if (isNum(x.pts) && isNum(x.fgm) && isNum(x.fg3m) && isNum(x.ftm)) {
      const made = 2 * x.fgm + x.fg3m + x.ftm;
      if (Math.abs(made - x.pts) > 0.5) notes.push(`so_far.pts (${x.pts}) does not match 2·FGM + 3PM + FTM (${made}) for ${label[s]}: the made shots are used; check the numbers read from the page.`);
    }
    for (const k of need) {
      if (k === "fgm" || k === "fga" || k === "ftm" || k === "fta") continue;
      if (!isNum(x[k])) { x[k] = 0; missing.set(k, [...(missing.get(k) ?? []), s]); }
    }
  }
  if (unknown.size) {
    notes.push(`so_far has key${unknown.size === 1 ? "" : "s"} the engine does not know (${[...unknown].join(", ")}): ignored.`);
    cardNotes.push(`Live score: ${[...unknown].join(", ")} not recognised, ignored.`);
  }
  // Group the missing stats by who lacks them: "so_far is missing oreb/dreb: rebounds start from 0".
  const groups = new Map<string, string[]>();
  for (const [k, who] of missing) { const g = who.length === 2 ? "" : ` for ${label[who[0]!]}`; groups.set(g, [...(groups.get(g) ?? []), k]); }
  for (const [g, keys] of groups) {
    const words = [...new Set(keys.map((k) => WORD[k as BaseKey] ?? k))];
    notes.push(`so_far is missing ${keys.join("/")}${g}: ${words.join(", ")} start${words.length === 1 && !words[0]!.endsWith("s") ? "s" : ""} from 0.`);
    cardNotes.push(soFarCardLine(words, g));
  }
  // Shooting: a shot type with neither counts nor a percentage on a side counts from 0 for both sides' banked shots of that type.
  const shotsMissing: ("fg" | "ft")[] = [];
  const needShot = { fg: need.includes("fgm") || need.includes("fga"), ft: need.includes("ftm") || need.includes("fta") };
  for (const k of ["fg", "ft"] as const) {
    if (!needShot[k]) continue;
    const lack = (["you", "opponent"] as const).filter((s) => shotRoute(sides[s], k) === "missing");
    if (!lack.length) continue;
    shotsMissing.push(k);
    const who = lack.length === 2 ? "" : ` for ${label[lack[0]!]}`;
    notes.push(`so_far is missing ${k}m/${k}a and ${k}_pct${who}: ${k === "fg" ? "field goals" : "free throws"} start from 0.`);
    cardNotes.push(soFarCardLine([k === "fg" ? "field goals" : "free throws"], who));
  }
  // Not usable (as before #63): a side gives no shooting at all while the league needs both shot types, or none of the needed stats.
  const raw = { you, opponent };
  const unusable = need.length > 0 && (["you", "opponent"] as const).some((s) =>
    (needShot.fg && needShot.ft && shotRoute(raw[s], "fg") === "missing" && shotRoute(raw[s], "ft") === "missing")
    || (need.every((k) => !isNum(raw[s][k])) && !isNum(raw[s].fg_pct) && !isNum(raw[s].ft_pct) && !isNum(raw[s].reb)));
  if (unusable) {
    const lacking = (["you", "opponent"] as const).filter((s) => shotRoute(raw[s], "fg") === "missing" && shotRoute(raw[s], "ft") === "missing").map((s) => label[s]);
    const kept = notes.filter((n) => !n.startsWith("so_far is missing"));
    const keptCard = cardNotes.filter((n) => !n.includes("so far weren't read") && !n.includes("so far wasn't read"));
    return { you: sides.you, opponent: sides.opponent, cardNotes: [...keptCard, "Live score not used: no shooting was read, so the week starts from 0-0."], notes: [...kept, `so_far gives no shooting${lacking.length === 1 ? ` for ${lacking[0]}` : ""} (fgm/fga and ftm/fta, or fg_pct and ft_pct): the live score is not used.`], shotsMissing, unusable };
  }
  return { you: sides.you, opponent: sides.opponent, notes, cardNotes, shotsMissing, unusable };
}

/** Issue #108: "Turnovers so far weren't read: counted from 0." (`who`: "" or " for your side" / " for the opponent"). */
function soFarCardLine(words: string[], who: string): string {
  const list = words.length === 1 ? words[0]! : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
  const plural = words.length > 1 || list.endsWith("s");
  return `${cap(list)} so far ${plural ? "weren't" : "wasn't"} read${who}: counted from 0.`;
}
