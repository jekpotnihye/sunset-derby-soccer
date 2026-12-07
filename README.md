# Sunset Derby

An original five-a-side soccer game that runs offline in a desktop browser
from static files — no network requests, no libraries, no build step.

Built for the make.fun competition **best-soccer-game-20261207-1600**
("Make the best soccer game", https://make.fun/bounty/best-soccer-game-20261207-1600).

## Play

Serve `game/` with any static server and open `game/index.html` in desktop
Chrome, or run the included dev server from the repo root:

```
node serve.ts
```

then open http://localhost:8080

- **WASD / arrow keys** — move the highlighted player (auto-switches to the
  Fox nearest the ball; Tab cycles)
- **Mouse** — aim
- **Hold left click or Space, release** — charge and shoot / pass toward the aim
- **X** — pass to the best-placed teammate
- **Right-click** — shoot on goal
- **Shift** — sprint (drains stamina)
- **P** — pause, **R** — restart, **M** — mute, **F** — fullscreen
- **1 / 2 / 3** on the title screen — Friendly / Derby / Cup Final difficulty

Two teams of five (including a goalkeeper each), ball physics with friction
and post bounces, dribbling, tackles, goalkeeper AI, a 2-minute match clock,
a scoreboard, goal celebrations and a full-time results screen with shots,
tackles and possession.

All art, names, and sounds are original. Sound is synthesized live with
WebAudio; nothing is loaded over the network. The Sunset Foxes and Harbor
Herons are invented teams — no real clubs or players.

## Layout

- `game/index.html` — page shell, loads `src/main.js`
- `game/src/main.js` — rendering, input, screens, test hooks
- `game/src/match.js` — match simulation: formations, ball physics, AI
- `game/src/audio.js` — synthesized WebAudio sound effects
- `screenshots/` — real renders of the game running in a browser
- `main.ts` — hands `game/` and `screenshots/` in and writes `dossier.json`
  with `buildDossier` from `vendor/makefun-game.ts`
- `vendor/makefun-game.ts` — the kit's vendored dossier library, unchanged
