// VX_RUNTIME_DIAGNOSTICS_V9

import {
    performance,
    PerformanceObserver
} from "node:perf_hooks";

export function createRuntimeDiagnostics(label) {

    const HEARTBEAT_MS = 20;
    const SAMPLE_MS = 1000;
    const MAX_HISTORY = 3600;
    const MAX_EVENTS = 500;

    let active = false;
    let started = 0;
    let heartbeatTimer;
    let sampleTimer;
    let observer;

    let lastHeartbeat;
    let previousCPU;
    let previousSample;
    let previousELU;

    let totalStalls = 0;
    let minorStalls = 0;
    let severeStalls = 0;
    let criticalStalls = 0;
    let maximumStall = 0;

    const history = [];
    const stalls = [];
    const gcEvents = [];

    function boundedPush(array, value, limit) {

        if (array.length >= limit) {
            array.shift();
        }

        array.push(value);
    }

    function timestamp(time = performance.now()) {

        return new Date(
            performance.timeOrigin + time
        ).toISOString();
    }

    function heartbeat() {

        const now = performance.now();

        const delay = Math.max(
            0,
            now - lastHeartbeat - HEARTBEAT_MS
        );

        const previous = lastHeartbeat;

        lastHeartbeat = now;

        if (delay < 50) return;

        totalStalls++;

        maximumStall = Math.max(
            maximumStall,
            delay
        );

        let severity = "MINOR";

        if (delay >= 500) {
            severity = "CRITICAL";
            criticalStalls++;
        } else if (delay >= 100) {
            severity = "SEVERE";
            severeStalls++;
        } else {
            minorStalls++;
        }

        boundedPush(stalls, {
            timestamp: timestamp(now),
            elapsedMs: now - started,
            windowStartMs: previous,
            windowEndMs: now,
            delayMs: delay,
            severity
        }, MAX_EVENTS);
    }

    function sample() {

        const now = performance.now();
        const elapsed = now - previousSample;

        const currentCPU = process.cpuUsage();

        const cpuDelta =
            currentCPU.user - previousCPU.user +
            currentCPU.system - previousCPU.system;

        const elu =
            performance.eventLoopUtilization(
                previousELU
            );

        const memory = process.memoryUsage();

        boundedPush(history, {

            timestamp: timestamp(now),

            elapsedMs: now - started,

            cpuPercent: elapsed > 0
                ? cpuDelta / (elapsed * 1000) * 100
                : 0,

            eventLoopUtilization:
                elu.utilization * 100,

            heapUsedMiB:
                memory.heapUsed / 1048576,

            heapTotalMiB:
                memory.heapTotal / 1048576,

            rssMiB:
                memory.rss / 1048576,

            externalMiB:
                memory.external / 1048576,

            arrayBuffersMiB:
                memory.arrayBuffers / 1048576

        }, MAX_HISTORY);

        previousCPU = currentCPU;
        previousSample = now;

        previousELU =
            performance.eventLoopUtilization();
    }

    function recordGC(entries) {

        for (const entry of entries) {

            if (entry.startTime < started) {
                continue;
            }

            if (entry.duration < 5) {
                continue;
            }

            boundedPush(gcEvents, {

                timestamp: timestamp(entry.startTime),

                startMs: entry.startTime,

                endMs:
                    entry.startTime + entry.duration,

                durationMs: entry.duration,

                kind: entry.detail?.kind

            }, MAX_EVENTS);
        }
    }

    function start() {

        if (active) return;

        active = true;
        started = performance.now();

        lastHeartbeat = started;
        previousSample = started;
        previousCPU = process.cpuUsage();

        previousELU =
            performance.eventLoopUtilization();

        observer = new PerformanceObserver(
            list => recordGC(list.getEntries())
        );

        observer.observe({
            entryTypes: ["gc"]
        });

        heartbeatTimer = setInterval(
            heartbeat,
            HEARTBEAT_MS
        );

        sampleTimer = setInterval(
            sample,
            SAMPLE_MS
        );

        heartbeatTimer.unref();
        sampleTimer.unref();
    }

    function stop() {

        if (!active) return;

        clearInterval(heartbeatTimer);
        clearInterval(sampleTimer);

        heartbeat();
        sample();

        recordGC(observer.takeRecords());
        observer.disconnect();

        active = false;
    }

    function report() {

        const correlatedStalls = stalls.map(stall => {

            const overlappingGC = gcEvents.filter(gc =>

                gc.startMs <= stall.windowEndMs &&

                gc.endMs >= stall.windowStartMs
            );

            return {
                ...stall,
                overlappingGC
            };
        });

        return {

            version: "V9",
            label,
            pid: process.pid,

            heartbeatIntervalMs: HEARTBEAT_MS,
            sampleIntervalMs: SAMPLE_MS,

            totalStalls,
            minorStalls,
            severeStalls,
            criticalStalls,
            maximumStall,

            retainedStalls: stalls.length,

            omittedStalls:
                totalStalls - stalls.length,

            memorySamples: history.length,

            history,
            stalls: correlatedStalls,
            gcEvents
        };
    }

    return {
        start,
        stop,
        report
    };
}