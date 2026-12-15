const sky = document.querySelector("#sky");
const palettes = [
  [255, 158, 53],
  [75, 141, 255],
  [199, 75, 67],
];
const scenes = {
  cs: ["Zlatá hodina", "Polární noc", "Zatmění"],
  en: ["Golden hour", "Polar night", "Eclipse"],
};

// Each depth band has a transparent area above its crest. The compositor
// can move it independently without tracing the entire height field again.
function layer(tag = "canvas") {
  const element = document.createElement(tag);
  sky.append(element);
  return element;
}
const starsLayer = layer();
// The stationary rim and flare are baked into the translucent foreground.
// Only the two currents underneath it rotate.
const corona = [layer(), layer()];
const planet = layer("img");
planet.alt = "";
const snapshots = ["gold.webp", "blue.webp", "red.webp"];
const terrain = Array.from({ length: 6 }, () => layer());
const sparks = layer();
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
// Two currents share a single noise map. Sample only the annulus and
// tint it on scene changes.
function createCoronaMap() {
  const size = 480;
  const opacity = new Uint8ClampedArray(size * size);
  const r = size / 3.2;
  for (let row = 0; row < size; row++) {
    const y = (row - size / 2) / r;
    for (let col = 0; col < size; col++) {
      const x = (col - size / 2) / r;
      const d = Math.sqrt(x * x + y * y),
        edge = d - 1;
      if (edge < 0 || edge > 0.58) continue;
      const swirl = clouds(x * 4, y * 4) * 1.8;
      const wisps = clouds((11 * x) / d + swirl, (11 * y) / d + swirl);
      const fade = Math.min(1, (0.58 - edge) * 8, edge * 50);
      opacity[row * size + col] = 780 * wisps ** 3 * Math.exp(-edge * 4) * fade;
    }
  }
  return opacity;
}
const coronaMap = createCoronaMap();
function tintCorona() {
  const [red, green, blue] = palettes[scene];
  const size = Math.sqrt(coronaMap.length);
  const ctx = corona[0].getContext("2d");
  const image = ctx.createImageData(size, size);
  const data = image.data;
  for (let i = 0; i < coronaMap.length; i++) {
    data[i * 4] = red;
    data[i * 4 + 1] = green;
    data[i * 4 + 2] = blue;
    data[i * 4 + 3] = coronaMap[i];
  }
  for (const canvas of corona) {
    if (canvas.width !== size) canvas.width = canvas.height = size;
    canvas.getContext("2d").putImageData(image, 0, 0);
  }
  planet.src = snapshots[scene];
}
function place(element, x, y, w, h) {
  Object.assign(element.style, {
    left: x + "px",
    top: y + "px",
    width: w + "px",
    height: h + "px",
  });
}
function surface(canvas, x, y, w, h) {
  place(canvas, x, y, w, h);
  const ctx = canvas.getContext("2d");
  const pixelWidth = Math.ceil(w * scale);
  const pixelHeight = Math.ceil(h * scale);
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  } else {
    ctx.resetTransform();
    ctx.clearRect(0, 0, pixelWidth, pixelHeight);
  }
  ctx.setTransform(scale, 0, 0, scale, -x * scale, -y * scale);
  return ctx;
}
function paintStars() {
  const ctx = surface(starsLayer, 0, 0, width, height);
  ctx.fillStyle = "#fff";
  for (const [x, y, size, alpha] of stars) {
    ctx.globalAlpha = alpha * 0.7;
    const side = 0.5 + size ** 4 * 1.6;
    ctx.fillRect(x * width, y * height, side, side);
  }
}
function resize() {
  const w = sky.clientWidth,
    h = sky.clientHeight;
  if (!w || !h) return;
  const density = Math.min(devicePixelRatio, 1.5, 1900 / w);
  if (width === w && height === h && scale === density) return;
  width = w;
  height = h;
  scale = density;
  compact = width <= 690;
  radius = compact
    ? Math.min(width * 0.289, 155)
    : Math.min(width * 0.171, height * 0.286);
  cx = width * (compact ? 0.55 : width < 910 ? 0.794 : 0.739);
  cy = compact ? height - radius * 1.73 - 65 : height * 0.443;
  // In each snapshot, the planet spans 2 of the image's 4.5 radii.
  const extent = radius * 2.25;
  place(planet, cx - extent, cy - extent, extent * 2, extent * 2);
  for (const layer of corona) {
    place(
      layer,
      cx - radius * 1.6,
      cy - radius * 1.6,
      radius * 3.2,
      radius * 3.2,
    );
  }
  paintStars();
  paintTerrain();
  draw();
}
function paintTerrain() {
  const horizon = cy + radius * 0.53;
  const color = palettes[scene].join(",");
  const rows = compact ? 65 : 95;
  const cols = compact ? 110 : 220;
  const unit = Math.max(radius, width * 0.19);
  // Project a height field in strips from back to front. Filling the near
  // side of each strip occludes the lines behind its crest.
  const top = Math.max(0, Math.floor(horizon - unit * 0.8));
  const contexts = terrain.map((canvas) =>
    surface(
      canvas,
      -width * 0.08,
      top,
      width * 1.16,
      height - top + unit * 0.25,
    ),
  );
  for (let layer = 0; layer <= rows; layer++) {
    const band = Math.floor((layer * terrain.length) / (rows + 1));
    const ctx = contexts[band];
    const depth = layer / rows;
    const z = 4.8 - 4.1 * depth;
    const perspective = 1 / z;
    const y0 = horizon + unit * (1.97 * perspective - 0.31);
    const path = new Path2D();
    let firstX = 0,
      lastX = 0;
    for (let j = 0; j <= cols; j++) {
      const x = (j / cols - 0.5) * width * 1.18 + width * 0.5;
      const u = (x - cx) / unit;
      const world = u * z;
      const ridge =
        0.48 * Math.sin(world * 0.78 + z * 2) +
        0.35 * Math.sin(world * 1.44 - z * 3.1) +
        0.17 * Math.cos(world * 2.35 + z * 0.8);
      const detail =
        noise(world * 0.85 + 15, z * 2.1) * 0.34 +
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
    fill.lineTo(lastX, height + unit * 0.25);
    fill.lineTo(firstX, height + unit * 0.25);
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
  const dust = surface(sparks, -width * 0.06, 0, width * 1.12, height);
  dust.fillStyle = "rgb(" + color + ")";
  for (let i = 0; i < (compact ? 75 : 190); i++) {
    const [x, y, size, alpha] = stars[i];
    dust.globalAlpha = alpha * 0.75;
    dust.beginPath();
    dust.arc(
      x * width,
      horizon + (y - 0.45) * height,
      size * size * 1.6 + 0.28,
      0,
      TAU,
    );
    dust.fill();
  }
}
function translate(element, x, y, extra = "") {
  element.style.transform = "translate3d(" + x + "px," + y + "px,0) " + extra;
}
function draw() {
  const x = cameraX * radius * 0.058,
    y = cameraY * radius * 0.046;
  translate(planet, x, y);
  translate(corona[0], x, y, "rotate(" + time * 0.067 + "rad)");
  translate(
    corona[1],
    x,
    y,
    "rotate(" + (-time * 0.042 + 2) + "rad) scaleX(-1)",
  );
  terrain.forEach((canvas, index) => {
    const depth = (index + 1) / terrain.length;
    const drift = Math.sin(time * 0.21 + index * 0.8) * radius * 0.04;
    const lift = Math.cos(time * 0.29 + index) * radius * 0.012;
    translate(canvas, (x + drift) * depth * 2.35, (y + lift) * depth * 1.65);
  });
  translate(
    sparks,
    x * 2.6 + Math.sin(time * 0.3) * 9,
    y * 2.4 + Math.cos(time * 0.39) * 17,
  );
}
function tick(now) {
  const elapsed = Math.min(0.06, (now - last) / 1000);
  last = now;
  time += elapsed;
  const follow = 1 - Math.exp(-elapsed * 4.5);
  cameraX += (targetX - cameraX) * follow;
  cameraY += (targetY - cameraY) * follow;
  draw();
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
  tintCorona();
  paintTerrain();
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
}).observe(sky);
new ResizeObserver(resize).observe(sky);
tintCorona();
resize();
document.querySelector(".controls").hidden = false;
labels();
schedule();
