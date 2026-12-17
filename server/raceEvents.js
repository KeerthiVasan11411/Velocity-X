// VX_SERVER_RUNTIME_V9

import { createRuntimeDiagnostics } from "../tools/runtimeDiagnostics.mjs";
import { mkdirSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";

import {encodePose,decodePose} from "../src/multiplayer/poseCodec.js";

import {
    monitorEventLoopDelay,
    performance
} from "node:perf_hooks";

// VX_SERVER_POSE_DIAGNOSTICS_V1

const VX_POSE_DIAGNOSTICS =
    process.env.VX_POSE_DIAGNOSTICS === "1";

const vxPoseMetrics = {
    received: 0,
    decodeRejected: 0,
    sessionRejected: 0,
    rateLimited: 0,
    sequenceRejected: 0,
    validationRejected: 0,
    generationRejected: 0,
    accepted: 0,
    relayTargets: 0,
    busyRecipients: 0,
    relayDispatched: 0,
    relayDeferred: 0,
    relayRecovered: 0,
    relayCoalesced: 0,
    relayExpired: 0,
    relayInvalidated: 0,
    relayPendingPeak: 0
};

function vxCount(key, amount = 1) {

    if (VX_POSE_DIAGNOSTICS) {

        vxPoseMetrics[key] += amount;
    }
}

if (VX_POSE_DIAGNOSTICS) {

    // VX_SERVER_RUNTIME_V9_START

    const vxServerRuntime =
        createRuntimeDiagnostics("MULTIPLAYER_SERVER");

    vxServerRuntime.start();

    const vxRuntimeFolder = join(
        process.cwd(),
        "tools",
        "reports"
    );

    const vxRuntimeTimestamp = new Date()
        .toISOString()
        .replace(/[:.]/g, "-");

    const vxRuntimeFile = join(
        vxRuntimeFolder,
        `runtime-server-${vxRuntimeTimestamp}-${process.pid}.json`
    );

    function vxSaveServerRuntime() {

        try {

            mkdirSync(vxRuntimeFolder, {
                recursive: true
            });

            const report = vxServerRuntime.report();

            const temporaryFile =
                vxRuntimeFile + ".tmp";

            writeFileSync(
                temporaryFile,
                JSON.stringify({
                    ...report,
                    exportedAt: new Date().toISOString(),
                    poseMetrics: { ...vxPoseMetrics }
                }, null, 2),
                "utf8"
            );

            renameSync(
                temporaryFile,
                vxRuntimeFile
            );

        } catch (error) {

            console.error(
                "[VX SERVER V9] Export failed:",
                error.message
            );
        }
    }

    const vxRuntimeExportTimer = setInterval(
        vxSaveServerRuntime,
        30000
    );

    vxRuntimeExportTimer.unref();

    process.once("exit", () => {

        clearInterval(vxRuntimeExportTimer);

        vxServerRuntime.stop();

        vxSaveServerRuntime();
    });

    console.log(
        "[VX SERVER V9] Runtime monitoring enabled"
    );

    console.log(
        "[VX SERVER V9] Report:",
        vxRuntimeFile
    );

    const histogram = monitorEventLoopDelay({
        resolution: 10
    });

    histogram.enable();

    let previousCPU = process.cpuUsage();
    let previousTime = performance.now();

    let previousELU =
        performance.eventLoopUtilization();

    console.log("[VX DIAGNOSTICS] Server monitoring enabled");

    const timer = setInterval(() => {

        const now = performance.now();

        const elapsed = now - previousTime;

        const cpu = process.cpuUsage(previousCPU);

        previousCPU = process.cpuUsage();
        previousTime = now;

        const cpuPercent =
            (cpu.user + cpu.system) /
            (elapsed * 1000) * 100;

        const elu =
            performance.eventLoopUtilization(
                previousELU
            );

        previousELU =
            performance.eventLoopUtilization();

        const memory = process.memoryUsage();

        console.log(
            "\n[VX SERVER DIAGNOSTICS]\n" +
            JSON.stringify({
                timestamp: new Date().toISOString(),
                pid: process.pid,
                ...vxPoseMetrics,
                cpuPercent: Number(cpuPercent.toFixed(2)),
                rssMB: Number(
                    (memory.rss / 1048576).toFixed(2)
                ),
                heapUsedMB: Number(
                    (memory.heapUsed / 1048576).toFixed(2)
                ),
                eventLoopUtilization: Number(
                    (elu.utilization * 100).toFixed(2)
                ),
                eventLoopMeanMs: Number(
                    (histogram.mean / 1e6).toFixed(3)
                ),
                eventLoopP99Ms: Number(
                    (histogram.percentile(99) / 1e6).toFixed(3)
                ),
                eventLoopMaxMs: Number(
                    (histogram.max / 1e6).toFixed(3)
                )
            }, null, 2)
        );

        histogram.reset();

    }, 5000);

    timer.unref();
}
import { VEHICLE_SPECS } from "../src/vehicles/vehicleConfig.js";
// VX_BOUNDED_POSE_RELAY_V1

const VX_RELAY_MAX_AGE = 100;
const VX_RELAY_RETRY_MS = 2;

const vxRelayStates = new WeakMap();

function vxGetRelayState(peer) {

    let state = vxRelayStates.get(peer);

    if (!state) {

        state = {
            pending: new Map(),
            timer: null
        };

        vxRelayStates.set(peer, state);

        peer.once("disconnect", () => {

            if (state.timer !== null) {
                clearTimeout(state.timer);
            }

            vxCount(
                "relayInvalidated",
                state.pending.size
            );

            state.pending.clear();
            state.timer = null;
        });
    }

    return state;
}

function vxPeerWritable(peer) {

    return (
        peer.connected &&
        peer.conn?.readyState === "open" &&
        peer.conn?.transport?.writable === true
    );
}

function vxScheduleRelay(peer, state) {

    if (
        state.timer !== null ||
        state.pending.size === 0 ||
        !peer.connected
    ) {
        return;
    }

    state.timer = setTimeout(() => {

        state.timer = null;

        vxFlushRelay(peer, state);

    }, VX_RELAY_RETRY_MS);

    state.timer.unref?.();
}

function vxFlushRelay(peer, state) {

    if (!peer.connected) {

        vxCount(
            "relayInvalidated",
            state.pending.size
        );

        state.pending.clear();

        return;
    }

    const now = performance.now();

    for (const [senderId, entry] of state.pending) {

        const valid =
            entry.room.status === "running" &&
            entry.room.race === entry.race &&
            entry.room.players.has(senderId) &&
            entry.room.players.has(peer.id) &&
            peer.rooms.has(entry.room.code);

        if (!valid) {

            state.pending.delete(senderId);

            vxCount("relayInvalidated");

            continue;
        }

        if (now - entry.queuedAt > VX_RELAY_MAX_AGE) {

            state.pending.delete(senderId);

            vxCount("relayExpired");

            continue;
        }

        if (!vxPeerWritable(peer)) {
            continue;
        }

        state.pending.delete(senderId);

        peer.volatile.emit(
            "race:pose:v3",
            entry.payload
        );

        vxCount("relayDispatched");
        vxCount("relayRecovered");
    }

    vxScheduleRelay(peer, state);
}

function vxRelayPose(
    room,
    race,
    io,
    sender,
    pose,
    changed
) {

    const payload = {
        id: sender.id,
        packet: encodePose(pose)
    };

    const recipients =
        io.sockets.adapter.rooms.get(room.code);

    if (!recipients) return;

    for (const peerId of recipients) {

        if (peerId === sender.id) continue;

        const peer = io.sockets.sockets.get(peerId);

        if (!peer?.connected) continue;

        vxCount("relayTargets");

        const state = vxGetRelayState(peer);

        if (state.pending.has(sender.id)) {

            state.pending.delete(sender.id);

            vxCount("relayCoalesced");
        }

        // Generation changes must remain reliable.

        if (changed) {

            peer.emit("race:pose:v3", payload);

            vxCount("relayDispatched");

            continue;
        }

        if (vxPeerWritable(peer)) {

            peer.volatile.emit(
                "race:pose:v3",
                payload
            );

            vxCount("relayDispatched");

            continue;
        }

        vxCount("busyRecipients");
        vxCount("relayDeferred");

        // Keep only the latest pending pose per sender.

        state.pending.set(sender.id, {
            room,
            race,
            payload,
            queuedAt: performance.now()
        });

        if (VX_POSE_DIAGNOSTICS) {

            vxPoseMetrics.relayPendingPeak = Math.max(
                vxPoseMetrics.relayPendingPeak,
                state.pending.size
            );
        }

        vxScheduleRelay(peer, state);
    }
}

// VX_POSE_TOKEN_BUCKET_V1

const VX_POSE_RATE = 90;
const VX_POSE_BURST = 4;

function vxAllowPose(race, playerId) {

    race.poseBuckets ??= new Map();

    const now = performance.now();

    let bucket = race.poseBuckets.get(playerId);

    if (!bucket) {

        bucket = {
            tokens: VX_POSE_BURST,
            updatedAt: now
        };

        race.poseBuckets.set(playerId, bucket);
    }

    const elapsed = Math.max(
        0,
        now - bucket.updatedAt
    );

    bucket.updatedAt = now;

    bucket.tokens = Math.min(
        VX_POSE_BURST,
        bucket.tokens +
            elapsed * VX_POSE_RATE / 1000
    );

    if (bucket.tokens < 1) {
        return false;
    }

    bucket.tokens -= 1;

    return true;
}

const vec=(a,n,limit)=>Array.isArray(a)&&a.length===n&&a.every(x=>Number.isFinite(x)&&Math.abs(x)<=limit);
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1];
function axes(q){const [x,y,z,w]=q;const f=[2*(x*z+w*y),1-2*(x*x+y*y)];const l=Math.hypot(...f)||1;f[0]/=l;f[1]/=l;return [[f[1],-f[0]],f];}
function collide(a,b){
 if(Math.abs(a.p[1]-b.p[1])>Math.min(a.size[1],b.size[1])*.8)return;
 const A=axes(a.q),B=axes(b.q),delta=[b.p[0]-a.p[0],b.p[2]-a.p[2]];
 const radius=(s,ax,n)=>Math.abs(dot(ax[0],n))*s[0]*.45+Math.abs(dot(ax[1],n))*s[2]*.45;
 let depth=Infinity,n;
 for(const axis of [...A,...B]){const gap=radius(a.size,A,axis)+radius(b.size,B,axis)-Math.abs(dot(delta,axis));if(gap<=0)return;if(gap<depth){depth=gap;n=axis.map(x=>x*(dot(delta,axis)>=0?1:-1));}}
 const closing=dot([a.v[0]-b.v[0],a.v[2]-b.v[2]],n);
 const ia=1/a.mass,ib=1/b.mass;
 const j=Math.min(7/Math.max(ia,ib),(Math.max(0,closing)*1.12+Math.min(2,depth*3))/(ia+ib));
 if(j<50)return;
 return [n.map(x=>-x*j*ia),n.map(x=>x*j*ib)];
}
// VX_NETCODE_V4_STAGE2A
function contactEvents(r,a,io,id,pose,now){
 a.poses??=new Map();a.hits??=new Map();
 const previous=a.poses.get(id);
 const jump=previous&&Math.hypot(...pose.p.map((x,i)=>x-previous.p[i]))>Math.max(15,Math.max(Math.hypot(...pose.v),Math.hypot(...previous.v))*Math.max(0,now-previous.time)/1000+5);
 a.poses.set(id,pose);
 if(jump||previous&&(pose.generation!==previous.generation||now-previous.time>180)){pose.safeAfter=now+180;return;}
 pose.safeAfter=previous?.safeAfter||0;
 if(now<a.startAt||now<pose.safeAfter||a.standings.get(id)?.status!=="RACING")return;
 for(const [other,b] of a.poses){
  if(other===id||now-b.time>120||now<(b.safeAfter||0)||a.standings.get(other)?.status!=="RACING")continue;
  const key=[id,other].sort().join('|');if(now-(a.hits.get(key)||0)<150)continue;
  // VX_COLLISION_COMPENSATION_V127

  const speed = Math.hypot(...b.v);

  const lead = Math.min(
      0.040,
      Math.max(0, (now - b.time) / 1000),
      2.0 / Math.max(speed, 0.001)
  );

  const alignedB = {
      ...b,
      p: b.p.map(
          (x, i) => x + b.v[i] * lead
      )
  };
  const hit=collide(pose,alignedB);if(!hit)continue;
  a.hits.set(key,now);a.impactSeq=(a.impactSeq||0)+1;
  for(const [target,dv] of [[id,hit[0]],[other,hit[1]]])io.to(target).emit('race:impact',{id:a.id,impactId:a.impactSeq,generation:a.poses.get(target).generation,dv,yaw:0});
 }
}
const cars=new Set("executive-sedan sport-sedan luxury-limousine boxy-off-roader muscle-coupe retro-city-car electric-fastback mid-engine-supercar rear-engine-sports-coupe".split(" "));
export function abortRace(room,io,reason){clearTimeout(room.race?.timer);room.race=null;room.status="waiting";for(const p of room.players.values())p.ready=false;io.to(room.code).emit("race:abort",reason);}
export function installRaceEvents(socket,{io,getRoom,broadcastRoom,clearReady}){
 socket.on("race:start",(ack)=>{if(typeof ack!=="function")return;const r=getRoom(socket);if(!r||r.hostId!==socket.id||r.status!=="waiting"||r.players.size<2||![...r.players.values()].every(p=>p.ready))return ack({ok:false,error:"Host and at least two ready players required."});
 r.status="loading";const id=crypto.randomUUID();r.race={id,loaded:new Map(),results:new Map(),last:new Map(),standings:new Map([...r.players.values()].map((p,slot)=>[p.id,{id:p.id,name:p.callSign,slot,lap:1,progress:0,attempt:0,next:1,started:false,invalid:false,wrong:false,lastLap:null,best:null,clock:0,status:"RACING",bins:new Map()}]))};r.race.timer=setTimeout(()=>{abortRace(r,io,"Loading timed out.");broadcastRoom(r);},120000);broadcastRoom(r);io.to(r.code).emit("race:prepare",{protocol:4,id,laps:r.laps,weather:r.weather,map:r.map,players:[...r.players.values()].map((p,slot)=>({id:p.id,callSign:p.callSign,car:p.car,slot}))});ack({ok:true});});
 socket.on("race:loaded",d=>{const r=getRoom(socket),a=r?.race;if(r?.status!=="loading"||d?.id!==a?.id)return;if(!cars.has(d.car)||d.car!==r.players.get(socket.id)?.car){abortRace(r,io,"Vehicle loading failed.");broadcastRoom(r);return;}a.loaded.set(socket.id,d.car);if(a.loaded.size!==r.players.size)return;clearTimeout(a.timer);r.status="running";a.startAt=Date.now()+5000;io.to(r.code).emit("race:go",{id:a.id,startAt:a.startAt,cars:Object.fromEntries(a.loaded)});broadcastRoom(r);});
 socket.on("race:protocol",ack=>{if(typeof ack==="function")ack(4);});
 socket.on("race:clock",ack=>{if(typeof ack==="function")ack(Date.now());});
 socket.on("race:pose:v3",d=>{
 vxCount("received");if(d?.packet!==undefined){const decoded=decodePose(d.packet);if(!decoded){
    vxCount("decodeRejected");
    return;
}d={...decoded,id:d.id};}const r=getRoom(socket),a=r?.race;if(r?.status!=="running"||d?.id!==a?.id){
    vxCount("sessionRejected");
    return;
}const now=Date.now();if (!vxAllowPose(a, socket.id)) {

    vxCount("rateLimited");

    return;
}if(!Number.isSafeInteger(d.seq)||d.seq<0){
    vxCount("sequenceRejected");
    return;
}a.sequences??=new Map();if(d.seq<=(a.sequences.get(socket.id)??-1)){
    vxCount("sequenceRejected");
    return;
}const p=d.p,q=d.q;if(!Array.isArray(p)||p.length!==3||!p.every(x=>Number.isFinite(x)&&Math.abs(x)<10000)||!Array.isArray(q)||q.length!==4||!q.every(Number.isFinite)||Math.abs(Math.hypot(...q)-1)>.1){
    vxCount("validationRejected");
    return;
}if(!vec(d.v,3,150)||!vec(d.size,3,10)||d.size.some(x=>x<.5)||!Number.isFinite(d.steer)||Math.abs(d.steer)>1||!vec(d.spin,4,1e9)||!Array.isArray(d.flags)||d.flags.length!==3||!d.flags.every(x=>typeof x==='boolean')||!Array.isArray(d.contacts)||d.contacts.length!==4||!d.contacts.every(c=>c===null||vec(c,6,10000)&&Math.hypot(c[0]-p[0],c[1]-p[1],c[2]-p[2])<10)){
    vxCount("validationRejected");
    return;
}
 if(d.headlights!==undefined&&typeof d.headlights!=="boolean"){
    vxCount("validationRejected");
    return;
}if(!Number.isSafeInteger(d.generation)||d.generation<0){
    vxCount("generationRejected");
    return;
}a.generations??=new Map();const priorGeneration=a.generations.get(socket.id);if(priorGeneration!==undefined&&d.generation<priorGeneration){
    vxCount("generationRejected");
    return;
}const changed=priorGeneration!==d.generation;a.generations.set(socket.id,d.generation);a.sequences.set(socket.id,d.seq);const pose={generation:d.generation,seq:d.seq,sent:now,captured:Number.isFinite(d.captured)&&d.captured>=0&&d.captured<1e12?d.captured:null,p,q,v:d.v,size:d.size,steer:d.steer,spin:d.spin,flags:d.flags,headlights:d.headlights===true,contacts:d.contacts};a.last.set(socket.id,now);const driver=a.standings.get(socket.id);if(driver?.status==="RACING"&&now>=a.startAt)driver.top=Math.max(driver.top||0,Math.hypot(d.v[0],d.v[2])*3.6);vxCount("accepted");

vxRelayPose(
    r,
    a,
    io,
    socket,
    pose,
    changed
);
const mass=VEHICLE_SPECS[r.players.get(socket.id)?.car]?.mass;if(Number.isFinite(mass)&&mass>0)contactEvents(r,a,io,socket.id,{...pose,mass,time:now},now);});
 socket.on("race:progress",d=>{const r=getRoom(socket),a=r?.race,p=a?.standings.get(socket.id),now=Date.now();if(r?.status!=="running"||d?.id!==a?.id||!p||p.status!=="RACING"||now<a.startAt||now-(p.received||0)<150)return;
 const s=d.progress;if(!s||!Number.isInteger(s.lap)||s.lap<p.lap||s.lap>Math.min(r.laps,p.lap+1)||!Number.isInteger(s.next)||s.next<0||s.next>24||!Number.isInteger(s.attempt)||s.attempt<p.attempt||s.attempt>p.attempt+1||!Number.isFinite(s.progress)||s.progress<0||s.progress>1)return;
 const clock=(now-a.startAt)/1000;const timing=x=>Number.isFinite(x)&&x>0&&x<=clock?x:null;
 Object.assign(p,{lap:s.lap,next:s.next,attempt:s.attempt,progress:s.progress,started:s.started===true,invalid:s.invalid===true,wrong:s.wrong===true,lastLap:timing(s.lastLap),best:timing(s.best),clock,received:now});
 const bin=Math.floor(((p.lap-1)+p.progress)*200);if(!p.invalid&&!p.bins.has(bin))p.bins.set(bin,clock);publishStandings(r,io);});
 socket.on("race:finish",d=>{const r=getRoom(socket),a=r?.race,p=a?.standings.get(socket.id);if(r?.status!=="running"||d?.id!==a?.id||Date.now()<a.startAt||p?.status!=="RACING")return;const s=d.progress;const validClientFinish=s&&s.lap===r.laps&&s.started===true&&s.invalid!==true&&s.next===0&&Number.isFinite(s.progress)&&s.progress>=0.8;const validServerFinish=p.lap===r.laps&&p.started&&!p.invalid&&p.next===0&&p.progress>=0.8;if(!validClientFinish&&!validServerFinish)return;finishDriver(r,p,false,s);settle(r,io,clearReady,broadcastRoom);});
 socket.on("race:cancel",()=>{const r=getRoom(socket);if(r&&r.status!=="waiting"){abortRace(r,io,"Race cancelled by a participant.");broadcastRoom(r);}});
}
function publishStandings(r,io,force=false){const a=r.race,now=Date.now();if(!a||!force&&now-(a.published||0)<190)return;a.published=now;const rows=[...a.standings.values()].sort((x,y)=>Number(y.status==="FINISHED")-Number(x.status==="FINISHED")||(x.status==="FINISHED"&&y.status==="FINISHED"?x.clock-y.clock:0)||Number(x.status==="DNF")-Number(y.status==="DNF")||y.lap-x.lap||y.progress-x.progress||x.slot-y.slot);const leader=rows[0];io.to(r.code).emit("race:standings",{id:a.id,rows:rows.map((p,i)=>{const bin=Math.floor(((p.lap-1)+p.progress)*200),t=leader.bins.get(bin),own=p.bins.get(bin);const gap=i===0?0:p.status==="FINISHED"&&leader.status==="FINISHED"?p.clock-leader.clock:Number.isFinite(t)&&Number.isFinite(own)?Math.max(0,own-t):null;const {bins,...row}=p;return {...row,gap};})});}

function finishDriver(r,p,survivor,s){const a=r.race;const clock=Math.max(0,(Date.now()-a.startAt)/1000);if(s&&Number.isFinite(s.lastLap)&&s.lastLap>0&&s.lastLap<=clock)p.lastLap=s.lastLap;if(s&&Number.isFinite(s.best)&&s.best>0&&s.best<=clock)p.best=s.best;p.status="FINISHED";p.clock=clock;p.survivor=survivor;if(!survivor){p.lap=r.laps;p.progress=1;}a.results.set(p.id,p);}
function settle(r,io,clearReady,broadcastRoom){const a=r.race;const active=[...a.standings.values()].filter(p=>p.status==="RACING");const complete=active.length===0;const results=[...a.results.values()].sort((x,y)=>x.clock-y.clock||x.slot-y.slot).concat([...a.standings.values()].filter(p=>p.status!=="FINISHED"));publishStandings(r,io,true);io.to(r.code).emit("race:results",{id:a.id,complete,results:results.map((p,i)=>({id:p.id,name:p.name,status:p.status,time:p.status==="FINISHED"?p.clock:null,best:p.best,top:p.top||0,survivor:!!p.survivor,position:p.status==="FINISHED"?i+1:null}))});if(complete){r.status="waiting";r.race=null;clearReady(r);broadcastRoom?.(r);}}
export function departRace(r,io,id,clearReady,broadcastRoom){const a=r.race,p=a?.standings.get(id);if(!p)return;if(p.status==="RACING")p.status="DNF";io.to(r.code).emit("race:peer-left",{id:a.id,peer:id,name:p.name});const active=[...a.standings.values()].filter(p=>p.status==="RACING");if(active.length===1&&a.results.size===0)finishDriver(r,active[0],true);settle(r,io,clearReady,broadcastRoom);}

