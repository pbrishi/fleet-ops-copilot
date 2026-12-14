"use client";

import { ArrowLeft, ArrowRight, ArrowUp, Construction, CornerUpLeft, Flag, TriangleAlert } from "lucide-react";
import { useEffect, useRef } from "react";
import { formatDistance, nextManeuver } from "../rider-app/geo";
import { useRide } from "../rider-app/RideProvider";
import { remainingM, unbeltedSeats, type State } from "../rider-app/trip";
import { useCabinUI } from "./CabinProvider";
import { SPEED_LIMIT_MPH } from "./drive";
import { drawScene, type View } from "./scene";

const TURN = { left: ArrowLeft, right: ArrowRight, straight: ArrowUp, uturn: CornerUpLeft };

// While parked, tell the rider the next thing they need to do to get moving.
function parkedHint(state: State) {
  const t = state.trip;
  if (state.phase === "arrived_destination") return "You've arrived. Take your belongings.";
  if (state.phase === "stopped_safe") return "Stopped at the curb. Tap Continue when you're ready.";
  if (state.phase === "en_route") return "Driving to pick up the rider.";
  if (state.phase === "arrived_pickup") return "Parked at the pickup. Waiting for the rider.";
  if (state.phase !== "boarding" || !t) return "Book a ride in the Copilot Rides app to get going.";
  const n = unbeltedSeats(t).length;
  return n ? `Waiting for ${n} seatbelt${n === 1 ? "" : "s"}. Tap Fasten seatbelt on the center screen.` : "Everyone's buckled. Tap Start ride on the center screen.";
}

// Driver-style display of what the car sees and what it intends to do (Tesla-inspired).
export function AutonomyScreen() {
  const { world, snap, speedOffset } = useCabinUI();
  const { state } = useRide();
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef<View>({ hold: 0 });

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
      drawScene(ctx, w, h, world.current, now / 1000, view.current);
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
  // Curve the drawn road into the next turn as the car reaches it (a city turn is roughly a 12 m radius
  // seen from the chase camera; drawn gentler so it reads as a sweep, not a snap).
  const turnSign = next && next.inM < 55 ? (next.direction === "right" ? 1 : next.direction === "straight" ? 0 : -1) : 0;
  useEffect(() => {
    view.current.bendTarget = turnSign / 38;
  }, [turnSign]);
  const TurnIcon = arriving ? Flag : next ? TURN[next.direction] : ArrowUp;
  const blink = (side: -1 | 1) => (snap.hazards || snap.blinker === side ? "animate-[blink_0.9s_steps(2,start)_infinite] text-emerald-500" : "text-slate-300");
  const maxMph = SPEED_LIMIT_MPH + speedOffset;

  // Tesla-style: the scene carries the intent (path, stop bar, highlighted object); no text banners.
  // The plain-language reason is still announced to screen readers.
  return (
    <div className="relative h-full w-full overflow-hidden bg-[#e9ebee] font-sans text-slate-900">
      <canvas ref={canvas} className="absolute inset-0 h-full w-full" aria-label="Visualization of the road around the car" role="img" />
      <div role="status" aria-live="polite" className="sr-only">
        {snap.kind === "parked" ? parkedHint(state) : `${snap.explanation.title}. ${snap.explanation.detail}`}
      </div>

      {/* Top-left: gear, speed, speed limit and set speed, next turn */}
      <div className="absolute left-6 top-5 flex items-start gap-4">
        <div>
          <div className="flex gap-1.5 text-[12px] font-semibold tracking-[0.2em]">
            {"PRND".split("").map((g) => (
              <span key={g} className={g === gear ? "text-slate-900" : "text-slate-400"}>{g}</span>
            ))}
          </div>
          <div className="mt-1 flex items-center gap-2">
            <ArrowLeft className={`h-4 w-4 ${blink(-1)}`} strokeWidth={3} aria-hidden />
            <div className="text-center">
              <div className="text-[48px] font-light leading-none tabular-nums">{snap.speedMph}</div>
              <div className="text-[10px] font-medium tracking-widest text-slate-500">MPH</div>
            </div>
            <ArrowRight className={`h-4 w-4 ${blink(1)}`} strokeWidth={3} aria-hidden />
          </div>
        </div>
        <div className="mt-5 flex flex-col items-center gap-1">
          <div className="flex h-[48px] w-[38px] flex-col items-center justify-center rounded-md border-2 border-slate-900 bg-white text-slate-900" aria-label={`Speed limit ${SPEED_LIMIT_MPH}`}>
            <span className="text-[6.5px] font-bold leading-none">SPEED</span>
            <span className="text-[6.5px] font-bold leading-none">LIMIT</span>
            <span className="text-[18px] font-bold leading-none">{SPEED_LIMIT_MPH}</span>
          </div>
          <div className="text-[10px] font-medium text-slate-500" aria-label={`Set speed ${maxMph} miles per hour`}>MAX {maxMph}</div>
        </div>
        {snap.light && (
          <div className="mt-5 flex flex-col gap-1 rounded-md bg-slate-900 p-1.5" aria-label={`Traffic light ${snap.light}`}>
            <span className={`h-2.5 w-2.5 rounded-full ${snap.light === "red" ? "bg-red-500 shadow-[0_0_8px_#ef4444]" : "bg-white/15"}`} />
            <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
            <span className={`h-2.5 w-2.5 rounded-full ${snap.light === "green" ? "bg-green-500 shadow-[0_0_8px_#22c55e]" : "bg-white/15"}`} />
          </div>
        )}
        {driving && (
          <div className="mt-5 flex items-center gap-2 rounded-xl bg-white/80 px-3 py-1.5 shadow-sm backdrop-blur">
            <TurnIcon className="h-5 w-5 text-slate-700" strokeWidth={2.5} />
            <div className="leading-tight">
              <div className="text-[13px] font-semibold tabular-nums">{arriving ? formatDistance(left) : next ? formatDistance(next.inM) : formatDistance(left)}</div>
              <div className="max-w-[180px] truncate text-[10.5px] text-slate-500">{arriving ? `${t!.destination.name}, on the right` : next ? next.instruction : `Continue to ${t!.destination.name}`}</div>
            </div>
          </div>
        )}
      </div>

      {/* Top-right: status */}
      <div className="absolute right-6 top-5 flex items-center gap-3 text-[11px] text-slate-500">
        {snap.hazards && <TriangleAlert className="h-4 w-4 animate-pulse text-red-500" aria-label="Hazard lights on" />}
        <span>78%</span>
        <span>64°F</span>
      </div>

      {/* Road closure: the one other thing called out, briefly, as the car takes the new route */}
      {driving && t?.detour && state.simTime - t.detour.at < 40 && !snap.behind && (
        <div className="absolute inset-x-0 bottom-6 flex justify-center">
          <div className="flex items-center gap-2 rounded-full bg-white/85 px-3.5 py-1.5 text-[12px] text-slate-700 shadow-sm backdrop-blur">
            <Construction className="h-4 w-4 text-amber-500" />
            {t.detour.reason} · {t.detour.where} · New route
          </div>
        </div>
      )}

      {/* Behind us: off camera, so it's the one thing called out */}
      {snap.behind && (
        <div className="absolute inset-x-0 bottom-6 flex justify-center">
          <div className="flex items-center gap-2 rounded-full bg-white/85 px-3.5 py-1.5 text-[12px] text-slate-700 shadow-sm backdrop-blur">
            <span className="h-2 w-2 animate-[blink_0.5s_steps(2,start)_infinite] rounded-full bg-red-500" />
            <span className="h-2 w-2 animate-[blink_0.5s_steps(2,end)_infinite] rounded-full bg-blue-500" />
            {snap.behind.label} behind · {snap.behind.m} m
          </div>
        </div>
      )}
    </div>
  );
}
