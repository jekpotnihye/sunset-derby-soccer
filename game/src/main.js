// Sunset Derby — rendering, input, screens and test hooks.
// The canvas fills the window; the pitch is mapped from world units
// (1000 x 500) into the pitch area below the scoreboard, so the game
// reads the same at any window size, including the 1280 x 480 shots.
import { SoundBank } from './audio.js';
import {
  PITCH, GOAL_HALF, GOAL_DEPTH, BALL_R, MATCH_LENGTH,
  createMatch, updateMatch, kickBall, passToTeammate, nearestToBall,
  fmtClock, matchSummary, mulberry32,
} from './match.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');

const DIFFS = [
  { name: 'Friendly', tag: 'Relaxed Herons', key: '1' },
  { name: 'Derby', tag: 'Even contest', key: '2' },
  { name: 'Cup Final', tag: 'Ruthless Herons', key: '3' },
];
const TEAM_NAMES = ['Foxes', 'Herons'];
const TEAM_FULL = ['Sunset Foxes', 'Harbor Herons'];

let difficulty = 1;
let match = createMatch(difficulty);
let mode = 'title'; // title | play | pause | ended
let charge = 0;
let charging = false;
let mouse = { x: 0, y: 0, down: false };
let keys = {};
let lastTs = 0;
let acc = 0;
let sounds = new SoundBank();
let crowd = [];
let buttons = [];
let hintT = 9;
let aimAngle = 0;

const crowdRng = mulberry32(77);
for (let i = 0; i < 240; i++) {
  crowd.push({ x: crowdRng(), y: crowdRng(), c: ['#f8fafc', '#fbbf24', '#38bdf8', '#f472b6', '#a3e635'][Math.floor(crowdRng() * 5)], s: 0.6 + crowdRng() * 0.9 });
}

function resize() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.floor(window.innerWidth * dpr);
  canvas.height = Math.floor(window.innerHeight * dpr);
  canvas.style.width = window.innerWidth + 'px';
  canvas.style.height = window.innerHeight + 'px';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener('resize', resize);
resize();

function view() {
  const W = window.innerWidth, H = window.innerHeight;
  const hudH = Math.max(40, Math.min(54, H * 0.11));
  const pad = 10;
  const pw = W - pad * 2, ph = H - hudH - 26;
  const scale = Math.min(pw / 1080, ph / 540);
  const ox = (W - 1080 * scale) / 2, oy = hudH + (H - hudH - 1080 * 0 - ph) / 2 + (ph - 540 * scale) / 2;
  return { W, H, hudH, scale, ox, oy };
}
function toWorld(v, mx, my) {
  return { x: (mx - v.ox) / v.scale, y: (my - v.oy) / v.scale };
}
function toScreen(v, wx, wy) {
  return { x: v.ox + wx * v.scale, y: v.oy + wy * v.scale };
}

function onSound(kind, power) {
  if (kind === 'kick') sounds.kick(power || 0.5);
  else if (kind === 'tackle') sounds.tackle();
  else if (kind === 'bounce') sounds.bounce();
  else if (kind === 'post') sounds.post();
  else if (kind === 'goal') sounds.goal();
  else if (kind === 'fulltime') sounds.fullTime();
}

function startMatch(diff) {
  difficulty = diff;
  match = createMatch(difficulty);
  mode = 'play';
  charge = 0; charging = false; hintT = 9;
  sounds.ensure();
  sounds.whistle(false);
  announce(`Kick off — ${TEAM_FULL[0]} vs ${TEAM_FULL[1]}. ${DIFFS[difficulty].name} mode.`);
}

function announce(text) { if (statusEl) statusEl.textContent = text; }

function aimTarget() {
  const v = view();
  const w = toWorld(v, mouse.x, mouse.y);
  const p = match.players[match.controlledIdx];
  if (!p) return { x: 1, y: 0 };
  return { x: w.x - p.x, y: w.y - p.y };
}

function doKick(power, towardGoal) {
  const p = match.players[match.controlledIdx];
  if (!p || match.ball.owner !== p) return;
  let dx, dy;
  if (towardGoal) {
    const gx = PITCH.right - 20, gy = PITCH.cy + (p.y < PITCH.cy ? 30 : -30);
    dx = gx - p.x; dy = gy - p.y;
  } else {
    const a = aimTarget();
    if (Math.hypot(a.x, a.y) < 12) { dx = PITCH.right - p.x; dy = PITCH.cy - p.y; }
    else { dx = a.x; dy = a.y; }
  }
  if (kickBall(match, p, dx, dy, power, onSound)) {
    if (power > 0.5) match.shots[p.team]++;
    match.lastEvent = power > 0.62 ? `${p.name} lets fly!` : `${p.name} plays it.`;
    match.eventT = 1.6;
  }
}

function inputDir() {
  let mx = 0, my = 0;
  if (keys['arrowleft'] || keys['a']) mx -= 1;
  if (keys['arrowright'] || keys['d']) mx += 1;
  if (keys['arrowup'] || keys['w']) my -= 1;
  if (keys['arrowdown'] || keys['s']) my += 1;
  const l = Math.hypot(mx, my);
  if (l > 0) { mx /= l; my /= l; }
  return { mx, my, sprint: !!(keys['shift']) };
}

function step(dt) {
  if (mode === 'play') {
    if (charging) charge = Math.min(1, charge + dt * 1.6);
    updateMatch(match, dt, inputDir(), onSound);
    hintT = Math.max(0, hintT - dt);
    if (match.phase === 'ended') mode = 'ended';
  } else if (mode === 'title' || mode === 'ended') {
    // Idle drift so the title / full-time screens stay alive behind overlays.
    updateMatchIdle(dt);
  }
}

function updateMatchIdle(dt) {
  // Gentle idle: players sway to formation, ball rests at centre.
  for (const p of match.players) {
    const tx = p.hx, ty = p.hy + Math.sin(performance.now() / 900 + p.idx) * 4;
    p.x += (tx - p.x) * dt * 0.8;
    p.y += (ty - p.y) * dt * 0.8;
    p.anim += dt * 2;
  }
  if (!match.ball.owner) { match.ball.x = PITCH.cx; match.ball.y = PITCH.cy; }
}

// --- Input ---
window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  keys[k] = true;
  sounds.ensure();
  if (k === 'm') { const muted = sounds.toggleMute(); announce(muted ? 'Sound muted.' : 'Sound on.'); }
  if (k === 'f') {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch(() => {});
  }
  if (mode === 'title') {
    if (k === '1') startMatch(0);
    else if (k === '2') startMatch(1);
    else if (k === '3') startMatch(2);
    else if (k === 'enter' || k === ' ') startMatch(difficulty);
  } else if (mode === 'play') {
    if (k === 'p' || k === 'escape') { mode = 'pause'; announce('Paused. Press P to resume.'); }
    else if (k === ' ') { if (match.ball.owner === match.players[match.controlledIdx]) { charging = true; charge = 0; } }
    else if (k === 'x') { const p = match.players[match.controlledIdx]; if (p) passToTeammate(match, p, onSound); }
    else if (k === 'tab') { e.preventDefault(); cycleControlled(); }
    else if (k === 'r') startMatch(difficulty);
  } else if (mode === 'pause') {
    if (k === 'p' || k === 'escape' || k === 'enter') mode = 'play';
    else if (k === 'r') startMatch(difficulty);
  } else if (mode === 'ended') {
    if (k === 'r' || k === 'enter' || k === ' ') startMatch(difficulty);
  }
});
window.addEventListener('keyup', (e) => {
  const k = e.key.toLowerCase();
  keys[k] = false;
  if (k === ' ' && charging) { charging = false; doKick(0.25 + 0.75 * charge, false); charge = 0; }
});
window.addEventListener('blur', () => { keys = {}; charging = false; });

function cycleControlled() {
  const mates = match.players.map((p, i) => i).filter((i) => match.players[i].team === 0 && !match.players[i].isGK);
  const cur = mates.indexOf(match.controlledIdx);
  match.controlledIdx = mates[(cur + 1) % mates.length];
}

canvas.addEventListener('mousemove', (e) => { mouse.x = e.clientX; mouse.y = e.clientY; });
canvas.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (mode === 'play') doKick(0.95, true);
});
canvas.addEventListener('mousedown', (e) => {
  sounds.ensure();
  mouse.x = e.clientX; mouse.y = e.clientY; mouse.down = true;
  if (mode !== 'play') { handleClick(e.clientX, e.clientY); return; }
  if (e.button === 0 && match.ball.owner === match.players[match.controlledIdx]) { charging = true; charge = 0; }
  else if (e.button === 2) doKick(0.95, true);
});
window.addEventListener('mouseup', (e) => {
  mouse.down = false;
  if (mode === 'play' && charging) { charging = false; doKick(0.25 + 0.75 * charge, false); charge = 0; }
});

function handleClick(mx, my) {
  for (const b of buttons) {
    if (mx >= b.x && mx <= b.x + b.w && my >= b.y && my <= b.y + b.h) {
      sounds.click();
      b.action();
      return;
    }
  }
  if (mode === 'title') startMatch(difficulty);
  else if (mode === 'ended') startMatch(difficulty);
  else if (mode === 'pause') mode = 'play';
}

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// ---- Drawing ----
function drawPitch(v) {
  const { scale, ox, oy } = v;
  const L = (x) => ox + x * scale, T = (y) => oy + y * scale;
  // Sunset sky + stands above the pitch.
  const sky = ctx.createLinearGradient(0, 0, 0, v.hudH + 30);
  sky.addColorStop(0, '#1e1b4b'); sky.addColorStop(0.55, '#c2410c'); sky.addColorStop(1, '#f59e0b');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, v.W, v.hudH + 22);
  ctx.fillStyle = '#172554';
  ctx.fillRect(0, v.hudH + 22, v.W, 14);
  for (const c of crowd) {
    ctx.fillStyle = c.c;
    ctx.globalAlpha = 0.85;
    ctx.fillRect(c.x * v.W, v.hudH + 24 + c.y * 10, 3 * c.s, 3 * c.s);
  }
  ctx.globalAlpha = 1;
  // Surround + pitch.
  ctx.fillStyle = '#14532d';
  ctx.fillRect(0, v.hudH + 36, v.W, v.H - v.hudH - 36);
  const px = L(PITCH.left - 18), py = T(PITCH.top - 18), pw = (PITCH.right - PITCH.left + 36) * scale, ph = (PITCH.bottom - PITCH.top + 36) * scale;
  // Mow stripes.
  for (let i = 0; i < 8; i++) {
    ctx.fillStyle = i % 2 ? '#15803d' : '#16a34a';
    ctx.fillRect(px + (pw / 8) * i, py, pw / 8 + 1, ph);
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.92)';
  ctx.lineWidth = Math.max(1.5, 2 * scale);
  ctx.strokeRect(L(PITCH.left), T(PITCH.top), (PITCH.right - PITCH.left) * scale, (PITCH.bottom - PITCH.top) * scale);
  // Halfway + centre circle.
  ctx.beginPath();
  ctx.moveTo(L(PITCH.cx), T(PITCH.top)); ctx.lineTo(L(PITCH.cx), T(PITCH.bottom));
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(L(PITCH.cx), T(PITCH.cy), 62 * scale, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(L(PITCH.cx), T(PITCH.cy), 3 * scale, 0, Math.PI * 2); ctx.fill();
  // Boxes + spots.
  for (const side of [0, 1]) {
    const bx = side === 0 ? PITCH.left : PITCH.right - 150;
    ctx.strokeRect(L(bx), T(PITCH.cy - 110), 150 * scale, 220 * scale);
    const sx = side === 0 ? PITCH.left : PITCH.right - 52;
    ctx.strokeRect(L(sx), T(PITCH.cy - 62), 52 * scale, 124 * scale);
    ctx.beginPath(); ctx.arc(L(side === 0 ? PITCH.left + 104 : PITCH.right - 104), T(PITCH.cy), 3 * scale, 0, Math.PI * 2); ctx.fill();
  }
  // Corner arcs.
  for (const [cx, cy, a0] of [[PITCH.left, PITCH.top, 0], [PITCH.right, PITCH.top, Math.PI / 2], [PITCH.right, PITCH.bottom, Math.PI], [PITCH.left, PITCH.bottom, Math.PI * 1.5]]) {
    ctx.beginPath(); ctx.arc(L(cx), T(cy), 12 * scale, a0, a0 + Math.PI / 2); ctx.stroke();
  }
  // Goals + nets.
  for (const side of [0, 1]) {
    const gx = side === 0 ? PITCH.left : PITCH.right;
    const dir = side === 0 ? -1 : 1;
    const gx0 = L(gx), gy0 = T(PITCH.cy - GOAL_HALF), gw = GOAL_DEPTH * scale, gh = GOAL_HALF * 2 * scale;
    ctx.fillStyle = 'rgba(226,232,240,0.9)';
    ctx.fillRect(Math.min(gx0, gx0 + dir * gw), gy0, gw, gh);
    ctx.strokeStyle = '#e2e8f0'; ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      ctx.beginPath(); ctx.moveTo(Math.min(gx0, gx0 + dir * gw) + (gw / 4) * i, gy0); ctx.lineTo(Math.min(gx0, gx0 + dir * gw) + (gw / 4) * i, gy0 + gh); ctx.stroke();
    }
    ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(2, 3 * scale);
    ctx.strokeRect(Math.min(gx0, gx0 + dir * gw), gy0, gw, gh);
  }
}

function drawBall(v) {
  const { scale, ox, oy } = v;
  const b = match.ball;
  const sx = ox + b.x * scale, sy = oy + b.y * scale;
  const r = Math.max(5, BALL_R * scale);
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.beginPath(); ctx.ellipse(sx + 2, sy + r * 0.75, r * 0.95, r * 0.4, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#f8fafc';
  ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#0f172a'; ctx.lineWidth = 1; ctx.stroke();
  ctx.fillStyle = '#0f172a';
  ctx.beginPath(); ctx.arc(sx, sy, r * 0.34, 0, Math.PI * 2); ctx.fill();
  for (let i = 0; i < 5; i++) {
    const a = b.spin + (i * Math.PI * 2) / 5;
    ctx.beginPath(); ctx.arc(sx + Math.cos(a) * r * 0.72, sy + Math.sin(a) * r * 0.72, r * 0.16, 0, Math.PI * 2); ctx.fill();
  }
}

function drawPlayer(v, p, isControlled) {
  const { scale, ox, oy } = v;
  const sx = ox + p.x * scale, sy = oy + p.y * scale;
  const r = Math.max(7, 12.5 * scale);
  if (isControlled) {
    ctx.strokeStyle = '#facc15'; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(sx, sy, r + 5, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#facc15';
    ctx.beginPath(); ctx.moveTo(sx, sy - r - 13); ctx.lineTo(sx - 5, sy - r - 20); ctx.lineTo(sx + 5, sy - r - 20); ctx.closePath(); ctx.fill();
  }
  const bob = Math.sin(p.anim * 3) * Math.min(2, len2(p) * 0.02);
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath(); ctx.ellipse(sx + 2, sy + r * 0.8, r * 0.9, r * 0.38, 0, 0, Math.PI * 2); ctx.fill();
  const body = p.isGK ? p.gkColor : p.color;
  ctx.fillStyle = body;
  ctx.beginPath(); ctx.arc(sx, sy + bob * 0.3, r, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  ctx.beginPath(); ctx.arc(sx, sy + bob * 0.3 - r * 0.3, r * 0.55, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = body;
  ctx.beginPath(); ctx.arc(sx, sy + bob * 0.3, r * 0.72, 0, Math.PI * 2); ctx.fill();
  // Head.
  ctx.fillStyle = p.skin;
  ctx.beginPath(); ctx.arc(sx + Math.cos(p.face) * r * 0.28, sy + bob * 0.3 - r * 0.52, r * 0.42, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#1e293b';
  ctx.font = `bold ${Math.max(9, Math.round(r * 0.95))}px system-ui, sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(String(p.idx + 1), sx, sy + bob * 0.3 + 1);
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.font = `${Math.max(8, Math.round(9 * scale + 3))}px system-ui, sans-serif`;
  ctx.fillText(p.name, sx, sy - r - 8 + bob * 0.3);
  if (p.stun > 0) {
    ctx.fillStyle = '#facc15';
    ctx.font = `${Math.max(10, Math.round(13 * scale))}px system-ui, sans-serif`;
    ctx.fillText('✦', sx, sy - r - 18);
  }
}
function len2(p) { return Math.hypot(p.vx, p.vy); }

function drawAim(v) {
  if (mode !== 'play' || match.phase !== 'play') return;
  const p = match.players[match.controlledIdx];
  if (!p || match.ball.owner !== p) return;
  const { scale, ox, oy } = v;
  const sx = ox + p.x * scale, sy = oy + p.y * scale;
  const a = aimTarget();
  const ang = Math.atan2(a.y, a.x);
  aimAngle = ang;
  ctx.save();
  ctx.strokeStyle = charging ? '#facc15' : 'rgba(250,204,21,0.85)';
  ctx.lineWidth = charging ? 3 : 2;
  ctx.setLineDash([6, 6]);
  ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx + Math.cos(ang) * (70 + charge * 60), sy + Math.sin(ang) * (70 + charge * 60)); ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
  if (charging) {
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    roundRect(sx - 30, sy - 42, 60, 9, 4); ctx.fill();
    ctx.fillStyle = charge > 0.62 ? '#ef4444' : '#facc15';
    roundRect(sx - 28, sy - 40, 56 * charge, 5, 2); ctx.fill();
  }
}

function drawParticles(v) {
  const { scale, ox, oy } = v;
  for (const pt of match.particles) {
    const a = 1 - pt.t / (pt.life || 0.3);
    if (pt.kind === 'confetti') {
      ctx.fillStyle = ['#f59e0b', '#38bdf8', '#f472b6', '#a3e635', '#f8fafc'][Math.floor(pt.x + pt.t * 7) % 5];
      ctx.globalAlpha = Math.max(0, a);
      ctx.fillRect(ox + pt.x * scale - 3, oy + pt.y * scale - 3, 6, 6);
    } else {
      ctx.fillStyle = '#4ade80';
      ctx.globalAlpha = Math.max(0, a) * 0.8;
      ctx.beginPath(); ctx.arc(ox + pt.x * scale, oy + pt.y * scale, 3, 0, Math.PI * 2); ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
}

function drawHUD(v) {
  const { W, hudH } = v;
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, W, hudH);
  ctx.fillStyle = '#f97316';
  ctx.fillRect(0, hudH - 3, W, 3);
  const s = matchSummary(match);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const cx = W / 2;
  ctx.fillStyle = '#fff';
  ctx.font = `bold ${Math.round(hudH * 0.52)}px system-ui, sans-serif`;
  ctx.fillText(`${TEAM_NAMES[0]}  ${s.score[0]} — ${s.score[1]}  ${TEAM_NAMES[1]}`, cx, hudH * 0.42);
  ctx.font = `${Math.round(hudH * 0.3)}px system-ui, sans-serif`;
  ctx.fillStyle = '#fde68a';
  const phaseLabel = match.phase === 'ended' ? 'FULL TIME' : match.phase === 'celebrate' ? 'GOAL!' : fmtClock(match.clock);
  ctx.fillText(`⏱ ${phaseLabel}  •  ${DIFFS[difficulty].name.toUpperCase()}  •  ${s.possession[0]}%–${s.possession[1]}% possession`, cx, hudH * 0.8);
  // Left: match title. Right: sound + controls.
  ctx.textAlign = 'left';
  ctx.fillStyle = '#fdba74';
  ctx.font = `bold ${Math.round(hudH * 0.36)}px system-ui, sans-serif`;
  ctx.fillText('🌇 SUNSET DERBY', 14, hudH * 0.5);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#cbd5e1';
  ctx.font = `${Math.round(hudH * 0.3)}px system-ui, sans-serif`;
  ctx.fillText(sounds.muted ? 'M: sound OFF' : 'M: sound ON  •  P: pause  •  R: restart', W - 14, hudH * 0.5);
  // Event ticker.
  if (match.eventT > 0 && mode === 'play') {
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(15,23,42,0.82)';
    const tw = Math.min(560, W - 40);
    roundRect(cx - tw / 2, hudH + 8, tw, 26, 13); ctx.fill();
    ctx.fillStyle = '#fef3c7';
    ctx.font = `bold 14px system-ui, sans-serif`;
    ctx.fillText(match.lastEvent, cx, hudH + 22);
  }
  // Stamina + hint.
  if (mode === 'play') {
    const p = match.players[match.controlledIdx];
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(15,23,42,0.75)';
    roundRect(12, v.H - 52, 190, 40, 8); ctx.fill();
    ctx.fillStyle = '#e2e8f0'; ctx.font = '12px system-ui, sans-serif';
    ctx.fillText(`You: ${p ? p.name : ''} (#${p ? p.idx + 1 : ''})  •  Sprint (Shift)`, 20, v.H - 38);
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    roundRect(20, v.H - 30, 150, 7, 3); ctx.fill();
    ctx.fillStyle = p && p.stamina > 0.25 ? '#4ade80' : '#facc15';
    roundRect(20, v.H - 30, 150 * (p ? p.stamina : 0), 7, 3); ctx.fill();
    if (hintT > 0) {
      ctx.textAlign = 'right';
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.font = '13px system-ui, sans-serif';
      ctx.fillText('WASD / arrows move • Mouse aims • Hold click / Space to charge, release to shoot • X passes • Right-click shoots on goal', W - 14, v.H - 20);
    }
  }
}

function drawGoalBanner(v) {
  if (match.phase !== 'celebrate') return;
  const { W, H } = v;
  ctx.save();
  ctx.translate(W / 2, H * 0.38);
  const pop = 1 + Math.sin(Math.min(1, (2.6 - match.phaseT) * 3)) * 0.06;
  ctx.scale(pop, pop);
  ctx.fillStyle = 'rgba(15,23,42,0.88)';
  roundRect(-190, -44, 380, 88, 16); ctx.fill();
  ctx.strokeStyle = '#facc15'; ctx.lineWidth = 3; roundRect(-190, -44, 380, 88, 16); ctx.stroke();
  ctx.fillStyle = '#facc15';
  ctx.font = 'bold 44px system-ui, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('GOAL!', 0, -12);
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 20px system-ui, sans-serif';
  ctx.fillText(`${TEAM_NAMES[0]} ${match.score[0]} — ${match.score[1]} ${TEAM_NAMES[1]}`, 0, 22);
  ctx.restore();
}

function drawTitle(v) {
  const { W, H } = v;
  ctx.fillStyle = 'rgba(15,23,42,0.62)';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fde68a';
  ctx.font = `bold ${Math.round(Math.min(64, W * 0.06))}px system-ui, sans-serif`;
  ctx.fillText('SUNSET DERBY', W / 2, H * 0.24);
  ctx.fillStyle = '#fff';
  ctx.font = `${Math.round(Math.min(20, W * 0.02))}px system-ui, sans-serif`;
  ctx.fillText('Five-a-side football at golden hour — Foxes vs Herons, two minutes, winner takes the sunset.', W / 2, H * 0.24 + 42);
  buttons = [];
  const bw = 170, bh = 52, gap = 18, total = bw * 3 + gap * 2;
  let bx = W / 2 - total / 2;
  const by = H * 0.48;
  DIFFS.forEach((d, i) => {
    const sel = difficulty === i;
    ctx.fillStyle = sel ? '#f97316' : 'rgba(255,255,255,0.92)';
    roundRect(bx, by, bw, bh, 12); ctx.fill();
    ctx.strokeStyle = sel ? '#fde68a' : '#cbd5e1'; ctx.lineWidth = sel ? 3 : 1.5; roundRect(bx, by, bw, bh, 12); ctx.stroke();
    ctx.fillStyle = sel ? '#fff' : '#0f172a';
    ctx.font = 'bold 18px system-ui, sans-serif';
    ctx.fillText(d.name, bx + bw / 2, by + 20);
    ctx.font = '12px system-ui, sans-serif';
    ctx.fillStyle = sel ? '#fef3c7' : '#475569';
    ctx.fillText(d.tag, bx + bw / 2, by + 38);
    buttons.push({ x: bx, y: by, w: bw, h: bh, action: () => startMatch(i) });
    bx += bw + gap;
  });
  ctx.fillStyle = '#e2e8f0';
  ctx.font = '15px system-ui, sans-serif';
  ctx.fillText('WASD / arrows — move    •    Mouse — aim    •    Hold click or Space — charge a shot, release to shoot', W / 2, by + 92);
  ctx.fillText('X — pass to a teammate    •    Right-click — shoot on goal    •    Shift — sprint    •    Tab — switch player    •    P — pause', W / 2, by + 116);
  ctx.fillStyle = '#facc15';
  ctx.font = 'bold 19px system-ui, sans-serif';
  ctx.fillText('Click a difficulty, or press Enter to kick off', W / 2, by + 152);
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '13px system-ui, sans-serif';
  ctx.fillText('Original game — no real clubs or players. Sound is synthesized in the browser; nothing loads over the network.', W / 2, H - 18);
}

function drawPause(v) {
  const { W, H } = v;
  ctx.fillStyle = 'rgba(15,23,42,0.7)';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 44px system-ui, sans-serif';
  ctx.fillText('PAUSED', W / 2, H / 2 - 20);
  ctx.font = '17px system-ui, sans-serif';
  ctx.fillStyle = '#e2e8f0';
  ctx.fillText('Press P or click to resume  •  R restarts the match', W / 2, H / 2 + 22);
  buttons = [{ x: W / 2 - 90, y: H / 2 + 44, w: 180, h: 44, action: () => { mode = 'play'; } }];
  ctx.fillStyle = '#f97316';
  roundRect(W / 2 - 90, H / 2 + 44, 180, 44, 10); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.font = 'bold 17px system-ui, sans-serif';
  ctx.fillText('Resume', W / 2, H / 2 + 66);
}

function drawEnded(v) {
  const { W, H } = v;
  const s = matchSummary(match);
  const winner = s.score[0] === s.score[1] ? 'A DRAW UNDER THE SUNSET' : s.score[0] > s.score[1] ? 'FOXES WIN THE DERBY!' : 'HERONS WIN THE DERBY!';
  ctx.fillStyle = 'rgba(15,23,42,0.72)';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fde68a';
  ctx.font = `bold ${Math.round(Math.min(46, W * 0.045))}px system-ui, sans-serif`;
  ctx.fillText('FULL TIME', W / 2, H * 0.26);
  ctx.fillStyle = '#fff';
  ctx.font = `bold ${Math.round(Math.min(30, W * 0.03))}px system-ui, sans-serif`;
  ctx.fillText(winner, W / 2, H * 0.26 + 44);
  ctx.font = `bold 34px system-ui, sans-serif`;
  ctx.fillText(`${TEAM_FULL[0]}  ${s.score[0]} — ${s.score[1]}  ${TEAM_FULL[1]}`, W / 2, H * 0.5);
  ctx.font = '16px system-ui, sans-serif';
  ctx.fillStyle = '#e2e8f0';
  ctx.fillText(`Shots  ${s.shots[0]} — ${s.shots[1]}    •    Tackles  ${s.tackles[0]} — ${s.tackles[1]}    •    Possession  ${s.possession[0]}% — ${s.possession[1]}%`, W / 2, H * 0.5 + 40);
  buttons = [{ x: W / 2 - 110, y: H * 0.5 + 64, w: 220, h: 48, action: () => startMatch(difficulty) }];
  ctx.fillStyle = '#f97316';
  roundRect(W / 2 - 110, H * 0.5 + 64, 220, 48, 12); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.font = 'bold 18px system-ui, sans-serif';
  ctx.fillText('Play again  (R)', W / 2, H * 0.5 + 88);
}

function render() {
  const v = view();
  const shakeX = match.shake > 0 ? (Math.random() - 0.5) * match.shake * 6 : 0;
  const shakeY = match.shake > 0 ? (Math.random() - 0.5) * match.shake * 6 : 0;
  ctx.save();
  ctx.translate(shakeX, shakeY);
  drawPitch(v);
  // Draw players sorted by y so lower players overlap upper ones.
  const sorted = [...match.players].sort((a, b) => a.y - b.y);
  for (const p of sorted) drawPlayer(v, p, mode === 'play' && match.players[match.controlledIdx] === p);
  drawBall(v);
  drawParticles(v);
  drawAim(v);
  ctx.restore();
  drawHUD(v);
  drawGoalBanner(v);
  if (mode === 'title') drawTitle(v);
  else if (mode === 'pause') drawPause(v);
  else if (mode === 'ended') drawEnded(v);
  if (mode !== 'title') buttons = mode === 'pause' || mode === 'ended' ? buttons : [];
}

function loop(ts) {
  if (!lastTs) lastTs = ts;
  let dt = Math.min(0.05, (ts - lastTs) / 1000);
  lastTs = ts;
  acc += dt;
  const fixed = 1 / 60;
  while (acc >= fixed) { step(fixed); acc -= fixed; }
  render();
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

// Shot presets for real-render screenshots: ?shot=start|play|end.
// Each still runs the game's own code; the presets only choose the
// opening scene so a still frame can show each phase of a match.
(function applyShotPreset() {
  const q = new URLSearchParams(location.search);
  const shot = q.get('shot');
  if (!shot) return;
  if (shot === 'play') {
    startMatch(1);
    // Mid-action: ball loose near the Herons' goal, Foxes pressing.
    match.ball.owner = null;
    match.ball.x = PITCH.right - 190; match.ball.y = PITCH.cy - 24;
    match.ball.vx = 120; match.ball.vy = 20;
    const fw = match.players.find((p) => p.team === 0 && p.role === 'FW');
    fw.x = PITCH.right - 260; fw.y = PITCH.cy - 10;
    const mf = match.players.find((p) => p.team === 0 && p.role === 'MF');
    mf.x = PITCH.right - 330; mf.y = PITCH.cy + 50;
    match.controlledIdx = match.players.indexOf(fw);
    match.score = [1, 0];
    match.clock = 74;
    match.possession = [26, 20];
    match.lastEvent = 'Foxes pressing — Agus is through on goal!';
    match.eventT = 6;
  } else if (shot === 'end') {
    startMatch(1);
    match.score = [2, 1];
    match.clock = 0;
    match.phase = 'ended';
    match.lastEvent = 'Full time — Foxes take the derby!';
    match.eventT = 6;
    mode = 'ended';
  }
})();

// ---- Test hooks (develop-web-game contract) ----
window.render_game_to_text = function () {
  const s = matchSummary(match);
  const b = match.ball;
  const p = match.players[match.controlledIdx];
  return JSON.stringify({
    mode, phase: match.phase,
    score: s.score, clock: Math.round(match.clock),
    ball: { x: Math.round(b.x), y: Math.round(b.y), vx: Math.round(b.vx), vy: Math.round(b.vy), owner: b.owner ? b.owner.name : null },
    controlled: p ? { name: p.name, x: Math.round(p.x), y: Math.round(p.y) } : null,
    players: match.players.length,
    shots: s.shots, possession: s.possession,
    lastEvent: match.lastEvent,
    difficulty: DIFFS[difficulty].name,
  });
};
window.advanceTime = function (ms) {
  const steps = Math.max(1, Math.round(ms / (1000 / 60)));
  for (let i = 0; i < steps; i++) step(1 / 60);
  render();
};
window.__soccer = {
  get state() { return { mode, match }; },
  start: (d) => startMatch(d === undefined ? 1 : d),
  setClock: (s) => { match.clock = s; },
  forceGoal: (team) => {
    match.ball.owner = null;
    match.ball.x = team === 0 ? PITCH.right + 10 : PITCH.left - 10;
    match.ball.y = PITCH.cy;
    match.ball.vx = team === 0 ? 80 : -80;
    updateMatch(match, 1 / 60, { mx: 0, my: 0, sprint: false }, onSound);
  },
  getMode: () => mode,
};
