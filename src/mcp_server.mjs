#!/usr/bin/env node
/**
 * QNX-MCP Telemetry Studio — Standard JSON-RPC 2.0 STDIO MCP Server
 *
 * Exposes QNX Neutrino 8.0 RTOS microkernel debugging tools to any MCP-compatible
 * AI agent (Claude Desktop, Cursor, VS Code, Windsurf, Antigravity):
 *   1. qnx_inspect_threads            — Inspect processes, threads, priorities, states, CPU affinity
 *   2. qnx_detect_priority_inversion  — Detect mutex priority inversion chains, worst-case blocking us & PI fixes
 *   3. qnx_analyze_ipc_graph          — Analyze QNX MsgSend/MsgReceive/MsgReply/Pulse topology & deadlocks
 *   4. qnx_export_report              — Generate full Markdown or JSON RTOS diagnostic report
 *
 * Zero external dependencies. Speaks standard MCP JSON-RPC 2.0 over STDIO.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectQnxTelemetry, DEFAULT_QCONN_HOST, DEFAULT_QCONN_PORT } from './qconn_client.mjs';
import { analyzeSnapshot, formatMarkdownReport, formatJsonReport } from './analyzer.mjs';
import { renderPidinText, renderTraceloggerEvents } from './simulator.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');

export const MCP_SERVER_INFO = {
  name: 'qnx-mcp-telemetry-studio',
  version: '1.0.0',
  protocolVersion: '2024-11-05'
};

export const MCP_TOOLS = [
  {
    name: 'qnx_inspect_threads',
    description:
      'Inspect live QNX Neutrino 8.0 target threads (via qconn TCP port 8000 or deterministic simulator fallback), returning PID:TID, scheduling policy (FIFO/RR/OTHER), nominal vs inherited effective priority, state (RUNNING/READY/MUTEX/REPLY/SEND/RECEIVE), CPU affinity, and raw pidin snapshot.',
    inputSchema: {
      type: 'object',
      properties: {
        scenario: {
          type: 'string',
          enum: ['healthy_adas', 'priority_inversion', 'ipc_deadlock', 'live_qconn'],
          default: 'priority_inversion',
          description: 'QNX target scenario or live_qconn for real QEMU/hardware target.'
        },
        host: {
          type: 'string',
          default: DEFAULT_QCONN_HOST,
          description: 'QNX target qconn host (default 127.0.0.1).'
        },
        port: {
          type: 'integer',
          default: DEFAULT_QCONN_PORT,
          description: 'QNX target qconn TCP port (default 8000).'
        },
        stateFilter: {
          type: 'string',
          description: 'Optional thread state filter (e.g., MUTEX, REPLY, SEND, RUNNING).'
        },
        minPriority: {
          type: 'integer',
          description: 'Optional minimum priority filter (0-255).'
        },
        applyInheritanceFix: {
          type: 'boolean',
          default: false,
          description: 'When simulating priority_inversion, toggle PTHREAD_PRIO_INHERIT on mutex_can_bus.'
        }
      }
    }
  },
  {
    name: 'qnx_detect_priority_inversion',
    description:
      'Analyze QNX Neutrino POSIX mutexes and thread scheduler state to detect priority inversion chains, identify medium-priority preempting interferers, verify whether PTHREAD_PRIO_INHERIT resolved the inversion, compute worst-case blocking latency in microseconds vs WCET deadlines, and return an exact C fix snippet.',
    inputSchema: {
      type: 'object',
      properties: {
        scenario: {
          type: 'string',
          enum: ['healthy_adas', 'priority_inversion', 'ipc_deadlock', 'live_qconn'],
          default: 'priority_inversion'
        },
        host: { type: 'string', default: DEFAULT_QCONN_HOST },
        port: { type: 'integer', default: DEFAULT_QCONN_PORT },
        applyInheritanceFix: {
          type: 'boolean',
          default: false,
          description: 'Simulate enabling PTHREAD_PRIO_INHERIT to verify latency reduction.'
        },
        includeTraceEvents: {
          type: 'boolean',
          default: false,
          description: 'Include representative QNX traceprinter kernel event lines.'
        }
      }
    }
  },
  {
    name: 'qnx_analyze_ipc_graph',
    description:
      'Build the QNX microkernel IPC MsgSend/MsgReceive/MsgReply/Pulse channel topology graph, detect cyclic REPLY deadlocks, flag SEND-queue pileups and _NTO_CHF_FIXED_PRIORITY priority-floating hazards, and return actionable mitigation code.',
    inputSchema: {
      type: 'object',
      properties: {
        scenario: {
          type: 'string',
          enum: ['healthy_adas', 'priority_inversion', 'ipc_deadlock', 'live_qconn'],
          default: 'ipc_deadlock'
        },
        host: { type: 'string', default: DEFAULT_QCONN_HOST },
        port: { type: 'integer', default: DEFAULT_QCONN_PORT },
        includeBlockedOnly: {
          type: 'boolean',
          default: false,
          description: 'When true, return only blocked IPC edges and deadlock cycles.'
        }
      }
    }
  },
  {
    name: 'qnx_export_report',
    description:
      'Export a complete QNX Neutrino 8.0 RTOS diagnostic report (Markdown or structured JSON) summarizing RTOS health score, priority inversions, IPC deadlock topology, per-CPU tick utilization, context-switch overhead, and thread states.',
    inputSchema: {
      type: 'object',
      properties: {
        scenario: {
          type: 'string',
          enum: ['healthy_adas', 'priority_inversion', 'ipc_deadlock', 'live_qconn'],
          default: 'priority_inversion'
        },
        host: { type: 'string', default: DEFAULT_QCONN_HOST },
        port: { type: 'integer', default: DEFAULT_QCONN_PORT },
        format: {
          type: 'string',
          enum: ['markdown', 'json'],
          default: 'markdown',
          description: 'Output report format.'
        },
        applyInheritanceFix: { type: 'boolean', default: false }
      }
    }
  }
];

export const MCP_RESOURCES = [
  {
    uri: 'qnx://telemetry/snapshot',
    name: 'Live QNX Neutrino 8.0 Telemetry Snapshot (JSON)',
    description: 'Latest analyzed QNX Neutrino 8.0 RTOS telemetry snapshot.',
    mimeType: 'application/json'
  },
  {
    uri: 'qnx://codelab/prio-inv-demo.c',
    name: 'QNX Neutrino Priority Inversion Reference Demo (C)',
    description: 'Compilable POSIX/QNX Neutrino 8.0 C demo illustrating PTHREAD_PRIO_NONE vs PTHREAD_PRIO_INHERIT.',
    mimeType: 'text/x-c'
  }
];

async function executeTool(name, args = {}) {
  const scenario = args.scenario || (name === 'qnx_analyze_ipc_graph' ? 'ipc_deadlock' : 'priority_inversion');
  const host = args.host || DEFAULT_QCONN_HOST;
  const port = Number(args.port || DEFAULT_QCONN_PORT);
  const mitigationApplied = Boolean(args.applyInheritanceFix);

  const { snapshot, connection } = await collectQnxTelemetry({
    scenario,
    host,
    port,
    mitigationApplied
  });
  const analysis = analyzeSnapshot(snapshot, connection);

  if (name === 'qnx_inspect_threads') {
    let threads = analysis.threads;
    if (args.stateFilter) {
      const targetState = String(args.stateFilter).toUpperCase();
      threads = threads.filter((t) => t.state.toUpperCase() === targetState);
    }
    if (typeof args.minPriority === 'number') {
      threads = threads.filter((t) => t.priority >= args.minPriority);
    }

    const payload = {
      connection: analysis.connection,
      system: analysis.system,
      healthScore: analysis.metrics.healthScore,
      healthStatus: analysis.metrics.healthStatus,
      totalThreads: analysis.threads.length,
      matchedThreads: threads.length,
      threads,
      pidinSnapshot: renderPidinText({ ...snapshot, threads })
    };

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(payload, null, 2)
        }
      ],
      structuredContent: payload
    };
  }

  if (name === 'qnx_detect_priority_inversion') {
    const payload = {
      connection: analysis.connection,
      scenario: analysis.system.scenario,
      mitigationApplied: analysis.system.mitigationApplied,
      healthScore: analysis.metrics.healthScore,
      activeInversionCount: analysis.activeInversionCount,
      resolvedInversionCount: analysis.resolvedInversionCount,
      maxBlockingUs: analysis.maxBlockingUs,
      priorityInversions: analysis.priorityInversions,
      ...(args.includeTraceEvents ? { traceEvents: renderTraceloggerEvents(snapshot) } : {})
    };

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(payload, null, 2)
        }
      ],
      structuredContent: payload
    };
  }

  if (name === 'qnx_analyze_ipc_graph') {
    const edges = args.includeBlockedOnly
      ? analysis.ipcGraph.edges.filter((e) => e.blocked)
      : analysis.ipcGraph.edges;

    const payload = {
      connection: analysis.connection,
      scenario: analysis.system.scenario,
      healthScore: analysis.metrics.healthScore,
      summary: analysis.ipcGraph.summary,
      deadlocks: analysis.ipcGraph.deadlocks,
      channelWarnings: analysis.ipcGraph.channelWarnings,
      nodes: analysis.ipcGraph.nodes,
      edges
    };

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(payload, null, 2)
        }
      ],
      structuredContent: payload
    };
  }

  if (name === 'qnx_export_report') {
    const format = (args.format || 'markdown').toLowerCase();
    const reportText = format === 'json' ? formatJsonReport(analysis) : formatMarkdownReport(analysis);
    return {
      content: [
        {
          type: 'text',
          text: reportText
        }
      ],
      structuredContent: {
        format,
        healthScore: analysis.metrics.healthScore,
        bytes: Buffer.byteLength(reportText, 'utf8')
      }
    };
  }

  const err = new Error(`Unknown MCP tool: ${name}`);
  err.code = -32601;
  throw err;
}

/**
 * Handles a single JSON-RPC 2.0 request object and returns a JSON-RPC 2.0 response
 * (or null for notifications that require no reply).
 */
export async function handleMcpRequest(msg) {
  if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || !msg.method) {
    return {
      jsonrpc: '2.0',
      id: msg?.id ?? null,
      error: { code: -32600, message: 'Invalid JSON-RPC 2.0 request' }
    };
  }

  const { id, method, params = {} } = msg;

  // Notifications carry no `id` and expect no response
  if (method.startsWith('notifications/')) {
    return null;
  }

  try {
    if (method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: params.protocolVersion || MCP_SERVER_INFO.protocolVersion,
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false }
          },
          serverInfo: {
            name: MCP_SERVER_INFO.name,
            version: MCP_SERVER_INFO.version
          }
        }
      };
    }

    if (method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }

    if (method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: { tools: MCP_TOOLS }
      };
    }

    if (method === 'tools/call') {
      if (!params.name) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: 'Missing required parameter: name' }
        };
      }
      const toolResult = await executeTool(params.name, params.arguments || {});
      return {
        jsonrpc: '2.0',
        id,
        result: toolResult
      };
    }

    if (method === 'resources/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: { resources: MCP_RESOURCES }
      };
    }

    if (method === 'resources/read') {
      const uri = params.uri;
      if (uri === 'qnx://telemetry/snapshot') {
        const { snapshot, connection } = await collectQnxTelemetry({ scenario: 'priority_inversion' });
        const analysis = analyzeSnapshot(snapshot, connection);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [
              {
                uri,
                mimeType: 'application/json',
                text: formatJsonReport(analysis)
              }
            ]
          }
        };
      }
      if (uri === 'qnx://codelab/prio-inv-demo.c') {
        const cPath = path.join(PROJECT_ROOT, 'examples', 'prio_inv_demo.c');
        const source = fs.existsSync(cPath)
          ? fs.readFileSync(cPath, 'utf8')
          : '/* examples/prio_inv_demo.c not found */';
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [{ uri, mimeType: 'text/x-c', text: source }]
          }
        };
      }
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32602, message: `Unknown resource URI: ${uri}` }
      };
    }

    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` }
    };
  } catch (err) {
    return {
      jsonrpc: '2.0',
      id,
      error: {
        code: typeof err.code === 'number' ? err.code : -32603,
        message: err.message || 'Internal MCP server error'
      }
    };
  }
}

/**
 * Starts the STDIO JSON-RPC 2.0 transport loop.
 * Supports newline-delimited JSON-RPC (standard MCP spec) as well as Content-Length framed messages.
 */
export function startStdioServer(input = process.stdin, output = process.stdout) {
  let rawBuffer = Buffer.alloc(0);

  const sendResponse = (response, useContentLength = false) => {
    if (!response) return;
    const json = JSON.stringify(response);
    if (useContentLength) {
      const byteLen = Buffer.byteLength(json, 'utf8');
      output.write(`Content-Length: ${byteLen}\r\n\r\n${json}`);
    } else {
      output.write(`${json}\n`);
    }
  };

  const dispatchMessage = async (jsonText, useContentLength) => {
    let parsed;
    try {
      parsed = JSON.parse(jsonText);
    } catch {
      sendResponse(
        { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: invalid JSON' } },
        useContentLength
      );
      return;
    }
    const resp = await handleMcpRequest(parsed);
    sendResponse(resp, useContentLength);
  };

  input.on('data', (chunk) => {
    rawBuffer = Buffer.concat([rawBuffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8')]);

    while (rawBuffer.length > 0) {
      const head = rawBuffer.slice(0, 32).toString('utf8');

      // Mode A: Content-Length framed message
      if (/^Content-Length:/i.test(head.trimStart())) {
        const sepIdx = rawBuffer.indexOf('\r\n\r\n');
        if (sepIdx === -1) break;
        const headerStr = rawBuffer.slice(0, sepIdx).toString('utf8');
        const lenMatch = headerStr.match(/Content-Length:\s*(\d+)/i);
        if (!lenMatch) {
          rawBuffer = rawBuffer.slice(sepIdx + 4);
          continue;
        }
        const contentLen = Number(lenMatch[1]);
        const bodyStart = sepIdx + 4;
        if (rawBuffer.length < bodyStart + contentLen) break;
        const body = rawBuffer.slice(bodyStart, bodyStart + contentLen).toString('utf8');
        rawBuffer = rawBuffer.slice(bodyStart + contentLen);
        void dispatchMessage(body, true);
        continue;
      }

      // Mode B: Standard MCP newline-delimited JSON-RPC
      const nlIdx = rawBuffer.indexOf(0x0a); // '\n'
      if (nlIdx === -1) break;
      const line = rawBuffer.slice(0, nlIdx).toString('utf8').trim();
      rawBuffer = rawBuffer.slice(nlIdx + 1);
      if (!line) continue;
      void dispatchMessage(line, false);
    }
  });
}

// Launch STDIO server only when executed directly
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  startStdioServer();
}
