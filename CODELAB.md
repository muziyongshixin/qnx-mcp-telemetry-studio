# 10-Minute Codelab: Live Priority Inversion & IPC Debugging on QNX Neutrino 8.0 with QEMU, `qconn`, and STDIO MCP

> **Time required**: 10 minutes
> **Hardware required**: None (runs 100% locally using **QNX SDP 8.0 Everywhere + QEMU**, or zero-install deterministic simulator fallback)
> **What you'll learn**: Boot QNX Neutrino 8.0 in QEMU, expose the `qconn` target agent on `localhost:8000`, trigger and diagnose a real POSIX mutex priority inversion bug in microsecond resolution, eliminate it with `PTHREAD_PRIO_INHERIT`, and wire a standards-compliant **STDIO MCP Server** into Claude Desktop / Cursor / VS Code so an AI agent can inspect live QNX threads and IPC channels via natural language.

---

## Architecture Overview

```mermaid
flowchart LR
    subgraph Host["Host Workstation (macOS / Linux / Windows)"]
        AI["AI Coding Agent\n(Claude / Cursor / VS Code)"] <-->|"STDIO JSON-RPC 2.0\n(MCP Tools)"| MCP["src/mcp_server.mjs\n4 QNX RTOS Tools"]
        Browser["RTOS Engineering Dashboard\n127.0.0.1:8792"] <-->|"HTTP / JSON / Export"| Server["src/server.mjs"]
        MCP --> Analyzer["src/analyzer.mjs\nPriority Inversion & IPC Graph"]
        Server --> Analyzer
        Analyzer --> Client["src/qconn_client.mjs\nReal TCP qconn Protocol\n(+ Simulator Fallback)"]
    end

    subgraph Target["QEMU QNX Neutrino 8.0 VM (x86_64 / aarch64)"]
        QConn["qconn daemon\nTCP :8000"] <--> Kernel["procnto-smp-instr\nMicrokernel & pidin"]
        Kernel <--> App["prio_inv_demo\nP60 Brake · P32 Enc · P15 Diag"]
    end

    Client <-->|"TCP 127.0.0.1:8000\nservice sysinfo / launcher"| QConn
```

## Time Budget

| Step | Topic | Time |
| :--- | :--- | ---: |
| **Step 1** | Install QNX SDP 8.0 Everywhere & verify `qcc` | 2 min |
| **Step 2** | Boot QNX 8.0 in QEMU & expose `qconn` on `localhost:8000` | 2 min |
| **Step 3** | Launch `QNX-MCP Telemetry Studio` & verify connection | 2 min |
| **Step 4** | Reproduce a real POSIX mutex Priority Inversion bug (`--no-inherit`) | 2 min |
| **Step 5** | Fix with `PTHREAD_PRIO_INHERIT` & prove 97.9% latency drop | 1 min |
| **Step 6** | Connect STDIO MCP Server to Claude / Cursor / VS Code | 1 min |

---

## Prerequisites

- **Node.js 18+** (zero `npm install` packages needed — 100% standard library!)
- **QEMU** (`brew install qemu` on macOS, `sudo apt install qemu-system-x86` on Ubuntu/Debian)
- **QNX SDP 8.0 Everywhere** (free non-commercial license from [qnx.com/getqnx](https://www.qnx.com/products/everywhere/)) — *optional if you just want to test the dashboard & MCP tools right away using the built-in deterministic QNX Neutrino 8.0 simulator!*

---

## Step 1: Install QNX SDP 8.0 Everywhere (2 min)

1. Register for a free **QNX Everywhere** non-commercial license and install **QNX Software Center (QSC)**.
2. Inside QSC, install:
   - **QNX Software Development Platform 8.0** (`~/qnx800`)
   - **QNX 8.0 Quick Start Target Image** (`x86_64` or `aarch64le` QEMU virtual machine image)
3. Source the QNX environment in your terminal and verify the cross-compiler:

```bash
source ~/qnx800/qnxsdp-env.sh
qcc -V
```

Expected output shows `gcc_ntox86_64` and `gcc_ntoaarch64le` compiler targets.

---

## Step 2: Boot QNX 8.0 in QEMU & Expose `qconn` on `localhost:8000` (2 min)

Start the QNX 8.0 QEMU image with TCP port `8000` (the QNX `qconn` target agent) and port `2222` (SSH/SCP) forwarded to your host:

```bash
# x86_64 QEMU example (add -accel hvf on macOS or -enable-kvm on Linux if supported)
qemu-system-x86_64 \
  -m 2048 \
  -smp 4 \
  -drive file=qnx8-x86_64.img,format=raw,if=virtio \
  -netdev user,id=net0,hostfwd=tcp::8000-:8000,hostfwd=tcp::2222-:22 \
  -device virtio-net-pci,netdev=net0 \
  -nographic
```

> **Using Apple Silicon (`aarch64`)?** Use `qemu-system-aarch64 -M virt -cpu cortex-a57 -smp 4 -m 2048` with the exact same `-netdev user,id=net0,hostfwd=tcp::8000-:8000,hostfwd=tcp::2222-:22` flag!

Inside the QNX 8.0 serial console, confirm `qconn` is listening on port `8000`:

```sh
# Inside QNX Neutrino 8.0 shell
pidin | grep qconn || qconn port=8000 &
pidin info
```

From your **host machine**, verify the `qconn` TCP banner responds immediately:

```bash
nc -w 2 127.0.0.1 8000
# Expected first line: QCONN
```

---

## Step 3: Clone & Launch QNX-MCP Telemetry Studio (2 min)

Clone the repository and launch the zero-dependency host dashboard:

```bash
git clone https://github.com/muziyongshixin/qnx-mcp-telemetry-studio.git
cd qnx-mcp-telemetry-studio
npm start
```

Open **[http://127.0.0.1:8792](http://127.0.0.1:8792)** in your browser.

- If your QNX 8.0 QEMU VM is running with `qconn` on `127.0.0.1:8000`, click **Live QConn** in the top scenario switcher (or enter a custom target IP/port under the **Live QConn** tab) to inspect live `pidin` thread states over raw TCP!
- **No QEMU VM running yet?** Click any scenario (`Healthy ADAS`, `Priority Inversion`, `IPC Deadlock`, `Live QConn`) — `src/qconn_client.mjs` automatically detects that port `8000` is unreachable and seamlessly activates the deterministic **QNX Neutrino 8.0 SMP Telemetry Simulator** so every visualization and MCP tool works with zero setup.

---

## Step 4: Trigger & Diagnose a Real POSIX Mutex Priority Inversion on QNX 8.0 (2 min)

### Why Priority Inversion Still Bites QNX Engineers
A subtle, real-world QNX Neutrino detail: QNX's native `pthread_mutex_init(&m, NULL)` enables priority inheritance by default, **but** ported Linux / ROS 2 / AUTOSAR middleware frequently overrides mutex attributes with `PTHREAD_PRIO_NONE`, uses non-inheriting `sem_t` (`sem_wait`), or sets `_NTO_CHF_FIXED_PRIORITY` on a `ChannelCreate()` IPC channel. When that happens on a busy real-time core, a medium-priority task can starve a safety-critical `SCHED_FIFO` thread indefinitely!

### Cross-Compile & Deploy `examples/prio_inv_demo.c`

```bash
# On host (with ~/qnx800/qnxsdp-env.sh sourced)
qcc -Vgcc_ntox86_64 -O2 -Wall -Wextra -o prio_inv_demo examples/prio_inv_demo.c
scp -P 2222 prio_inv_demo root@127.0.0.1:/tmp/
```

Run the **buggy** mode (`PTHREAD_PRIO_NONE`) on your QNX 8.0 QEMU target:

```sh
# Inside QNX 8.0 target
/tmp/prio_inv_demo --no-inherit --loop
```

Observed target output:

```text
[QNX-MCP Demo] protocol=PTHREAD_PRIO_NONE    | aeb_brake_ctrl(P60) blocked= 4280 us | WCET=2000 us | status=DEADLINE_MISSED (UNBOUNDED INVERSION!)
```

### What You See in QNX-MCP Telemetry Studio

1. **RTOS Scheduler Swimlane Timeline (HTML5 Canvas)**:
   - `diag_telemetry_d (P15)` acquires `mutex_can_bus` at `t = 400 µs`.
   - `aeb_brake_ctrl (P60 FIFO)` wakes at `t = 680 µs`, requests `mutex_can_bus`, and blocks in `MUTEX` state (crimson bar).
   - Because the mutex uses `PTHREAD_PRIO_NONE`, `camera_h264_enc (P32 RR)` preempts `diag_telemetry_d (P15)` on CPU 0 for **4,158 µs** (amber interferer bar), pushing total blocking latency to **4,280 µs** — blowing past the red dashed **2,000 µs AEB WCET deadline** by **+2,280 µs**!
2. **Priority Inversion Inspector Card**:
   - Displays the exact causal chain: `aeb_brake_ctrl [P60 FIFO] → mutex_can_bus → diag_telemetry_d [P15] ← preempted by camera_h264_enc [P32]`
   - Flags `CRITICAL · UNBOUNDED PRIORITY INVERSION` and drops the **RTOS Health Score** to **46 / 100**.

---

## Step 5: Apply `PTHREAD_PRIO_INHERIT` and Verify the Fix (1 min)

In your C code (already built into `examples/prio_inv_demo.c` behind `--inherit`), explicitly enforce POSIX Priority Inheritance on the mutex attribute:

```c
pthread_mutexattr_t attr;
pthread_mutexattr_init(&attr);
pthread_mutexattr_setprotocol(&attr, PTHREAD_PRIO_INHERIT);
pthread_mutex_init(&mutex_can_bus, &attr);
pthread_mutexattr_destroy(&attr);
```

Re-run on QNX 8.0 with `--inherit` — or click the green **`Apply PTHREAD_PRIO_INHERIT Fix`** button directly in the dashboard:

```sh
# Inside QNX 8.0 target
/tmp/prio_inv_demo --inherit
```

Expected output:

```text
[QNX-MCP Demo] protocol=PTHREAD_PRIO_INHERIT | aeb_brake_ctrl(P60) blocked=   92 us | WCET=2000 us | status=DEADLINE_MET (PI BOUNDED)
```

Verify the before/after metrics in the dashboard:

| Metric | Before (`PTHREAD_PRIO_NONE`) | After (`PTHREAD_PRIO_INHERIT`) | Delta |
| :--- | :---: | :---: | :---: |
| `diag_telemetry_d` Effective Prio | `P15` (starved by `P32`) | **`P15 → P60` (PI Boosted!)** | +45 prio levels |
| `aeb_brake_ctrl` Worst-Case Blocking | `4,280 µs` | **`92 µs`** | **-97.9% latency** |
| AEB 2,000 µs WCET Deadline | **MISSED (+2,280 µs)** | **MET (1,908 µs margin)** | Safe |
| RTOS Health Score | `46 / 100` (`CRITICAL`) | **`100 / 100` (`NOMINAL`)** | +54 pts |

---

## Step 6: Debug Your QNX 8.0 Target via Natural Language with STDIO MCP (1 min)

Wire `src/mcp_server.mjs` into **Claude Desktop**, **Cursor**, or **VS Code Copilot MCP** by adding this entry to your MCP config (`claude_desktop_config.json` or `.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "qnx-telemetry-studio": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/TO/qnx-mcp-telemetry-studio/src/mcp_server.mjs"]
    }
  }
}
```

Now ask your AI coding agent natural-language RTOS debugging questions:

1. *"Inspect my QNX 8.0 target on `127.0.0.1:8000` and check if any high-priority FIFO thread is blocked in a priority inversion."*
   → Agent calls `qnx_detect_priority_inversion`, identifies `mutex_can_bus`, reports `4,280 µs` blocking, and outputs the exact `PTHREAD_PRIO_INHERIT` patch!
2. *"Check the QNX IPC channel graph for cyclic `MsgSend`/`REPLY` deadlocks or `_NTO_CHF_FIXED_PRIORITY` hazards."*
   → Agent calls `qnx_analyze_ipc_graph`, detects the `sensor_fusion (chid:4) ⇄ hdmap_server (chid:7)` deadlock cycle, and suggests converting the reverse callback to `MsgSendPulse()`.
3. *"Generate a Markdown RTOS diagnostic report we can attach to our safety review ticket."*
   → Agent calls `qnx_export_report` (`format: "markdown"`) and produces a complete report with tables and mitigation code.

You can also test the STDIO MCP server directly from your shell with a one-liner:

```bash
printf '{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n' | node src/mcp_server.mjs
```

---

## Troubleshooting

| Symptom | Root Cause | Fix |
| :--- | :--- | :--- |
| `Live QConn` falls back to simulator | `qconn` not running inside QEMU or host port `8000` not forwarded | Add `hostfwd=tcp::8000-:8000` to QEMU `-netdev` and run `qconn port=8000 &` on QNX |
| `SCHED_FIFO` priority 60 fails with `EPERM` | Process lacks `PROCMGR_AID_PRIORITY` | Run `prio_inv_demo` as `root` on QNX target (or grant `procmgr_ability`) |
| Priority inversion doesn't happen on multi-core VM | `diag_can_poll` and `h264_worker` scheduled on different CPUs | Keep `ThreadCtl(_NTO_TCTL_RUNMASK, (void*)0x01)` enabled in `prio_inv_demo.c` |
| Need offline analysis of real target `pidin` logs | Air-gapped hardware ECU without live `qconn` | Paste `pidin -F "%a %b %N %h %p %P %H %J %e"` output into the **Raw pidin Parser** tab! |

---

## Check Your Understanding (Verification Checklist)

- [ ] Ran `npm test` and verified all automated QConn, Priority Inversion, IPC Deadlock, and STDIO MCP JSON-RPC 2.0 tests pass (`100% PASS`).
- [ ] Triggered `Priority Inversion Spike` in the dashboard and inspected the `4,280 µs` crimson blocking span against the `2,000 µs` WCET deadline.
- [ ] Toggled `PTHREAD_PRIO_INHERIT` and observed the violet `PI P15→P60` boost pulse collapsing latency to `92 µs`.
- [ ] Switched to `IPC Deadlock` and inspected the pulsing cyclic `REPLY` cycle between `sensor_fusion` and `hdmap_server` on the SVG topology graph.
- [ ] Executed at least one MCP JSON-RPC 2.0 tool (`qnx_detect_priority_inversion` or `qnx_export_report`) and downloaded a Markdown report.
