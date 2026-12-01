import type { ResolvedConfig } from '../config.js';
import type { RunMeta } from '../evidence/recorder.js';
import type {
  FinalVerdict,
  JudgeOutput,
  TestPlan,
  TestSpec,
  Ticket,
} from '../schemas.js';
import {
  codeSpan,
  escapeXml,
  formatDuration,
  formatUsd,
  oneLine,
  tableCell,
} from '../util/text.js';
import type { ScenarioRun } from './executor.js';
import type { LintFinding } from './linter.js';

export interface ReportInput {
  runId: string;
  ticket: Ticket;
  spec: TestSpec;
  plan: TestPlan;
  runs: ScenarioRun[];
  findings: LintFinding[];
  judge: JudgeOutput;
  verdict: FinalVerdict;
  meta: RunMeta;
  config: ResolvedConfig;
  healing?: { attempted: boolean; healed: string[]; note: string };
  gif?: { ok: boolean; file?: string; reason?: string };
  dryRun?: boolean;
}

export function renderReport(input: ReportInput): string {
  const { ticket, verdict, runs, findings, meta, config } = input;
  const totalIn = runs.reduce((sum, run) => sum + run.inputTokens, 0);
  const totalOut = runs.reduce((sum, run) => sum + run.outputTokens, 0);
  const totalMs = runs.reduce((sum, run) => sum + run.durationMs, 0);
  const totalSteps = runs.reduce((sum, run) => sum + run.steps.length, 0);
  const cost = estimateCost(config.llm.model, totalIn, totalOut);

  const lines: string[] = [];
  lines.push(`# QA run — ${ticket.title}`);
  lines.push('');
  lines.push(`**Verdict: ${verdict.status}**`);
  lines.push('');
  lines.push(verdict.summary);
  lines.push('');

  if (verdict.healedScenarios.length > 0) {
    lines.push(
      `> Self-healing: ${verdict.healedScenarios.join(', ')} failed on the first attempt and passed on a fresh retry. ` +
        `The verdict reflects the retry, and the original failure is kept in the transcript.`,
    );
    lines.push('');
  }

  lines.push('## Run summary');
  lines.push('');
  lines.push('| | |');
  lines.push('| --- | --- |');
  lines.push(`| Ticket | ${ticket.url ? `[#${ticket.id}](${ticket.url})` : `#${ticket.id}`} — ${tableCell(ticket.title)} |`);
  lines.push(`| Target | ${codeSpan(meta.targetUrl)} |`);
  lines.push(`| Demo mode | ${codeSpan(meta.demoMode ?? 'baseline')} |`);
  lines.push(`| Executor model | ${codeSpan(`${meta.provider}/${meta.model}`)} |`);
  lines.push(`| Verifier model | ${codeSpan(`${meta.provider}/${meta.judgeModel}`)} |`);
  lines.push(`| Run id | ${codeSpan(input.runId)} |`);
  lines.push(`| Scenarios | ${runs.length} (${runs.map((run) => run.scenario.id).join(', ')}) |`);
  lines.push(`| Model steps | ${totalSteps} |`);
  lines.push(`| Tokens | ${totalIn.toLocaleString()} in / ${totalOut.toLocaleString()} out |`);
  if (cost !== undefined) lines.push(`| Estimated cost | ${formatUsd(cost)} (approximate) |`);
  lines.push(`| Agent time | ${formatDuration(totalMs)} |`);
  lines.push(`| Failure category | ${codeSpan(verdict.failureCategory)} |`);
  lines.push('');

  lines.push('## Acceptance criteria');
  lines.push('');
  lines.push('| AC | Criterion | Status | Evidence |');
  lines.push('| --- | --- | --- | --- |');
  for (const ac of verdict.acVerdicts) {
    const evidence = ac.evidenceQuote
      ? `${codeSpan(ac.evidenceQuote)} ${ac.evidenceVerified ? '(verified in transcript)' : '(not verified)'}`
      : ac.reasoning;
    lines.push(`| ${ac.acId} | ${tableCell(ac.statement)} | **${ac.status}** | ${tableCell(evidence)} |`);
  }
  lines.push('');

  lines.push('## What the agent did');
  lines.push('');
  for (const run of runs) {
    const badge = run.outcome === 'completed' ? 'completed' : 'BLOCKED';
    lines.push(`<details>`);
    lines.push(
      `<summary><strong>${run.scenario.id} — ${escapeHtml(run.scenario.title)}</strong> · ${badge} · ${run.steps.length} steps · ${formatDuration(run.durationMs)}</summary>`,
    );
    lines.push('');
    lines.push(`Covers: ${run.scenario.acIds.join(', ')}`);
    lines.push('');
    for (const step of run.steps) {
      const actions = step.toolCalls
        .filter((call) => call.name !== 'finish_scenario')
        .map((call) => `\`${call.name}\` ${codeSpan(JSON.stringify(call.args))}`)
        .join(' + ');
      const observation = step.toolResults
        .filter((result) => result.name !== 'finish_scenario')
        .map((result) => oneLine(result.output, 220))
        .join(' / ');
      lines.push(`${step.index + 1}. ${step.text.trim() ? `_${oneLine(step.text, 200)}_ ` : ''}${actions || '(no action)'}`);
      if (observation) lines.push(`   → ${observation}`);
    }
    if (run.finish) {
      lines.push('');
      lines.push(`Executor summary: ${run.finish.summary}`);
      if (run.finish.observations.length > 0) {
        lines.push('');
        lines.push('| AC | Claim | Quote | In transcript |');
        lines.push('| --- | --- | --- | --- |');
        for (const observation of run.finish.observations) {
          const lint = findings.find(
            (finding) => finding.acId === observation.acId && finding.quote === observation.evidenceQuote,
          );
          lines.push(
            `| ${observation.acId} | ${observation.status} | ${tableCell(observation.evidenceQuote) || '—'} | ${
              lint?.verified ? 'yes' : 'no'
            } |`,
          );
        }
      }
    }
    if (run.abortReason) {
      lines.push('');
      lines.push(`**Stopped:** ${run.abortReason}`);
    }
    lines.push('');
    lines.push('</details>');
    lines.push('');
  }

  if (verdict.status !== 'PASS') {
    lines.push('## Failure analysis');
    lines.push('');
    lines.push(`- **Category:** ${codeSpan(verdict.failureCategory)}`);
    lines.push(`- **Suspected area:** ${verdict.suspectedArea || '(not identified)'}`);
    if (verdict.reproSteps.length > 0) {
      lines.push('- **Reproduction:**');
      verdict.reproSteps.forEach((step, index) => lines.push(`  ${index + 1}. ${step}`));
    }
    const failed = verdict.acVerdicts.filter((ac) => ac.status === 'FAIL');
    const unverified = verdict.acVerdicts.filter((ac) => ac.status !== 'PASS' && ac.status !== 'FAIL');
    if (failed.length > 0) {
      lines.push('');
      lines.push('**Criteria that failed:**');
      for (const ac of failed) {
        lines.push(`- ${ac.acId} — ${ac.statement}`);
        lines.push(`  - Expected: the criterion above.`);
        lines.push(`  - Observed: ${ac.reasoning}`);
        if (ac.evidenceQuote) lines.push(`  - Evidence: ${codeSpan(ac.evidenceQuote)}`);
      }
    }
    if (unverified.length > 0) {
      lines.push('');
      lines.push('**Criteria that could not be verified:**');
      for (const ac of unverified) {
        lines.push(`- ${ac.acId} — ${ac.statement}`);
        lines.push(`  - ${ac.reasoning}`);
      }
    }
    lines.push('');
  }

  if (input.healing?.attempted) {
    lines.push('## Self-healing attempt');
    lines.push('');
    lines.push(input.healing.note);
    if (input.healing.healed.length > 0) {
      lines.push('');
      lines.push(`Recovered on retry: ${input.healing.healed.join(', ')}`);
    }
    lines.push('');
  }

  lines.push('## Evidence');
  lines.push('');
  const shots = runs.flatMap((run) => run.screenshots);
  if (input.gif?.ok && input.gif.file) {
    lines.push(`- Animated run: [${input.gif.file}](${input.gif.file})`);
  } else if (input.gif?.reason) {
    lines.push(`- Animated run: not generated (${input.gif.reason})`);
  }
  lines.push(`- Screenshots: ${shots.length} in [screenshots/](./screenshots/)`);
  lines.push(`- Structured log: [run.jsonl](./run.jsonl)`);
  lines.push(`- Full transcript: [transcript.md](./transcript.md)`);
  lines.push(`- Machine verdict: [report.json](./report.json)`);
  lines.push(`- Test plan: [plan.md](./plan.md)`);
  lines.push('');
  if (shots.length > 0) {
    lines.push('| # | Scenario | Caption | File |');
    lines.push('| --- | --- | --- | --- |');
    shots.forEach((shot, index) => {
      lines.push(
        `| ${index + 1} | ${shot.scenarioId ?? '—'} | ${tableCell(shot.caption)} | [${shot.relToRun.split('/').pop()}](./${shot.relToRun}) |`,
      );
    });
    lines.push('');
  }

  lines.push('## How this verdict was produced');
  lines.push('');
  lines.push('1. The ticket was converted into acceptance criteria whose quotes are verified against the issue text.');
  lines.push('2. A plan was generated and checked for full AC coverage and absence of selectors.');
  lines.push('3. An executor agent drove the browser through Playwright MCP, one action at a time, with step/time/loop budgets.');
  lines.push('4. Every claimed observation quote was checked in code against the recorded browser output (the evidence linter).');
  lines.push('5. An independent verifier model judged each criterion from the transcript only, without seeing the executor\'s reasoning.');
  lines.push('6. The final status was computed in code: PASS requires verified evidence; a blocked scenario can never produce a pass.');
  lines.push('');

  lines.push('## Environment');
  lines.push('');
  lines.push(`- Node ${meta.nodeVersion} on ${meta.platform}`);
  lines.push(`- Config: ${codeSpan(config.configFile ?? 'defaults')}`);
  lines.push(`- Started: ${meta.startedAt}`);
  lines.push(`- Finished: ${new Date().toISOString()}`);
  if (meta.gitCommit) lines.push(`- Commit: ${codeSpan(meta.gitCommit)}`);
  lines.push('');

  return lines.join('\n');
}

export function renderTranscript(input: ReportInput): string {
  const lines: string[] = [];
  lines.push(`# Agent transcript — ${input.ticket.title}`);
  lines.push('');
  lines.push(`Run ${input.runId} · target ${input.meta.targetUrl} · model ${input.meta.model}`);
  lines.push('');
  lines.push(
    'This is the executor\'s step-by-step reasoning, actions and raw observations. ' +
      'It is intentionally verbose: the verifier and the linter work from this record.',
  );
  lines.push('');

  for (const run of input.runs) {
    lines.push(`## ${run.scenario.id} — ${run.scenario.title}`);
    lines.push('');
    lines.push(`Outcome: **${run.outcome}**${run.abortReason ? ` (${run.abortReason})` : ''} · attempt ${run.attempt} · ${run.steps.length} steps · ${formatDuration(run.durationMs)}`);
    lines.push('');
    lines.push(`Acceptance criteria: ${run.scenario.acIds.join(', ')}`);
    lines.push('');

    for (const step of run.steps) {
      lines.push(`### Step ${step.index + 1}`);
      if (step.text.trim()) {
        lines.push('');
        lines.push(`**Thought.** ${step.text.trim()}`);
      }
      const calls = step.toolCalls.filter((call) => call.name !== 'finish_scenario');
      if (calls.length > 0) {
        lines.push('');
        lines.push('**Action.**');
        for (const call of calls) {
          lines.push(`- \`${call.name}\` ${JSON.stringify(call.args)}`);
        }
      }
      const results = step.toolResults.filter((result) => result.name !== 'finish_scenario');
      if (results.length > 0) {
        lines.push('');
        lines.push('**Observation.**');
        for (const result of results) {
          lines.push('');
          lines.push('```text');
          lines.push(result.output.slice(0, 4000));
          lines.push('```');
        }
      }
      lines.push('');
    }

    if (run.finish) {
      lines.push('### Executor finish payload');
      lines.push('');
      lines.push('```json');
      lines.push(JSON.stringify(run.finish, null, 2));
      lines.push('```');
      lines.push('');
    }
  }

  lines.push('## Evidence linter');
  lines.push('');
  lines.push('| AC | Claimed | Quote | Verified | Note |');
  lines.push('| --- | --- | --- | --- | --- |');
  for (const finding of input.findings) {
    lines.push(
      `| ${finding.acId} | ${finding.claimedStatus} | ${tableCell(finding.quote)} | ${finding.verified ? 'yes' : 'no'} | ${tableCell(finding.reason)} |`,
    );
  }
  lines.push('');
  lines.push('## Verifier output');
  lines.push('');
  lines.push('```json');
  lines.push(JSON.stringify(input.judge, null, 2));
  lines.push('```');
  lines.push('');
  return lines.join('\n');
}

export function renderJunit(input: ReportInput): string {
  const { verdict, spec, ticket } = input;
  const failures = verdict.acVerdicts.filter((ac) => ac.status === 'FAIL').length;
  const skipped = verdict.acVerdicts.filter((ac) => ac.status !== 'PASS' && ac.status !== 'FAIL').length;
  const time = (input.runs.reduce((sum, run) => sum + run.durationMs, 0) / 1000).toFixed(2);

  const lines: string[] = [];
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  lines.push(
    `<testsuites name="vinyl-qa-agent" tests="${spec.acceptanceCriteria.length}" failures="${failures}" skipped="${skipped}" time="${time}">`,
  );
  lines.push(
    `  <testsuite name="${escapeXml(`Issue #${ticket.id}: ${ticket.title}`)}" tests="${spec.acceptanceCriteria.length}" failures="${failures}" skipped="${skipped}" time="${time}">`,
  );
  for (const ac of verdict.acVerdicts) {
    lines.push(`    <testcase classname="${escapeXml(`AC.${ac.acId}`)}" name="${escapeXml(ac.statement)}" time="0">`);
    if (ac.status === 'FAIL') {
      lines.push(
        `      <failure message="${escapeXml(ac.reasoning)}">${escapeXml(
          `${ac.statement}\n\nEvidence: ${ac.evidenceQuote || '(none)'}`,
        )}</failure>`,
      );
    } else if (ac.status !== 'PASS') {
      lines.push(`      <skipped message="${escapeXml(ac.reasoning)}" />`);
    }
    lines.push('    </testcase>');
  }
  lines.push('  </testsuite>');
  lines.push('</testsuites>');
  return lines.join('\n');
}

/** Rough per-million-token prices; used only for a sanity-check cost line. */
const PRICES: Array<{ match: RegExp; input: number; output: number }> = [
  { match: /gpt-4\.1-mini/i, input: 0.4, output: 1.6 },
  { match: /gpt-4\.1/i, input: 2, output: 8 },
  { match: /gpt-4o-mini/i, input: 0.15, output: 0.6 },
  { match: /gpt-4o/i, input: 2.5, output: 10 },
  { match: /gpt-5/i, input: 1.25, output: 10 },
  { match: /claude.*sonnet/i, input: 3, output: 15 },
  { match: /claude.*haiku/i, input: 0.8, output: 4 },
  { match: /gemini.*flash/i, input: 0.3, output: 2.5 },
];

export function estimateCost(model: string, inputTokens: number, outputTokens: number): number | undefined {
  const price = PRICES.find((entry) => entry.match.test(model));
  if (!price) return undefined;
  return (inputTokens / 1_000_000) * price.input + (outputTokens / 1_000_000) * price.output;
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
