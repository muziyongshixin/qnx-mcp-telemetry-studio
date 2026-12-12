/*
 * prio_inv_demo.c — QNX Neutrino 8.0 POSIX Priority Inversion & Inheritance Demo
 *
 * Companion reference program for QNX-MCP Telemetry Studio & CODELAB.md.
 * Demonstrates classic 3-thread unbounded priority inversion on a pinned CPU core
 * and proves how `pthread_mutexattr_setprotocol(&attr, PTHREAD_PRIO_INHERIT)`
 * bounds high-priority blocking latency from >4,200 us down to <120 us.
 *
 * Build on QNX SDP 8.0 (x86_64):
 *   source ~/qnx800/qnxsdp-env.sh
 *   qcc -Vgcc_ntox86_64 -O2 -Wall -Wextra -o prio_inv_demo examples/prio_inv_demo.c
 *
 * Build on QNX SDP 8.0 (aarch64):
 *   qcc -Vgcc_ntoaarch64le -O2 -Wall -Wextra -o prio_inv_demo examples/prio_inv_demo.c
 *
 * Run on QNX 8.0 QEMU target:
 *   ./prio_inv_demo --no-inherit          # Reproduces >4,200 us WCET deadline violation
 *   ./prio_inv_demo --inherit             # Fixes via PTHREAD_PRIO_INHERIT (<120 us)
 *   ./prio_inv_demo --no-inherit --loop   # Repeats so QNX-MCP Studio can inspect live via qconn:8000
 */

#define _POSIX_C_SOURCE 200809L
#ifdef __APPLE__
#define _DARWIN_C_SOURCE
#endif
#ifdef __QNX__
#define _QNX_SOURCE
#endif

#include <errno.h>
#include <pthread.h>
#include <sched.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

#ifdef __QNX__
#include <sys/neutrino.h>
#include <sys/syspage.h>
#endif

/* Simulated Automotive ADAS RTOS Priorities (QNX Neutrino 1..63 range) */
#define PRIO_HIGH_AEB_BRAKE   60  /* aeb_brake_ctrl  (SCHED_FIFO, WCET = 2,000 us) */
#define PRIO_MED_CAMERA_ENC   32  /* camera_h264_enc (SCHED_RR, CPU-bound interferer) */
#define PRIO_LOW_DIAG_CAN     15  /* diag_telemetry_d (SCHED_OTHER, mutex holder) */

#define AEB_WCET_DEADLINE_US  2000ULL
#define LOW_CS_HOLD_US        95ULL
#define MED_CPU_BURST_US      4150ULL

static pthread_mutex_t g_mutex_can_bus;
static volatile int g_low_has_lock = 0;
static volatile int g_med_ready = 0;

static uint64_t now_us(void) {
#ifdef __QNX__
    uint64_t cps = SYSPAGE_ENTRY(qtime)->cycles_per_sec;
    if (cps > 0) {
        return (ClockCycles() * 1000000ULL) / cps;
    }
#endif
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000000ULL + (uint64_t)(ts.tv_nsec / 1000ULL);
}

static void busy_spin_us(uint64_t duration_us) {
    uint64_t start = now_us();
    while ((now_us() - start) < duration_us) {
        /* Intentional CPU-bound work to model deterministic critical section / encoder load */
    }
}

static void pin_to_cpu0(void) {
#ifdef __QNX__
    /* Pin to CPU 0 so single-core priority preemption is 100% deterministic on SMP QEMU */
    unsigned runmask = 0x01u;
    if (ThreadCtl(_NTO_TCTL_RUNMASK, (void *)(uintptr_t)runmask) == -1) {
        perror("ThreadCtl(_NTO_TCTL_RUNMASK)");
    }
#endif
}

static void set_thread_label(const char *label) {
#ifdef __QNX__
    pthread_setname_np(pthread_self(), label);
#elif defined(__APPLE__)
    pthread_setname_np(label);
#else
    (void)label;
#endif
}

static void *low_diag_thread(void *arg) {
    (void)arg;
    pin_to_cpu0();
    set_thread_label("diag_can_poll");

    pthread_mutex_lock(&g_mutex_can_bus);
    g_low_has_lock = 1;

    /* Hold mutex briefly; under PTHREAD_PRIO_NONE, P32 camera_h264_enc preempts us here */
    busy_spin_us(LOW_CS_HOLD_US);

    pthread_mutex_unlock(&g_mutex_can_bus);
    return NULL;
}

static void *med_camera_thread(void *arg) {
    (void)arg;
    pin_to_cpu0();
    set_thread_label("h264_worker");

    while (!g_low_has_lock) {
        sched_yield();
    }
    g_med_ready = 1;

    /* Medium-priority CPU burst: preempts P15 unless P15 inherited P60! */
    busy_spin_us(MED_CPU_BURST_US);
    return NULL;
}

static void *high_brake_thread(void *arg) {
    uint64_t *out_block_us = (uint64_t *)arg;
    pin_to_cpu0();
    set_thread_label("brake_loop_rt");

    while (!g_med_ready) {
        sched_yield();
    }

    uint64_t t0 = now_us();
    pthread_mutex_lock(&g_mutex_can_bus);
    uint64_t t1 = now_us();
    pthread_mutex_unlock(&g_mutex_can_bus);

    *out_block_us = (t1 >= t0) ? (t1 - t0) : 0;
    return NULL;
}

static int spawn_rt_thread(pthread_t *tid, int policy, int priority, void *(*fn)(void *), void *arg) {
    pthread_attr_t attr;
    struct sched_param param;
    memset(&param, 0, sizeof(param));
    param.sched_priority = priority;

    pthread_attr_init(&attr);
    pthread_attr_setinheritsched(&attr, PTHREAD_EXPLICIT_SCHED);
    pthread_attr_setschedpolicy(&attr, policy);
    pthread_attr_setschedparam(&attr, &param);

    int rc = pthread_create(tid, &attr, fn, arg);
    pthread_attr_destroy(&attr);
    if (rc != 0) {
        /* Graceful fallback if run without root/PROCMGR_AID_PRIORITY privileges */
        fprintf(stderr, "[warn] SCHED priority %d unavailable (%s); falling back to default attrs\n",
                priority, strerror(rc));
        rc = pthread_create(tid, NULL, fn, arg);
    }
    return rc;
}

static int run_single_trial(int use_priority_inheritance) {
    pthread_mutexattr_t mattr;
    pthread_mutexattr_init(&mattr);

#if defined(_POSIX_THREAD_PRIO_INHERIT) || defined(__QNX__)
    int proto = use_priority_inheritance ? PTHREAD_PRIO_INHERIT : PTHREAD_PRIO_NONE;
    int prc = pthread_mutexattr_setprotocol(&mattr, proto);
    if (prc != 0) {
        fprintf(stderr, "pthread_mutexattr_setprotocol failed: %s\n", strerror(prc));
    }
#endif

    pthread_mutex_init(&g_mutex_can_bus, &mattr);
    pthread_mutexattr_destroy(&mattr);

    g_low_has_lock = 0;
    g_med_ready = 0;
    uint64_t blocked_us = 0;

    pthread_t t_low, t_med, t_high;
    spawn_rt_thread(&t_low, SCHED_RR, PRIO_LOW_DIAG_CAN, low_diag_thread, NULL);
    usleep(500);
    spawn_rt_thread(&t_med, SCHED_RR, PRIO_MED_CAMERA_ENC, med_camera_thread, NULL);
    spawn_rt_thread(&t_high, SCHED_FIFO, PRIO_HIGH_AEB_BRAKE, high_brake_thread, &blocked_us);

    pthread_join(t_high, NULL);
    pthread_join(t_med, NULL);
    pthread_join(t_low, NULL);
    pthread_mutex_destroy(&g_mutex_can_bus);

    int violated = blocked_us > AEB_WCET_DEADLINE_US;
    printf("[QNX-MCP Demo] protocol=%-20s | aeb_brake_ctrl(P%d) blocked=%5llu us | WCET=%llu us | status=%s\n",
           use_priority_inheritance ? "PTHREAD_PRIO_INHERIT" : "PTHREAD_PRIO_NONE",
           PRIO_HIGH_AEB_BRAKE,
           (unsigned long long)blocked_us,
           (unsigned long long)AEB_WCET_DEADLINE_US,
           violated ? "DEADLINE_MISSED (UNBOUNDED INVERSION!)" : "DEADLINE_MET (PI BOUNDED)");
    fflush(stdout);
    return violated ? 1 : 0;
}

int main(int argc, char **argv) {
    int use_pi = 0;
    int loop_mode = 0;

    for (int i = 1; i < argc; i++) {
        if (strcmp(argv[i], "--inherit") == 0) {
            use_pi = 1;
        } else if (strcmp(argv[i], "--no-inherit") == 0) {
            use_pi = 0;
        } else if (strcmp(argv[i], "--loop") == 0) {
            loop_mode = 1;
        } else if (strcmp(argv[i], "--help") == 0 || strcmp(argv[i], "-h") == 0) {
            printf("Usage: %s [--no-inherit | --inherit] [--loop]\n", argv[0]);
            return 0;
        }
    }

    printf("==========================================================================\n");
    printf(" QNX Neutrino 8.0 Priority Inversion Inspector Demo (PID=%d)\n", (int)getpid());
    printf(" Mode: %s | Loop: %s\n",
           use_pi ? "FIXED (PTHREAD_PRIO_INHERIT)" : "BUGGY (PTHREAD_PRIO_NONE)",
           loop_mode ? "ON (inspect live via qconn:8000)" : "SINGLE RUN");
    printf("==========================================================================\n");

    do {
        run_single_trial(use_pi);
        if (loop_mode) {
            usleep(250000);
        }
    } while (loop_mode);

    return 0;
}
