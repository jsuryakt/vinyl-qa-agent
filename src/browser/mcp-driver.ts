import { createRequire } from 'node:module';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

/**
 * Thin, well-typed wrapper around the Playwright MCP server.
 *
 * Why not talk to Playwright directly? The assignment asks for an agentic
 * browser tool, and MCP gives us a stable, model-friendly contract: ARIA
 * snapshots with refs, semantic click/type tools, console + network access.
 * Wrapping it here keeps the rest of the codebase independent of both MCP and
 * Playwright, so a different driver (or a hosted browser) can be dropped in.
 */

export interface McpToolDescriptor {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  readOnly: boolean;
}

export interface McpCallResult {
  text: string;
  isError: boolean;
  images: string[];
  raw: unknown;
}

export interface McpBrowserOptions {
  /** Working directory for the MCP server; also the workspace root for files. */
  cwd: string;
  headless: boolean;
  viewport: string;
  /** Directory for automatically named MCP output files. */
  outputDir?: string;
  /** Enable coordinate/vision tooling in the MCP server. */
  vision?: boolean;
  actionTimeoutMs?: number;
  navigationTimeoutMs?: number;
  /** Allow screenshots outside the workspace root. */
  allowUnrestrictedFileAccess?: boolean;
}

export class McpBrowser {
  private constructor(
    private readonly client: Client,
    private readonly transport: StdioClientTransport,
    private readonly stderrBuffer: string[],
  ) {}

  static async launch(options: McpBrowserOptions): Promise<McpBrowser> {
    const require = createRequire(import.meta.url);
    const pkgPath = require.resolve('@playwright/mcp/package.json');
    const cliPath = path.join(path.dirname(pkgPath), 'cli.js');

    const args = [cliPath, '--isolated', '--snapshot-mode', 'none', '--image-responses', 'omit'];
    if (options.headless) args.push('--headless');
    args.push('--viewport-size', options.viewport);
    args.push('--timeout-action', String(options.actionTimeoutMs ?? 8000));
    args.push('--timeout-navigation', String(options.navigationTimeoutMs ?? 45000));
    if (options.outputDir) args.push('--output-dir', options.outputDir);
    if (options.vision) args.push('--caps', 'vision');
    if (options.allowUnrestrictedFileAccess) args.push('--allow-unrestricted-file-access');

    const transport = new StdioClientTransport({
      command: process.execPath,
      args,
      cwd: options.cwd,
      env: { ...process.env } as Record<string, string>,
      stderr: 'pipe',
    });

    const stderrBuffer: string[] = [];
    transport.stderr?.on('data', (chunk: Buffer | string) => {
      const line = String(chunk).trimEnd();
      if (!line) return;
      stderrBuffer.push(line);
      if (stderrBuffer.length > 200) stderrBuffer.shift();
      if (process.env.QA_DEBUG_MCP) process.stderr.write(`[playwright-mcp] ${line}\n`);
    });

    const client = new Client({ name: 'vinyl-qa-agent', version: '1.0.0' });
    try {
      await client.connect(transport);
    } catch (error) {
      throw new Error(
        `Could not start the Playwright MCP server: ${(error as Error).message}\n` +
          `Last server output:\n${stderrBuffer.slice(-15).join('\n') || '(none)'}`,
      );
    }
    return new McpBrowser(client, transport, stderrBuffer);
  }

  async listTools(): Promise<McpToolDescriptor[]> {
    const { tools } = await this.client.listTools();
    return tools.map((tool) => ({
      name: tool.name,
      description: tool.description ?? '',
      inputSchema: (tool.inputSchema ?? { type: 'object', properties: {} }) as Record<string, unknown>,
      readOnly: tool.annotations?.readOnlyHint === true,
    }));
  }

  async call(name: string, args: Record<string, unknown>, timeoutMs = 60_000): Promise<McpCallResult> {
    const result = (await withTimeout(
      this.client.callTool({ name, arguments: args }),
      timeoutMs,
      `Playwright MCP tool "${name}" timed out after ${timeoutMs}ms`,
    )) as { content?: Array<{ type: string; text?: string; data?: string }>; isError?: boolean };

    const blocks = result.content ?? [];
    const text = blocks
      .filter((block) => block.type === 'text')
      .map((block) => block.text ?? '')
      .join('\n')
      .trim();
    const images = blocks.filter((block) => block.type === 'image').map((block) => block.data ?? '');

    return {
      text: text || '(tool returned no text)',
      isError: result.isError === true,
      images,
      raw: result,
    };
  }

  get diagnostics(): string {
    return this.stderrBuffer.slice(-20).join('\n');
  }

  async close(): Promise<void> {
    try {
      await this.client.close();
    } catch {
      // best effort — the process may already be gone
    }
    try {
      await this.transport.close();
    } catch {
      // ignore
    }
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}
