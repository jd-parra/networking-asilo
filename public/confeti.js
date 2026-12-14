"use strict";

function celebrate() {
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  if (document.hidden || motion.matches || document.querySelector(".confetti-layer")) return;

  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) return;
  const scale = Math.min(1, 1440 / Math.max(innerWidth, innerHeight));
  const width = canvas.width = Math.round(innerWidth * scale);
  const height = canvas.height = Math.round(innerHeight * scale);
  const size = Math.max(3, Math.min(width, height) / 100);
  canvas.className = "confetti-layer";
  canvas.setAttribute("aria-hidden", "true");
  document.body.append(canvas);

  const colors = ["#ffce39", "#68ecff", "#ffffff", "#ff7864", "#75f4bc", "#ff9cd4"];
  const pieces = Array.from({ length: 420 }, (_, index) => {
    const side = index % 2 ? 1 : -1;
    const rain = index >= 320;
    return {
      x: rain ? Math.random() : side === 1 ? 0 : 1,
      y: rain ? -.05 : .82 + Math.random() * .15,
      vx: rain ? (Math.random() - .5) * .2 : side * (.08 + Math.random() * .98),
      vy: rain ? Math.random() * .3 : -1.05 - Math.random() * 1.35,
      delay: Math.random() * (rain ? .55 : .21),
      spin: (Math.random() - .5) * 16,
      angle: Math.random() * Math.PI,
      size: size * (.6 + Math.random() * .8),
      color: colors[index % colors.length]
    };
  });

  const start = performance.now();
  function draw(now) {
    const elapsed = (now - start) / 1000;
    if (!canvas.isConnected || document.hidden || motion.matches || elapsed >= 2.1) {
      canvas.remove();
      return;
    }
    context.resetTransform();
    context.clearRect(0, 0, width, height);
    context.globalAlpha = Math.min(1, (2.1 - elapsed) * 3);
    for (const piece of pieces) {
      const t = elapsed - piece.delay;
      if (t < 0) continue;
      // Linear drag slows the launch and limits the falling speed.
      const travel = (1 - Math.exp(-1.55 * t)) / 1.55;
      const y = (piece.y + piece.vy * travel + 1.36 * (t - travel)) * height;
      if (y < -size * 2 || y > height + size * 2) continue;
      const angle = piece.angle + piece.spin * t;
      const x = (piece.x + piece.vx * travel) * width + size * 2 * Math.sin(angle);
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const fold = Math.cos(piece.angle + t * 10);
      context.setTransform(cos, sin, -sin * fold, cos * fold, x, y);
      context.fillStyle = piece.color;
      context.fillRect(-piece.size, -piece.size * .45, piece.size * 2, piece.size * .9);
    }
    requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
}
