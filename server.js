// server.js
// Authoritative game server with WebSocket and express static hosting
// - listens on process.env.PORT || 3000
// - WebSocket path is /ws
// - simulated ~200ms latency for demo

const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const { v4: uuidv4 } = require('uuid');

const app = express();
app.use(express.static('public'));

const PORT = parseInt(process.env.PORT, 10) || 3000;
const HOST = 'localhost';

const server = http.createServer(app);

// Attach error handler so EADDRINUSE is printed helpfully
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use. Either stop the process using it or set PORT to a different value (e.g. PORT=3001 node server.js).`);
    process.exit(1);
  } else {
    console.error('Server error:', err);
    process.exit(1);
  }
});

const wss = new WebSocket.Server({ server, path: '/ws' });

server.listen(PORT, HOST, () => console.log(`Server running on http://${HOST}:${PORT}`));

// --- Game constants
const TICK_RATE = 20; // server ticks per second
const TICK_DT = 1 / TICK_RATE;
const MAP_W = 800;
const MAP_H = 600;
const PLAYER_SPEED = 180; // px/sec
const COIN_RADIUS = 12;
const PLAYER_RADIUS = 16;
const COIN_SPAWN_INTERVAL = 3000; // ms
const SIMULATED_LATENCY = 200; // ms

// Winning / match control
const WIN_SCORE = 10;       // first to this wins
let gameActive = true;      // when false, inputs & spawns are paused
const RESET_DELAY = 5000;   // ms before automatic reset after win

// --- Authoritative game state
let clients = {}; // clientId -> { ws, ready }
let players = {}; // clientId -> { id,x,y,vx,vy,lastInputSeq,score,color,name, pendingInput }
let coins = {};   // coinId -> { id,x,y }
let nextCoinSpawn = Date.now() + COIN_SPAWN_INTERVAL;
let tick = 0;
let resetTimeout = null;

// utils
function randJitter() { return Math.floor(Math.random() * 40) - 20; }
function sendWithLatency(ws, obj) {
  const s = JSON.stringify(obj);
  setTimeout(() => {
    if (ws.readyState === WebSocket.OPEN) ws.send(s);
  }, SIMULATED_LATENCY + randJitter());
}
function dist2(a,b) { const dx=a.x-b.x, dy=a.y-b.y; return dx*dx+dy*dy; }

function handleClientMessage(ws, clientId, msg) {
  if (!clients[clientId]) return;
  if (msg.type === 'join') {
    if (!players[clientId]) {
      players[clientId] = {
        id: clientId,
        x: Math.random()*(MAP_W-100)+50,
        y: Math.random()*(MAP_H-100)+50,
        vx:0, vy:0,
        lastInputSeq: 0,
        score: 0,
        color: msg.color || getRandomColor(),
        name: msg.name || `P-${clientId.slice(0,4)}`
      };
    }
    clients[clientId].ready = true;
    broadcastStateImmediate({ type: 'lobbyUpdate', playersCount: Object.keys(players).length });
  } else if (msg.type === 'input') {
    // if game not active, ignore inputs
    if (!gameActive) return;
    const p = players[clientId];
    if (!p) return;
    const { inputSeq, up, down, left, right, dt } = msg;
    p.pendingInput = { inputSeq, up, down, left, right, dt };
    sendWithLatency(clients[clientId].ws, { type: 'inputAck', inputSeq });
  } else if (msg.type === 'ping') {
    sendWithLatency(ws, { type: 'pong', t: msg.t });
  }
}

function broadcastStateImmediate(obj) {
  const s = JSON.stringify(obj);
  Object.values(clients).forEach(c => {
    if (c.ws.readyState === WebSocket.OPEN) {
      setTimeout(() => {
        if (c.ws.readyState === WebSocket.OPEN) c.ws.send(s);
      }, SIMULATED_LATENCY + randJitter());
    }
  });
}

wss.on('connection', (ws, req) => {
  const clientId = uuidv4();
  clients[clientId] = { ws, ready: false };
  console.log('client connected', clientId);

  sendWithLatency(ws, { type: 'welcome', id: clientId, map: { w: MAP_W, h: MAP_H } });

  ws.on('message', (raw) => {
    setTimeout(() => {
      let msg;
      try { msg = JSON.parse(raw); } catch (e) { return; }
      handleClientMessage(ws, clientId, msg);
    }, SIMULATED_LATENCY + randJitter());
  });

  ws.on('close', () => {
    console.log('client disconnected', clientId);
    delete clients[clientId];
    delete players[clientId];
    broadcastStateImmediate({ type: 'playerLeft', id: clientId, players: shallowPlayerList() });
  });

  ws.on('error', (err) => {
    console.warn('ws error for client', clientId, err && err.message);
  });
});

// reset the match state (coins cleared, scores zeroed, resume)
function resetGame() {
  // clear timeout handle
  if (resetTimeout) {
    clearTimeout(resetTimeout);
    resetTimeout = null;
  }

  // clear coins
  coins = {};
  // reset player scores (do not change positions)
  for (const id in players) {
    players[id].score = 0;
  }
  nextCoinSpawn = Date.now() + COIN_SPAWN_INTERVAL;
  gameActive = true;
  broadcastStateImmediate({ type: 'gameReset', players: shallowPlayerList(true), coins: shallowCoinList() });
  console.log('Game reset; new match started.');
}

// main tick loop
setInterval(() => {
  tick++;
  const now = Date.now();

  // spawn coin (only when active)
  if (gameActive && now >= nextCoinSpawn) {
    const coin = spawnCoin();
    nextCoinSpawn = now + COIN_SPAWN_INTERVAL;
    broadcastStateImmediate({ type: 'coinSpawn', coin });
  }

  // apply inputs (only when active)
  if (gameActive) {
    for (const id in players) {
      const p = players[id];
      const input = p.pendingInput || { up:false, down:false, left:false, right:false, dt: TICK_DT };
      p.pendingInput = null;
      const dt = input.dt || TICK_DT;
      let vx = 0, vy = 0;
      if (input.left) vx -= 1;
      if (input.right) vx += 1;
      if (input.up) vy -= 1;
      if (input.down) vy += 1;
      if (vx !== 0 || vy !== 0) {
        const len = Math.hypot(vx, vy); vx /= len; vy /= len;
      }
      p.x += vx * PLAYER_SPEED * dt;
      p.y += vy * PLAYER_SPEED * dt;
      p.x = Math.max(PLAYER_RADIUS, Math.min(MAP_W-PLAYER_RADIUS, p.x));
      p.y = Math.max(PLAYER_RADIUS, Math.min(MAP_H-PLAYER_RADIUS, p.y));
    }
  }

  // collision detection (server authoritative) - only detect when active
  if (gameActive) {
    for (const pid in players) {
      const p = players[pid];
      for (const cid in coins) {
        const c = coins[cid];
        const minDist2 = (PLAYER_RADIUS + COIN_RADIUS) * (PLAYER_RADIUS + COIN_RADIUS);
        if (dist2(p, c) <= minDist2) {
          p.score = (p.score || 0) + 1;
          delete coins[cid];
          // broadcast pick-up event (authoritative)
          broadcastStateImmediate({ type: 'coinPicked', coinId: cid, by: pid, players: shallowPlayerList(), coins: shallowCoinList() });

          // check win
          if (p.score >= WIN_SCORE) {
            gameActive = false;
            const winnerId = pid;
            console.log(`Player ${winnerId} reached ${WIN_SCORE} and won.`);
            // broadcast gameOver
            broadcastStateImmediate({ type: 'gameOver', winner: winnerId, players: shallowPlayerList(), coins: shallowCoinList() });
            // schedule reset after RESET_DELAY
            resetTimeout = setTimeout(() => { resetGame(); }, RESET_DELAY);
            // break out of inner loop and stop further pickups this tick
            break;
          }
        }
      }
      // if game ended during pick-up, exit outer loop early
      if (!gameActive) break;
    }
  }

  // send snapshot (always send snapshots so clients can show final state)
  const snapshot = {
    type: 'snapshot',
    t: Date.now(),
    players: shallowPlayerList(true),
    coins: shallowCoinList()
  };
  broadcastStateImmediate(snapshot);

}, 1000 / TICK_RATE);

function spawnCoin() {
  const id = uuidv4();
  const c = { id, x: Math.random() * (MAP_W - 80) + 40, y: Math.random() * (MAP_H - 80) + 40 };
  coins[id] = c;
  return c;
}

function shallowPlayerList(withPositions=false) {
  const list = {};
  for (const id in players) {
    const p = players[id];
    list[id] = {
      id,
      x: withPositions ? p.x : undefined,
      y: withPositions ? p.y : undefined,
      score: p.score || 0,
      color: p.color,
      name: p.name
    };
  }
  return list;
}

function shallowCoinList() {
  const list = {};
  for (const id in coins) list[id] = { id, x: coins[id].x, y: coins[id].y };
  return list;
}

function getRandomColor() {
  const colors = ['#3b82f6','#ef4444','#10b981','#f59e0b','#8b5cf6'];
  return colors[Math.floor(Math.random()*colors.length)];
}

// graceful shutdown
process.on('SIGINT', () => {
  console.log('SIGINT, shutting down...');
  wss.clients.forEach(c => c.terminate());
  server.close(() => process.exit(0));
});
