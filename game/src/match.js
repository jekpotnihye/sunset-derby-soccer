// Sunset Derby — match simulation: formations, ball physics, AI.
// World units: the pitch is 1000 x 500, goals sit just outside each end.
// Home (Sunset Foxes, orange) attack right; away (Harbor Herons, teal)
// attack left. One match object owns every moving thing; rendering and
// input live in main.js and only read / steer this state.

export const PITCH = { left: 30, right: 1030, top: 30, bottom: 530, cx: 530, cy: 280 };
export const GOAL_HALF = 58;
export const GOAL_DEPTH = 24;
export const BALL_R = 9;
export const MATCH_LENGTH = 120;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const len = (x, y) => Math.hypot(x, y) || 1;

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const HOME_NAMES = ['Rani', 'Bima', 'Sari', 'Dewa', 'Agus'];
const AWAY_NAMES = ['Luna', 'Milo', 'Tara', 'Kiko', 'Nara'];
const HOME_SKINS = ['#f2c89b', '#8a5a3b', '#f7d7b0', '#6b4226', '#e8b184'];
const AWAY_SKINS = ['#f2c89b', '#5a3a26', '#f7d7b0', '#8a5a3b', '#e8b184'];

function makePlayer(team, idx, role, hx, hy, color, gkColor) {
  return {
    team, idx, role, name: (team === 0 ? HOME_NAMES : AWAY_NAMES)[idx],
    skin: (team === 0 ? HOME_SKINS : AWAY_SKINS)[idx],
    x: hx, y: hy, hx, hy, vx: 0, vy: 0,
    face: team === 0 ? 0 : Math.PI,
    speed: role === 'GK' ? 185 : 205,
    color, gkColor, isGK: role === 'GK',
    stamina: 1, tackleCd: 0, stun: 0, holdT: 0, kickCd: 0,
    anim: Math.random() * 6,
  };
}

export function createMatch(difficulty) {
  const diff = difficulty || 1; // 0 friendly, 1 derby, 2 cup
  const m = {
    difficulty: diff,
    aiSpeed: [0.86, 1.0, 1.13][diff],
    aiReact: [0.75, 1.0, 1.2][diff],
    clock: MATCH_LENGTH,
    score: [0, 0],
    shots: [0, 0],
    tackles: [0, 0],
    possession: [0, 0],
    phase: 'play', // play | celebrate | ended
    phaseT: 0,
    lastEvent: 'Kick off! Foxes vs Herons under the sunset.',
    eventT: 0,
    goalScorer: null,
    players: [],
    ball: { x: PITCH.cx, y: PITCH.cy, vx: 0, vy: 0, owner: null, spin: 0, lastTouch: 0, kickCd: 0 },
    controlledIdx: 6, // players are interleaved home/away; 6 is the home midfielder
    celebrateTeam: -1,
    rng: mulberry32(20261207),
    particles: [],
    shake: 0,
  };
  const spots = [
    // GK, DF, DF, MF, FW — home x mirrored for away
    { role: 'GK', x: 78, y: 280 },
    { role: 'DF', x: 250, y: 150 },
    { role: 'DF', x: 250, y: 410 },
    { role: 'MF', x: 470, y: 280 },
    { role: 'FW', x: 640, y: 280 },
  ];
  for (let i = 0; i < 5; i++) {
    const s = spots[i];
    m.players.push(makePlayer(0, i, s.role, s.x, s.y, '#f97316', '#facc15'));
    m.players.push(makePlayer(1, i, s.role, 1060 - s.x, s.y, '#0d9488', '#a855f7'));
  }
  m.ball.owner = m.players[6]; // home midfielder starts with the ball
  m.players[6].holdT = 0;
  return m;
}

export function formationSpot(p, ball, hasBall) {
  // Home spots shift toward the ball / attack; away spots mirror.
  const shift = clamp((ball.x - PITCH.cx) / PITCH.cx, -1, 1) * (hasBall ? 90 : 55);
  const attack = p.team === 0 ? 1 : -1;
  let x = p.hx + shift * attack;
  let y = p.hy + clamp((ball.y - PITCH.cy) / PITCH.cy, -1, 1) * 42;
  if (p.isGK) { x = p.hx + shift * attack * 0.25; y = clamp(ball.y, PITCH.cy - 52, PITCH.cy + 52); }
  return { x, y };
}

function steer(p, tx, ty, dt, maxSpeed) {
  const dx = tx - p.x, dy = ty - p.y;
  const d = len(dx, dy);
  if (d < 4) { p.vx *= 0.8; p.vy *= 0.8; return; }
  const want = Math.min(maxSpeed, 90 + d * 1.4);
  const ax = (dx / d) * want, ay = (dy / d) * want;
  const k = 1 - Math.exp(-dt * 6);
  p.vx += (ax - p.vx) * k;
  p.vy += (ay - p.vy) * k;
  if (len(p.vx, p.vy) > 6) p.face = Math.atan2(p.vy, p.vx);
}

function movePlayer(p, dt) {
  p.x = clamp(p.x + p.vx * dt, PITCH.left + 8, PITCH.right - 8);
  p.y = clamp(p.y + p.vy * dt, PITCH.top + 8, PITCH.bottom - 8);
  p.anim += dt * (2 + len(p.vx, p.vy) / 60);
  p.tackleCd = Math.max(0, p.tackleCd - dt);
  p.stun = Math.max(0, p.stun - dt);
  p.kickCd = Math.max(0, p.kickCd - dt);
}

export function nearestToBall(players, team, ball) {
  let best = null, bd = 1e9;
  for (const p of players) {
    if (team !== undefined && p.team !== team) continue;
    const d = dist(p, ball);
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}

export function kickBall(m, player, dirX, dirY, power, onSound) {
  const b = m.ball;
  if (b.owner !== player) return false;
  const d = len(dirX, dirY);
  const speed = 380 + 340 * clamp(power, 0, 1);
  b.vx = (dirX / d) * speed;
  b.vy = (dirY / d) * speed;
  b.owner = null;
  b.kickCd = 0.28;
  b.lastTouch = player.team;
  player.kickCd = 0.22;
  player.holdT = 0;
  m.particles.push({ x: b.x, y: b.y, kind: 'kick', t: 0 });
  if (onSound) onSound('kick', clamp(power, 0, 1));
  return true;
}

export function passToTeammate(m, player, onSound) {
  const mates = m.players.filter((p) => p.team === player.team && p !== player && !p.isGK);
  let best = null, bs = -1e9;
  const attack = player.team === 0 ? 1 : -1;
  for (const q of mates) {
    const score = (q.x - player.x) * attack * 1.6 - dist(q, player) * 0.55 + (q.role === 'FW' ? 30 : 0);
    if (score > bs) { bs = score; best = q; }
  }
  if (!best) return false;
  const dx = best.x - player.x, dy = best.y - player.y;
  const d = len(dx, dy);
  return kickBall(m, player, dx / d, dy / d, clamp(d / 700, 0.15, 0.55), onSound);
}

function resetKickoff(m, concedingTeam) {
  for (const p of m.players) { p.x = p.hx; p.y = p.hy; p.vx = 0; p.vy = 0; p.stun = 0; p.tackleCd = 0; }
  m.ball.x = PITCH.cx; m.ball.y = PITCH.cy; m.ball.vx = 0; m.ball.vy = 0; m.ball.kickCd = 0;
  const taker = m.players.find((p) => p.team === concedingTeam && p.role === 'MF');
  m.ball.owner = taker;
  m.controlledIdx = m.players.indexOf(m.players.find((p) => p.team === 0 && p.role === 'MF'));
}

function burst(m, x, y, kind, n) {
  for (let i = 0; i < n; i++) {
    const a = m.rng() * Math.PI * 2, s = 40 + m.rng() * 160;
    m.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 40, kind, t: 0, life: 0.7 + m.rng() * 0.6 });
  }
}

export function updateMatch(m, dt, input, onSound) {
  // input: {mx,my (move dir -1..1), sprint, controlled player} or null (AI only)
  m.eventT = Math.max(0, m.eventT - dt);
  m.shake = Math.max(0, m.shake - dt * 3);
  for (const pt of m.particles) { pt.t += dt; if (pt.vx !== undefined) { pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.vy += 220 * dt; } }
  m.particles = m.particles.filter((p) => p.t < (p.life || 0.3));

  if (m.phase === 'celebrate') {
    m.phaseT -= dt;
    // players jog gently toward the scorer during the celebration
    for (const p of m.players) {
      const tgt = m.goalScorer || m.ball;
      if (p.team === m.celebrateTeam && p !== m.goalScorer) steer(p, tgt.x + (m.rng() - 0.5) * 60, tgt.y + (m.rng() - 0.5) * 60, dt, 90);
      movePlayer(p, dt);
    }
    if (m.phaseT <= 0) { resetKickoff(m, 1 - m.celebrateTeam); m.phase = 'play'; }
    return;
  }
  if (m.phase === 'ended') {
    for (const p of m.players) { p.vx *= 0.92; p.vy *= 0.92; movePlayer(p, dt); }
    return;
  }

  // Clock runs only while the ball is in play.
  m.clock -= dt;
  const owner = m.ball.owner;
  if (owner) m.possession[owner.team] += dt;
  if (m.clock <= 0) {
    m.clock = 0;
    m.ball.vx = 0; m.ball.vy = 0;
    m.phase = 'ended';
    m.lastEvent = m.score[0] === m.score[1] ? 'Full time — honours even!' : (m.score[0] > m.score[1] ? 'Full time — Foxes take the derby!' : 'Full time — Herons take the derby!');
    m.eventT = 6;
    if (onSound) onSound('fulltime');
    return;
  }

  const b = m.ball;
  const homeHas = owner && owner.team === 0;
  const awayHas = owner && owner.team === 1;

  // --- Controlled (human) player ---
  const controlled = m.players[m.controlledIdx];
  if (controlled && controlled.team === 0 && controlled.stun <= 0) {
    if (input && (input.mx !== 0 || input.my !== 0)) {
      const sprinting = input.sprint && controlled.stamina > 0.05;
      const max = sprinting ? 292 : 212;
      if (sprinting) controlled.stamina = Math.max(0, controlled.stamina - dt * 0.34);
      const k = 1 - Math.exp(-dt * 7.5);
      controlled.vx += (input.mx * max - controlled.vx) * k;
      controlled.vy += (input.my * max - controlled.vy) * k;
      controlled.face = Math.atan2(input.my, input.mx);
    } else {
      controlled.vx *= Math.exp(-dt * 7);
      controlled.vy *= Math.exp(-dt * 7);
    }
    controlled.stamina = Math.min(1, controlled.stamina + dt * 0.16);
  }

  // --- AI for everyone else ---
  for (const p of m.players) {
    if (p === controlled && p.team === 0) continue;
    if (p.stun > 0) { p.vx *= 0.9; p.vy *= 0.9; continue; }
    const isAI = p.team === 1 || p !== controlled;
    if (!isAI) continue;
    const speedMul = p.team === 1 ? m.aiSpeed : 0.97;
    const myBall = owner === p;
    if (myBall) {
      // Dribble upfield, veer away from the nearest opponent.
      p.holdT += dt;
      const attack = p.team === 0 ? 1 : -1;
      const goalX = attack === 1 ? PITCH.right - 40 : PITCH.left + 40;
      let tx = goalX, ty = PITCH.cy + Math.sin(p.anim * 0.7) * 40;
      const opp = nearestToBall(m.players.filter((q) => q.team !== p.team), undefined, p);
      if (opp && dist(opp, p) < 90) { ty = p.y + (p.y < opp.y ? -70 : 70); }
      if (p.isGK) { tx = p.hx; ty = p.hy; }
      steer(p, tx, ty, dt, 178 * speedMul);
      // AI shoots when close to goal, passes when crowded.
      const goalDist = Math.abs(goalX - p.x);
      if (!p.isGK && goalDist < 180 && Math.abs(p.y - PITCH.cy) < 120 && p.kickCd <= 0) {
        const gy = PITCH.cy + (p.y < PITCH.cy ? 34 : -34);
        m.shots[p.team]++;
        kickBall(m, p, goalX - p.x, gy - p.y, clamp(1 - goalDist / 320, 0.45, 1), onSound);
      } else if (!p.isGK && p.holdT > 1.6 && p.kickCd <= 0) {
        if (passToTeammate(m, p, onSound)) p.holdT = 0;
      } else if (p.isGK && p.holdT > 0.9 && p.kickCd <= 0) {
        const dx = (attack === 1 ? 1 : -1) * 300, dy = (m.rng() - 0.5) * 200;
        kickBall(m, p, dx, dy, 0.7, onSound);
      }
    } else if (p.isGK) {
      const goalX = p.team === 0 ? PITCH.left + 22 : PITCH.right - 22;
      const danger = Math.abs(b.x - goalX) < 260;
      if (danger && (!owner || owner.team !== p.team)) {
        steer(p, b.x, clamp(b.y, PITCH.cy - 58, PITCH.cy + 58), dt, 215 * speedMul);
      } else {
        steer(p, goalX, clamp(b.y, PITCH.cy - 50, PITCH.cy + 50), dt, 150 * speedMul);
      }
    } else {
      const teamHas = (p.team === 0 && homeHas) || (p.team === 1 && awayHas);
      const spot = formationSpot(p, b, teamHas);
      const closest = nearestToBall(m.players.filter((q) => q.team === p.team && !q.isGK), undefined, b);
      const chase = closest === p && (!owner || owner.team !== p.team);
      if (chase) {
        // Intercept point slightly ahead of the ball.
        steer(p, b.x + b.vx * 0.18, b.y + b.vy * 0.18, dt, 218 * speedMul);
      } else if (teamHas) {
        // Support run: push up, stay onside-ish, offer a lane.
        const attack = p.team === 0 ? 1 : -1;
        steer(p, spot.x + attack * 46, spot.y, dt, 168 * speedMul);
      } else {
        // Mark / hold shape, drift toward the ball's side.
        steer(p, spot.x, spot.y, dt, 165 * speedMul);
      }
    }
  }

  for (const p of m.players) movePlayer(p, dt);

  // --- Ball ---
  if (b.owner) {
    const o = b.owner;
    const fx = Math.cos(o.face), fy = Math.sin(o.face);
    const ahead = 17;
    b.x = o.x + fx * ahead;
    b.y = o.y + fy * ahead;
    const sp = len(o.vx, o.vy);
    b.vx = o.vx * 0.92; b.vy = o.vy * 0.92;
    b.spin += sp * dt * 0.06;
    o.holdT += dt;
    b.kickCd = Math.max(0, b.kickCd - dt);
  } else {
    b.x += b.vx * dt; b.y += b.vy * dt;
    const fr = Math.exp(-dt * 0.85);
    b.vx *= fr; b.vy *= fr;
    b.spin += len(b.vx, b.vy) * dt * 0.02;
    b.kickCd = Math.max(0, b.kickCd - dt);
    if (Math.abs(b.vx) < 4 && Math.abs(b.vy) < 4) { b.vx = 0; b.vy = 0; }

    // Top / bottom walls.
    if (b.y - BALL_R < PITCH.top) { b.y = PITCH.top + BALL_R; b.vy = Math.abs(b.vy) * 0.62; if (Math.abs(b.vy) > 60 && onSound) onSound('bounce'); }
    if (b.y + BALL_R > PITCH.bottom) { b.y = PITCH.bottom - BALL_R; b.vy = -Math.abs(b.vy) * 0.62; if (Math.abs(b.vy) > 60 && onSound) onSound('bounce'); }

    // Goal mouths / end walls, with posts.
    const inMouth = Math.abs(b.y - PITCH.cy) < GOAL_HALF - 4;
    if (b.x - BALL_R < PITCH.left) {
      if (inMouth && b.x < PITCH.left - 6) return scoreGoal(m, 1, onSound);
      if (!inMouth) { b.x = PITCH.left + BALL_R; b.vx = Math.abs(b.vx) * 0.6; }
      else if (Math.abs(b.y - (PITCH.cy - GOAL_HALF)) < 14 || Math.abs(b.y - (PITCH.cy + GOAL_HALF)) < 14) {
        b.vx = Math.abs(b.vx) * 0.55; b.vy *= -0.6;
        if (onSound) onSound('post');
      }
    }
    if (b.x + BALL_R > PITCH.right) {
      if (inMouth && b.x > PITCH.right + 6) return scoreGoal(m, 0, onSound);
      if (!inMouth) { b.x = PITCH.right - BALL_R; b.vx = -Math.abs(b.vx) * 0.6; }
      else if (Math.abs(b.y - (PITCH.cy - GOAL_HALF)) < 14 || Math.abs(b.y - (PITCH.cy + GOAL_HALF)) < 14) {
        b.vx = -Math.abs(b.vx) * 0.55; b.vy *= -0.6;
        if (onSound) onSound('post');
      }
    }
    // Inside the goal box the net stops the ball softly.
    if (b.x < PITCH.left - GOAL_DEPTH) { b.x = PITCH.left - GOAL_DEPTH; b.vx = 0; }
    if (b.x > PITCH.right + GOAL_DEPTH) { b.x = PITCH.right + GOAL_DEPTH; b.vx = 0; }

    // Pickup: nearest player in range takes a loose ball.
    if (b.kickCd <= 0) {
      const taker = nearestToBall(m.players, undefined, b);
      if (taker && dist(taker, b) < 24 && taker.kickCd <= 0) {
        b.owner = taker;
        taker.holdT = 0;
        taker.face = Math.atan2(b.y - taker.y, b.x - taker.x);
      }
    }
  }

  // Tackles: a defender touching the ball carrier wins it loose.
  if (b.owner) {
    const o = b.owner;
    for (const p of m.players) {
      if (p.team === o.team || p.tackleCd > 0 || p.stun > 0) continue;
      if (dist(p, o) < 30) {
        p.tackleCd = 0.7;
        m.tackles[p.team]++;
        b.owner = null;
        b.vx = (b.x - p.x) * 3.2 + p.vx * 0.4;
        b.vy = (b.y - p.y) * 3.2 + p.vy * 0.4;
        b.kickCd = 0.18;
        o.stun = 0.35;
        burst(m, b.x, b.y, 'grass', 6);
        if (onSound) onSound('tackle');
        break;
      }
    }
  }

  // Keep the human's controlled player on the home player nearest the ball.
  if (!b.owner || b.owner.team !== 0) {
    const best = nearestToBall(m.players.filter((p) => p.team === 0 && !p.isGK), undefined, b);
    if (best) {
      const ni = m.players.indexOf(best);
      if (ni !== m.controlledIdx && dist(best, b) < dist(m.players[m.controlledIdx], b) - 30) {
        m.controlledIdx = ni;
      }
    }
  } else if (b.owner.team === 0) {
    m.controlledIdx = m.players.indexOf(b.owner);
  }
}

function scoreGoal(m, team, onSound) {
  m.score[team]++;
  m.celebrateTeam = team;
  m.goalScorer = m.players.find((p) => p.team === team && p.role === 'FW') || m.players[team === 0 ? 4 : 9];
  m.phase = 'celebrate';
  m.phaseT = 2.6;
  m.lastEvent = team === 0 ? `GOAL! Foxes score — ${m.score[0]}–${m.score[1]}` : `GOAL! Herons score — ${m.score[0]}–${m.score[1]}`;
  m.eventT = 3;
  const gx = team === 0 ? PITCH.right : PITCH.left;
  burst(m, gx, PITCH.cy, 'confetti', 42);
  m.shake = 1;
  if (onSound) onSound('goal');
}

export function fmtClock(seconds) {
  const s = Math.max(0, Math.ceil(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export function matchSummary(m) {
  const total = Math.max(1, m.possession[0] + m.possession[1]);
  return {
    score: [...m.score],
    shots: [...m.shots],
    tackles: [...m.tackles],
    possession: [Math.round((m.possession[0] / total) * 100), Math.round((m.possession[1] / total) * 100)],
    clock: m.clock,
    phase: m.phase,
  };
}
