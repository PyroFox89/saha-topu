export type BotIntent = {
  ax: number;
  ay: number;
  face: number;
  shoot: boolean;
};

type BotView = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  kickCooldown: number;
};

type BallView = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
};

type RivalView = {
  x: number;
  y: number;
};

const SHOT_REACH = 34;

export function thinkBot(
  bot: BotView,
  ball: BallView,
  rival: RivalView,
  attackGoalX: number,
  goalY: number,
): BotIntent {
  const lead = 0.22;
  const ballX = ball.x + ball.vx * lead;
  const ballY = ball.y + ball.vy * lead;
  const dist = Math.hypot(ball.x - bot.x, ball.y - bot.y);
  const nearBall = dist < bot.r + ball.r + SHOT_REACH;
  const attackDir = attackGoalX < bot.x ? -1 : 1;
  const distToGoal = Math.abs(bot.x - attackGoalX);
  const rivalNearBall = Math.hypot(rival.x - ball.x, rival.y - ball.y) < 140;
  const ballComingHome = ball.vx * attackDir < -40;

  // Stay on the goal side of the ball so a push sends it toward the net.
  let tx = ballX - attackDir * 28;
  let ty = ballY + (goalY - ballY) * 0.18;

  if (bot.x * attackDir > ball.x * attackDir + 8) {
    tx = ballX - attackDir * 46;
    ty = ballY + (bot.y >= ball.y ? 52 : -52);
  } else if (!nearBall) {
    tx = ballX - attackDir * 10;
    ty = ballY;
  }

  if (rivalNearBall && !ballComingHome) {
    tx = (ballX + rival.x) / 2 - attackDir * 8;
    ty = (ballY + rival.y) / 2;
  }

  if (ballComingHome && dist > 40) {
    tx = ballX;
    ty = ballY;
  }

  const dx = tx - bot.x;
  const dy = ty - bot.y;
  const len = Math.hypot(dx, dy) || 1;
  const linedUp = Math.abs(bot.y - goalY) < 400 && distToGoal < 720;
  const behindBall = bot.x * attackDir <= ball.x * attackDir + 6;

  return {
    ax: dx / len,
    ay: dy / len,
    face: linedUp ? Math.atan2(goalY - bot.y, attackGoalX - bot.x) : Math.atan2(ballY - bot.y, ballX - bot.x),
    shoot: nearBall && linedUp && behindBall && bot.kickCooldown <= 0,
  };
}

export function thinkKeeper(
  keeper: BotView,
  ball: BallView,
  lineX: number,
  goalTop: number,
  goalBot: number,
  side: "left" | "right",
): { ay: number; jump: boolean } {
  const closing = side === "right" ? ball.vx : -ball.vx;
  const timeToLine = closing > 40 ? Math.abs(lineX - ball.x) / closing : 0.35;
  const predictedY = ball.y + ball.vy * Math.max(0, Math.min(0.45, timeToLine));
  const targetY = Math.max(goalTop, Math.min(goalBot, predictedY));
  const dy = targetY - keeper.y;
  const nearLine = side === "right" ? ball.x > lineX - 560 : ball.x < lineX + 560;
  const shotComing = closing > 90 && nearLine;
  const close = Math.hypot(ball.x - keeper.x, ball.y - keeper.y) < 280;
  return {
    ay: Math.abs(dy) < 3 ? 0 : Math.sign(dy),
    jump: (shotComing || close) && keeper.kickCooldown <= 0,
  };
}
