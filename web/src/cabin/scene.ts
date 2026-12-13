// Canvas renderer for the autonomy display, in the style of Tesla's driving visualisation:
// 3D models of what the car sees (shaded car bodies, walking people), white lane lines, and a blue ribbon for its planned path.
// It only draws; all decisions come from drive.ts.

import { EGO, ROAD, SIZE, features, type Agent, type World } from "./drive";

const PITCH = 0.36;
const CAM_BACK = 12;
const CAM_H = 6.5;
const VIEW_M = 170;
const COS = Math.cos(PITCH);
const SIN = Math.sin(PITCH);

type Pt = [number, number, number]; // screen x, screen y, depth

export const PATH_BLUE = "#3b82f6";

const hash = (n: number) => {
  let h = (n * 2654435761) >>> 0;
  h ^= h >>> 13;
  return (Math.imul(h, 1274126177) >>> 0) / 4294967296;
};

// Values eased across frames so the view glides instead of snapping (Tesla's display never jumps).
export interface View {
  last?: number;
  bend?: number; // current road curvature drawn ahead of the car (1/m, + = curving right)
  bendTarget?: number; // set by the screen from the next turn on the route
  camX?: number;
  pathEnd?: number;
  hold: number; // 0..1, how strongly the stop bar is shown
}

export function drawScene(ctx: CanvasRenderingContext2D, w: number, h: number, world: World, now: number, view: View = { hold: 0 }) {
  const dt = view.last === undefined ? 1 : Math.min(0.1, Math.max(0, now - view.last));
  view.last = now;
  const ease = (rate: number) => 1 - Math.exp(-dt * rate);
  const f = h * 1.05;
  const horizon = h * 0.17;
  const cy = horizon + f * Math.tan(PITCH);
  const camS = world.egoS - CAM_BACK;
  view.camX = view.camX === undefined ? world.egoX * 0.55 : view.camX + (world.egoX * 0.55 - view.camX) * ease(2.5);
  const camX = view.camX;
  // Turns: the road ahead curves into the turn as the car approaches it and straightens out after,
  // easing in and out over a couple of seconds.
  view.bend = (view.bend ?? 0) + ((view.bendTarget ?? 0) - (view.bend ?? 0)) * ease(0.9);
  const bend = view.bend;
  const cam = { x: camX, y: CAM_H, s: camS };
  const P = (x: number, y: number, s: number): Pt | null => {
    const ahead = Math.max(0, s - world.egoS);
    const dx = x + (bend * ahead * ahead) / 2 - camX;
    const dy = y - CAM_H;
    const dz = s - camS;
    const yc = dy * COS + dz * SIN;
    const zc = -dy * SIN + dz * COS;
    if (zc < 0.4) return null;
    return [w / 2 + (f * dx) / zc, cy - (f * yc) / zc, zc];
  };
  const fade = (s: number) => Math.max(0, Math.min(1, 1 - (s - world.egoS - 40) / (VIEW_M - 40)));
  const near = world.egoS - 8;
  const far = world.egoS + VIEW_M;
  const blinkOn = Math.floor(now * 2.2) % 2 === 0;

  // Background: dark sky fading into the ground.
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, "#f3f4f6");
  bg.addColorStop(0.3, "#e7e9ec");
  bg.addColorStop(1, "#dfe2e6");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const quad = (pts: (Pt | null)[], fill: string | CanvasGradient, alpha = 1) => {
    if (pts.some((p) => !p)) return;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = fill;
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(p![0], p![1]) : ctx.moveTo(p![0], p![1])));
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 1;
  };
  const ground = (x0: number, x1: number, s0: number, s1: number, fill: string, alpha = 1) => quad([P(x0, 0, s0), P(x1, 0, s0), P(x1, 0, s1), P(x0, 0, s1)], fill, alpha);

  // Road surface and sidewalks, with distance haze.
  ground(ROAD.curbL, ROAD.curbR, near, far, "#f8f9fa");
  ground(ROAD.curbR, ROAD.curbR + 4, near, far, "#e4e6ea");
  ground(ROAD.curbL - 4, ROAD.curbL, near, far, "#e4e6ea");
  const haze = ctx.createLinearGradient(0, horizon, 0, horizon + h * 0.22);
  haze.addColorStop(0, "rgba(231,233,236,1)");
  haze.addColorStop(1, "rgba(231,233,236,0)");

  // Lane lines, drawn in short segments so they fade with distance.
  const line = (x: number, color: string, width: number, dash?: [number, number]) => {
    const stepM = dash ? dash[0] + dash[1] : 6;
    const start = Math.floor(near / stepM) * stepM;
    for (let s = start; s < far; s += stepM) {
      const a = P(x, 0, Math.max(near, s));
      const b = P(x, 0, Math.min(far, s + (dash ? dash[0] : stepM)));
      if (!a || !b) continue;
      ctx.globalAlpha = fade(s);
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1, (width * f) / a[2]);
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  };
  line(-1.85, "#e2b33c", 0.1);
  line(-1.6, "#e2b33c", 0.1);
  line(1.75, "#b9bec6", 0.1, [3, 6]);
  line(ROAD.curbR, "#c5c9d0", 0.14);
  line(ROAD.curbL, "#c5c9d0", 0.14);

  // Sidewalk joints give a sense of speed.
  for (let s = Math.ceil(near / 5) * 5; s < far; s += 5) {
    for (const [a0, a1] of [[ROAD.curbR, ROAD.curbR + 4], [ROAD.curbL - 4, ROAD.curbL]]) {
      const a = P(a0, 0, s);
      const b = P(a1, 0, s);
      if (!a || !b) continue;
      ctx.globalAlpha = fade(s) * 0.35;
      ctx.strokeStyle = "#c9cdd3";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;

  // Road features from the active scenario: crosswalks, stop lines.
  const feats = features(world);
  for (const ft of feats) {
    if (ft.kind === "crosswalk") {
      for (let x = ROAD.curbL + 0.3; x < ROAD.curbR - 0.3; x += 1.2) ground(x, x + 0.6, ft.s - 1.5, ft.s + 1.5, "#c9cdd4", fade(ft.s) * 0.8);
    }
    if (ft.kind === "stop_line") ground(-1.6, 1.75, ft.s - 0.25, ft.s + 0.25, "#a9afb8", fade(ft.s) * 0.8);
  }

  ctx.fillStyle = haze;
  ctx.fillRect(0, horizon - 2, w, h * 0.22);

  // Planned path: a blue ribbon that ends where the car intends to stop.
  const d = world.decision;
  const pathStart = world.egoS + EGO.length / 2 - 0.5;
  const holding = d.stopAtS !== undefined && d.targetV < world.egoV + 0.5 && (d.stopAtS - pathStart) < 60;
  const targetEnd = holding ? Math.max(pathStart + 0.5, d.stopAtS!) : world.egoS + (world.egoV > 0.3 || d.targetV > 0.3 ? 55 : 6);
  // Glide the ribbon's end towards the new target; a stop never eases past the stop line.
  view.pathEnd = view.pathEnd === undefined ? targetEnd : view.pathEnd + (targetEnd - view.pathEnd) * ease(4);
  if (holding) view.pathEnd = Math.min(view.pathEnd, targetEnd);
  const pathEnd = Math.max(pathStart + 0.5, view.pathEnd);
  view.hold += ((holding ? 1 : 0) - view.hold) * ease(5);
  const xAt = (s: number) => {
    const k = Math.min(1, Math.max(0, (s - world.egoS) / 16));
    const sm = k * k * (3 - 2 * k);
    return world.egoX + (d.targetX - world.egoX) * sm;
  };
  if (d.kind !== "parked") {
    const left: Pt[] = [];
    const right: Pt[] = [];
    for (let s = pathStart; s <= pathEnd; s += 1) {
      const l = P(xAt(s) - 0.8, 0.02, s);
      const r = P(xAt(s) + 0.8, 0.02, s);
      if (l && r) {
        left.push(l);
        right.push(r);
      }
    }
    if (left.length > 1) {
      const top = left.at(-1)![1];
      const bottom = left[0][1];
      const g = ctx.createLinearGradient(0, bottom, 0, top);
      g.addColorStop(0, "rgba(59,130,246,0.95)");
      g.addColorStop(1, `rgba(59,130,246,${(0.75 * view.hold).toFixed(3)})`);
      ctx.fillStyle = g;
      ctx.shadowColor = PATH_BLUE;
      ctx.shadowBlur = 10;
      ctx.beginPath();
      left.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
      [...right].reverse().forEach((p) => ctx.lineTo(p[0], p[1]));
      ctx.closePath();
      ctx.fill();
      ctx.shadowBlur = 0;
    }
    // Where it's holding: a stop bar coloured by the reason.
    if (view.hold > 0.02) {
      const color = d.kind === "red_light" ? "#ef4444" : "#f59e0b";
      const a = P(xAt(pathEnd) - 1.4, 0.03, pathEnd);
      const b = P(xAt(pathEnd) + 1.4, 0.03, pathEnd);
      if (a && b) {
        ctx.globalAlpha = view.hold;
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(3, (0.35 * f) / a[2]);
        ctx.shadowColor = color;
        ctx.shadowBlur = 16;
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(b[0], b[1]);
        ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.globalAlpha = 1;
      }
    }
  }

  // 3D objects, drawn far to near.
  type Drawable = { depth: number; draw: () => void };
  const items: Drawable[] = [];

  // Buildings and trees along both sides (procedural, stable per block).
  for (let k = Math.floor(near / 22); k * 22 < far; k++) {
    for (const side of [1, -1]) {
      const r = hash(k * 2 + (side > 0 ? 1 : 0));
      if (r < 0.18) continue; // a gap / cross street
      const s0 = k * 22 + 1;
      const len = 14 + r * 6;
      const height = 7 + r * 16;
      const x0 = side > 0 ? ROAD.curbR + 5 : ROAD.curbL - 5 - 9;
      const p = P(x0 + 4.5, 0, s0 + len / 2);
      if (!p) continue;
      items.push({ depth: p[2] + 6, draw: () => box(ctx, P, camX, { x: x0 + 4.5, s: s0 + len / 2, len, wid: 9, y0: 0, y1: height }, { top: "#e3e5e9", side: "#d5d8dd", back: "#dadde2", edge: "rgba(160,166,176,0.25)" }, fade(s0) * 0.8) });
    }
  }

  // Traffic light over the lane.
  for (const ft of feats) {
    if (ft.kind !== "light") continue;
    const base = P(ROAD.curbR + 0.6, 0, ft.s);
    if (!base) continue;
    items.push({ depth: base[2], draw: () => trafficLight(ctx, P, ft.s, ft.color ?? "red", f, fade(ft.s)) });
  }

  for (const a of world.agents) {
    const p = P(a.x, 0, a.s);
    if (!p || a.s > far) continue;
    const cause = a.id === d.causeId;
    items.push({ depth: p[2], draw: () => agent(ctx, P, cam, a, f, world.t, fade(a.s), cause, blinkOn) });
  }

  const egoP = P(world.egoX, 0, world.egoS);
  if (egoP) items.push({ depth: egoP[2], draw: () => egoCar(ctx, P, cam, world, blinkOn, f) });

  items.sort((a, b) => b.depth - a.depth).forEach((it) => it.draw());

}

type Proj = (x: number, y: number, s: number) => Pt | null;
interface BoxSpec {
  x: number;
  s: number;
  len: number;
  wid: number;
  y0: number;
  y1: number;
}
interface BoxColors {
  top: string;
  side: string;
  back: string;
  edge?: string;
}

// A box with only the faces the camera can see (the camera is always behind and above).
function box(ctx: CanvasRenderingContext2D, P: Proj, camX: number, b: BoxSpec, c: BoxColors, alpha = 1) {
  const xl = b.x - b.wid / 2;
  const xr = b.x + b.wid / 2;
  const sb = b.s - b.len / 2;
  const sf = b.s + b.len / 2;
  const faces: { pts: [number, number, number][]; color: string }[] = [];
  if (camX < xl) faces.push({ pts: [[xl, b.y0, sb], [xl, b.y0, sf], [xl, b.y1, sf], [xl, b.y1, sb]], color: c.side });
  if (camX > xr) faces.push({ pts: [[xr, b.y0, sb], [xr, b.y0, sf], [xr, b.y1, sf], [xr, b.y1, sb]], color: c.side });
  faces.push({ pts: [[xl, b.y0, sb], [xr, b.y0, sb], [xr, b.y1, sb], [xl, b.y1, sb]], color: c.back });
  if (b.y1 < CAM_H) faces.push({ pts: [[xl, b.y1, sb], [xr, b.y1, sb], [xr, b.y1, sf], [xl, b.y1, sf]], color: c.top });
  ctx.globalAlpha = alpha;
  for (const face of faces) {
    const pts = face.pts.map(([x, y, s]) => P(x, y, s));
    if (pts.some((p) => !p)) continue;
    ctx.fillStyle = face.color;
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(p![0], p![1]) : ctx.moveTo(p![0], p![1])));
    ctx.closePath();
    ctx.fill();
    if (c.edge) {
      ctx.strokeStyle = c.edge;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
}

function shadow(ctx: CanvasRenderingContext2D, P: Proj, x: number, s: number, len: number, wid: number, alpha: number) {
  const pts = [P(x - wid / 2 - 0.2, 0, s - len / 2 - 0.2), P(x + wid / 2 + 0.2, 0, s - len / 2 - 0.2), P(x + wid / 2 + 0.2, 0, s + len / 2 + 0.2), P(x - wid / 2 - 0.2, 0, s + len / 2 + 0.2)];
  if (pts.some((p) => !p)) return;
  ctx.globalAlpha = alpha * 0.2;
  ctx.fillStyle = "#6b7280";
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p![0], p![1]) : ctx.moveTo(p![0], p![1])));
  ctx.fill();
  ctx.globalAlpha = 1;
}

// --- Vehicles: low-poly lofted bodies, shaded by a fixed light, with tinted glass and wheels ---

type V3 = [number, number, number]; // world x, y, s
type Rgb = [number, number, number];
interface Cam {
  x: number;
  y: number;
  s: number;
}

const rgb = (hex: string): Rgb => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
const LIGHT: V3 = (() => {
  const l: V3 = [0.35, 0.85, -0.4];
  const n = Math.hypot(...l);
  return [l[0] / n, l[1] / n, l[2] / n];
})();
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function shade(c: Rgb, n: V3, ambient = 0.5) {
  const k = ambient + (1.08 - ambient) * Math.max(0, dot(n, LIGHT));
  return `rgb(${Math.min(255, c[0] * k) | 0},${Math.min(255, c[1] * k) | 0},${Math.min(255, c[2] * k) | 0})`;
}

// A body is lofted through cross-sections ("stations") from the rear (v<0) to the nose (v>0).
// `next` says what the stretch up to the following station looks like: plain paint, a cabin with
// side windows, or a sloped windshield / rear window on top.
interface Station {
  v: number;
  w: number; // half width at the shoulder
  belt: number; // shoulder (window sill) height
  roof: number;
  rw: number; // half width of the roof
  next?: "paint" | "cabin" | "glass_top";
}
interface BodySpec {
  length: number;
  width: number;
  height: number;
  base: number; // bottom of the body (ground clearance)
  stations: Station[];
  wheels: number[]; // wheel centres along v
  wheelR: number;
}

// Designed at length 4.6, width 1.9, height 1.5; scaled to each vehicle's size.
const SEDAN: BodySpec = {
  length: 4.6, width: 1.9, height: 1.5, base: 0.2, wheelR: 0.33, wheels: [-1.4, 1.4],
  stations: [
    { v: -2.3, w: 0.86, belt: 0.84, roof: 0.86, rw: 0.74, next: "paint" },
    { v: -2.12, w: 0.95, belt: 0.92, roof: 0.95, rw: 0.8, next: "paint" },
    { v: -1.5, w: 0.95, belt: 0.92, roof: 0.98, rw: 0.8, next: "glass_top" },
    { v: -0.8, w: 0.95, belt: 0.92, roof: 1.46, rw: 0.67, next: "cabin" },
    { v: 0.4, w: 0.95, belt: 0.92, roof: 1.5, rw: 0.69, next: "glass_top" },
    { v: 1.25, w: 0.95, belt: 0.9, roof: 0.98, rw: 0.82, next: "paint" },
    { v: 2.08, w: 0.93, belt: 0.8, roof: 0.82, rw: 0.8, next: "paint" },
    { v: 2.3, w: 0.84, belt: 0.66, roof: 0.68, rw: 0.72 },
  ],
};
// Our car: a large coupé SUV in the spirit of the Audi Q8 (designed at 5.0 x 2.0 x 1.7 m). High
// shoulder line, short glasshouse, a steeply raked rear window ending in a roof spoiler, and broad
// haunches over big wheels.
const COUPE_SUV: BodySpec = {
  length: 5.0, width: 2.0, height: 1.7, base: 0.22, wheelR: 0.38, wheels: [-1.5, 1.5],
  stations: [
    { v: -2.5, w: 0.9, belt: 1.0, roof: 1.02, rw: 0.8, next: "paint" },
    { v: -2.4, w: 0.99, belt: 1.05, roof: 1.12, rw: 0.84, next: "paint" }, // spoiler lip
    { v: -2.22, w: 1.0, belt: 1.06, roof: 1.16, rw: 0.8, next: "glass_top" },
    { v: -1.2, w: 1.0, belt: 1.07, roof: 1.66, rw: 0.7, next: "cabin" },
    { v: 0.5, w: 1.0, belt: 1.05, roof: 1.7, rw: 0.72, next: "glass_top" },
    { v: 1.45, w: 1.0, belt: 1.0, roof: 1.08, rw: 0.84, next: "paint" },
    { v: 2.3, w: 0.98, belt: 0.92, roof: 0.95, rw: 0.86, next: "paint" },
    { v: 2.5, w: 0.9, belt: 0.78, roof: 0.8, rw: 0.8 },
  ],
};

// Box van / ambulance module: tall cargo body, short sloped cab nose.
const VAN: BodySpec = {
  length: 5.6, width: 2.1, height: 2.4, base: 0.25, wheelR: 0.36, wheels: [-1.75, 1.85],
  stations: [
    { v: -2.8, w: 1.0, belt: 1.05, roof: 2.32, rw: 0.98, next: "paint" },
    { v: -2.7, w: 1.05, belt: 1.05, roof: 2.4, rw: 1.03, next: "paint" },
    { v: 1.25, w: 1.05, belt: 1.05, roof: 2.4, rw: 1.03, next: "cabin" },
    { v: 1.9, w: 1.05, belt: 1.05, roof: 2.3, rw: 1.0, next: "glass_top" },
    { v: 2.45, w: 1.03, belt: 1.02, roof: 1.2, rw: 0.98, next: "paint" },
    { v: 2.8, w: 0.98, belt: 0.86, roof: 0.98, rw: 0.92 },
  ],
};

interface Look {
  paint: string;
  glass?: string;
  glassRoof?: boolean;
  tail?: string; // rear light colour
  lightBar?: boolean; // full-width rear light bar on a black band (Audi-style)
}

// Outline of one cross-section as (u across, y up), going around from lower right.
function ring(st: Station, base: number): [number, number][] {
  const { w, belt, roof, rw } = st;
  return [
    [w * 0.93, base], [w, base + 0.18], [w, belt - 0.1], [w * 0.96, belt], [rw, roof],
    [-rw, roof], [-w * 0.96, belt], [-w, belt - 0.1], [-w, base + 0.18], [-w * 0.93, base],
  ];
}

function newell(pts: V3[]): V3 {
  const n: V3 = [0, 0, 0];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    n[0] += (a[1] - b[1]) * (a[2] + b[2]);
    n[1] += (a[2] - b[2]) * (a[0] + b[0]);
    n[2] += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const l = Math.hypot(...n) || 1;
  return [n[0] / l, n[1] / l, n[2] / l];
}

interface Face {
  pts: V3[];
  color: Rgb;
  emissive?: boolean;
}

// Back-face culls (normals point away from `centre`), sorts far to near, shades and fills.
function drawFaces(ctx: CanvasRenderingContext2D, P: Proj, cam: Cam, faces: Face[], centre: V3, glass: Rgb) {
  const visible: { face: Face; n: V3; d: number }[] = [];
  for (const face of faces) {
    let n = newell(face.pts);
    const c = face.pts.reduce<V3>((m, p) => [m[0] + p[0] / face.pts.length, m[1] + p[1] / face.pts.length, m[2] + p[2] / face.pts.length], [0, 0, 0]);
    if (dot(n, [c[0] - centre[0], c[1] - centre[1], c[2] - centre[2]]) < 0) n = [-n[0], -n[1], -n[2]];
    const toCam: V3 = [cam.x - c[0], cam.y - c[1], cam.s - c[2]];
    if (dot(n, toCam) <= 0) continue;
    visible.push({ face, n, d: Math.hypot(...toCam) });
  }
  visible.sort((a, b) => b.d - a.d);
  for (const { face, n } of visible) {
    const pts = face.pts.map((p) => P(p[0], p[1], p[2]));
    if (pts.some((p) => !p)) continue;
    const color = face.emissive ? `rgb(${face.color.join(",")})` : shade(face.color, n, face.color === glass ? 0.75 : 0.5);
    ctx.fillStyle = color;
    ctx.strokeStyle = color; // hides hairline seams between faces
    ctx.lineWidth = 0.6;
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(p![0], p![1]) : ctx.moveTo(p![0], p![1])));
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
}

// Draws a vehicle body at (x, s) heading along `fwd` (a unit vector in x/s).
function vehicleBody(ctx: CanvasRenderingContext2D, P: Proj, cam: Cam, spec: BodySpec, size: { length: number; width: number; height: number }, x: number, s: number, fwd: [number, number], look: Look, alpha: number) {
  const kv = size.length / spec.length;
  const ku = size.width / spec.width;
  const ky = size.height / spec.height;
  const right: [number, number] = [fwd[1], -fwd[0]];
  const W = (u: number, y: number, v: number): V3 => [x + u * ku * right[0] + v * kv * fwd[0], y * ky, s + u * ku * right[1] + v * kv * fwd[1]];
  const centre: V3 = [x, (size.height * 0.45), s];
  const paint = rgb(look.paint);
  const glass = rgb(look.glass ?? "#1a2029");
  const faces: Face[] = [];

  const rings = spec.stations.map((st) => ring(st, spec.base));
  for (let i = 0; i < rings.length - 1; i++) {
    const kind = spec.stations[i].next ?? "paint";
    const a = rings[i];
    const b = rings[i + 1];
    for (let j = 0; j < a.length - 1; j++) {
      const windowSide = j === 3 || j === 5;
      const top = j === 4;
      const isGlass = (kind === "cabin" && (windowSide || (top && look.glassRoof))) || (kind === "glass_top" && top);
      faces.push({
        pts: [W(a[j][0], a[j][1], spec.stations[i].v), W(a[j + 1][0], a[j + 1][1], spec.stations[i].v), W(b[j + 1][0], b[j + 1][1], spec.stations[i + 1].v), W(b[j][0], b[j][1], spec.stations[i + 1].v)],
        color: isGlass ? glass : paint,
      });
    }
  }
  const first = spec.stations[0];
  const last = spec.stations.at(-1)!;
  faces.push({ pts: rings[0].map(([u, y]) => W(u, y, first.v)), color: paint });
  faces.push({ pts: rings.at(-1)!.map(([u, y]) => W(u, y, last.v)), color: paint });

  // Tail lights and headlights sit just proud of the end caps.
  const tail = rgb(look.tail ?? "#a31d1d");
  const rearQuad = (u0: number, u1: number, y0: number, y1: number): V3[] => [W(u0, y0, first.v - 0.02), W(u1, y0, first.v - 0.02), W(u1, y1, first.v - 0.02), W(u0, y1, first.v - 0.02)];
  if (look.lightBar) {
    const top = first.belt - 0.06;
    faces.push({ pts: rearQuad(-first.w * 0.95, first.w * 0.95, top - 0.24, top), color: rgb("#121418"), emissive: true }); // black band
    faces.push({ pts: rearQuad(-first.w * 0.93, first.w * 0.93, top - 0.1, top - 0.04), color: tail, emissive: true }); // the bar
    for (const side of [-1, 1]) faces.push({ pts: rearQuad(side * first.w * 0.5, side * first.w * 0.94, top - 0.19, top - 0.04), color: tail, emissive: true });
    faces.push({ pts: rearQuad(-first.w * 0.9, first.w * 0.9, spec.base, spec.base + 0.2), color: rgb("#16191e"), emissive: true }); // diffuser
  } else {
    for (const side of [-1, 1]) {
      const tl = first.belt - 0.08;
      faces.push({ pts: rearQuad(side * first.w * 0.5, side * first.w * 0.92, tl - 0.13, tl), color: tail, emissive: true });
    }
  }
  for (const side of [-1, 1]) {
    const hl = last.belt - 0.1;
    faces.push({ pts: [W(side * last.w * 0.5, hl - 0.1, last.v + 0.02), W(side * last.w * 0.9, hl - 0.1, last.v + 0.02), W(side * last.w * 0.9, hl, last.v + 0.02), W(side * last.w * 0.5, hl, last.v + 0.02)], color: rgb("#e8edf3"), emissive: true });
  }

  ctx.globalAlpha = alpha;
  ctx.lineJoin = "round";

  // Tyres first: the body hides their tops, they show below the bumpers and in the arches.
  const tyre = rgb("#121417");
  const tw = 0.28 / ku;
  for (const wv of spec.wheels) {
    for (const side of [-1, 1]) {
      const u1 = side * (first.w + 0.01);
      const u0 = side * (first.w + 0.01 - tw);
      const r = spec.wheelR / ky;
      const v0 = wv - (spec.wheelR * 0.92) / kv;
      const v1 = wv + (spec.wheelR * 0.92) / kv;
      const box: V3[][] = [
        [W(u0, 0, v0), W(u1, 0, v0), W(u1, 2 * r, v0), W(u0, 2 * r, v0)],
        [W(u0, 0, v1), W(u1, 0, v1), W(u1, 2 * r, v1), W(u0, 2 * r, v1)],
        [W(u1, 0, v0), W(u1, 0, v1), W(u1, 2 * r, v1), W(u1, 2 * r, v0)],
        [W(u0, 0, v0), W(u0, 0, v1), W(u0, 2 * r, v1), W(u0, 2 * r, v0)],
      ];
      drawFaces(ctx, P, cam, box.map((pts) => ({ pts, color: tyre })), W((u0 + u1) / 2, r, wv), glass);
    }
  }
  drawFaces(ctx, P, cam, faces, centre, glass);

  // Rims on whichever side faces the camera (the body is convex, so they're never hidden).
  for (const side of [-1, 1]) {
    const hub = W(side * (first.w + 0.03), spec.wheelR, 0);
    const n: V3 = [side * right[0], 0, side * right[1]];
    if (dot(n, [cam.x - hub[0], cam.y - hub[1], cam.s - hub[2]]) <= 0) continue;
    for (const wv of spec.wheels) {
      for (const [r, color] of [[spec.wheelR, "#0b0d10"], [spec.wheelR * 0.62, "#7b828d"], [spec.wheelR * 0.16, "#3a3f47"]] as const) {
        const pts: (Pt | null)[] = [];
        for (let k = 0; k < 16; k++) {
          const ang = (k / 16) * Math.PI * 2;
          const p = W(side * (first.w + 0.03), spec.wheelR / ky + (Math.sin(ang) * r) / ky, wv + (Math.cos(ang) * r) / kv);
          pts.push(P(p[0], p[1], p[2]));
        }
        if (pts.some((p) => !p)) continue;
        ctx.fillStyle = color;
        ctx.beginPath();
        pts.forEach((p, i) => (i ? ctx.lineTo(p![0], p![1]) : ctx.moveTo(p![0], p![1])));
        ctx.closePath();
        ctx.fill();
      }
    }
  }
  ctx.lineJoin = "miter";
  ctx.globalAlpha = 1;
}

// Paint colours for other traffic: muted, like the greys of a driving visualisation but not identical.
const PAINTS = ["#aeb4be", "#8e959f", "#c9ced6", "#6f7782", "#9aa3b0", "#b7b1a8"];
const CAUSE_PAINT = "#e0a83a";

function heading(a: Agent): [number, number] {
  if (a.across) return [Math.sign(a.vx ?? 1) || 1, 0];
  return a.v < 0 ? [0, -1] : [0, 1];
}

function vehicleModel(ctx: CanvasRenderingContext2D, P: Proj, cam: Cam, a: Agent, cause: boolean, alpha: number) {
  const kind = a.kind as "car" | "van" | "ambulance";
  const size = SIZE[kind];
  const fwd = heading(a);
  const [len, wid] = a.across ? [size.width, size.length] : [size.length, size.width];
  shadow(ctx, P, a.x, a.s, len, wid, alpha);
  const idn = Number(a.id.replace(/\D/g, "")) || 0;
  const paint = cause ? CAUSE_PAINT : kind === "ambulance" ? "#eef2f6" : PAINTS[Math.floor(hash(idn + 11) * PAINTS.length)];
  vehicleBody(ctx, P, cam, kind === "car" ? SEDAN : VAN, size, a.x, a.s, fwd, { paint }, alpha);
}

// --- People: articulated figures with a walking or pedalling cycle -------------------------------

const SHIRTS = ["#7d8899", "#94785f", "#5f7a6e", "#8a6f86", "#a1a7b0", "#55657a", "#9b8a6a"];
const PANTS = ["#30353e", "#3d4757", "#4b4740", "#262a31"];
const SKIN = ["#efd3bd", "#d3a684", "#a87452", "#6f4a33"];
const HAIR = ["#1d1a18", "#3b2a1f", "#5e4630", "#8b8f96"];

function limb(ctx: CanvasRenderingContext2D, P: Proj, f: number, pts: V3[], widthM: number, color: string) {
  const sp = pts.map((p) => P(p[0], p[1], p[2]));
  if (sp.some((p) => !p)) return;
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1, (widthM * f) / sp[0]![2]);
  ctx.beginPath();
  sp.forEach((p, i) => (i ? ctx.lineTo(p![0], p![1]) : ctx.moveTo(p![0], p![1])));
  ctx.stroke();
}

function person(ctx: CanvasRenderingContext2D, P: Proj, f: number, a: Agent, t: number, alpha: number, cause: boolean) {
  const idn = Number(a.id.replace(/\D/g, "")) || 0;
  const pick = <T,>(arr: T[], k: number) => arr[Math.floor(hash(idn * 7 + k) * arr.length)];
  const shirt = cause ? "#f59e0b" : pick(SHIRTS, 1);
  const pants = cause ? "#9a5b12" : pick(PANTS, 2);
  const skin = pick(SKIN, 3);
  const hair = pick(HAIR, 4);
  const speed = Math.hypot(a.v, a.vx ?? 0);
  const fwd: [number, number] = speed > 0.05 ? [(a.vx ?? 0) / speed, a.v / speed] : [-1, 0]; // standing: facing the road
  const rt: [number, number] = [fwd[1], -fwd[0]];
  const tall = 0.92 + hash(idn * 7 + 5) * 0.14;
  const amp = Math.min(1, speed / 1.1);
  const phase = t * 7.5 * Math.max(0.6, speed / 1.4) + idn;
  const swing = Math.sin(phase) * 0.3 * amp;
  const lift = (k: number) => Math.max(0, Math.sin(phase + k)) * 0.09 * amp;
  const at = (side: number, fw: number, y: number): V3 => [a.x + side * rt[0] + fw * fwd[0], y * tall, a.s + side * rt[1] + fw * fwd[1]];

  // Ground shadow.
  const g = P(a.x, 0, a.s);
  if (g) {
    ctx.globalAlpha = alpha * 0.35;
    ctx.fillStyle = "#6b7280";
    ctx.beginPath();
    ctx.ellipse(g[0], g[1], (0.38 * f) / g[2], (0.14 * f) / g[2], 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = alpha;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  const legs = [-1, 1].map((side) => {
    const sw = swing * side;
    return { side, pts: [at(side * 0.1, 0, 0.93), at(side * 0.1, sw * 0.5 + 0.05, 0.5 + lift(side > 0 ? 0 : Math.PI) * 0.6), at(side * 0.1, sw, 0.06 + lift(side > 0 ? 0 : Math.PI))] };
  });
  const arms = [-1, 1].map((side) => {
    const sw = -swing * side * 0.8;
    return { side, pts: [at(side * 0.2, 0, 1.4), at(side * 0.23, sw * 0.5, 1.13), at(side * 0.22, sw + 0.06 * amp, 0.88)] };
  });
  // Draw the far side first.
  const depth = (p: V3) => P(p[0], p[1], p[2])?.[2] ?? 0;
  const farFirst = <T extends { pts: V3[] }>(xs: T[]) => [...xs].sort((p, q) => depth(q.pts[0]) - depth(p.pts[0]));
  const [farLeg, nearLeg] = farFirst(legs);
  const [farArm, nearArm] = farFirst(arms);

  limb(ctx, P, f, farArm.pts, 0.1, shirt);
  limb(ctx, P, f, [farArm.pts[2], farArm.pts[2]], 0.1, skin);
  limb(ctx, P, f, farLeg.pts, 0.15, pants);
  limb(ctx, P, f, nearLeg.pts, 0.15, pants);
  // Torso: hips to shoulders, widened by a filled quad so it reads from any angle.
  const quad = [at(-0.15, 0, 0.92), at(0.15, 0, 0.92), at(0.2, 0, 1.43), at(-0.2, 0, 1.43)].map((p) => P(p[0], p[1], p[2]));
  if (quad.every(Boolean)) {
    ctx.fillStyle = shirt;
    ctx.beginPath();
    quad.forEach((p, i) => (i ? ctx.lineTo(p![0], p![1]) : ctx.moveTo(p![0], p![1])));
    ctx.closePath();
    ctx.fill();
  }
  limb(ctx, P, f, [at(0, 0, 0.98), at(0, 0.02, 1.38)], 0.27, shirt);
  limb(ctx, P, f, nearArm.pts, 0.1, shirt);
  limb(ctx, P, f, [nearArm.pts[2], nearArm.pts[2]], 0.1, skin);
  // Neck and head, with hair on the crown and back.
  limb(ctx, P, f, [at(0, 0, 1.44), at(0, 0, 1.52)], 0.09, skin);
  const head = P(...at(0, 0, 1.62));
  if (head) {
    const r = Math.max(1.5, (0.115 * tall * f) / head[2]);
    ctx.fillStyle = skin;
    ctx.beginPath();
    ctx.arc(head[0], head[1], r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = hair;
    ctx.beginPath();
    ctx.arc(head[0], head[1] - r * 0.15, r * 1.02, Math.PI * 1.05, Math.PI * 1.95);
    ctx.fill();
  }
  ctx.lineCap = "butt";
  ctx.lineJoin = "miter";
  ctx.globalAlpha = 1;
}

function cyclist(ctx: CanvasRenderingContext2D, P: Proj, f: number, a: Agent, t: number, alpha: number, cause: boolean) {
  const idn = Number(a.id.replace(/\D/g, "")) || 0;
  const jersey = cause ? "#f59e0b" : SHIRTS[Math.floor(hash(idn * 7 + 1) * SHIRTS.length)];
  const pants = cause ? "#9a5b12" : "#2b3038";
  const skin = SKIN[Math.floor(hash(idn * 7 + 3) * SKIN.length)];
  const frame = cause ? "#b77a16" : "#9aa1ab";
  const fwd: [number, number] = a.v < 0 ? [0, -1] : [0, 1];
  const rt: [number, number] = [fwd[1], -fwd[0]];
  const at = (side: number, fw: number, y: number): V3 => [a.x + side * rt[0] + fw * fwd[0], y, a.s + side * rt[1] + fw * fwd[1]];
  const crankA = t * Math.max(1, Math.abs(a.v)) * 1.6 + idn;

  const g = P(a.x, 0, a.s);
  if (g) {
    ctx.globalAlpha = alpha * 0.35;
    ctx.fillStyle = "#6b7280";
    ctx.beginPath();
    ctx.ellipse(g[0], g[1], (0.35 * f) / g[2], (0.9 * f) / g[2] / 3, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = alpha;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  // Wheels: circles in the bike's plane, so they foreshorten correctly.
  for (const wf of [-0.55, 0.55]) {
    const pts: (Pt | null)[] = [];
    for (let k = 0; k <= 18; k++) {
      const ang = (k / 18) * Math.PI * 2;
      pts.push(P(...at(0, wf + Math.cos(ang) * 0.34, 0.34 + Math.sin(ang) * 0.34)));
    }
    if (pts.some((p) => !p)) continue;
    ctx.strokeStyle = "#0e1013";
    ctx.lineWidth = Math.max(1.2, (0.07 * f) / pts[0]![2]);
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(p![0], p![1]) : ctx.moveTo(p![0], p![1])));
    ctx.stroke();
  }
  // Frame: rear hub, crank, seat, head tube, front hub.
  const hubR = at(0, -0.55, 0.34);
  const crank = at(0, -0.05, 0.32);
  const seat = at(0, -0.22, 0.92);
  const headT = at(0, 0.36, 0.9);
  const hubF = at(0, 0.55, 0.34);
  limb(ctx, P, f, [hubR, crank, seat, hubR], 0.045, frame);
  limb(ctx, P, f, [seat, headT, crank], 0.045, frame);
  limb(ctx, P, f, [headT, hubF], 0.045, frame);
  limb(ctx, P, f, [at(-0.24, 0.34, 1.03), at(0.24, 0.34, 1.03)], 0.04, "#2a2e35");

  const pedal = (k: number) => at(k * 0.12, -0.05 + Math.cos(crankA + (k > 0 ? 0 : Math.PI)) * 0.17, 0.32 + Math.sin(crankA + (k > 0 ? 0 : Math.PI)) * 0.17);
  const hip = (k: number) => at(k * 0.1, -0.24, 1.0);
  const knee = (k: number) => {
    const p = pedal(k);
    const h = hip(k);
    return [(p[0] + h[0]) / 2 + fwd[0] * 0.22, (p[1] + h[1]) / 2 + 0.12, (p[2] + h[2]) / 2 + fwd[1] * 0.22] as V3;
  };
  for (const k of [-1, 1]) limb(ctx, P, f, [hip(k), knee(k), pedal(k)], 0.14, pants);
  // Torso leans forward to the bars.
  const shoulder = at(0, 0.12, 1.42);
  limb(ctx, P, f, [at(0, -0.24, 1.02), shoulder], 0.3, jersey);
  for (const k of [-1, 1]) limb(ctx, P, f, [at(k * 0.19, 0.12, 1.4), at(k * 0.22, 0.25, 1.2), at(k * 0.22, 0.34, 1.05)], 0.09, jersey);
  const head = P(...at(0, 0.24, 1.6));
  if (head) {
    const r = Math.max(1.5, (0.12 * f) / head[2]);
    ctx.fillStyle = skin;
    ctx.beginPath();
    ctx.arc(head[0], head[1], r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = cause ? "#fde68a" : "#d8dde4"; // helmet
    ctx.beginPath();
    ctx.ellipse(head[0], head[1] - r * 0.25, r * 1.15, r * 0.85, 0, Math.PI, Math.PI * 2);
    ctx.fill();
  }
  ctx.lineCap = "butt";
  ctx.lineJoin = "miter";
  ctx.globalAlpha = 1;
}

function agent(ctx: CanvasRenderingContext2D, P: Proj, cam: Cam, a: Agent, f: number, t: number, alpha: number, cause: boolean, blinkOn: boolean) {
  if (a.kind === "pedestrian") return person(ctx, P, f, a, t, alpha, cause);
  if (a.kind === "cyclist") return cyclist(ctx, P, f, a, t, alpha, cause);
  vehicleModel(ctx, P, cam, a, cause, alpha);
  const size = SIZE[a.kind];
  if (a.kind === "ambulance") {
    // Light bar alternates red and blue.
    for (const [dx, color] of [[-0.6, blinkOn ? "#ef4444" : "#1e3a8a"], [0.6, blinkOn ? "#1e3a8a" : "#3b82f6"]] as const) {
      const p = P(a.x + dx, size.height + 0.15, a.s - size.length / 2 + 0.6);
      if (!p) continue;
      glow(ctx, p[0], p[1], (0.45 * f) / p[2], color);
    }
  } else if (a.hazards && blinkOn) {
    for (const dx of [-size.width / 2, size.width / 2]) {
      const p = P(a.x + dx, 0.75, a.s - size.length / 2);
      if (p) glow(ctx, p[0], p[1], (0.3 * f) / p[2], "#f59e0b");
    }
  }
}

function egoCar(ctx: CanvasRenderingContext2D, P: Proj, cam: Cam, w: World, blinkOn: boolean, f: number) {
  const { egoX: x, egoS: s } = w;
  // Soft blue glow under our car.
  const c = P(x, 0, s);
  if (c) {
    const r = (3.4 * f) / c[2];
    const g = ctx.createRadialGradient(c[0], c[1], 0, c[0], c[1], r);
    g.addColorStop(0, "rgba(59,130,246,0.28)");
    g.addColorStop(1, "rgba(59,130,246,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(c[0], c[1], r, r * 0.45, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  const braking = w.decision.targetV < w.egoV - 0.2 || (w.egoV < 0.1 && w.decision.kind !== "parked");
  // The body points where the car is actually going, so a lane change shows as a gentle yaw.
  const sp = Math.hypot(w.egoVx, w.egoV);
  const fwd: [number, number] = sp > 0.3 ? [w.egoVx / sp, w.egoV / sp] : [0, 1];
  vehicleBody(ctx, P, cam, COUPE_SUV, EGO, x, s, fwd, { paint: "#6a7380", glass: "#0e1218", tail: braking ? "#ff2626" : "#9b1c1c", lightBar: true }, 1);
  // Turn signal when changing lateral position (intent), hazards when pulling over.
  const dx = w.decision.targetX - w.egoX;
  const hazards = w.decision.kind === "pull_over" || (w.decision.kind === "ambulance" && w.egoV < 0.5);
  const sides = hazards ? [-1, 1] : Math.abs(dx) > 0.25 && w.egoV > 0.2 ? [Math.sign(dx)] : [];
  if (blinkOn) {
    for (const side of sides) {
      const p = P(x + (side * EGO.width) / 2, 0.7, s - EGO.length / 2);
      if (p) glow(ctx, p[0], p[1], Math.min(4.5, (0.14 * f) / p[2]), "#f59e0b");
    }
  }
  // Brake lights while slowing or stopped.
  if (w.decision.targetV < w.egoV - 0.2 || (w.egoV < 0.1 && w.decision.kind !== "parked")) {
    for (const side of [-1, 1]) {
      const p = P(x + side * (EGO.width / 2 - 0.25), 0.72, s - EGO.length / 2);
      if (p) glow(ctx, p[0], p[1], Math.min(4, (0.12 * f) / p[2]), "#ef4444");
    }
  }
}

function trafficLight(ctx: CanvasRenderingContext2D, P: Proj, s: number, color: "red" | "green", f: number, alpha: number) {
  const base = P(ROAD.curbR + 0.6, 0, s);
  const topPole = P(ROAD.curbR + 0.6, 5.6, s);
  const armEnd = P(0.4, 5.6, s);
  if (!base || !topPole || !armEnd) return;
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = "#9ca3af";
  ctx.lineWidth = Math.max(2, (0.22 * f) / base[2]);
  ctx.beginPath();
  ctx.moveTo(base[0], base[1]);
  ctx.lineTo(topPole[0], topPole[1]);
  ctx.lineTo(armEnd[0], armEnd[1]);
  ctx.stroke();
  const head = P(0.4, 5.0, s);
  if (head) {
    const u = (0.42 * f) / head[2];
    ctx.fillStyle = "#111827";
    ctx.fillRect(head[0] - u * 0.75, head[1] - u * 2.2, u * 1.5, u * 3.6);
    const lights: [string, boolean][] = [["#ef4444", color === "red"], ["#f59e0b", false], ["#22c55e", color === "green"]];
    lights.forEach(([c, on], i) => {
      const y = head[1] - u * 1.45 + i * u * 1.15;
      if (on) glow(ctx, head[0], y, u * 0.5, c);
      else {
        ctx.fillStyle = "#1f2937";
        ctx.beginPath();
        ctx.arc(head[0], y, u * 0.45, 0, Math.PI * 2);
        ctx.fill();
      }
    });
  }
  ctx.globalAlpha = 1;
}

function glow(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  ctx.shadowColor = color;
  ctx.shadowBlur = Math.max(8, r * 4);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, Math.max(1.5, r), 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;
}
