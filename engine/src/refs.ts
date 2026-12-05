import type { PlayerRef } from "./analyze";

/**
 * Issue #79: a player named in `give`, `get`, `add`, `drop` or a waiver candidate list may be sent as a name ("Toumani Camara")
 * or as an object with a name ({ "name": "Toumani Camara", ... }, as the trade tool's lists are). Both mean the same player.
 */
type Ref = PlayerRef;

const isRef = (x: unknown): x is Ref => typeof x === "object" && x !== null && !Array.isArray(x) && typeof (x as { name?: unknown }).name === "string" && (x as Ref).name.trim() !== "";

/** One player as an object. */
export function refOf(field: string, x: unknown): Ref {
  if (typeof x === "string" && x.trim() !== "") return { name: x };
  if (isRef(x)) return x;
  throw new Error(`${field}: must be a name or {name}`);
}

/** A list of players as objects. */
export function refsOf(field: string, x: unknown): Ref[] {
  if (!Array.isArray(x)) throw new Error(`${field}: must be a list of names or {name}`);
  return x.map((v) => {
    if (typeof v === "string" && v.trim() !== "") return { name: v };
    if (isRef(v)) return v;
    throw new Error(`${field}: each item must be a name or {name}`);
  });
}

/** One player's name. */
export const nameOf = (field: string, x: unknown): string => refOf(field, x).name;
/** A list of players' names. */
export const namesOf = (field: string, x: unknown): string[] => refsOf(field, x).map((r) => r.name);

/**
 * The request with every give / get / add / drop / waiver candidate in one shape: `trade.give`, `trade.get`,
 * `waiver.candidates`, `outlook.move.add` and `outlook.move.get` as objects; `outlook.move.drop` and `outlook.move.give` as names.
 */
export function normalizeMoves<T extends { trade?: { give?: unknown; get?: unknown }; waiver?: { candidates?: unknown }; outlook?: { move?: unknown } }>(input: T): T {
  let out = input;
  const t = input.trade;
  if (t && (t.give !== undefined || t.get !== undefined))
    out = { ...out, trade: { ...t, ...(t.give !== undefined ? { give: refsOf("trade.give", t.give) } : {}), ...(t.get !== undefined ? { get: refsOf("trade.get", t.get) } : {}) } };
  const w = input.waiver;
  if (w && w.candidates !== undefined && Array.isArray(w.candidates)) out = { ...out, waiver: { ...w, candidates: refsOf("waiver.candidates", w.candidates) } };
  const m = input.outlook?.move as Record<string, unknown> | undefined;
  if (m !== undefined) {
    if (typeof m !== "object" || m === null || Array.isArray(m)) throw new Error("outlook.move: must be an object with add/drop or give/get");
    const mv = {
      ...m,
      ...(m.add !== undefined ? { add: refOf("outlook.move.add", m.add) } : {}),
      ...(m.drop !== undefined ? { drop: nameOf("outlook.move.drop", m.drop) } : {}),
      ...(m.give !== undefined ? { give: namesOf("outlook.move.give", m.give) } : {}),
      ...(m.get !== undefined ? { get: refsOf("outlook.move.get", m.get) } : {}),
    };
    out = { ...out, outlook: { ...input.outlook!, move: mv } };
  }
  return out;
}
