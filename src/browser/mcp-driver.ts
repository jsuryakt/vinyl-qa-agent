import { createRequire } from 'node:module';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

/**
 * Thin, well-typed wrapper around the Playwright MCP server.
 *
 * Why not talk to Playwright directly? The assignment asks for an agentic
 * browser tool, and MCP gives us a stable, model-friendly contract: ARIA
 * snapshots with refs and semantic click/type tools.
 * Wrapping it here keeps the rest of the codebase independent of both MCP and
 * Playwright, so a different driver (or a hosted browser) can be dropped in.
 */

export interface McpToolDescriptor {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpCallResult {
  text: string;
  isError: boolean;
}

export interface McpBrowserOptions {
  /** Working directory for the MCP server; also the workspace root for files. */
  cwd: string;
  headless: boolean;
  viewport: string;
  /** Directory for automatically named MCP output files. */
  outputDir?: string;
  /** Allow screenshots outside the workspace root. */
  allowUnrestrictedFileAccess?: boolean;
}

export class McpBrowser {
  private constructor(
    private readonly client: Client,
    private readonly transport: StdioClientTransport,
  ) {}

  static async launch(options: McpBrowserOptions): Promise<McpBrowser> {
    const require = createRequire(import.meta.url);
    const pkgPath = require.resolve('@playwright/mcp/package.json');
    const cliPath = path.join(path.dirname(pkgPath), 'cli.js');

    const args = [cliPath, '--isolated', '--snapshot-mode', 'none', '--image-responses', 'omit'];
    if (options.headless) args.push('--headless');
    args.push('--viewport-size', options.viewport);
    args.push('--timeout-action', '8000', '--timeout-navigation', '45000');
    if (options.outputDir) args.push('--output-dir', options.outputDir);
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
      await transport.close().catch(() => undefined);
      throw new Error(
        `Could not start the Playwright MCP server: ${(error as Error).message}\n` +
          `Last server output:\n${stderrBuffer.slice(-15).join('\n') || '(none)'}`,
      );
    }
    return new McpBrowser(client, transport);
  }

  async listTools(): Promise<McpToolDescriptor[]> {
    const { tools } = await this.client.listTools();
    return tools.map((tool) => ({
      name: tool.name,
      description: tool.description ?? '',
      inputSchema: (tool.inputSchema ?? { type: 'object', properties: {} }) as Record<string, unknown>,
    }));
  }

  async call(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<McpCallResult> {
    const result = (await this.client.callTool(
      { name, arguments: args }, undefined, { signal, timeout: 60_000 },
    )) as { content?: Array<{ type: string; text?: string }>; isError?: boolean };

    const blocks = result.content ?? [];
    const text = blocks
      .filter((block) => block.type === 'text')
      .map((block) => block.text ?? '')
      .join('\n')
      .trim();

    return {
      text: text || '(tool returned no text)',
      isError: result.isError === true,
    };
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
