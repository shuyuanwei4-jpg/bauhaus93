(() => {
const scene = document.querySelector("#scene");
const canvas = document.querySelector("#grid");
const motion = matchMedia("(prefers-reduced-motion: reduce)");
let grid = createRollingGrid(canvas, motion);
let lastFrame = 0;
let frameId;

function createRollingGrid(canvas, reducedMotion = false) {
  const context = canvas.getContext("2d", { alpha: false });
  const sampleStep = 5;
  const radius = 92;
  const impulses = [];
  let width = 0;
  let height = 0;
  let pixelRatio = 1;
  let elapsed = 0;
  let lastPointer = null;
  let dirty = true;
  let suspended = false;

  function clearAndFill() {
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  }

  function displace(x, y) {
    let dx = 0;
    let dy = 0;
    for (const impulse of impulses) {
      const age = elapsed - impulse.time;
      if (age < 0 || age > 1.35) continue;
      const ox = x - impulse.x;
      const oy = y - impulse.y;
      if (Math.abs(ox) > impulse.radius || Math.abs(oy) > impulse.radius) continue;
      const distanceSquared = ox * ox + oy * oy;
      const radiusSquared = impulse.radius * impulse.radius;
      if (distanceSquared >= radiusSquared) continue;
      const distance = Math.sqrt(distanceSquared);
      const falloff = 1 - distance / impulse.radius;
      const pressure = impulse.strength * falloff * falloff * Math.exp(-age * 2.7);
      if (distance > 0.001) {
        const push = pressure / distance;
        dx += ox * push;
        dy += oy * push;
      } else {
        dx -= impulse.vy * pressure;
        dy += impulse.vx * pressure;
      }
    }
    return [x + dx, y + dy];
  }

  function traceVertical(x) {
    context.beginPath();
    for (let y = 0; y <= height + sampleStep; y += sampleStep) {
      const point = displace(x, y);
      if (y === 0) context.moveTo(point[0], point[1]);
      else context.lineTo(point[0], point[1]);
    }
    context.stroke();
  }

  function traceHorizontal(y) {
    context.beginPath();
    for (let x = 0; x <= width + sampleStep; x += sampleStep) {
      const point = displace(x, y);
      if (x === 0) context.moveTo(point[0], point[1]);
      else context.lineTo(point[0], point[1]);
    }
    context.stroke();
  }

  function draw() {
    if (!width || !height) return;
    const spacing = Math.max(10, Math.min(18, width / 128));
    clearAndFill();
    context.strokeStyle = "rgba(91, 101, 108, 0.14)";
    context.lineWidth = 0.7;
    const startX = Math.floor(-spacing / spacing) * spacing;
    const startY = Math.floor(-spacing / spacing) * spacing;
    for (let x = startX; x <= width + spacing; x += spacing) traceVertical(x);
    for (let y = startY; y <= height + spacing; y += spacing) traceHorizontal(y);
    dirty = false;
  }

  function resize(nextWidth, nextHeight, nextPixelRatio = window.devicePixelRatio || 1) {
    width = nextWidth;
    height = nextHeight;
    pixelRatio = Math.min(2, Math.max(1, nextPixelRatio));
    canvas.width = Math.max(1, Math.round(width * pixelRatio));
    canvas.height = Math.max(1, Math.round(height * pixelRatio));
    dirty = true;
    draw();
  }

  function move(x, y, time) {
    if (suspended || reducedMotion.matches || !Number.isFinite(x) || !Number.isFinite(y)) return;
    const now = Number.isFinite(time) ? time / 1000 : elapsed;
    elapsed = Math.max(elapsed, now);
    if (!lastPointer) {
      impulses.push({ x, y, time: elapsed, strength: 6, radius, vx: 0, vy: -1 });
      lastPointer = { x, y, time: elapsed };
      dirty = true;
      return;
    }

    const start = lastPointer;
    const dx = x - start.x;
    const dy = y - start.y;
    const distance = Math.hypot(dx, dy);
    const segments = Math.min(32, Math.max(1, Math.ceil(distance / 18)));
    const duration = Math.max(.012, elapsed - start.time);
    const speed = distance / duration;
    const strength = Math.min(11, 5.5 + speed * 1.8);
    const vx = distance ? dx / distance : 0;
    const vy = distance ? dy / distance : -1;
    for (let i = 1; i <= segments; i++) {
      const t = i / segments;
      impulses.push({
        x: start.x + dx * t,
        y: start.y + dy * t,
        time: elapsed,
        strength,
        radius,
        vx,
        vy
      });
    }
    if (impulses.length > 24) impulses.splice(0, impulses.length - 24);
    lastPointer = { x, y, time: elapsed };
    dirty = true;
  }

  function animate(deltaMs) {
    if (suspended) return;
    elapsed += Math.max(0, deltaMs) / 1000;
    while (impulses.length && elapsed - impulses[0].time > 1.35) impulses.shift();
    if (impulses.length || dirty) draw();
  }

  function suspend() {
    suspended = true;
    impulses.length = 0;
    lastPointer = null;
    dirty = true;
    draw();
  }

  return { resize, move, animate, suspend };
}

function resizeGrid() {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  grid.resize(width, height, pixelRatio);
}

function frame(now) {
  const delta = lastFrame ? Math.min(100, now - lastFrame) : 0;
  lastFrame = now;
  grid.animate(delta);
  frameId = requestAnimationFrame(frame);
}

scene.addEventListener("pointermove", (event) => {
  const bounds = scene.getBoundingClientRect();
  grid.move(event.clientX - bounds.left, event.clientY - bounds.top, event.timeStamp);
});

document.addEventListener("visibilitychange", () => {
  cancelAnimationFrame(frameId);
  if (document.hidden) {
    grid.suspend();
    return;
  }

  grid = createRollingGrid(canvas, motion);
  resizeGrid();
  lastFrame = 0;
  frameId = requestAnimationFrame(frame);
});

new ResizeObserver(resizeGrid).observe(scene);
resizeGrid();
frameId = requestAnimationFrame(frame);
})();