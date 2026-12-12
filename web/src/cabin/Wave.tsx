"use client";

import { useEffect, useRef } from "react";
import type { AssistantState } from "./useAssistant";

// Voice assistant waveform along the bottom of the screen (Rivian-inspired). Idle it's a faint,
// almost flat line so it never competes with the content; it swells with your voice while
// listening, shimmers while thinking, and moves with the reply while speaking.
export function Wave({ state, level }: { state: AssistantState; level: React.RefObject<number> }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    const el = canvas.current!;
    const ctx = el.getContext("2d")!;
    let raf = 0;
    let amp = 0;
    let glow = 0;
    const draw = (ms: number) => {
      const t = ms / 1000;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const { clientWidth: w, clientHeight: h } = el;
      if (el.width !== Math.round(w * dpr)) el.width = Math.round(w * dpr);
      if (el.height !== Math.round(h * dpr)) el.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const s = stateRef.current;
      const target =
        s === "listening" ? 3 + (level.current ?? 0) * 16 : s === "speaking" ? 5 + 9 * Math.abs(Math.sin(t * 6.3) * Math.sin(t * 2.1 + 1)) : s === "thinking" ? 4 : 1.2;
      amp += (target - amp) * 0.18;
      glow += ((s === "idle" ? 0.35 : 1) - glow) * 0.08;

      const grad = ctx.createLinearGradient(0, 0, w, 0);
      grad.addColorStop(0, "rgba(56,189,248,0)");
      grad.addColorStop(0.15, "#38bdf8");
      grad.addColorStop(0.4, "#34d399");
      grad.addColorStop(0.6, "#facc15");
      grad.addColorStop(0.8, "#fb923c");
      grad.addColorStop(1, "rgba(251,146,60,0)");

      const mid = h / 2;
      const layers = [
        { k: 0.012, speed: 1.3, a: 1, width: 2.5, alpha: 1 },
        { k: 0.021, speed: -1.9, a: 0.6, width: 1.5, alpha: 0.55 },
        { k: 0.006, speed: 0.8, a: 0.8, width: 1, alpha: 0.35 },
      ];
      ctx.shadowColor = "#38bdf8";
      ctx.shadowBlur = 12 * glow;
      for (const L of layers) {
        ctx.globalAlpha = L.alpha * glow;
        ctx.strokeStyle = grad;
        ctx.lineWidth = L.width;
        ctx.beginPath();
        for (let x = 0; x <= w; x += 4) {
          const env = Math.sin((Math.PI * x) / w); // taper at the edges
          // Thinking: a pulse that travels across the screen.
          const pulse = s === "thinking" ? Math.exp(-(((x / w - ((t * 0.6) % 1)) * 7) ** 2)) * 2.2 : 1;
          const y = mid + Math.sin(x * L.k + t * L.speed * 3) * amp * L.a * env * pulse;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [level]);

  return <canvas ref={canvas} className="pointer-events-none h-full w-full" aria-hidden />;
}
