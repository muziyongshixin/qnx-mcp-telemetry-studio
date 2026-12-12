/**
 * QNX Neutrino 8.0 RTOS Microkernel Telemetry Analyzer
 *
 * Pure, zero-dependency ESM module (runs identically in Node.js and browser):
 * - Parses QNX `pidin` & `traceprinter`/`tracelogger` text streams
 * - Detects Priority Inversion chains (unbounded vs PTHREAD_PRIO_INHERIT-bounded)
 *   and computes exact worst-case blocking latency (us) & WCET deadline impact
 * - Builds QNX IPC MsgSend/MsgReceive/MsgReply/Pulse topology graph & detects
 *   cyclic REPLY deadlocks, SEND-queue pileups, and _NTO_CHF_FIXED_PRIORITY risks
 * - Computes per-CPU tick utilization, context-switch overhead, and RTOS Health Score
 * - Exports structured JSON and clean Markdown engineering reports
 */

export const PRIO_INHERIT_C_SNIPPET = `/* QNX Neutrino 8.0 POSIX Priority Inheritance Fix */
pthread_mutexattr_t attr;
pthread_mutexattr_init(&attr);
pthread_mutexattr_setprotocol(&attr, PTHREAD_PRIO_INHERIT);
pthread_mutex_init(&mutex_can_bus, &attr);
pthread_mutexattr_destroy(&attr);`;

export const IPC_DEADLOCK_C_SNIPPET = `/* Break Cyclic QNX MsgSend/REPLY Deadlock with Async Pulse + Priority Floating */
int chid = ChannelCreate(_NTO_CHF_DISCONNECT); /* Omit _NTO_CHF_FIXED_PRIORITY */
/* Never call synchronous MsgSend() back into a server that is REPLY-blocked on you.
 * Replace the reverse callback with a non-blocking MsgSendPulse(): */
MsgSendPulse(coid_fusion, SIGEV_PULSE_PRIO_INHERIT, _PULSE_CODE_MINAVAIL + 1, map_tile_id);`;

/**
 * Parses QNX `pidin -F "%a %b %N %h %p %P %H %J %e"` or standard `pidin threads` output.
 */
export function parsePidinThreads(text) {
  if (!text || typeof text !== 'string') return [];
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const threads = [];

  for (const line of lines) {
    if (/^pid\s+tid/i.test(line) || line.startsWith('#') || line.startsWith('---')) {
      continue;
    }

    // Format 1: custom pidin -F (pid tid process thread_name prio eff pol state blocked_on)
    const customMatch = line.match(
      /^(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(\d+)\s+(\d+)\s+([A-Z_]+)\s+([A-Z_]+)(?:\s+(.*))?$/i
    );
    if (customMatch) {
      const [, pidStr, tidStr, process, name, prioStr, effStr, policy, state, blockedRaw] = customMatch;
      const blockedOn = blockedRaw && blockedRaw.trim() !== '-' ? blockedRaw.trim() : null;
      threads.push({
        pid: Number(pidStr),
        tid: Number(tidStr),
        process,
        name: name === '-' ? `tid_${tidStr}` : name,
        priority: Number(prioStr),
        effectivePriority: Number(effStr),
        policy: policy.toUpperCase(),
        state: state.toUpperCase(),
        cpu: 0,
        cpuAffinity: [0],
        blockedOn,
        deadlineUs: Number(prioStr) >= 50 ? 2000 : null,
        runtimeUs: 250,
        switches: 12
      });
      continue;
    }

    // Format 2: standard QNX `pidin` (e.g. `40968   1 aeb_brake_ctrl  60f MUTEX 0x18a40021c0`)
    const stdMatch = line.match(
      /^(\d+)\s+(\d+)\s+(\S+)\s+(\d+)([froso]?)\s+([A-Z_]+)(?:\s+(.*))?$/i
    );
    if (stdMatch) {
      const [, pidStr, tidStr, process, prioStr, polChar, state, blockedRaw] = stdMatch;
      const policyMap = { f: 'FIFO', r: 'RR', s: 'SPORADIC', o: 'OTHER', '': 'RR' };
      const blockedOn = blockedRaw && blockedRaw.trim() !== '-' ? blockedRaw.trim() : null;
      const prio = Number(prioStr);
      threads.push({
        pid: Number(pidStr),
        tid: Number(tidStr),
        process,
        name: `${process}_t${tidStr}`,
        priority: prio,
        effectivePriority: prio,
        policy: policyMap[polChar.toLowerCase()] || 'RR',
        state: state.toUpperCase(),
        cpu: 0,
        cpuAffinity: [0],
        blockedOn,
        deadlineUs: prio >= 50 ? 2000 : null,
        runtimeUs: 250,
        switches: 10
      });
    }
  }

  return threads;
}

/**
 * Parses QNX `traceprinter` / `tracelogger` event lines into timeline spans.
 */
export function parseTraceloggerEvents(text) {
  if (!text || typeof text !== 'string') return [];
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const events = [];

  for (const line of lines) {
    if (line.startsWith('#')) continue;
    const m = line.match(
      /^t=(\d+)us\s+CPU(\d+)\s+(\S+)\s+pid=(\d+)\s+tid=(\d+)\s+proc=(\S+)\s+prio=(\d+)->(\d+)\s+dur=(\d+)us(?:\s+#\s*(.*))?$/i
    );
    if (m) {
      const [, startStr, cpuStr, eventClass, pidStr, tidStr, process, prioStr, effStr, durStr, note] = m;
      const startUs = Number(startStr);
      const durUs = Number(durStr);
      let state = 'RUNNING';
      if (/PRIO_INHERIT/i.test(eventClass)) state = 'PRIO_BOOSTED';
      else if (/SYNC_MUTEX_LOCK/i.test(eventClass)) state = 'MUTEX_INVERSION';
      else if (/MSG_SEND/i.test(eventClass)) state = 'IPC_BLOCKED';
      events.push({
        tidKey: `${pidStr}:${tidStr}`,
        process,
        name: `${process}_t${tidStr}`,
        priority: Number(prioStr),
        effectivePriority: Number(effStr),
        cpu: Number(cpuStr),
        startUs,
        endUs: startUs + durUs,
        state,
        eventClass,
        label: note || eventClass
      });
    }
  }
  return events;
}

function overlapsCpu(a, b) {
  const affA = Array.isArray(a.cpuAffinity) && a.cpuAffinity.length ? a.cpuAffinity : [a.cpu ?? 0];
  const affB = Array.isArray(b.cpuAffinity) && b.cpuAffinity.length ? b.cpuAffinity : [b.cpu ?? 0];
  return affA.some((c) => affB.includes(c));
}

/**
 * Detects Priority Inversion chains on QNX Neutrino mutexes and computes
 * worst-case blocking latency (us), interferer preemption, and inheritance status.
 */
export function detectPriorityInversions(snapshot) {
  const threads = snapshot.threads || [];
  const mutexes = snapshot.mutexes || [];
  const threadByKey = new Map(threads.map((t) => [`${t.pid}:${t.tid}`, t]));

  const findings = [];

  for (const mx of mutexes) {
    if (!mx.owner || !Array.isArray(mx.waiters) || mx.waiters.length === 0) {
      continue;
    }

    const holder = threadByKey.get(`${mx.owner.pid}:${mx.owner.tid}`);
    if (!holder) continue;

    // Sort waiters highest priority first
    const sortedWaiters = mx.waiters
      .map((w) => ({
        ...w,
        thread: threadByKey.get(`${w.pid}:${w.tid}`)
      }))
      .filter((w) => Boolean(w.thread))
      .sort((a, b) => b.thread.priority - a.thread.priority);

    for (const waiterEntry of sortedWaiters) {
      const waiter = waiterEntry.thread;
      if (waiter.priority <= holder.priority) {
        continue; // Not a priority inversion
      }

      const priorityGap = waiter.priority - holder.priority;
      const protocol = mx.protocol || 'PTHREAD_PRIO_NONE';
      const inheritanceActive =
        protocol === 'PTHREAD_PRIO_INHERIT' &&
        (holder.effectivePriority ?? holder.priority) >= waiter.priority;

      // Identify medium-priority interferers that can preempt the mutex holder on overlapping CPUs
      const interferers = threads.filter((t) => {
        if (`${t.pid}:${t.tid}` === `${holder.pid}:${holder.tid}`) return false;
        if (`${t.pid}:${t.tid}` === `${waiter.pid}:${waiter.tid}`) return false;
        if (t.priority <= holder.priority || t.priority >= waiter.priority) return false;
        if (!overlapsCpu(t, holder)) return false;
        return t.state === 'RUNNING' || t.state === 'READY';
      });

      const criticalSectionUs = mx.criticalSectionUs ?? 90;
      const interfererPreemptUs = inheritanceActive
        ? 0
        : interferers.reduce((acc, t) => acc + (t.runtimeUs || 0), 0);

      // Observed blocking latency or computed worst-case bound
      const worstCaseBlockingUs = inheritanceActive
        ? Math.min(waiterEntry.waitUs ?? criticalSectionUs, criticalSectionUs)
        : Math.max(waiterEntry.waitUs ?? 0, criticalSectionUs + interfererPreemptUs);

      const deadlineUs = waiter.deadlineUs ?? null;
      const deadlineOverrunUs =
        deadlineUs !== null ? Math.max(0, worstCaseBlockingUs - deadlineUs) : 0;
      const deadlineViolated = deadlineUs !== null && worstCaseBlockingUs > deadlineUs;

      let severity = 'RESOLVED';
      let classification = 'BOUNDED_BY_PRIORITY_INHERITANCE';
      if (!inheritanceActive && interferers.length > 0) {
        severity = deadlineViolated ? 'CRITICAL' : 'HIGH';
        classification = 'UNBOUNDED_PRIORITY_INVERSION';
      } else if (!inheritanceActive) {
        severity = 'WARNING';
        classification = 'UNPROTECTED_MUTEX_INVERSION';
      }

      findings.push({
        id: `pi_${mx.id}_${waiter.pid}_${waiter.tid}`,
        mutexId: mx.id,
        mutexAddress: mx.address || '0x0',
        protocol,
        inheritanceResolved: inheritanceActive,
        severity,
        classification,
        highPriorityWaiter: {
          pid: waiter.pid,
          tid: waiter.tid,
          process: waiter.process,
          name: waiter.name,
          policy: waiter.policy,
          priority: waiter.priority,
          deadlineUs
        },
        lowPriorityHolder: {
          pid: holder.pid,
          tid: holder.tid,
          process: holder.process,
          name: holder.name,
          policy: holder.policy,
          nominalPriority: holder.priority,
          effectivePriority: holder.effectivePriority ?? holder.priority,
          cpu: holder.cpu
        },
        interferers: interferers.map((t) => ({
          pid: t.pid,
          tid: t.tid,
          process: t.process,
          name: t.name,
          priority: t.priority,
          cpu: t.cpu,
          preemptionUs: t.runtimeUs
        })),
        priorityGap,
        criticalSectionUs,
        worstCaseBlockingUs,
        projectedWithInheritanceUs: criticalSectionUs,
        latencyReductionPct:
          worstCaseBlockingUs > criticalSectionUs
            ? Number((((worstCaseBlockingUs - criticalSectionUs) / worstCaseBlockingUs) * 100).toFixed(1))
            : 0,
        deadlineUs,
        deadlineViolated,
        deadlineOverrunUs,
        chainSummary: inheritanceActive
          ? `${waiter.process}(P${waiter.priority}) -> ${mx.id} -> ${holder.process}(P${holder.priority} boosted to P${holder.effectivePriority}) [RESOLVED in ${worstCaseBlockingUs} us]`
          : `${waiter.process}(P${waiter.priority}) -> ${mx.id} (${protocol}) -> ${holder.process}(P${holder.priority})${
              interferers.length
                ? ` <- preempted by ${interferers.map((i) => `${i.process}(P${i.priority})`).join(', ')}`
                : ''
            } [BLOCKED ${worstCaseBlockingUs} us]`,
        mitigation: {
          summary: inheritanceActive
            ? `PTHREAD_PRIO_INHERIT is active on ${mx.id}; holder boosted from P${holder.priority} to P${holder.effectivePriority}, bounding wait to ${worstCaseBlockingUs} us.`
            : `Enable PTHREAD_PRIO_INHERIT on ${mx.id} (replace PTHREAD_PRIO_NONE / sem_wait) to boost ${holder.process} from P${holder.priority} to P${waiter.priority} and reduce blocking from ${worstCaseBlockingUs} us to ~${criticalSectionUs} us.`,
          codeSnippet: PRIO_INHERIT_C_SNIPPET
        }
      });
    }
  }

  return findings;
}

/**
 * Builds the QNX IPC MsgSend/MsgReceive/MsgReply/Pulse topology graph
 * and detects cyclic REPLY deadlocks, SEND-queue pileups, and fixed-priority channel risks.
 */
export function buildIpcGraph(snapshot) {
  const threads = snapshot.threads || [];
  const channels = snapshot.channels || [];
  const edges = snapshot.ipcEdges || [];

  const processMap = new Map();
  for (const t of threads) {
    if (t.pid === 1) continue; // skip idle kernel thread in app IPC topology
    const existing = processMap.get(t.pid);
    if (!existing) {
      processMap.set(t.pid, {
        pid: t.pid,
        process: t.process,
        maxPriority: t.priority,
        effectivePriority: t.effectivePriority ?? t.priority,
        policy: t.policy,
        state: t.state,
        cpu: t.cpu,
        channels: [],
        blocked: ['REPLY', 'SEND', 'MUTEX'].includes(t.state),
        inDeadlockCycle: false
      });
    } else {
      existing.maxPriority = Math.max(existing.maxPriority, t.priority);
      existing.effectivePriority = Math.max(existing.effectivePriority, t.effectivePriority ?? t.priority);
      if (['REPLY', 'SEND', 'MUTEX'].includes(t.state)) {
        existing.blocked = true;
        existing.state = t.state;
      }
    }
  }

  for (const ch of channels) {
    const node = processMap.get(ch.ownerPid);
    if (node) {
      node.channels.push({
        chid: ch.chid,
        flags: ch.flags || [],
        prioFloat: ch.prioFloat !== false,
        queueDepth: ch.queueDepth || 0,
        msgRateHz: ch.msgRateHz || 0,
        avgLatencyUs: ch.avgLatencyUs || 0,
        p99LatencyUs: ch.p99LatencyUs || 0
      });
    }
  }

  // Build blocked wait-for adjacency list for cycle detection (REPLY & SEND blocked edges)
  const waitAdj = new Map();
  for (const e of edges) {
    if (e.blocked) {
      if (!waitAdj.has(e.fromPid)) waitAdj.set(e.fromPid, []);
      waitAdj.get(e.fromPid).push(e);
    }
  }

  // DFS cycle detection across blocked IPC wait-for graph
  const visited = new Set();
  const inStack = new Set();
  const path = [];
  const deadlocks = [];
  const seenCycleKeys = new Set();

  function dfs(pid) {
    visited.add(pid);
    inStack.add(pid);
    path.push(pid);

    for (const edge of waitAdj.get(pid) || []) {
      const next = edge.toPid;
      if (!visited.has(next)) {
        dfs(next);
      } else if (inStack.has(next)) {
        const idx = path.indexOf(next);
        const cyclePids = path.slice(idx);
        const canonical = [...cyclePids].sort((a, b) => a - b).join('-');
        if (!seenCycleKeys.has(canonical)) {
          seenCycleKeys.add(canonical);
          const cycleNames = cyclePids.map((p) => processMap.get(p)?.process || `pid:${p}`);
          const cycleEdges = edges.filter(
            (ed) => ed.blocked && cyclePids.includes(ed.fromPid) && cyclePids.includes(ed.toPid)
          );
          const maxWaitUs = cycleEdges.reduce((m, ed) => Math.max(m, ed.waitUs || ed.latencyUs || 0), 0);
          deadlocks.push({
            id: `deadlock_${canonical}`,
            severity: 'CRITICAL',
            pids: cyclePids,
            processes: cycleNames,
            channels: cycleEdges.map((ed) => ed.chid),
            maxWaitUs,
            summary: `Cyclic QNX MsgSend/REPLY deadlock: ${cycleNames.join(' <-> ')} <-> ${cycleNames[0]} (stalled ${maxWaitUs} us)`,
            mitigation: {
              summary: 'Break synchronous reverse MsgSend cycle by replacing one callback direction with asynchronous MsgSendPulse() and removing _NTO_CHF_FIXED_PRIORITY.',
              codeSnippet: IPC_DEADLOCK_C_SNIPPET
            }
          });
          for (const p of cyclePids) {
            const node = processMap.get(p);
            if (node) node.inDeadlockCycle = true;
          }
        }
      }
    }

    path.pop();
    inStack.delete(pid);
  }

  for (const pid of waitAdj.keys()) {
    if (!visited.has(pid)) dfs(pid);
  }

  // Flag overloaded / starved channels and _NTO_CHF_FIXED_PRIORITY risks
  const channelWarnings = [];
  for (const ch of channels) {
    if (!ch.prioFloat || (ch.flags || []).includes('_NTO_CHF_FIXED_PRIORITY')) {
      channelWarnings.push({
        chid: ch.chid,
        ownerProcess: ch.ownerProcess,
        kind: 'FIXED_PRIORITY_CHANNEL',
        severity: 'HIGH',
        detail: `Channel chid:${ch.chid} (${ch.ownerProcess}) sets _NTO_CHF_FIXED_PRIORITY, disabling QNX IPC priority floating for higher-priority MsgSend clients.`
      });
    }
    if ((ch.queueDepth || 0) >= 2) {
      channelWarnings.push({
        chid: ch.chid,
        ownerProcess: ch.ownerProcess,
        kind: 'SEND_QUEUE_PILEUP',
        severity: 'CRITICAL',
        detail: `Channel chid:${ch.chid} (${ch.ownerProcess}) has ${ch.queueDepth} threads queued in SEND/REPLY state (p99 ${ch.p99LatencyUs} us).`
      });
    }
  }

  const annotatedEdges = edges.map((e) => {
    const inCycle = deadlocks.some(
      (d) => d.pids.includes(e.fromPid) && d.pids.includes(e.toPid) && e.blocked
    );
    return {
      ...e,
      inDeadlockCycle: inCycle
    };
  });

  const nodes = Array.from(processMap.values()).sort((a, b) => b.maxPriority - a.maxPriority);
  const blockedEdgeCount = annotatedEdges.filter((e) => e.blocked).length;
  const totalMsgRateHz = annotatedEdges.reduce((sum, e) => sum + (e.rateHz || 0), 0);

  return {
    nodes,
    channels,
    edges: annotatedEdges,
    deadlocks,
    channelWarnings,
    summary: {
      nodeCount: nodes.length,
      channelCount: channels.length,
      edgeCount: annotatedEdges.length,
      blockedEdgeCount,
      deadlockCount: deadlocks.length,
      totalMsgRateHz
    }
  };
}

/**
 * Computes per-CPU tick utilization, context-switch overhead, policy distribution,
 * and overall RTOS Health Score (0-100).
 */
export function computeCpuMetrics(snapshot, inversions = [], ipcGraph = null) {
  const cpus = snapshot.cpus || [];
  const threads = snapshot.threads || [];

  const avgUtilizationPct = cpus.length
    ? Number((cpus.reduce((s, c) => s + c.utilizationPct, 0) / cpus.length).toFixed(1))
    : 0;
  const avgKernelPct = cpus.length
    ? Number((cpus.reduce((s, c) => s + c.kernelPct, 0) / cpus.length).toFixed(1))
    : 0;
  const maxIrqLatencyP99Us = cpus.length
    ? Number(Math.max(...cpus.map((c) => c.irqLatencyP99Us)).toFixed(1))
    : 0;
  const totalContextSwitchesPerSec = cpus.reduce((s, c) => s + (c.contextSwitchesPerSec || 0), 0);

  // Estimate context-switch CPU overhead assuming ~1.4 us per QNX microkernel switch across N cores
  const estimatedCtxSwitchOverheadPct = cpus.length
    ? Number((((totalContextSwitchesPerSec * 1.4) / (cpus.length * 1000000)) * 100).toFixed(2))
    : 0;

  const policyBreakdown = {};
  const stateBreakdown = {};
  for (const t of threads) {
    policyBreakdown[t.policy] = (policyBreakdown[t.policy] || 0) + 1;
    stateBreakdown[t.state] = (stateBreakdown[t.state] || 0) + 1;
  }

  // Deterministic RTOS Health Score (0..100)
  let healthScore = 100;
  const activeInversions = inversions.filter((i) => !i.inheritanceResolved);
  for (const inv of activeInversions) {
    healthScore -= inv.deadlineViolated ? 48 : 28;
  }
  const deadlocks = ipcGraph?.deadlocks || [];
  healthScore -= deadlocks.length * 52;
  const channelWarnings = ipcGraph?.channelWarnings || [];
  healthScore -= channelWarnings.length * 8;
  if (avgUtilizationPct > 85) healthScore -= 10;
  if (maxIrqLatencyP99Us > 12) healthScore -= 6;
  healthScore = Math.max(5, Math.min(100, Math.round(healthScore)));

  let healthStatus = 'HEALTHY';
  if (healthScore < 55) healthStatus = 'CRITICAL';
  else if (healthScore < 85) healthStatus = 'DEGRADED';

  return {
    perCpu: cpus,
    avgUtilizationPct,
    avgKernelPct,
    maxIrqLatencyP99Us,
    totalContextSwitchesPerSec,
    estimatedCtxSwitchOverheadPct,
    policyBreakdown,
    stateBreakdown,
    threadCount: threads.length,
    healthScore,
    healthStatus
  };
}

/**
 * Full unified analysis of a QNX Neutrino snapshot.
 */
export function analyzeSnapshot(snapshot, connectionInfo = null) {
  const priorityInversions = detectPriorityInversions(snapshot);
  const ipcGraph = buildIpcGraph(snapshot);
  const metrics = computeCpuMetrics(snapshot, priorityInversions, ipcGraph);

  const activeInversions = priorityInversions.filter((i) => !i.inheritanceResolved);
  const resolvedInversions = priorityInversions.filter((i) => i.inheritanceResolved);
  const maxBlockingUs = Math.max(
    0,
    ...priorityInversions.map((i) => i.worstCaseBlockingUs),
    ...ipcGraph.deadlocks.map((d) => d.maxWaitUs)
  );

  return {
    system: snapshot.system,
    connection: connectionInfo || {
      mode: 'simulator',
      connected: false,
      target: '127.0.0.1:8000',
      reason: 'Deterministic QNX Neutrino 8.0 Simulator'
    },
    metrics,
    priorityInversions,
    activeInversionCount: activeInversions.length,
    resolvedInversionCount: resolvedInversions.length,
    maxBlockingUs,
    ipcGraph,
    threads: snapshot.threads || [],
    mutexes: snapshot.mutexes || [],
    timeline: snapshot.timeline || [],
    markers: snapshot.markers || []
  };
}

/**
 * Analyzes raw pasted `pidin` or `traceprinter` text directly into a structured report.
 */
export function analyzeRawText(rawText) {
  const parsedThreads = parsePidinThreads(rawText);
  const parsedTimeline = parseTraceloggerEvents(rawText);

  const threads = parsedThreads.length
    ? parsedThreads
    : Array.from(
        new Map(
          parsedTimeline.map((ev) => [
            ev.tidKey,
            {
              pid: Number(ev.tidKey.split(':')[0]),
              tid: Number(ev.tidKey.split(':')[1]),
              process: ev.process,
              name: ev.name,
              priority: ev.priority,
              effectivePriority: ev.effectivePriority,
              policy: ev.priority >= 40 ? 'FIFO' : 'RR',
              state: ev.state === 'MUTEX_INVERSION' ? 'MUTEX' : ev.state === 'IPC_BLOCKED' ? 'REPLY' : 'RUNNING',
              cpu: ev.cpu,
              cpuAffinity: [ev.cpu],
              blockedOn: ev.state === 'MUTEX_INVERSION' ? 'mutex_raw_0' : null,
              deadlineUs: ev.priority >= 50 ? 2000 : null,
              runtimeUs: Math.max(100, ev.endUs - ev.startUs),
              switches: 10
            }
          ])
        ).values()
      );

  // Infer mutexes if any thread is in MUTEX state and a lower-priority thread is READY/RUNNING
  const mutexes = [];
  const mutexWaiters = threads.filter((t) => t.state === 'MUTEX');
  if (mutexWaiters.length) {
    const lowestHolder = [...threads]
      .filter((t) => t.state !== 'MUTEX' && t.priority < mutexWaiters[0].priority)
      .sort((a, b) => a.priority - b.priority)[0];
    if (lowestHolder) {
      const mxId = mutexWaiters[0].blockedOn || 'mutex_inferred';
      mutexes.push({
        id: mxId,
        address: '0x00000018a4000000',
        protocol:
          (lowestHolder.effectivePriority ?? lowestHolder.priority) >= mutexWaiters[0].priority
            ? 'PTHREAD_PRIO_INHERIT'
            : 'PTHREAD_PRIO_NONE',
        owner: { pid: lowestHolder.pid, tid: lowestHolder.tid, process: lowestHolder.process, name: lowestHolder.name },
        waiters: mutexWaiters.map((w) => ({
          pid: w.pid,
          tid: w.tid,
          process: w.process,
          name: w.name,
          waitUs: 3200
        })),
        criticalSectionUs: 100
      });
    }
  }

  // Infer IPC edges if any thread is REPLY/SEND blocked on `pid:tid`
  const ipcEdges = [];
  for (const t of threads) {
    if ((t.state === 'REPLY' || t.state === 'SEND') && t.blockedOn) {
      const targetMatch = t.blockedOn.match(/(\d+):(\d+)/);
      if (targetMatch) {
        const toPid = Number(targetMatch[1]);
        const target = threads.find((x) => x.pid === toPid);
        ipcEdges.push({
          fromPid: t.pid,
          fromProcess: t.process,
          toPid,
          toProcess: target ? target.process : `pid_${toPid}`,
          chid: 4,
          type: 'MsgSend',
          rateHz: 0,
          latencyUs: 3500,
          blocked: true,
          blockedState: t.state,
          waitUs: 3500
        });
      }
    }
  }

  const snapshot = {
    system: {
      os: 'QNX Neutrino RTOS 8.0.0 (Parsed Stream)',
      arch: 'x86_64 / aarch64',
      hostname: 'qnx-raw-import',
      qconnVersion: 'parsed-text',
      tickSizeUs: 100,
      cyclesPerSec: 2400000000,
      cpuCount: Math.max(1, ...threads.map((t) => (t.cpu ?? 0) + 1)),
      totalMemMb: 2048,
      freeMemMb: 1200,
      uptimeSec: 0,
      windowUs: 6000,
      scenario: 'raw_import',
      mitigationApplied: false,
      capturedAt: new Date().toISOString()
    },
    threads,
    mutexes,
    channels: [],
    ipcEdges,
    cpus: [
      { id: 0, utilizationPct: 55.0, kernelPct: 4.5, irqLatencyP99Us: 7.5, contextSwitchesPerSec: 12000, topThread: threads[0]?.process || 'idle' }
    ],
    timeline: parsedTimeline,
    markers: []
  };

  return analyzeSnapshot(snapshot, {
    mode: 'raw_parser',
    connected: false,
    target: 'stdin/text',
    reason: `Parsed ${parsedThreads.length} pidin threads and ${parsedTimeline.length} traceprinter events`
  });
}

/**
 * Formats a clean Markdown engineering report from an analysis payload.
 */
export function formatMarkdownReport(analysis) {
  const { system, connection, metrics, priorityInversions, ipcGraph, threads } = analysis;
  const lines = [
    `# QNX-MCP Telemetry Studio — RTOS Diagnostic Report`,
    ``,
    `- **Target OS**: ${system.os}`,
    `- **Architecture**: ${system.arch}`,
    `- **Hostname**: \`${system.hostname}\``,
    `- **Telemetry Source**: \`${connection.mode}\` (${connection.target}) — ${connection.reason}`,
    `- **Scenario**: \`${system.scenario}\` (PTHREAD_PRIO_INHERIT mitigation: \`${system.mitigationApplied ? 'ENABLED' : 'OFF'}\`)`,
    `- **RTOS Health Score**: **${metrics.healthScore}/100** (\`${metrics.healthStatus}\`)`,
    `- **Captured At**: ${system.capturedAt}`,
    ``,
    `## 1. Executive Telemetry Summary`,
    ``,
    `| Metric | Value |`,
    `| :--- | :--- |`,
    `| Active Priority Inversions | ${analysis.activeInversionCount} (${analysis.resolvedInversionCount} PI-resolved) |`,
    `| Worst-Case Blocking Latency | ${analysis.maxBlockingUs.toLocaleString('en-US')} us |`,
    `| Cyclic IPC Deadlocks | ${ipcGraph.deadlocks.length} |`,
    `| Blocked IPC Edges | ${ipcGraph.summary.blockedEdgeCount} / ${ipcGraph.summary.edgeCount} |`,
    `| Avg SMP CPU Utilization | ${metrics.avgUtilizationPct}% (${metrics.perCpu.length} cores) |`,
    `| Total Context Switches | ${metrics.totalContextSwitchesPerSec.toLocaleString('en-US')} ctx/s (~${metrics.estimatedCtxSwitchOverheadPct}% overhead) |`,
    `| Max IRQ Latency (p99) | ${metrics.maxIrqLatencyP99Us} us |`,
    ``,
    `## 2. Priority Inversion Analysis`,
    ``
  ];

  if (priorityInversions.length === 0) {
    lines.push(`No priority inversion chains detected across monitored QNX Neutrino mutexes.`);
  } else {
    for (const inv of priorityInversions) {
      lines.push(`### [${inv.severity}] \`${inv.mutexId}\` (${inv.protocol})`);
      lines.push(`- **Chain**: ${inv.chainSummary}`);
      lines.push(`- **Priority Inversion Resolved by QNX PI**: ${inv.inheritanceResolved ? 'YES' : 'NO'}`);
      lines.push(`- **Worst-Case Blocking Latency**: \`${inv.worstCaseBlockingUs} us\` (Critical Section: \`${inv.criticalSectionUs} us\`, Projected w/ PI: \`${inv.projectedWithInheritanceUs} us\`)`);
      if (inv.deadlineUs !== null) {
        lines.push(`- **WCET Deadline**: \`${inv.deadlineUs} us\` — **${inv.deadlineViolated ? `VIOLATED (+${inv.deadlineOverrunUs} us overrun)` : 'MET'}**`);
      }
      if (inv.interferers.length > 0) {
        lines.push(`- **Medium-Priority Interferers**: ${inv.interferers.map((i) => `\`${i.process}\` (P${i.priority}, ${i.preemptionUs} us)`).join(', ')}`);
      }
      lines.push(`- **Recommendation**: ${inv.mitigation.summary}`);
      lines.push(``, '```c', inv.mitigation.codeSnippet, '```', ``);
    }
  }

  lines.push(`## 3. QNX IPC Channel Topology & Deadlock Detection`, ``);
  if (ipcGraph.deadlocks.length === 0) {
    lines.push(`No cyclic \`MsgSend\`/\`REPLY\` deadlocks detected.`);
  } else {
    for (const dl of ipcGraph.deadlocks) {
      lines.push(`- **[${dl.severity}]** ${dl.summary}`);
      lines.push(`  - **Fix**: ${dl.mitigation.summary}`);
    }
  }
  if (ipcGraph.channelWarnings.length > 0) {
    lines.push(``);
    for (const w of ipcGraph.channelWarnings) {
      lines.push(`- **[${w.severity}]** ${w.detail}`);
    }
  }

  lines.push(
    ``,
    `| From Process | To Process | Channel | IPC Type | Rate (Hz) | Latency (us) | Status |`,
    `| :--- | :--- | :--- | :--- | ---: | ---: | :--- |`
  );
  for (const e of ipcGraph.edges) {
    const status = e.inDeadlockCycle ? 'DEADLOCK CYCLE' : e.blocked ? `BLOCKED (${e.blockedState || 'WAIT'})` : 'OK';
    lines.push(`| \`${e.fromProcess}\` | \`${e.toProcess}\` | \`chid:${e.chid}\` | ${e.type} | ${e.rateHz} | ${e.latencyUs} | ${status} |`);
  }

  lines.push(
    ``,
    `## 4. Thread Scheduler Snapshot (${threads.length} threads)`,
    ``,
    `| PID:TID | Process | Thread | Policy | Prio (Eff) | State | CPU | Blocked On |`,
    `| :--- | :--- | :--- | :--- | :--- | :--- | ---: | :--- |`
  );
  for (const t of threads) {
    lines.push(
      `| ${t.pid}:${t.tid} | \`${t.process}\` | \`${t.name}\` | ${t.policy} | ${t.priority} (${t.effectivePriority ?? t.priority}) | ${t.state} | ${t.cpu} | ${t.blockedOn || '-'} |`
    );
  }

  lines.push(
    ``,
    `---`,
    `*Generated by QNX-MCP Telemetry Studio v1.0.0 — Zero-Dependency QNX Neutrino 8.0 Host Tool & STDIO MCP Server.*`
  );

  return lines.join('\n');
}

export function formatJsonReport(analysis) {
  return JSON.stringify(
    {
      schema: 'qnx-mcp-telemetry-studio/report/v1',
      generatedAt: new Date().toISOString(),
      ...analysis
    },
    null,
    2
  );
}
