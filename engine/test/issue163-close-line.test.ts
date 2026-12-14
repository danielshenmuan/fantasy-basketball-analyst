import { describe, expect, test } from "bun:test";
import { closeText, statusHtml } from "../src/card-picks";

/** Issue #163: the streaming card's "In play now: PTS level, ... (swing)" line was unreadable. */
describe("issue #163: the close-categories line", () => {
  const fresh = [
    { category: "PTS", gap: 0, status: "in_play" },
    { category: "STL", gap: 0, status: "swing" },
    { category: "FG%", gap: 0, status: "swing" },
  ];
  test("before the matchup starts (every gap 0, nothing decided) there is no line", () => {
    expect(statusHtml({ live_gaps: fresh })).toBe("");
  });
  test("during the week: only the categories a pickup can change, in plain words", () => {
    const html = statusHtml({ live_gaps: [
      { category: "PTS", gap: 40, status: "in_play" },
      { category: "STL", gap: 0, status: "swing" },
      { category: "3PM", gap: -2, status: "swing" },
      { category: "TO", gap: 3, status: "swing" },
    ] });
    expect(html).toContain("<div>Close: <b>STL (tied)</b>, <b>3PM (down 2)</b>, <b>TO (down 3)</b></div>");
    expect(html).not.toContain("PTS");
    expect(html).not.toContain("swing");
    expect(html).not.toContain("In play");
  });
  test("a decided category means the week has started, so tied close ones still show", () => {
    const html = statusHtml({ live_gaps: fresh, decided: [{ category: "REB", gap: -30, decided_for: "opponent" }] });
    expect(html).toContain("Close: <b>STL (tied)</b>, <b>FG% (tied)</b>");
  });
  test("no close category: no line", () => {
    expect(statusHtml({ live_gaps: [{ category: "PTS", gap: 40, status: "in_play" }] })).toBe("");
  });
  test("wording", () => {
    expect(closeText("FG%", 1.5)).toBe("FG% (up 1.5 pts)");
    expect(closeText("A/T", -0.25)).toBe("A/T (down 0.25)");
  });
});
