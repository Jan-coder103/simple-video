let dispose: (() => void) | undefined;

/** A quiet field of fragments. Only the project-selection screens own this loop. */
export function setStartBackground(enabled: boolean) {
  if (!enabled) {
    dispose?.();
    dispose = undefined;
    return;
  }
  if (dispose) return;
  const canvas = document.createElement("canvas");
  canvas.className = "start-background";
  canvas.setAttribute("aria-hidden", "true");
  document.body.prepend(canvas);
  document.body.classList.add("start-scene");
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    canvas.remove();
    document.body.classList.remove("start-scene");
    return;
  }
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const controller = new AbortController();
  const options = { signal: controller.signal };
  let width = 0,
    height = 0,
    frame = 0,
    previous = 0,
    time = 0;
  const pointer = { x: -1000, y: -1000 };
  const pieces = Array.from({ length: 360 }, () => ({
    u: Math.random(),
    v: Math.random(),
    phase: Math.random() * Math.PI * 2,
    size: 1.5 + Math.random() * 3,
    x: 0,
    y: 0,
    dx: 0,
    dy: 0,
  }));
  function resize() {
    width = innerWidth;
    height = innerHeight;
    const scale = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    ctx!.setTransform(scale, 0, 0, scale, 0, 0);
    draw(0);
  }
  function draw(dt: number) {
    ctx!.clearRect(0, 0, width, height);
    for (const piece of pieces) {
      const x =
        piece.u * width +
        Math.sin(time * 0.13 + piece.phase + piece.v * 5) * 24;
      const y =
        piece.v * height +
        Math.cos(time * 0.1 + piece.phase + piece.u * 6) * 20;
      if (!motion.matches) {
        const px = x + piece.x - pointer.x,
          py = y + piece.y - pointer.y;
        const distance = Math.hypot(px, py);
        const force = Math.max(0, 1 - distance / 240) * 420;
        const step = Math.min(dt, 0.04);
        piece.dx +=
          ((px / (distance || 1)) * force - piece.x * 2.4 - piece.dx * 4) *
          step;
        piece.dy +=
          ((py / (distance || 1)) * force - piece.y * 2.4 - piece.dy * 4) *
          step;
        piece.x += piece.dx * step;
        piece.y += piece.dy * step;
      }
      // Let the fragments gather on the right, keeping the copy calm and clear.
      const alpha =
        (0.08 + piece.u * 0.22) *
        (0.8 + Math.sin(time * 0.2 + piece.phase) * 0.2);
      ctx!.save();
      ctx!.translate(x + piece.x, y + piece.y);
      ctx!.rotate(piece.phase + time * 0.025);
      ctx!.fillStyle = `rgba(164,231,207,${alpha})`;
      ctx!.fillRect(-piece.size / 2, -piece.size / 2, piece.size, piece.size);
      ctx!.restore();
    }
  }
  function animate(now: number) {
    const dt = previous ? Math.min((now - previous) / 1000, 0.04) : 0;
    previous = now;
    time += dt;
    draw(dt);
    frame = requestAnimationFrame(animate);
  }
  function resume() {
    cancelAnimationFrame(frame);
    previous = 0;
    if (!document.hidden && !motion.matches)
      frame = requestAnimationFrame(animate);
    else draw(0);
  }
  window.addEventListener("resize", resize, options);
  window.addEventListener(
    "pointermove",
    (event) => {
      if (event.pointerType === "touch") return;
      pointer.x = event.clientX;
      pointer.y = event.clientY;
    },
    options,
  );
  const clearPointer = () => {
    pointer.x = pointer.y = -1000;
  };
  document.documentElement.addEventListener(
    "pointerleave",
    clearPointer,
    options,
  );
  window.addEventListener("blur", clearPointer, options);
  document.addEventListener("visibilitychange", resume, options);
  motion.addEventListener("change", resume, options);
  resize();
  resume();
  dispose = () => {
    cancelAnimationFrame(frame);
    controller.abort();
    canvas.remove();
    document.body.classList.remove("start-scene");
  };
}
