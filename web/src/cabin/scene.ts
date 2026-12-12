// Canvas renderer for the autonomy display, in the style of Tesla's driving visualisation:
// grey 3D models of what the car sees, white lane lines, and a blue ribbon for its planned path.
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
const LABEL: Record<string, string> = { pedestrian: "Pedestrian", cyclist: "Cyclist", van: "Double-parked van", ambulance: "Ambulance", car: "Cross traffic" };

const hash = (n: number) => {
  let h = (n * 2654435761) >>> 0;
  h ^= h >>> 13;
  return (Math.imul(h, 1274126177) >>> 0) / 4294967296;
};

export function drawScene(ctx: CanvasRenderingContext2D, w: number, h: number, world: World, now: number) {
  const f = h * 1.05;
  const horizon = h * 0.17;
  const cy = horizon + f * Math.tan(PITCH);
  const camS = world.egoS - CAM_BACK;
  const camX = world.egoX * 0.55;
  const P = (x: number, y: number, s: number): Pt | null => {
    const dx = x - camX;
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
  bg.addColorStop(0, "#0c0e12");
  bg.addColorStop(0.25, "#16191f");
  bg.addColorStop(1, "#1d2027");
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
  ground(ROAD.curbL, ROAD.curbR, near, far, "#23262d");
  ground(ROAD.curbR, ROAD.curbR + 4, near, far, "#2a2d35");
  ground(ROAD.curbL - 4, ROAD.curbL, near, far, "#2a2d35");
  const haze = ctx.createLinearGradient(0, horizon, 0, horizon + h * 0.22);
  haze.addColorStop(0, "rgba(22,25,31,1)");
  haze.addColorStop(1, "rgba(22,25,31,0)");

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
  line(-1.85, "#d6b85a", 0.1);
  line(-1.6, "#d6b85a", 0.1);
  line(1.75, "#e5e7eb", 0.12);
  line(ROAD.curbR, "#9ca3af", 0.15);
  line(ROAD.curbL, "#9ca3af", 0.15);

  // Sidewalk joints give a sense of speed.
  for (let s = Math.ceil(near / 5) * 5; s < far; s += 5) {
    for (const [a0, a1] of [[ROAD.curbR, ROAD.curbR + 4], [ROAD.curbL - 4, ROAD.curbL]]) {
      const a = P(a0, 0, s);
      const b = P(a1, 0, s);
      if (!a || !b) continue;
      ctx.globalAlpha = fade(s) * 0.35;
      ctx.strokeStyle = "#4b5160";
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
      for (let x = ROAD.curbL + 0.3; x < ROAD.curbR - 0.3; x += 1.2) ground(x, x + 0.6, ft.s - 1.5, ft.s + 1.5, "#d1d5db", fade(ft.s) * 0.75);
    }
    if (ft.kind === "stop_line") ground(-1.6, 1.75, ft.s - 0.25, ft.s + 0.25, "#e5e7eb", fade(ft.s) * 0.8);
  }

  ctx.fillStyle = haze;
  ctx.fillRect(0, horizon - 2, w, h * 0.22);

  // Planned path: a blue ribbon that ends where the car intends to stop.
  const d = world.decision;
  const pathStart = world.egoS + EGO.length / 2 - 0.5;
  const holding = d.stopAtS !== undefined && d.targetV < world.egoV + 0.5 && (d.stopAtS - pathStart) < 60;
  const pathEnd = holding ? Math.max(pathStart + 0.5, d.stopAtS!) : world.egoS + (world.egoV > 0.3 || d.targetV > 0.3 ? 55 : 6);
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
      g.addColorStop(1, holding ? "rgba(59,130,246,0.75)" : "rgba(59,130,246,0)");
      ctx.fillStyle = g;
      ctx.shadowColor = PATH_BLUE;
      ctx.shadowBlur = 18;
      ctx.beginPath();
      left.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
      [...right].reverse().forEach((p) => ctx.lineTo(p[0], p[1]));
      ctx.closePath();
      ctx.fill();
      ctx.shadowBlur = 0;
    }
    // Where it's holding: a stop bar coloured by the reason.
    if (holding) {
      const color = d.kind === "red_light" ? "#ef4444" : "#f59e0b";
      const a = P(xAt(pathEnd) - 1.4, 0.03, pathEnd);
      const b = P(xAt(pathEnd) + 1.4, 0.03, pathEnd);
      if (a && b) {
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(3, (0.35 * f) / a[2]);
        ctx.shadowColor = color;
        ctx.shadowBlur = 16;
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(b[0], b[1]);
        ctx.stroke();
        ctx.shadowBlur = 0;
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
      items.push({ depth: p[2] + 6, draw: () => box(ctx, P, camX, { x: x0 + 4.5, s: s0 + len / 2, len, wid: 9, y0: 0, y1: height }, { top: "#2b2f38", side: "#22252c", back: "#262931", edge: "rgba(148,163,184,0.18)" }, fade(s0)) });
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
    items.push({ depth: p[2], draw: () => agent(ctx, P, camX, a, f, fade(a.s), cause, blinkOn) });
  }

  const egoP = P(world.egoX, 0, world.egoS);
  if (egoP) items.push({ depth: egoP[2], draw: () => egoCar(ctx, P, camX, world, blinkOn, f) });

  items.sort((a, b) => b.depth - a.depth).forEach((it) => it.draw());

  // Label the object the car is reacting to.
  const cause = world.agents.find((a) => a.id === d.causeId);
  if (cause) {
    const top = P(cause.x, SIZE[cause.kind].height + 0.9, cause.s);
    if (top) label(ctx, top[0], top[1], LABEL[cause.kind] ?? "Object", d.kind === "red_light" ? "#ef4444" : "#f59e0b");
  }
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
  ctx.globalAlpha = alpha * 0.45;
  ctx.fillStyle = "#07080a";
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p![0], p![1]) : ctx.moveTo(p![0], p![1])));
  ctx.fill();
  ctx.globalAlpha = 1;
}

const GREY = { top: "#b8bec9", side: "#7d8491", back: "#959ca8" };
const GREY_CAUSE = { top: "#fde68a", side: "#b98a2e", back: "#d6a23c" };

function vehicleModel(ctx: CanvasRenderingContext2D, P: Proj, camX: number, x: number, s: number, kind: "car" | "van" | "ambulance", across: boolean, colors: BoxColors, alpha: number) {
  const size = SIZE[kind];
  const [len, wid] = across ? [size.width, size.length] : [size.length, size.width];
  shadow(ctx, P, x, s, len, wid, alpha);
  if (kind === "car") {
    box(ctx, P, camX, { x, s, len, wid, y0: 0.2, y1: 0.85 }, colors, alpha);
    const cabin = across ? { x: x - 0.1 * wid, s, len: len * 0.84, wid: wid * 0.55 } : { x, s: s - 0.1 * len, len: len * 0.55, wid: wid * 0.84 };
    box(ctx, P, camX, { ...cabin, y0: 0.85, y1: size.height }, { top: colors.top, side: colors.back, back: colors.side }, alpha);
  } else {
    box(ctx, P, camX, { x, s, len, wid, y0: 0.25, y1: size.height }, colors, alpha);
  }
}

function agent(ctx: CanvasRenderingContext2D, P: Proj, camX: number, a: Agent, f: number, alpha: number, cause: boolean, blinkOn: boolean) {
  const colors = cause ? GREY_CAUSE : GREY;
  if (a.kind === "pedestrian" || a.kind === "cyclist") {
    const foot = P(a.x, a.kind === "cyclist" ? 0.9 : 0, a.s);
    const head = P(a.x, a.kind === "cyclist" ? 1.65 : 1.62, a.s);
    if (!foot || !head) return;
    ctx.globalAlpha = alpha;
    if (a.kind === "cyclist") {
      const b0 = P(a.x, 0.35, a.s - 0.85);
      const b1 = P(a.x, 0.35, a.s + 0.85);
      if (b0 && b1) {
        ctx.strokeStyle = cause ? "#d6a23c" : "#8b929e";
        ctx.lineWidth = Math.max(1.5, (0.12 * f) / foot[2]);
        for (const c of [b0, b1]) {
          ctx.beginPath();
          ctx.arc(c[0], c[1], (0.34 * f) / c[2], 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }
    const width = Math.max(2, (0.42 * f) / foot[2]);
    ctx.strokeStyle = cause ? "#fbbf24" : "#c2c8d2";
    ctx.lineCap = "round";
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(foot[0], foot[1]);
    ctx.lineTo(head[0], head[1] + width * 0.9);
    ctx.stroke();
    ctx.fillStyle = cause ? "#fde68a" : "#dfe3ea";
    ctx.beginPath();
    ctx.arc(head[0], head[1], width * 0.55, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineCap = "butt";
    ctx.globalAlpha = 1;
    return;
  }
  const kind = a.kind;
  const colors2 = kind === "ambulance" ? { top: "#f1f5f9", side: "#cbd5e1", back: "#e2e8f0" } : colors;
  vehicleModel(ctx, P, camX, a.x, a.s, kind, !!a.across, colors2, alpha);
  const size = SIZE[kind];
  if (kind === "ambulance") {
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

function egoCar(ctx: CanvasRenderingContext2D, P: Proj, camX: number, w: World, blinkOn: boolean, f: number) {
  const { egoX: x, egoS: s } = w;
  // Soft blue glow under our car.
  const c = P(x, 0, s);
  if (c) {
    const r = (3.4 * f) / c[2];
    const g = ctx.createRadialGradient(c[0], c[1], 0, c[0], c[1], r);
    g.addColorStop(0, "rgba(59,130,246,0.45)");
    g.addColorStop(1, "rgba(59,130,246,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(c[0], c[1], r, r * 0.45, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  box(ctx, P, camX, { x, s, len: EGO.length, wid: EGO.width, y0: 0.2, y1: 0.85 }, { top: "#f8fafc", side: "#cbd5e1", back: "#e2e8f0" });
  box(ctx, P, camX, { x, s: s - 0.35, len: EGO.length * 0.55, wid: EGO.width * 0.82, y0: 0.85, y1: EGO.height }, { top: "#1f2937", side: "#334155", back: "#475569" });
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
  ctx.strokeStyle = "#6b7280";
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

function label(ctx: CanvasRenderingContext2D, x: number, y: number, text: string, color: string) {
  ctx.font = "600 13px var(--font-geist-sans), system-ui, sans-serif";
  const w = ctx.measureText(text).width + 16;
  ctx.fillStyle = "rgba(10,12,16,0.85)";
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(x - w / 2, y - 24, w, 22, 11);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "#f8fafc";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x, y - 13);
  ctx.textAlign = "start";
  ctx.textBaseline = "alphabetic";
}
