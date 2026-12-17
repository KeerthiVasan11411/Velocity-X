// VX_SYNCHRONIZATION_BENCHMARK_V12102B

import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";

import {
    receiveSnapshot,
    sampleSnapshot,
    reconcilePose
} from "../src/multiplayer/networkSync.js";

import {
    encodePose,
    decodePose
} from "../src/multiplayer/poseCodec.js";

const DURATION = 20000;
const WARMUP = 2000;
const FRAME_MS = 1000 / 60;
const SNAPSHOT_MS = 1000 / 60;
const PEERS = 7;

const profiles = [
    { name: "NORMAL", rtt: 0, jitter: 0, loss: 0 },
    { name: "EXCELLENT", rtt: 20, jitter: 5, loss: 0 },
    { name: "GOOD", rtt: 50, jitter: 10, loss: 0.01 },
    { name: "AVERAGE", rtt: 100, jitter: 20, loss: 0.02 },
    { name: "POOR", rtt: 200, jitter: 50, loss: 0.05 },
    { name: "EXTREME", rtt: 300, jitter: 100, loss: 0.10 }
];

const scenarios = [
    "STATIONARY",
    "STRAIGHT",
    "ACCELERATION",
    "BRAKING",
    "CORNERING",
    "ELEVATION",
    "HIGH_SPEED",
    "SUDDEN_STOP",
    "INTERRUPTION",
    "RESPAWN"
];

function randomGenerator(seed) {

    let state = seed >>> 0;

    return () => {

        state = (
            Math.imul(1664525, state) +
            1013904223
        ) >>> 0;

        return state / 4294967296;
    };
}

function distance(a, b) {

    return Math.hypot(
        ...a.map((x, i) => x - b[i])
    );
}

function angleError(a, b) {

    const dot = Math.abs(
        a.reduce(
            (sum, x, i) => sum + x * b[i],
            0
        )
    );

    const norm = Math.hypot(...a) *
                 Math.hypot(...b);

    return 2 * Math.acos(
        Math.max(
            0,
            Math.min(1, dot / Math.max(norm, 1e-12))
        )
    ) * 180 / Math.PI;
}

function stats(values) {

    const a = values
        .filter(Number.isFinite)
        .sort((x, y) => x - y);

    if (!a.length) {

        return {
            count: 0,
            min: null,
            mean: null,
            p50: null,
            p95: null,
            p99: null,
            max: null
        };
    }

    const percentile = q =>
        a[Math.max(
            0,
            Math.ceil(a.length * q) - 1
        )];

    return {
        count: a.length,
        min: a[0],
        mean: a.reduce((x, y) => x + y, 0) / a.length,
        p50: percentile(0.50),
        p95: percentile(0.95),
        p99: percentile(0.99),
        max: a.at(-1)
    };
}

function trajectory(name, ms, peerId) {

    const t = Math.max(0, ms / 1000);

    let x = 0;
    let y = 1;
    let z = 0;

    let vx = 0;
    let vy = 0;
    let vz = 0;

    let yaw = 0;
    let pitch = 0;
    let generation = 0;

    let accelerating = false;
    let braking = false;

    switch (name) {

        case "STATIONARY":
            break;

        case "STRAIGHT":
        case "INTERRUPTION":

            x = 25 * t;
            vx = 25;
            break;

        case "ACCELERATION": {

            const a = 3;
            const cap = 12;
            const u = Math.min(t, cap);

            x = 0.5 * a * u * u +
                Math.max(0, t - cap) * a * cap;

            vx = a * u;

            accelerating = t < cap;
            break;
        }

        case "BRAKING": {

            const u = Math.min(
                Math.max(t - 5, 0),
                5
            );

            x = 40 * Math.min(t, 5) +
                40 * u - 4 * u * u;

            vx = Math.max(0, 40 - 8 * u);

            braking = t >= 5 && t < 10;
            break;
        }

        case "CORNERING": {

            const radius = 50;
            const speed = 25;
            const theta = speed * t / radius;

            x = radius * Math.sin(theta);
            z = radius * (1 - Math.cos(theta));

            vx = speed * Math.cos(theta);
            vz = speed * Math.sin(theta);

            yaw = Math.PI / 2 - theta;
            break;
        }

        case "ELEVATION":

            x = 25 * t;
            y = 1 + 3 * Math.sin(t * 0.8);

            vx = 25;
            vy = 2.4 * Math.cos(t * 0.8);

            pitch = -Math.atan2(vy, vx);
            break;

        case "HIGH_SPEED":

            x = 70 * t;
            vx = 70;
            break;

        case "SUDDEN_STOP":

            x = 35 * Math.min(t, 8);
            vx = t < 8 ? 35 : 0;

            braking = t >= 8;
            break;

        case "RESPAWN":

            generation = t >= 10 ? 1 : 0;

            x = generation
                ? 500 + 20 * (t - 10)
                : 20 * t;

            vx = 20;
            break;

        default:

            throw new Error(
                "Unknown scenario: " + name
            );
    }

    if (name !== "CORNERING") {
        yaw = Math.PI / 2;
    }

    const sy = Math.sin(yaw / 2);
    const cy = Math.cos(yaw / 2);

    const sp = Math.sin(pitch / 2);
    const cp = Math.cos(pitch / 2);

    const q = [
        cy * sp,
        sy * cp,
        -sy * sp,
        cy * cp
    ];

    return {

        generation,

        p: [
            x,
            y,
            z + peerId * 8
        ],

        q,

        v: [vx, vy, vz],

        size: [2, 1.5, 4.5],

        steer: name === "CORNERING"
            ? 0.25
            : 0,

        spin: Array(4).fill(
            Math.hypot(vx, vy, vz) / 0.35
        ),

        flags: [
            accelerating,
            braking,
            false
        ],

        headlights: t >= 6,

        contacts: Array.from(
            { length: 4 },
            () => [x, y - 1, z, 0, 1, 0]
        )
    };
}

function createPeer(id) {

    return {

        id,

        state: {
            buffer: [],
            delay: 65,
            jitter: 0,
            lastSeq: -1,
            seen: false
        },

        queue: [],

        seq: 0,

        sent: 0,
        dropped: 0,
        delivered: 0,
        rejected: 0,

        lastRender: null,

        lastArrival: -Infinity,

        sequenceRejected: 0,
        generationRejected: 0,

        randomDropped: 0,
        interruptionDropped: 0,

        respawnObservedAt: null,
        recoveryObservedAt: null,
        recoveryStableFrames: 0
    };
}

function benchmark(profile, scenario, seed) {

    const random = randomGenerator(seed);

    const peers = Array.from(
        { length: PEERS },
        (_, i) => createPeer(i)
    );

    const currentErrors = [];
    const alignedErrors = [];

    const currentAngles = [];
    const alignedAngles = [];

    const corrections = [];
    const delays = [];
    const ages = [];
    const rates = [];
    const frameCosts = [];
    const stepErrors = [];

    const sameGenerationErrors = [];
    const adjustedAlignedErrors = [];
    const trajectoryOffsets = [];
    const trajectoryLeadMs = [];
    const steadyStateErrors = [];

    const respawnPropagationMs = [];
    const interruptionRecoveryMs = [];

    let generationTransitionFrames = 0;
    let unexpectedJumpCount = 0;

    const modes = {
        INTERP: 0,
        PREDICT: 0,
        HOLD: 0,
        BUFFER: 0
    };

    let nextSnapshot = 0;
    let invalid = 0;
    let exceptions = 0;
    let firstException = null;
    let rendered = 0;
    let bufferOverflow = 0;
    let generationMismatch = 0;

    const start = performance.now();

    for (
        let frame = 0;
        frame <= Math.floor(DURATION / FRAME_MS);
        frame++
    ) {

        const now = frame * FRAME_MS;
        const frameStart = performance.now();

        while (nextSnapshot <= now + 0.0001) {

            const captured = nextSnapshot;

            for (const peer of peers) {

                const pose = {

                    ...trajectory(
                        scenario,
                        captured,
                        peer.id
                    ),

                    seq: peer.seq++,

                    captured,
                    sent: captured
                };

                peer.sent++;

                const interrupted =
                    scenario === "INTERRUPTION" &&
                    captured >= 8000 &&
                    captured < 9000;

                if (interrupted) {

                    peer.dropped++;
                    peer.interruptionDropped++;
                    continue;
                }

                if (random() < profile.loss) {

                    peer.dropped++;
                    peer.randomDropped++;
                    continue;
                }

                const variation =
                    (random() * 2 - 1) *
                    profile.jitter;

                const latency = Math.max(
                    0,
                    profile.rtt / 2 + variation
                );

                let arrival = captured + latency;

                if (profile.delivery === "ORDERED") {

                    arrival = Math.max(
                        arrival,
                        peer.lastArrival + 0.001
                    );
                }

                peer.lastArrival = arrival;

                peer.queue.push({

                    arrival,

                    packet: encodePose(pose)
                });
            }

            nextSnapshot += SNAPSHOT_MS;
        }

        for (const peer of peers) {

            const p = peer.state;

            peer.queue.sort(
                (a, b) => a.arrival - b.arrival
            );

            try {

                while (
                    peer.queue.length &&
                    peer.queue[0].arrival <= now + 0.0001
                ) {

                    const event = peer.queue.shift();

                    const decoded = decodePose(
                        event.packet
                    );

                    if (!decoded) {

                        invalid++;
                        continue;
                    }

                    // Reproduce the sequence/generation
                    // rejection boundary before the sync engine.

                    if (
                        p.generation !== undefined &&
                        decoded.generation < p.generation
                    ) {

                        peer.rejected++;
                        peer.generationRejected++;
                        continue;
                    }

                    if (decoded.seq <= p.lastSeq) {

                        peer.rejected++;
                        peer.sequenceRejected++;
                        continue;
                    }

                    receiveSnapshot(
                        p,
                        decoded,
                        event.arrival
                    );

                    peer.delivered++;

                    if (p.buffer.length > 64) {
                        bufferOverflow++;
                    }
                }

                if (!p.seen) continue;

                const sampled = sampleSnapshot(
                    p,
                    now,
                    FRAME_MS / 1000
                );

                if (!sampled) continue;

                const result = reconcilePose(
                    p,
                    sampled,
                    FRAME_MS / 1000
                );

                if (
                    ![
                        ...result.p,
                        ...result.q,
                        ...result.v
                    ].every(Number.isFinite)
                ) {

                    invalid++;
                    continue;
                }

                if (result.generation !== p.generation) {
                    generationMismatch++;
                }

                if (now < WARMUP) {

                    peer.lastRender = {
                        position: [...result.p],
                        generation: result.generation,
                        now
                    };

                    continue;
                }

                const truth = trajectory(
                    scenario,
                    now,
                    peer.id
                );

                const currentError = distance(
                    result.p,
                    truth.p
                );

                currentErrors.push(currentError);

                const sameGeneration =
                    result.generation === truth.generation;

                if (sameGeneration) {

                    sameGenerationErrors.push(
                        currentError
                    );

                    const transitionWindow =
                        (
                            scenario === "RESPAWN" &&
                            now >= 10000 &&
                            now < 11000
                        ) ||
                        (
                            scenario === "INTERRUPTION" &&
                            now >= 8000 &&
                            now < 10000
                        );

                    if (!transitionWindow) {

                        steadyStateErrors.push(
                            currentError
                        );
                    }

                } else {

                    generationTransitionFrames++;
                }

                if (
                    scenario === "RESPAWN" &&
                    now >= 10000 &&
                    result.generation === 1 &&
                    peer.respawnObservedAt === null
                ) {

                    peer.respawnObservedAt = now;

                    respawnPropagationMs.push(
                        now - 10000
                    );
                }

                if (
                    scenario === "INTERRUPTION" &&
                    now >= 9000 &&
                    peer.recoveryObservedAt === null
                ) {

                    const recovered =
                        p.mode === "INTERP" &&
                        now - p.received < 100 &&
                        currentError <= 0.5 +
                            profile.rtt / 2 * 0.025 +
                            profile.jitter * 0.05;

                    peer.recoveryStableFrames =
                        recovered
                            ? peer.recoveryStableFrames + 1
                            : 0;

                    if (peer.recoveryStableFrames >= 12) {

                        peer.recoveryObservedAt = now;

                        interruptionRecoveryMs.push(
                            now - 9000
                        );
                    }
                }

                const offset =
                    p.trajectoryOffset?.toArray?.() ??
                    [0, 0, 0];

                trajectoryOffsets.push(
                    Math.hypot(...offset)
                );

                trajectoryLeadMs.push(
                    (p.trajectoryLead ?? 0) * 1000
                );

                currentAngles.push(
                    angleError(result.q, truth.q)
                );

                // Map reconstructed playback time
                // back to the source capture timeline.

                const anchor = p.history?.at(-1);

                if (anchor) {

                    const sourceTime =
                        anchor.d.captured +
                        p.sampleTime -
                        anchor.t;

                    const reference = trajectory(
                        scenario,
                        sourceTime,
                        peer.id
                    );

                    if (
                        reference.generation ===
                        result.generation
                    ) {

                        alignedErrors.push(
                            distance(
                                result.p,
                                reference.p
                            )
                        );

                        const adjustedReference =
                            reference.p.map(
                                (value, i) =>
                                    value + offset[i]
                            );

                        adjustedAlignedErrors.push(
                            distance(
                                result.p,
                                adjustedReference
                            )
                        );

                        alignedAngles.push(
                            angleError(
                                result.q,
                                reference.q
                            )
                        );
                    }
                }

                corrections.push(
                    p.correction?.length() ?? 0
                );

                delays.push(
                    Math.max(0, now - p.sampleTime)
                );

                ages.push(
                    Math.max(0, now - p.received)
                );

                rates.push(
                    p.playbackRate ?? 1
                );

                modes[p.mode] =
                    (modes[p.mode] || 0) + 1;

                if (
                    peer.lastRender &&
                    peer.lastRender.generation ===
                        result.generation
                ) {

                    const previousTruth = trajectory(
                        scenario,
                        peer.lastRender.now,
                        peer.id
                    );

                    if (
                        previousTruth.generation ===
                            truth.generation &&
                        result.generation ===
                            truth.generation
                    ) {

                        const actualStep = result.p.map(
                            (x, i) =>
                                x - peer.lastRender.position[i]
                        );

                        const referenceStep = truth.p.map(
                            (x, i) =>
                                x - previousTruth.p[i]
                        );

                        const stepError = distance(
                            actualStep,
                            referenceStep
                        );

                        stepErrors.push(stepError);

                        if (stepError > 2) {
                            unexpectedJumpCount++;
                        }
                    }
                }

                peer.lastRender = {

                    position: [...result.p],

                    generation: result.generation,

                    now
                };

                rendered++;

            } catch (error) {

                exceptions++;

                firstException ??= {

                    message: error.message,

                    stack: error.stack,

                    time: now,

                    peer: peer.id
                };
            }
        }

        frameCosts.push(
            performance.now() - frameStart
        );
    }

    const sent = peers.reduce(
        (n, p) => n + p.sent,
        0
    );

    const delivered = peers.reduce(
        (n, p) => n + p.delivered,
        0
    );

    const dropped = peers.reduce(
        (n, p) => n + p.dropped,
        0
    );

    const rejected = peers.reduce(
        (n, p) => n + p.rejected,
        0
    );

    const pending = peers.reduce(
        (n, p) => n + p.queue.length,
        0
    );

    const accountingValid =
        sent === delivered +
                dropped +
                rejected +
                pending;

    const position = stats(currentErrors);
    const aligned = stats(alignedErrors);
    const correction = stats(corrections);

    const valid =
        exceptions === 0 &&
        invalid === 0 &&
        bufferOverflow === 0 &&
        generationMismatch === 0 &&
        accountingValid &&
        rendered > 0;

    let quality = "OBSERVE";

    if (!valid) {

        quality = "FAIL";

    } else if (
        profile.name === "NORMAL" &&
        !["RESPAWN", "INTERRUPTION"].includes(scenario)
    ) {

        quality =
            stats(adjustedAlignedErrors).p95 !== null &&
            stats(adjustedAlignedErrors).p95 <= 0.20 &&
            correction.p95 !== null &&
            correction.p95 <= 0.10

                ? "PASS"
                : "REVIEW";
    }

    return {

        profile: profile.name,

        scenario,

        settings: profile,

        simulatedRemotePeers: PEERS,

        seed,

        durationMs: DURATION,

        rendered,

        packets: {
            sent,
            delivered,
            dropped,
            rejected,
            pending,
            accountingValid
        },

        integrity: {
            valid,
            exceptions,
            invalid,
            bufferOverflow,
            generationMismatch,
            firstException
        },

        deliveryModel: profile.delivery,

        currentPositionErrorM: position,

        sameGenerationPositionErrorM:
            stats(sameGenerationErrors),

        steadyStatePositionErrorM:
            stats(steadyStateErrors),

        compensationAdjustedErrorM:
            stats(adjustedAlignedErrors),

        trajectoryOffsetM:
            stats(trajectoryOffsets),

        trajectoryLeadMs:
            stats(trajectoryLeadMs),

        transitions: {

            generationTransitionFrames,

            unexpectedJumpCount,

            respawnPropagationMs:
                stats(respawnPropagationMs),

            interruptionRecoveryMs:
                stats(interruptionRecoveryMs),

            respawnPeersObserved:
                respawnPropagationMs.length,

            interruptionPeersRecovered:
                interruptionRecoveryMs.length
        },

        rejectionDetails: {

            sequenceRejected: peers.reduce(
                (n, p) => n + p.sequenceRejected,
                0
            ),

            generationRejected: peers.reduce(
                (n, p) => n + p.generationRejected,
                0
            ),

            randomDropped: peers.reduce(
                (n, p) => n + p.randomDropped,
                0
            ),

            interruptionDropped: peers.reduce(
                (n, p) => n + p.interruptionDropped,
                0
            )
        },

        playbackAlignedErrorM: aligned,

        currentRotationErrorDeg:
            stats(currentAngles),

        playbackAlignedRotationErrorDeg:
            stats(alignedAngles),

        visualCorrectionM: correction,

        playbackDelayMs: stats(delays),

        snapshotAgeMs: stats(ages),

        playbackRate: stats(rates),

        frameStepErrorM: stats(stepErrors),

        simulationFrameCostMs: stats(frameCosts),

        modes,

        predictionPercent: rendered
            ? 100 * (modes.PREDICT + modes.HOLD) /
                rendered
            : null,

        executionMs: performance.now() - start,

        quality
    };
}

function format(value, digits = 3) {

    return Number.isFinite(value)
        ? value.toFixed(digits)
        : "--";
}

const configurations = [
    ...profiles.map(profile => ({
        ...profile,
        delivery: "ORDERED"
    })),
    ...profiles.map(profile => ({
        ...profile,
        delivery: "REORDERED"
    }))
];

const results = [];

const totalStart = performance.now();

console.log("");
console.log("==========================================");
console.log(" VELOCITYX ENHANCED BENCHMARK V12.10.2B");
console.log("==========================================");
console.log("Engine: Actual networkSync.js");
console.log("Codec: Actual poseCodec.js");
console.log("Remote peers: " + PEERS);
console.log("Scenarios: " + scenarios.length);
console.log("Network profiles: " + profiles.length);
console.log("");

for (let i = 0; i < configurations.length; i++) {

    const profile = configurations[i];

    console.log("");
    console.log("=== " + profile.delivery + " / " + profile.name + " ===");

    for (let j = 0; j < scenarios.length; j++) {

        const scenario = scenarios[j];

        const result = benchmark(
            profile,
            scenario,
            129000 + (i % profiles.length) * 100 + j
        );

        results.push(result);

        console.log(

            scenario.padEnd(15) +

            " | " + result.quality.padEnd(7) +

            " | Current P95: " +

            format(
                result.currentPositionErrorM.p95
            ).padStart(8) + " m" +

            " | Aligned P95: " +

            format(
                result.playbackAlignedErrorM.p95
            ).padStart(8) + " m" +

            " | Adjusted P95: " +

            format(
                result.compensationAdjustedErrorM.p95
            ).padStart(8) + " m" +

            " | Correction P95: " +

            format(
                result.visualCorrectionM.p95
            ).padStart(7) + " m" +

            " | Exceptions: " +

            result.integrity.exceptions
        );
    }
}

const summary = {

    version: "12.10.2B",

    generatedAt: new Date().toISOString(),

    totalTests: results.length,

    passed: results.filter(
        r => r.quality === "PASS"
    ).length,

    review: results.filter(
        r => r.quality === "REVIEW"
    ).length,

    observe: results.filter(
        r => r.quality === "OBSERVE"
    ).length,

    failed: results.filter(
        r => r.quality === "FAIL"
    ).length,

    integrityPassed: results.filter(
        r => r.integrity.valid
    ).length,

    runtimeExceptions: results.reduce(
        (n, r) => n + r.integrity.exceptions,
        0
    ),

    invalidNumericalValues: results.reduce(
        (n, r) => n + r.integrity.invalid,
        0
    ),

    renderedSamples: results.reduce(
        (n, r) => n + r.rendered,
        0
    ),

    generatedSnapshots: results.reduce(
        (n, r) => n + r.packets.sent,
        0
    ),

    executionMs: performance.now() - totalStart
};

const directory = path.resolve(
    "reports/synchronization"
);

fs.mkdirSync(directory, {
    recursive: true
});

const stamp = new Date()
    .toISOString()
    .replace(/[:.]/g, "-");

const jsonPath = path.join(
    directory,
    `VX-Benchmark-Enhanced-${stamp}.json`
);

const csvPath = path.join(
    directory,
    `VX-Benchmark-Enhanced-${stamp}.csv`
);

fs.writeFileSync(
    jsonPath,
    JSON.stringify({
        summary,
        results
    }, null, 2)
);

const columns = [
    "profile",
    "scenario",
    "quality",
    "integrityValid",
    "deliveryModel",
    "adjustedPositionP95M",
    "steadyStatePositionP95M",
    "trajectoryOffsetP95M",
    "trajectoryLeadP95Ms",
    "respawnPropagationP95Ms",
    "interruptionRecoveryP95Ms",
    "unexpectedJumpCount",
    "sequenceRejected",
    "generationRejected",
    "randomDropped",
    "interruptionDropped",
    "currentPositionP95M",
    "alignedPositionP95M",
    "alignedRotationP95Deg",
    "correctionP95M",
    "playbackDelayP95Ms",
    "snapshotAgeP95Ms",
    "predictionPercent",
    "frameStepErrorP95M",
    "frameCostP95Ms",
    "exceptions",
    "invalid",
    "sent",
    "delivered",
    "dropped",
    "rejected",
    "pending"
];

const rows = results.map(r => [

    r.profile,
    r.scenario,
    r.quality,
    r.integrity.valid,
    r.deliveryModel,
    r.compensationAdjustedErrorM.p95,
    r.steadyStatePositionErrorM.p95,
    r.trajectoryOffsetM.p95,
    r.trajectoryLeadMs.p95,
    r.transitions.respawnPropagationMs.p95,
    r.transitions.interruptionRecoveryMs.p95,
    r.transitions.unexpectedJumpCount,
    r.rejectionDetails.sequenceRejected,
    r.rejectionDetails.generationRejected,
    r.rejectionDetails.randomDropped,
    r.rejectionDetails.interruptionDropped,
    r.currentPositionErrorM.p95,
    r.playbackAlignedErrorM.p95,
    r.playbackAlignedRotationErrorDeg.p95,
    r.visualCorrectionM.p95,
    r.playbackDelayMs.p95,
    r.snapshotAgeMs.p95,
    r.predictionPercent,
    r.frameStepErrorM.p95,
    r.simulationFrameCostMs.p95,
    r.integrity.exceptions,
    r.integrity.invalid,
    r.packets.sent,
    r.packets.delivered,
    r.packets.dropped,
    r.packets.rejected,
    r.packets.pending

].join(","));

fs.writeFileSync(
    csvPath,
    [columns.join(","), ...rows].join("\n")
);

console.log("");
console.log("==========================================");
console.log(" BENCHMARK SUMMARY");
console.log("==========================================");

console.table(summary);

console.log("JSON report:", jsonPath);
console.log("CSV report:", csvPath);

if (summary.failed > 0) {
    process.exitCode = 1;
}