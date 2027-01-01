// Kalenin içi: top arka ve yan filelere çarpar, hızını kaybedip ağda kalır.
type Ball = { x: number; y: number; vx: number; vy: number; r: number };
type Pitch = { w: number; h: number; margin: number; goalW: number; goalD: number };

// Fileye sert bir çarpma olduysa çarpma hızını, yoksa 0 döndürür.
export function confineInGoal(ball: Ball, pitch: Pitch, prevX: number, prevY: number, dt: number): number {
  const half = pitch.goalW / 2;
  const offset = Math.abs(prevY - pitch.h / 2);
  const inside = (depth: number) =>
    (depth > 0 && offset < half) || (depth > ball.r && offset < half + ball.r);
  const left = inside(pitch.margin - prevX);
  if (!left && !inside(prevX - (pitch.w - pitch.margin))) return 0;

  const out = left ? -1 : 1; // kalenin derinlik yönü
  const line = left ? pitch.margin : pitch.w - pitch.margin;
  let impact = 0;

  const drag = Math.exp(-3.4 * dt);
  ball.vx *= drag;
  ball.vy *= drag;

  const back = line + out * (pitch.goalD - ball.r - 6);
  if ((ball.x - back) * out > 0) {
    ball.x = back;
    const speed = ball.vx * out;
    if (speed > 0) {
      impact = speed;
      ball.vx = -out * speed * 0.3;
      // Ağ topu sağa ya da sola savurur.
      const side = Math.random() < 0.5 ? -1 : 1;
      ball.vy = ball.vy * 0.5 + side * speed * 0.45;
    }
  }

  // Ağa giren top kale ağzından geri çıkamaz.
  const mouth = line + out * ball.r * 0.4;
  if ((prevX - mouth) * out >= 0 && (ball.x - mouth) * out < 0) {
    ball.x = mouth;
    ball.vx *= -0.2;
  }

  const edge = half - ball.r * 0.8;
  const dy = ball.y - pitch.h / 2;
  if ((ball.x - line) * out > 0 && Math.abs(dy) > edge) {
    const side = Math.sign(dy);
    ball.y = pitch.h / 2 + side * edge;
    const speed = ball.vy * side;
    if (speed > 0) {
      impact = Math.max(impact, speed);
      ball.vy = -side * speed * 0.5;
      ball.vx *= 0.6;
    }
  }
  return impact > 90 ? impact : 0;
}
