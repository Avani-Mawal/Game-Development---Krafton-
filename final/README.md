
---

## 🚀 Features

### Authoritative server
- Server simulates movement, collisions, and scoring.
- Prevents cheating / client-side spoofing.

### Smooth multiplayer
- Client-side interpolation
- Client-side movement prediction
- Server reconciliation

### Unique colours per player
Each player gets a colour.  
Colours are assigned uniquely and released when a player disconnects.

### Animated coins
Coins bob, rotate, glow, and have motion trails for appealing gameplay.

### Match system
- First to `WIN_SCORE` wins.
- Server broadcasts **gameOver** → clients show big fullscreen winner.
- Auto-reset after a few seconds.
- New match begins immediately.

### Background image behind canvas
The game includes a fixed-size 800×600 background image behind the canvas.

---

## 🧰 Requirements

- Node.js v16+
- npm
- (optional) **ngrok** for global access

---

## Video link
https://youtu.be/-eyRL5JVZT8?feature=shared

For recording video, ngrok was used for global access.

## Running the Game (Local)

Install dependencies:

```bash
pip install -r requirements.txt
