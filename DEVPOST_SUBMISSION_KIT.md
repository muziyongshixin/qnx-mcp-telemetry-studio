# Devpost Submission Kit — QNX Global Hackathon (`https://qnx.devpost.com/`)

> **Strategic Dual-Prize Targeting**:
> - **Grand Prize ($10,000 USD)**
> - **Developer Tooling & Host Tools ($4,000 USD)**
> - **Best Codelab / Tutorial ($3,500 USD)**

---

## 1. Project Name
**QNX-MCP Telemetry Studio & Priority-Inversion Inspector**

## 2. Tagline (≤ 200 chars)
Zero-dependency QNX Neutrino 8.0 `qconn` host telemetry studio, microsecond priority-inversion & IPC deadlock analyzer, STDIO MCP server for AI agents, and 10-minute QEMU Codelab.

## 3. Links
- **GitHub Repository**: `https://github.com/muziyongshixin/qnx-mcp-telemetry-studio`
- **Live Interactive Web Demo (Zero Install)**: `https://liyongzhi.xyz/qnx-mcp-telemetry-studio/`
- **10-Minute Reproducible Codelab**: `https://github.com/muziyongshixin/qnx-mcp-telemetry-studio/blob/main/CODELAB.md`
- **Release v1.0.0 & 1280×720 Demo Video**: `https://github.com/muziyongshixin/qnx-mcp-telemetry-studio/releases/tag/v1.0.0`
- **Local Demo Video Path**: `/Users/lennoxlv/.gemini/antigravity/scratch/first-100-usd/demo-videos/qnx_mcp_studio_demo.mp4`
- **Hero Screenshot Path**: `/Users/lennoxlv/.gemini/antigravity/scratch/first-100-usd/demo-videos/qnx_mcp_studio_hero.png`

---

## 4. Devpost Story Copy (Paste Directly into Devpost Editor)

### Inspiration
Safety-critical systems running **QNX Neutrino RTOS 8.0** — from automotive ADAS braking loops to robotics controllers — live and die by deterministic microsecond scheduling and message-passing IPC (`MsgSend` / `MsgReceive` / `MsgReply`). Yet two classic real-time failure modes still ambush embedded teams every week:

1. **Unbounded Priority Inversion**: Even though QNX Neutrino's default POSIX mutexes support priority inheritance, ported Linux/ROS 2/AUTOSAR code frequently initializes mutexes with `PTHREAD_PRIO_NONE`, uses non-inheriting `sem_wait`, or passes `_NTO_CHF_FIXED_PRIORITY` to `ChannelCreate()`. One CPU-bound medium-priority thread can then starve a `SCHED_FIFO` P60 brake thread past its WCET deadline.
2. **Cyclic Synchronous `MsgSend`/`REPLY` Deadlocks**: Because QNX microkernel resource managers communicate via synchronous client/server IPC, an accidental reverse `MsgSend()` creates an instant `REPLY` deadlock that stalls downstream `SEND` queues.

Meanwhile, modern AI coding assistants (Claude, Cursor, VS Code) are completely blind to live QNX targets. We built **QNX-MCP Telemetry Studio** so both **human RTOS engineers** and **AI coding agents** can connect straight to a QNX 8.0 target over `qconn`, visualize microsecond preemptions and IPC graphs, pinpoint priority inversions with exact C mitigation patches, and learn the entire workflow in a reproducible 10-minute QEMU Codelab with zero physical hardware.

### What It Does
1. **Real QNX `qconn` TCP Host Client + Deterministic Neutrino 8.0 Fallback (`src/qconn_client.mjs`)**:
   - Opens a raw TCP connection to QNX 8.0's `qconn` target agent (default `127.0.0.1:8000`), performs the `QCONN` banner handshake, runs `service sysinfo` and `service launcher` (`pidin -F`), and parses live thread/priority/blocking state.
   - Automatically falls back to a deterministic 4-core SMP **QNX Neutrino 8.0 Realistic Telemetry Simulator** when no QEMU target is running locally so judges and developers can explore every capability with zero setup.
2. **QNX Microkernel RTOS Analyzer (`src/analyzer.mjs`)**:
   - Parses both live `qconn` payloads and raw pasted `pidin` / `traceprinter` logs.
   - Traces **Priority Inversion chains** (`High-Prio Waiter → Mutex → Low-Prio Holder ← Preempted by Medium-Prio Interferer`), checks `PTHREAD_PRIO_INHERIT` vs `PTHREAD_PRIO_NONE`, computes exact worst-case blocking latency (`4,280 µs` vs `2,000 µs` WCET deadline = `+2,280 µs` overrun), and emits copyable QNX POSIX C fix code.
   - Builds the live **QNX IPC Channel Topology Graph**, runs DFS cycle detection to flag cyclic `MsgSend`/`REPLY` deadlocks, identifies `SEND`-queue pileups and `_NTO_CHF_FIXED_PRIORITY` hazards, computes per-CPU utilization & context-switch overhead, and exports structured **JSON** and **Markdown** diagnostic reports.
3. **Standards-Compliant JSON-RPC 2.0 STDIO MCP Server (`src/mcp_server.mjs`)**:
   - Exposes 4 QNX-native MCP tools (`qnx_inspect_threads`, `qnx_detect_priority_inversion`, `qnx_analyze_ipc_graph`, `qnx_export_report`) and 2 MCP resources (`qnx://telemetry/snapshot`, `qnx://codelab/prio-inv-demo.c`) to Claude Desktop, Cursor, and VS Code.
4. **Dark-Mode RTOS Engineering Dashboard (`src/server.mjs`, `public/index.html`, and live static `docs/index.html`)**:
   - **High-DPI HTML5 Canvas RTOS Scheduler Swimlane Timeline** showing microsecond preemptions, crimson inversion blocks, amber medium-priority interferers, orange hatched starved mutex holders, and electric-violet **`PI P15→P60`** priority inheritance boost pulses.
   - **Interactive SVG QNX IPC `MsgSend`/`MsgReply`/`Pulse` Channel Graph** with animated flowing message packets, click-to-inspect process channel stats, and pulsing crimson deadlock cycle halos.
   - **One-Click `Apply PTHREAD_PRIO_INHERIT Fix`** simulation demonstrating blocking latency collapsing by **97.9%** (`4,280 µs → 92 µs`) and RTOS Health Score jumping from `46/100` to `100/100`.
5. **10-Minute Reproducible Codelab (`CODELAB.md`) + Compilable QNX C Program (`examples/prio_inv_demo.c`)**:
   - Guides any developer from installing free **QNX SDP 8.0 Everywhere** → booting QNX 8.0 in QEMU with `hostfwd=tcp::8000-:8000` → compiling & running `examples/prio_inv_demo.c --no-inherit` → inspecting the real inversion live → fixing it with `PTHREAD_PRIO_INHERIT` → attaching the STDIO MCP server to Claude/Cursor!

### How We Built It
- **100% Zero-Dependency Node.js ESM**: Built purely on Node standard libraries (`node:net`, `node:http`, `node:test`, `node:fs`, `node:child_process`) — zero `npm install` bloat, instant startup, trivial to audit for air-gapped embedded labs.
- **Browser-Native Static Packaging**: A tiny build script (`scripts/build_pages.mjs`) compiles the exact same `simulator.mjs` and `analyzer.mjs` engine into `docs/index.html`, letting judges run the full interactive Canvas timeline, SVG IPC graph, MCP tool runner, raw `pidin` parser, and report exporter directly on GitHub Pages with zero backend.
- **Clean POSIX/QNX C Reference (`examples/prio_inv_demo.c`)**: Uses real `#ifdef __QNX__` Neutrino APIs (`ThreadCtl(_NTO_TCTL_RUNMASK)`, `ClockCycles()`, `SYSPAGE_ENTRY(qtime)`, `pthread_setname_np`, `SCHED_FIFO`, `PTHREAD_PRIO_INHERIT`) and compiles with zero warnings under `-Wall -Wextra -Werror`.

### Challenges We Ran Into
- **Real-world QNX nuances**: Representing QNX Neutrino's subtle distinction between default mutex priority inheritance and cross-platform `PTHREAD_PRIO_NONE` / `_NTO_CHF_FIXED_PRIORITY` regressions accurately — without oversimplifying to generic Linux scheduling.
- **MCP STDIO framing interoperability**: Supporting both standard MCP newline-delimited JSON-RPC 2.0 and `Content-Length` framed transports while keeping `stdout` strictly protocol-clean.
- **Zero-overlap microsecond timeline rendering**: Ensuring dense deadline markers, priority labels (`P60`–`P14`), and multi-millisecond preemption spans remain razor-sharp at 1280×720 across high-DPI displays.

### Accomplishments That We're Proud Of
- **Zero runtime dependencies** across the entire host `qconn` TCP client, RTOS analyzer, STDIO MCP server, HTTP dashboard, and static Pages demo.
- **12/12 automated tests passing** (`npm test`) — including a real live mock `qconn` TCP server handshake, end-to-end spawned STDIO MCP JSON-RPC 2.0 child-process tests, DFS deadlock cycle tests, HTTP REST API tests, and static HTML bundle syntax verification.
- **Instant judge verification**: Works simultaneously as a live static web demo (`https://liyongzhi.xyz/qnx-mcp-telemetry-studio/`), a local host CLI (`npm start` / `npm run mcp`), and a step-by-step QEMU Codelab (`CODELAB.md`).

### What We Learned
- Combining deterministic microkernel visualization (Canvas swimlanes + SVG IPC graphs) with a structured **STDIO MCP** interface transforms opaque RTOS trace triage into an interactive, AI-assisted engineering loop.

### What's Next
- Direct `.kev` binary kernel event log parser alongside `traceprinter` text streams.
- Live multi-node QNET cluster IPC visualization across distributed QNX 8.0 ECUs.
- Automated CI/CD WCET regression gates powered by `qnx_export_report` JSON outputs.

---

## 5. Built With (Devpost Tags)
`qnx`, `qnx-neutrino-8`, `rtos`, `qconn`, `mcp`, `model-context-protocol`, `nodejs`, `c`, `posix`, `qemu`, `html5-canvas`, `svg`, `embedded`, `automotive`
