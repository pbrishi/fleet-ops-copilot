"use client";

// Simulated CCTV feeds drawn on canvas from the depot state, so what the camera shows
// always matches the dashboard (occupied stalls, cars on lifts, arrivals, departures).

import { useEffect, useRef } from "react";
import { clockLabel, type CameraId, type Depot } from "./sim";

export const CAMERAS: { id: CameraId; label: string; code: string }[] = [
  { id: "charging", label: "Charging bay", code: "CAM-01" },
  { id: "repair", label: "Repair bay", code: "CAM-02" },
  { id: "entrance", label: "Entrance gate", code: "CAM-03" },
  { id: "exit", label: "Exit gate", code: "CAM-04" },
];

const W = 480;
const H = 270;

function car(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, label?: string, box?: string) {
  ctx.fillStyle = "#cbd5e1";
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 6);
  ctx.fill();
  ctx.fillStyle = "#475569";
  ctx.fillRect(x + w * 0.18, y + 4, w * 0.64, h * 0.22); // windshield
  ctx.fillStyle = "#1e293b";
  ctx.beginPath();
  ctx.arc(x + w / 2, y + h * 0.5, Math.min(w, h) * 0.14, 0, Math.PI * 2); // roof sensor
  ctx.fill();
  if (box) {
    ctx.strokeStyle = box;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x - 3, y - 3, w + 6, h + 6);
  }
  if (label) {
    ctx.font = "10px ui-monospace, monospace";
    ctx.fillStyle = box ?? "#e2e8f0";
    ctx.fillText(label, x - 2, y - 6);
  }
}

function person(ctx: CanvasRenderingContext2D, x: number, y: number, color: string, label: string) {
  ctx.fillStyle = "#f8fafc";
  ctx.beginPath();
  ctx.arc(x, y, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillRect(x - 4, y + 6, 8, 14);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.strokeRect(x - 10, y - 9, 20, 34);
  ctx.font = "10px ui-monospace, monospace";
  ctx.fillStyle = color;
  ctx.fillText(label, x - 10, y - 13);
}

function draw(ctx: CanvasRenderingContext2D, cam: CameraId, d: Depot, t: number) {
  ctx.fillStyle = "#1a2230";
  ctx.fillRect(0, 0, W, H);
  // Floor markings.
  ctx.strokeStyle = "rgba(250,204,21,0.35)";
  ctx.lineWidth = 2;
  ctx.setLineDash([10, 8]);
  ctx.beginPath();
  ctx.moveTo(0, H / 2);
  ctx.lineTo(W, H / 2);
  ctx.stroke();
  ctx.setLineDash([]);

  if (cam === "charging") {
    // Two rows of 7 stalls: C01–C07 top, C08–C14 bottom.
    d.chargers.forEach((c, i) => {
      const row = i < 7 ? 0 : 1;
      const col = i % 7;
      const x = 14 + col * 66;
      const y = row === 0 ? 40 : H / 2 + 22;
      ctx.strokeStyle = "rgba(226,232,240,0.25)";
      ctx.lineWidth = 1;
      ctx.strokeRect(x, y, 58, 84);
      const bad = c.health === "faulted" || c.health === "offline";
      const blink = bad && Math.floor(t / 500) % 2 === 0;
      ctx.fillStyle = bad ? (blink ? "#ef4444" : "#7f1d1d") : c.health === "derated" ? "#f59e0b" : "#22c55e";
      ctx.fillRect(x + 22, row === 0 ? y - 8 : y + 85, 14, 6); // charger pedestal light
      ctx.font = "9px ui-monospace, monospace";
      ctx.fillStyle = "#94a3b8";
      ctx.fillText(c.id, x + 3, y + 80);
      if (c.carId) car(ctx, x + 10, y + 12, 38, 56, `AV ${c.carId}`, bad ? "#f87171" : "#4ade80");
    });
    const s = d.safety.find((x) => x.camera === "charging" && !x.clearedAt);
    if (s) person(ctx, 150 + Math.sin(t / 900) * 30, H / 2 - 12, "#f87171", "PERSON 0.94");
  }

  if (cam === "repair") {
    d.repairBays.forEach((bay, i) => {
      const x = 40 + i * 220;
      ctx.strokeStyle = "rgba(226,232,240,0.3)";
      ctx.strokeRect(x, 50, 170, 185);
      ctx.fillStyle = "rgba(148,163,184,0.25)";
      ctx.fillRect(x + 20, 70, 14, 130);
      ctx.fillRect(x + 136, 70, 14, 130); // lift arms
      ctx.font = "10px ui-monospace, monospace";
      ctx.fillStyle = "#94a3b8";
      ctx.fillText(`LIFT ${bay}`, x + 4, 64);
      const c = d.cars.find((x) => x.spot.kind === "repair" && x.spot.id === bay);
      if (c) {
        car(ctx, x + 50, 84, 70, 116, `AV ${c.id}`, "#fbbf24");
        const working = d.tasks.find((tk) => tk.carId === c.id && tk.kind === "repair" && tk.status === "active");
        if (working) person(ctx, x + 30 + Math.sin(t / 700) * 6, 200, "#60a5fa", "TECH");
      }
    });
  }

  if (cam === "entrance" || cam === "exit") {
    const list = cam === "entrance" ? d.arrivals : d.departures;
    // Gate arm.
    const open = list.some((a) => d.clock - a.at < 1.2);
    ctx.strokeStyle = "#f8fafc";
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(60, H / 2 - 50);
    ctx.lineTo(open ? 70 : 220, open ? H / 2 - 140 : H / 2 - 50);
    ctx.stroke();
    ctx.fillStyle = "#ef4444";
    ctx.fillRect(48, H / 2 - 58, 18, 18);
    list.forEach((a, i) => {
      const age = d.clock - a.at; // 0..3 sim minutes
      const p = Math.min(1, age / 2);
      const y = cam === "entrance" ? -80 + p * (H + 40) : H - p * (H + 80);
      car(ctx, 120 + i * 90, y, 62, 100, `AV ${a.id}`, "#38bdf8");
    });
    ctx.font = "10px ui-monospace, monospace";
    ctx.fillStyle = "#94a3b8";
    ctx.fillText(cam === "entrance" ? "IN ▼" : "OUT ▲", W - 52, H - 14);
  }

  // Grain + scanlines.
  for (let i = 0; i < 260; i++) {
    ctx.fillStyle = `rgba(255,255,255,${Math.random() * 0.05})`;
    ctx.fillRect(Math.random() * W, Math.random() * H, 1.5, 1.5);
  }
  ctx.fillStyle = "rgba(0,0,0,0.12)";
  for (let y = 0; y < H; y += 3) ctx.fillRect(0, y, W, 1);
}

export function CameraFeed({ cam, depot, alert }: { cam: (typeof CAMERAS)[number]; depot: Depot; alert?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const depotRef = useRef(depot);
  useEffect(() => {
    depotRef.current = depot;
  }, [depot]);

  useEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    let raf = 0;
    let last = 0;
    const loop = (t: number) => {
      if (t - last > 120) {
        draw(ctx, cam.id, depotRef.current, t);
        last = t;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [cam.id]);

  return (
    <figure className={`relative overflow-hidden rounded-lg border bg-black ${alert ? "border-rose-500/70" : "border-white/10"}`}>
      <canvas ref={ref} width={W} height={H} className="block aspect-video w-full" aria-label={`${cam.label} camera, simulated`} role="img" />
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between bg-gradient-to-b from-black/70 to-transparent px-2.5 py-1.5 font-mono text-[11px] text-slate-200">
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 animate-pulse rounded-full bg-rose-500" aria-hidden />
          {cam.code} · {cam.label}
        </span>
        <span suppressHydrationWarning>{clockLabel(depot.clock)}</span>
      </div>
      <figcaption className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/70 to-transparent px-2.5 py-1.5 text-[11px] text-slate-300">
        <span>Simulated feed</span>
        {alert && <span className="rounded bg-rose-600 px-1.5 font-medium text-white">⚠ Person in AV lane</span>}
      </figcaption>
    </figure>
  );
}
