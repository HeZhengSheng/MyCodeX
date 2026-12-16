export function buildOverlayWindowHtml(bounds: {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}): string {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: transparent;
    font-family: "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif;
    user-select: none;
  }
  canvas {
    position: fixed;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  #companion-pill {
    position: fixed;
    top: 16px;
    right: 20px;
    display: none;
    align-items: center;
    gap: 8px;
    padding: 6px 12px;
    border-radius: 999px;
    background: rgba(15, 23, 42, 0.88);
    border: 1px solid rgba(255, 255, 255, 0.16);
    color: #f8fafc;
    font-size: 12px;
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.35);
    pointer-events: auto;
    cursor: pointer;
  }
  #companion-dot {
    width: 8px;
    height: 8px;
    border-radius: 999px;
    background: #38bdf8;
    flex-shrink: 0;
  }
  #confirm-pill {
    position: fixed;
    bottom: 28px;
    left: 50%;
    transform: translateX(-50%);
    display: none;
    flex-direction: column;
    gap: 8px;
    min-width: 340px;
    max-width: 520px;
    padding: 12px 14px;
    border-radius: 12px;
    background: rgba(15, 23, 42, 0.95);
    border: 1px solid rgba(251, 191, 36, 0.5);
    color: #f8fafc;
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.5);
    pointer-events: auto;
  }
  .confirm-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .confirm-title {
    font-size: 12px;
    font-weight: 600;
    color: #fbbf24;
  }
  .confirm-cmd {
    font-family: ui-monospace, Consolas, monospace;
    font-size: 12px;
    color: #e2e8f0;
    background: rgba(255,255,255,0.06);
    padding: 4px 8px;
    border-radius: 6px;
    word-break: break-all;
  }
  .confirm-reason {
    font-size: 11px;
    color: #94a3b8;
  }
  .btn-group {
    display: flex;
    gap: 8px;
    justify-content: flex-end;
  }
  button {
    border: 0;
    border-radius: 7px;
    padding: 5px 12px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }
  .btn-cancel {
    background: #334155;
    color: #f8fafc;
  }
  .btn-allow {
    background: #f59e0b;
    color: #0f172a;
  }
  #answer-card {
    position: fixed;
    max-width: 440px;
    padding: 12px 14px;
    border-radius: 10px;
    background: rgba(15, 23, 42, 0.94);
    border: 1px solid rgba(56, 189, 248, 0.45);
    color: #f8fafc;
    font-size: 13px;
    line-height: 1.45;
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.45);
    display: none;
    pointer-events: auto;
    white-space: pre-wrap;
  }
  #answer-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 6px;
    font-size: 11px;
    font-weight: 600;
    color: #38bdf8;
  }
  #answer-close {
    background: transparent;
    color: #94a3b8;
    padding: 0 4px;
    font-size: 14px;
  }
</style>
</head>
<body>
<canvas id="canvas"></canvas>
<div id="companion-pill">
  <span id="companion-dot"></span>
  <span id="companion-text">Desktop Agent</span>
</div>
<div id="answer-card">
  <div id="answer-header">
    <span id="answer-title">Answer</span>
    <button id="answer-close" type="button">×</button>
  </div>
  <div id="answer-body"></div>
</div>
<div id="confirm-pill">
  <div class="confirm-row">
    <span class="confirm-title" id="confirm-title">Confirm Action</span>
    <span class="confirm-reason" id="confirm-timer">30s</span>
  </div>
  <div class="confirm-cmd" id="confirm-cmd"></div>
  <div class="confirm-reason" id="confirm-reason"></div>
  <div class="btn-group">
    <button class="btn-cancel" id="confirm-cancel" type="button">Cancel</button>
    <button class="btn-allow" id="confirm-allow" type="button">Run Now</button>
  </div>
</div>
<script>
const OVERLAY_BOUNDS = ${JSON.stringify(bounds)};
const COLOR_MAP = {
  red: "#ef4444",
  orange: "#f97316",
  amber: "#f59e0b",
  yellow: "#eab308",
  green: "#22c55e",
  emerald: "#10b981",
  cyan: "#06b6d4",
  blue: "#3b82f6",
  indigo: "#6366f1",
  purple: "#a855f7",
  pink: "#ec4899",
  white: "#f8fafc",
  slate: "#94a3b8"
};
const COMPANION_COLORS = {
  idle: "#64748b",
  listening: "#22c55e",
  thinking: "#a855f7",
  working: "#38bdf8",
  paused: "#f59e0b",
  error: "#ef4444",
  done: "#10b981"
};

let latestSnapshot = null;
let countdownTimer = null;

function resolveColor(raw, fallback) {
  if (!raw) return fallback;
  const key = String(raw).toLowerCase();
  return COLOR_MAP[key] || raw;
}

function mapRect(snapshot, x, y, w, h) {
  const frameSize = snapshot.frameSize || [OVERLAY_BOUNDS.width, OVERLAY_BOUNDS.height];
  const region = snapshot.region || [OVERLAY_BOUNDS.x, OVERLAY_BOUNDS.y, OVERLAY_BOUNDS.width, OVERLAY_BOUNDS.height];
  const fw = Math.max(1, frameSize[0]);
  const fh = Math.max(1, frameSize[1]);
  const sx = region[2] / fw;
  const sy = region[3] / fh;
  return {
    x: region[0] + x * sx - OVERLAY_BOUNDS.x,
    y: region[1] + y * sy - OVERLAY_BOUNDS.y,
    w: w * sx,
    h: h * sy
  };
}

function mapPt(snapshot, x, y) {
  const r = mapRect(snapshot, x, y, 0, 0);
  return { x: r.x, y: r.y };
}

function renderCanvas(snapshot) {
  const canvas = document.getElementById("canvas");
  const dpr = window.devicePixelRatio || 1;
  const w = window.innerWidth;
  const h = window.innerHeight;
  if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  if (!snapshot || !Array.isArray(snapshot.drawings)) return;

  for (const d of snapshot.drawings) {
    const color = resolveColor(d.color, "#38bdf8");
    const lw = Number(d.width || 3);
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = lw;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (d.kind === "box" || d.kind === "highlight") {
      const r = mapRect(snapshot, d.x || 0, d.y || 0, d.w || 60, d.h || 32);
      if (d.kind === "highlight") {
        ctx.fillStyle = "rgba(250, 204, 21, 0.24)";
        ctx.fillRect(r.x, r.y, r.w, r.h);
      }
      ctx.strokeRect(r.x, r.y, r.w, r.h);
      if (d.text) {
        ctx.font = "600 12px Segoe UI, sans-serif";
        const pad = 6;
        const tw = ctx.measureText(d.text).width + pad * 2;
        ctx.fillStyle = "rgba(15, 23, 42, 0.9)";
        ctx.fillRect(r.x, Math.max(4, r.y - 22), tw, 20);
        ctx.fillStyle = "#f8fafc";
        ctx.fillText(d.text, r.x + pad, Math.max(18, r.y - 8));
      }
    } else if (d.kind === "circle") {
      const c = mapPt(snapshot, d.x || 0, d.y || 0);
      const radius = Number(d.r || Math.max(d.w || 40, d.h || 40) / 2);
      ctx.beginPath();
      ctx.arc(c.x, c.y, radius, 0, Math.PI * 2);
      ctx.stroke();
    } else if (d.kind === "ellipse") {
      const r = mapRect(snapshot, d.x || 0, d.y || 0, d.w || 80, d.h || 40);
      ctx.beginPath();
      ctx.ellipse(r.x + r.w / 2, r.y + r.h / 2, Math.max(4, r.w / 2), Math.max(4, r.h / 2), 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (d.kind === "line" || d.kind === "arrow") {
      const p1 = mapPt(snapshot, d.x1 ?? d.x ?? 0, d.y1 ?? d.y ?? 0);
      const p2 = mapPt(snapshot, d.x2 ?? ((d.x || 0) + (d.w || 60)), d.y2 ?? ((d.y || 0) + (d.h || 0)));
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
      if (d.kind === "arrow") {
        const angle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
        const head = 12;
        ctx.beginPath();
        ctx.moveTo(p2.x, p2.y);
        ctx.lineTo(p2.x - head * Math.cos(angle - Math.PI / 6), p2.y - head * Math.sin(angle - Math.PI / 6));
        ctx.lineTo(p2.x - head * Math.cos(angle + Math.PI / 6), p2.y - head * Math.sin(angle + Math.PI / 6));
        ctx.closePath();
        ctx.fill();
      }
    } else if ((d.kind === "stroke" || d.kind === "pen" || d.kind === "marker") && Array.isArray(d.points) && d.points.length > 0) {
      if (d.kind === "marker") ctx.globalAlpha = 0.45;
      ctx.beginPath();
      const first = mapPt(snapshot, d.points[0][0], d.points[0][1]);
      ctx.moveTo(first.x, first.y);
      for (let i = 1; i < d.points.length; i++) {
        const pt = mapPt(snapshot, d.points[i][0], d.points[i][1]);
        ctx.lineTo(pt.x, pt.y);
      }
      ctx.stroke();
    } else if (d.kind === "step") {
      const p = mapPt(snapshot, d.x || 0, d.y || 0);
      ctx.beginPath();
      ctx.arc(p.x, p.y, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#0f172a";
      ctx.font = "700 12px Segoe UI, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(d.stepNumber || 1), p.x, p.y);
    } else if ((d.kind === "label" || d.kind === "card" || d.kind === "text") && d.text) {
      const p = mapPt(snapshot, d.x || 24, d.y || 24);
      ctx.font = d.kind === "card" ? "500 13px Segoe UI, sans-serif" : "600 12px Segoe UI, sans-serif";
      const tw = Math.min(360, ctx.measureText(d.text).width + 16);
      ctx.fillStyle = "rgba(15, 23, 42, 0.92)";
      ctx.fillRect(p.x, p.y, tw, 26);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(p.x, p.y, tw, 26);
      ctx.fillStyle = "#f8fafc";
      ctx.fillText(d.text, p.x + 8, p.y + 17, 344);
    }
    ctx.restore();
  }
}

function updateDom(snapshot) {
  latestSnapshot = snapshot;
  renderCanvas(snapshot);

  const companion = document.getElementById("companion-pill");
  const compDot = document.getElementById("companion-dot");
  const compText = document.getElementById("companion-text");
  const showCompanion = snapshot && (snapshot.status !== "idle" || (snapshot.drawings && snapshot.drawings.length > 0) || snapshot.lastReplyCard || snapshot.pendingConfirmation);
  if (showCompanion) {
    companion.style.display = "flex";
    const cState = snapshot.companion ? snapshot.companion.state : "idle";
    compDot.style.background = COMPANION_COLORS[cState] || "#38bdf8";
    const msg = (snapshot.companion && snapshot.companion.message) || snapshot.mode;
    compText.textContent = snapshot.mode.toUpperCase() + " • " + String(msg || cState).slice(0, 64);
  } else {
    companion.style.display = "none";
  }

  const card = document.getElementById("answer-card");
  if (snapshot && snapshot.lastReplyCard && snapshot.lastReplyCard.markdown) {
    card.style.display = "block";
    document.getElementById("answer-title").textContent = snapshot.lastReplyCard.title || "Desktop Agent";
    document.getElementById("answer-body").textContent = snapshot.lastReplyCard.markdown;
    const pt = mapPt(snapshot, snapshot.lastReplyCard.x || 40, snapshot.lastReplyCard.y || 60);
    card.style.left = Math.max(16, Math.min(window.innerWidth - 460, pt.x)) + "px";
    card.style.top = Math.max(16, Math.min(window.innerHeight - 240, pt.y)) + "px";
  } else {
    card.style.display = "none";
  }

  const confirmPill = document.getElementById("confirm-pill");
  if (countdownTimer) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }
  if (snapshot && snapshot.pendingConfirmation) {
    const req = snapshot.pendingConfirmation;
    confirmPill.style.display = "flex";
    document.getElementById("confirm-cmd").textContent = req.commandLine;
    document.getElementById("confirm-reason").textContent = req.reason + " (" + req.risk + " risk)";
    const updateSec = () => {
      const rem = Math.max(0, Math.ceil((req.expiresAt - Date.now()) / 1000));
      document.getElementById("confirm-timer").textContent = rem + "s";
    };
    updateSec();
    countdownTimer = setInterval(updateSec, 500);
  } else {
    confirmPill.style.display = "none";
    window.desktopAgentOverlay.setInteractive(false);
  }
}

for (const id of ["confirm-pill", "answer-card", "companion-pill"]) {
  const el = document.getElementById(id);
  el.addEventListener("mouseenter", () => window.desktopAgentOverlay.setInteractive(true));
  el.addEventListener("mouseleave", () => window.desktopAgentOverlay.setInteractive(false));
}

document.getElementById("confirm-cancel").addEventListener("click", () => {
  if (!latestSnapshot || !latestSnapshot.pendingConfirmation) return;
  window.desktopAgentOverlay.sendAction({
    type: "confirm",
    confirmationId: latestSnapshot.pendingConfirmation.confirmationId,
    approved: false,
  });
});

document.getElementById("confirm-allow").addEventListener("click", () => {
  if (!latestSnapshot || !latestSnapshot.pendingConfirmation) return;
  window.desktopAgentOverlay.sendAction({
    type: "confirm",
    confirmationId: latestSnapshot.pendingConfirmation.confirmationId,
    approved: true,
  });
});

document.getElementById("answer-close").addEventListener("click", () => {
  window.desktopAgentOverlay.sendAction({ type: "clearDrawings" });
});

document.getElementById("companion-pill").addEventListener("click", () => {
  window.desktopAgentOverlay.sendAction({ type: "openMainPanel" });
});

window.desktopAgentOverlay.onSnapshot(updateDom);
</script>
</body>
</html>`;
}

export function buildCommandBarHtml(): string {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: transparent;
    font-family: "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif;
    overflow: hidden;
  }
  .shell {
    margin: 8px;
    padding: 12px 14px;
    border-radius: 14px;
    background: #111827;
    border: 1px solid rgba(255, 255, 255, 0.14);
    color: #f8fafc;
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .modes {
    display: flex;
    gap: 4px;
  }
  button {
    border: 0;
    border-radius: 6px;
    cursor: pointer;
    font-size: 11px;
    font-weight: 600;
    padding: 4px 8px;
  }
  .mode-btn {
    background: #1f2937;
    color: #9ca3af;
  }
  .mode-btn.active {
    background: #0284c7;
    color: #ffffff;
  }
  .controls {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .btn-mic {
    background: #1f2937;
    color: #e5e7eb;
  }
  .btn-mic.recording {
    background: #dc2626;
    color: #ffffff;
  }
  .btn-stop {
    background: #7f1d1d;
    color: #fecaca;
  }
  .btn-live {
    background: #1f2937;
    color: #9ca3af;
  }
  .btn-live.active {
    background: #059669;
    color: #ffffff;
  }
  .input-row {
    display: flex;
    gap: 8px;
  }
  input {
    flex: 1;
    height: 36px;
    border-radius: 8px;
    border: 1px solid #374151;
    background: #030712;
    color: #f8fafc;
    padding: 0 12px;
    font-size: 13px;
    outline: none;
  }
  input:focus {
    border-color: #38bdf8;
  }
  .btn-run {
    height: 36px;
    padding: 0 14px;
    background: #38bdf8;
    color: #082f49;
    font-size: 12px;
  }
  .status {
    font-size: 11px;
    color: #9ca3af;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
</style>
</head>
<body>
<div class="shell">
  <div class="top">
    <div class="modes" id="modes">
      <button type="button" class="mode-btn" data-mode="dry-run">Dry-Run</button>
      <button type="button" class="mode-btn" data-mode="background">Background</button>
      <button type="button" class="mode-btn" data-mode="guide">Guide</button>
      <button type="button" class="mode-btn" data-mode="drive">Drive</button>
    </div>
    <div class="controls">
      <button type="button" class="btn-mic" id="mic-btn">PTT Mic</button>
      <button type="button" class="btn-live" id="live-btn">Live</button>
      <button type="button" class="btn-stop" id="stop-btn">Stop (Esc×2)</button>
    </div>
  </div>
  <form class="input-row" id="task-form">
    <input id="prompt-input" type="text" placeholder="Type a Windows desktop instruction (or click PTT Mic)..." autofocus />
    <button type="submit" class="btn-run">Run</button>
  </form>
  <div class="status" id="status-line">Ready • Text-first mode</div>
</div>
<script>
let mediaRecorder = null;
let recordedChunks = [];

function renderSnapshot(snapshot) {
  if (!snapshot) return;
  for (const btn of document.querySelectorAll(".mode-btn")) {
    btn.classList.toggle("active", btn.dataset.mode === snapshot.mode);
  }
  const liveBtn = document.getElementById("live-btn");
  liveBtn.classList.toggle("active", Boolean(snapshot.live && snapshot.live.active));
  const statusEl = document.getElementById("status-line");
  if (snapshot.activeTask) {
    statusEl.textContent = snapshot.status.toUpperCase() + " • " + snapshot.activeTask.text;
  } else if (snapshot.lastSay) {
    statusEl.textContent = snapshot.lastSay;
  } else {
    statusEl.textContent = snapshot.status.toUpperCase() + (snapshot.targetApp ? " • " + snapshot.targetApp : " • Ready");
  }
}

document.getElementById("modes").addEventListener("click", (e) => {
  const target = e.target.closest(".mode-btn");
  if (!target) return;
  window.desktopAgentOverlay.sendAction({ type: "setMode", mode: target.dataset.mode });
});

document.getElementById("stop-btn").addEventListener("click", () => {
  window.desktopAgentOverlay.sendAction({ type: "stop" });
});

document.getElementById("live-btn").addEventListener("click", () => {
  window.desktopAgentOverlay.sendAction({ type: "toggleLive" });
});

document.getElementById("mic-btn").addEventListener("click", async () => {
  const micBtn = document.getElementById("mic-btn");
  if (mediaRecorder && mediaRecorder.state === "recording") {
    mediaRecorder.stop();
    micBtn.classList.remove("recording");
    micBtn.textContent = "PTT Mic";
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    recordedChunks = [];
    const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
      ? "audio/webm;codecs=opus"
      : "audio/webm";
    mediaRecorder = new MediaRecorder(stream, { mimeType });
    mediaRecorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) recordedChunks.push(ev.data);
    };
    mediaRecorder.onstop = async () => {
      for (const track of stream.getTracks()) track.stop();
      const blob = new Blob(recordedChunks, { type: mimeType });
      const buf = new Uint8Array(await blob.arrayBuffer());
      let bin = "";
      for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
      window.desktopAgentOverlay.sendAction({
        type: "transcribeAudio",
        audioBase64: btoa(bin),
        mimeType,
        runTask: true,
      });
    };
    mediaRecorder.start();
    micBtn.classList.add("recording");
    micBtn.textContent = "Stop Rec";
  } catch (err) {
    document.getElementById("status-line").textContent = "Mic error: " + (err && err.message ? err.message : String(err));
  }
});

document.getElementById("task-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const input = document.getElementById("prompt-input");
  const text = input.value.trim();
  if (!text) return;
  input.value = "";
  window.desktopAgentOverlay.sendAction({ type: "runTask", text });
});

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    window.close();
  }
});

window.desktopAgentOverlay.onSnapshot(renderSnapshot);
</script>
</body>
</html>`;
}
