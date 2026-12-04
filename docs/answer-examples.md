# Answer examples

One example answer per skill, for reviewing tone and length (issues #49 and #53). Every name and number below is made up. In an app that can draw visuals, each answer starts with the card or cards, shown exactly as the engine wrote them. The text follows the cards, and it must also be complete without them.

The rule behind every line: **say only what changes what the user should do, or how much to trust a specific number.** Answers give no disclaimers ("not a prediction", "read-only", "you make the moves yourself", "entertainment") and no method notes (model, simulation counts, luck, seeds, data sources, how the free-agent list was built). They keep at most 2-3 notes, and the schedule warning always comes first.

---

## Analyst: a pickup question in a daily-lineup league

> **User:** who should I pick up this week?

*[matchup card]*
*[streaming card]*

The NBA schedule still has games with a team to be announced, so some game counts may be low.

You're at 41% to win the week with daily lineups. The plan takes it to 52%:
- **Tue Dec 8:** add Ochai Agbaji, drop Malik Monk. +7, mostly 3PM (+14) and STL (+9).
- **Thu Dec 10:** add Jaylin Williams, drop Ochai Agbaji. +4, mostly AST (+11).

AST (48%) and 3PM (44%) decide the week. REB and BLK are settled, and no pickup changes them.

You've used 1 of 4 adds.

---

## Matchup

> **User:** will I win this week?

*[matchup card]*

This is a two-week matchup (Nov 30 - Dec 13).

You're at 58% to win with daily lineups, and the most likely final is 5-4 (31% chance). It comes down to three categories: FG% 52%, AST 47% and TO 45%. PTS, REB and 3PM are all over 90%, and STL is settled against you.

The live score is estimated from Yahoo's percentages.

---

## Waiver (weekly-lock league, next two weeks)

> **User:** is anyone on waivers worth adding?

*[waiver card]*
*[streaming card]*

Two moves raise your week win chance over the next two weeks:
- **Add Isaiah Stewart, drop Max Strus:** about +5 (BLK +12, FG% +6, 3PM -4).
- **Add Ryan Kalkbrenner, drop Max Strus:** about +3 (BLK +9, FT% -3).

Only 7 games are behind Kalkbrenner's number, so it can still move. You've used 2 of 3 adds.

---

## Trade

> **User:** should I do Wiggins for Hartenstein?

*[trade card]*

Over the rest of the season your week win chance goes from 52% to 55% (+3). Over the next two weeks it drops 2, because Hartenstein's team plays three fewer games. REB (+9) and FG% (+5) gain, and 3PM (-6) and PTS (-3) lose. The trade helps both sides: theirs goes up 1.

Wiggins (rank 84, 61% rostered) for Hartenstein (rank 41, 88% rostered) may look lopsided to your league.

---

## Team check

> **User:** how's my team?

*[team-check card]*

You're at 61% to win a typical week. Compared with teams from simulated drafts of a 12-team league (Strus on IL is left out), you're built for REB (elite), BLK (elite) and FG% (strong): Jokic and Sengun carry all three. FT% (weak) and 3PM (weak) are where you lose ground, mostly from Sengun and Gobert.

---

## Outlook

> **User:** am I making the playoffs?

*[outlook card]*

You're at 74% to make the playoffs, with 13.8 projected wins. That gives you a 22% chance of a bye and 11% to win the title. Your lowest weeks are 12 and 13: 38% against Glass Cleaners and 41% against Pick and Pop.

The tiebreaker decides your spot in 18% of outcomes, so total category wins matter.

---

## Setup

> **User:** set up my league

*[team-check card]*

Read Hoops Inc on Yahoo: 12 teams, 9 categories, daily lineups, 4 adds a week, two-week matchup Nov 30 - Dec 13.

You're at 61% to win a typical week. Compared with teams from simulated drafts of a 12-team league, you're built for REB, BLK and FG%, and FT% and 3PM are where you lose ground.

Saved your league card to `~/.fantasy-analyst/hoops-inc.json`. You can ask about your team, matchup, pickups or trades.
