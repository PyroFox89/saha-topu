import { confineInGoal } from "./goalbox.ts";
import { thinkBot, thinkKeeper } from "./bot.ts";

export type Team = "home" | "away";
export type Kick = "pass" | "shot" | "dribble";
export type MatchPhase = "play" | "goal" | "restart" | "ended";

export type PlayerInput = {
  ax: number;
  ay: number;
  face: number;
  sprint: boolean;
  kick: Kick | null;
  power: number;
};

export type PackedActor = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: number;
  jump: number;
};

export type MatchSnapshot = {
  ball: { x: number; y: number; vx: number; vy: number };
  actors: PackedActor[];
  homeScore: number;
  awayScore: number;
  timeLeft: number;
  state: MatchPhase;
  banner: string;
  bannerTimer: number;
  keepersEnabled: boolean;
  botEnabled: boolean;
  size: number;
  scored: Team | null;
  fx: "kick" | "bounce" | "net" | null;
  fxPower: number;
  fxBy: Team | null;
};

type Body = { x: number; y: number; vx: number; vy: number; r: number };

type Actor = Body & {
  facing: number;
  kickCooldown: number;
  jump: number;
  isKeeper: boolean;
  team: Team;
  human: boolean;
};

const BASE_PITCH = { w: 2100, h: 1360, margin: 92, goalW: 296, goalD: 84 };
export const MATCH_MINUTES = [1, 2, 4, 6, 8, 10];

export function clampMinutes(value: number): number {
  return MATCH_MINUTES.includes(value) ? value : 4;
}
const SHOT_MIN = 460;
const SHOT_MAX = 920;
const PASS_POWER = 250;
const DRIBBLE_POWER = 150;
const SHOT_REACH = 8; // sadece top değerken vurulur
const BALL_FRICTION = 1.45;
const SHOT_FRICTION = 0.42;
const PLAYER_ACCEL = 1200;
const PLAYER_MAX = 168;
const SPRINT_MAX = 248;
const BOT_MAX = 185;
const KEEPER_MAX = 135;
const PUSH = 1.12;

export function clampSize(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.max(1, Math.min(6, Math.round(value)));
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function makeActor(team: Team, isKeeper: boolean, human: boolean): Actor {
  return {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    r: 26,
    facing: team === "home" ? 0 : Math.PI,
    kickCooldown: 0,
    jump: 0,
    isKeeper,
    team,
    human,
  };
}

function place(actor: Actor, x: number, y: number, facing: number): void {
  actor.x = x;
  actor.y = y;
  actor.vx = 0;
  actor.vy = 0;
  actor.facing = facing;
  actor.kickCooldown = 0;
  actor.jump = 0;
}

export class Match {
  readonly size: number;
  botEnabled: boolean;
  keepersEnabled: boolean;
  private pitchScale: number;
  private pitch = { ...BASE_PITCH };
  private ball: Body = { x: 0, y: 0, vx: 0, vy: 0, r: 16 };
  private home = makeActor("home", false, true);
  private away = makeActor("away", false, true);
  private homeKeeper = makeActor("home", true, false);
  private awayKeeper = makeActor("away", true, false);
  private homeMates: Actor[] = [];
  private awayMates: Actor[] = [];
  private actors: Actor[] = [];
  private inputs: Record<Team, PlayerInput> = {
    home: emptyInput(),
    away: emptyInput(),
  };
  private pending: Record<Team, { kick: Kick; power: number; until: number } | null> = {
    home: null,
    away: null,
  };
  private stamina: Record<Team, number> = { home: 1, away: 1 };
  private lastTouch: Team | null = null;
  private shotIgnore: Actor | null = null;
  private shotIgnoreTimer = 0;
  private cornerTime = 0;
  private shotRoll = 0;
  private bounceCool = 0;
  private netGoal: "left" | "right" | null = null;
  private netGoalTimer = 0;
  private restartTimer = 0;
  private goalTimer = 0;
  homeScore = 0;
  awayScore = 0;
  timeLeft = 0;
  private duration: number;
  state: MatchPhase = "play";
  banner = "";
  bannerTimer = 0;
  private scored: Team | null = null;
  private fx: MatchSnapshot["fx"] = null;
  private fxPower = 0;
  private fxBy: Team | null = null;

  constructor(size: number, keepers: boolean, bots: boolean, minutes = 4) {
    this.duration = clampMinutes(minutes) * 60;
    this.timeLeft = this.duration;
    this.size = clampSize(size);
    this.keepersEnabled = keepers;
    this.botEnabled = bots;
    this.pitchScale = 1 + (this.size - 1) * 0.2;
    this.pitch.w = BASE_PITCH.w * this.pitchScale;
    this.pitch.h = BASE_PITCH.h * this.pitchScale;
    this.pitch.margin = BASE_PITCH.margin * this.pitchScale;
    this.pitch.goalW = BASE_PITCH.goalW * this.pitchScale;
    this.pitch.goalD = BASE_PITCH.goalD * this.pitchScale;
    this.buildSquad();
    this.resetKickoff();
  }

  setBots(enabled: boolean): void {
    this.botEnabled = enabled;
    if (!enabled) {
      for (const actor of this.fieldActors()) {
        if (actor.human) continue;
        actor.vx = 0;
        actor.vy = 0;
      }
      if (this.state === "play") {
        this.banner = "Botlar kalktı";
        this.bannerTimer = 0.45;
      }
    } else if (this.state === "play") {
      this.banner = "Botlar geldi";
      this.bannerTimer = 0.45;
    }
  }

  setKeepers(enabled: boolean): void {
    this.keepersEnabled = enabled;
    if (!enabled) {
      this.homeKeeper.vx = 0;
      this.homeKeeper.vy = 0;
      this.awayKeeper.vx = 0;
      this.awayKeeper.vy = 0;
      if (this.state === "play") {
        this.banner = "Kaleciler kalktı";
        this.bannerTimer = 0.45;
      }
    }
  }

  restart(): void {
    this.homeScore = 0;
    this.awayScore = 0;
    this.timeLeft = this.duration;
    this.banner = "";
    this.bannerTimer = 0;
    this.scored = null;
    this.shotRoll = 0;
    this.netGoal = null;
    this.netGoalTimer = 0;
    this.lastTouch = null;
    this.restartTimer = 0;
    this.goalTimer = 0;
    this.pending.home = null;
    this.pending.away = null;
    this.stamina.home = 1;
    this.stamina.away = 1;
    this.resetKickoff();
    this.state = "play";
  }

  setInput(team: Team, input: PlayerInput): void {
    const ax = clamp(input.ax, -1, 1);
    const ay = clamp(input.ay, -1, 1);
    const len = Math.hypot(ax, ay);
    this.inputs[team] = {
      ax: len > 1 ? ax / len : ax,
      ay: len > 1 ? ay / len : ay,
      face: Number.isFinite(input.face) ? input.face : this.inputs[team].face,
      sprint: Boolean(input.sprint),
      kick: null,
      power: 0,
    };
    if (input.kick === "pass" || input.kick === "shot" || input.kick === "dribble") {
      const power = clamp(input.power, this.pace(SHOT_MIN), this.pace(SHOT_MAX));
      this.pending[team] = { kick: input.kick, power, until: Date.now() + 200 };
      this.applyPending(team);
    }
  }

  consumeEvents(): void {
    this.scored = null;
    this.fx = null;
    this.fxPower = 0;
    this.fxBy = null;
  }

  step(dt: number): void {
    if (this.bannerTimer > 0) this.bannerTimer -= dt;
    this.bounceCool = Math.max(0, this.bounceCool - dt);
    this.shotIgnoreTimer = Math.max(0, this.shotIgnoreTimer - dt);
    if (this.shotIgnoreTimer <= 0) this.shotIgnore = null;

    if (this.state === "goal" || this.state === "restart") {
      if (this.state === "goal") this.goalTimer -= dt;
      else this.restartTimer -= dt;
      this.stepBall(dt);
      const waiting = this.state === "goal" ? this.goalTimer : this.restartTimer;
      if (waiting <= 0) {
        if (this.timeLeft <= 0) this.state = "ended";
        else if (this.state === "goal") {
          this.resetKickoff();
          this.state = "play";
        } else this.state = "play";
      }
      return;
    }

    if (this.state !== "play") {
      this.idleMotion(dt);
      return;
    }

    this.timeLeft = Math.max(0, this.timeLeft - dt);
    this.shotRoll = Math.max(0, this.shotRoll - dt);
    this.driveHuman("home", dt);
    this.driveHuman("away", dt);
    this.driveBots(dt);
    if (this.keepersEnabled) {
      this.driveKeeper(this.awayKeeper, dt, "right");
      this.driveKeeper(this.homeKeeper, dt, "left");
    }

    for (const actor of this.liveActors()) {
      actor.kickCooldown = Math.max(0, actor.kickCooldown - dt);
      actor.jump = Math.max(0, actor.jump - dt);
      this.integrate(actor, dt);
    }
    this.separateActors();
    for (const actor of this.liveActors()) this.pushBall(actor);
    this.stepBall(dt);
    this.checkGoal(dt);
    this.checkCorner(dt);
    if (this.timeLeft <= 0 && this.state === "play") this.state = "ended";
  }

  snapshot(): MatchSnapshot {
    return {
      ball: { x: this.ball.x, y: this.ball.y, vx: this.ball.vx, vy: this.ball.vy },
      actors: this.actors.map((actor) => ({
        x: actor.x,
        y: actor.y,
        vx: actor.vx,
        vy: actor.vy,
        facing: actor.facing,
        jump: actor.jump,
      })),
      homeScore: this.homeScore,
      awayScore: this.awayScore,
      timeLeft: this.timeLeft,
      state: this.state,
      banner: this.banner,
      bannerTimer: this.bannerTimer,
      keepersEnabled: this.keepersEnabled,
      botEnabled: this.botEnabled,
      size: this.size,
      scored: this.scored,
      fx: this.fx,
      fxPower: this.fxPower,
      fxBy: this.fxBy,
    };
  }

  private buildSquad(): void {
    this.homeMates = [];
    this.awayMates = [];
    for (let i = 1; i < this.size; i += 1) {
      this.homeMates.push(makeActor("home", false, false));
      this.awayMates.push(makeActor("away", false, false));
    }
    this.actors = [this.home, this.away, ...this.homeMates, ...this.awayMates, this.homeKeeper, this.awayKeeper];
    const bodyScale = Math.sqrt(this.pitchScale);
    this.ball.r = 16 * bodyScale;
    for (const actor of this.actors) actor.r = 26 * bodyScale;
  }

  private pace(value: number): number {
    return value * this.pitchScale;
  }

  private reachScale(): number {
    return Math.sqrt(this.pitchScale);
  }

  private fieldActors(): Actor[] {
    return [this.home, this.away, ...this.homeMates, ...this.awayMates];
  }

  private liveActors(): Actor[] {
    return this.actors.filter((actor) => {
      if (actor.isKeeper && !this.keepersEnabled) return false;
      if (!actor.isKeeper && !actor.human && !this.botEnabled) return false;
      return true;
    });
  }

  private player(team: Team): Actor {
    return team === "home" ? this.home : this.away;
  }

  private driveHuman(team: Team, dt: number): void {
    const actor = this.player(team);
    const input = this.inputs[team];
    if (input.sprint && this.stamina[team] > 0) this.stamina[team] = Math.max(0, this.stamina[team] - dt * 0.55);
    else this.stamina[team] = Math.min(1, this.stamina[team] + dt * 0.38);
    const sprinting = input.sprint && this.stamina[team] > 0.02;
    this.accelerate(actor, input.ax, input.ay, this.pace(sprinting ? SPRINT_MAX : PLAYER_MAX), dt);
    actor.facing = input.face;
    this.applyPending(team);
  }

  private applyPending(team: Team): void {
    const pending = this.pending[team];
    if (!pending || this.state !== "play") return;
    if (Date.now() > pending.until) {
      this.pending[team] = null;
      return;
    }
    const actor = this.player(team);
    const hit = pending.kick === "pass"
      ? this.tryPass(actor)
      : pending.kick === "dribble"
        ? this.tryDribble(actor)
        : this.tryShot(actor, pending.power);
    if (hit || actor.kickCooldown > 0) this.pending[team] = null;
  }

  private driveBots(dt: number): void {
    const field = this.liveActors().filter((actor) => !actor.isKeeper);
    for (const team of ["home", "away"] as const) {
      const mates = field.filter((actor) => actor.team === team && !actor.human);
      if (mates.length === 0) continue;
      const chaser = mates.reduce((best, actor) => (
        Math.hypot(actor.x - this.ball.x, actor.y - this.ball.y) < Math.hypot(best.x - this.ball.x, best.y - this.ball.y) ? actor : best
      ));
      const humanCloser = field.some((actor) => actor.team === team && actor.human && Math.hypot(actor.x - this.ball.x, actor.y - this.ball.y) + 36 < Math.hypot(chaser.x - this.ball.x, chaser.y - this.ball.y));
      for (const actor of mates) {
        if (actor === chaser && !humanCloser) {
          const foe = field.find((other) => other.team !== team) ?? this.player(team);
          const goalX = actor.team === "away" ? this.pitch.margin : this.pitch.w - this.pitch.margin;
          const intent = thinkBot(actor, this.ball, foe, goalX, this.pitch.h / 2);
          this.accelerate(actor, intent.ax, intent.ay, this.pace(BOT_MAX), dt);
          actor.facing = intent.face;
          if (intent.shoot) this.tryShot(actor, this.pace(760));
        } else this.holdShape(actor, dt);
      }
    }
  }

  private holdShape(actor: Actor, dt: number): void {
    const mates = actor.team === "home" ? [this.home, ...this.homeMates] : [this.away, ...this.awayMates];
    const index = Math.max(0, mates.indexOf(actor));
    const slot = this.formation(actor.team, index, mates.length);
    const tx = slot.x * 0.62 + this.ball.x * 0.38;
    const ty = slot.y * 0.7 + this.ball.y * 0.3;
    const dx = tx - actor.x;
    const dy = ty - actor.y;
    const len = Math.hypot(dx, dy) || 1;
    this.accelerate(actor, dx / len, dy / len, this.pace(BOT_MAX) * 0.86, dt);
    actor.facing = Math.atan2(this.ball.y - actor.y, this.ball.x - actor.x);
  }

  private driveKeeper(guard: Actor, dt: number, side: "left" | "right"): void {
    const lineX = side === "right" ? this.pitch.w - this.pitch.margin - this.pace(28) : this.pitch.margin + this.pace(28);
    const goalTop = (this.pitch.h - this.pitch.goalW) / 2 + this.pace(26);
    const goalBot = (this.pitch.h + this.pitch.goalW) / 2 - this.pace(26);
    const plan = thinkKeeper(guard, this.ball, lineX, goalTop, goalBot, side);
    const dx = lineX - guard.x;
    this.accelerate(guard, Math.sign(dx) * Math.min(1, Math.abs(dx) / this.pace(40)), plan.ay, this.pace(KEEPER_MAX), dt);
    guard.facing = side === "right" ? Math.PI : 0;
    if (plan.jump) this.jumpKeeper(guard);
  }

  private jumpKeeper(guard: Actor): void {
    if (guard.kickCooldown > 0 && guard.jump <= 0) return;
    if (guard.jump > 0) return;
    const dx = this.ball.x - guard.x;
    const dy = this.ball.y - guard.y;
    const len = Math.hypot(dx, dy) || 1;
    guard.vx += (dx / len) * this.pace(240);
    guard.vy += (dy / len) * this.pace(240);
    guard.jump = 0.42;
    guard.kickCooldown = 0.85;
  }

  private tryShot(actor: Actor, power: number): boolean {
    if (actor.kickCooldown > 0) return false;
    const dist = Math.hypot(this.ball.x - actor.x, this.ball.y - actor.y);
    if (dist > actor.r + this.ball.r + SHOT_REACH * this.reachScale()) return false;
    const dirX = Math.cos(actor.facing);
    const dirY = Math.sin(actor.facing);
    this.shotIgnore = actor;
    this.shotIgnoreTimer = 1.2;
    this.lastTouch = actor.team;
    this.ball.vx = dirX * power + actor.vx * 0.15;
    this.ball.vy = dirY * power + actor.vy * 0.15;
    this.shotRoll = 1.6;
    actor.kickCooldown = actor.human ? 0.38 : 0.45;
    this.fx = "kick";
    this.fxBy = actor.human ? actor.team : null;
    this.fxPower = power / this.pace(SHOT_MAX);
    return true;
  }

  private tryPass(actor: Actor): boolean {
    if (actor.kickCooldown > 0) return false;
    const dist = Math.hypot(this.ball.x - actor.x, this.ball.y - actor.y);
    if (dist > actor.r + this.ball.r + SHOT_REACH * this.reachScale()) return false;
    const dirX = Math.cos(actor.facing);
    const dirY = Math.sin(actor.facing);
    this.shotIgnore = actor;
    this.shotIgnoreTimer = 1.2;
    this.lastTouch = actor.team;
    this.ball.vx = dirX * this.pace(PASS_POWER) + actor.vx * 0.35;
    this.ball.vy = dirY * this.pace(PASS_POWER) + actor.vy * 0.35;
    actor.kickCooldown = 0.28;
    this.fx = "kick";
    this.fxBy = actor.human ? actor.team : null;
    this.fxPower = 0.35;
    return true;
  }

  private tryDribble(actor: Actor): boolean {
    if (actor.kickCooldown > 0) return false;
    const dist = Math.hypot(this.ball.x - actor.x, this.ball.y - actor.y);
    if (dist > actor.r + this.ball.r + SHOT_REACH * this.reachScale()) return false;
    const dirX = Math.cos(actor.facing);
    const dirY = Math.sin(actor.facing);
    this.shotIgnore = actor;
    this.shotIgnoreTimer = 1.2;
    this.lastTouch = actor.team;
    this.ball.vx = dirX * this.pace(DRIBBLE_POWER) + actor.vx * 0.45;
    this.ball.vy = dirY * this.pace(DRIBBLE_POWER) + actor.vy * 0.45;
    actor.kickCooldown = 0.18;
    this.fx = "kick";
    this.fxBy = actor.human ? actor.team : null;
    this.fxPower = 0.22;
    return true;
  }

  private pushBall(actor: Actor): void {
        const dx = this.ball.x - actor.x;
    const dy = this.ball.y - actor.y;
    const dist = Math.hypot(dx, dy) || 0.0001;
    const reach = actor.r + this.ball.r + (actor.jump > 0 ? 14 : 0);
    if (actor === this.shotIgnore) {
      // Top vuran oyuncudan ayrılana kadar çarpışma yok.
      const leaving = dx * this.ball.vx + dy * this.ball.vy >= 0;
      if (this.shotIgnoreTimer > 0 && (dist < reach || !leaving)) return;
      this.shotIgnore = null;
    }
    if (dist >= reach) return;
    const nx = dx / dist;
    const ny = dy / dist;
    this.ball.x += nx * (reach - dist);
    this.ball.y += ny * (reach - dist);
    this.lastTouch = actor.team;
    const rel = (this.ball.vx - actor.vx) * nx + (this.ball.vy - actor.vy) * ny;
    if (rel < 0) {
      const boost = actor.jump > 0 ? PUSH + 0.35 : PUSH;
      const impulse = -rel * boost;
      this.ball.vx += nx * impulse;
      this.ball.vy += ny * impulse;
    }
  }

  private resetKickoff(): void {
    this.ball.x = this.pitch.w / 2;
    this.ball.y = this.pitch.h / 2;
    this.ball.vx = 0;
    this.ball.vy = 0;
    this.banner = "";
    const homeField = [this.home, ...this.homeMates];
    const awayField = [this.away, ...this.awayMates];
    homeField.forEach((actor, index) => {
      const slot = this.kickoffSlot("home", index, homeField.length);
      place(actor, slot.x, slot.y, 0);
    });
    awayField.forEach((actor, index) => {
      const slot = this.kickoffSlot("away", index, awayField.length);
      place(actor, slot.x, slot.y, Math.PI);
    });
    place(this.awayKeeper, this.pitch.w - this.pitch.margin - this.pace(28), this.pitch.h / 2, Math.PI);
    place(this.homeKeeper, this.pitch.margin + this.pace(28), this.pitch.h / 2, 0);
  }

  private stepBall(dt: number): void {
    const prevX = this.ball.x;
    const prevY = this.ball.y;
    this.ball.x += this.ball.vx * dt;
    this.ball.y += this.ball.vy * dt;
    const damp = Math.exp(-(this.shotRoll > 0 ? SHOT_FRICTION : BALL_FRICTION) * dt);
    this.ball.vx *= damp;
    this.ball.vy *= damp;
    if (Math.hypot(this.ball.vx, this.ball.vy) < 8) {
      this.ball.vx = 0;
      this.ball.vy = 0;
    }
    const impact = confineInGoal(this.ball, this.pitch, prevX, prevY, dt);
    if (impact) {
      this.fx = "net";
      this.fxPower = Math.min(1, impact / 700);
    }
    this.bounceBall();
  }

  private bounceBall(): void {
    const left = this.pitch.margin;
    const right = this.pitch.w - this.pitch.margin;
    const top = this.pitch.margin;
    const bot = this.pitch.h - this.pitch.margin;
    const goalTop = (this.pitch.h - this.pitch.goalW) / 2;
    const goalBot = (this.pitch.h + this.pitch.goalW) / 2;
    const inMouth = this.ball.y > goalTop && this.ball.y < goalBot;
    if (this.size === 6 && this.state === "play") {
      const outTouch = this.ball.y + this.ball.r < top || this.ball.y - this.ball.r > bot;
      const outGoal = !inMouth && (this.ball.x + this.ball.r < left || this.ball.x - this.ball.r > right);
      if (outTouch || outGoal) {
        this.awardRestart(outTouch ? "touch" : this.ball.x < this.pitch.w / 2 ? "left" : "right");
        return;
      }
    }
    if (this.ball.y - this.ball.r < top) {
      this.ball.y = top + this.ball.r;
      this.ball.vy = Math.abs(this.ball.vy) * 0.72;
    } else if (this.ball.y + this.ball.r > bot) {
      this.ball.y = bot - this.ball.r;
      this.ball.vy = -Math.abs(this.ball.vy) * 0.72;
    }
    if (this.ball.x - this.ball.r < left) {
      if (!inMouth) {
        this.ball.x = left + this.ball.r;
        this.ball.vx = Math.abs(this.ball.vx) * 0.72;
      }
    } else if (this.ball.x + this.ball.r > right) {
      if (!inMouth) {
        this.ball.x = right - this.ball.r;
        this.ball.vx = -Math.abs(this.ball.vx) * 0.72;
      }
    }
    this.hitPost(left, goalTop);
    this.hitPost(left, goalBot);
    this.hitPost(right, goalTop);
    this.hitPost(right, goalBot);
  }

  private hitPost(px: number, py: number): void {
    const dx = this.ball.x - px;
    const dy = this.ball.y - py;
    const dist = Math.hypot(dx, dy) || 0.0001;
    const min = this.ball.r + 6;
    if (dist >= min) return;
    const nx = dx / dist;
    const ny = dy / dist;
    this.ball.x = px + nx * min;
    this.ball.y = py + ny * min;
    const rel = this.ball.vx * nx + this.ball.vy * ny;
    if (rel < 0) {
      this.noteBounce(rel);
      this.ball.vx -= 1.7 * rel * nx;
      this.ball.vy -= 1.7 * rel * ny;
    }
  }

  private noteBounce(speed: number): void {
    if (this.bounceCool > 0 || Math.abs(speed) < 70) return;
    this.bounceCool = 0.08;
    this.fx = "bounce";
    this.fxPower = Math.min(1, Math.abs(speed) / 700);
  }

  private checkCorner(dt: number): void {
    const near = this.pace(75);
    const atX = this.ball.x < this.pitch.margin + near || this.ball.x > this.pitch.w - this.pitch.margin - near;
    const atY = this.ball.y < this.pitch.margin + near || this.ball.y > this.pitch.h - this.pitch.margin - near;
    if (this.state !== "play" || !atX || !atY) {
      this.cornerTime = 0;
      return;
    }
    this.cornerTime += dt;
    if (this.cornerTime < 2.5) return;
    this.cornerTime = 0;
    this.resetKickoff();
    this.banner = "Top sıkıştı, ortadan başla";
    this.bannerTimer = 1.2;
  }

  private checkGoal(dt: number): void {
    if (this.state !== "play") return;
    const left = this.pitch.margin;
    const right = this.pitch.w - this.pitch.margin;
    const goalTop = (this.pitch.h - this.pitch.goalW) / 2;
    const goalBot = (this.pitch.h + this.pitch.goalW) / 2;
    const inMouth = this.ball.y > goalTop && this.ball.y < goalBot;
    const insideLeft = inMouth && this.ball.x < left - this.ball.r * 0.2;
    const insideRight = inMouth && this.ball.x > right + this.ball.r * 0.2;
    if (!this.netGoal && !insideLeft && !insideRight) {
      this.netGoalTimer = 0;
      return;
    }
    if (this.netGoal && !insideLeft && !insideRight) {
      this.netGoalTimer += dt;
      if (this.netGoalTimer >= 0.2) this.awardGoal(this.netGoal);
      return;
    }
    const side = insideLeft ? "left" : "right";
    const hitBack = side === "left"
      ? this.ball.x - this.ball.r < left - this.pitch.goalD * 0.42
      : this.ball.x + this.ball.r > right + this.pitch.goalD * 0.42;
    if (!this.netGoal) this.netGoalTimer += dt;
    if (!this.netGoal && (hitBack || this.netGoalTimer > 0.7)) {
      this.netGoal = side;
      this.netGoalTimer = 0;
    }
    if (this.netGoal) {
      this.netGoalTimer += dt;
      if (this.netGoalTimer >= 0.28) this.awardGoal(this.netGoal);
    }
  }

  private awardGoal(side: "left" | "right"): void {
    const team: Team = side === "left" ? "away" : "home";
    if (team === "away") this.awayScore += 1;
    else this.homeScore += 1;
    this.scored = team;
    this.state = "goal";
    this.goalTimer = 2.6;
    this.banner = "Gol";
    this.bannerTimer = 1.5;
    this.netGoal = null;
    this.netGoalTimer = 0;
  }

  private awardRestart(kind: "touch" | "left" | "right"): void {
    const awarded = this.lastTouch === "home" ? "away" : "home";
    this.state = "restart";
    this.restartTimer = 0.85;
    this.ball.vx = 0;
    this.ball.vy = 0;
    if (kind === "touch") {
      this.ball.y = this.ball.y < this.pitch.h / 2 ? this.pitch.margin + this.ball.r : this.pitch.h - this.pitch.margin - this.ball.r;
      this.ball.x = clamp(this.ball.x, this.pitch.margin + this.pace(40), this.pitch.w - this.pitch.margin - this.pace(40));
      this.banner = "Taç";
    } else {
      const defending = kind === "left" ? "home" : "away";
      const corner = this.lastTouch === defending;
      if (corner) {
        this.ball.x = kind === "left" ? this.pitch.margin + this.ball.r : this.pitch.w - this.pitch.margin - this.ball.r;
        this.ball.y = this.ball.y < this.pitch.h / 2 ? this.pitch.margin + this.ball.r : this.pitch.h - this.pitch.margin - this.ball.r;
        this.banner = "Korner";
      } else {
        this.ball.x = kind === "left" ? this.pitch.margin + this.pace(150) : this.pitch.w - this.pitch.margin - this.pace(150);
        this.ball.y = this.pitch.h / 2;
        this.banner = "Kale vuruşu";
      }
    }
    this.bannerTimer = 0.9;
    const takerTeam = this.banner === "Kale vuruşu" ? (kind === "left" ? "home" : "away") : awarded;
    const taker = this.nearestField(takerTeam);
    if (taker) place(taker, this.ball.x + (takerTeam === "home" ? -this.pace(36) : this.pace(36)), this.ball.y, takerTeam === "home" ? 0 : Math.PI);
  }

  private nearestField(team: Team): Actor | null {
    const field = this.liveActors().filter((actor) => !actor.isKeeper && actor.team === team);
    if (field.length === 0) return null;
    return field.reduce((best, actor) => (
      Math.hypot(actor.x - this.ball.x, actor.y - this.ball.y) < Math.hypot(best.x - this.ball.x, best.y - this.ball.y) ? actor : best
    ));
  }

  private formation(team: Team, index: number, count: number): { x: number; y: number } {
    const x = team === "home" ? this.pitch.w * (0.22 + (index % 3) * 0.08) : this.pitch.w * (0.78 - (index % 3) * 0.08);
    const y = this.pitch.h * ((index + 1) / (count + 1));
    return { x, y };
  }

  private kickoffSlot(team: Team, index: number, count: number): { x: number; y: number } {
    if (index === 0) return { x: team === "home" ? this.pitch.w * 0.32 : this.pitch.w * 0.68, y: this.pitch.h * 0.5 };
    const lane = index / count;
    const y = this.pitch.h * (0.18 + lane * 0.64);
    const x = team === "home" ? this.pitch.w * (index % 2 === 0 ? 0.2 : 0.3) : this.pitch.w * (index % 2 === 0 ? 0.8 : 0.7);
    return { x, y: y < this.pitch.h * 0.46 || y > this.pitch.h * 0.54 ? y : y + this.pitch.h * 0.12 };
  }

  private idleMotion(dt: number): void {
    for (const actor of this.liveActors()) {
      actor.vx *= Math.exp(-6 * dt);
      actor.vy *= Math.exp(-6 * dt);
      this.integrate(actor, dt);
    }
    this.stepBall(dt);
  }

  private integrate(actor: Actor, dt: number): void {
    actor.x += actor.vx * dt;
    actor.y += actor.vy * dt;
    if (actor.isKeeper) {
      const line = actor.team === "away" ? this.pitch.w - this.pitch.margin - this.pace(28) : this.pitch.margin + this.pace(28);
      const slack = actor.jump > 0 ? this.pace(70) : this.pace(28);
      actor.x = clamp(actor.x, line - slack, line + slack);
      actor.y = clamp(actor.y, (this.pitch.h - this.pitch.goalW) / 2 + this.pace(6), (this.pitch.h + this.pitch.goalW) / 2 - this.pace(6));
      return;
    }
    actor.x = clamp(actor.x, this.pitch.margin + actor.r, this.pitch.w - this.pitch.margin - actor.r);
    actor.y = clamp(actor.y, this.pitch.margin + actor.r, this.pitch.h - this.pitch.margin - actor.r);
  }

  private separateActors(): void {
    const live = this.liveActors();
    for (let i = 0; i < live.length; i += 1) {
      for (let j = i + 1; j < live.length; j += 1) {
        const a = live[i];
        const b = live[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy) || 0.0001;
        const min = a.r + b.r;
        if (dist >= min) continue;
        const nx = dx / dist;
        const ny = dy / dist;
        const overlap = (min - dist) / 2;
        a.x -= nx * overlap;
        a.y -= ny * overlap;
        b.x += nx * overlap;
        b.y += ny * overlap;
      }
    }
  }

  private accelerate(actor: Actor, ax: number, ay: number, maxSpeed: number, dt: number): void {
    actor.vx += ax * this.pace(PLAYER_ACCEL) * dt;
    actor.vy += ay * this.pace(PLAYER_ACCEL) * dt;
    const speed = Math.hypot(actor.vx, actor.vy);
    if (speed > maxSpeed) {
      actor.vx = (actor.vx / speed) * maxSpeed;
      actor.vy = (actor.vy / speed) * maxSpeed;
    }
    if (ax === 0 && ay === 0) {
      actor.vx *= Math.exp(-8 * dt);
      actor.vy *= Math.exp(-8 * dt);
    }
  }
}

function emptyInput(): PlayerInput {
  return { ax: 0, ay: 0, face: 0, sprint: false, kick: null, power: 0 };
}
