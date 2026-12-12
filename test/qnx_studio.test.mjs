import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  generateSimulatedSnapshot,
  renderPidinText,
  renderTraceloggerEvents
} from '../src/simulator.mjs';
import {
  parsePidinThreads,
  parseTraceloggerEvents,
  detectPriorityInversions,
  buildIpcGraph,
  analyzeSnapshot,
  analyzeRawText,
  formatMarkdownReport,
  formatJsonReport
} from '../src/analyzer.mjs';
import {
  collectQnxTelemetry,
  createMockQconnServer,
  queryQconnTarget
} from '../src/qconn_client.mjs';
import { createStudioServer } from '../src/server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

/* ===================== 1. QCONN TCP CLIENT & MOCK SERVER ===================== */

test('QConn client completes live TCP handshake against mock QNX qconn daemon', async () => {
  const mockServer = createMockQconnServer({ scenario: 'priority_inversion', mitigationApplied: false });
  await new Promise((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
  const { port } = mockServer.address();

  try {
    const raw = await queryQconnTarget({ host: '127.0.0.1', port, timeoutMs: 2000 });
    assert.match(raw.banner, /^QCONN 8\.0\.0-mock/);
    assert.match(raw.sysinfoRaw, /hostname=qnx8-qemu-mock/);
    assert.match(raw.pidinRaw, /aeb_brake_ctrl/);

    const { snapshot, connection } = await collectQnxTelemetry({
      scenario: 'live_qconn',
      host: '127.0.0.1',
      port,
      timeoutMs: 2000
    });
    assert.equal(connection.mode, 'live_qconn');
    assert.equal(connection.connected, true);
    assert.equal(snapshot.system.hostname, 'qnx8-qemu-mock');
    assert.ok(snapshot.threads.length >= 6);

    const analysis = analyzeSnapshot(snapshot, connection);
    assert.equal(analysis.activeInversionCount, 1);
    assert.equal(analysis.priorityInversions[0].highPriorityWaiter.process, 'aeb_brake_ctrl');
  } finally {
    await new Promise((resolve) => mockServer.close(resolve));
  }
});

test('QConn client gracefully falls back to deterministic simulator when target port is unreachable', async () => {
  // Bind and immediately close an ephemeral port so connection is refused quickly
  const temp = createMockQconnServer();
  await new Promise((resolve) => temp.listen(0, '127.0.0.1', resolve));
  const { port: unusedPort } = temp.address();
  await new Promise((resolve) => temp.close(resolve));

  const { snapshot, connection } = await collectQnxTelemetry({
    scenario: 'live_qconn',
    host: '127.0.0.1',
    port: unusedPort,
    timeoutMs: 800
  });

  assert.equal(connection.mode, 'simulator_fallback');
  assert.equal(connection.connected, false);
  assert.match(connection.reason, /Simulator/i);
  assert.ok(snapshot.threads.length >= 8);
  assert.ok(snapshot.timeline.length >= 8);
});

/* ===================== 2. PIDIN & TRACELOGGER PARSERS ===================== */

test('parsePidinThreads handles both custom pidin -F and standard QNX pidin formats', () => {
  const snap = generateSimulatedSnapshot('priority_inversion');
  const pidinText = renderPidinText(snap);
  const parsedCustom = parsePidinThreads(pidinText);
  assert.equal(parsedCustom.length, snap.threads.length);
  const brake = parsedCustom.find((t) => t.process === 'aeb_brake_ctrl');
  assert.ok(brake);
  assert.equal(brake.priority, 60);
  assert.equal(brake.policy, 'FIFO');
  assert.equal(brake.state, 'MUTEX');

  const stdPidin = [
    'pid tid name prio state blocked_on',
    '40968 1 aeb_brake_ctrl 60f MUTEX mutex_can_bus',
    '40992 1 camera_h264_enc 32r RUNNING -',
    '41004 1 diag_telemetry_d 15o READY -'
  ].join('\n');
  const parsedStd = parsePidinThreads(stdPidin);
  assert.equal(parsedStd.length, 3);
  assert.equal(parsedStd[0].policy, 'FIFO');
  assert.equal(parsedStd[0].blockedOn, 'mutex_can_bus');

  const rawAnalysis = analyzeRawText(stdPidin);
  assert.equal(rawAnalysis.activeInversionCount, 1);
  assert.equal(rawAnalysis.priorityInversions[0].interferers[0].process, 'camera_h264_enc');
});

test('parseTraceloggerEvents accurately parses QNX traceprinter streams', () => {
  const snap = generateSimulatedSnapshot('priority_inversion', { mitigationApplied: true });
  const traceText = renderTraceloggerEvents(snap);
  const events = parseTraceloggerEvents(traceText);
  assert.equal(events.length, snap.timeline.length);
  const boostEv = events.find((e) => e.state === 'PRIO_BOOSTED');
  assert.ok(boostEv, 'Expected PRIO_BOOSTED event from PTHREAD_PRIO_INHERIT trace');
  assert.equal(boostEv.priority, 15);
  assert.equal(boostEv.effectivePriority, 60);
});

/* ===================== 3. PRIORITY INVERSION MATH ===================== */

test('Priority Inversion analyzer detects unbounded inversion and proves PTHREAD_PRIO_INHERIT resolution', () => {
  // Healthy baseline
  const healthy = analyzeSnapshot(generateSimulatedSnapshot('healthy_adas'));
  assert.equal(healthy.activeInversionCount, 0);
  assert.equal(healthy.metrics.healthScore, 100);
  assert.equal(healthy.metrics.healthStatus, 'HEALTHY');

  // Buggy PTHREAD_PRIO_NONE
  const buggySnap = generateSimulatedSnapshot('priority_inversion', { mitigationApplied: false });
  const buggyInvs = detectPriorityInversions(buggySnap);
  assert.equal(buggyInvs.length, 1);
  const inv = buggyInvs[0];
  assert.equal(inv.inheritanceResolved, false);
  assert.equal(inv.severity, 'CRITICAL');
  assert.equal(inv.classification, 'UNBOUNDED_PRIORITY_INVERSION');
  assert.equal(inv.highPriorityWaiter.priority, 60);
  assert.equal(inv.lowPriorityHolder.nominalPriority, 15);
  assert.equal(inv.priorityGap, 45);
  assert.equal(inv.interferers.length, 1);
  assert.equal(inv.interferers[0].process, 'camera_h264_enc');
  assert.equal(inv.worstCaseBlockingUs, 4280);
  assert.equal(inv.deadlineViolated, true);
  assert.equal(inv.deadlineOverrunUs, 2280);
  assert.match(inv.mitigation.codeSnippet, /PTHREAD_PRIO_INHERIT/);

  // Fixed PTHREAD_PRIO_INHERIT
  const fixedSnap = generateSimulatedSnapshot('priority_inversion', { mitigationApplied: true });
  const fixedAnalysis = analyzeSnapshot(fixedSnap);
  assert.equal(fixedAnalysis.activeInversionCount, 0);
  assert.equal(fixedAnalysis.resolvedInversionCount, 1);
  const resolved = fixedAnalysis.priorityInversions[0];
  assert.equal(resolved.inheritanceResolved, true);
  assert.equal(resolved.severity, 'RESOLVED');
  assert.equal(resolved.lowPriorityHolder.effectivePriority, 60);
  assert.equal(resolved.worstCaseBlockingUs, 92);
  assert.equal(resolved.deadlineViolated, false);
  assert.equal(fixedAnalysis.metrics.healthScore, 100);
});

/* ===================== 4. IPC GRAPH & CYCLIC DEADLOCK DETECTION ===================== */

test('IPC graph builder detects cyclic MsgSend/REPLY deadlock and channel warnings', () => {
  const healthyGraph = buildIpcGraph(generateSimulatedSnapshot('healthy_adas'));
  assert.equal(healthyGraph.deadlocks.length, 0);
  assert.equal(healthyGraph.summary.blockedEdgeCount, 0);
  assert.ok(healthyGraph.summary.totalMsgRateHz >= 2000);

  const deadSnap = generateSimulatedSnapshot('ipc_deadlock');
  const deadGraph = buildIpcGraph(deadSnap);
  assert.equal(deadGraph.deadlocks.length, 1);
  const dl = deadGraph.deadlocks[0];
  assert.equal(dl.severity, 'CRITICAL');
  assert.ok(dl.processes.includes('sensor_fusion'));
  assert.ok(dl.processes.includes('hdmap_server'));
  assert.ok(dl.maxWaitUs >= 5300);
  assert.ok(deadGraph.channelWarnings.some((w) => w.kind === 'FIXED_PRIORITY_CHANNEL'));
  assert.ok(deadGraph.channelWarnings.some((w) => w.kind === 'SEND_QUEUE_PILEUP'));

  const deadAnalysis = analyzeSnapshot(deadSnap);
  assert.equal(deadAnalysis.metrics.healthStatus, 'CRITICAL');
  assert.ok(deadAnalysis.metrics.healthScore < 50);
});

/* ===================== 5. REPORT EXPORTERS ===================== */

test('Markdown and JSON report exporters include full diagnostic sections', () => {
  const analysis = analyzeSnapshot(generateSimulatedSnapshot('priority_inversion'));
  const md = formatMarkdownReport(analysis);
  assert.match(md, /# QNX-MCP Telemetry Studio — RTOS Diagnostic Report/);
  assert.match(md, /PTHREAD_PRIO_INHERIT/);
  assert.match(md, /4,280 us/);
  assert.match(md, /aeb_brake_ctrl/);

  const jsonStr = formatJsonReport(analysis);
  const parsed = JSON.parse(jsonStr);
  assert.equal(parsed.schema, 'qnx-mcp-telemetry-studio/report/v1');
  assert.equal(parsed.activeInversionCount, 1);
  assert.equal(parsed.metrics.perCpu.length, 4);
});

/* ===================== 6. STDIO MCP JSON-RPC 2.0 SERVER ===================== */

test('STDIO MCP server handles initialize, tools/list, all 4 QNX tools, resources, and error codes', async () => {
  const child = spawn(process.execPath, [path.join(ROOT, 'src', 'mcp_server.mjs')], {
    stdio: ['pipe', 'pipe', 'pipe']
  });

  const responses = [];
  let lineBuf = '';
  const waiters = [];

  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    lineBuf += chunk;
    const lines = lineBuf.split('\n');
    lineBuf = lines.pop() || '';
    for (const line of lines) {
      if (!line.trim()) continue;
      const msg = JSON.parse(line);
      responses.push(msg);
      while (waiters.length > 0) {
        const next = waiters.shift();
        next(msg);
      }
    }
  });

  const rpc = (payload) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Timeout waiting for MCP response to ${payload.method}`)), 3000);
      waiters.push((msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      child.stdin.write(`${JSON.stringify(payload)}\n`);
    });

  try {
    // 1. Initialize
    const initRes = await rpc({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2024-11-05', clientInfo: { name: 'test-client', version: '1.0' } }
    });
    assert.equal(initRes.result.serverInfo.name, 'qnx-mcp-telemetry-studio');
    assert.ok(initRes.result.capabilities.tools);

    // 2. List tools
    const listRes = await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const toolNames = listRes.result.tools.map((t) => t.name);
    assert.deepEqual(toolNames, [
      'qnx_inspect_threads',
      'qnx_detect_priority_inversion',
      'qnx_analyze_ipc_graph',
      'qnx_export_report'
    ]);

    // 3. Call qnx_inspect_threads with filter
    const threadsRes = await rpc({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'qnx_inspect_threads',
        arguments: { scenario: 'priority_inversion', stateFilter: 'MUTEX' }
      }
    });
    const threadsPayload = JSON.parse(threadsRes.result.content[0].text);
    assert.equal(threadsPayload.matchedThreads, 1);
    assert.equal(threadsPayload.threads[0].process, 'aeb_brake_ctrl');

    // 4. Call qnx_detect_priority_inversion (buggy vs fixed)
    const piBuggy = await rpc({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'qnx_detect_priority_inversion',
        arguments: { scenario: 'priority_inversion', applyInheritanceFix: false, includeTraceEvents: true }
      }
    });
    const piBuggyData = JSON.parse(piBuggy.result.content[0].text);
    assert.equal(piBuggyData.activeInversionCount, 1);
    assert.equal(piBuggyData.maxBlockingUs, 4280);
    assert.match(piBuggyData.traceEvents, /SYNC_MUTEX_LOCK/);

    const piFixed = await rpc({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'qnx_detect_priority_inversion',
        arguments: { scenario: 'priority_inversion', applyInheritanceFix: true }
      }
    });
    const piFixedData = JSON.parse(piFixed.result.content[0].text);
    assert.equal(piFixedData.activeInversionCount, 0);
    assert.equal(piFixedData.resolvedInversionCount, 1);
    assert.equal(piFixedData.maxBlockingUs, 92);

    // 5. Call qnx_analyze_ipc_graph
    const ipcRes = await rpc({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: {
        name: 'qnx_analyze_ipc_graph',
        arguments: { scenario: 'ipc_deadlock', includeBlockedOnly: true }
      }
    });
    const ipcData = JSON.parse(ipcRes.result.content[0].text);
    assert.equal(ipcData.deadlocks.length, 1);
    assert.ok(ipcData.edges.every((e) => e.blocked));

    // 6. Call qnx_export_report
    const repRes = await rpc({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: {
        name: 'qnx_export_report',
        arguments: { scenario: 'priority_inversion', format: 'markdown' }
      }
    });
    assert.match(repRes.result.content[0].text, /# QNX-MCP Telemetry Studio/);

    // 7. Resources list & read C example
    const resList = await rpc({ jsonrpc: '2.0', id: 8, method: 'resources/list' });
    assert.ok(resList.result.resources.some((r) => r.uri === 'qnx://codelab/prio-inv-demo.c'));
    const resRead = await rpc({
      jsonrpc: '2.0',
      id: 9,
      method: 'resources/read',
      params: { uri: 'qnx://codelab/prio-inv-demo.c' }
    });
    assert.match(resRead.result.contents[0].text, /PTHREAD_PRIO_INHERIT/);

    // 8. Unknown tool error
    const errRes = await rpc({
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: { name: 'nonexistent_tool', arguments: {} }
    });
    assert.equal(errRes.error.code, -32601);
  } finally {
    child.stdin.end();
    child.kill();
  }
});

/* ===================== 7. HTTP DASHBOARD & REST API ===================== */

test('HTTP server serves dashboard HTML, telemetry API, MCP preview, raw parser, and report exports', async () => {
  const server = createStudioServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // Dashboard HTML
    const home = await fetch(`${base}/`);
    assert.equal(home.status, 200);
    const html = await home.text();
    assert.match(html, /QNX-MCP Telemetry Studio/);
    assert.match(html, /timelineCanvas/);
    assert.match(html, /ipcSvg/);

    // Health
    const health = await (await fetch(`${base}/api/health`)).json();
    assert.equal(health.ok, true);
    assert.equal(health.mcpTools.length, 4);

    // Telemetry buggy & fixed
    const telBuggy = await (await fetch(`${base}/api/telemetry?scenario=priority_inversion&fix=0`)).json();
    assert.equal(telBuggy.activeInversionCount, 1);
    assert.equal(telBuggy.maxBlockingUs, 4280);

    const telFixed = await (await fetch(`${base}/api/telemetry?scenario=priority_inversion&fix=1`)).json();
    assert.equal(telFixed.activeInversionCount, 0);
    assert.equal(telFixed.maxBlockingUs, 92);

    // Raw pidin analyzer
    const rawResp = await fetch(`${base}/api/analyze-raw`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: telBuggy.rawPidin })
    });
    assert.equal(rawResp.status, 200);
    const rawJson = await rawResp.json();
    assert.equal(rawJson.activeInversionCount, 1);

    // MCP preview endpoint
    const mcpResp = await fetch(`${base}/api/mcp-preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool: 'qnx_analyze_ipc_graph', arguments: { scenario: 'ipc_deadlock' } })
    });
    assert.equal(mcpResp.status, 200);
    const mcpJson = await mcpResp.json();
    const mcpInner = JSON.parse(mcpJson.response.result.content[0].text);
    assert.equal(mcpInner.deadlocks.length, 1);

    // Exports (JSON & Markdown)
    const mdExp = await fetch(`${base}/api/export?scenario=priority_inversion&format=markdown`);
    assert.equal(mdExp.status, 200);
    assert.match(mdExp.headers.get('content-disposition') || '', /qnx-telemetry-priority_inversion\.md/);
    assert.match(await mdExp.text(), /Priority Inversion Analysis/);

    const jsonExp = await fetch(`${base}/api/export?scenario=ipc_deadlock&format=json`);
    assert.equal(jsonExp.status, 200);
    const jsonObj = JSON.parse(await jsonExp.text());
    assert.equal(jsonObj.ipcGraph.deadlocks.length, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

/* ===================== 8. STDIO MCP CONTENT-LENGTH FRAMING & PARSE ERRORS ===================== */

test('STDIO MCP server supports Content-Length framing and returns -32700 on malformed JSON', async () => {
  const child = spawn(process.execPath, [path.join(ROOT, 'src', 'mcp_server.mjs')], {
    stdio: ['pipe', 'pipe', 'pipe']
  });

  let stdoutBuf = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => {
    stdoutBuf += d;
  });

  try {
    const pingBody = JSON.stringify({ jsonrpc: '2.0', id: 42, method: 'ping' });
    child.stdin.write(`Content-Length: ${Buffer.byteLength(pingBody, 'utf8')}\r\n\r\n${pingBody}`);
    child.stdin.write(`{bad-json\n`);

    await new Promise((r) => setTimeout(r, 150));
    assert.match(stdoutBuf, /Content-Length:/);
    assert.match(stdoutBuf, /"id":42/);
    assert.match(stdoutBuf, /-32700/);
  } finally {
    child.stdin.end();
    child.kill();
  }
});

test('CPU metrics calculate SMP utilization, context-switch overhead, and policy breakdown accurately', () => {
  const snap = generateSimulatedSnapshot('healthy_adas');
  const analysis = analyzeSnapshot(snap);
  assert.equal(analysis.metrics.perCpu.length, 4);
  assert.ok(analysis.metrics.avgUtilizationPct > 40 && analysis.metrics.avgUtilizationPct < 60);
  assert.ok(analysis.metrics.totalContextSwitchesPerSec > 40000);
  assert.ok(analysis.metrics.estimatedCtxSwitchOverheadPct > 0 && analysis.metrics.estimatedCtxSwitchOverheadPct < 5);
  assert.ok(analysis.metrics.policyBreakdown.FIFO >= 4);
  assert.ok(analysis.metrics.policyBreakdown.RR >= 3);
});

/* ===================== 9. STATIC GITHUB PAGES DEMO INTEGRITY ===================== */

test('Browser-native static GitHub Pages bundle docs/index.html is built and syntactically valid', () => {
  const docsHtmlPath = path.join(ROOT, 'docs', 'index.html');
  assert.ok(fs.existsSync(docsHtmlPath), 'docs/index.html must exist');
  const html = fs.readFileSync(docsHtmlPath, 'utf8');
  assert.match(html, /window\.__QNX_LOCAL_ENGINE__/);
  assert.doesNotMatch(html, /<!--__STATIC_ENGINE_INJECT__-->/);
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.equal(scripts.length, 2);
  for (const scriptBody of scripts) {
    assert.doesNotThrow(() => new Function(scriptBody));
  }
});
