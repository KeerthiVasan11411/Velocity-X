// VX_SYNC_DASHBOARD_V128

export function createSyncDashboard() {

    const MAX_RECORDS = 7200;
    const SAMPLE_INTERVAL = 250;

    let recording = false;
    let startedAt = 0;
    let lastSample = -Infinity;
    let records = [];
    let latest = null;
    let status = "READY";

    const panel = document.createElement("section");

    panel.id = "vx-sync-lab";
    panel.hidden = true;

    panel.innerHTML = `
        <header>
            <div>
                <small>VELOCITYX ENGINEERING</small>
                <h2>SYNCHRONIZATION LAB</h2>
            </div>
            <button data-action="close">CLOSE</button>
        </header>

        <div class="vx-lab-status"></div>

        <div class="vx-lab-grid"></div>

        <h3>NETWORK CONDITION</h3>
        <pre class="vx-lab-network"></pre>

        <h3>REMOTE VEHICLES</h3>

        <div class="vx-lab-table-wrap">
            <table>
                <thead>
                    <tr>
                        <th>PEER</th>
                        <th>AGE</th>
                        <th>JITTER</th>
                        <th>BUFFER</th>
                        <th>RATE</th>
                        <th>MODE</th>
                        <th>CORRECTION</th>
                    </tr>
                </thead>
                <tbody></tbody>
            </table>
        </div>

        <h3>SNAPSHOT AGE HISTORY</h3>

        <canvas width="800" height="160"></canvas>

        <footer>
            <button data-action="start">START</button>
            <button data-action="stop">STOP</button>
            <button data-action="reset">RESET</button>
            <button data-action="json">EXPORT JSON</button>
            <button data-action="csv">EXPORT CSV</button>
        </footer>

        <p class="vx-lab-note">
            F10: Dashboard | F9: Network simulator<br>
            Development diagnostics only.
            Snapshot gaps are not physical packet loss.
        </p>
    `;

    const style = document.createElement("style");

    style.textContent = `
        #vx-sync-lab[hidden] {
            display: none !important;
        }

        #vx-sync-lab {
            position: fixed;
            inset: 4vh 5vw;
            z-index: 30000;
            overflow: auto;
            padding: 24px;
            background: #0b111bea;
            color: #e8eef7;
            border: 1px solid #334155;
            border-radius: 14px;
            box-shadow: 0 20px 80px #0009;
            font: 13px monospace;
            backdrop-filter: blur(12px);
            box-sizing: border-box;
        }

        #vx-sync-lab * {
            box-sizing: border-box;
        }

        #vx-sync-lab header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            border-bottom: 1px solid #334155;
            padding-bottom: 16px;
        }

        #vx-sync-lab h2 {
            margin: 6px 0;
            color: #f8fafc;
            letter-spacing: 2px;
        }

        #vx-sync-lab small {
            color: #38bdf8;
            letter-spacing: 3px;
        }

        #vx-sync-lab h3 {
            margin-top: 24px;
            color: #94a3b8;
            font-size: 12px;
            letter-spacing: 2px;
        }

        #vx-sync-lab .vx-lab-status {
            padding: 14px 0;
            color: #4ade80;
        }

        #vx-sync-lab .vx-lab-grid {
            display: grid;
            grid-template-columns:
                repeat(auto-fit, minmax(140px, 1fr));
            gap: 12px;
        }

        #vx-sync-lab .vx-lab-card {
            background: #172231;
            border: 1px solid #29394e;
            border-radius: 8px;
            padding: 15px;
        }

        #vx-sync-lab .vx-lab-card span {
            color: #94a3b8;
            display: block;
            font-size: 11px;
        }

        #vx-sync-lab .vx-lab-card strong {
            display: block;
            margin-top: 8px;
            font-size: 23px;
            color: #38bdf8;
        }

        #vx-sync-lab pre {
            white-space: pre-wrap;
            background: #111c2b;
            padding: 14px;
            border-radius: 8px;
            line-height: 1.8;
        }

        #vx-sync-lab .vx-lab-table-wrap {
            overflow-x: auto;
        }

        #vx-sync-lab table {
            width: 100%;
            border-collapse: collapse;
            text-align: left;
        }

        #vx-sync-lab td,
        #vx-sync-lab th {
            padding: 12px 8px;
            border-bottom: 1px solid #253348;
            white-space: nowrap;
        }

        #vx-sync-lab th {
            color: #94a3b8;
        }

        #vx-sync-lab canvas {
            display: block;
            width: 100%;
            height: 160px;
            background: #111c2b;
            border-radius: 8px;
        }

        #vx-sync-lab footer {
            display: flex;
            flex-wrap: wrap;
            gap: 10px;
            margin-top: 24px;
        }

        #vx-sync-lab button {
            background: #1e293b;
            color: #f1f5f9;
            border: 1px solid #475569;
            padding: 11px 16px;
            border-radius: 6px;
            cursor: pointer;
            font: inherit;
        }

        #vx-sync-lab button:hover {
            background: #334155;
        }

        #vx-sync-lab .vx-lab-note {
            color: #94a3b8;
            line-height: 1.7;
        }
    `;

    document.head.append(style);
    document.body.append(panel);

    const grid = panel.querySelector(".vx-lab-grid");
    const network = panel.querySelector(".vx-lab-network");
    const statusNode = panel.querySelector(".vx-lab-status");
    const tbody = panel.querySelector("tbody");
    const canvas = panel.querySelector("canvas");
    const ctx = canvas.getContext("2d");

    const finite = value =>
        Number.isFinite(value) ? value : null;

    const fmt = (value, digits = 1) =>
        Number.isFinite(value)
            ? value.toFixed(digits)
            : "--";

    function mean(values) {

        const valid = values.filter(Number.isFinite);

        return valid.length
            ? valid.reduce((a, b) => a + b, 0) / valid.length
            : null;
    }

    function percentile(values, fraction) {

        const sorted = values
            .filter(Number.isFinite)
            .sort((a, b) => a - b);

        if (!sorted.length) return null;

        return sorted[
            Math.max(
                0,
                Math.ceil(sorted.length * fraction) - 1
            )
        ];
    }

    function makeCard(label, value) {

        const card = document.createElement("div");
        card.className = "vx-lab-card";

        const name = document.createElement("span");
        name.textContent = label;

        const number = document.createElement("strong");
        number.textContent = value;

        card.append(name, number);

        return card;
    }

    function drawGraph() {

        if (!ctx) return;

        const w = canvas.width;
        const h = canvas.height;

        ctx.clearRect(0, 0, w, h);

        const values = records
            .slice(-240)
            .map(row => row.meanSnapshotAge);

        if (values.length < 2) {

            ctx.fillStyle = "#94a3b8";
            ctx.font = "13px monospace";

            ctx.fillText(
                "Start recording to collect history",
                18,
                30
            );

            return;
        }

        const maximum = Math.max(
            100,
            ...values.filter(Number.isFinite)
        );

        ctx.strokeStyle = "#334155";
        ctx.fillStyle = "#94a3b8";
        ctx.font = "11px monospace";

        for (let i = 0; i <= 4; i++) {

            const y = 10 + i * (h - 30) / 4;

            ctx.beginPath();
            ctx.moveTo(55, y);
            ctx.lineTo(w - 10, y);
            ctx.stroke();

            ctx.fillText(
                Math.round(maximum * (1 - i / 4)) + "ms",
                5,
                y + 4
            );
        }

        ctx.strokeStyle = "#38bdf8";
        ctx.lineWidth = 2;
        ctx.beginPath();

        let drawing = false;

        values.forEach((value, i) => {

            if (!Number.isFinite(value)) {
                drawing = false;
                return;
            }

            const x = 55 +
                i / Math.max(1, values.length - 1) *
                (w - 65);

            const y = 10 +
                (1 - value / maximum) *
                (h - 30);

            if (drawing) ctx.lineTo(x, y);
            else ctx.moveTo(x, y);

            drawing = true;
        });

        ctx.stroke();
    }

    function render() {

        if (panel.hidden) return;

        statusNode.textContent =
            status +
            " | RECORDS: " +
            records.length +
            " / " +
            MAX_RECORDS;

        if (!latest) return;

        grid.replaceChildren(
            makeCard(
                "MEASURED RTT",
                fmt(latest.rtt) + " ms"
            ),
            makeCard(
                "MEAN JITTER",
                fmt(latest.meanJitter) + " ms"
            ),
            makeCard(
                "SNAPSHOT AGE",
                fmt(latest.meanSnapshotAge) + " ms"
            ),
            makeCard(
                "BUFFER DELAY",
                fmt(latest.meanDelay) + " ms"
            ),
            makeCard(
                "SEQUENCE GAPS",
                fmt(latest.gapPercent, 2) + "%"
            ),
            makeCard(
                "VISUAL CORRECTION",
                fmt(latest.meanCorrection, 3) + " m"
            ),
            makeCard(
                "RX RATE EST.",
                fmt(latest.meanHz) + " Hz"
            ),
            makeCard(
                "REMOTE PEERS",
                String(latest.peers.length)
            ),
            makeCard(
                "AGE P95",
                fmt(percentile(
                    records.map(r => r.meanSnapshotAge),
                    0.95
                )) + " ms"
            ),
            makeCard(
                "CORRECTION P95",
                fmt(percentile(
                    records.map(r => r.meanCorrection),
                    0.95
                ), 3) + " m"
            )
        );

        network.textContent =
            "Added RTT setting: " +
            latest.simulation.rtt + " ms\n" +
            "Jitter setting: " +
            latest.simulation.jitter + " ms\n" +
            "Snapshot loss setting: " +
            latest.simulation.loss + "%\n" +
            "Transport: " + latest.transport;

        tbody.replaceChildren();

        for (const peer of latest.peers) {

            const tr = document.createElement("tr");

            const values = [
                peer.id,
                fmt(peer.age) + " ms",
                fmt(peer.jitter) + " ms",
                String(peer.buffer),
                fmt(peer.playbackRate, 3),
                peer.mode,
                fmt(peer.correction, 3) + " m"
            ];

            for (const value of values) {

                const td = document.createElement("td");

                td.textContent = value;
                tr.append(td);
            }

            tbody.append(tr);
        }

        drawGraph();
    }

    function capture(data) {

        if (!recording && panel.hidden) return;

        if (data.now - lastSample < SAMPLE_INTERVAL) {
            return;
        }

        lastSample = data.now;

        const peers = [...data.peers]
            .filter(([, p]) => p.seen && p.state)
            .map(([id, p]) => ({

                id: String(id),

                age: finite(
                    Math.max(0, data.now - p.received)
                ),

                jitter: finite(p.jitter),
                delay: finite(p.delay),
                hz: finite(p.hz),

                buffer: p.buffer?.length ?? 0,

                playbackRate: finite(
                    p.playbackRate ?? 1
                ),

                mode: p.mode ?? "UNKNOWN",

                correction: finite(
                    p.correction?.length() ?? 0
                ),

                trajectoryLeadMs: finite(
                    (p.trajectoryLead ?? 0) * 1000
                ),

                received: p.count ?? 0,
                missing: p.missing ?? 0
            }));

        const received = peers.reduce(
            (n, p) => n + p.received,
            0
        );

        const missing = peers.reduce(
            (n, p) => n + p.missing,
            0
        );

        latest = {

            timestamp: new Date().toISOString(),

            elapsedMs: recording
                ? data.now - startedAt
                : null,

            rtt: finite(data.ping),

            meanJitter: mean(
                peers.map(p => p.jitter)
            ),

            meanSnapshotAge: mean(
                peers.map(p => p.age)
            ),

            meanDelay: mean(
                peers.map(p => p.delay)
            ),

            meanHz: mean(
                peers.map(p => p.hz)
            ),

            meanCorrection: mean(
                peers.map(p => p.correction)
            ),

            gapPercent: received + missing > 0
                ? 100 * missing / (received + missing)
                : null,

            simulation: {
                rtt: data.netLab.rtt,
                jitter: data.netLab.jitter,
                loss: data.netLab.loss
            },

            transport: data.transport,
            peers
        };

        if (recording) {

            records.push(latest);

            if (
                records.length >= MAX_RECORDS ||
                data.now - startedAt >= 1800000
            ) {
                recording = false;
                status = "RECORDING LIMIT REACHED";
            }
        }

        render();
    }

    function download(content, extension, type) {

        const blob = new Blob(
            [content],
            { type }
        );

        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");

        a.href = url;

        a.download =
            "VelocityX-Sync-" +
            new Date().toISOString()
                .replace(/[:.]/g, "-") +
            "." + extension;

        document.body.append(a);
        a.click();
        a.remove();

        setTimeout(
            () => URL.revokeObjectURL(url),
            1000
        );
    }

    function exportJSON() {

        download(
            JSON.stringify({
                version: "12.8",
                sampleIntervalMs: SAMPLE_INTERVAL,
                recordCount: records.length,
                records
            }, null, 2),
            "json",
            "application/json"
        );
    }

    function exportCSV() {

        const columns = [
            "timestamp",
            "elapsedMs",
            "rtt",
            "meanJitter",
            "meanSnapshotAge",
            "meanDelay",
            "meanHz",
            "meanCorrection",
            "gapPercent"
        ];

        const rows = [
            [
                ...columns,
                "addedRTT",
                "simulatedJitter",
                "simulatedLoss",
                "peerCount"
            ].join(",")
        ];

        for (const record of records) {

            rows.push([
                ...columns.map(
                    key => record[key] ?? ""
                ),
                record.simulation.rtt,
                record.simulation.jitter,
                record.simulation.loss,
                record.peers.length
            ].join(","));
        }

        download(
            rows.join("\n"),
            "csv",
            "text/csv"
        );
    }

    panel.addEventListener("click", event => {

        const action = event.target.dataset.action;

        switch (action) {

            case "close":
                panel.hidden = true;
                break;

            case "start":
                records = [];
                recording = true;
                startedAt = performance.now();
                lastSample = -Infinity;
                status = "RECORDING";
                break;

            case "stop":
                recording = false;
                status = "STOPPED";
                break;

            case "reset":
                recording = false;
                records = [];
                status = "READY";
                break;

            case "json":
                exportJSON();
                break;

            case "csv":
                exportCSV();
                break;
        }

        render();
    });

    window.addEventListener("keydown", event => {

        if (event.code !== "F10" || event.repeat) {
            return;
        }

        event.preventDefault();

        panel.hidden = !panel.hidden;

        render();
    });

    return {

        capture,

        endSession() {

            recording = false;
            latest = null;
            status = "SESSION ENDED";
            panel.hidden = true;

            grid.replaceChildren();
            tbody.replaceChildren();
            network.textContent = "";
        }
    };
}