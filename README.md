# QNX-MCP Telemetry Studio & Priority-Inversion Inspector

> **Zero-dependency QNX Neutrino 8.0 host telemetry studio, real TCP `qconn` client, microsecond priority-inversion & IPC deadlock analyzer, and STDIO MCP server for AI-assisted RTOS debugging.**

[![Node.js >= 18](https://img.shields.io/badge/Node.js-%3E%3D18%20ESM-10b981?style=flat-square)](https://nodejs.org)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-00e5ff?style=flat-square)](#)
[![QNX Neutrino 8.0](https://img.shields.io/badge/QNX-Neutrino%208.0%20SMP-3b82f6?style=flat-square)](#)
[![MCP JSON-RPC 2.0](https://img.shields.io/badge/MCP-STDIO%20JSON--RPC%202.0-a855f7?style=flat-square)](#mcp-server-integration)
[![License: MIT](https://img.shields.io/badge/license-MIT-slate?style=flat-square)](LICENSE)

- **Live Browser-Native Interactive Demo (Zero Install)**: **[https://liyongzhi.xyz/qnx-mcp-telemetry-studio/](https://liyongzhi.xyz/qnx-mcp-telemetry-studio/)**
- **10-Minute Hands-On Codelab (QNX SDP 8.0 + QEMU + `qconn` + MCP)**: **[CODELAB.md](CODELAB.md)**
- **Compilable QNX 8.0 Priority Inversion C Reference**: **[examples/prio_inv_demo.c](examples/prio_inv_demo.c)**
- **1280×720 H.264 Demo Video**: Attached to **[Release v1.0.0](https://github.com/muziyongshixin/qnx-mcp-telemetry-studio/releases/tag/v1.0.0)**

![QNX-MCP Telemetry Studio — Priority Inversion Inspector](docs/hero.png)

---

## Why We Built This

Debugging real-time microkernel anomalies on **QNX Neutrino 8.0** — such as unbounded POSIX mutex priority inversions (`PTHREAD_PRIO_NONE` / `sem_wait`), cyclic synchronous `MsgSend`/`REPLY` IPC deadlocks, or `_NTO_CHF_FIXED_PRIORITY` channel stalls — typically requires heavy GUI profilers and manual trace triage. Meanwhile, modern AI coding agents (Claude, Cursor, VS Code) have **zero native visibility** into a live QNX `qconn` target.

**QNX-MCP Telemetry Studio** bridges both worlds in a single **zero-dependency Node.js ESM package**:
1. **Real QNX `qconn` Host TCP Client (`src/qconn_client.mjs`)**: Connects directly to QNX 8.0 QEMU/hardware targets on TCP port `8000` (`service sysinfo`, `service launcher` `pidin -F`), with an automatic deterministic **QNX Neutrino 8.0 SMP Telemetry Simulator** fallback so anyone can inspect every feature with zero setup.
2. **Microkernel Telemetry Analyzer (`src/analyzer.mjs`)**: Parses `pidin` & `traceprinter` streams, traces multi-thread Priority Inversion chains, checks `PTHREAD_PRIO_INHERIT` resolution, computes worst-case blocking latency (`µs`) vs WCET deadlines, detects cyclic `MsgSend`/`REPLY` IPC deadlocks via DFS, computes SMP CPU & context-switch overhead, and exports clean **JSON / Markdown** engineering reports.
3. **STDIO MCP Server (`src/mcp_server.mjs`)**: Exposes 4 standard JSON-RPC 2.0 tools (`qnx_inspect_threads`, `qnx_detect_priority_inversion`, `qnx_analyze_ipc_graph`, `qnx_export_report`) plus 2 MCP resources directly to Claude Desktop, Cursor, and VS Code.
4. **Dark-Mode RTOS Engineering Dashboard (`src/server.mjs` + `public/index.html` + static `docs/index.html`)**:
   - High-DPI **HTML5 Canvas RTOS Scheduler Swimlane Timeline** (microsecond preemptions, red inversion hazard bars, violet-cyan `PI P15→P60` boost pulses, WCET deadline markers & hover tooltips)
   - Interactive **SVG QNX IPC `MsgSend`/`MsgReply`/`Pulse` Channel Graph** (animated packet flow, click-to-inspect process channels, pulsing deadlock cycle highlight)
   - **One-Click `PTHREAD_PRIO_INHERIT` Fix Simulation** (watch blocking latency collapse from `4,280 µs → 92 µs` in real time!)
   - Built-in **MCP JSON-RPC 2.0 Console** & **Raw `pidin` / `traceprinter` Paste Analyzer**

---

## Architecture

```mermaid
flowchart TB
    AI["Claude / Cursor / VS Code"] <-->|"STDIO JSON-RPC 2.0"| MCP["src/mcp_server.mjs"]
    UI["Dark-Mode RTOS Dashboard\n(Canvas Swimlane + SVG IPC Graph)"] <-->|"HTTP REST / Export"| HTTP["src/server.mjs :8792"]
    MCP --> ANA["src/analyzer.mjs\nInversion · IPC DFS · CPU Metrics · Reports"]
    HTTP --> ANA
    ANA --> QCONN["src/qconn_client.mjs\nTCP qconn :8000 Client"]
    QCONN -->|"Live TCP"| QEMU["QNX Neutrino 8.0 QEMU / Target\n(qconn + procnto-smp-instr)"]
    QCONN -.->|"Graceful Fallback"| SIM["src/simulator.mjs\nDeterministic 4-Core ADAS Telemetry"]
```

---

## Quickstart (Zero Install Dependencies)

```bash
git clone https://github.com/muziyongshixin/qnx-mcp-telemetry-studio.git
cd qnx-mcp-telemetry-studio

# 1. Run the full automated test suite (QConn mock TCP, Analyzer, STDIO MCP, HTTP API)
npm test

# 2. Launch the RTOS Engineering Dashboard at http://127.0.0.1:8792
npm start
```

### Build the Static Browser-Native Demo (`docs/index.html`)

```bash
npm run build:pages
```

---

## MCP Server Integration

Add **QNX-MCP Telemetry Studio** to **Claude Desktop** (`claude_desktop_config.json`) or **Cursor** (`.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "qnx-telemetry-studio": {
      "command": "node",
      "args": ["/path/to/qnx-mcp-telemetry-studio/src/mcp_server.mjs"]
    }
  }
}
```

### Exposed MCP Tools

| Tool Name | Purpose |
| :--- | :--- |
| `qnx_inspect_threads` | Inspect live or simulated QNX threads (`PID:TID`, `FIFO`/`RR`/`OTHER`, nominal vs effective priority, state, CPU affinity, `pidin` table) |
| `qnx_detect_priority_inversion` | Detect mutex priority inversion chains, medium-priority interferers, `PTHREAD_PRIO_INHERIT` status, worst-case blocking `µs`, WCET overruns, and C fix code |
| `qnx_analyze_ipc_graph` | Build the `MsgSend`/`MsgReceive`/`MsgReply`/`Pulse` channel graph, flag cyclic `REPLY` deadlocks, `SEND`-queue pileups, and `_NTO_CHF_FIXED_PRIORITY` hazards |
| `qnx_export_report` | Generate a structured JSON or Markdown RTOS diagnostic report ready for CI gates or engineering tickets |

---

## Project Structure

```text
├── src/
│   ├── qconn_client.mjs   # Real TCP QNX qconn:8000 client + mock qconn server + simulator fallback
│   ├── simulator.mjs      # Deterministic QNX Neutrino 8.0 SMP telemetry & pidin/traceprinter generator
│   ├── analyzer.mjs       # Priority inversion math, IPC cycle DFS, CPU/ctx metrics, JSON/MD exporters
│   ├── mcp_server.mjs     # Standard JSON-RPC 2.0 STDIO MCP Server (4 tools + 2 resources)
│   └── server.mjs         # Zero-dependency HTTP dashboard & REST API server (127.0.0.1:8792)
├── public/
│   └── index.html         # Dark-mode RTOS Engineering Dashboard (Canvas timeline + SVG IPC graph)
├── docs/
│   └── index.html         # Self-contained browser-native static demo for GitHub Pages
├── examples/
│   └── prio_inv_demo.c    # Compilable QNX Neutrino 8.0 POSIX priority inversion & PI fix demo
├── scripts/
│   └── build_pages.mjs    # Zero-dependency static Pages builder
├── test/
│   └── qnx_studio.test.mjs# End-to-end automated test suite (node:test)
├── CODELAB.md             # 10-minute reproducible QNX SDP 8.0 + QEMU + qconn + MCP tutorial
└── DEVPOST_SUBMISSION_KIT.md
```

---

## License

MIT — see [LICENSE](LICENSE).
