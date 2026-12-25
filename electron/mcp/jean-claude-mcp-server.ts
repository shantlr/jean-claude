/**
 * Jean-Claude MCP Server
 *
 * A standalone MCP server that exposes tools for spawning sub-agent sessions
 * via Claude Code or OpenCode backends. Runs as a separate Node.js process using stdio
 * transport, intended to be registered via `claude mcp add`.
 *
 * Recursion is guarded by the JC_MCP_DEPTH environment variable (max depth 3).
 */

import { createOpencode } from '@opencode-ai/sdk/v2';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
// eslint-disable-next-line sort-imports
import { ElicitResultSchema } from '@modelcontextprotocol/sdk/types.js';
// eslint-disable-next-line sort-imports
import type { ElicitRequestFormParams } from '@modelcontextprotocol/sdk/types.js';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

import {
  ASK_QUESTION_TOOL_SCHEMA,
  askQuestionViaBridge,
} from './ask-question-bridge';
import { formatElicitationResult } from './format-elicitation-result';

import type { AgentBackendType } from '@shared/agent-backend-types';
import {
  buildAskQuestionElicitationSchema,
} from '@shared/attached-files';
import type { ThinkingEffort } from '@shared/types';

const MAX_DEPTH = 3;
const BACKEND_ENUM = z.enum(['claude-code', 'opencode']);
// The MCP SDK defaults related requests to 60 seconds. Elicitation lifetime is
// controlled by the Jean-Claude UI, so use the largest safe Node timer value;
// the request is still cancelled through extra.signal when the session closes.
const ELICITATION_REQUEST_TIMEOUT_MS = 2_147_000_000;
const THINKING_EFFORT_ENUM = z.enum([
  'default',
  'none',
  'low',
  'medium',
  'high',
  'max',
  'xhigh',
]);

function isAgentToolEnabled(): boolean {
  return process.env.JC_MCP_ENABLE_AGENT_TOOL === '1';
}

function isReviewToolEnabled(): boolean {
  return process.env.JC_MCP_ENABLE_REVIEW_TOOL === '1';
}

function isCodexElicitationEnabled(): boolean {
  return process.env.JC_MCP_USE_CODEX_ELICITATION === '1';
}

function getMcpWorkingDirectory(): string {
  const workdirArgIndex = process.argv.indexOf('--workdir');
  const workdirArg =
    workdirArgIndex >= 0 ? process.argv[workdirArgIndex + 1]?.trim() : '';
  if (workdirArg) return workdirArg;

  const configured = process.env.JC_MCP_WORKDIR?.trim();
  if (configured) return configured;
  return process.cwd();
}

/**
 * Get the current recursion depth from the JC_MCP_DEPTH environment variable.
 */
function getCurrentDepth(): number {
  const raw = process.env.JC_MCP_DEPTH;
  if (!raw) return 0;
  const parsed = parseInt(raw, 10);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * Build an environment object for the sub-agent with an incremented depth counter.
 * Strips NODE_ENV to avoid interfering with tools like vitest.
 */
function buildSubAgentEnv(currentDepth: number): Record<string, string> {
  const {
    NODE_ENV: _nodeEnv,
    OPENCODE_CONFIG_CONTENT: _opencodeConfig,
    JC_MCP_ENABLE_AGENT_TOOL: _agentTool,
    JC_MCP_ENABLE_REVIEW_TOOL: _reviewTool,
    ...rest
  } = process.env;
  return {
    ...(rest as Record<string, string>),
    JC_MCP_DEPTH: String(currentDepth + 1),
  };
}

/**
 * Run a query() call and collect the final text output from the assistant.
 *
 * The SDK generator yields messages of various types. We collect text content
 * blocks from assistant messages and return the last one, which represents
 * the agent's final output.
 */
async function collectQueryResult(
  generator: ReturnType<typeof query>,
): Promise<string> {
  let lastText = '';

  for await (const message of generator) {
    const msg = message as {
      type: string;
      content?: Array<{ type: string; text?: string }>;
      result?: string | Record<string, unknown>;
    };

    // Collect text from assistant messages
    if (msg.type === 'assistant' && msg.content) {
      const textBlocks = msg.content.filter(
        (block) => block.type === 'text' && block.text,
      );
      if (textBlocks.length > 0) {
        lastText = textBlocks.map((block) => block.text).join('\n');
      }
    }

    // Result messages contain the final output
    if (msg.type === 'result') {
      if (typeof msg.result === 'string') {
        lastText = msg.result;
      } else if (msg.result) {
        lastText = JSON.stringify(msg.result);
      }
    }
  }

  return lastText || 'No output produced.';
}

function parseOpenCodeModel(
  model?: string,
): { providerID: string; modelID: string; variant?: string } | undefined {
  if (!model || model === 'default') return undefined;
  if (!model.includes('/')) return undefined;
  const [providerID, ...rest] = model.split('/');
  if (!providerID || rest.length === 0) return undefined;
  return { providerID, modelID: rest.join('/') };
}

function getOpenCodeVariant(thinkingEffort?: ThinkingEffort): string | null {
  return thinkingEffort && thinkingEffort !== 'default' ? thinkingEffort : null;
}

function extractOpenCodeText(response: {
  data?: {
    parts?: Array<{ type?: string; text?: string }>;
  };
}): string {
  const text = (response.data?.parts ?? [])
    .filter((part) => part.type === 'text')
    .map((part) => part.text ?? '')
    .join('\n\n')
    .trim();
  return text || 'No output produced.';
}

async function runClaudeSubAgent({
  prompt,
  model,
  thinkingEffort,
  currentDepth,
  readOnly,
}: {
  prompt: string;
  model?: string;
  thinkingEffort?: ThinkingEffort;
  currentDepth: number;
  readOnly: boolean;
}): Promise<string> {
  const cwd = getMcpWorkingDirectory();

  const options: NonNullable<Parameters<typeof query>[0]['options']> = {
    cwd,
    settingSources: ['user', 'project'],
    env: buildSubAgentEnv(currentDepth),
    persistSession: false,
  };

  if (model) {
    options.model = model;
  }

  if (
    thinkingEffort === 'low' ||
    thinkingEffort === 'medium' ||
    thinkingEffort === 'high' ||
    thinkingEffort === 'xhigh' ||
    thinkingEffort === 'max'
  ) {
    options.effort = thinkingEffort;
  }

  if (readOnly) {
    options.allowedTools = ['Read', 'Glob', 'Grep', 'Bash'];
  } else {
    options.permissionMode = 'acceptEdits';
  }

  const generator = query({ prompt, options });
  return collectQueryResult(generator);
}

async function runOpenCodeSubAgent({
  prompt,
  model,
  thinkingEffort,
  readOnly,
}: {
  prompt: string;
  model?: string;
  thinkingEffort?: ThinkingEffort;
  readOnly: boolean;
}): Promise<string> {
  const cwd = getMcpWorkingDirectory();
  const { client, server } = await createOpencode({
    hostname: '127.0.0.1',
    port: 0,
    timeout: 30_000,
  });

  try {
    const created = await client.session.create({
      directory: cwd,
    });
    const sessionId = created.data?.id;
    if (!sessionId) {
      throw new Error('Failed to create OpenCode sub-agent session');
    }

    const enhancedPrompt = readOnly
      ? `${prompt}\n\nUse only Read/Glob/Grep style tools. Do not fetch web content.`
      : prompt;

    const modelConfig = parseOpenCodeModel(model);
    const variant = getOpenCodeVariant(thinkingEffort);
    const response = await client.session.prompt({
      sessionID: sessionId,
      directory: cwd,
      parts: [{ type: 'text', text: enhancedPrompt }],
      agent: 'plan',
      ...(modelConfig ? { model: modelConfig } : {}),
      ...(variant ? { variant } : {}),
    });

    await client.session.delete({
      sessionID: sessionId,
      directory: cwd,
    });

    return extractOpenCodeText(response);
  } finally {
    server.close();
  }
}

async function runSubAgent({
  backend,
  prompt,
  model,
  thinkingEffort,
  currentDepth,
  readOnly,
}: {
  backend: AgentBackendType;
  prompt: string;
  model?: string;
  thinkingEffort?: ThinkingEffort;
  currentDepth: number;
  readOnly: boolean;
}): Promise<string> {
  if (backend === 'opencode') {
    return runOpenCodeSubAgent({ prompt, model, thinkingEffort, readOnly });
  }
  return runClaudeSubAgent({
    prompt,
    model,
    thinkingEffort,
    currentDepth,
    readOnly,
  });
}

async function main(): Promise<void> {
  const server = new McpServer({
    name: 'jean-claude-agent',
    version: '1.0.0',
  });

  if (isAgentToolEnabled()) {
    // --- Tool: run_agent ---
    server.tool(
      'run_agent',
      'Run a full agent session to complete a task. The agent can use tools (bash, read, write, etc.) to accomplish the task.',
      {
        prompt: z.string().describe('The task prompt for the agent'),
        backend: BACKEND_ENUM.optional().describe(
          'Backend to run the sub-agent with',
        ),
        model: z
          .string()
          .optional()
          .describe("Model to use (e.g., 'sonnet', 'opus', 'haiku')"),
      },
      async ({ prompt, backend, model }) => {
        const currentDepth = getCurrentDepth();

        if (currentDepth >= MAX_DEPTH) {
          console.error(
            `[jean-claude-mcp] Recursion depth ${currentDepth} exceeds max ${MAX_DEPTH}`,
          );
          return {
            content: [
              {
                type: 'text' as const,
                text: `Error: Maximum agent nesting depth (${MAX_DEPTH}) reached. Cannot spawn another sub-agent.`,
              },
            ],
            isError: true,
          };
        }

        try {
          console.error(
            `[jean-claude-mcp] run_agent: depth=${currentDepth}, backend=${backend ?? 'claude-code'}, model=${model ?? 'default'}, prompt="${prompt.slice(0, 100)}..."`,
          );

          const result = await runSubAgent({
            backend: backend ?? 'claude-code',
            prompt,
            model,
            currentDepth,
            readOnly: false,
          });

          console.error(
            `[jean-claude-mcp] run_agent completed: ${result.length} chars`,
          );

          return {
            content: [{ type: 'text' as const, text: result }],
          };
        } catch (error) {
          const errorMessage =
            error instanceof Error ? error.message : String(error);
          console.error(`[jean-claude-mcp] run_agent error: ${errorMessage}`);

          return {
            content: [
              {
                type: 'text' as const,
                text: `Error running agent: ${errorMessage}`,
              },
            ],
            isError: true,
          };
        }
      },
    );
  }

  if (isReviewToolEnabled()) {
    // --- Tool: run_review ---
    server.tool(
      'run_review',
      'Run a read-only code review. The agent can only read files and produce text output, it cannot modify anything.',
      {
        prompt: z.string().describe('What to review and what to focus on'),
        backend: BACKEND_ENUM.optional().describe(
          'Backend to run the review with',
        ),
        model: z
          .string()
          .optional()
          .describe('Model to use for the review (e.g. opus, sonnet, haiku)'),
        thinkingEffort: THINKING_EFFORT_ENUM.optional().describe(
          'Thinking effort / OpenCode variant to use for the review',
        ),
      },
      async ({ prompt, backend, model, thinkingEffort }) => {
        const currentDepth = getCurrentDepth();

        if (currentDepth >= MAX_DEPTH) {
          console.error(
            `[jean-claude-mcp] Recursion depth ${currentDepth} exceeds max ${MAX_DEPTH}`,
          );
          return {
            content: [
              {
                type: 'text' as const,
                text: `Error: Maximum agent nesting depth (${MAX_DEPTH}) reached. Cannot spawn another sub-agent.`,
              },
            ],
            isError: true,
          };
        }

        try {
          console.error(
            `[jean-claude-mcp] run_review: depth=${currentDepth}, backend=${backend ?? 'claude-code'}, model=${model ?? 'default'}, thinkingEffort=${thinkingEffort ?? 'default'}, prompt="${prompt.slice(0, 100)}..."`,
          );

          const result = await runSubAgent({
            backend: backend ?? 'claude-code',
            prompt,
            model,
            thinkingEffort,
            currentDepth,
            readOnly: true,
          });

          console.error(
            `[jean-claude-mcp] run_review completed: ${result.length} chars`,
          );

          return {
            content: [{ type: 'text' as const, text: result }],
          };
        } catch (error) {
          const errorMessage =
            error instanceof Error ? error.message : String(error);
          console.error(`[jean-claude-mcp] run_review error: ${errorMessage}`);

          return {
            content: [
              {
                type: 'text' as const,
                text: `Error running review: ${errorMessage}`,
              },
            ],
            isError: true,
          };
        }
      },
    );
  }

  // --- Tool: ask_question ---
  server.tool(
    'ask_question',
    'Ask the user one or more questions through the Jean-Claude task UI and return their answers as plain text. Before calling, put all context the user needs in contextReminder: goal, relevant findings, constraints, tradeoffs, and what decision is needed. Do not rely on a preceding assistant message because prompt grouping may hide it. contextReminder is shown directly to the user and MUST be well-formatted Markdown. Keep it concise and do not repeat the questions. stepId is optional when Jean-Claude can infer a single active route.',
    ASK_QUESTION_TOOL_SCHEMA,
    async (input, extra) => {
      try {
        console.error(
          `[jean-claude-mcp] ask_question: questions=${input.questions.length}`,
        );

        if (isCodexElicitationEnabled()) {
          console.error('[jean-claude-mcp] elicitation request started');
          const result = await extra.sendRequest(
            {
              method: 'elicitation/create',
              params: {
                mode: 'form',
                message: input.contextReminder ?? 'Please answer the following questions.',
                requestedSchema: buildAskQuestionElicitationSchema(
                  input,
                ) as ElicitRequestFormParams['requestedSchema'],
              },
            },
            ElicitResultSchema,
            { signal: extra.signal, timeout: ELICITATION_REQUEST_TIMEOUT_MS },
          );
          console.error(
            `[jean-claude-mcp] elicitation request resolved action=${result.action}`,
          );
          if (result.action !== 'accept' || !result.content) {
            const actionLabel = result.action === 'cancel' ? 'cancelled' : 'declined';
            return {
              content: [{ type: 'text' as const, text: `User ${actionLabel} the questions.` }],
              isError: true,
            };
          }
          return {
            content: [{ type: 'text' as const, text: formatElicitationResult(result.content) }],
          };
        }

        const summary = await askQuestionViaBridge({ input });
        console.error('[jean-claude-mcp] ask_question completed');

        return {
          content: [{ type: 'text' as const, text: summary }],
        };
      } catch (error) {
        const errorMessage =
          error instanceof Error ? error.message : String(error);
        console.error(`[jean-claude-mcp] ask_question error: ${errorMessage}`);

        return {
          content: [
            {
              type: 'text' as const,
              text: `Error asking question: ${errorMessage}`,
            },
          ],
          isError: true,
        };
      }
    },
  );

  // Connect via stdio transport
  const transport = new StdioServerTransport();
  await server.connect(transport);

  console.error('[jean-claude-mcp] Server started on stdio transport');
}

main().catch((error) => {
  console.error('[jean-claude-mcp] Fatal error:', error);
  process.exit(1);
});
