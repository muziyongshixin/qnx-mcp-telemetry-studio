#!/usr/bin/env node
/**
 * QNX-MCP Telemetry Studio — Host Dashboard HTTP Server (default 127.0.0.1:8792)
 *
 * Zero-dependency Node.js ESM server serving:
 *   GET  /                     -> RTOS Engineering Dashboard (public/index.html)
 *   GET  /api/health           -> Health & runtime metadata
 *   GET  /api/telemetry        -> Live qconn or simulated snapshot + full RTOS analysis
 *   POST /api/analyze-raw      -> Parse & analyze pasted QNX `pidin` or `traceprinter` text
 *   POST /api/mcp-preview      -> Execute any MCP JSON-RPC 2.0 tool live and return req/res
 *   GET  /api/export           -> Downloadable Markdown or JSON diagnostic report
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectQnxTelemetry, DEFAULT_QCONN_HOST, DEFAULT_QCONN_PORT } from './qconn_client.mjs';
import { analyzeSnapshot, analyzeRawText, formatMarkdownReport, formatJsonReport } from './analyzer.mjs';
import { SCENARIOS, renderPidinText, renderTraceloggerEvents } from './simulator.mjs';
import { handleMcpRequest, MCP_TOOLS } from './mcp_server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png'
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

async function readBody(req, maxBytes = 512 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

export function createStudioServer() {
  const startedAt = Date.now();

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
      const pathname = url.pathname;

      if (req.method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, {
          ok: true,
          service: 'qnx-mcp-telemetry-studio',
          version: '1.0.0',
          uptimeSec: Number(((Date.now() - startedAt) / 1000).toFixed(1)),
          scenarios: Object.values(SCENARIOS),
          mcpTools: MCP_TOOLS.map((t) => t.name)
        });
      }

      if (req.method === 'GET' && pathname === '/api/telemetry') {
        const scenario = url.searchParams.get('scenario') || 'priority_inversion';
        const host = url.searchParams.get('host') || DEFAULT_QCONN_HOST;
        const port = Number(url.searchParams.get('port') || DEFAULT_QCONN_PORT);
        const mitigationApplied = url.searchParams.get('fix') === '1' || url.searchParams.get('fix') === 'true';

        const { snapshot, connection } = await collectQnxTelemetry({
          scenario,
          host,
          port,
          mitigationApplied
        });
        const analysis = analyzeSnapshot(snapshot, connection);

        return sendJson(res, 200, {
          ...analysis,
          scenarios: Object.values(SCENARIOS),
          rawPidin: renderPidinText(snapshot),
          rawTrace: renderTraceloggerEvents(snapshot)
        });
      }

      if (req.method === 'POST' && pathname === '/api/analyze-raw') {
        const bodyText = await readBody(req);
        let text = bodyText;
        try {
          const parsed = JSON.parse(bodyText);
          if (typeof parsed.text === 'string') text = parsed.text;
        } catch {
          // Treat as raw plain text
        }
        if (!text || !text.trim()) {
          return sendJson(res, 400, { error: 'Provide QNX pidin or traceprinter text in body.' });
        }
        const analysis = analyzeRawText(text);
        return sendJson(res, 200, analysis);
      }

      if (req.method === 'POST' && pathname === '/api/mcp-preview') {
        const bodyText = await readBody(req);
        let reqPayload;
        try {
          reqPayload = JSON.parse(bodyText);
        } catch {
          return sendJson(res, 400, { error: 'Invalid JSON payload' });
        }

        const rpcRequest = reqPayload.jsonrpc
          ? reqPayload
          : {
              jsonrpc: '2.0',
              id: Date.now(),
              method: 'tools/call',
              params: {
                name: reqPayload.tool || 'qnx_detect_priority_inversion',
                arguments: reqPayload.arguments || {}
              }
            };

        const rpcResponse = await handleMcpRequest(rpcRequest);
        return sendJson(res, 200, { request: rpcRequest, response: rpcResponse });
      }

      if (req.method === 'GET' && pathname === '/api/export') {
        const scenario = url.searchParams.get('scenario') || 'priority_inversion';
        const format = (url.searchParams.get('format') || 'markdown').toLowerCase();
        const host = url.searchParams.get('host') || DEFAULT_QCONN_HOST;
        const port = Number(url.searchParams.get('port') || DEFAULT_QCONN_PORT);
        const mitigationApplied = url.searchParams.get('fix') === '1' || url.searchParams.get('fix') === 'true';

        const { snapshot, connection } = await collectQnxTelemetry({
          scenario,
          host,
          port,
          mitigationApplied
        });
        const analysis = analyzeSnapshot(snapshot, connection);

        if (format === 'json') {
          const jsonText = formatJsonReport(analysis);
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Disposition': `attachment; filename="qnx-telemetry-${scenario}.json"`
          });
          res.end(jsonText);
          return;
        }

        const mdText = formatMarkdownReport(analysis);
        res.writeHead(200, {
          'Content-Type': 'text/markdown; charset=utf-8',
          'Content-Disposition': `attachment; filename="qnx-telemetry-${scenario}.md"`
        });
        res.end(mdText);
        return;
      }

      // Static dashboard assets from public/
      if (req.method === 'GET') {
        const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
        const safePath = path.resolve(PUBLIC_DIR, relPath);
        if (!safePath.startsWith(PUBLIC_DIR)) {
          res.writeHead(403);
          res.end('Forbidden');
          return;
        }
        if (fs.existsSync(safePath) && fs.statSync(safePath).isFile()) {
          const ext = path.extname(safePath);
          res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
          fs.createReadStream(safePath).pipe(res);
          return;
        }
      }

      sendJson(res, 404, { error: 'Not Found', path: pathname });
    } catch (err) {
      sendJson(res, 500, { error: err.message || 'Internal Server Error' });
    }
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const HOST = process.env.HOST || '127.0.0.1';
  const PORT = Number(process.env.PORT || 8792);
  const server = createStudioServer();
  server.listen(PORT, HOST, () => {
    console.log(`QNX-MCP Telemetry Studio running at http://${HOST}:${PORT}`);
    console.log(`Default QNX qconn target: ${DEFAULT_QCONN_HOST}:${DEFAULT_QCONN_PORT} (with automatic deterministic fallback)`);
  });
}
