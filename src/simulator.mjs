/**
 * QNX Neutrino 8.0 RTOS Deterministic Telemetry Simulator
 *
 * Generates authentic, deterministic QNX Neutrino 8.0 SMP microkernel snapshots:
 * - Processes, threads, priorities (1..63), effective inherited priorities, policies
 * - POSIX mutex ownership & waiter graphs (PTHREAD_PRIO_INHERIT vs PTHREAD_PRIO_NONE)
 * - QNX synchronous IPC channels (ChannelCreate / MsgSend / MsgReceive / MsgReply / Pulse)
 * - Microsecond-resolution scheduler timeline spans (0..6000 us window)
 * - Per-CPU tick utilization, context-switch counts, interrupt latency metrics
 * - Raw `pidin` & `traceprinter` formatted text exports for parser parity
 *
 * Zero external dependencies — works identically in Node.js and modern browsers.
 */

export const SCENARIOS = {
  healthy_adas: {
    id: 'healthy_adas',
    label: 'Healthy Automotive ADAS Loop',
    shortLabel: 'Healthy ADAS',
    summary: 'Nominal QNX Neutrino 8.0 SMP 4-core ADAS ECU: PTHREAD_PRIO_INHERIT active on all shared mutexes, clean synchronous IPC, zero missed deadlines.',
    badge: 'NOMINAL'
  },
  priority_inversion: {
    id: 'priority_inversion',
    label: 'Priority Inversion Spike',
    shortLabel: 'Priority Inversion',
    summary: 'Unbounded priority inversion on mutex_can_bus: P15 diag_telemetry_d holds mutex with PTHREAD_PRIO_NONE while P32 camera_h264_enc preempts it, stalling P60 aeb_brake_ctrl past its 2,000 us WCET deadline.',
    badge: 'CRITICAL'
  },
  ipc_deadlock: {
    id: 'ipc_deadlock',
    label: 'IPC Deadlock / Blocked Server',
    shortLabel: 'IPC Deadlock',
    summary: 'Cyclic MsgSend/REPLY deadlock between sensor_fusion (chid:4) and hdmap_server (chid:7), causing SEND-queue pileup and downstream actuator starvation.',
    badge: 'DEADLOCK'
  },
  live_qconn: {
    id: 'live_qconn',
    label: 'Live QConn Target',
    shortLabel: 'Live QConn',
    summary: 'Attempts real TCP handshake to QNX 8.0 QEMU/target qconn daemon (default 127.0.0.1:8000); falls back cleanly to deterministic Neutrino 8.0 telemetry when no target is listening.',
    badge: 'TARGET'
  }
};

function makeBaseSystem(scenarioId, mitigationApplied) {
  return {
    os: 'QNX Neutrino RTOS 8.0.0 (procnto-smp-instr)',
    arch: 'x86_64 (QEMU virt / ADAS ECU Profile)',
    hostname: 'qnx8-adas-ecu0',
    qconnVersion: 'qconn 8.0.0',
    tickSizeUs: 100,
    cyclesPerSec: 2400000000,
    cpuCount: 4,
    totalMemMb: 2048,
    freeMemMb: 1412,
    uptimeSec: 1842.65,
    windowUs: 6000,
    scenario: scenarioId,
    mitigationApplied: Boolean(mitigationApplied),
    capturedAt: '2026-12-12T14:30:00.000Z'
  };
}

function buildHealthyAdasSnapshot(mitigationApplied = true) {
  const system = makeBaseSystem('healthy_adas', mitigationApplied);
  const threads = [
    {
      pid: 1, tid: 1, process: 'procnto-smp-instr', name: 'ker_idle_0',
      policy: 'FIFO', priority: 0, effectivePriority: 0, state: 'READY',
      cpu: 0, cpuAffinity: [0], blockedOn: null, deadlineUs: null, runtimeUs: 1820, switches: 42
    },
    {
      pid: 40968, tid: 1, process: 'aeb_brake_ctrl', name: 'brake_loop_rt',
      policy: 'FIFO', priority: 60, effectivePriority: 60, state: 'RUNNING',
      cpu: 0, cpuAffinity: [0], blockedOn: null, deadlineUs: 2000, runtimeUs: 410, switches: 18
    },
    {
      pid: 40972, tid: 1, process: 'adas_lidar_rx', name: 'lidar_dma_rx',
      policy: 'FIFO', priority: 58, effectivePriority: 58, state: 'RUNNING',
      cpu: 1, cpuAffinity: [1], blockedOn: null, deadlineUs: 2500, runtimeUs: 680, switches: 24
    },
    {
      pid: 40976, tid: 1, process: 'can_tx_daemon', name: 'can_frame_tx',
      policy: 'FIFO', priority: 52, effectivePriority: 52, state: 'RECEIVE',
      cpu: 0, cpuAffinity: [0, 1], blockedOn: 'chid:2', deadlineUs: 3000, runtimeUs: 520, switches: 31
    },
    {
      pid: 40980, tid: 1, process: 'sensor_fusion', name: 'kalman_fuse',
      policy: 'RR', priority: 48, effectivePriority: 48, state: 'RUNNING',
      cpu: 2, cpuAffinity: [2], blockedOn: null, deadlineUs: 5000, runtimeUs: 1940, switches: 29
    },
    {
      pid: 40984, tid: 1, process: 'hdmap_server', name: 'map_tile_srv',
      policy: 'RR', priority: 44, effectivePriority: 44, state: 'RECEIVE',
      cpu: 2, cpuAffinity: [2, 3], blockedOn: 'chid:7', deadlineUs: 8000, runtimeUs: 760, switches: 19
    },
    {
      pid: 40988, tid: 1, process: 'path_planner', name: 'traj_solver',
      policy: 'FIFO', priority: 42, effectivePriority: 42, state: 'READY',
      cpu: 3, cpuAffinity: [3], blockedOn: null, deadlineUs: 10000, runtimeUs: 1420, switches: 22
    },
    {
      pid: 40992, tid: 1, process: 'camera_h264_enc', name: 'h264_worker',
      policy: 'RR', priority: 32, effectivePriority: 32, state: 'RUNNING',
      cpu: 3, cpuAffinity: [0, 3], blockedOn: null, deadlineUs: 16000, runtimeUs: 2680, switches: 35
    },
    {
      pid: 40996, tid: 1, process: 'io-sock', name: 'net_rx_stack',
      policy: 'RR', priority: 21, effectivePriority: 21, state: 'RECEIVE',
      cpu: 1, cpuAffinity: [1, 2], blockedOn: 'chid:9', deadlineUs: null, runtimeUs: 510, switches: 28
    },
    {
      pid: 41004, tid: 1, process: 'diag_telemetry_d', name: 'diag_can_poll',
      policy: 'OTHER', priority: 15, effectivePriority: 15, state: 'NANOSLEEP',
      cpu: 0, cpuAffinity: [0], blockedOn: 'timer:10ms', deadlineUs: null, runtimeUs: 190, switches: 12
    },
    {
      pid: 41008, tid: 1, process: 'logger_svc', name: 'slogger2_sink',
      policy: 'OTHER', priority: 14, effectivePriority: 14, state: 'RECEIVE',
      cpu: 3, cpuAffinity: [3], blockedOn: 'chid:12', deadlineUs: null, runtimeUs: 240, switches: 15
    }
  ];

  const mutexes = [
    {
      id: 'mutex_can_bus',
      address: '0x00000018a40021c0',
      protocol: 'PTHREAD_PRIO_INHERIT',
      owner: { pid: 40976, tid: 1, process: 'can_tx_daemon', name: 'can_frame_tx' },
      waiters: [],
      holdTimeUs: 84,
      maxContentionUs: 92,
      criticalSectionUs: 84
    },
    {
      id: 'mutex_fusion_ring',
      address: '0x00000018a4008400',
      protocol: 'PTHREAD_PRIO_INHERIT',
      owner: { pid: 40980, tid: 1, process: 'sensor_fusion', name: 'kalman_fuse' },
      waiters: [],
      holdTimeUs: 46,
      maxContentionUs: 60,
      criticalSectionUs: 46
    }
  ];

  const channels = [
    { chid: 2, ownerPid: 40976, ownerProcess: 'can_tx_daemon', flags: ['_NTO_CHF_DISCONNECT'], prioFloat: true, queueDepth: 0, msgRateHz: 1000, avgLatencyUs: 18, p99LatencyUs: 34 },
    { chid: 4, ownerPid: 40980, ownerProcess: 'sensor_fusion', flags: ['_NTO_CHF_DISCONNECT'], prioFloat: true, queueDepth: 0, msgRateHz: 500, avgLatencyUs: 29, p99LatencyUs: 58 },
    { chid: 7, ownerPid: 40984, ownerProcess: 'hdmap_server', flags: ['_NTO_CHF_DISCONNECT'], prioFloat: true, queueDepth: 0, msgRateHz: 200, avgLatencyUs: 42, p99LatencyUs: 81 },
    { chid: 9, ownerPid: 40996, ownerProcess: 'io-sock', flags: ['_NTO_CHF_DISCONNECT'], prioFloat: true, queueDepth: 0, msgRateHz: 420, avgLatencyUs: 37, p99LatencyUs: 76 },
    { chid: 12, ownerPid: 41008, ownerProcess: 'logger_svc', flags: ['_NTO_CHF_UNBLOCK'], prioFloat: true, queueDepth: 0, msgRateHz: 150, avgLatencyUs: 24, p99LatencyUs: 51 }
  ];

  const ipcEdges = [
    { fromPid: 40972, fromProcess: 'adas_lidar_rx', toPid: 40980, toProcess: 'sensor_fusion', chid: 4, type: 'MsgSend', rateHz: 500, latencyUs: 24, blocked: false, waitUs: 0 },
    { fromPid: 40980, fromProcess: 'sensor_fusion', toPid: 40984, toProcess: 'hdmap_server', chid: 7, type: 'MsgSend', rateHz: 200, latencyUs: 42, blocked: false, waitUs: 0 },
    { fromPid: 40980, fromProcess: 'sensor_fusion', toPid: 40988, toProcess: 'path_planner', chid: 5, type: 'Pulse', rateHz: 250, latencyUs: 11, blocked: false, waitUs: 0 },
    { fromPid: 40988, fromProcess: 'path_planner', toPid: 40968, toProcess: 'aeb_brake_ctrl', chid: 1, type: 'Pulse', rateHz: 250, latencyUs: 9, blocked: false, waitUs: 0 },
    { fromPid: 40968, fromProcess: 'aeb_brake_ctrl', toPid: 40976, toProcess: 'can_tx_daemon', chid: 2, type: 'MsgSend', rateHz: 1000, latencyUs: 18, blocked: false, waitUs: 0 },
    { fromPid: 41004, fromProcess: 'diag_telemetry_d', toPid: 40996, toProcess: 'io-sock', chid: 9, type: 'MsgSend', rateHz: 50, latencyUs: 37, blocked: false, waitUs: 0 },
    { fromPid: 41004, fromProcess: 'diag_telemetry_d', toPid: 41008, toProcess: 'logger_svc', chid: 12, type: 'Pulse', rateHz: 150, latencyUs: 14, blocked: false, waitUs: 0 }
  ];

  const cpus = [
    { id: 0, utilizationPct: 38.4, kernelPct: 4.1, irqLatencyP99Us: 6.2, contextSwitchesPerSec: 11400, topThread: 'aeb_brake_ctrl' },
    { id: 1, utilizationPct: 42.7, kernelPct: 4.8, irqLatencyP99Us: 7.1, contextSwitchesPerSec: 12900, topThread: 'adas_lidar_rx' },
    { id: 2, utilizationPct: 54.2, kernelPct: 3.9, irqLatencyP99Us: 6.8, contextSwitchesPerSec: 9800, topThread: 'sensor_fusion' },
    { id: 3, utilizationPct: 61.5, kernelPct: 4.4, irqLatencyP99Us: 7.4, contextSwitchesPerSec: 10600, topThread: 'camera_h264_enc' }
  ];

  const timeline = [
    // aeb_brake_ctrl P60 (clean periodic execution every 2000us)
    { tidKey: '40968:1', process: 'aeb_brake_ctrl', name: 'brake_loop_rt', priority: 60, effectivePriority: 60, cpu: 0, startUs: 200, endUs: 410, state: 'RUNNING', label: 'AEB control cycle (210 us)' },
    { tidKey: '40968:1', process: 'aeb_brake_ctrl', name: 'brake_loop_rt', priority: 60, effectivePriority: 60, cpu: 0, startUs: 2200, endUs: 2405, state: 'RUNNING', label: 'AEB control cycle (205 us)' },
    { tidKey: '40968:1', process: 'aeb_brake_ctrl', name: 'brake_loop_rt', priority: 60, effectivePriority: 60, cpu: 0, startUs: 4200, endUs: 4415, state: 'RUNNING', label: 'AEB control cycle (215 us)' },
    // adas_lidar_rx P58
    { tidKey: '40972:1', process: 'adas_lidar_rx', name: 'lidar_dma_rx', priority: 58, effectivePriority: 58, cpu: 1, startUs: 100, endUs: 460, state: 'RUNNING', label: 'LiDAR frame DMA RX' },
    { tidKey: '40972:1', process: 'adas_lidar_rx', name: 'lidar_dma_rx', priority: 58, effectivePriority: 58, cpu: 1, startUs: 2100, endUs: 2440, state: 'RUNNING', label: 'LiDAR frame DMA RX' },
    { tidKey: '40972:1', process: 'adas_lidar_rx', name: 'lidar_dma_rx', priority: 58, effectivePriority: 58, cpu: 1, startUs: 4100, endUs: 4460, state: 'RUNNING', label: 'LiDAR frame DMA RX' },
    // can_tx_daemon P52
    { tidKey: '40976:1', process: 'can_tx_daemon', name: 'can_frame_tx', priority: 52, effectivePriority: 52, cpu: 0, startUs: 410, endUs: 540, state: 'RUNNING', label: 'MsgReceive -> CAN TX' },
    { tidKey: '40976:1', process: 'can_tx_daemon', name: 'can_frame_tx', priority: 52, effectivePriority: 52, cpu: 0, startUs: 2405, endUs: 2530, state: 'RUNNING', label: 'MsgReceive -> CAN TX' },
    { tidKey: '40976:1', process: 'can_tx_daemon', name: 'can_frame_tx', priority: 52, effectivePriority: 52, cpu: 0, startUs: 4415, endUs: 4545, state: 'RUNNING', label: 'MsgReceive -> CAN TX' },
    // sensor_fusion P48
    { tidKey: '40980:1', process: 'sensor_fusion', name: 'kalman_fuse', priority: 48, effectivePriority: 48, cpu: 2, startUs: 480, endUs: 1380, state: 'RUNNING', label: 'EKF sensor fusion' },
    { tidKey: '40980:1', process: 'sensor_fusion', name: 'kalman_fuse', priority: 48, effectivePriority: 48, cpu: 2, startUs: 2460, endUs: 3320, state: 'RUNNING', label: 'EKF sensor fusion' },
    { tidKey: '40980:1', process: 'sensor_fusion', name: 'kalman_fuse', priority: 48, effectivePriority: 48, cpu: 2, startUs: 4480, endUs: 5260, state: 'RUNNING', label: 'EKF sensor fusion' },
    // path_planner P42
    { tidKey: '40988:1', process: 'path_planner', name: 'traj_solver', priority: 42, effectivePriority: 42, cpu: 3, startUs: 1390, endUs: 2050, state: 'RUNNING', label: 'Trajectory optimization' },
    { tidKey: '40988:1', process: 'path_planner', name: 'traj_solver', priority: 42, effectivePriority: 42, cpu: 3, startUs: 3340, endUs: 4020, state: 'RUNNING', label: 'Trajectory optimization' },
    // camera_h264_enc P32
    { tidKey: '40992:1', process: 'camera_h264_enc', name: 'h264_worker', priority: 32, effectivePriority: 32, cpu: 3, startUs: 50, endUs: 1390, state: 'RUNNING', label: 'H.264 cabin stream encode' },
    { tidKey: '40992:1', process: 'camera_h264_enc', name: 'h264_worker', priority: 32, effectivePriority: 32, cpu: 3, startUs: 2050, endUs: 3340, state: 'RUNNING', label: 'H.264 cabin stream encode' },
    { tidKey: '40992:1', process: 'camera_h264_enc', name: 'h264_worker', priority: 32, effectivePriority: 32, cpu: 3, startUs: 4020, endUs: 5820, state: 'RUNNING', label: 'H.264 cabin stream encode' },
    // diag_telemetry_d P15 (briefly boosted via PTHREAD_PRIO_INHERIT on mutex_can_bus at 1600us, zero overrun)
    { tidKey: '41004:1', process: 'diag_telemetry_d', name: 'diag_can_poll', priority: 15, effectivePriority: 15, cpu: 0, startUs: 600, endUs: 760, state: 'RUNNING', label: 'Diagnostic CAN poll (mutex clean)' },
    { tidKey: '41004:1', process: 'diag_telemetry_d', name: 'diag_can_poll', priority: 15, effectivePriority: 15, cpu: 0, startUs: 2620, endUs: 2740, state: 'RUNNING', label: 'Diagnostic CAN poll (mutex clean)' }
  ];

  return {
    system,
    threads,
    mutexes,
    channels,
    ipcEdges,
    cpus,
    timeline,
    markers: [
      { timeUs: 2000, label: '2,000us WCET MET', kind: 'deadline_ok' },
      { timeUs: 4000, label: '4,000us PERIOD 2', kind: 'period' }
    ]
  };
}

function buildPriorityInversionSnapshot(mitigationApplied = false) {
  const system = makeBaseSystem('priority_inversion', mitigationApplied);

  if (mitigationApplied) {
    // With PTHREAD_PRIO_INHERIT enabled on mutex_can_bus:
    // diag_telemetry_d (P15) immediately inherits P60 when aeb_brake_ctrl (P60) blocks at t=680us,
    // finishes its critical section in 92us (t=772us), unblocking aeb_brake_ctrl well before 2,000us deadline!
    const threads = [
      {
        pid: 40968, tid: 1, process: 'aeb_brake_ctrl', name: 'brake_loop_rt',
        policy: 'FIFO', priority: 60, effectivePriority: 60, state: 'RUNNING',
        cpu: 0, cpuAffinity: [0], blockedOn: null, deadlineUs: 2000, runtimeUs: 430, switches: 22
      },
      {
        pid: 40972, tid: 1, process: 'adas_lidar_rx', name: 'lidar_dma_rx',
        policy: 'FIFO', priority: 58, effectivePriority: 58, state: 'RUNNING',
        cpu: 1, cpuAffinity: [1], blockedOn: null, deadlineUs: 2500, runtimeUs: 670, switches: 24
      },
      {
        pid: 40976, tid: 1, process: 'can_tx_daemon', name: 'can_frame_tx',
        policy: 'FIFO', priority: 52, effectivePriority: 52, state: 'RECEIVE',
        cpu: 0, cpuAffinity: [0], blockedOn: 'chid:2', deadlineUs: 3000, runtimeUs: 510, switches: 30
      },
      {
        pid: 40980, tid: 1, process: 'sensor_fusion', name: 'kalman_fuse',
        policy: 'RR', priority: 48, effectivePriority: 48, state: 'RUNNING',
        cpu: 2, cpuAffinity: [2], blockedOn: null, deadlineUs: 5000, runtimeUs: 1900, switches: 28
      },
      {
        pid: 40988, tid: 1, process: 'path_planner', name: 'traj_solver',
        policy: 'FIFO', priority: 42, effectivePriority: 42, state: 'READY',
        cpu: 3, cpuAffinity: [3], blockedOn: null, deadlineUs: 10000, runtimeUs: 1380, switches: 21
      },
      {
        pid: 40992, tid: 1, process: 'camera_h264_enc', name: 'h264_worker',
        policy: 'RR', priority: 32, effectivePriority: 32, state: 'READY',
        cpu: 0, cpuAffinity: [0], blockedOn: null, deadlineUs: 16000, runtimeUs: 3640, switches: 44
      },
      {
        pid: 41004, tid: 1, process: 'diag_telemetry_d', name: 'diag_can_poll',
        policy: 'OTHER', priority: 15, effectivePriority: 60, state: 'RUNNING',
        cpu: 0, cpuAffinity: [0], blockedOn: null, deadlineUs: null, runtimeUs: 210, switches: 18,
        inheritedFrom: '40968:1'
      },
      {
        pid: 41008, tid: 1, process: 'logger_svc', name: 'slogger2_sink',
        policy: 'OTHER', priority: 14, effectivePriority: 14, state: 'RECEIVE',
        cpu: 3, cpuAffinity: [3], blockedOn: 'chid:12', deadlineUs: null, runtimeUs: 230, switches: 14
      }
    ];

    const mutexes = [
      {
        id: 'mutex_can_bus',
        address: '0x00000018a40021c0',
        protocol: 'PTHREAD_PRIO_INHERIT',
        owner: { pid: 41004, tid: 1, process: 'diag_telemetry_d', name: 'diag_can_poll' },
        waiters: [
          { pid: 40968, tid: 1, process: 'aeb_brake_ctrl', name: 'brake_loop_rt', waitUs: 92 }
        ],
        holdTimeUs: 162,
        maxContentionUs: 92,
        criticalSectionUs: 92
      }
    ];

    const channels = [
      { chid: 2, ownerPid: 40976, ownerProcess: 'can_tx_daemon', flags: ['_NTO_CHF_DISCONNECT'], prioFloat: true, queueDepth: 0, msgRateHz: 1000, avgLatencyUs: 19, p99LatencyUs: 41 },
      { chid: 4, ownerPid: 40980, ownerProcess: 'sensor_fusion', flags: ['_NTO_CHF_DISCONNECT'], prioFloat: true, queueDepth: 0, msgRateHz: 500, avgLatencyUs: 28, p99LatencyUs: 54 },
      { chid: 12, ownerPid: 41008, ownerProcess: 'logger_svc', flags: ['_NTO_CHF_UNBLOCK'], prioFloat: true, queueDepth: 0, msgRateHz: 150, avgLatencyUs: 25, p99LatencyUs: 49 }
    ];

    const ipcEdges = [
      { fromPid: 40972, fromProcess: 'adas_lidar_rx', toPid: 40980, toProcess: 'sensor_fusion', chid: 4, type: 'MsgSend', rateHz: 500, latencyUs: 24, blocked: false, waitUs: 0 },
      { fromPid: 40980, fromProcess: 'sensor_fusion', toPid: 40988, toProcess: 'path_planner', chid: 5, type: 'Pulse', rateHz: 250, latencyUs: 11, blocked: false, waitUs: 0 },
      { fromPid: 40988, fromProcess: 'path_planner', toPid: 40968, toProcess: 'aeb_brake_ctrl', chid: 1, type: 'Pulse', rateHz: 250, latencyUs: 9, blocked: false, waitUs: 0 },
      { fromPid: 40968, fromProcess: 'aeb_brake_ctrl', toPid: 40976, toProcess: 'can_tx_daemon', chid: 2, type: 'MsgSend', rateHz: 1000, latencyUs: 19, blocked: false, waitUs: 0 },
      { fromPid: 41004, fromProcess: 'diag_telemetry_d', toPid: 41008, toProcess: 'logger_svc', chid: 12, type: 'Pulse', rateHz: 150, latencyUs: 15, blocked: false, waitUs: 0 }
    ];

    const cpus = [
      { id: 0, utilizationPct: 71.2, kernelPct: 5.2, irqLatencyP99Us: 6.9, contextSwitchesPerSec: 15800, topThread: 'camera_h264_enc' },
      { id: 1, utilizationPct: 43.1, kernelPct: 4.5, irqLatencyP99Us: 7.0, contextSwitchesPerSec: 12400, topThread: 'adas_lidar_rx' },
      { id: 2, utilizationPct: 52.8, kernelPct: 3.8, irqLatencyP99Us: 6.5, contextSwitchesPerSec: 9400, topThread: 'sensor_fusion' },
      { id: 3, utilizationPct: 46.5, kernelPct: 4.0, irqLatencyP99Us: 7.2, contextSwitchesPerSec: 10200, topThread: 'path_planner' }
    ];

    const timeline = [
      // diag_telemetry_d acquires mutex at t=400, runs P15 until t=680
      { tidKey: '41004:1', process: 'diag_telemetry_d', name: 'diag_can_poll', priority: 15, effectivePriority: 15, cpu: 0, startUs: 400, endUs: 680, state: 'RUNNING', label: 'Acquires mutex_can_bus (P15)' },
      // aeb_brake_ctrl wakes at t=680, requests mutex -> triggers PTHREAD_PRIO_INHERIT!
      { tidKey: '40968:1', process: 'aeb_brake_ctrl', name: 'brake_loop_rt', priority: 60, effectivePriority: 60, cpu: 0, startUs: 680, endUs: 772, state: 'MUTEX_BOUNDED', label: 'Bounded PI wait (92 us) on mutex_can_bus' },
      // diag_telemetry_d immediately boosted P15 -> P60, preempts camera_h264_enc and releases mutex at t=772!
      { tidKey: '41004:1', process: 'diag_telemetry_d', name: 'diag_can_poll', priority: 15, effectivePriority: 60, cpu: 0, startUs: 680, endUs: 772, state: 'PRIO_BOOSTED', label: 'PI BOOST P15 -> P60 (finishes CS in 92 us!)' },
      // aeb_brake_ctrl runs cleanly at t=772..1060, well under 2,000us WCET!
      { tidKey: '40968:1', process: 'aeb_brake_ctrl', name: 'brake_loop_rt', priority: 60, effectivePriority: 60, cpu: 0, startUs: 772, endUs: 1060, state: 'RUNNING', label: 'AEB actuator command sent (940 us margin!)' },
      { tidKey: '40968:1', process: 'aeb_brake_ctrl', name: 'brake_loop_rt', priority: 60, effectivePriority: 60, cpu: 0, startUs: 2680, endUs: 2940, state: 'RUNNING', label: 'Next AEB cycle on time' },
      { tidKey: '40968:1', process: 'aeb_brake_ctrl', name: 'brake_loop_rt', priority: 60, effectivePriority: 60, cpu: 0, startUs: 4680, endUs: 4930, state: 'RUNNING', label: 'AEB cycle nominal' },
      // can_tx_daemon runs right after aeb_brake_ctrl
      { tidKey: '40976:1', process: 'can_tx_daemon', name: 'can_frame_tx', priority: 52, effectivePriority: 52, cpu: 0, startUs: 1060, endUs: 1190, state: 'RUNNING', label: 'CAN brake frame transmitted' },
      { tidKey: '40976:1', process: 'can_tx_daemon', name: 'can_frame_tx', priority: 52, effectivePriority: 52, cpu: 0, startUs: 2940, endUs: 3060, state: 'RUNNING', label: 'CAN brake frame transmitted' },
      // camera_h264_enc (P32) waits cleanly while P60/boosted work finishes, then gets CPU0
      { tidKey: '40992:1', process: 'camera_h264_enc', name: 'h264_worker', priority: 32, effectivePriority: 32, cpu: 0, startUs: 1190, endUs: 2680, state: 'RUNNING', label: 'H.264 encode (yields cleanly to PI boost)' },
      { tidKey: '40992:1', process: 'camera_h264_enc', name: 'h264_worker', priority: 32, effectivePriority: 32, cpu: 0, startUs: 3060, endUs: 4680, state: 'RUNNING', label: 'H.264 encode' },
      // Other cores
      { tidKey: '40972:1', process: 'adas_lidar_rx', name: 'lidar_dma_rx', priority: 58, effectivePriority: 58, cpu: 1, startUs: 150, endUs: 540, state: 'RUNNING', label: 'LiDAR DMA RX' },
      { tidKey: '40972:1', process: 'adas_lidar_rx', name: 'lidar_dma_rx', priority: 58, effectivePriority: 58, cpu: 1, startUs: 2150, endUs: 2520, state: 'RUNNING', label: 'LiDAR DMA RX' },
      { tidKey: '40980:1', process: 'sensor_fusion', name: 'kalman_fuse', priority: 48, effectivePriority: 48, cpu: 2, startUs: 560, endUs: 1560, state: 'RUNNING', label: 'EKF sensor fusion' },
      { tidKey: '40980:1', process: 'sensor_fusion', name: 'kalman_fuse', priority: 48, effectivePriority: 48, cpu: 2, startUs: 2560, endUs: 3560, state: 'RUNNING', label: 'EKF sensor fusion' },
      { tidKey: '40988:1', process: 'path_planner', name: 'traj_solver', priority: 42, effectivePriority: 42, cpu: 3, startUs: 1580, endUs: 2300, state: 'RUNNING', label: 'Trajectory optimization' }
    ];

    return {
      system,
      threads,
      mutexes,
      channels,
      ipcEdges,
      cpus,
      timeline,
      markers: [
        { timeUs: 680, label: '680us PI P15->P60', kind: 'boost' },
        { timeUs: 2000, label: '2,000us WCET MET', kind: 'deadline_ok' }
      ]
    };
  }

  // BUGGY STATE: PTHREAD_PRIO_NONE on mutex_can_bus -> Unbounded Priority Inversion!
  const threads = [
    {
      pid: 40968, tid: 1, process: 'aeb_brake_ctrl', name: 'brake_loop_rt',
      policy: 'FIFO', priority: 60, effectivePriority: 60, state: 'MUTEX',
      cpu: 0, cpuAffinity: [0], blockedOn: 'mutex_can_bus (0x18a40021c0)', deadlineUs: 2000, runtimeUs: 120, switches: 14
    },
    {
      pid: 40972, tid: 1, process: 'adas_lidar_rx', name: 'lidar_dma_rx',
      policy: 'FIFO', priority: 58, effectivePriority: 58, state: 'RUNNING',
      cpu: 1, cpuAffinity: [1], blockedOn: null, deadlineUs: 2500, runtimeUs: 690, switches: 25
    },
    {
      pid: 40976, tid: 1, process: 'can_tx_daemon', name: 'can_frame_tx',
      policy: 'FIFO', priority: 52, effectivePriority: 52, state: 'RECEIVE',
      cpu: 0, cpuAffinity: [0], blockedOn: 'chid:2', deadlineUs: 3000, runtimeUs: 140, switches: 11
    },
    {
      pid: 40980, tid: 1, process: 'sensor_fusion', name: 'kalman_fuse',
      policy: 'RR', priority: 48, effectivePriority: 48, state: 'RUNNING',
      cpu: 2, cpuAffinity: [2], blockedOn: null, deadlineUs: 5000, runtimeUs: 1920, switches: 29
    },
    {
      pid: 40988, tid: 1, process: 'path_planner', name: 'traj_solver',
      policy: 'FIFO', priority: 42, effectivePriority: 42, state: 'READY',
      cpu: 3, cpuAffinity: [3], blockedOn: null, deadlineUs: 10000, runtimeUs: 1410, switches: 22
    },
    {
      pid: 40992, tid: 1, process: 'camera_h264_enc', name: 'h264_worker',
      policy: 'RR', priority: 32, effectivePriority: 32, state: 'RUNNING',
      cpu: 0, cpuAffinity: [0], blockedOn: null, deadlineUs: 16000, runtimeUs: 4188, switches: 78
    },
    {
      pid: 41004, tid: 1, process: 'diag_telemetry_d', name: 'diag_can_poll',
      policy: 'OTHER', priority: 15, effectivePriority: 15, state: 'READY',
      cpu: 0, cpuAffinity: [0], blockedOn: null, deadlineUs: null, runtimeUs: 145, switches: 9
    },
    {
      pid: 41008, tid: 1, process: 'logger_svc', name: 'slogger2_sink',
      policy: 'OTHER', priority: 14, effectivePriority: 14, state: 'RECEIVE',
      cpu: 3, cpuAffinity: [3], blockedOn: 'chid:12', deadlineUs: null, runtimeUs: 220, switches: 14
    }
  ];

  const mutexes = [
    {
      id: 'mutex_can_bus',
      address: '0x00000018a40021c0',
      protocol: 'PTHREAD_PRIO_NONE',
      owner: { pid: 41004, tid: 1, process: 'diag_telemetry_d', name: 'diag_can_poll' },
      waiters: [
        { pid: 40968, tid: 1, process: 'aeb_brake_ctrl', name: 'brake_loop_rt', waitUs: 4280 }
      ],
      holdTimeUs: 4560,
      maxContentionUs: 4280,
      criticalSectionUs: 92
    }
  ];

  const channels = [
    { chid: 2, ownerPid: 40976, ownerProcess: 'can_tx_daemon', flags: ['_NTO_CHF_DISCONNECT'], prioFloat: true, queueDepth: 0, msgRateHz: 240, avgLatencyUs: 22, p99LatencyUs: 4310 },
    { chid: 4, ownerPid: 40980, ownerProcess: 'sensor_fusion', flags: ['_NTO_CHF_DISCONNECT'], prioFloat: true, queueDepth: 0, msgRateHz: 500, avgLatencyUs: 29, p99LatencyUs: 56 },
    { chid: 12, ownerPid: 41008, ownerProcess: 'logger_svc', flags: ['_NTO_CHF_UNBLOCK'], prioFloat: true, queueDepth: 0, msgRateHz: 150, avgLatencyUs: 25, p99LatencyUs: 51 }
  ];

  const ipcEdges = [
    { fromPid: 40972, fromProcess: 'adas_lidar_rx', toPid: 40980, toProcess: 'sensor_fusion', chid: 4, type: 'MsgSend', rateHz: 500, latencyUs: 25, blocked: false, waitUs: 0 },
    { fromPid: 40980, fromProcess: 'sensor_fusion', toPid: 40988, toProcess: 'path_planner', chid: 5, type: 'Pulse', rateHz: 250, latencyUs: 11, blocked: false, waitUs: 0 },
    { fromPid: 40988, fromProcess: 'path_planner', toPid: 40968, toProcess: 'aeb_brake_ctrl', chid: 1, type: 'Pulse', rateHz: 250, latencyUs: 10, blocked: false, waitUs: 0 },
    { fromPid: 40968, fromProcess: 'aeb_brake_ctrl', toPid: 40976, toProcess: 'can_tx_daemon', chid: 2, type: 'MsgSend', rateHz: 240, latencyUs: 4280, blocked: true, waitUs: 4280 },
    { fromPid: 41004, fromProcess: 'diag_telemetry_d', toPid: 41008, toProcess: 'logger_svc', chid: 12, type: 'Pulse', rateHz: 150, latencyUs: 16, blocked: false, waitUs: 0 }
  ];

  const cpus = [
    { id: 0, utilizationPct: 98.6, kernelPct: 7.4, irqLatencyP99Us: 14.8, contextSwitchesPerSec: 26400, topThread: 'camera_h264_enc' },
    { id: 1, utilizationPct: 44.2, kernelPct: 4.7, irqLatencyP99Us: 7.2, contextSwitchesPerSec: 12600, topThread: 'adas_lidar_rx' },
    { id: 2, utilizationPct: 53.6, kernelPct: 3.9, irqLatencyP99Us: 6.7, contextSwitchesPerSec: 9600, topThread: 'sensor_fusion' },
    { id: 3, utilizationPct: 47.1, kernelPct: 4.1, irqLatencyP99Us: 7.3, contextSwitchesPerSec: 10400, topThread: 'path_planner' }
  ];

  const timeline = [
    // diag_telemetry_d (P15) acquires mutex_can_bus at t=400us
    { tidKey: '41004:1', process: 'diag_telemetry_d', name: 'diag_can_poll', priority: 15, effectivePriority: 15, cpu: 0, startUs: 400, endUs: 680, state: 'RUNNING', label: 'Acquires mutex_can_bus (PTHREAD_PRIO_NONE!)' },
    // aeb_brake_ctrl (P60) wakes at t=680us, attempts lock -> BLOCKED on mutex_can_bus for 4,280us!
    { tidKey: '40968:1', process: 'aeb_brake_ctrl', name: 'brake_loop_rt', priority: 60, effectivePriority: 60, cpu: 0, startUs: 680, endUs: 4960, state: 'MUTEX_INVERSION', label: 'INVERSION BLOCKED 4,280 us (DEADLINE MISSED +2,280 us!)' },
    // camera_h264_enc (P32) preempts diag_telemetry_d (P15) on CPU0 from t=710us..4868us!
    { tidKey: '40992:1', process: 'camera_h264_enc', name: 'h264_worker', priority: 32, effectivePriority: 32, cpu: 0, startUs: 710, endUs: 4868, state: 'INTERFERER', label: 'Medium-prio P32 preempts P15 mutex holder for 4,158 us!' },
    // diag_telemetry_d starved in READY while holding mutex
    { tidKey: '41004:1', process: 'diag_telemetry_d', name: 'diag_can_poll', priority: 15, effectivePriority: 15, cpu: 0, startUs: 710, endUs: 4868, state: 'PREEMPTED_HOLDER', label: 'Starved in READY holding mutex_can_bus (no PI!)' },
    // diag_telemetry_d finally resumes at 4868..4960 and releases mutex
    { tidKey: '41004:1', process: 'diag_telemetry_d', name: 'diag_can_poll', priority: 15, effectivePriority: 15, cpu: 0, startUs: 4868, endUs: 4960, state: 'RUNNING', label: 'Finally releases mutex_can_bus (92 us CS)' },
    // aeb_brake_ctrl finally executes LATE at t=4960..5260
    { tidKey: '40968:1', process: 'aeb_brake_ctrl', name: 'brake_loop_rt', priority: 60, effectivePriority: 60, cpu: 0, startUs: 4960, endUs: 5260, state: 'RUNNING', label: 'LATE AEB brake command (WCET violated)' },
    { tidKey: '40976:1', process: 'can_tx_daemon', name: 'can_frame_tx', priority: 52, effectivePriority: 52, cpu: 0, startUs: 5260, endUs: 5390, state: 'RUNNING', label: 'Delayed CAN brake frame TX' },
    // Other cores
    { tidKey: '40972:1', process: 'adas_lidar_rx', name: 'lidar_dma_rx', priority: 58, effectivePriority: 58, cpu: 1, startUs: 150, endUs: 540, state: 'RUNNING', label: 'LiDAR DMA RX' },
    { tidKey: '40972:1', process: 'adas_lidar_rx', name: 'lidar_dma_rx', priority: 58, effectivePriority: 58, cpu: 1, startUs: 2150, endUs: 2540, state: 'RUNNING', label: 'LiDAR DMA RX' },
    { tidKey: '40972:1', process: 'adas_lidar_rx', name: 'lidar_dma_rx', priority: 58, effectivePriority: 58, cpu: 1, startUs: 4150, endUs: 4540, state: 'RUNNING', label: 'LiDAR DMA RX' },
    { tidKey: '40980:1', process: 'sensor_fusion', name: 'kalman_fuse', priority: 48, effectivePriority: 48, cpu: 2, startUs: 560, endUs: 1560, state: 'RUNNING', label: 'EKF sensor fusion' },
    { tidKey: '40980:1', process: 'sensor_fusion', name: 'kalman_fuse', priority: 48, effectivePriority: 48, cpu: 2, startUs: 2560, endUs: 3560, state: 'RUNNING', label: 'EKF sensor fusion' },
    { tidKey: '40988:1', process: 'path_planner', name: 'traj_solver', priority: 42, effectivePriority: 42, cpu: 3, startUs: 1580, endUs: 2300, state: 'RUNNING', label: 'Trajectory optimization' }
  ];

  return {
    system,
    threads,
    mutexes,
    channels,
    ipcEdges,
    cpus,
    timeline,
    markers: [
      { timeUs: 680, label: '680us BLOCKED', kind: 'hazard' },
      { timeUs: 2000, label: '2,000us WCET MISS', kind: 'deadline_miss' },
      { timeUs: 4960, label: '4,960us RELEASE', kind: 'hazard' }
    ]
  };
}

function buildIpcDeadlockSnapshot() {
  const system = makeBaseSystem('ipc_deadlock', false);
  const threads = [
    {
      pid: 40968, tid: 1, process: 'aeb_brake_ctrl', name: 'brake_loop_rt',
      policy: 'FIFO', priority: 60, effectivePriority: 60, state: 'RECEIVE',
      cpu: 0, cpuAffinity: [0], blockedOn: 'chid:1 (starved)', deadlineUs: 2000, runtimeUs: 90, switches: 8
    },
    {
      pid: 40972, tid: 1, process: 'adas_lidar_rx', name: 'lidar_dma_rx',
      policy: 'FIFO', priority: 58, effectivePriority: 58, state: 'SEND',
      cpu: 1, cpuAffinity: [1], blockedOn: '40980:1 (chid:4)', deadlineUs: 2500, runtimeUs: 310, switches: 12
    },
    {
      pid: 40976, tid: 1, process: 'can_tx_daemon', name: 'can_frame_tx',
      policy: 'FIFO', priority: 52, effectivePriority: 52, state: 'RECEIVE',
      cpu: 0, cpuAffinity: [0], blockedOn: 'chid:2', deadlineUs: 3000, runtimeUs: 110, switches: 9
    },
    {
      pid: 40980, tid: 1, process: 'sensor_fusion', name: 'kalman_fuse',
      policy: 'RR', priority: 48, effectivePriority: 58, state: 'REPLY',
      cpu: 2, cpuAffinity: [2], blockedOn: '40984:1 (chid:7)', deadlineUs: 5000, runtimeUs: 420, switches: 16
    },
    {
      pid: 40984, tid: 1, process: 'hdmap_server', name: 'map_tile_srv',
      policy: 'RR', priority: 44, effectivePriority: 48, state: 'REPLY',
      cpu: 2, cpuAffinity: [2], blockedOn: '40980:1 (chid:4)', deadlineUs: 8000, runtimeUs: 380, switches: 15
    },
    {
      pid: 40988, tid: 1, process: 'path_planner', name: 'traj_solver',
      policy: 'FIFO', priority: 42, effectivePriority: 42, state: 'SEND',
      cpu: 3, cpuAffinity: [3], blockedOn: '40980:1 (chid:4)', deadlineUs: 10000, runtimeUs: 260, switches: 11
    },
    {
      pid: 40992, tid: 1, process: 'camera_h264_enc', name: 'h264_worker',
      policy: 'RR', priority: 32, effectivePriority: 32, state: 'SEND',
      cpu: 3, cpuAffinity: [3], blockedOn: '40984:1 (chid:7)', deadlineUs: 16000, runtimeUs: 840, switches: 21
    },
    {
      pid: 41004, tid: 1, process: 'diag_telemetry_d', name: 'diag_can_poll',
      policy: 'OTHER', priority: 15, effectivePriority: 15, state: 'RUNNING',
      cpu: 0, cpuAffinity: [0], blockedOn: null, deadlineUs: null, runtimeUs: 620, switches: 19
    }
  ];

  const mutexes = [
    {
      id: 'mutex_can_bus',
      address: '0x00000018a40021c0',
      protocol: 'PTHREAD_PRIO_INHERIT',
      owner: null,
      waiters: [],
      holdTimeUs: 0,
      maxContentionUs: 42,
      criticalSectionUs: 42
    }
  ];

  const channels = [
    { chid: 4, ownerPid: 40980, ownerProcess: 'sensor_fusion', flags: ['_NTO_CHF_DISCONNECT', '_NTO_CHF_FIXED_PRIORITY'], prioFloat: false, queueDepth: 3, msgRateHz: 0, avgLatencyUs: 5400, p99LatencyUs: 5890 },
    { chid: 7, ownerPid: 40984, ownerProcess: 'hdmap_server', flags: ['_NTO_CHF_DISCONNECT'], prioFloat: true, queueDepth: 2, msgRateHz: 0, avgLatencyUs: 5340, p99LatencyUs: 5820 },
    { chid: 2, ownerPid: 40976, ownerProcess: 'can_tx_daemon', flags: ['_NTO_CHF_DISCONNECT'], prioFloat: true, queueDepth: 0, msgRateHz: 40, avgLatencyUs: 21, p99LatencyUs: 44 }
  ];

  const ipcEdges = [
    // Cyclic REPLY deadlock: sensor_fusion <-> hdmap_server
    { fromPid: 40980, fromProcess: 'sensor_fusion', toPid: 40984, toProcess: 'hdmap_server', chid: 7, type: 'MsgSend', rateHz: 0, latencyUs: 5410, blocked: true, blockedState: 'REPLY', waitUs: 5410 },
    { fromPid: 40984, fromProcess: 'hdmap_server', toPid: 40980, toProcess: 'sensor_fusion', chid: 4, type: 'MsgSend', rateHz: 0, latencyUs: 5390, blocked: true, blockedState: 'REPLY', waitUs: 5390 },
    // SEND-blocked clients piling up behind deadlocked servers
    { fromPid: 40972, fromProcess: 'adas_lidar_rx', toPid: 40980, toProcess: 'sensor_fusion', chid: 4, type: 'MsgSend', rateHz: 0, latencyUs: 4820, blocked: true, blockedState: 'SEND', waitUs: 4820 },
    { fromPid: 40988, fromProcess: 'path_planner', toPid: 40980, toProcess: 'sensor_fusion', chid: 4, type: 'MsgSend', rateHz: 0, latencyUs: 4210, blocked: true, blockedState: 'SEND', waitUs: 4210 },
    { fromPid: 40992, fromProcess: 'camera_h264_enc', toPid: 40984, toProcess: 'hdmap_server', chid: 7, type: 'MsgSend', rateHz: 0, latencyUs: 3890, blocked: true, blockedState: 'SEND', waitUs: 3890 },
    // Downstream starved links
    { fromPid: 40988, fromProcess: 'path_planner', toPid: 40968, toProcess: 'aeb_brake_ctrl', chid: 1, type: 'Pulse', rateHz: 0, latencyUs: 0, blocked: false, waitUs: 0 },
    { fromPid: 40968, fromProcess: 'aeb_brake_ctrl', toPid: 40976, toProcess: 'can_tx_daemon', chid: 2, type: 'MsgSend', rateHz: 40, latencyUs: 21, blocked: false, waitUs: 0 }
  ];

  const cpus = [
    { id: 0, utilizationPct: 14.2, kernelPct: 2.1, irqLatencyP99Us: 5.9, contextSwitchesPerSec: 3200, topThread: 'diag_telemetry_d' },
    { id: 1, utilizationPct: 8.6, kernelPct: 1.8, irqLatencyP99Us: 6.1, contextSwitchesPerSec: 2100, topThread: 'procnto-smp-instr' },
    { id: 2, utilizationPct: 9.4, kernelPct: 2.4, irqLatencyP99Us: 6.4, contextSwitchesPerSec: 2400, topThread: 'procnto-smp-instr' },
    { id: 3, utilizationPct: 11.8, kernelPct: 2.0, irqLatencyP99Us: 6.0, contextSwitchesPerSec: 2800, topThread: 'procnto-smp-instr' }
  ];

  const timeline = [
    // sensor_fusion calls MsgSend -> hdmap_server at t=590
    { tidKey: '40980:1', process: 'sensor_fusion', name: 'kalman_fuse', priority: 48, effectivePriority: 48, cpu: 2, startUs: 120, endUs: 590, state: 'RUNNING', label: 'Calls MsgSend(chid:7 -> hdmap_server)' },
    { tidKey: '40980:1', process: 'sensor_fusion', name: 'kalman_fuse', priority: 48, effectivePriority: 58, cpu: 2, startUs: 590, endUs: 5950, state: 'IPC_BLOCKED', label: 'REPLY-blocked on hdmap_server (CYCLIC DEADLOCK 5,360 us!)' },
    // hdmap_server calls MsgSend -> sensor_fusion at t=610
    { tidKey: '40984:1', process: 'hdmap_server', name: 'map_tile_srv', priority: 44, effectivePriority: 44, cpu: 2, startUs: 240, endUs: 610, state: 'RUNNING', label: 'Re-entrant MsgSend(chid:4 -> sensor_fusion)' },
    { tidKey: '40984:1', process: 'hdmap_server', name: 'map_tile_srv', priority: 44, effectivePriority: 48, cpu: 2, startUs: 610, endUs: 5950, state: 'IPC_BLOCKED', label: 'REPLY-blocked on sensor_fusion (CYCLIC DEADLOCK 5,340 us!)' },
    // adas_lidar_rx SEND-blocked behind deadlocked sensor_fusion
    { tidKey: '40972:1', process: 'adas_lidar_rx', name: 'lidar_dma_rx', priority: 58, effectivePriority: 58, cpu: 1, startUs: 760, endUs: 1130, state: 'RUNNING', label: 'LiDAR frame ready -> MsgSend(chid:4)' },
    { tidKey: '40972:1', process: 'adas_lidar_rx', name: 'lidar_dma_rx', priority: 58, effectivePriority: 58, cpu: 1, startUs: 1130, endUs: 5950, state: 'IPC_BLOCKED', label: 'SEND-blocked queue #1 on chid:4 (4,820 us)' },
    // path_planner SEND-blocked
    { tidKey: '40988:1', process: 'path_planner', name: 'traj_solver', priority: 42, effectivePriority: 42, cpu: 3, startUs: 1400, endUs: 1740, state: 'RUNNING', label: 'Requests pose -> MsgSend(chid:4)' },
    { tidKey: '40988:1', process: 'path_planner', name: 'traj_solver', priority: 42, effectivePriority: 42, cpu: 3, startUs: 1740, endUs: 5950, state: 'IPC_BLOCKED', label: 'SEND-blocked queue #2 on chid:4 (4,210 us)' },
    // camera_h264_enc SEND-blocked on hdmap_server
    { tidKey: '40992:1', process: 'camera_h264_enc', name: 'h264_worker', priority: 32, effectivePriority: 32, cpu: 3, startUs: 1200, endUs: 2060, state: 'RUNNING', label: 'Queries map overlay -> MsgSend(chid:7)' },
    { tidKey: '40992:1', process: 'camera_h264_enc', name: 'h264_worker', priority: 32, effectivePriority: 32, cpu: 3, startUs: 2060, endUs: 5950, state: 'IPC_BLOCKED', label: 'SEND-blocked on chid:7 (3,890 us)' },
    // aeb_brake_ctrl starved waiting for pulses
    { tidKey: '40968:1', process: 'aeb_brake_ctrl', name: 'brake_loop_rt', priority: 60, effectivePriority: 60, cpu: 0, startUs: 150, endUs: 320, state: 'RUNNING', label: 'Last healthy brake cycle' },
    { tidKey: '41004:1', process: 'diag_telemetry_d', name: 'diag_can_poll', priority: 15, effectivePriority: 15, cpu: 0, startUs: 1600, endUs: 2400, state: 'RUNNING', label: 'Watchdog heartbeat logging IPC stall' }
  ];

  return {
    system,
    threads,
    mutexes,
    channels,
    ipcEdges,
    cpus,
    timeline,
    markers: [
      { timeUs: 610, label: '610us REPLY DEADLOCK', kind: 'hazard' },
      { timeUs: 2400, label: 'SEND QUEUE STALLED', kind: 'deadline_miss' }
    ]
  };
}

export function generateSimulatedSnapshot(scenario = 'priority_inversion', options = {}) {
  const mitigationApplied = Boolean(options.mitigationApplied);
  const normalized = SCENARIOS[scenario] ? scenario : 'priority_inversion';

  if (normalized === 'healthy_adas') {
    return buildHealthyAdasSnapshot(true);
  }
  if (normalized === 'ipc_deadlock') {
    return buildIpcDeadlockSnapshot();
  }
  // priority_inversion or live_qconn fallback defaults to priority_inversion (most illustrative)
  const snap = buildPriorityInversionSnapshot(mitigationApplied);
  if (normalized === 'live_qconn') {
    snap.system.scenario = 'live_qconn';
  }
  return snap;
}

/**
 * Renders a snapshot into authentic QNX `pidin -F "%a %b %N %h %p %P %H %J %e"` text format.
 */
export function renderPidinText(snapshot) {
  const header = '     pid tid name               thread_name      prio eff  pol   state       blocked_on';
  const rows = snapshot.threads.map((t) => {
    const pid = String(t.pid).padStart(8);
    const tid = String(t.tid).padStart(3);
    const proc = t.process.padEnd(18).slice(0, 18);
    const tname = (t.name || '-').padEnd(16).slice(0, 16);
    const prio = String(t.priority).padStart(4);
    const eff = String(t.effectivePriority ?? t.priority).padStart(4);
    const pol = (t.policy || 'RR').padEnd(5).slice(0, 5);
    const state = (t.state || 'READY').padEnd(11).slice(0, 11);
    const blocked = t.blockedOn || '-';
    return `${pid} ${tid} ${proc} ${tname} ${prio} ${eff} ${pol} ${state} ${blocked}`;
  });
  return [header, ...rows].join('\n');
}

/**
 * Renders representative QNX `traceprinter` kernel event log lines matching the snapshot.
 */
export function renderTraceloggerEvents(snapshot) {
  const lines = [
    `# QNX Neutrino 8.0 tracelogger / traceprinter stream (${snapshot.system.hostname})`,
    `# CPU_COUNT=${snapshot.system.cpuCount} CYCLES_PER_SEC=${snapshot.system.cyclesPerSec}`
  ];

  for (const span of snapshot.timeline) {
    const cls = span.state === 'PRIO_BOOSTED'
      ? 'THCONDVAR/PRIO_INHERIT'
      : span.state === 'MUTEX_INVERSION'
        ? 'KER_CALL/SYNC_MUTEX_LOCK'
        : span.state === 'IPC_BLOCKED'
          ? 'COMM/MSG_SENDV'
          : 'THREAD/THRUNNING';
    lines.push(
      `t=${String(span.startUs).padStart(6, '0')}us CPU${span.cpu} ${cls.padEnd(24)} pid=${span.tidKey.split(':')[0]} tid=${span.tidKey.split(':')[1]} proc=${span.process} prio=${span.priority}->${span.effectivePriority} dur=${span.endUs - span.startUs}us # ${span.label}`
    );
  }
  return lines.join('\n');
}
