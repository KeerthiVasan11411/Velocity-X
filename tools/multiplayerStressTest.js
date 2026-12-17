// VX_STRESS_RUNTIME_V9

import { createRuntimeDiagnostics } from "./runtimeDiagnostics.mjs";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const vxRuntimeV9 = createRuntimeDiagnostics("STRESS_CLIENT");

let vxRuntimeV9Exported = false;

// VX_STRESS_SCHEDULER_INIT_FIX_V3
// VX_STRESS_ACCURACY_UPGRADE_V2
// VX_STRESS_POSE_PROTOCOL_FIX_V1
import { io } from "socket.io-client";
import { encodePose, decodePose } from "../src/multiplayer/poseCodec.js";

import {
    monitorEventLoopDelay,
    PerformanceObserver
} from "node:perf_hooks";

const SERVER = process.env.VX_SERVER || "http://127.0.0.1:3000";

// VX_STRESS_TRANSPORT_DIAGNOSTICS_V4

const TX_MODE =
    process.env.VX_TX_MODE === "reliable"
        ? "reliable"
        : "volatile";

let txNotWritable = 0;
let txDisconnected = 0;
let txSkipped = 0;

const PLAYER_COUNT = Math.max(
    2,
    Math.min(8, Number(process.argv[2] || 8))
);

const TEST_SECONDS = Math.max(
    10,
    Number(process.argv[3] || 30)
);

// VX_STRESS_OVERLOAD_V10

function vxParseHz(value) {
    const hz = Number(value);

    if (!Number.isInteger(hz) || hz < 1 || hz > 480) {
        throw new Error("Frequency must be an integer between 1 and 480 Hz.");
    }

    return hz;
}

const VX_TARGET_HZ = vxParseHz(
    process.env.VX_TARGET_HZ ?? "60"
);

const VX_BOT_HZ = process.env.VX_BOT_HZ
    ? process.env.VX_BOT_HZ.split(",").map(vxParseHz)
    : Array(PLAYER_COUNT).fill(VX_TARGET_HZ);

if (VX_BOT_HZ.length !== PLAYER_COUNT) {
    throw new Error("VX_BOT_HZ must contain one frequency per bot.");
}

if (VX_BOT_HZ.some(hz => hz > 60)) {
    const host = new URL(SERVER).hostname;

    if (!["localhost", "127.0.0.1", "[::1]"].includes(host)) {
        throw new Error("Overload testing is restricted to localhost.");
    }
}

const TARGET_HZ =
    VX_BOT_HZ.reduce((sum, hz) => sum + hz, 0) / PLAYER_COUNT;

console.log("[VX V10] Bot frequencies:", VX_BOT_HZ.join(", "));

const CAR = "executive-sedan";
const MAP = "chamonix";

const clients = [];

let roomCode = null;
let raceId = null;
let startAt = 0;

let totalSent = 0;
let totalReceived = 0;
let txBytes = 0;
let rxBytes = 0;
let disconnects = 0;
let protocolErrors = 0;

let running = false;
let finished = false;

const startTime = Date.now();

// VX_STRESS_PERFORMANCE_V7

const vxPerf = {
    active: false,
    started: 0,
    cpuStart: null,
    eluStart: null,
    histogram: null,
    observer: null,
    memoryTimer: null,

    gcCount: 0,
    gcTotalMs: 0,
    gcMaxMs: 0,
    gcMajor: 0,
    gcMinor: 0,
    gcEvents: [],

    deadlineMisses: 0,
    deadlineSamples: 0,
    deadlineDelayTotal: 0,
    deadlineDelayMax: 0,

    peakHeap: 0,
    peakRSS: 0,

    severeGaps: [],
    final: null
};

function vxSampleMemory() {

    const memory = process.memoryUsage();

    vxPerf.peakHeap = Math.max(
        vxPerf.peakHeap,
        memory.heapUsed
    );

    vxPerf.peakRSS = Math.max(
        vxPerf.peakRSS,
        memory.rss
    );
}

function vxRecordGC(entries) {

    for (const entry of entries) {

        if (entry.startTime < vxPerf.started) {
            continue;
        }

        vxPerf.gcCount++;
        vxPerf.gcTotalMs += entry.duration;

        vxPerf.gcMaxMs = Math.max(
            vxPerf.gcMaxMs,
            entry.duration
        );

        const kind = entry.detail?.kind;

        if (kind === 4) vxPerf.gcMajor++;
        if (kind === 1) vxPerf.gcMinor++;

        if (
            entry.duration >= 5 &&
            vxPerf.gcEvents.length < 200
        ) {

            vxPerf.gcEvents.push({
                timestamp: new Date(
                    performance.timeOrigin +
                    entry.startTime
                ).toISOString(),

                elapsedMs:
                    entry.startTime - vxPerf.started,

                durationMs: entry.duration,
                kind
            });
        }
    }
}

function vxStartPerformance() {

    if (vxPerf.active) return;
    vxPerf.active = true;

    // VX_RUNTIME_V9_START
    vxRuntimeV9.start();
    vxPerf.started = performance.now();
    vxPerf.cpuStart = process.cpuUsage();

    vxPerf.eluStart =
        performance.eventLoopUtilization();

    vxPerf.histogram =
        monitorEventLoopDelay({
            resolution: 10
        });

    vxPerf.histogram.enable();

    vxPerf.observer =
        new PerformanceObserver(list => {

            vxRecordGC(list.getEntries());
        });

    vxPerf.observer.observe({
        entryTypes: ["gc"]
    });

    vxSampleMemory();

    vxPerf.memoryTimer = setInterval(
        vxSampleMemory,
        1000
    );

    vxPerf.memoryTimer.unref();

    console.log(
        "[VX PERFORMANCE] Monitoring started"
    );
}

function vxRecordDeadline(delay, missed) {

    if (!vxPerf.active) return;

    vxPerf.deadlineSamples++;

    vxPerf.deadlineMisses += missed;

    vxPerf.deadlineDelayTotal += delay;

    vxPerf.deadlineDelayMax = Math.max(
        vxPerf.deadlineDelayMax,
        delay
    );
}

function vxRecordSevereGap(
    state,
    sender,
    interval,
    arrival,
    previous,
    decoded
) {

    if (
        !vxPerf.active ||
        vxPerf.severeGaps.length >= 200
    ) {
        return;
    }

    const peer = clients.find(
        client => client.socket.id === sender
    );

    vxPerf.severeGaps.push({
        timestamp: new Date(
            performance.timeOrigin + arrival
        ).toISOString(),

        elapsedMs: arrival - vxPerf.started,

        receiver: state.index + 1,

        sender: peer
            ? peer.index + 1
            : sender,

        gapMs: interval,

        captureGapMs:
            Number.isFinite(decoded.captured) &&
            Number.isFinite(previous.captured)
                ? decoded.captured - previous.captured
                : null,

        missingSequences: Math.max(
            0,
            decoded.seq - previous.seq - 1
        )
    });
}

function vxStopPerformance() {

    if (!vxPerf.active) return;

    const elapsed =
        performance.now() - vxPerf.started;

    const cpu =
        process.cpuUsage(vxPerf.cpuStart);

    const elu =
        performance.eventLoopUtilization(
            vxPerf.eluStart
        );

    clearInterval(vxPerf.memoryTimer);

    vxSampleMemory();

    vxPerf.histogram.disable();

    vxRecordGC(
        vxPerf.observer.takeRecords()
    );

    vxPerf.observer.disconnect();

    vxPerf.final = {
        elapsed,

        cpuPercent:
            elapsed > 0
                ? (cpu.user + cpu.system) /
                    (elapsed * 1000) * 100
                : 0,

        eluPercent:
            elu.utilization * 100,

        eventLoopMean:
            vxPerf.histogram.mean / 1e6,

        eventLoopP95:
            vxPerf.histogram.percentile(95) / 1e6,

        eventLoopP99:
            vxPerf.histogram.percentile(99) / 1e6,

        eventLoopMax:
            vxPerf.histogram.max / 1e6
    };
    // VX_RUNTIME_V9_STOP
    vxRuntimeV9.stop();

    vxPerf.active = false;
}

function vxPrintPerformance() {

    if (!vxPerf.final) return;
    // VX_RUNTIME_V9_REPORT
    vxExportRuntimeV9();

    const result = vxPerf.final;

    const ms = value =>
        Number.isFinite(value)
            ? value.toFixed(3) + " ms"
            : "N/A";

    const mb = value =>
        (value / 1048576).toFixed(2) + " MiB";

    console.log("");
    console.log("STRESS PROCESS PERFORMANCE");

    console.log(
        "CPU utilization    :",
        result.cpuPercent.toFixed(2) + "%"
    );

    console.log(
        "Event-loop usage   :",
        result.eluPercent.toFixed(2) + "%"
    );

    console.log(
        "Event-loop mean    :",
        ms(result.eventLoopMean)
    );

    console.log(
        "Event-loop P95     :",
        ms(result.eventLoopP95)
    );

    console.log(
        "Event-loop P99     :",
        ms(result.eventLoopP99)
    );

    console.log(
        "Event-loop maximum :",
        ms(result.eventLoopMax)
    );

    console.log(
        "Peak sampled heap  :",
        mb(vxPerf.peakHeap)
    );

    console.log(
        "Peak sampled RSS   :",
        mb(vxPerf.peakRSS)
    );

    console.log("");
    console.log("GARBAGE COLLECTION");

    console.log(
        "GC events          :",
        vxPerf.gcCount
    );

    console.log(
        "Minor GC events    :",
        vxPerf.gcMinor
    );

    console.log(
        "Major GC events    :",
        vxPerf.gcMajor
    );

    console.log(
        "Total GC duration  :",
        ms(vxPerf.gcTotalMs)
    );

    console.log(
        "Maximum GC duration:",
        ms(vxPerf.gcMaxMs)
    );

    console.log("");
    console.log("TRANSMISSION DEADLINES");

    console.log(
        "Deadline samples   :",
        vxPerf.deadlineSamples
    );

    console.log(
        "Missed deadlines   :",
        vxPerf.deadlineMisses
    );

    console.log(
        "Mean deadline delay:",
        vxPerf.deadlineSamples
            ? ms(
                vxPerf.deadlineDelayTotal /
                vxPerf.deadlineSamples
            )
            : "N/A"
    );

    console.log(
        "Max deadline delay :",
        ms(vxPerf.deadlineDelayMax)
    );

    console.log("");
    console.log("GC EVENTS ABOVE OR EQUAL TO 5MS");

    if (!vxPerf.gcEvents.length) {
        console.log("None recorded");
    }

    for (const event of vxPerf.gcEvents) {

        console.log(
            `${event.timestamp} | ` +
            `elapsed=${ms(event.elapsedMs)} | ` +
            `duration=${ms(event.durationMs)} | ` +
            `kind=${event.kind}`
        );
    }

    console.log("");
    console.log("SEVERE UPDATE GAPS ABOVE 100MS");

    if (!vxPerf.severeGaps.length) {
        console.log("None recorded");
    }

    for (const event of vxPerf.severeGaps) {

        console.log(
            `${event.timestamp} | ` +
            `elapsed=${ms(event.elapsedMs)} | ` +
            `BOT ${event.sender} -> BOT ${event.receiver} | ` +
            `gap=${ms(event.gapMs)} | ` +
            `captureGap=${ms(event.captureGapMs)} | ` +
            `missing=${event.missingSequences}`
        );
    }

    console.log(
        "Detailed event storage capped at 200 per category."
    );
}

// VX_STRESS_LATENCY_V5

// VX_STRESS_BOUNDED_STATS_V8

const VX_STATS_RESOLUTION_MS = 0.1;
const VX_STATS_MAX_MS = 1000;

const VX_STATS_BIN_COUNT =
    Math.round(
        VX_STATS_MAX_MS /
        VX_STATS_RESOLUTION_MS
    ) + 1;

function vxCreateStatistics() {

    return {
        bins: new Float64Array(VX_STATS_BIN_COUNT),

        count: 0,
        sum: 0,
        max: 0,

        overflow: 0,
        invalid: 0
    };
}

function vxAddSample(stats, value) {

    if (!Number.isFinite(value) || value < 0) {

        stats.invalid++;

        return;
    }

    stats.count++;
    stats.sum += value;

    stats.max = Math.max(
        stats.max,
        value
    );

    if (value > VX_STATS_MAX_MS) {

        stats.overflow++;

        return;
    }

    const index = Math.min(
        VX_STATS_BIN_COUNT - 1,

        Math.ceil(
            value / VX_STATS_RESOLUTION_MS
        )
    );

    stats.bins[index]++;
}

function vxPercentile(stats, percentile) {

    if (!stats.count) return 0;

    const rank = Math.max(
        1,

        Math.ceil(
            stats.count * percentile / 100
        )
    );

    let cumulative = 0;

    for (
        let index = 0;
        index < stats.bins.length;
        index++
    ) {

        cumulative += stats.bins[index];

        if (cumulative >= rank) {

            return Math.min(
                stats.max,

                index *
                VX_STATS_RESOLUTION_MS
            );
        }
    }

    // Conservative upper bound when the
    // requested percentile falls in overflow.

    return stats.max;
}

function vxStatistics(stats) {

    if (!stats || !stats.count) {

        return {
            count: 0,
            mean: 0,
            p50: 0,
            p95: 0,
            p99: 0,
            max: 0,
            overflow: stats?.overflow ?? 0,
            invalid: stats?.invalid ?? 0
        };
    }

    return {
        count: stats.count,

        mean: stats.sum / stats.count,

        p50: vxPercentile(stats, 50),
        p95: vxPercentile(stats, 95),
        p99: vxPercentile(stats, 99),

        max: stats.max,

        overflow: stats.overflow,
        invalid: stats.invalid
    };
}

function vxVerifyStatisticsEngine() {

    const test = vxCreateStatistics();

    const samples = [
        0,
        1,
        2,
        3,
        4,
        5,
        10,
        20,
        50,
        100
    ];

    for (const value of samples) {

        vxAddSample(test, value);
    }

    const result = vxStatistics(test);

    if (
        result.count !== 10 ||
        result.mean !== 19.5 ||
        result.p50 !== 4 ||
        result.p95 !== 100 ||
        result.p99 !== 100 ||
        result.max !== 100 ||
        result.overflow !== 0 ||
        result.invalid !== 0
    ) {

        throw new Error(
            "V8 statistics self-test failed."
        );
    }

    const overflowTest = vxCreateStatistics();

    vxAddSample(overflowTest, 0);
    vxAddSample(overflowTest, 0.04);
    vxAddSample(overflowTest, 1000);
    vxAddSample(overflowTest, 1500);
    vxAddSample(overflowTest, NaN);
    vxAddSample(overflowTest, -1);

    const overflowResult =
        vxStatistics(overflowTest);

    if (
        overflowResult.count !== 4 ||
        overflowResult.overflow !== 1 ||
        overflowResult.invalid !== 2 ||
        overflowResult.max !== 1500 ||
        overflowResult.p99 !== 1500
    ) {

        throw new Error(
            "V8 overflow self-test failed."
        );
    }

    console.log(
        "[VX STATISTICS V8] Self-test passed"
    );
}

vxVerifyStatisticsEngine();

const vxTiming = {
    latency: vxCreateStatistics(),
    intervals: vxCreateStatistics(),
    jitter: vxCreateStatistics(),

    sequenceGaps: 0,
    gaps50: 0,
    gaps100: 0,
    invalidTimestamps: 0
};
// VX_STRESS_SENDER_STATS_V10

const vxSenderStats = Array.from(
    { length: PLAYER_COUNT },
    () => ({
        deliveries: 0,
        latency: vxCreateStatistics(),
        intervals: vxCreateStatistics(),
        gaps50: 0,
        gaps100: 0,
        sequenceGaps: 0
    })
);

function vxRecordTiming(state, sender, decoded, arrival) {

    const senderState = clients.find(
        peer => peer.socket.id === sender
    );

    const senderStats = senderState
        ? vxSenderStats[senderState.index]
        : null;

    if (senderStats) {
        senderStats.deliveries++;
    }

    state.vxTiming ??= {
        latency: vxCreateStatistics(),
        peers: new Map()
    };

    if (
        Number.isFinite(decoded.captured) &&
        decoded.captured >= 0 &&
        decoded.captured <= arrival
    ) {

        const latency =
            arrival - decoded.captured;

        vxAddSample(vxTiming.latency, latency);

        vxAddSample(state.vxTiming.latency, latency);

        if (senderStats) {
            vxAddSample(senderStats.latency, latency);
        }

    } else {

        vxTiming.invalidTimestamps++;
    }

    const previous =
        state.vxTiming.peers.get(sender);

    let interval = null;

    if (
        previous &&
        previous.generation === decoded.generation
    ) {

        interval =
            arrival - previous.arrival;

        vxAddSample(vxTiming.intervals, interval);

        if (senderStats) {
            vxAddSample(senderStats.intervals, interval);

            if (interval > 50) {
                senderStats.gaps50++;
            }

            if (interval > 100) {
                senderStats.gaps100++;
            }
        }

        if (interval > 50) {
            vxTiming.gaps50++;
        }

        if (interval > 100) {
            vxTiming.gaps100++;

            vxRecordSevereGap(
                state,
                sender,
                interval,
                arrival,
                previous,
                decoded
            );
        }

        const missing = Math.max(
            0,
            decoded.seq - previous.seq - 1
        );

        vxTiming.sequenceGaps += missing;

        if (senderStats) {
            senderStats.sequenceGaps += missing;
        }

        if (
            Number.isFinite(decoded.captured) &&
            Number.isFinite(previous.captured) &&
            decoded.captured >= previous.captured
        ) {

            const captureInterval =
                decoded.captured - previous.captured;

            const jitter = Math.abs(
                interval - captureInterval
            );

            vxAddSample(vxTiming.jitter, jitter);
        }
    }

    state.vxTiming.peers.set(sender, {
        arrival,
        captured: decoded.captured,
        seq: decoded.seq,
        generation: decoded.generation
    });
}

function vxPrintTiming() {

    const latency =
        vxStatistics(vxTiming.latency);

    const intervals =
        vxStatistics(vxTiming.intervals);

    const jitter =
        vxStatistics(vxTiming.jitter);

    const ms = value =>
        value.toFixed(3) + " ms";

    const display = (stats, key) =>
        stats.count ? ms(stats[key]) : "N/A";

    console.log("");
    console.log("POSE LATENCY AND FRESHNESS");

    console.log(
        "Latency samples    :",
        latency.count
    );

    console.log(
        "Average latency    :",
        display(latency, "mean")
    );

    console.log(
        "P50 latency        :",
        display(latency, "p50")
    );

    console.log(
        "P95 latency        :",
        display(latency, "p95")
    );

    console.log(
        "P99 latency        :",
        display(latency, "p99")
    );

    console.log(
        "Maximum latency    :",
        display(latency, "max")
    );

    console.log("");
    console.log("ARRIVAL SMOOTHNESS");

    console.log(
        "Mean update gap    :",
        display(intervals, "mean")
    );

    console.log(
        "P95 update gap     :",
        display(intervals, "p95")
    );

    console.log(
        "P99 update gap     :",
        display(intervals, "p99")
    );

    console.log(
        "Maximum update gap :",
        display(intervals, "max")
    );

    console.log(
        "Average jitter     :",
        display(jitter, "mean")
    );

    console.log(
        "P95 jitter         :",
        display(jitter, "p95")
    );

    console.log(
        "P99 jitter         :",
        display(jitter, "p99")
    );

    console.log(
        "Maximum jitter     :",
        display(jitter, "max")
    );

    console.log(
        "Sequence gaps      :",
        vxTiming.sequenceGaps
    );

    console.log(
        "Gaps above 50ms    :",
        vxTiming.gaps50
    );

    console.log(
        "Gaps above 100ms   :",
        vxTiming.gaps100
    );

    console.log(
        "Invalid timestamps :",
        vxTiming.invalidTimestamps
    );

    console.log("");
    console.log("PER BOT LATENCY");

    for (const state of clients) {

        const stats = vxStatistics(
            state.vxTiming?.latency
        );

        console.log(
            `BOT ${state.index + 1}: ` +
            `samples=${stats.count} | ` +
            `avg=${display(stats, "mean")} | ` +
            `p95=${display(stats, "p95")} | ` +
            `p99=${display(stats, "p99")} | ` +
            `max=${display(stats, "max")}`
        );
    }

    console.log("");
    console.log("");
    console.log("BOUNDED STATISTICS V8");

    const vxCollectors = [

        ...vxSenderStats.flatMap(stats => [
            stats.latency,
            stats.intervals
        ]),
        vxTiming.latency,
        vxTiming.intervals,
        vxTiming.jitter,

        ...clients
            .map(state => state.vxTiming?.latency)
            .filter(Boolean)
    ];

    const vxStorageBytes = vxCollectors.reduce(
        (sum, stats) =>
            sum + stats.bins.byteLength,
        0
    );

    const vxOverflowSamples = vxCollectors.reduce(
        (sum, stats) =>
            sum + stats.overflow,
        0
    );

    const vxInvalidSamples = vxCollectors.reduce(
        (sum, stats) =>
            sum + stats.invalid,
        0
    );

    console.log(
        "Statistics engine  : Fixed histogram V8"
    );

    console.log(
        "Histogram count    :",
        vxCollectors.length
    );

    console.log(
        "Histogram bins     :",
        VX_STATS_BIN_COUNT
    );

    console.log(
        "Histogram storage  :",
        (vxStorageBytes / 1024).toFixed(2) + " KiB"
    );

    console.log(
        "Percentile resolution:",
        VX_STATS_RESOLUTION_MS + " ms"
    );

    console.log(
        "Histogram range    :",
        VX_STATS_MAX_MS + " ms"
    );

    console.log(
        "Overflow samples   :",
        vxOverflowSamples
    );

    console.log(
        "Invalid samples    :",
        vxInvalidSamples
    );

    console.log(
        "Statistics integrity:",
        vxInvalidSamples === 0
            ? "PASS"
            : "FAIL"
    );

    console.log("LATENCY ASSESSMENT");

    let result = "PASS";

    if (
        !latency.count ||
        latency.count !== totalReceived ||
        vxTiming.invalidTimestamps > 0
    ) {

        result = "FAIL";

    } else if (
        latency.p95 > 20 ||
        latency.p99 > 40 ||
        intervals.p99 > 50 ||
        vxTiming.gaps100 > 0
    ) {

        result = "WARNING";
    }

    console.log(
        "Timing assessment  :",
        result
    );
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function request(socket, event, data) {
    return new Promise((resolve, reject) => {

        const timeout = setTimeout(() => {
            reject(
                new Error(
                    `${event}: acknowledgement timeout`
                )
            );
        }, 10000);

        socket.emit(
            event,
            data,
            response => {

                clearTimeout(timeout);

                if (!response?.ok) {
                    reject(
                        new Error(
                            response?.error ||
                            `${event} failed`
                        )
                    );

                    return;
                }

                resolve(response);
            }
        );
    });
}

function waitForEvent(socket, event, timeoutMs = 15000) {

    return new Promise((resolve, reject) => {

        const timer = setTimeout(() => {

            socket.off(event, handler);

            reject(
                new Error(
                    `Timeout waiting for ${event}`
                )
            );

        }, timeoutMs);

        function handler(data) {

            clearTimeout(timer);

            socket.off(event, handler);

            resolve(data);
        }

        socket.on(event, handler);
    });
}

function createSocket(index) {

    const socket = io(
        SERVER,
        {
            transports: ["websocket"],
            reconnection: false,
            timeout: 10000,
            forceNew: true
        }
    );

    const state = {

        index,

        socket,

        generation: 0,

        seq: 0,

        sent: 0,

        received: 0,

        txBytes: 0,

        rxBytes: 0,

        timer: null,

        lastRoom: null
    };

    socket.on(
        "room:update",
        room => {
            state.lastRoom = room;
        }
    );

    socket.on(
        "race:pose:v3",
        data => {

            /*
                VX_STRESS_RX_VALIDATION_V2
            */

            const sender = data?.id;
            const packet = data?.packet;

            const validSender =
                typeof sender === "string" &&
                sender !== socket.id &&
                clients.some(
                    peer => peer.socket.id === sender
                );

            if (
                !validSender ||
                !packet ||
                (
                    !(packet instanceof ArrayBuffer) &&
                    !ArrayBuffer.isView(packet)
                )
            ) {
                protocolErrors++;

                console.error(
                    `[BOT ${index + 1}] Invalid pose envelope`
                );

                return;
            }

            const vxArrival = performance.now();
            const decoded = decodePose(packet);

            if (!decoded) {
                protocolErrors++;

                console.error(
                    `[BOT ${index + 1}] Binary pose decode failed`
                );

                return;
            }

            state.peerSequences ??= new Map();

            const previous =
                state.peerSequences.get(sender);

            if (
                previous &&
                (
                    decoded.generation < previous.generation ||
                    (
                        decoded.generation === previous.generation &&
                        decoded.seq <= previous.seq
                    )
                )
            ) {
                protocolErrors++;

                console.error(
                    `[BOT ${index + 1}] Duplicate or stale pose`
                );

                return;
            }

            vxRecordTiming(state, sender, decoded, vxArrival);

            state.peerSequences.set(
                sender,
                {
                    generation: decoded.generation,
                    seq: decoded.seq
                }
            );

            const bytes = packet.byteLength;

            state.received++;
            state.rxBytes += bytes;

            totalReceived++;
            rxBytes += bytes;
        }
    );

    socket.on(
        "disconnect",
        reason => {

            if (!finished) {

                disconnects++;

                console.log(
                    `[BOT ${index + 1}] disconnected:`,
                    reason
                );
            }
        }
    );

    socket.on(
        "connect_error",
        error => {

            protocolErrors++;

            console.log(
                `[BOT ${index + 1}] connection error:`,
                error.message
            );
        }
    );

    return state;
}

async function connectBot(state) {

    const { socket, index } = state;

    if (!socket.connected) {

        await waitForEvent(
            socket,
            "connect",
            10000
        );
    }

    console.log(
        `[BOT ${index + 1}] connected`,
        socket.id
    );
}

// VX_STRESS_WHEEL_CONTACTS_V6

const VX_CONTACT_MODE = (
    process.env.VX_CONTACT_MODE || "none"
).trim().toLowerCase();

if (!["none", "full", "mixed"].includes(VX_CONTACT_MODE)) {
    throw new Error(
        "VX_CONTACT_MODE must be none, full or mixed."
    );
}

const VX_WHEEL_OFFSETS = [
    [-0.85,  1.45],
    [ 0.85,  1.45],
    [-0.85, -1.45],
    [ 0.85, -1.45]
];

function vxGenerateContacts(x, z, angle, state) {

    if (VX_CONTACT_MODE === "none") {
        return [null, null, null, null];
    }

    const cos = Math.cos(angle);
    const sin = Math.sin(angle);

    const contacts = VX_WHEEL_OFFSETS.map(
        ([localX, localZ]) => {

            const worldX =
                x + localX * cos + localZ * sin;

            const worldZ =
                z - localX * sin + localZ * cos;

            return [
                worldX,
                0,
                worldZ,
                0,
                1,
                0
            ];
        }
    );

    if (VX_CONTACT_MODE === "full") {
        return contacts;
    }

    const phase = (
        Math.floor(state.seq / 30) +
        state.index
    ) % 5;

    return contacts.map(
        (contact, index) =>
            index < phase ? contact : null
    );
}

function vxPrintContactReport() {

    console.log("");
    console.log("CONTACT PAYLOAD");

    console.log(
        "Contact mode       :",
        VX_CONTACT_MODE
    );

    console.log(
        "Average TX payload :",
        totalSent
            ? (txBytes / totalSent).toFixed(2) + " bytes"
            : "N/A"
    );

    console.log(
        "Average RX payload :",
        totalReceived
            ? (rxBytes / totalReceived).toFixed(2) + " bytes"
            : "N/A"
    );

    console.log("");
}

function makePose(state) {

    const t =
        (Date.now() - startTime) /
        1000;

    const angle =
        t * 0.7 +
        state.index *
        0.65;

    const radius =
        35 +
        state.index * 4;

    const x =
        Math.cos(angle) *
        radius;

    const z =
        Math.sin(angle) *
        radius;

    const speed =
        radius * 0.7;

    const vx =
        -Math.sin(angle) *
        speed;

    const vz =
        Math.cos(angle) *
        speed;

    /*
        Wheel-contact workload is controlled by
        VX_CONTACT_MODE.

        none  = 108-byte base packet
        full  = 204-byte maximum packet
        mixed = variable-size packets
    */

    return {

        seq: ++state.seq,

        generation:
            state.generation,

        captured: performance.now(),

        p: [
            x,
            1.5,
            z
        ],

        q: [
            0,
            Math.sin(angle / 2),
            0,
            Math.cos(angle / 2)
        ],

        v: [
            vx,
            0,
            vz
        ],

        size: [
            2.0,
            1.4,
            4.6
        ],

        steer:
            Math.sin(t * 0.5) *
            0.25,

        spin: [
            speed / 0.34,
            speed / 0.34,
            speed / 0.34,
            speed / 0.34
        ],

        flags: [true, false, false],

        headlights: false,

        contacts: vxGenerateContacts(
            x,
            z,
            angle,
            state
        )
    };
}

function beginPoseTraffic(state) {

    /*
        VX_STRESS_DEADLINE_SCHEDULER_V2

        Maintain a stable transmission deadline.
        Never replay missed historical frames.
    */

    let nextDeadline = performance.now();

    function schedule() {

        if (finished) {
            return;
        }

        const delay = Math.max(
            1,
            Math.ceil(
                nextDeadline - performance.now()
            )
        );

        state.timer = setTimeout(tick, delay);
    }

    function tick() {

        if (finished) {
            return;
        }

        if (!running) {

            nextDeadline = performance.now();

            state.timer = setTimeout(tick, 1);

            return;
        }

        const now = performance.now();

        if (now < nextDeadline) {
            schedule();
            return;
        }

        /*
            Skip missed deadlines without sending
            multiple packets in a catch-up burst.
        */

        const missed = Math.max(
            0,
            Math.floor(
                (now - nextDeadline) / (1000 / VX_BOT_HZ[state.index])
            )
        );

        vxRecordDeadline(
            now - nextDeadline,
            missed
        );

        nextDeadline +=
            (missed + 1) * (1000 / VX_BOT_HZ[state.index]);

        try {

            const pose = makePose(state);

            const packet = encodePose(pose);

            const bytes = packet.byteLength;

            const transport =
                state.socket.io.engine?.transport;

            if (!state.socket.connected) {

                txDisconnected++;
                txSkipped++;

                schedule();
                return;
            }

            if (transport?.writable === false) {

                txNotWritable++;

                if (TX_MODE === "volatile") {

                    txSkipped++;

                    schedule();
                    return;
                }
            }

            const emitter =
                TX_MODE === "reliable"
                    ? state.socket
                    : state.socket.volatile;

            emitter.emit(
                "race:pose:v3",
                {
                    id: raceId,
                    packet
                }
            );

            state.sent++;
            state.txBytes += bytes;

            totalSent++;
            txBytes += bytes;

        } catch (error) {

            protocolErrors++;

            console.error(
                `[BOT ${state.index + 1}] pose error:`,
                error.stack || error.message
            );
        }

        schedule();
    }

    schedule();
}

async function stopEverything() {

    vxStopPerformance();

    running = false;
    finished = true;

    for (const state of clients) {

        if (state.timer) {
            clearTimeout(state.timer);
        }
    }

    await sleep(300);

    for (const state of clients) {

        state.socket.disconnect();
    }
}

function mb(bytes) {
    return (
        bytes /
        1024 /
        1024
    ).toFixed(2);
}

function kbps(bytes, seconds) {
    return (
        bytes /
        1024 /
        seconds
    ).toFixed(2);
}

function vxPrintOverloadV10(actualSeconds) {

    const overload = VX_BOT_HZ.some(hz => hz > 90);

    console.log("");
    console.log("CONTROLLED OVERLOAD V10");

    console.log(
        "Mode               :",
        overload ? "OVERLOAD" : "BASELINE"
    );

    console.log(
        "Configured rates   :",
        VX_BOT_HZ.join(", ") + " Hz"
    );

    console.log("");
    console.log("PER-SENDER PERFORMANCE");

    const rows = [];

    for (const state of clients) {

        const stats = vxSenderStats[state.index];
        const target = VX_BOT_HZ[state.index];

        const actual = state.sent / actualSeconds;

        const opportunities =
            state.sent * (PLAYER_COUNT - 1);

        const relay = opportunities
            ? stats.deliveries / opportunities * 100
            : 0;

        const latency = vxStatistics(stats.latency);
        const intervals = vxStatistics(stats.intervals);

        const efficiency = actual / target * 100;

        const role =
            target > 90 ? "OVERLOAD" :
            target === 60 ? "NORMAL" : "CUSTOM";

        const row = {
            bot: state.index + 1,
            role,
            targetHz: target,
            actualHz: actual,
            sendEfficiency: efficiency,
            sent: state.sent,
            deliveries: stats.deliveries,
            opportunities,
            rawRelayPercent: relay,
            latency,
            intervals,
            gaps50: stats.gaps50,
            gaps100: stats.gaps100,
            sequenceGaps: stats.sequenceGaps
        };

        rows.push(row);

        console.log(
            `BOT ${row.bot} [${role}] | ` +
            `target=${target}Hz | ` +
            `actual=${actual.toFixed(2)}Hz | ` +
            `send=${efficiency.toFixed(2)}% | ` +
            `relay=${relay.toFixed(2)}%`
        );

        console.log(
            `  sent=${state.sent} | ` +
            `delivered=${stats.deliveries}/${opportunities} | ` +
            `sequenceGaps=${stats.sequenceGaps}`
        );

        console.log(
            `  avg=${latency.count ? latency.mean.toFixed(3) : "N/A"}ms | ` +
            `p95=${latency.count ? latency.p95.toFixed(3) : "N/A"}ms | ` +
            `p99=${latency.count ? latency.p99.toFixed(3) : "N/A"}ms | ` +
            `gaps100=${stats.gaps100}`
        );
    }

    const deliveries = rows.reduce(
        (sum, row) => sum + row.deliveries,
        0
    );

    const opportunities = rows.reduce(
        (sum, row) => sum + row.opportunities,
        0
    );

    const integrity =
        deliveries === totalReceived &&
        rows.every(row =>
            row.deliveries <= row.opportunities &&
            row.latency.count === row.deliveries
        );

    console.log("");
    console.log("V10 DELIVERY ACCOUNTING");

    console.log("Expected opportunities:", opportunities);
    console.log("Observed deliveries   :", deliveries);
    console.log("Missing deliveries    :", opportunities - deliveries);

    console.log(
        "Sender accounting     :",
        integrity ? "PASS" : "FAIL"
    );

    console.log(
        "Server reconciliation : PENDING server counters"
    );

    if (overload) {
        console.log(
            "NOTE: Raw relay efficiency includes intentional rate limiting."
        );
    }

    const normal = rows.filter(
        row => row.role === "NORMAL"
    );

    console.log("");
    console.log("NORMAL PLAYER ASSESSMENT");

    if (!normal.length) {
        console.log("Result: N/A - no 60Hz players");
    } else {

        const passed = normal.every(row =>
            row.actualHz >= 57 &&
            row.rawRelayPercent >= 99 &&
            row.latency.count > 0 &&
            row.latency.p95 <= 20 &&
            row.latency.p99 <= 40 &&
            row.gaps100 === 0
        );

        console.log("Normal players:", normal.length);

        console.log(
            "Result:",
            passed ? "PASS" : "WARNING"
        );
    }

    try {

        const directory = join(
            process.cwd(),
            "tools",
            "reports"
        );

        mkdirSync(directory, { recursive: true });

        const filename = join(
            directory,
            `overload-v10-${new Date().toISOString().replace(/[:.]/g, "-")}-${process.pid}.json`
        );

        writeFileSync(
            filename,
            JSON.stringify({
                version: "V10",
                timestamp: new Date().toISOString(),
                durationSeconds: actualSeconds,
                mode: overload ? "OVERLOAD" : "BASELINE",
                playerCount: PLAYER_COUNT,
                configuredRates: VX_BOT_HZ,
                totalSent,
                totalReceived,
                opportunities,
                deliveries,
                missingDeliveries: opportunities - deliveries,
                senderAccountingPassed: integrity,
                protocolErrors,
                disconnects,
                txSkipped,
                txNotWritable,
                txDisconnected,
                bots: rows
            }, null, 2)
        );

        console.log("V10 report export     : PASS");
        console.log("Report file           :", filename);

    } catch (error) {

        console.error(
            "V10 report export: FAIL",
            error.message
        );
    }
}

function printReport(actualSeconds) {

    vxPrintOverloadV10(actualSeconds);

    const expectedSent =
        PLAYER_COUNT *
        TARGET_HZ *
        actualSeconds;

    const sendEfficiency =
        expectedSent > 0
            ? totalSent /
              expectedSent *
              100
            : 0;

    const expectedRelays =
        totalSent *
        (PLAYER_COUNT - 1);

    const relayEfficiency =
        expectedRelays > 0
            ? totalReceived /
              expectedRelays *
              100
            : 0;

    const actualHz =
        totalSent /
        PLAYER_COUNT /
        actualSeconds;

    console.log("");
    console.log(
        "=========================================="
    );
    console.log(
        " VELOCITYX MULTIPLAYER STRESS TEST"
    );
    console.log(
        "=========================================="
    );

    console.log(
        "Server             :",
        SERVER
    );

    console.log(
        "Players            :",
        PLAYER_COUNT
    );

    console.log(
        "Duration           :",
        actualSeconds.toFixed(2),
        "s"
    );

    console.log(
        "Target rate        :",
        TARGET_HZ,
        "Hz"
    );

    console.log("");
    console.log(
        "POSE TRAFFIC"
    );

    console.log(
        "Sent               :",
        totalSent
    );

    console.log(
        "Received           :",
        totalReceived
    );

    console.log(
        "TX                 :",
        mb(txBytes),
        "MB"
    );

    console.log(
        "RX                 :",
        mb(rxBytes),
        "MB"
    );

    console.log(
        "TX rate            :",
        kbps(
            txBytes,
            actualSeconds
        ),
        "KB/s"
    );

    console.log(
        "RX rate            :",
        kbps(
            rxBytes,
            actualSeconds
        ),
        "KB/s"
    );

    console.log(
        "Average send rate  :",
        actualHz.toFixed(2),
        "Hz/player"
    );

    console.log(
        "Send efficiency    :",
        sendEfficiency.toFixed(1),
        "%"
    );

    console.log(
        "Relay efficiency   :",
        relayEfficiency.toFixed(1),
        "%"
    );

    console.log("");
    vxPrintContactReport();

    vxPrintTiming();

    vxPrintPerformance();

    console.log("");

    console.log("TRANSPORT DIAGNOSTICS");

    console.log("TX mode            :", TX_MODE);
    console.log("Transport busy     :", txNotWritable);
    console.log("Disconnected ticks :", txDisconnected);
    console.log("Skipped attempts   :", txSkipped);

    console.log("");

    console.log(
        "STABILITY"
    );

    console.log(
        "Disconnects        :",
        disconnects
    );

    console.log(
        "Protocol errors    :",
        protocolErrors
    );

    console.log("");
    console.log(
        "PER BOT"
    );

    for (const state of clients) {

        console.log(
            `BOT ${state.index + 1}: ` +
            `sent=${state.sent} ` +
            `received=${state.received} ` +
            `TX=${mb(state.txBytes)}MB ` +
            `RX=${mb(state.rxBytes)}MB`
        );
    }

    console.log("");

    let result =
        "PASS";

    if (
        disconnects > 0 ||
        protocolErrors > 0
    ) {
        result =
            "FAIL";
    } else if (
        actualHz < 52 ||
        relayEfficiency < 90
    ) {
        result =
            "WARNING";
    }

    console.log(
        "RESULT"
    );

    console.log(
        `${PLAYER_COUNT} PLAYER TEST      :`,
        result
    );

    console.log(
        "=========================================="
    );
}

async function main() {

    console.log("");
    console.log(
        "VelocityX multiplayer stress test"
    );

    console.log(
        `Server: ${SERVER}`
    );

    console.log(
        `Players: ${PLAYER_COUNT}`
    );

    console.log(
        `Duration: ${TEST_SECONDS}s`
    );

    console.log("");

    /*
        Connect all simulated players.
    */

    for (
        let i = 0;
        i < PLAYER_COUNT;
        i++
    ) {

        const state =
            createSocket(i);

        clients.push(state);

        await connectBot(state);
    }

    /*
        Host creates the room.
    */

    const host =
        clients[0];

    const created =
        await request(
            host.socket,
            "room:create",
            {
                callSign:
                    "STRESS01",

                car:
                    CAR,

                laps:
                    3,

                weather:
                    "day",

                map:
                    MAP
            }
        );

    roomCode =
        created.room.code;

    console.log("");
    console.log(
        "Room created:",
        roomCode
    );

    /*
        Remaining bots join.
    */

    for (
        let i = 1;
        i < clients.length;
        i++
    ) {

        const state =
            clients[i];

        await request(
            state.socket,
            "room:join",
            {
                callSign:
                    `STRESS${String(
                        i + 1
                    ).padStart(2, "0")}`,

                car:
                    CAR,

                code:
                    roomCode,

                map:
                    MAP
            }
        );

        console.log(
            `[BOT ${i + 1}] joined room`
        );
    }

    /*
        Everybody becomes ready.
    */

    for (
        const state of clients
    ) {

        await request(
            state.socket,
            "room:ready",
            {
                ready: true
            }
        );
    }

    console.log(
        "All bots READY"
    );

    /*
        Install race preparation listeners before
        requesting race:start so no bot can miss
        race:prepare.
    */

    const prepared =
        clients.map(
            state =>
                new Promise(
                    (resolve, reject) => {

                        const timeout =
                            setTimeout(
                                () => reject(
                                    new Error(
                                        `BOT ${state.index + 1} missed race:prepare`
                                    )
                                ),
                                15000
                            );

                        state.socket.once(
                            "race:prepare",
                            async data => {

                                clearTimeout(
                                    timeout
                                );

                                try {

                                    if (!raceId) {
                                        raceId =
                                            data.id;
                                    }

                                    console.log(
                                        `[BOT ${state.index + 1}] race prepared`
                                    );

                                    /*
                                        Real clients load their map and car here.
                                        Stress bots immediately report loaded.
                                    */

                                    /*
                                        VX_STRESS_RACE_LOADED_FIX_V1

                                        race:loaded is fire-and-forget.
                                        The server broadcasts race:go
                                        after all players are loaded.
                                    */

                                    state.socket.emit(
                                        "race:loaded",
                                        {
                                            id: data.id,
                                            car: CAR
                                        }
                                    );

                                    resolve(
                                        data
                                    );

                                } catch (error) {

                                    reject(
                                        error
                                    );
                                }
                            }
                        );
                    }
                )
        );

    /*
        Listen for race:go before starting.
    */

    const goPromises =
        clients.map(
            state =>
                waitForEvent(
                    state.socket,
                    "race:go",
                    30000
                )
        );

    console.log(
        "Starting race..."
    );
    /*
        VX_STRESS_RACE_START_FIX_V2

        race:start has a special protocol:
        socket.emit("race:start", ack)

        Unlike the generic request() calls, there is
        no data argument before the acknowledgement.
    */
    await new Promise((resolve, reject) => {

        const timeout = setTimeout(
            () => reject(
                new Error(
                    "race:start acknowledgement timeout"
                )
            ),
            10000
        );

        host.socket.emit(
            "race:start",
            response => {

                clearTimeout(timeout);

                if (!response?.ok) {

                    reject(
                        new Error(
                            response?.error ||
                            "race:start failed"
                        )
                    );

                    return;
                }

                resolve(response);
            }
        );
    });

    await Promise.all(
        prepared
    );

    console.log(
        "All bots reported LOADED"
    );

    const goPackets =
        await Promise.all(
            goPromises
        );

    startAt =
        goPackets[0]?.startAt ??
        Date.now();

    console.log(
        "race:go received"
    );

    console.log(
        "Server startAt:",
        startAt
    );

    /*
        Wait for authoritative start time.
    */

    const waitMs =
        Math.max(
            0,
            startAt -
            Date.now()
        );

    console.log(
        `Waiting ${waitMs}ms for grid start...`
    );

    await sleep(
        waitMs + 100
    );

    console.log("");
    console.log(
        "STRESS TRAFFIC STARTED"
    );

    console.log(
        `${PLAYER_COUNT} players @ ${TARGET_HZ} Hz`
    );

    for (
        const state of clients
    ) {
        beginPoseTraffic(
            state
        );
    }

    vxStartPerformance();

    running = true;

    const testStarted =
        performance.now();

    /*
        Progress display.
    */

    const progressTimer =
        setInterval(
            () => {

                const elapsed =
                    (
                        performance.now() -
                        testStarted
                    ) /
                    1000;

                const hz =
                    elapsed > 0
                        ? totalSent /
                          PLAYER_COUNT /
                          elapsed
                        : 0;

                process.stdout.write(
                    `\r${elapsed.toFixed(1)}s / ` +
                    `${TEST_SECONDS}s | ` +
                    `sent ${totalSent} | ` +
                    `received ${totalReceived} | ` +
                    `${hz.toFixed(1)} Hz/player`
                );

            },
            1000
        );

    await sleep(
        TEST_SECONDS *
        1000
    );

    clearInterval(
        progressTimer
    );

    const actualSeconds =
        (
            performance.now() -
            testStarted
        ) /
        1000;

    console.log("");

    await stopEverything();

    printReport(
        actualSeconds
    );
}

main().catch(
    async error => {

        console.error("");
        console.error(
            "STRESS TEST FAILED"
        );

        console.error(
            error
        );

        protocolErrors++;

        await stopEverything();

        process.exitCode = 1;
    }
);



function vxExportRuntimeV9() {

    if (vxRuntimeV9Exported) return;

    const report = vxRuntimeV9.report();

    console.log("");
    console.log("RUNTIME STALL DIAGNOSTICS V9");

    console.log(
        "Total stalls       :",
        report.totalStalls
    );

    console.log(
        "Minor stalls       :",
        report.minorStalls
    );

    console.log(
        "Severe stalls      :",
        report.severeStalls
    );

    console.log(
        "Critical stalls    :",
        report.criticalStalls
    );

    console.log(
        "Maximum stall      :",
        report.maximumStall.toFixed(3) + " ms"
    );

    console.log(
        "Memory samples     :",
        report.memorySamples
    );

    console.log(
        "Retained stalls    :",
        report.retainedStalls
    );

    console.log(
        "Omitted stalls     :",
        report.omittedStalls
    );

    console.log(
        "GC events retained :",
        report.gcEvents.length
    );

    const folder = join(
        process.cwd(),
        "tools",
        "reports"
    );

    const timestamp = new Date()
        .toISOString()
        .replace(/[:.]/g, "-");

    const filename = join(
        folder,
        `runtime-client-${timestamp}-${process.pid}.json`
    );

    try {

        mkdirSync(folder, {
            recursive: true
        });

        writeFileSync(
            filename,
            JSON.stringify(report, null, 2),
            "utf8"
        );

        vxRuntimeV9Exported = true;

        console.log(
            "Diagnostic export  : PASS"
        );

        console.log(
            "Report file        :",
            filename
        );

    } catch (error) {

        console.error(
            "[VX RUNTIME V9] Export failed:",
            error.message
        );
    }
}
