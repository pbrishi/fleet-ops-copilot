"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Badge, Card, PageHeader, Reveal, Stat } from "@/components/dashboard";
import { AccessView } from "@/depot/AccessView";
import { AuditView } from "@/depot/AuditView";
import { CAMERAS, CameraFeed } from "@/depot/CameraFeed";
import { ArrivalChart, EnergyChart } from "@/depot/charts";
import { arrivalProfile, attention, carRows, check, estimateRemaining, kpis, projectedReturn, staffRows, type Alert, type DepotAction } from "@/depot/ops";
import { resolveViewer, ROLE_NAMES } from "@/depot/perms";
import { carOn, clockLabel, TASK_META, touRate, type Charger, type Depot, type DepotCar, type Task } from "@/depot/sim";
import { DEFAULT_SITE, SITES, STATES, siteById } from "@/depot/sites";
import { ActButton, btn, DepotProvider, PersonaPicker, useDepot, WhoAmI } from "@/depot/ui";
import { usePersona, useSharedDepot } from "@/depot/useShared";

const SPEEDS = [
  { label: "Pause", scale: 0 },
  { label: "1×", scale: 1 },
  { label: "30×", scale: 30 },
  { label: "120×", scale: 120 },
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

export default function DepotPage() {
  return (
    <Suspense fallback={<p className="text-sm text-slate-400">Loading depot…</p>}>
      <DepotConsole />
    </Suspense>
  );
}

type Tab = "ops" | "audit" | "access";

function DepotConsole() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const siteId = siteById(params.get("site") ?? "")?.id ?? DEFAULT_SITE;
  const { persona, setPersona } = usePersona({ kind: "staff", depotId: DEFAULT_SITE, staffId: "site_manager-0" });
  const shared = useSharedDepot(siteId);
  const { state, site } = shared;
  const viewer = resolveViewer(state, siteId, persona);
  const [tab, setTab] = useState<Tab>("ops");
  const run = (a: DepotAction) => void shared.dispatch(a, persona, viewer.actor);

  const switchSite = (id: string) => {
    router.replace(`${pathname}?site=${id}`);
    // Crew follow the depot switch in the same depot role, so the demo stays usable.
    if (persona.kind === "staff") setPersona({ kind: "staff", depotId: id, staffId: persona.staffId });
  };
  const showAccess = viewer.caps.has("access.manage");
  const activeTab = tab === "access" && !showAccess ? "ops" : tab;
  const tabs: [Tab, string][] = [["ops", "Operations"], ["audit", "Audit history"], ...(showAccess ? ([["access", "Access"]] as [Tab, string][]) : [])];

  return (
    <DepotProvider value={{ state, viewer, run }}>
      {viewer.remote && (
        <nav className="mb-3 text-xs text-slate-400" aria-label="Breadcrumb">
          <Link href="/operations" className="hover:text-slate-200">
            Remote operations
          </Link>
          {" › "}
          <Link href={`/operations?state=${site.state}`} className="hover:text-slate-200">
            {STATES[site.state]}
          </Link>
          {" › "}
          <Link href={`/operations?state=${site.state}&city=${encodeURIComponent(site.city)}`} className="hover:text-slate-200">
            {site.city}
          </Link>
          {" › "}
          <span className="text-slate-200">{site.name}</span>
        </nav>
      )}
      <PageHeader
        eyebrow={`Depot operations · ${site.city}, ${site.state} · simulated`}
        title={site.name}
        subtitle="Charging, cleaning and repair for the cars based here, what's coming back from the road, and what needs a person now. The shift is shared: every device replays the same log, so actions and history agree everywhere."
      >
        <div className="flex flex-col items-end gap-2">
          <PersonaPicker persona={persona} onChange={setPersona} siteId={siteId} />
          <WhoAmI viewer={viewer} />
        </div>
      </PageHeader>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="depot-select">
          Depot
        </label>
        <select id="depot-select" value={siteId} onChange={(e) => switchSite(e.target.value)} className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-slate-100">
          {Object.keys(STATES).map((st) => (
            <optgroup key={st} label={STATES[st]}>
              {SITES.filter((s) => s.state === st).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.city} · {s.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.03] p-0.5" role="group" aria-label="Simulation speed">
          {SPEEDS.map((s) => {
            const why = check(state, { type: "SET_SPEED", scale: s.scale }, viewer.actor);
            const on = shared.scale === s.scale;
            return (
              <button
                key={s.label}
                onClick={() => run({ type: "SET_SPEED", scale: s.scale })}
                disabled={!!why || on}
                title={why ?? undefined}
                aria-pressed={on}
                className={`rounded-md px-2.5 py-1 text-xs ${on ? "bg-sky-500/20 text-sky-200" : "text-slate-400 enabled:hover:text-slate-200"} disabled:cursor-not-allowed`}
              >
                {s.label}
              </button>
            );
          })}
        </div>
        <span className="rounded-lg border border-white/10 bg-white/[0.03] px-3 py-1.5 font-mono text-sm tabular-nums text-slate-100" aria-label="Depot clock" suppressHydrationWarning>
          {clockLabel(state.clock)}
        </span>
        <span className={`text-xs ${shared.status === "live" ? "text-emerald-300" : shared.status === "offline" ? "text-rose-300" : "text-slate-400"}`} aria-label="Sync status">
          {shared.status === "live" ? `● Shared shift · ${shared.store === "redis" ? "saved on server" : "server memory"}` : shared.status === "offline" ? "● Offline" : "● Connecting…"}
        </span>
        <div className="ml-auto flex rounded-lg border border-white/10 p-0.5" role="tablist" aria-label="Depot views">
          {tabs.map(([id, label]) => (
            <button key={id} role="tab" aria-selected={activeTab === id} onClick={() => setTab(id)} className={`rounded-md px-3 py-1.5 text-sm ${activeTab === id ? "bg-sky-500/20 text-sky-100" : "text-slate-400 hover:text-slate-200"}`}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {shared.error && (
        <div role="alert" className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
          <span>🔒 {shared.error}</span>
          <button className={btn} onClick={shared.clearError}>
            Dismiss
          </button>
        </div>
      )}

      {activeTab === "ops" && <Operations />}
      {activeTab === "audit" && <AuditView site={site} doc={shared.doc} live={state} />}
      {activeTab === "access" && <AccessView />}
    </DepotProvider>
  );
}

function Operations() {
  const { state: depot } = useDepot();
  const [selected, setSelected] = useState<string | null>(null);
  const k = kpis(depot);
  const alerts = attention(depot);
  const profile = arrivalProfile(depot);
  const hour = Math.floor(depot.clock / 60) % 24;
  const safetyLive = depot.safety.some((s) => !s.clearedAt);
  const loadPct = Math.round((k.loadKw / k.capKw) * 100);

  return (
    <>
      <Reveal className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        <Stat label="Cars in depot" value={String(k.inDepot)} sub={`${k.queued} waiting for a charger`} />
        <Stat label="Ready to dispatch" value={String(k.ready)} sub={`Avg turnaround ${k.avgTurnaround} min`} tone="text-emerald-300" accent="from-emerald-400/70 to-emerald-400/0" />
        <Stat label="Charging now" value={`${k.charging}`} suffix={` / ${k.usableChargers}`} sub={`${k.totalChargers - k.usableChargers} of ${k.totalChargers} chargers down`} />
        <Stat label="Site load" value={`${Math.round(k.loadKw)}`} suffix=" kW" sub={`${loadPct}% of ${k.capKw} kW limit`} tone={loadPct >= 95 ? "text-amber-300" : "text-slate-50"} />
        <Stat label="Energy today" value={(k.kwh / 1000).toFixed(1)} suffix=" MWh" sub={`$${k.cost.toLocaleString()} at illustrative rates`} />
        <Stat label="Open tasks" value={String(k.openTasks)} sub={`${k.doneTasks} done this shift`} />
        <Stat label="On the road" value={String(k.onRoad)} sub={`${profile.buckets.reduce((s, b) => s + b.in_trip + b.waiting + b.returning, 0)} back within 3 h`} />
      </Reveal>

      <Reveal delay={0.05} className="mb-4 grid gap-4 xl:grid-cols-3">
        <Card
          title={`Needs human attention (${alerts.length})`}
          className="xl:col-span-2"
          beam={alerts.some((a) => a.severity === "critical") ? { from: "#f87171", to: "#fb923c" } : undefined}
          action={<AutoAssignToggle />}
        >
          {alerts.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-400">✓ Nothing needs a person right now.</p>
          ) : (
            <ul className="max-h-[460px] space-y-2 overflow-y-auto pr-1" aria-label="Alerts">
              {alerts.map((a) => (
                <AlertRow key={a.id} alert={a} />
              ))}
            </ul>
          )}
        </Card>
        <StaffCard />
      </Reveal>

      <Reveal delay={0.1} className="mb-4 grid gap-4 xl:grid-cols-3">
        <Card title="Chargers" className="xl:col-span-2" action={<span className="text-xs text-slate-400">Click a charger for details</span>}>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-5 2xl:grid-cols-7">
            {depot.chargers.map((c) => (
              <ChargerTile key={c.id} c={c} car={carOn(depot, c.id)} selected={selected === c.id} onSelect={() => setSelected(selected === c.id ? null : c.id)} />
            ))}
          </div>
          <LoadMeter loadKw={k.loadKw} capKw={k.capKw} peakKw={depot.peakKw} />
        </Card>
        <ChargerDetail id={selected} onClose={() => setSelected(null)} />
      </Reveal>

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

      <Reveal delay={0.2} className="mb-4">
        <CarsCard />
      </Reveal>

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
        <Card title="Activity log" action={<span className="text-xs text-slate-400">Full history in the Audit history tab</span>}>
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

function AutoAssignToggle() {
  const { state, viewer, run } = useDepot();
  const action = { type: "AUTO_ASSIGN" as const, on: !state.autoAssign };
  const why = check(state, action, viewer.actor);
  return (
    <label className={`flex items-center gap-2 text-xs text-slate-300 ${why ? "cursor-not-allowed opacity-70" : ""}`} title={why ?? undefined}>
      <input type="checkbox" className="accent-sky-400" checked={state.autoAssign} disabled={!!why} onChange={() => run(action)} />
      {why && <span aria-hidden>🔒</span>}
      Auto-assign tasks to free staff
    </label>
  );
}

function AlertRow({ alert: a }: { alert: Alert }) {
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
            <ActButton key={x.label} action={x.action} primary={i === 0}>
              {x.label}
            </ActButton>
          ))}
        </div>
      </div>
      {a.workOrder && <WorkOrder task={a.workOrder} />}
    </li>
  );
}

// Requested → In progress → Done, with who and when. Moved on by the system or an authorized tech.
function WorkOrder({ task }: { task: Task }) {
  const { state } = useDepot();
  const who = task.assignee ? state.staff.find((s) => s.id === task.assignee)?.name : undefined;
  const steps = [
    { label: "Requested", on: true, detail: `${clockLabel(task.createdAt)}${task.requestedBy ? ` · ${task.requestedBy}` : ""}` },
    { label: "In progress", on: task.status !== "pending", detail: task.status === "pending" ? "Waiting for a charging tech" : `${who ?? "Tech"} · since ${clockLabel(task.startedAt ?? 0)}` },
    { label: "Done", on: task.status === "done", detail: task.status === "done" ? clockLabel(task.doneAt ?? 0) : task.status === "active" ? `est. ${clockLabel((task.startedAt ?? 0) + TASK_META[task.kind].minutes)}` : "" },
  ];
  return (
    <div className="mt-3 rounded-md border border-white/5 bg-slate-950/40 p-2.5">
      <div className="mb-2 text-xs font-medium text-slate-300">Repair work order {task.id}</div>
      <ol className="flex flex-wrap items-start gap-x-2 gap-y-2 text-xs" aria-label={`Work order ${task.id} status`}>
        {steps.map((s, i) => (
          <li key={s.label} className="flex items-start gap-2">
            {i > 0 && <span className={`mt-1.5 h-px w-6 ${s.on ? "bg-sky-400" : "bg-slate-700"}`} aria-hidden />}
            <span className={`mt-0.5 flex h-4 w-4 items-center justify-center rounded-full text-[10px] ${s.on ? "bg-sky-500 text-slate-950" : "border border-slate-600 text-slate-500"}`} aria-hidden>
              {s.on ? "✓" : i + 1}
            </span>
            <span>
              <span className={s.on ? "text-slate-100" : "text-slate-500"}>
                {s.label}
                <span className="sr-only">{s.on ? " (reached)" : " (not yet)"}</span>
              </span>
              {s.detail && <span className="block text-slate-500">{s.detail}</span>}
            </span>
          </li>
        ))}
      </ol>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {task.status === "pending" && (
          <>
            <ActButton action={{ type: "START_TASK", taskId: task.id }} primary>
              I&apos;m on it
            </ActButton>
            <AssignSelect task={task} />
          </>
        )}
        {task.status === "active" && <ActButton action={{ type: "COMPLETE_TASK", taskId: task.id }}>Mark done</ActButton>}
        <span className="text-[11px] text-slate-500">Closes on its own when the charger passes its self-test.</span>
      </div>
    </div>
  );
}

function AssignSelect({ task }: { task: Task }) {
  const { state, viewer, run } = useDepot();
  if (!viewer.caps.has("tasks.dispatch")) return null;
  const options = state.staff.filter((s) => !check(state, { type: "ASSIGN", taskId: task.id, staffId: s.id }, viewer.actor));
  if (!options.length) return <span className="text-[11px] text-slate-500">No qualified tech free</span>;
  return (
    <select
      aria-label={`Assign ${TASK_META[task.kind].label} on ${task.carId ?? task.chargerId}`}
      className="rounded bg-slate-900 px-1 py-0.5 text-[11px] text-slate-200"
      value=""
      onChange={(e) => e.target.value && run({ type: "ASSIGN", taskId: task.id, staffId: e.target.value })}
    >
      <option value="">Assign…</option>
      {options.map((s) => (
        <option key={s.id} value={s.id}>
          {s.name}
        </option>
      ))}
    </select>
  );
}

function StaffCard() {
  const { state, viewer } = useDepot();
  const rows = staffRows(state);
  const mgr = rows.find((r) => r.staff.roles.includes("site_manager"));
  return (
    <Card title="On duty">
      {mgr && (
        <div className="mb-3 rounded-lg border border-sky-500/20 bg-sky-500/[0.06] p-3">
          <div className="text-xs text-sky-300">Depot manager</div>
          <div className="text-sm font-medium text-slate-100">
            {mgr.staff.name}
            {viewer.actor?.id === mgr.staff.id && <span className="ml-2 text-xs font-normal text-sky-300">you</span>}
          </div>
          <div className="text-xs text-slate-400">{mgr.staff.shift}</div>
        </div>
      )}
      <ul className="space-y-2">
        {rows
          .filter((r) => r !== mgr)
          .map(({ staff, task, onBreak }) => (
            <li key={staff.id} className={`flex items-start justify-between gap-2 rounded-md text-sm ${viewer.actor?.id === staff.id ? "bg-sky-500/[0.06] p-1.5 ring-1 ring-sky-500/30" : ""}`}>
              <div>
                <div className="text-slate-100">
                  {staff.name}
                  {viewer.actor?.id === staff.id && <span className="ml-2 text-xs text-sky-300">you</span>}
                </div>
                <div className="text-xs text-slate-500">{staff.roles.map((r) => ROLE_NAMES[r]).join(" · ")}</div>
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

function ChargerDetail({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { state: depot } = useDepot();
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
  const wo = depot.tasks.find((t) => t.chargerId === c.id && t.status !== "done");
  const eta = car ? estimateRemaining(depot, car) : 0;
  const rows: [string, string][] = [
    ["Health", HEALTH[c.health].label],
    ["Rated power", `${c.ratedKw} kW`],
    ["Delivering", `${Math.round(c.kw)} kW`],
    ["Connector temp", `${c.tempC} °C`],
    ["Uptime (7 days)", `${c.uptimePct}%`],
  ];
  return (
    <Card
      title={`Charger ${c.id}`}
      action={
        <button className={btn} onClick={onClose} aria-label="Close charger details">
          ✕
        </button>
      }
    >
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
          <div className="text-xs text-slate-400">{Number.isFinite(eta) ? `Ready in ~${Math.round(eta)} min` : "Blocked: this charger can't deliver power"}</div>
        </div>
      )}
      {c.health !== "ok" && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {c.health === "offline" && (
            <ActButton action={{ type: "REBOOT_CHARGER", chargerId: c.id }} primary>
              Remote reboot
            </ActButton>
          )}
          {!wo && <ActButton action={{ type: "OPEN_WORK_ORDER", chargerId: c.id }}>Open repair work order</ActButton>}
          {car && c.health !== "derated" && <ActButton action={{ type: "UNPLUG_TO_QUEUE", carId: car.id }}>Move {car.id} to queue</ActButton>}
        </div>
      )}
      {wo && <WorkOrder task={wo} />}
    </Card>
  );
}

const SPOT_LABEL = (car: DepotCar) =>
  car.spot.kind === "charger" ? `Charger ${car.spot.id}` : car.spot.kind === "repair" ? `Repair ${car.spot.id}` : car.spot.kind === "queue" ? "Waiting for charger" : car.readyAt !== undefined ? "Ready lane" : car.fault ? "Waiting for repair bay" : "Parking";

function TaskChip({ t }: { t: Task }) {
  const { state: depot, viewer, run } = useDepot();
  const meta = TASK_META[t.kind];
  const overdue = t.status !== "done" && t.kind !== "charge" && t.dueAt < depot.clock;
  const who = t.assignee ? depot.staff.find((s) => s.id === t.assignee)?.name.split(" ")[0] : undefined;
  const icon = t.status === "done" ? "✓" : t.status === "active" ? "◐" : "○";
  const cls = t.status === "done" ? "border-emerald-500/30 text-emerald-200" : t.status === "active" ? "border-sky-500/40 text-sky-200" : overdue ? "border-orange-500/50 text-orange-200" : "border-white/10 text-slate-300";
  const canStart = t.status === "pending" && !!meta.role && !check(depot, { type: "START_TASK", taskId: t.id }, viewer.actor);
  const canDone = t.status === "active" && t.kind !== "charge" && !check(depot, { type: "COMPLETE_TASK", taskId: t.id }, viewer.actor);
  const mine = !!t.assignee && t.assignee === viewer.actor?.id;
  return (
    <span className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] ${cls} ${mine ? "ring-1 ring-sky-400/60" : ""}`} title={t.note}>
      <span aria-hidden>{icon}</span>
      {meta.label}
      {t.status === "active" && who && <span className="text-slate-400">· {mine ? "you" : who}</span>}
      {overdue && <span className="font-medium">· late</span>}
      {t.note && <span aria-label="has note">📝</span>}
      {canStart && (
        <button className="ml-0.5 rounded bg-sky-500/20 px-1 text-sky-100 hover:bg-sky-500/30" onClick={() => run({ type: "START_TASK", taskId: t.id })} aria-label={`Start ${meta.label} on ${t.carId}`}>
          Start
        </button>
      )}
      {canDone && (
        <button className="ml-0.5 rounded bg-emerald-500/20 px-1 text-emerald-100 hover:bg-emerald-500/30" onClick={() => run({ type: "COMPLETE_TASK", taskId: t.id })} aria-label={`Mark ${meta.label} on ${t.carId} done`}>
          Done
        </button>
      )}
      {t.status === "pending" && meta.role && <AssignSelect task={t} />}
    </span>
  );
}

function CarsCard() {
  const { state: depot } = useDepot();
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
                      <TaskChip key={t.id} t={t} />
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
      <p className="mt-3 text-xs text-slate-500">{depot.road.length} cars on the road. Times after the first few are projections from battery level.</p>
    </Card>
  );
}
