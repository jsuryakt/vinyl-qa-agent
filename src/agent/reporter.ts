import type { RunMeta } from '../evidence/recorder.js';
import type { FinalVerdict, Ticket } from '../schemas.js';
import { codeSpan, tableCell } from '../util/text.js';
import type { ScenarioRun } from './executor.js';

export function renderReport(meta: RunMeta, ticket: Ticket, verdict: FinalVerdict, runs: ScenarioRun[]): string {
  const lines = [
    `# QA run — ${ticket.title}`, '',
    `**Verdict: ${verdict.status}**`, '',
    verdict.summary, '',
    `- Issue: ${ticket.url ? `[#${ticket.id}](${ticket.url})` : `#${ticket.id}`}`,
    `- Target: ${codeSpan(meta.targetUrl)}`,
    `- Executor: ${codeSpan(`${meta.provider}/${meta.model}`)} · Judge: ${codeSpan(meta.judgeModel)}`,
    `- Evidence source: ${meta.execution}`,
    `- Started: ${meta.startedAt}`, '',
    '## Acceptance criteria', '',
    '| Criterion | Verdict | Browser evidence |',
    '| --- | --- | --- |',
  ];
  for (const ac of verdict.acVerdicts) {
    const citations = ac.citations.map(({ scenarioId, step, line, quote }) => {
      const attempt = runs.find((run) => run.scenario.id === scenarioId)?.attempt;
      return `${scenarioId} step ${step}, line ${line}${attempt && attempt > 1 ? ` (attempt ${attempt})` : ''} · ${codeSpan(quote)}`;
    });
    lines.push(`| ${ac.acId} · ${tableCell(ac.statement)} | **${ac.status}** | ${tableCell(citations.join('<br>') || ac.reasoning)} |`);
  }

  lines.push('', '## Scenarios', '');
  for (const run of runs) {
    const reason = run.abortReason ?? run.finish?.summary;
    lines.push(`- **${run.scenario.id}** ${run.scenario.title} · ${run.outcome} in ${run.steps.length} steps (attempt ${run.attempt})${reason ? ` · ${reason}` : ''}`);
  }
  if (verdict.healedScenarios.length) lines.push('', `Recovered on retry: ${verdict.healedScenarios.join(', ')}.`);

  if (verdict.status !== 'PASS') {
    lines.push('', '## Findings', '', `- Category: ${verdict.failureCategory}`);
    if (verdict.suspectedArea) lines.push(`- Suspected area: ${verdict.suspectedArea}`);
    for (const ac of verdict.acVerdicts.filter((ac) => ac.status !== 'PASS')) {
      lines.push(`- ${ac.acId}: ${ac.reasoning}`);
    }
    if (verdict.reproSteps.length) {
      lines.push('', '### Reproduction', '', ...verdict.reproSteps.map((step, index) => `${index + 1}. ${step}`));
    }
  }

  lines.push('', '## Evidence', '', '- [Actions and browser observations](./run.jsonl)');
  const shots = runs.flatMap((run) => run.screenshots);
  if (shots.length) lines.push('- [Sequential screenshots](./screenshots/)', '',
    ...shots.map((shot) => `- [${shot.caption}](./${shot.relToRun})`),
  );
  return lines.join('\n') + '\n';
}
