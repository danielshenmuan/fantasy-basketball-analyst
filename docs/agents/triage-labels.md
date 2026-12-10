# Triage Labels

The skills speak in terms of five canonical triage roles. This file maps those roles to the actual label strings used in this repo's issue tracker.

| Label in mattpocock/skills | Label in our tracker | Meaning                                  |
| -------------------------- | -------------------- | ---------------------------------------- |
| `needs-triage`             | `needs-triage`       | Maintainer needs to evaluate this issue  |
| `needs-info`               | `needs-info`         | Waiting on reporter for more information |
| `ready-for-agent`          | `ready-for-agent`    | Fully specified, ready for an AFK agent  |
| `ready-for-human`          | `ready-for-human`    | Requires human implementation            |
| `wontfix`                  | `wontfix`            | Will not be actioned                     |

When a skill mentions a role (e.g. "apply the AFK-ready triage label"), use the corresponding label string from this table.

Edit the "Label in our tracker" column to match whatever vocabulary you actually use.

## Lane labels and issue naming

Work is split into four lanes. Each lane has a code and a label, and the same four labels exist in every lane repo so an issue filed in the wrong place can still be tagged.

| Code   | Label       | Lane                    | Repo                       |
| ------ | ----------- | ----------------------- | -------------------------- |
| `ANA`  | `lane:ana`  | Analyst plugin, engine  | `fantasy-basketball-analyst` |
| `DATA` | `lane:data` | Data pipeline           | `nba_api`                  |
| `SOC`  | `lane:soc`  | Social agent            | `fantasy-survivors-social` |
| `WEB`  | `lane:web`  | Website                 | `fantasy-league-history`   |

**Naming:** refer to an issue as `<CODE>-<GitHub issue number>`, for example `ANA-11` is issue #11 in this repo. Issue titles stay as they are; the code is how we name the issue in threads, PRs and notes. Put the code at the start of a thread title so threads in the same lane group together. Every new issue gets exactly one lane label.

**Season-gated work:** `waits-for-season` marks work that can't be tested with real data until the next NBA season (for example draft help, ANA-11). Until then, test it with back-tests only.
