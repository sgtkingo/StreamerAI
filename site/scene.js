// The planet and corona are painted once per resize. Only the terrain and
// nearby particles need to be projected again as the camera moves.
const canvas = document.querySelector("#sky");
const ctx = canvas.getContext("2d", { alpha: false });
const backdrop = document.createElement("canvas");
const sky = backdrop.getContext("2d");
const palettes = [
  [255, 31, 32],
  [75, 141, 255],
  [255, 158, 53],
];
const scenes = {
  cs: ["Zatmění", "Polární noc", "Zlatá hodina"],
  en: ["Eclipse", "Polar night", "Golden hour"],
};
const motion = document.querySelector("#motion");
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
let paused = reduced.matches;
let visible = true;
let scene = 0;
let width, height, radius, cx, cy, scale, compact;
let targetX = 0,
  targetY = 0,
  cameraX = 0,
  cameraY = 0;
let time = 0,
  frame = 0,
  last = 0;
let interval = 1000 / 30;
const TAU = Math.PI * 2;
let seed = 2371;
function random() {
  seed = (1664525 * seed + 1013904223) >>> 0;
  return seed / 4294967296;
}
const stars = Array.from({ length: 1400 }, () => [
  random(),
  random(),
  random(),
  random(),
]);
const field = Float32Array.from({ length: 65536 }, random);
function noise(x, y) {
  const xi = Math.floor(x),
    yi = Math.floor(y);
  let u = x - xi,
    v = y - yi;
  u = u * u * (3 - 2 * u);
  v = v * v * (3 - 2 * v);
  const a = (yi & 255) * 256,
    b = ((yi + 1) & 255) * 256;
  const i = xi & 255,
    j = (xi + 1) & 255;
  return (
    (field[a + i] * (1 - u) + field[a + j] * u) * (1 - v) +
    (field[b + i] * (1 - u) + field[b + j] * u) * v
  );
}
function clouds(x, y) {
  let sum = 0;
  for (let weight = 0.52; weight > 0.02; weight *= 0.53) {
    sum += weight * noise(x, y);
    const prev = x;
    x = 1.69 * x - 1.22 * y + 82;
    y = 1.22 * prev + 1.69 * y + 23;
  }
  return sum;
}
function paintSky() {
  const density = Math.min(scale, 1550 / width, 1120 / height);
  const w = (backdrop.width = Math.round(width * density));
  const h = (backdrop.height = Math.round(height * density));
  const pixels = sky.createImageData(w, h);
  const data = pixels.data;
  const rgb = palettes[scene];
  const r = radius * density;
  for (let row = 0; row < h; row++) {
    const y = (row - cy * density) / r;
    for (let col = 0; col < w; col++) {
      const x = (col - cx * density) / r;
      const d = Math.sqrt(x * x + y * y);
      const edge = d - 1;
      const i = (row * w + col) * 4;
      data[i + 3] = 255;
      const grain = (random() - 0.5) * 5;
      const sun = Math.exp(-((x + 0.73) ** 2 + (y - 0.68) ** 2) * 2.1);
      const rim = 0.08 + 0.72 * sun + 0.28 * Math.max(0, x - y);
      let intensity = 0,
        light = 0;
      if (edge > 0) {
        const dust = clouds(x * 3 + 13, y * 3 + 31);
        const wisps = clouds((10 * x) / d + dust * 2, (10 * y) / d + dust * 2);
        const rays = Math.pow(wisps, 3) * 5;
        const hot = 1 + sun * 1.6;
        intensity =
          (0.16 + 1.2 * rim) *
          (0.26 + 1.9 * dust * dust) *
          Math.exp(-edge * 1.8);
        intensity += hot * (0.46 + rays) * Math.exp(-edge * 10);
        intensity +=
          0.18 *
          Math.pow(dust * 1.4, 3) *
          Math.exp(-Math.abs(y + 0.45 * x - 0.22) * 1.3);
        intensity +=
          0.28 * Math.exp(-Math.abs(y - 0.95) * 5 - Math.abs(x) * 0.5);
        light += rim * Math.exp(-edge * 45) * (0.23 + 0.6 * rays);
      } else {
        const texture = clouds(4 * x, 4 * y);
        intensity =
          0.01 +
          0.045 * texture * texture +
          rim * (0.36 + texture) * Math.exp(edge * 23);
        intensity += 0.12 * sun * texture;
      }
      light += Math.exp(-Math.abs(edge) * r * 0.69) * (0.2 + 1.6 * rim);
      const glare = Math.exp(
        -Math.abs(y - 0.68) * 90 - Math.abs(x + 0.73) * 2.9,
      );
      light += 0.42 * glare + 1.75 * Math.pow(sun, 60);
      intensity += 0.7 * glare + 1.65 * Math.pow(sun, 12);
      for (let channel = 0; channel < 3; channel++) {
        data[i + channel] =
          [6, 6, 9][channel] +
          grain +
          rgb[channel] * intensity +
          light * [250, 213, 181][channel];
      }
    }
  }
  sky.putImageData(pixels, 0, 0);
  sky.fillStyle = "#fff";
  for (const [x, y, size, alpha] of stars) {
    if (Math.hypot(x * width - cx, y * height - cy) < radius) continue;
    sky.globalAlpha = alpha * 0.75;
    sky.fillRect(x * w, y * h, 0.6 + size ** 4 * 1.7, 0.6 + size ** 4 * 1.7);
  }
  sky.globalAlpha = 1;
}
function resize() {
  width = canvas.clientWidth;
  height = canvas.clientHeight;
  if (!width || !height) return;
  compact = width <= 690;
  scale = Math.min(devicePixelRatio, 1.65, 2050 / width);
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  radius = compact
    ? Math.min(width * 0.289, 155)
    : Math.min(width * 0.171, height * 0.286);
  cx = width * (compact ? 0.55 : width < 910 ? 0.794 : 0.739);
  cy = compact ? height - radius * 1.73 - 65 : height * 0.443;
  paintSky();
  draw();
}
function draw() {
  const moveX = cameraX * radius * 0.062,
    moveY = cameraY * radius * 0.046;
  ctx.drawImage(
    backdrop,
    -width * 0.017 + moveX,
    -height * 0.018 + moveY,
    width * 1.034,
    height * 1.036,
  );
  const horizon = cy + radius * 0.53;
  const color = palettes[scene].join(",");
  const rows = compact ? 65 : 95;
  const cols = compact ? 110 : 220;
  const unit = Math.max(radius, width * 0.19);
  // Project a height field in strips from back to front. Filling the near
  // side of each strip occludes the lines behind its crest.
  for (let layer = 0; layer <= rows; layer++) {
    const depth = layer / rows;
    const z = 4.8 - 4.1 * depth;
    const perspective = 1 / z;
    const center = cx + moveX * perspective * 8;
    const y0 =
      horizon + unit * (1.97 * perspective - 0.31) + moveY * perspective * 6;
    const phase = time * 0.23;
    const path = new Path2D();
    let firstX = 0,
      lastX = 0;
    for (let j = 0; j <= cols; j++) {
      const x =
        (j / cols - 0.5) * width * 1.24 + width * 0.5 + moveX * perspective * 3;
      const u = (x - center) / unit;
      const world = u * z;
      const ridge =
        0.48 * Math.sin(world * 0.78 + z * 2 + phase) +
        0.35 * Math.sin(world * 1.44 - z * 3.1 + phase * 0.6) +
        0.17 * Math.cos(world * 2.35 + z * 0.8);
      const detail =
        noise(world * 0.85 + 15, z * 2.1 + phase) * 0.34 +
        noise(world * 2.5 + 42, z * 6) * 0.12;
      const valley = 1 - Math.exp(-u * u * 1.3);
      const height3d =
        ridge * (0.28 + valley * 0.54) + detail - 0.18 + valley * 0.56;
      const y =
        y0 -
        unit * height3d * perspective +
        (compact
          ? 0
          : height * 0.24 * Math.min(1, Math.max(0, (0.58 - x / width) * 4)));
      if (j === 0) {
        firstX = x;
        path.moveTo(x, y);
      } else path.lineTo(x, y);
      lastX = x;
    }
    const fill = new Path2D(path);
    fill.lineTo(lastX, height + 10);
    fill.lineTo(firstX, height + 10);
    fill.closePath();
    ctx.fillStyle =
      "rgb(" +
      palettes[scene]
        .map((v, i) => Math.round(v * 0.31 * (1 - depth) ** 4 + 5 + i))
        .join(",") +
      ")";
    ctx.fill(fill);
    ctx.strokeStyle =
      "rgba(" +
      color +
      "," +
      (Math.sin(depth * Math.PI) ** 0.8 * 0.77 + 0.13) +
      ")";
    ctx.lineWidth = 0.6 + 1.05 * depth;
    ctx.stroke(path);
  }
  for (let i = 0; i < 200; i++) {
    const [x, y, size, alpha] = stars[i];
    const px = x * width + moveX * size * 7 + Math.sin(time * 0.4 + y * 30) * 5;
    const py =
      horizon +
      (((((y * height - time * size * 10) % height) + height) % height) -
        height * 0.46);
    ctx.fillStyle = "rgba(" + color + "," + alpha * 0.94 + ")";
    ctx.beginPath();
    ctx.arc(px, py, size * size * 1.8 + 0.28, 0, TAU);
    ctx.fill();
  }
}
function tick(now) {
  if (now - last >= interval - 1) {
    time += Math.min(0.075, (now - last) / 1000);
    const start = performance.now();
    last = now;
    cameraX += (targetX - cameraX) * 0.09;
    cameraY += (targetY - cameraY) * 0.09;
    draw();
    interval = performance.now() - start > 22 ? 1000 / 15 : 1000 / 30;
  }
  frame = requestAnimationFrame(tick);
}
function schedule() {
  cancelAnimationFrame(frame);
  if (!paused && visible && !document.hidden)
    frame = requestAnimationFrame(tick);
}
function labels() {
  const lang = document.documentElement.lang;
  const cs = lang === "cs";
  document.querySelector(".caption small").textContent =
    "0" + (scene + 1) + " / 03";
  document.querySelector(".caption span").textContent = scenes[lang][scene];
  motion.classList.toggle("paused", paused);
  motion.setAttribute(
    "aria-label",
    paused
      ? cs
        ? "Spustit animaci"
        : "Play animation"
      : cs
        ? "Pozastavit animaci"
        : "Pause animation",
  );
  document
    .querySelector("#prev")
    .setAttribute("aria-label", cs ? "Předchozí scéna" : "Previous scene");
  document
    .querySelector("#next")
    .setAttribute("aria-label", cs ? "Další scéna" : "Next scene");
}
function changeScene(step) {
  scene = (scene + step + palettes.length) % palettes.length;
  labels();
  paintSky();
  draw();
}
document.querySelector("#prev").onclick = () => changeScene(-1);
document.querySelector("#next").onclick = () => changeScene(1);
motion.onclick = () => {
  paused = !paused;
  labels();
  schedule();
};
reduced.addEventListener("change", () => {
  paused = reduced.matches;
  labels();
  schedule();
});
document.addEventListener("language", labels);
document.addEventListener("visibilitychange", schedule);
window.addEventListener(
  "pointermove",
  (e) => {
    targetX = (2 * e.clientX) / window.innerWidth - 1;
    targetY = (2 * e.clientY) / window.innerHeight - 1;
  },
  { passive: true },
);
new IntersectionObserver(([entry]) => {
  visible = entry.isIntersecting;
  schedule();
}).observe(canvas);
new ResizeObserver(resize).observe(canvas);
document.querySelector(".controls").hidden = false;
labels();
schedule();
