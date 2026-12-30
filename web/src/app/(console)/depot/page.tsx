"use client";

import { useEffect, useMemo, useState } from "react";
import { Badge, Card, PageHeader, Reveal, Stat } from "@/components/dashboard";
import { CAMERAS, CameraFeed } from "@/depot/CameraFeed";
import { ArrivalChart, EnergyChart } from "@/depot/charts";
import { act, arrivalProfile, attention, carRows, estimateRemaining, kpis, projectedReturn, staffRows, type Alert, type DepotAction } from "@/depot/ops";
import { busyTask, carOn, clockLabel, createDepot, ROLE_LABEL, step, TASK_META, touRate, type Charger, type Depot, type DepotCar, type Task } from "@/depot/sim";
import { DEPOTS } from "@/lib/fleet";

const SEEDS = [7, 11, 23];
const SPEEDS = [
  { label: "Pause", dt: 0 },
  { label: "1×", dt: 1 / 60 },
  { label: "30×", dt: 0.5 },
  { label: "120×", dt: 2 },
];

const SEV = {
  critical: { label: "Critical", cls: "bg-rose-500/15 text-rose-200 ring-rose-500/40", icon: "⛔" },
  high: { label: "High", cls: "bg-orange-500/15 text-orange-200 ring-orange-500/40", icon: "▲" },
  medium: { label: "Medium", cls: "bg-amber-500/10 text-amber-200 ring-amber-500/30", icon: "●" },
} as const;

const HEALTH = {
  ok: { label: "OK", cls: "text-emerald-300", ring: "border-white/10" },
  derated: { label: "Derated", cls: "text-amber-300", ring: "border-amber-500/50" },
  faulted: { label: "Faulted", cls: "text-rose-300", ring: "border-rose-500/60" },
  offline: { label: "Offline", cls: "text-rose-300", ring: "border-rose-500/60" },
} as const;

const btn = "rounded-md border border-white/10 bg-white/[0.04] px-2.5 py-1 text-xs text-slate-200 transition hover:border-white/25 hover:bg-white/[0.08] disabled:opacity-40";
const btnPrimary = "rounded-md bg-sky-500 px-2.5 py-1 text-xs font-medium text-slate-950 transition hover:bg-sky-400";

export default function DepotPage() {
  const [depotIdx, setDepotIdx] = useState(0);
  const [depot, setDepot] = useState<Depot>(() => createDepot(DEPOTS[0].name, SEEDS[0]));
  const [speed, setSpeed] = useState(2);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    const dt = SPEEDS[speed].dt;
    if (!dt) return;
    const id = setInterval(() => setDepot((d) => step(d, dt)), 1000);
    return () => clearInterval(id);
  }, [speed]);

  const dispatch = (a: DepotAction) => setDepot((d) => act(d, a));
  const switchDepot = (i: number) => {
    setDepotIdx(i);
    setSelected(null);
    setDepot(createDepot(DEPOTS[i].name, SEEDS[i]));
  };

  const k = kpis(depot);
  const alerts = useMemo(() => attention(depot), [depot]);
  const profile = useMemo(() => arrivalProfile(depot), [depot]);
  const hour = Math.floor(depot.clock / 60) % 24;
  const safetyLive = depot.safety.some((s) => !s.clearedAt);
  const loadPct = Math.round((k.loadKw / k.capKw) * 100);

  return (
    <>
      <PageHeader
        eyebrow="Depot operations · simulated"
        title={depot.name}
        subtitle="Charging, cleaning and repair for the cars based here, what's coming back from the road, and what needs a person now. Every number comes from one simulation, so the tiles, charts and cameras always agree."
      >
        <div className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="depot-select">
            Depot
          </label>
          <select id="depot-select" value={depotIdx} onChange={(e) => switchDepot(Number(e.target.value))} className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-slate-100">
            {DEPOTS.map((d, i) => (
              <option key={d.name} value={i}>
                {d.name}
              </option>
            ))}
          </select>
          <div className="flex items-center rounded-lg border border-white/10 bg-white/[0.03] p-0.5" role="group" aria-label="Simulation speed">
            {SPEEDS.map((s, i) => (
              <button key={s.label} onClick={() => setSpeed(i)} aria-pressed={speed === i} className={`rounded-md px-2.5 py-1 text-xs ${speed === i ? "bg-sky-500/20 text-sky-200" : "text-slate-400 hover:text-slate-200"}`}>
                {s.label}
              </button>
            ))}
          </div>
          <span className="rounded-lg border border-white/10 bg-white/[0.03] px-3 py-1.5 font-mono text-sm tabular-nums text-slate-100" aria-label="Depot clock" suppressHydrationWarning>
            {clockLabel(depot.clock)}
          </span>
        </div>
      </PageHeader>

      {/* KPIs */}
      <Reveal className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        <Stat label="Cars in depot" value={String(k.inDepot)} sub={`${k.queued} waiting for a charger`} />
        <Stat label="Ready to dispatch" value={String(k.ready)} sub={`Avg turnaround ${k.avgTurnaround} min`} tone="text-emerald-300" accent="from-emerald-400/70 to-emerald-400/0" />
        <Stat label="Charging now" value={`${k.charging}`} suffix={` / ${k.usableChargers}`} sub={`${k.totalChargers - k.usableChargers} of ${k.totalChargers} chargers down`} />
        <Stat label="Site load" value={`${Math.round(k.loadKw)}`} suffix=" kW" sub={`${loadPct}% of ${k.capKw} kW limit`} tone={loadPct >= 95 ? "text-amber-300" : "text-slate-50"} />
        <Stat label="Energy today" value={(k.kwh / 1000).toFixed(1)} suffix=" MWh" sub={`$${k.cost.toLocaleString()} at illustrative rates`} />
        <Stat label="Open tasks" value={String(k.openTasks)} sub={`${k.doneTasks} done this shift`} />
        <Stat label="On the road" value={String(k.onRoad)} sub={`${profile.buckets.reduce((s, b) => s + b.in_trip + b.waiting + b.returning, 0)} back within 3 h`} />
      </Reveal>

      {/* Attention + staff */}
      <Reveal delay={0.05} className="mb-4 grid gap-4 xl:grid-cols-3">
        <Card
          title={`Needs human attention (${alerts.length})`}
          className="xl:col-span-2"
          beam={alerts.some((a) => a.severity === "critical") ? { from: "#f87171", to: "#fb923c" } : undefined}
          action={
            <label className="flex items-center gap-2 text-xs text-slate-300">
              <input type="checkbox" className="accent-sky-400" checked={depot.autoAssign} onChange={(e) => dispatch({ type: "AUTO_ASSIGN", on: e.target.checked })} />
              Auto-assign tasks to free staff
            </label>
          }
        >
          {alerts.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-400">✓ Nothing needs a person right now.</p>
          ) : (
            <ul className="max-h-[420px] space-y-2 overflow-y-auto pr-1" aria-label="Alerts">
              {alerts.map((a) => (
                <AlertRow key={a.id} alert={a} dispatch={dispatch} />
              ))}
            </ul>
          )}
        </Card>
        <StaffCard depot={depot} />
      </Reveal>

      {/* Chargers */}
      <Reveal delay={0.1} className="mb-4 grid gap-4 xl:grid-cols-3">
        <Card title="Chargers" className="xl:col-span-2" action={<span className="text-xs text-slate-400">Click a charger for details</span>}>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-5 2xl:grid-cols-7">
            {depot.chargers.map((c) => (
              <ChargerTile key={c.id} c={c} car={carOn(depot, c.id)} selected={selected === c.id} onSelect={() => setSelected(selected === c.id ? null : c.id)} />
            ))}
          </div>
          <LoadMeter loadKw={k.loadKw} capKw={k.capKw} peakKw={depot.peakKw} />
        </Card>
        <ChargerDetail depot={depot} id={selected} dispatch={dispatch} onClose={() => setSelected(null)} />
      </Reveal>

      {/* Energy + arrivals */}
      <Reveal delay={0.15} className="mb-4 grid gap-4 xl:grid-cols-2">
        <Card title="Electricity use today" action={<span className="text-xs text-slate-400">Now: ${touRate(hour).toFixed(2)}/kWh</span>}>
          <EnergyChart hourlyKwh={depot.hourlyKwh} nowHour={hour} />
          <p className="mt-2 text-xs text-slate-500">Hourly kWh from all chargers plus building load. Rates are illustrative time-of-use bands, not a real tariff.</p>
        </Card>
        <Card title="Expected arrivals, next 3 hours" action={<span className="text-xs text-slate-400">{profile.later} more later</span>}>
          <ArrivalChart buckets={profile.buckets} />
          <p className="mt-2 text-xs text-slate-500">Each car on the road is projected home when its battery reaches 22%, or at its dispatched return time. ▲ marks arrivals forecast to wait more than 10 minutes for a charger.</p>
        </Card>
      </Reveal>

      {/* Cars & tasks */}
      <Reveal delay={0.2} className="mb-4">
        <CarsCard depot={depot} dispatch={dispatch} />
      </Reveal>

      {/* Inbound + cameras */}
      <Reveal delay={0.25} className="mb-4 grid gap-4 xl:grid-cols-3">
        <InboundCard depot={depot} />
        <Card title="Cameras" className="xl:col-span-2">
          <div className="grid gap-3 sm:grid-cols-2">
            {CAMERAS.map((cam) => (
              <CameraFeed key={cam.id} cam={cam} depot={depot} alert={cam.id === "charging" && safetyLive} />
            ))}
          </div>
        </Card>
      </Reveal>

      <Reveal delay={0.3} className="mb-4">
        <Card title="Activity log">
          <ol className="max-h-64 space-y-1 overflow-y-auto font-mono text-xs" aria-label="Activity log">
            {[...depot.events].reverse().map((e, i) => (
              <li key={`${e.at}-${i}`} className="flex gap-3 text-slate-300">
                <span className="w-16 shrink-0 tabular-nums text-slate-500">{clockLabel(e.at)}</span>
                <span className={e.kind === "safety" ? "text-rose-300" : e.kind === "action" ? "text-sky-200" : ""}>{e.text}</span>
              </li>
            ))}
          </ol>
        </Card>
      </Reveal>
    </>
  );
}

function AlertRow({ alert: a, dispatch }: { alert: Alert; dispatch: (a: DepotAction) => void }) {
  const sev = SEV[a.severity];
  return (
    <li className="rounded-lg border border-white/5 bg-white/[0.02] p-3">
      <div className="flex flex-wrap items-start gap-2">
        <Badge cls={sev.cls}>
          <span aria-hidden className="mr-1">
            {sev.icon}
          </span>
          {sev.label}
        </Badge>
        <span className="text-xs text-slate-400">{a.area}</span>
        <div className="min-w-0 flex-1 basis-full sm:basis-auto">
          <div className="text-sm font-medium text-slate-100">{a.title}</div>
          {a.detail && <div className="mt-0.5 text-xs text-slate-400">{a.detail}</div>}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {a.actions.map((x, i) => (
            <button key={x.label} className={i === 0 ? btnPrimary : btn} onClick={() => dispatch(x.action)}>
              {x.label}
            </button>
          ))}
        </div>
      </div>
    </li>
  );
}

function StaffCard({ depot }: { depot: Depot }) {
  const rows = staffRows(depot);
  const mgr = rows.find((r) => r.staff.role === "site_manager")!;
  return (
    <Card title="On duty">
      <div className="mb-3 rounded-lg border border-sky-500/20 bg-sky-500/[0.06] p-3">
        <div className="text-xs text-sky-300">Site manager</div>
        <div className="text-sm font-medium text-slate-100">{mgr.staff.name}</div>
        <div className="text-xs text-slate-400">{mgr.staff.shift}</div>
      </div>
      <ul className="space-y-2">
        {rows
          .filter((r) => r.staff.role !== "site_manager")
          .map(({ staff, task, onBreak }) => (
            <li key={staff.id} className="flex items-start justify-between gap-2 text-sm">
              <div>
                <div className="text-slate-100">{staff.name}</div>
                <div className="text-xs text-slate-500">{ROLE_LABEL[staff.role]}</div>
              </div>
              <div className="text-right text-xs">
                {onBreak ? (
                  <span className="text-slate-400">On break until {clockLabel(staff.onBreakUntil!)}</span>
                ) : task ? (
                  <span className="text-sky-200">
                    {TASK_META[task.kind].label} · {task.carId ?? task.chargerId}
                    <span className="block text-slate-500">done ~{clockLabel(task.startedAt! + TASK_META[task.kind].minutes)}</span>
                  </span>
                ) : (
                  <span className="text-emerald-300">✓ Available</span>
                )}
              </div>
            </li>
          ))}
      </ul>
    </Card>
  );
}

function ChargerTile({ c, car, selected, onSelect }: { c: Charger; car?: DepotCar; selected: boolean; onSelect: () => void }) {
  const h = HEALTH[c.health];
  return (
    <button
      onClick={onSelect}
      aria-pressed={selected}
      aria-label={`Charger ${c.id}, ${h.label}${car ? `, ${car.id} at ${Math.round(car.soc)}%` : ", free"}`}
      className={`rounded-lg border p-2 text-left transition hover:bg-white/[0.05] ${selected ? "border-sky-400 bg-sky-500/10" : h.ring}`}
    >
      <div className="flex items-center justify-between gap-1 text-xs">
        <span className="font-mono text-slate-200">{c.id}</span>
        <span className="text-[11px] text-slate-500">{c.ratedKw} kW</span>
      </div>
      <div className={`mt-0.5 whitespace-nowrap text-[11px] ${h.cls}`}>
        <span aria-hidden>{c.health === "ok" ? "●" : "▲"}</span> {h.label}
      </div>
      {car ? (
        <>
          <div className="mt-1.5 truncate text-xs text-slate-300">{car.id}</div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-800">
            <div className="h-full rounded-full bg-sky-400 transition-[width] duration-700" style={{ width: `${car.soc}%` }} />
          </div>
          <div className="mt-1 flex justify-between text-[11px] tabular-nums text-slate-400">
            <span>{Math.round(car.soc)}%</span>
            <span>{c.kw > 0 ? `${Math.round(c.kw)} kW` : car.soc >= car.targetSoc ? "Full" : "0 kW"}</span>
          </div>
        </>
      ) : (
        <div className="mt-1.5 text-xs text-slate-500">{c.health === "ok" || c.health === "derated" ? "Free" : "Out of service"}</div>
      )}
    </button>
  );
}

function LoadMeter({ loadKw, capKw, peakKw }: { loadKw: number; capKw: number; peakKw: number }) {
  const pct = Math.min(100, (loadKw / capKw) * 100);
  return (
    <div className="mt-4">
      <div className="mb-1 flex justify-between text-xs text-slate-400">
        <span>Site load vs grid limit</span>
        <span className="tabular-nums">
          {Math.round(loadKw)} / {capKw} kW · today&apos;s peak {Math.round(peakKw)} kW
        </span>
      </div>
      <div className="relative h-2.5 overflow-hidden rounded-full bg-slate-800" role="meter" aria-valuemin={0} aria-valuemax={capKw} aria-valuenow={Math.round(loadKw)} aria-label="Site load">
        <div className={`h-full rounded-full transition-[width] duration-700 ${pct >= 95 ? "bg-amber-400" : "bg-sky-400"}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function ChargerDetail({ depot, id, dispatch, onClose }: { depot: Depot; id: string | null; dispatch: (a: DepotAction) => void; onClose: () => void }) {
  const c = depot.chargers.find((x) => x.id === id);
  if (!c) {
    const down = depot.chargers.filter((x) => x.health !== "ok");
    return (
      <Card title="Charger health">
        <ul className="space-y-2 text-sm">
          {down.length === 0 && <li className="text-slate-400">✓ All chargers healthy.</li>}
          {down.map((x) => (
            <li key={x.id} className="flex gap-2">
              <span className="font-mono text-slate-200">{x.id}</span>
              <span className={`whitespace-nowrap ${HEALTH[x.health].cls}`}>▲ {HEALTH[x.health].label}</span>
              <span className="text-xs text-slate-400">{x.fault}</span>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-xs text-slate-500">Select a charger to see its session and run actions.</p>
      </Card>
    );
  }
  const car = carOn(depot, c.id);
  const repair = depot.tasks.find((t) => t.chargerId === c.id && t.status !== "done");
  const tech = repair?.assignee ? depot.staff.find((s) => s.id === repair.assignee) : undefined;
  const rows: [string, string][] = [
    ["Health", HEALTH[c.health].label],
    ["Rated power", `${c.ratedKw} kW`],
    ["Delivering", `${Math.round(c.kw)} kW`],
    ["Connector temp", `${c.tempC} °C`],
    ["Uptime (7 days)", `${c.uptimePct}%`],
  ];
  return (
    <Card title={`Charger ${c.id}`} action={<button className={btn} onClick={onClose} aria-label="Close charger details">✕</button>}>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-slate-400">{k}</dt>
            <dd className={`text-right tabular-nums ${k === "Health" ? HEALTH[c.health].cls : "text-slate-100"}`}>{v}</dd>
          </div>
        ))}
      </dl>
      {c.fault && <p className="mt-3 rounded-md bg-rose-500/10 p-2 text-xs text-rose-200">{c.fault}</p>}
      {car && (
        <div className="mt-3 rounded-md border border-white/5 p-2 text-sm">
          <div className="flex justify-between">
            <span className="text-slate-100">{car.id}</span>
            <span className="tabular-nums text-slate-300">
              {Math.round(car.soc)}% → {car.targetSoc}%
            </span>
          </div>
          <div className="text-xs text-slate-400">Ready in ~{Math.round(estimateRemaining(depot, car))} min</div>
        </div>
      )}
      {repair && <p className="mt-3 text-xs text-sky-200">Charger repair {repair.status === "active" ? `in progress with ${tech?.name}` : "waiting for a charging tech"}</p>}
      <div className="mt-3 flex flex-wrap gap-1.5">
        {c.health === "offline" && (
          <button className={btnPrimary} onClick={() => dispatch({ type: "REBOOT_CHARGER", chargerId: c.id })}>
            Remote reboot
          </button>
        )}
        {c.health !== "ok" && !repair && (
          <button className={c.health === "offline" ? btn : btnPrimary} onClick={() => dispatch({ type: "DISPATCH_CHARGER_TECH", chargerId: c.id })}>
            Dispatch charging tech
          </button>
        )}
        {car && c.health !== "ok" && c.health !== "derated" && (
          <button className={btn} onClick={() => dispatch({ type: "UNPLUG_TO_QUEUE", carId: car.id })}>
            Move {car.id} to queue
          </button>
        )}
      </div>
    </Card>
  );
}

const SPOT_LABEL = (car: DepotCar) =>
  car.spot.kind === "charger" ? `Charger ${car.spot.id}` : car.spot.kind === "repair" ? `Repair ${car.spot.id}` : car.spot.kind === "queue" ? "Waiting for charger" : car.readyAt !== undefined ? "Ready lane" : car.fault ? "Waiting for repair bay" : "Parking";

function TaskChip({ t, depot, dispatch }: { t: Task; depot: Depot; dispatch: (a: DepotAction) => void }) {
  const meta = TASK_META[t.kind];
  const overdue = t.status !== "done" && t.kind !== "charge" && t.dueAt < depot.clock;
  const who = t.assignee ? depot.staff.find((s) => s.id === t.assignee)?.name.split(" ")[0] : undefined;
  const free = t.status === "pending" && meta.role ? depot.staff.filter((s) => s.role === meta.role && !busyTask(depot, s.id)) : [];
  const icon = t.status === "done" ? "✓" : t.status === "active" ? "◐" : "○";
  const cls = t.status === "done" ? "border-emerald-500/30 text-emerald-200" : t.status === "active" ? "border-sky-500/40 text-sky-200" : overdue ? "border-orange-500/50 text-orange-200" : "border-white/10 text-slate-300";
  return (
    <span className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] ${cls}`} title={t.note}>
      <span aria-hidden>{icon}</span>
      {meta.label}
      {t.status === "active" && who && <span className="text-slate-400">· {who}</span>}
      {overdue && <span className="font-medium">· late</span>}
      {t.note && <span aria-label="has note">📝</span>}
      {free.length > 0 && t.kind !== "repair" && (
        <select
          aria-label={`Assign ${meta.label} on ${t.carId}`}
          className="ml-0.5 rounded bg-slate-900 px-0.5 text-[11px] text-slate-200"
          value=""
          onChange={(e) => e.target.value && dispatch({ type: "ASSIGN", taskId: t.id, staffId: e.target.value })}
        >
          <option value="">Assign</option>
          {free.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      )}
      {free.length > 0 && t.kind === "repair" && depot.cars.find((c) => c.id === t.carId)?.spot.kind === "repair" && (
        <button className="ml-0.5 underline" onClick={() => dispatch({ type: "ASSIGN", taskId: t.id, staffId: free[0].id })}>
          Assign {free[0].name.split(" ")[0]}
        </button>
      )}
    </span>
  );
}

function CarsCard({ depot, dispatch }: { depot: Depot; dispatch: (a: DepotAction) => void }) {
  const rows = carRows(depot);
  return (
    <Card title={`Cars in depot (${rows.length})`} action={<span className="text-xs text-slate-400">✓ done · ◐ in progress · ○ to do</span>}>
      <div className="-mx-4 overflow-x-auto">
        <table className="w-full min-w-[860px] text-sm">
          <thead className="text-left text-xs text-slate-400">
            <tr className="border-b border-slate-800">
              <th className="px-4 py-2 font-medium">Car</th>
              <th className="px-4 py-2 font-medium">Where</th>
              <th className="px-4 py-2 font-medium">Battery</th>
              <th className="px-4 py-2 font-medium">Tasks</th>
              <th className="px-4 py-2 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ car, tasks, done, etaReady }) => (
              <tr key={car.id} className="border-b border-slate-800/60 align-top">
                <td className="px-4 py-2">
                  <div className="font-mono text-slate-100">{car.id}</div>
                  <div className="whitespace-nowrap text-xs text-slate-500">since {clockLabel(car.arrivedAt)}</div>
                </td>
                <td className="px-4 py-2 text-slate-300">
                  {SPOT_LABEL(car)}
                  {car.fault && <div className="text-xs text-amber-300">▲ {car.fault}</div>}
                </td>
                <td className="whitespace-nowrap px-4 py-2 tabular-nums text-slate-300">
                  {Math.round(car.soc)}% <span className="text-slate-500">/ {car.targetSoc}%</span>
                </td>
                <td className="px-4 py-2">
                  <div className="flex flex-wrap gap-1">
                    {tasks.map((t) => (
                      <TaskChip key={t.id} t={t} depot={depot} dispatch={dispatch} />
                    ))}
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500">
                    {done}/{tasks.length} done
                  </div>
                </td>
                <td className="px-4 py-2 text-xs">
                  {car.readyAt !== undefined ? (
                    <span className="text-emerald-300">✓ Ready since {clockLabel(car.readyAt)}</span>
                  ) : car.spot.kind === "queue" ? (
                    <span className="text-orange-200">Waiting {Math.round(depot.clock - car.arrivedAt)} min</span>
                  ) : Number.isFinite(etaReady) ? (
                    <span className="text-slate-300">Ready ~{clockLabel(depot.clock + etaReady)}</span>
                  ) : (
                    <span className="text-rose-300">Blocked: charger down</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

const ROAD_LABEL = { in_trip: "On a trip", to_pickup: "Going to pickup", waiting: "Waiting for a ride", returning: "Heading back" } as const;

function InboundCard({ depot }: { depot: Depot }) {
  const rows = depot.road
    .map((rc) => ({ rc, at: projectedReturn(depot, rc) }))
    .sort((a, b) => a.at - b.at)
    .slice(0, 12);
  return (
    <Card title="Next cars back">
      <ul className="space-y-1.5 text-sm">
        {rows.map(({ rc, at }) => (
          <li key={rc.id} className="flex items-center justify-between gap-2">
            <span className="font-mono text-slate-200">{rc.id}</span>
            <span className="flex-1 truncate text-xs text-slate-400">
              {ROAD_LABEL[rc.state]}
              {rc.reason ? ` · ${rc.reason}` : ""}
            </span>
            <span className="tabular-nums text-xs text-slate-300">{Math.round(rc.soc)}%</span>
            <span className="w-16 text-right tabular-nums text-xs text-slate-100">{clockLabel(at)}</span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-slate-500">
        {depot.road.length} cars on the road. Times after the first few are projections from battery level.
      </p>
    </Card>
  );
}
