"use client";

// Two small SVG charts. Palette: first three dark-mode categorical slots
// (#338ced, #e76624, #00a888), validated against the slate-900 surface.

import { useState } from "react";
import type { Bucket } from "./ops";
import { clockLabel, touBand, touRate } from "./sim";

const BLUE = "#338ced";
const ORANGE = "#e76624";
const AQUA = "#00a888";

function Tip({ x, y, children }: { x: string; y: number; children: React.ReactNode }) {
  return (
    <div
      className="pointer-events-none absolute z-10 min-w-36 -translate-x-1/2 -translate-y-full rounded-md border border-white/10 bg-slate-950/95 px-2.5 py-1.5 text-xs text-slate-200 shadow-lg"
      style={{ left: x, top: y - 8 }}
    >
      {children}
    </div>
  );
}

const BAND_FILL = { peak: "rgba(220,60,61,0.10)", mid: "rgba(148,163,184,0.05)", off_peak: "rgba(51,140,237,0.07)" } as const;
const BAND_LABEL = { peak: "Peak", mid: "Mid", off_peak: "Off-peak" } as const;

export function EnergyChart({ hourlyKwh, nowHour }: { hourlyKwh: number[]; nowHour: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const w = 560;
  const h = 190;
  const pad = { l: 40, r: 8, t: 22, b: 22 };
  const max = Math.max(1000, ...hourlyKwh) * 1.1;
  const bw = (w - pad.l - pad.r) / 24;
  const y = (v: number) => pad.t + (h - pad.t - pad.b) * (1 - v / max);
  const ticks = [0, 500, 1000].filter((t) => t < max);
  // Contiguous rate bands.
  const bands: { from: number; to: number; band: ReturnType<typeof touBand> }[] = [];
  for (let hr = 0; hr < 24; hr++) {
    const b = touBand(hr);
    if (bands.length && bands[bands.length - 1].band === b) bands[bands.length - 1].to = hr + 1;
    else bands.push({ from: hr, to: hr + 1, band: b });
  }
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full" role="img" aria-label="Energy used per hour today, with time-of-use rate bands">
        {bands.map((b) => (
          <g key={b.from}>
            <rect x={pad.l + b.from * bw} y={pad.t} width={(b.to - b.from) * bw} height={h - pad.t - pad.b} fill={BAND_FILL[b.band]} />
            <text x={pad.l + b.from * bw + 4} y={pad.t - 7} className="fill-slate-400 text-[10px]">
              {BAND_LABEL[b.band]} ${touRate(b.from).toFixed(2)}
            </text>
          </g>
        ))}
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={w - pad.r} y1={y(t)} y2={y(t)} stroke="rgba(148,163,184,0.15)" />
            <text x={pad.l - 6} y={y(t) + 3} textAnchor="end" className="fill-slate-500 text-[10px]">
              {t}
            </text>
          </g>
        ))}
        {hourlyKwh.map((v, hr) => {
          const top = y(v);
          const bh = Math.max(0, h - pad.b - top);
          const x = pad.l + hr * bw + 1;
          return (
            <g key={hr} onMouseEnter={() => setHover(hr)} onMouseLeave={() => setHover(null)}>
              <rect x={pad.l + hr * bw} y={pad.t} width={bw} height={h - pad.t - pad.b} fill="transparent" />
              {bh > 0 && <path d={roundTop(x, top, bw - 2, bh, 3)} fill={BLUE} opacity={hr === nowHour ? 0.65 : hover === null || hover === hr ? 1 : 0.55} />}
              {hr === nowHour && <rect x={x - 0.5} y={top - 0.5} width={bw - 1} height={bh + 0.5} fill="none" stroke="#e2e8f0" strokeDasharray="2 2" />}
            </g>
          );
        })}
        {[0, 6, 12, 18].map((hr) => (
          <text key={hr} x={pad.l + hr * bw} y={h - 6} className="fill-slate-500 text-[10px]">
            {hr === 0 ? "12 AM" : hr === 12 ? "12 PM" : hr < 12 ? `${hr} AM` : `${hr - 12} PM`}
          </text>
        ))}
        <text x={4} y={pad.t + 4} className="fill-slate-500 text-[10px]">
          kWh
        </text>
      </svg>
      {hover !== null && (
        <Tip x={((pad.l + hover * bw + bw / 2) / w) * 100 + "%"} y={56}>
          <div className="font-medium">
            {clockLabel(hover * 60)}–{clockLabel(hover * 60 + 60)}
            {hover === nowHour && " (so far)"}
          </div>
          <div className="tabular-nums">{Math.round(hourlyKwh[hover]).toLocaleString()} kWh · ${(hourlyKwh[hover] * touRate(hover)).toFixed(0)}</div>
          <div className="text-slate-400">{BAND_LABEL[touBand(hover)]} rate ${touRate(hover).toFixed(2)}/kWh</div>
        </Tip>
      )}
    </div>
  );
}

function roundTop(x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, h, w / 2);
  return `M${x},${y + h} V${y + rr} Q${x},${y} ${x + rr},${y} H${x + w - rr} Q${x + w},${y} ${x + w},${y + rr} V${y + h} Z`;
}

const SERIES = [
  { key: "in_trip", label: "On a trip", color: BLUE },
  { key: "waiting", label: "Waiting for a ride", color: ORANGE },
  { key: "returning", label: "Heading back", color: AQUA },
] as const;

export function ArrivalChart({ buckets }: { buckets: Bucket[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const w = 560;
  const h = 200;
  const pad = { l: 28, r: 8, t: 20, b: 22 };
  const max = Math.max(6, ...buckets.map((b) => b.in_trip + b.waiting + b.returning)) + 1;
  const bw = (w - pad.l - pad.r) / buckets.length;
  const unit = (h - pad.t - pad.b) / max;
  return (
    <div>
      <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-300">
        {SERIES.map((s) => (
          <span key={s.key} className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} aria-hidden />
            {s.label}
          </span>
        ))}
        <span className="flex items-center gap-1.5">
          <span className="font-semibold" style={{ color: "#f87171" }} aria-hidden>
            ▲
          </span>
          Would wait for a charger
        </span>
      </div>
      <div className="relative">
        <svg viewBox={`0 0 ${w} ${h}`} className="w-full" role="img" aria-label="Expected depot arrivals per 15 minutes for the next 3 hours">
          {Array.from({ length: Math.floor(max / 2) + 1 }, (_, i) => i * 2).map((t) => (
            <g key={t}>
              <line x1={pad.l} x2={w - pad.r} y1={h - pad.b - t * unit} y2={h - pad.b - t * unit} stroke="rgba(148,163,184,0.15)" />
              <text x={pad.l - 6} y={h - pad.b - t * unit + 3} textAnchor="end" className="fill-slate-500 text-[10px]">
                {t}
              </text>
            </g>
          ))}
          {buckets.map((b, i) => {
            const x = pad.l + i * bw + 3;
            let yy = h - pad.b;
            const segs = SERIES.map((s) => {
              const v = b[s.key];
              const sh = v * unit;
              yy -= sh;
              return { s, v, y: yy, sh };
            }).filter((g) => g.v > 0);
            const total = b.in_trip + b.waiting + b.returning;
            return (
              <g key={i} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
                <rect x={pad.l + i * bw} y={pad.t} width={bw} height={h - pad.t - pad.b} fill="transparent" />
                {segs.map((g, k) => (
                  <path key={g.s.key} d={k === segs.length - 1 ? roundTop(x, g.y + 1, bw - 6, g.sh - 2, 4) : `M${x},${g.y + 1} h${bw - 6} v${g.sh - 2} h${-(bw - 6)} Z`} fill={g.s.color} opacity={hover === null || hover === i ? 1 : 0.55} />
                ))}
                {b.shortfall > 0 && (
                  <text x={x + (bw - 6) / 2} y={h - pad.b - total * unit - 5} textAnchor="middle" className="text-[10px] font-semibold" fill="#f87171">
                    ▲{b.shortfall}
                  </text>
                )}
                {i % 2 === 0 && (
                  <text x={pad.l + i * bw} y={h - 6} className="fill-slate-500 text-[10px]">
                    {clockLabel(b.start).replace(":00", "")}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
        {hover !== null && (
          <Tip x={((pad.l + hover * bw + bw / 2) / w) * 100 + "%"} y={56}>
            <div className="font-medium">
              {clockLabel(buckets[hover].start)}–{clockLabel(buckets[hover].start + 15)}
            </div>
            {SERIES.map((s) => (
              <div key={s.key} className="flex justify-between gap-3 tabular-nums">
                <span>{s.label}</span>
                <span>{buckets[hover][s.key]}</span>
              </div>
            ))}
            <div className="mt-1 border-t border-white/10 pt-1 text-slate-400">
              {buckets[hover].shortfall > 0 ? <span style={{ color: "#fca5a5" }}>{buckets[hover].shortfall} would wait over 10 min</span> : "Chargers available"}
            </div>
          </Tip>
        )}
      </div>
      <details className="mt-2 text-xs text-slate-400">
        <summary className="cursor-pointer hover:text-slate-200">View as table</summary>
        <table className="mt-2 w-full tabular-nums">
          <thead className="text-left text-slate-500">
            <tr>
              <th className="py-1 font-medium">Window</th>
              {SERIES.map((s) => (
                <th key={s.key} className="py-1 font-medium">
                  {s.label}
                </th>
              ))}
              <th className="py-1 font-medium">Would wait</th>
            </tr>
          </thead>
          <tbody>
            {buckets.map((b) => (
              <tr key={b.start} className="border-t border-white/5 text-slate-300">
                <td className="py-1">{clockLabel(b.start)}</td>
                <td>{b.in_trip}</td>
                <td>{b.waiting}</td>
                <td>{b.returning}</td>
                <td>{b.shortfall}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

