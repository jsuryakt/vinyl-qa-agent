import { jsonSchema, tool, type ToolSet } from 'ai';
import type { JSONSchema7 } from 'ai';
import type { NormalizedStep } from '../llm/client.js';
import { truncate } from '../util/text.js';
import type { McpBrowser, McpToolDescriptor } from './mcp-driver.js';

/**
 * Converts Playwright MCP tools into model-facing tools with three additions:
 *
 *  1. An allowlist — no file uploads, drag/drop, tabs, or arbitrary code
 *     execution. The agent can only do things a shopper could do.
 *  2. A scope guard — navigation is restricted to the target app's origin.
 *  3. Auto-observation — after every state-changing action we capture a fresh
 *     ARIA snapshot and append it to the tool result. The model never has to
 *     guess what happened, and the guardrail layer gets a reliable fingerprint
 *     of page state for free.
 */

export const TOOL_ALLOWLIST = [
  'browser_navigate',
  'browser_snapshot',
  'browser_find',
  'browser_click',
  'browser_type',
  'browser_fill_form',
  'browser_press_key',
  'browser_select_option',
  'browser_navigate_back',
  'browser_hover',
  'browser_wait_for',
] as const;

const MUTATING = new Set([
  'browser_navigate',
  'browser_navigate_back',
  'browser_click',
  'browser_type',
  'browser_fill_form',
  'browser_press_key',
  'browser_select_option',
  'browser_hover',
]);

const TOOL_GUIDANCE: Record<string, string> = {
  browser_navigate:
    'Open an absolute URL. Only the app under test is reachable; navigation elsewhere is refused.',
  browser_snapshot:
    'Return the current accessibility tree with element refs. Call this whenever you need fresh state. Refs expire after the next action.',
  browser_find:
    'Search the current accessibility tree for text or a regex and return matching nodes with their refs. Cheaper than a full snapshot when you know what you are looking for.',
  browser_click:
    'Click an element. `target` must be a ref such as "e12" taken from the most recent snapshot, and `element` must describe it in human terms.',
  browser_type:
    'Type into an input or textarea. `target` must be a ref from the most recent snapshot. Set submit=true to press Enter afterwards.',
  browser_fill_form: 'Fill several labelled form fields in one call.',
  browser_press_key: 'Press a key such as Enter, Tab or Escape.',
  browser_select_option: 'Choose one or more options in a select element.',
  browser_navigate_back: 'Go back in browser history.',
  browser_hover: 'Hover an element to reveal menus or tooltips.',
  browser_wait_for: 'Wait for text to appear or for a fixed amount of time.',
};

export interface ToolEvent {
  type: 'call' | 'result' | 'snapshot' | 'blocked';
  tool: string;
  args?: Record<string, unknown>;
  text?: string;
  isError?: boolean;
  durationMs?: number;
  /** Full, untruncated page state — the model sees a truncated copy. */
  snapshot?: string;
}

export interface BuildToolsOptions {
  browser: McpBrowser;
  baseUrl: string;
  scope: string[];
  maxSnapshotChars: number;
  onEvent?: (event: ToolEvent) => void | Promise<void>;
  allowlist?: readonly string[];
  extraTools?: ToolSet;
}

export interface BuiltTools {
  tools: ToolSet;
  available: string[];
  missing: string[];
}

export interface BrowserToolOutput {
  text: string;
  isError: boolean;
  observation?: string;
}

export async function buildBrowserTools(options: BuildToolsOptions): Promise<BuiltTools> {
  const allowlist = new Set(options.allowlist ?? TOOL_ALLOWLIST);
  const descriptors = await options.browser.listTools();
  const tools: ToolSet = {};

  const available: string[] = [];
  const missing: string[] = [];
  const page = { visitedTarget: false };

  for (const descriptor of descriptors) {
    if (!allowlist.has(descriptor.name)) continue;
    available.push(descriptor.name);
    tools[descriptor.name] = makeTool(descriptor, options, page);
  }

  for (const name of allowlist) {
    if (!available.includes(name)) missing.push(name);
  }

  return { tools: { ...tools, ...(options.extraTools ?? {}) }, available, missing };
}

function makeTool(
  descriptor: McpToolDescriptor, options: BuildToolsOptions, page: { visitedTarget: boolean },
) {
  const guidance = TOOL_GUIDANCE[descriptor.name];
  const description = guidance
    ? `${descriptor.description}\n\nAgent guidance: ${guidance}`
    : descriptor.description;

  return tool({
    description,
    inputSchema: jsonSchema<Record<string, unknown>>(descriptor.inputSchema as JSONSchema7),
    toModelOutput: ({ output }) => ({ type: 'text', value: (output as BrowserToolOutput).text }),
    execute: async (args: Record<string, unknown>, { abortSignal }): Promise<BrowserToolOutput> => {
      const started = Date.now();
      await options.onEvent?.({ type: 'call', tool: descriptor.name, args });

      if (descriptor.name === 'browser_navigate') {
        const target = String(args.url ?? '');
        const allowed = isNavigationAllowed(target, options.baseUrl, options.scope);
        if (allowed.ok && !page.visitedTarget && new URL(target, options.baseUrl).href !== new URL(options.baseUrl).href) {
          allowed.ok = false;
          allowed.reason = `The first navigation must use the exact start URL: ${options.baseUrl}`;
        }
        if (!allowed.ok) {
          await options.onEvent?.({
            type: 'blocked',
            tool: descriptor.name,
            args,
            text: allowed.reason,
            isError: true,
          });
          return { text: `BLOCKED_BY_SCOPE: ${allowed.reason}`, isError: true };
        }
      }

      let result;
      try {
        result = await options.browser.call(descriptor.name, args, abortSignal);
      } catch (error) {
        const message = `Tool ${descriptor.name} failed: ${(error as Error).message}`;
        await options.onEvent?.({
          type: 'result',
          tool: descriptor.name,
          args,
          text: message,
          isError: true,
          durationMs: Date.now() - started,
        });
        return { text: message, isError: true };
      }

      let text = result.text;
      if (descriptor.name === 'browser_navigate' && !result.isError) page.visitedTarget = true;
      let observation = !result.isError && ['browser_snapshot', 'browser_find'].includes(descriptor.name)
        ? withoutActionCode(text)
        : undefined;

      if (MUTATING.has(descriptor.name) && !result.isError) {
        try {
          const snapshot = await options.browser.call('browser_snapshot', {}, abortSignal);
          if (!snapshot.isError) {
            const full = withoutActionCode(snapshot.text);
            observation = truncate(
              full,
              options.maxSnapshotChars,
              '\n… [snapshot truncated — use browser_find to locate specific elements]',
            );
            await options.onEvent?.({
              type: 'snapshot',
              tool: descriptor.name,
              snapshot: full,
              durationMs: Date.now() - started,
            });
            text = observation;
          }
        } catch (error) {
          text += `\n\n[warning] Could not capture a post-action snapshot: ${(error as Error).message}`;
        }
      }

      await options.onEvent?.({
        type: 'result',
        tool: descriptor.name,
        args,
        text,
        isError: result.isError,
        durationMs: Date.now() - started,
      });

      return { text, isError: result.isError, observation };
    },
  });
}

/** MCP can show the generated Playwright call ahead of the observed page state. */
function withoutActionCode(text: string): string {
  return text.replace(/^### Ran Playwright code\r?\n```[^\n]*\n[\s\S]*?\n```\s*/, '');
}

export function isNavigationAllowed(
  target: string,
  baseUrl: string,
  scope: string[],
): { ok: boolean; reason: string } {
  let url: URL;
  let base: URL;
  try {
    url = new URL(target, baseUrl);
    base = new URL(baseUrl);
  } catch {
    return { ok: false, reason: `"${target}" is not a valid URL.` };
  }

  if (url.origin !== base.origin) {
    return {
      ok: false,
      reason: `${url.origin} is outside the app under test (${base.origin}). Do not leave the target application.`,
    };
  }

  const allowsEverything = scope.length === 0 || scope.includes('*');
  if (allowsEverything) return { ok: true, reason: '' };

  const path = url.pathname;
  const matched = scope.some((entry) => {
    if (entry === '/') return path === '/';
    if (entry.endsWith('*')) return path.startsWith(entry.slice(0, -1));
    // A trailing slash means "this section and everything under it".
    if (entry.endsWith('/')) return path === entry.slice(0, -1) || path.startsWith(entry);
    return path === entry;
  });

  if (!matched) {
    return {
      ok: false,
      reason: `${path} is outside the agreed test scope (${scope.join(', ')}).`,
    };
  }
  return { ok: true, reason: '' };
}

/** Tools whose calls change page state and therefore deserve a snapshot. */
export function isMutatingTool(name: string): boolean {
  return MUTATING.has(name);
}

/** Line numbers reset for each step. Both rendering and citation lookup use this ordering. */
export function observationLines(step: NormalizedStep): string[] {
  return step.toolResults
    .flatMap((result) => !result.isError && result.observation ? result.observation.split(/\r?\n/) : [])
    .filter((line) => line.trim() !== '' && !line.trim().startsWith('```') &&
      !line.trim().startsWith('### ') && !line.trim().startsWith('… [snapshot truncated'));
}
