import { describe, expect, test } from "bun:test";
import data from "../../skills/team-check/data/snapshot.json";
import { resolvePlayer, type Snapshot, type SnapshotPlayer } from "../src/snapshot";
import { leftOutWarnings } from "../src/analyze";
import { unmatchedName } from "../src/snapshot";

/** Issue #70: nicknames and initials; a nickname that fits several players is ambiguous; not_found offers the closest names. */
const players = (data as unknown as Snapshot).players;
const one = (q: string, ps: SnapshotPlayer[] = players) => {
  const m = resolvePlayer(q, ps);
  return m.status === "matched" ? m.player.name : m.status;
};
const names = (q: string, ps: SnapshotPlayer[] = players) => {
  const m = resolvePlayer(q, ps);
  return m.status === "ambiguous" ? m.candidates.map((c) => c.name).sort() : m.status === "not_found" ? m.closest.map((c) => c.name) : [m.player.name];
};

describe("nicknames and initials (issue #70)", () => {
  test.each([
    ["JJJ", "Jaren Jackson Jr."], ["SGA", "Shai Gilgeous-Alexander"], ["KAT", "Karl-Anthony Towns"], ["AD", "Anthony Davis"],
    ["PG13", "Paul George"], ["CP3", "Chris Paul"], ["MPJ", "Michael Porter Jr."], ["OG", "OG Anunoby"], ["KCP", "Kentavious Caldwell-Pope"],
    ["Melo", "LaMelo Ball"],
    // Already matched before the issue: unchanged.
    ["Dame", "Damian Lillard"], ["Bron", "LeBron James"], ["KPJ", "Kevin Porter Jr."], ["KD", "Kevin Durant"], ["steph", "Stephen Curry"],
    ["shai", "Shai Gilgeous-Alexander"], ["jokic", "Nikola Jokic"], ["Jabari Smith", "Jabari Smith Jr."], ["Luka Doncic", "Luka Doncic"],
  ])("%s → %s", (q, want) => expect(one(q)).toBe(want));

  test("TJD when he is in the data", () => {
    const tjd = players.find((p) => p.name === "Trayce Jackson-Davis");
    const ps = tjd ? players : [...players, { ...players[0]!, id: -1, name: "Trayce Jackson-Davis", aliases: undefined }];
    expect(one("TJD", ps)).toBe("Trayce Jackson-Davis");
  });
  test("Sidy is matched", () => expect(resolvePlayer("Sidy", players).status).toBe("matched"));

  test("JB fits two players: ambiguous with both, never a pick", () => {
    expect(resolvePlayer("JB", players).status).toBe("ambiguous");
    expect(names("JB")).toEqual(["Jalen Brunson", "Jaylen Brown"]);
  });
  test("Melo is ambiguous once Carmelo Anthony is in the data", () => {
    const ps = [...players, { ...players[0]!, id: -2, name: "Carmelo Anthony", aliases: undefined }];
    expect(resolvePlayer("Melo", ps).status).toBe("ambiguous");
    expect(names("Melo", ps)).toEqual(["Carmelo Anthony", "LaMelo Ball"]);
  });
  test("a nickname narrows by team like a name", () => {
    expect(one("JB (NYK)")).toBe("Jalen Brunson");
  });
  test("not_found lists up to 3 closest players", () => {
    const m = resolvePlayer("Giannis Antetokoumpo", players);
    expect(m.status).toBe("not_found");
    if (m.status === "not_found") {
      expect(m.closest.length).toBe(3);
      expect(m.closest[0]!.name).toBe("Giannis Antetokounmpo");
    }
    const typo = resolvePlayer("Jalen Brunsen", players);
    expect(typo.status).toBe("not_found");
    if (typo.status === "not_found") expect(typo.closest[0]!.name).toBe("Jalen Brunson");
    const res = unmatchedName("Jalen Brunsen", typo as Exclude<typeof typo, { status: "matched" }>);
    expect(res.closest!.length).toBe(3);
    expect(leftOutWarnings([[res]])[0]).toContain("closest: Jalen Brunson");
  });
});
