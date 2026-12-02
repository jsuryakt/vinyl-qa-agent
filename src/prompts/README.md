# Model prompts

| File | What it controls |
| --- | --- |
| [`planner.ts`](planner.ts) | Asks for user journeys that cover every acceptance criterion. Also contains the code checks for coverage, scenario count, and selector-free steps. |
| [`executor.ts`](executor.ts) | Describes how to start at the target URL, work from live observations, use the browser tools, and signal completion or a blocker. Can include context from a previous attempt. |
| [`judge.ts`](judge.ts) | Asks the judge to evaluate each criterion from observation lines and return citations for its conclusions. |

Start with the [agent walkthrough](../agent/README.md) to see where each prompt runs. The [shared schemas](../schemas.ts) describe the structured outputs expected by the planner, executor finish tool, and judge.
