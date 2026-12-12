"use client";

import { ArrowLeft, ArrowRight, ArrowUp, CornerUpLeft, Flag, TriangleAlert } from "lucide-react";
import { useEffect, useRef } from "react";
import { formatDistance, nextManeuver } from "../rider-app/geo";
import { useRide } from "../rider-app/RideProvider";
import { remainingM } from "../rider-app/trip";
import { useCabinUI } from "./CabinProvider";
import { drawScene } from "./scene";

const TURN = { left: ArrowLeft, right: ArrowRight, straight: ArrowUp, uturn: CornerUpLeft };
const TONE = {
  calm: "border-white/10 bg-black/55 text-white",
  caution: "border-amber-400/50 bg-amber-950/70 text-amber-50",
  good: "border-emerald-400/40 bg-emerald-950/60 text-emerald-50",
};

// Driver-style display of what the car sees and what it intends to do (Tesla-inspired).
export function AutonomyScreen() {
  const { world, snap } = useCabinUI();
  const { state } = useRide();
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const el = canvas.current!;
    const ctx = el.getContext("2d")!;
    let raf = 0;
    const draw = (now: number) => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const { clientWidth: w, clientHeight: h } = el;
      if (el.width !== Math.round(w * dpr) || el.height !== Math.round(h * dpr)) {
        el.width = Math.round(w * dpr);
        el.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawScene(ctx, w, h, world.current, now / 1000);
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [world]);

  const t = state.trip;
  const driving = ["in_trip", "pulling_over"].includes(state.phase);
  const gear = driving || snap.speedMph > 0 ? "D" : "P";
  const route = t?.tripRoute;
  const left = remainingM(state);
  const next = driving && route ? nextManeuver(route, t!.travelledM) : null;
  const arriving = state.phase === "in_trip" && left < 350;
  const TurnIcon = arriving ? Flag : next ? TURN[next.direction] : ArrowUp;
  const blink = (side: -1 | 1) => (snap.hazards || snap.blinker === side ? "animate-[blink_0.9s_steps(2,start)_infinite] text-emerald-400" : "text-white/15");
  const e = snap.explanation;

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#16191f] font-sans text-white">
      <canvas ref={canvas} className="absolute inset-0 h-full w-full" aria-label="Visualization of the road around the car" role="img" />

      {/* Top-left: gear, speed, next turn, speed limit */}
      <div className="absolute left-6 top-5 flex items-start gap-5">
        <div>
          <div className="flex gap-1.5 text-[13px] font-semibold tracking-[0.2em]">
            {"PRND".split("").map((g) => (
              <span key={g} className={g === gear ? "text-sky-400" : "text-white/35"}>{g}</span>
            ))}
          </div>
          <div className="mt-1 flex items-center gap-2">
            <ArrowLeft className={`h-5 w-5 ${blink(-1)}`} strokeWidth={3} aria-hidden />
            <div className="text-center">
              <div className="text-[54px] font-light leading-none tabular-nums">{snap.speedMph}</div>
              <div className="text-[11px] font-medium tracking-widest text-white/60">MPH</div>
            </div>
            <ArrowRight className={`h-5 w-5 ${blink(1)}`} strokeWidth={3} aria-hidden />
          </div>
        </div>
        {driving && (
          <div className="mt-6 flex items-center gap-2.5 rounded-xl bg-black/45 px-3 py-2 backdrop-blur">
            <TurnIcon className="h-6 w-6" strokeWidth={2.5} />
            <div className="leading-tight">
              <div className="text-[15px] font-semibold tabular-nums">{arriving ? formatDistance(left) : next ? formatDistance(next.inM) : formatDistance(left)}</div>
              <div className="max-w-[200px] truncate text-[11px] text-white/70">{arriving ? `${t!.destination.name}, on the right` : next ? next.instruction : `Continue to ${t!.destination.name}`}</div>
            </div>
          </div>
        )}
        <div className="mt-6 flex h-[52px] w-[42px] flex-col items-center justify-center rounded-md border-2 border-black bg-white text-black">
          <span className="text-[7px] font-bold leading-none">SPEED</span>
          <span className="text-[7px] font-bold leading-none">LIMIT</span>
          <span className="text-[20px] font-bold leading-none">25</span>
        </div>
        {snap.light && (
          <div className="mt-6 flex flex-col gap-1 rounded-md bg-black/70 p-1.5" aria-label={`Traffic light ${snap.light}`}>
            <span className={`h-3 w-3 rounded-full ${snap.light === "red" ? "bg-red-500 shadow-[0_0_10px_#ef4444]" : "bg-white/10"}`} />
            <span className="h-3 w-3 rounded-full bg-white/10" />
            <span className={`h-3 w-3 rounded-full ${snap.light === "green" ? "bg-green-500 shadow-[0_0_10px_#22c55e]" : "bg-white/10"}`} />
          </div>
        )}
      </div>

      {/* Top-right: status */}
      <div className="absolute right-6 top-5 text-right text-[12px] text-white/60">
        <div className="flex items-center justify-end gap-3">
          {snap.hazards && <TriangleAlert className="h-4 w-4 animate-pulse text-red-400" aria-label="Hazard lights on" />}
          <span>78%</span>
          <span>64°F</span>
        </div>
        <div className="mt-1 text-[11px] text-sky-300/80">{t?.vehicle?.id ?? "AV"} · Autonomous · no driver</div>
      </div>

      {/* Intent: what the car is doing and why */}
      <div className="absolute inset-x-0 top-[120px] flex justify-center px-6">
        <div role="status" aria-live="polite" className={`max-w-[520px] rounded-2xl border px-4 py-2.5 text-center shadow-xl backdrop-blur transition-colors ${TONE[e.tone]}`}>
          <div className="text-[15px] font-semibold">{e.title}</div>
          <div className="text-[12px] opacity-80">{e.detail}</div>
        </div>
      </div>

      {/* Behind us: off camera, so call it out */}
      {snap.behind && (
        <div className="absolute inset-x-0 bottom-12 flex justify-center">
          <div className="flex items-center gap-2 rounded-full border border-red-400/40 bg-black/70 px-4 py-1.5 text-[13px]">
            <span className="h-2.5 w-2.5 animate-[blink_0.5s_steps(2,start)_infinite] rounded-full bg-red-500" />
            <span className="h-2.5 w-2.5 animate-[blink_0.5s_steps(2,end)_infinite] rounded-full bg-blue-500" />
            {snap.behind.label} approaching from behind · {snap.behind.m} m
          </div>
        </div>
      )}

      {/* Bottom: what the sensors see */}
      <div className="absolute bottom-4 left-6 flex gap-3 text-[11px] text-white/55">
        <span>
          Seeing <b className="font-semibold text-white/80">{snap.counts.vehicles}</b> vehicles · <b className="font-semibold text-white/80">{snap.counts.people}</b> people
          {snap.counts.cyclists ? (
            <>
              {" "}· <b className="font-semibold text-white/80">{snap.counts.cyclists}</b> cyclist{snap.counts.cyclists > 1 ? "s" : ""}
            </>
          ) : null}
        </span>
      </div>
      <div className="absolute bottom-4 right-6 flex items-center gap-3 text-[11px] text-white/55">
        <span className="flex items-center gap-1.5"><span className="h-1.5 w-5 rounded-full bg-[#3b82f6]" /> Planned path</span>
        <span className="flex items-center gap-1.5"><span className="h-1.5 w-5 rounded-full bg-amber-400" /> Reacting to</span>
      </div>
    </div>
  );
}
