// Carom game implementation
// Single file implementation following specs

const LOGICAL_WIDTH = 1280;
const LOGICAL_HEIGHT = 720;
const FPS = 120;
const DT = 1 / FPS;

// Colors
const COLORS = {
  bg: '#0b0e14',
  paddle1: '#3ae7c4',
  paddle2: '#ff5c8a',
  ball: '#f2f5f7',
  obstacle: '#ffb454',
  net: '#243044',
  textPrimary: '#e6edf3',
  textSecondary: '#8a94a6',
};

// Geometry
const PADDLE_W = 16;
const PADDLE_H = 110;
const PADDLE_HALF_H = 55;
const PADDLE_SPEED = 720;
const BALL_RADIUS = 11;
const SERVE_SPEED = 520;
const SPEED_CAP = 980;
const SPIN_MAX = 900;
const SPIN_DECAY_HALF = 0.8;

const OBSTACLES = [
  { cx: 490, cy: 220 },
  { cx: 790, cy: 500 },
];
const OBSTACLE_HW = 10;
const OBSTACLE_HH = 70;

type Screen = 'title' | 'howto' | 'countdown' | 'playing' | 'paused' | 'matchover';
type Mode = 'solo' | 'versus' | null;

interface PaddleState {
  cy: number;
  vy: number;
  manual: boolean;
}
interface BallState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  spin: number;
  held: boolean;
}
interface GameState {
  screen: Screen;
  mode: Mode;
  score: { p1: number; p2: number };
  winner: 'left' | 'right' | null;
  muted: boolean;
  simTime: number;
  countdown: number;
  paddles: { left: PaddleState; right: PaddleState };
  ball: BallState;
  trail: { x: number; y: number }[];
  autoStep: boolean;
  aiEnabled: boolean;
  aiTargetY: number;
  aiDelayAccum: number;
  // menu
  menuSelection: number; // 0 Solo,1 Versus,2 How to Play
  pauseSelection: number; //0 Resume,1 Restart,2 Quit
  matchoverSelection: number; //0 Play Again,1 Menu
  // input
  keys: Set<string>;
  // debug
  debugOverlay: boolean;
  // control overrides
  paddleOverride: boolean;
}

class RNG {
  seed: number;
  constructor(seed = 1) { this.seed = seed >>> 0; }
  next(): number {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return this.seed / 0x100000000;
  }
  randomRange(min: number, max: number) { return min + (max - min) * this.next(); }
}

class AudioEngine {
  ctx: AudioContext | null = null;
  muted = false;
  init() {
    if (!this.ctx && typeof window !== 'undefined' && 'AudioContext' in window) {
      this.ctx = new AudioContext();
    }
  }
  play(freq: number, duration = 0.05, type: OscillatorType = 'sine', volume = 0.04) {
    if (this.muted || !this.ctx) return;
    try {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      gain.gain.value = volume;
      osc.connect(gain).connect(this.ctx.destination);
      osc.start();
      osc.stop(this.ctx.currentTime + duration);
    } catch {}
  }
  paddleHit() { this.play(660, 0.06, 'square', 0.03); }
  wallBounce() { this.play(440, 0.04, 'sine', 0.02); }
  obstacleBounce() { this.play(520, 0.04, 'triangle', 0.02); }
  score() { this.play(880, 0.12, 'sine', 0.05); }
  setMuted(m: boolean) { this.muted = m; }
}

export class CaromGame {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  state: GameState;
  rng: RNG;
  audio: AudioEngine;
  lastTime = 0;
  accumulator = 0;
  scale = 1;
  offsetX = 0;
  offsetY = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2d context');
    this.ctx = ctx;
    this.rng = new RNG(12345);
    this.audio = new AudioEngine();
    this.state = this.createInitialState();
    this.setupInput();
    this.resize();
    window.addEventListener('resize', () => this.resize());
    this.loop(0);
  }

  createInitialState(): GameState {
    return {
      screen: 'title',
      mode: null,
      score: { p1: 0, p2: 0 },
      winner: null,
      muted: false,
      simTime: 0,
      countdown: 0,
      paddles: {
        left: { cy: 360, vy: 0, manual: false },
        right: { cy: 360, vy: 0, manual: false },
      },
      ball: { x: 640, y: 360, vx: 0, vy: 0, spin: 0, held: true },
      trail: [],
      autoStep: true,
      aiEnabled: false,
      aiTargetY: 360,
      aiDelayAccum: 0,
      menuSelection: 0,
      pauseSelection: 0,
      matchoverSelection: 0,
      keys: new Set(),
      debugOverlay: false,
      paddleOverride: false,
    };
  }

  setupInput() {
    window.addEventListener('keydown', (e) => {
      const code = e.code;
      if (['ArrowUp','ArrowDown','KeyW','KeyS','Space','Enter','Escape','KeyP','KeyM','Backquote'].includes(code)) {
        e.preventDefault();
      }
      this.state.keys.add(code);
      // immediate actions
      if (code === 'Backquote') {
        this.state.debugOverlay = !this.state.debugOverlay;
      }
      if (code === 'KeyM') {
        this.toggleMute();
      }
      if (this.state.screen === 'title' || this.state.screen === 'howto') {
        if (code === 'ArrowDown' || code === 'KeyS') { this.moveMenu(1); }
        if (code === 'ArrowUp' || code === 'KeyW') { this.moveMenu(-1); }
        if (code === 'Enter' || code === 'Space') { this.confirmMenu(); }
        if (code === 'Escape') { this.backMenu(); }
      }
      if (this.state.screen === 'paused') {
        if (code === 'ArrowDown' || code === 'KeyS') { this.state.pauseSelection = (this.state.pauseSelection + 1) % 3; }
        if (code === 'ArrowUp' || code === 'KeyW') { this.state.pauseSelection = (this.state.pauseSelection + 2) % 3; }
        if (code === 'Enter' || code === 'Space') { this.confirmPause(); }
        if (code === 'Escape') { this.resumeGame(); }
      }
      if (this.state.screen === 'matchover') {
        if (code === 'ArrowDown' || code === 'KeyS') { this.state.matchoverSelection = (this.state.matchoverSelection + 1) % 2; }
        if (code === 'ArrowUp' || code === 'KeyW') { this.state.matchoverSelection = (this.state.matchoverSelection + 1) % 2; }
        if (code === 'Enter' || code === 'Space') { this.confirmMatchOver(); }
        if (code === 'Escape') { this.goToTitle(); }
      }
      if (this.state.screen === 'playing' || this.state.screen === 'countdown') {
        if (code === 'Escape' || code === 'KeyP') { this.pauseGame(); }
      }
    });
    window.addEventListener('keyup', (e) => {
      this.state.keys.delete(e.code);
    });
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const aspect = LOGICAL_WIDTH / LOGICAL_HEIGHT;
    let drawW = w;
    let drawH = w / aspect;
    if (drawH > h) {
      drawH = h;
      drawW = h * aspect;
    }
    this.scale = drawW / LOGICAL_WIDTH;
    this.offsetX = (w - drawW) / 2;
    this.offsetY = (h - drawH) / 2;
    this.canvas.width = w;
    this.canvas.height = h;
  }

  loop(timestamp: number) {
    requestAnimationFrame((t) => this.loop(t));
    const delta = Math.min(0.05, (timestamp - this.lastTime) / 1000 || 0);
    this.lastTime = timestamp;
    if (this.state.autoStep) {
      this.accumulator += delta;
      while (this.accumulator >= DT) {
        this.stepSimulation(1);
        this.accumulator -= DT;
      }
    }
    this.render();
  }

  stepSimulation(ticks: number) {
    for (let i = 0; i < ticks; i++) {
      this.update(DT);
      this.state.simTime += DT;
    }
  }

  update(dt: number) {
    const s = this.state;
    // handle menu navigation input already handled
    if (s.screen === 'title' || s.screen === 'howto' || s.screen === 'paused' || s.screen === 'matchover') {
      return;
    }
    // paddles
    this.updatePaddles(dt);
    // AI
    if (s.mode === 'solo' && s.aiEnabled) {
      this.updateAI(dt);
    }
    // countdown
    if (s.screen === 'countdown') {
      s.countdown -= dt;
      if (s.countdown <= 0) {
        this.serveBall();
        s.screen = 'playing';
      }
      return;
    }
    // playing
    const ball = s.ball;
    if (ball.held) return;

    // spin acceleration
    const speed = Math.hypot(ball.vx, ball.vy);
    if (speed > 0) {
      const perpX = -ball.vy / speed;
      const perpY = ball.vx / speed;
      const accel = ball.spin; // px/s^2
      ball.vx += perpX * accel * dt;
      ball.vy += perpY * accel * dt;
    }
    // spin decay
    if (ball.spin !== 0) {
      const decay = Math.pow(0.5, dt / SPIN_DECAY_HALF);
      ball.spin *= decay;
      if (Math.abs(ball.spin) < 0.01) ball.spin = 0;
    }

    // integrate
    const prevX = ball.x;
    const prevY = ball.y;
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;

    // trail
    s.trail.push({ x: ball.x, y: ball.y });
    const maxTrailTime = 0.13;
    const maxPoints = Math.max(2, Math.floor(maxTrailTime / DT * 2));
    if (s.trail.length > maxPoints) s.trail.shift();

    // collisions
    this.resolveWallCollision(ball);
    this.resolveObstacleCollisions(ball, prevX, prevY);
    this.resolvePaddleCollisions(ball);
    
    // scoring
    if (ball.x < 0) {
      this.scorePoint('right');
    } else if (ball.x > LOGICAL_WIDTH) {
      this.scorePoint('left');
    }
  }

  updatePaddles(dt: number) {
    const s = this.state;
    // left paddle
    const left = s.paddles.left;
    const right = s.paddles.right;
    if (!s.paddleOverride) {
      if (!left.manual) {
        let vy = 0;
        if (s.mode === 'versus') {
          if (s.keys.has('KeyW')) vy = -PADDLE_SPEED;
          if (s.keys.has('KeyS')) vy = PADDLE_SPEED;
        } else {
          // solo: allow W/S or Arrow
          if (s.keys.has('KeyW') || s.keys.has('ArrowUp')) vy = -PADDLE_SPEED;
          if (s.keys.has('KeyS') || s.keys.has('ArrowDown')) vy = PADDLE_SPEED;
        }
        left.vy = vy;
      }
      // right paddle
      if (!right.manual) {
        if (s.mode === 'versus') {
          let vy = 0;
          if (s.keys.has('ArrowUp')) vy = -PADDLE_SPEED;
          if (s.keys.has('ArrowDown')) vy = PADDLE_SPEED;
          right.vy = vy;
        } else {
          // AI or stationary
        }
      }
    }
    // move paddles
    left.cy += left.vy * dt;
    right.cy += right.vy * dt;
    left.cy = Math.max(55, Math.min(665, left.cy));
    right.cy = Math.max(55, Math.min(665, right.cy));
    // clamp velocities at bounds
    if (left.cy <= 55 || left.cy >= 665) left.vy = 0;
    if (right.cy <= 55 || right.cy >= 665) right.vy = 0;
  }

  updateAI(dt: number) {
    const s = this.state;
    const ball = s.ball;
    const paddle = s.paddles.right;
    if (!ball.held && ball.vx > 0) {
      // ball moving toward AI
      s.aiDelayAccum += dt;
      if (s.aiDelayAccum >= 0.12) {
        s.aiTargetY = ball.y;
        s.aiDelayAccum = 0;
      }
      const target = s.aiTargetY;
      const diff = target - paddle.cy;
      const maxMove = 560 * dt;
      if (Math.abs(diff) > 10) {
        const move = Math.sign(diff) * Math.min(Math.abs(diff), maxMove);
        paddle.cy += move;
        paddle.vy = Math.sign(move) * 560;
      } else {
        paddle.vy = 0;
      }
    } else {
      // ease to center
      const target = 360;
      const diff = target - paddle.cy;
      const maxMove = 560 * dt;
      if (Math.abs(diff) > 1) {
        const move = Math.sign(diff) * Math.min(Math.abs(diff), maxMove * 0.5);
        paddle.cy += move;
        paddle.vy = Math.sign(move) * 280;
      } else {
        paddle.vy = 0;
      }
    }
    paddle.cy = Math.max(55, Math.min(665, paddle.cy));
  }

  resolveWallCollision(ball: BallState) {
    if (ball.y - BALL_RADIUS <= 0) {
      ball.y = BALL_RADIUS;
      ball.vy = -ball.vy;
      this.audio.wallBounce();
    } else if (ball.y + BALL_RADIUS >= LOGICAL_HEIGHT) {
      ball.y = LOGICAL_HEIGHT - BALL_RADIUS;
      ball.vy = -ball.vy;
      this.audio.wallBounce();
    }
  }

  resolveObstacleCollisions(ball: BallState, prevX: number, prevY: number) {
    for (const ob of OBSTACLES) {
      const left = ob.cx - OBSTACLE_HW;
      const right = ob.cx + OBSTACLE_HW;
      const top = ob.cy - OBSTACLE_HH;
      const bottom = ob.cy + OBSTACLE_HH;
      if (ball.x + BALL_RADIUS < left || ball.x - BALL_RADIUS > right ||
          ball.y + BALL_RADIUS < top || ball.y - BALL_RADIUS > bottom) {
        continue;
      }
      // collision
      const overlapLeft = (ball.x + BALL_RADIUS) - left;
      const overlapRight = right - (ball.x - BALL_RADIUS);
      const overlapTop = (ball.y + BALL_RADIUS) - top;
      const overlapBottom = bottom - (ball.y - BALL_RADIUS);
      const minOverlap = Math.min(overlapLeft, overlapRight, overlapTop, overlapBottom);
      if (minOverlap === overlapLeft || minOverlap === overlapRight) {
        ball.vx = -ball.vx;
        if (minOverlap === overlapLeft) ball.x = left - BALL_RADIUS;
        else ball.x = right + BALL_RADIUS;
      } else {
        ball.vy = -ball.vy;
        if (minOverlap === overlapTop) ball.y = top - BALL_RADIUS;
        else ball.y = bottom + BALL_RADIUS;
      }
      this.audio.obstacleBounce();
    }
  }

  resolvePaddleCollisions(ball: BallState) {
    const s = this.state;
    // left paddle
    const left = s.paddles.left;
    const leftRect = { x1: 48, x2: 64, y1: left.cy - 55, y2: left.cy + 55 };
    if (this.circleRectOverlap(ball, leftRect)) {
      this.handlePaddleHit(ball, left, -1);
    }
    // right paddle
    const right = s.paddles.right;
    const rightRect = { x1: 1216, x2: 1232, y1: right.cy - 55, y2: right.cy + 55 };
    if (this.circleRectOverlap(ball, rightRect)) {
      this.handlePaddleHit(ball, right, 1);
    }
  }

  circleRectOverlap(ball: BallState, rect: {x1:number;x2:number;y1:number;y2:number}) {
    const closestX = Math.max(rect.x1, Math.min(ball.x, rect.x2));
    const closestY = Math.max(rect.y1, Math.min(ball.y, rect.y2));
    const dx = ball.x - closestX;
    const dy = ball.y - closestY;
    return dx*dx + dy*dy < BALL_RADIUS*BALL_RADIUS;
  }

  handlePaddleHit(ball: BallState, paddle: PaddleState, direction: number) {
    const offset = Math.max(-1, Math.min(1, (ball.y - paddle.cy) / 55));
    const thetaDeg = offset * 55;
    const theta = thetaDeg * Math.PI / 180;
    const speed = Math.min(Math.hypot(ball.vx, ball.vy) * 1.04, SPEED_CAP);
    ball.vx = direction * speed * Math.cos(theta);
    ball.vy = speed * Math.sin(theta);
    ball.spin += paddle.vy * 0.85;
    if (ball.spin > SPIN_MAX) ball.spin = SPIN_MAX;
    if (ball.spin < -SPIN_MAX) ball.spin = -SPIN_MAX;
    // push out
    if (direction < 0) {
      ball.x = 48 + PADDLE_W + BALL_RADIUS;
    } else {
      ball.x = 1216 - BALL_RADIUS;
    }
    this.audio.paddleHit();
  }

  scorePoint(winnerSide: 'left'|'right') {
    const s = this.state;
    if (winnerSide === 'left') s.score.p1++;
    else s.score.p2++;
    this.audio.score();
    // check win
    const p1 = s.score.p1;
    const p2 = s.score.p2;
    if ((p1 >= 11 || p2 >= 11) && Math.abs(p1 - p2) >= 2) {
      s.winner = p1 > p2 ? 'left' : 'right';
      s.screen = 'matchover';
      s.matchoverSelection = 0;
      return;
    }
    // reset for next point
    s.ball.x = 640;
    s.ball.y = 360;
    s.ball.vx = 0;
    s.ball.vy = 0;
    s.ball.spin = 0;
    s.ball.held = true;
    s.countdown = 1.0;
    s.screen = 'countdown';
    // serve toward receiver
    const receiver = winnerSide === 'left' ? 'right' : 'left';
    s.nextServeDirection = receiver === 'right' ? 1 : -1;
  }

  serveBall() {
    const s = this.state;
    const ball = s.ball;
    const dir = s.nextServeDirection ?? -1;
    const angleDeg = (this.rng.randomRange(-30, 30));
    const angle = angleDeg * Math.PI / 180;
    const speed = SERVE_SPEED;
    ball.vx = dir * speed * Math.cos(angle);
    ball.vy = speed * Math.sin(angle);
    ball.held = false;
    ball.spin = 0;
  }

  startMatch(mode: Mode) {
    const s = this.state;
    s.mode = mode;
    s.score = { p1: 0, p2: 0 };
    s.winner = null;
    s.paddles.left.cy = 360;
    s.paddles.right.cy = 360;
    s.paddles.left.vy = 0;
    s.paddles.right.vy = 0;
    s.paddles.left.manual = false;
    s.paddles.right.manual = false;
    s.paddleOverride = false;
    s.aiEnabled = mode === 'solo';
    s.ball = { x:640, y:360, vx:0, vy:0, spin:0, held:true };
    s.trail = [];
    s.simTime = 0;
    s.countdown = 1.0;
    s.screen = 'countdown';
    s.nextServeDirection = -1; // first serve toward player one
    this.audio.init();
  }

  // UI navigation
  moveMenu(delta: number) {
    const s = this.state;
    s.menuSelection = (s.menuSelection + delta + 3) % 3;
  }
  confirmMenu() {
    const s = this.state;
    if (s.screen !== 'title') return;
    if (s.menuSelection === 0) { this.startMatch('solo'); }
    else if (s.menuSelection === 1) { this.startMatch('versus'); }
    else if (s.menuSelection === 2) { s.screen = 'howto'; }
  }
  backMenu() {
    if (this.state.screen === 'howto') this.state.screen = 'title';
  }
  pauseGame() {
    if (this.state.screen === 'playing') {
      this.state.screen = 'paused';
      this.state.pauseSelection = 0;
    }
  }
  resumeGame() {
    this.state.screen = 'playing';
  }
  confirmPause() {
    const s = this.state;
    if (s.pauseSelection === 0) { this.resumeGame(); }
    else if (s.pauseSelection === 1) { this.startMatch(s.mode); }
    else if (s.pauseSelection === 2) { this.goToTitle(); }
  }
  confirmMatchOver() {
    const s = this.state;
    if (s.matchoverSelection === 0) { this.startMatch(s.mode); }
    else { this.goToTitle(); }
  }
  goToTitle() {
    this.state.screen = 'title';
    this.state.mode = null;
    this.state.score = {p1:0,p2:0};
    this.state.winner = null;
  }

  toggleMute() {
    this.state.muted = !this.state.muted;
    this.audio.setMuted(this.state.muted);
  }

  // Rendering
  render() {
    const ctx = this.ctx;
    const s = this.state;
    // clear
    ctx.fillStyle = COLORS.bg;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    // transform to logical
    ctx.save();
    ctx.translate(this.offsetX, this.offsetY);
    ctx.scale(this.scale, this.scale);
    // draw field
    this.drawField();
    // draw objects if in game
    if (s.screen === 'playing' || s.screen === 'countdown' || s.screen === 'paused' || s.screen === 'matchover') {
      this.drawPaddles();
      this.drawObstacles();
      this.drawBall();
      this.drawNet();
      this.drawHUD();
    }
    // screen overlays
    if (s.screen === 'title') this.drawTitle();
    if (s.screen === 'howto') this.drawHowTo();
    if (s.screen === 'countdown') this.drawCountdown();
    if (s.screen === 'paused') this.drawPause();
    if (s.screen === 'matchover') this.drawMatchOver();
    // debug overlay
    if (s.debugOverlay) this.drawDebug();
    ctx.restore();
  }

  drawField() {
    const ctx = this.ctx;
    ctx.fillStyle = COLORS.bg;
    ctx.fillRect(0,0,LOGICAL_WIDTH,LOGICAL_HEIGHT);
  }

  drawPaddles() {
    const s = this.state;
    this.drawPaddle(s.paddles.left, COLORS.paddle1);
    this.drawPaddle(s.paddles.right, COLORS.paddle2);
  }
  drawPaddle(p: PaddleState, color: string) {
    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = 12;
    ctx.fillRect(0,0,0,0); // dummy
    // rounded rect
    const x = p === this.state.paddles.left ? 48 : 1216;
    const y = p.cy - 55;
    const w = 16;
    const h = 110;
    const r = 6;
    this.roundRect(ctx, x, y, w, h, r);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.restore();
  }
  roundRect(ctx: CanvasRenderingContext2D, x:number,y:number,w:number,h:number,r:number){
    ctx.beginPath();
    ctx.moveTo(x+r,y);
    ctx.arcTo(x+w,y,x+w,y+h,r);
    ctx.arcTo(x+w,y+h,x,y+h,r);
    ctx.arcTo(x,y+h,x,y,r);
    ctx.arcTo(x,y,x+w,y,r);
    ctx.closePath();
  }

  drawObstacles() {
    const ctx = this.ctx;
    ctx.fillStyle = COLORS.obstacle;
    ctx.shadowColor = COLORS.obstacle;
    ctx.shadowBlur = 10;
    for (const ob of OBSTACLES) {
      this.roundRect(ctx, ob.cx - OBSTACLE_HW, ob.cy - OBSTACLE_HH, OBSTACLE_HW*2, OBSTACLE_HH*2, 6);
      ctx.fill();
    }
    ctx.shadowBlur = 0;
  }

  drawNet() {
    const ctx = this.ctx;
    ctx.strokeStyle = COLORS.net;
    ctx.lineWidth = 2;
    ctx.setLineDash([8,12]);
    ctx.beginPath();
    ctx.moveTo(640,0);
    ctx.lineTo(640,720);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  drawBall() {
    const s = this.state;
    const ball = s.ball;
    // trail
    if (s.trail.length > 1) {
      ctxGradientTrail(this.ctx, s.trail, COLORS.ball);
    }
    const ctx = this.ctx;
    ctx.fillStyle = COLORS.ball;
    ctx.shadowColor = COLORS.ball;
    ctx.shadowBlur = 16;
    ctx.beginPath();
    ctx.arc(ball.x, ball.y, BALL_RADIUS, 0, Math.PI*2);
    ctx.fill();
    ctx.shadowBlur = 0;
  }

  drawHUD() {
    const s = this.state;
    const ctx = this.ctx;
    ctx.fillStyle = COLORS.textPrimary;
    ctx.font = '76px monospace';
    ctx.textBaseline = 'top';
    ctx.fillText(String(s.score.p1), 420, 40);
    ctx.fillText(String(s.score.p2), 740, 40);
    ctx.fillStyle = COLORS.textSecondary;
    ctx.font = '20px monospace';
    const modeLabel = s.mode?.toUpperCase() ?? '';
    ctx.fillText(modeLabel, 20, 20);
  }

  drawTitle() {
    const ctx = this.ctx;
    ctx.fillStyle = COLORS.textPrimary;
    ctx.font = '96px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('CAROM', 640, 180);
    ctx.font = '28px monospace';
    ctx.fillStyle = COLORS.textSecondary;
    ctx.fillText('NEON PADDLE DUEL', 640, 230);
    const items = ['SOLO','VERSUS','HOW TO PLAY'];
    ctx.font = '36px monospace';
    ctx.fillStyle = COLORS.textPrimary;
    items.forEach((it,i)=>{
      const y = 340 + i*70;
      if (i === this.state.menuSelection) {
        ctx.fillStyle = COLORS.paddle1;
      } else {
        ctx.fillStyle = COLORS.textPrimary;
      }
      ctx.fillText(it,640,y);
    });
    ctx.textAlign = 'left';
  }

  drawHowTo() {
    const ctx = this.ctx;
    ctx.fillStyle = COLORS.textPrimary;
    ctx.font = '64px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('HOW TO PLAY',640,120);
    ctx.font = '24px monospace';
    const lines = [
      'Move paddle with W/S or Up/Down',
      'Hit ball to curve with spin',
      'Use obstacles for bank shots',
      'First to 11 wins, lead by 2',
      'Esc / P pause, M mute, ` debug',
      '',
      'Press Esc to return'
    ];
    lines.forEach((l,i)=>ctx.fillText(l,640,220+i*36));
    ctx.textAlign='left';
  }

  drawCountdown() {
    const s = this.state;
    const t = Math.ceil(s.countdown);
    const ctx = this.ctx;
    ctx.fillStyle = COLORS.textPrimary;
    ctx.font = '120px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(String(t>0?t:'GO'),640,300);
    ctx.textAlign='left';
  }

  drawPause() {
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(0,0,LOGICAL_WIDTH,LOGICAL_HEIGHT);
    ctx.fillStyle = COLORS.textPrimary;
    ctx.font = '64px monospace';
    ctx.textAlign='center';
    ctx.fillText('PAUSED',640,220);
    const items=['RESUME','RESTART','QUIT TO MENU'];
    ctx.font='36px monospace';
    items.forEach((it,i)=>{
      const y=320+i*60;
      ctx.fillStyle = i===this.state.pauseSelection? COLORS.paddle1 : COLORS.textPrimary;
      ctx.fillText(it,640,y);
    });
    ctx.textAlign='left';
  }

  drawMatchOver() {
    const s = this.state;
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(0,0,0,0.7)';
    ctx.fillRect(0,0,LOGICAL_WIDTH,LOGICAL_HEIGHT);
    ctx.fillStyle = COLORS.textPrimary;
    ctx.font = '72px monospace';
    ctx.textAlign='center';
    const winner = s.winner==='left'?'PLAYER 1':'PLAYER 2';
    ctx.fillText(`${winner} WINS`,640,240);
    ctx.font='48px monospace';
    ctx.fillText(`${s.score.p1} - ${s.score.p2}`,640,320);
    const items=['PLAY AGAIN','MENU'];
    ctx.font='36px monospace';
    items.forEach((it,i)=>{
      const y=420+i*60;
      ctx.fillStyle = i===this.state.matchoverSelection? COLORS.paddle1 : COLORS.textPrimary;
      ctx.fillText(it,640,y);
    });
    ctx.textAlign='left';
  }

  drawDebug() {
    const s = this.state;
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(10,10,400,260);
    ctx.fillStyle = COLORS.textPrimary;
    ctx.font = '16px monospace';
    const lines = [
      `screen: ${s.screen}`,
      `mode: ${s.mode}`,
      `score: ${s.score.p1}-${s.score.p2}`,
      `ball: (${s.ball.x.toFixed(1)},${s.ball.y.toFixed(1)}) v(${s.ball.vx.toFixed(1)},${s.ball.vy.toFixed(1)}) spin ${s.ball.spin.toFixed(1)}`,
      `paddles L cy ${s.paddles.left.cy.toFixed(1)} vy ${s.paddles.left.vy.toFixed(1)}`,
      `paddles R cy ${s.paddles.right.cy.toFixed(1)} vy ${s.paddles.right.vy.toFixed(1)}`,
      `simTime ${s.simTime.toFixed(3)}`,
    ];
    lines.forEach((l,i)=>ctx.fillText(l,20,30+i*20));
  }
}

function ctxGradientTrail(ctx: CanvasRenderingContext2D, points:{x:number,y:number}[], color:string){
  if (points.length<2) return;
  ctx.save();
  ctx.lineCap='round';
  ctx.lineJoin='round';
  const grad = ctx.createLinearGradient(points[0].x, points[0].y, points[points.length-1].x, points[points.length-1].y);
  // simple fading
  ctx.strokeStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = 12;
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i=1;i<points.length;i++){
    const p=points[i];
    ctx.lineTo(p.x,p.y);
  }
  ctx.stroke();
  ctx.restore();
}

// API exposure
let gameInstance: CaromGame | null = null;
window.addEventListener('load', ()=>{
  const canvas = document.getElementById('game') as HTMLCanvasElement;
  gameInstance = new CaromGame(canvas);
  // expose API
  const api = {
    version: 1 as const,
    reset(options?:{seed?:number}) {
      if (!gameInstance) return;
      gameInstance.state = gameInstance.createInitialState();
      gameInstance.rng = new RNG(options?.seed ?? 12345);
      gameInstance.state.autoStep = false;
      gameInstance.state.paddleOverride = false;
    },
    step(ticks:number){
      if (!gameInstance) return;
      if (!Number.isInteger(ticks) || ticks<0) throw new Error('ticks must be non-negative integer');
      gameInstance.state.autoStep = false;
      gameInstance.stepSimulation(ticks);
    },
    setAutoStep(enabled:boolean){
      if (!gameInstance) return;
      gameInstance.state.autoStep = enabled;
    },
    snapshot(){
      if (!gameInstance) return null;
      const s = gameInstance.state;
      return {
        version:1,
        screen:s.screen,
        mode:s.mode,
        score:{...s.score},
        winner:s.winner,
        muted:s.muted,
        paddles:{
          left:{cy:s.paddles.left.cy, vy:s.paddles.left.vy},
          right:{cy:s.paddles.right.cy, vy:s.paddles.right.vy},
        },
        ball:{
          x:s.ball.x,
          y:s.ball.y,
          vx:s.ball.vx,
          vy:s.ball.vy,
          speed:Math.hypot(s.ball.vx,s.ball.vy),
          spin:s.ball.spin,
          held:s.ball.held,
        },
        simTime:s.simTime,
      };
    },
    startMatch(mode:'solo'|'versus'){
      if (!gameInstance) return;
      gameInstance.startMatch(mode);
      gameInstance.state.autoStep = false;
      gameInstance.state.paddleOverride = true;
    },
    serve(){
      if (!gameInstance) return;
      gameInstance.serveBall();
    },
    setScore(p1:number,p2:number){
      if (!gameInstance) return;
      gameInstance.state.score.p1 = p1;
      gameInstance.state.score.p2 = p2;
    },
    setPaddle(side:'left'|'right', state:{cy?:number,vy?:number}){
      if (!gameInstance) return;
      const s=gameInstance.state;
      s.paddleOverride = true;
      const p = side==='left'?s.paddles.left:s.paddles.right;
      if (state.cy!==undefined) p.cy = Math.max(55,Math.min(665,state.cy));
      if (state.vy!==undefined) p.vy = state.vy;
      p.manual = true;
    },
    setBall(index:number, state:{x?:number,y?:number,vx?:number,vy?:number,spin?:number}){
      if (!gameInstance) return;
      if (index!==0) return;
      const b=gameInstance.state.ball;
      if (state.x!==undefined) b.x=state.x;
      if (state.y!==undefined) b.y=state.y;
      if (state.vx!==undefined) b.vx=state.vx;
      if (state.vy!==undefined) b.vy=state.vy;
      if (state.spin!==undefined) b.spin=state.spin;
    },
    setAiControl(enabled:boolean){
      if (!gameInstance) return;
      const s=gameInstance.state;
      s.aiEnabled = enabled;
      if (!enabled) {
        s.paddles.right.manual = true;
      } else {
        s.paddles.right.manual = false;
      }
    },
    keyDown(code:string){ if(!gameInstance) return; gameInstance.state.keys.add(code); },
    keyUp(code:string){ if(!gameInstance) return; gameInstance.state.keys.delete(code); },
    press(code:string){ this.keyDown(code); this.keyUp(code); },
  };
  (window as any).__carom = api;
});
