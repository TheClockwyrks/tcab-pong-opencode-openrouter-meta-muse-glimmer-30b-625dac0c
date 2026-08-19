# Carom — Neon Paddle Duel

A neon, top-down paddle duel that runs entirely in the browser. Two paddles face each other across a dark field with fixed obstacles. The ball gains spin from paddle motion, curving its flight. First to 11 points with a 2-point lead wins.

## Install

```bash
npm ci
```

## Development

```bash
npm run dev
```

Opens a local dev server.

## Production build

```bash
npm run build
```

Produces a static site in `dist/` with `index.html` at the root. Serve that directory with any static file server.

## Controls

**Menus**
- Up/Down or W/S: move selection
- Enter/Space: confirm
- Esc: back

**Match**
- Solo: left paddle with W/S or Up/Down
- Versus: player 1 left with W/S, player 2 right with Up/Down
- Esc or P: pause
- M: mute
- Backtick ` : toggle debug overlay

## Debug API

The game exposes `window.__carom` with version 1. See `specs/instrumentation.md` for full API.

Example:

```js
window.__carom.reset({seed: 1});
window.__carom.startMatch('solo');
window.__carom.setAutoStep(false);
window.__carom.step(120);
console.log(window.__carom.snapshot());
```

## Notes

- Fixed 1280×720 logical play area, scaled uniformly to fit the window.
- No backend, no credentials, no external assets.
- Audio is synthesized via Web Audio API.
