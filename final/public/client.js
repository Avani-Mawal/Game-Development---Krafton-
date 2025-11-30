// public/client.js
// Client with interpolation, prediction, animated coins, and gameOver overlay support

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const scoresEl = document.getElementById('scores');

const overlayEl = document.getElementById('gameOverOverlay');
const winnerTextEl = document.getElementById('winnerText');
const continueBtn = document.getElementById('continueBtn');

const MAP_W = canvas.width, MAP_H = canvas.height;
const PLAYER_RADIUS = 16;
const COIN_RADIUS = 12;

let ws;
let clientId = null;
let players = {};
let coins = {};
let local = { id: null, x: MAP_W/2, y: MAP_H/2, vx:0, vy:0, score:0, color:'#fff' };
let inputState = { up:false, down:false, left:false, right:false };
let lastSend = performance.now();
let inputSeq = 0;
let pendingInputs = [];
let snapshotBuffer = [];
let interpolationDelay = 200; // ms

let gameActive = true; // false when gameOver

// connect websocket
function connect() {
  const proto = (location.protocol === 'https:') ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}/ws`);
  ws.onopen = () => { statusEl.textContent = 'Connected. Waiting for server welcome...'; };
  ws.onmessage = (ev) => { const msg = JSON.parse(ev.data); handleServerMessage(msg); };
  ws.onclose = () => statusEl.textContent = 'Disconnected';
  ws.onerror = (e) => console.warn('WebSocket error', e);
}
connect();

// server message handler
function handleServerMessage(msg) {
  if (!msg) return;
  if (msg.type === 'welcome') {
    clientId = msg.id;
    const chosenColor = randomColor();
    send({ type: 'join', name: `${clientId.slice(0,4)}`, color: chosenColor });
    local.id = clientId; local.color = chosenColor;
    statusEl.textContent = 'Joined. Lobby (auto-start on 2 players).';
  } else if (msg.type === 'snapshot') {
    snapshotBuffer.push(msg);
    while (snapshotBuffer.length > 80) snapshotBuffer.shift();
  } else if (msg.type === 'coinSpawn') {
    coins[msg.coin.id] = msg.coin;
  } else if (msg.type === 'coinPicked') {
    coins = msg.coins || {};
    applyPlayersFromServer(msg.players || {});
  } else if (msg.type === 'playerLeft') {
    delete players[msg.id];
    if (msg.players) applyPlayersFromServer(msg.players);
  } else if (msg.type === 'lobbyUpdate') {
    statusEl.textContent = `Players in lobby: ${msg.playersCount}`;
  } else if (msg.type === 'inputAck') {
    const ack = msg.inputSeq;
    pendingInputs = pendingInputs.filter(i => i.seq > ack);
  } else if (msg.type === 'gameOver') {
    // show winner overlay
    gameActive = false;
    const winnerId = msg.winner;
    let winnerName = winnerId;
    if (msg.players && msg.players[winnerId] && msg.players[winnerId].name) winnerName = msg.players[winnerId].name;
    else if (players[winnerId] && players[winnerId].name) winnerName = players[winnerId].name;
    statusEl.textContent = `Game Over — Winner: ${winnerName}. Resetting shortly...`;
    showGameOverOverlay(`${winnerName} is the winner!`);
  } else if (msg.type === 'gameReset') {
    // hide overlay and resume
    gameActive = true;
    applyPlayersFromServer(msg.players || {});
    coins = msg.coins || {};
    statusEl.textContent = 'New match started!';
    pendingInputs = [];
    hideGameOverOverlay();
  }
}

function applyPlayersFromServer(pList) {
  for (const id in pList) {
    const ps = pList[id];
    players[id] = Object.assign(players[id] || {}, ps);
  }
  for (const id in players) if (!pList[id]) delete players[id];
}

function send(obj) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  ws.send(JSON.stringify(obj));
}

function sendInput() {
  if (!gameActive) return; // do not send during game over
  const now = performance.now();
  const dt = Math.min(0.1, (now - lastSend) / 1000 || 1/60);
  lastSend = now;
  inputSeq++;
  const msg = {
    type: 'input',
    inputSeq,
    up: inputState.up,
    down: inputState.down,
    left: inputState.left,
    right: inputState.right,
    dt
  };
  pendingInputs.push(Object.assign({ seq: inputSeq }, msg));
  send(msg);
}

window.addEventListener('keydown', e => {
  if (!gameActive) return;
  if (e.key === 'ArrowUp' || e.key === 'w') inputState.up = true;
  if (e.key === 'ArrowDown' || e.key === 's') inputState.down = true;
  if (e.key === 'ArrowLeft' || e.key === 'a') inputState.left = true;
  if (e.key === 'ArrowRight' || e.key === 'd') inputState.right = true;
});
window.addEventListener('keyup', e => {
  if (!gameActive) return;
  if (e.key === 'ArrowUp' || e.key === 'w') inputState.up = false;
  if (e.key === 'ArrowDown' || e.key === 's') inputState.down = false;
  if (e.key === 'ArrowLeft' || e.key === 'a') inputState.left = false;
  if (e.key === 'ArrowRight' || e.key === 'd') inputState.right = false;
});

setInterval(() => {
  sendInput();
  localPrediction(1/60);
}, 1000/60);

function localPrediction(dt) {
  let vx=0, vy=0;
  if (inputState.left) vx -= 1;
  if (inputState.right) vx += 1;
  if (inputState.up) vy -= 1;
  if (inputState.down) vy += 1;
  if (vx!==0 || vy!==0) { const len = Math.hypot(vx,vy); vx/=len; vy/=len; }
  const speed = 180;
  local.x += vx * speed * dt;
  local.y += vy * speed * dt;
  local.x = Math.max(PLAYER_RADIUS, Math.min(MAP_W-PLAYER_RADIUS, local.x));
  local.y = Math.max(PLAYER_RADIUS, Math.min(MAP_H-PLAYER_RADIUS, local.y));
}

let lastRender = performance.now();
function render() {
  const now = performance.now();
  lastRender = now;
  const renderTime = Date.now() - interpolationDelay;

  let s0 = null, s1 = null;
  for (let i = 0; i < snapshotBuffer.length; i++) {
    const s = snapshotBuffer[i];
    if (s.t <= renderTime) s0 = s;
    if (s.t > renderTime) { s1 = s; break; }
  }

  if (s0 && s1) {
    const alpha = (renderTime - s0.t) / (s1.t - s0.t);
    for (const id in s0.players) {
      const p0 = s0.players[id];
      const p1 = s1.players[id] || p0;
      if (!players[id]) players[id] = {};
      players[id].x = lerp(p0.x||0, p1.x||0, alpha);
      players[id].y = lerp(p0.y||0, p1.y||0, alpha);
      players[id].score = p1.score;
      players[id].color = p1.color;
      players[id].name = p1.name;
    }
    coins = s1.coins || {};
  } else if (snapshotBuffer.length > 0) {
    const last = snapshotBuffer[snapshotBuffer.length-1];
    applyPlayersFromServer(last.players || {});
    coins = last.coins || {};
  }

  if (players[local.id]) {
    const serverP = players[local.id];
    const dx = serverP.x - local.x;
    const dy = serverP.y - local.y;
    const d2 = dx*dx + dy*dy;
    if (d2 > 2500) {
      local.x = serverP.x; local.y = serverP.y;
    } else {
      local.x += dx * 0.1;
      local.y += dy * 0.1;
    }
    local.score = serverP.score;
  }

  ctx.clearRect(0,0,MAP_W,MAP_H);

  // draw coins (animated)
  for (const id in coins) { const c = coins[id]; drawCoin(c.x, c.y, id); }

  // draw other players
  for (const id in players) { if (id === local.id) continue; const p = players[id]; drawPlayer(p.x, p.y, p.color, p.name); }

  // draw local player (predicted)
  drawPlayer(local.x, local.y, local.color, 'You');

  renderScores();
  requestAnimationFrame(render);
}
requestAnimationFrame(render);

function drawPlayer(x,y,color,name) {
  ctx.save();
  ctx.translate(x,y);

  // Player circle
  ctx.beginPath();
  ctx.fillStyle = color || '#ffffff';
  ctx.arc(0,0,PLAYER_RADIUS,0,Math.PI*2);
  ctx.fill();

  // Player name (WHITE)
  ctx.fillStyle = '#ffffff';
  ctx.font = '12px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(name || '', 0, -PLAYER_RADIUS - 8);

  ctx.restore();
}

// deterministic per-coin phase
function idPhase(id) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return (h >>> 0) / 0xffffffff;
}

function drawCoin(x, y, id) {
  const bobAmplitude = 6;
  const bobPeriod = 900;
  const rotationSpeed = 0.004;
  const coinRadius = COIN_RADIUS;

  const now = performance.now();
  const phase = idPhase(id) * Math.PI * 2;
  const bob = Math.sin((now / bobPeriod) * Math.PI * 2 + phase) * bobAmplitude;
  const rot = (now * rotationSpeed + idPhase(id)*10) % (Math.PI*2);

  const vy = y + bob;

  ctx.save();
  ctx.translate(x, vy);
  ctx.rotate(rot);

  const g = ctx.createRadialGradient(-coinRadius*0.3, -coinRadius*0.3, coinRadius*0.1, 0, 0, coinRadius);
  g.addColorStop(0, '#fff7d6');
  g.addColorStop(0.3, '#ffe082');
  g.addColorStop(1, '#f39c12');
  ctx.beginPath();
  ctx.fillStyle = g;
  ctx.arc(0, 0, coinRadius, 0, Math.PI * 2);
  ctx.fill();

  ctx.beginPath();
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(139,92,2,0.9)';
  ctx.arc(0, 0, coinRadius-1.5, 0, Math.PI * 2);
  ctx.stroke();

  ctx.save();
  ctx.rotate(-rot * 1.5);
  ctx.beginPath();
  ctx.scale(1.6, 1);
  ctx.globalAlpha = 0.85;
  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  ctx.ellipse(0, -coinRadius*0.25, coinRadius*0.25, coinRadius*0.08, 0, 0, Math.PI*2);
  ctx.fill();
  ctx.restore();

  const trailOffset = -Math.sign(Math.sin((now / bobPeriod) * Math.PI * 2 + phase)) * 6;
  ctx.beginPath();
  ctx.globalAlpha = 0.12;
  ctx.fillStyle = '#ffd166';
  ctx.arc(0, trailOffset, coinRadius*0.9, 0, Math.PI*2);
  ctx.fill();
  ctx.globalAlpha = 1;

  ctx.restore();
}

function renderScores() {
  const scoreList = [];
  for (const id in players) scoreList.push({ id, name: players[id].name || id, score: players[id].score || 0, color: players[id].color });
  if (!players[local.id]) scoreList.push({ id: local.id, name: 'You', score: local.score||0, color: local.color });
  scoreList.sort((a,b) => b.score - a.score);
  scoresEl.innerHTML = scoreList.map(s => `<div style="display:flex;gap:8px;align-items:center"><div style="width:14px;height:14px;background:${s.color};border-radius:3px"></div><div>${s.name}: ${s.score}</div></div>`).join('');
}

function lerp(a,b,t){ return a + (b-a)*t; }
function randomColor() { const cs = ['#3b82f6','#ef4444','#10b981','#f59e0b','#8b5cf6']; return cs[Math.floor(Math.random()*cs.length)]; }

// overlay helpers
function showGameOverOverlay(message) {
  if (winnerTextEl) winnerTextEl.textContent = message;
  if (overlayEl) { overlayEl.classList.add('show'); overlayEl.setAttribute('aria-hidden','false'); }
}
function hideGameOverOverlay() {
  if (overlayEl) { overlayEl.classList.remove('show'); overlayEl.setAttribute('aria-hidden','true'); }
}

// Continue button dismisses overlay locally (server reset will still control match)
if (continueBtn) continueBtn.addEventListener('click', () => { hideGameOverOverlay(); });

