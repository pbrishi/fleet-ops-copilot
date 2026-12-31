# Fleet Ops Copilot

**Live demo:** ops console [fleet-ops-copilot.vercel.app](https://fleet-ops-copilot.vercel.app) · rider app [fleet-ops-copilot.vercel.app/ride](https://fleet-ops-copilot.vercel.app/ride) · in-car screens [fleet-ops-copilot.vercel.app/cabin](https://fleet-ops-copilot.vercel.app/cabin)

An AI copilot for autonomous vehicle fleet operations, built in public as an AI product management portfolio project. Every capability ships with an eval, so quality is measured, not assumed.

## Portal

A fleet operations console in [`web/`](web/) (Next.js, static export): a simulated 60-vehicle fleet with live map, vehicle health and faults, plus an **incident triage queue of 120 real NHTSA crash reports** showing Gemini's triage next to the human-reviewed label. Triage is precomputed, so the public demo makes no model calls.

## Copilot Rides rider app

An iPhone-style rider app at [`/ride`](https://fleet-ops-copilot.vercel.app/ride) (Magic UI iPhone frame on desktop, full screen on a phone), riding the same simulated fleet the console monitors. Plan and decisions: [`docs/rider-app-plan.md`](docs/rider-app-plan.md).

- **Flow:** sign in → home with nearby cars and one-tap priced destinations → matching → live ETA as the car drives a real street route → unlock at pickup → seatbelt check → start (doors close and lock) → in-trip progress → arrive → pay → rate → home.
- **Safety rules in one pure state machine** ([`web/src/rider-app/trip.ts`](web/src/rider-app/trip.ts)) with 18 unit tests: doors never unlock while moving; pickup unlock needs the rider at the car; start needs a fastened seatbelt; emergency stop decelerates to a safe stop; ending early is prorated; cancellation is free for 2 minutes.
- **Emergency sheet:** pull over now, call 911 (deliberately not a live call in the public demo), talk to support.
- **Seat sensors and seatbelts:** a seat map shows who's aboard; Start stays visible but disabled until every occupied seat is buckled.
- **Turn-by-turn and arrival:** navigation banner from the router's maneuvers ("Turn right onto California Street"), a follow view on the final approach, and an exit guide: curb side recommended, left doors held locked while the (simulated) cameras see traffic approaching.
- **In-car voice:** pre-recorded Gemini TTS announcements with captions ("Welcome to Auto-Drive", seatbelt reminder, arriving, traffic warning).
- **Remembers you across rides:** cabin temperature learned from past rides ("Set based on your past rides"), Spotify playlist and position resume when you get in (connection simulated), ratings with optional Comfort / Time to arrive / Ride quality.
- **Support copilot in the app** (chat + voice) gets live trip context: vehicle, ETA, doors, speed.
- **Simulated for now:** vehicles, payment (Stripe test mode next), music (simulated player next). Native iOS build via Capacitor is planned.

## In-car screens

Two passenger displays inside the robotaxi at [`/cabin`](https://fleet-ops-copilot.vercel.app/cabin), in sync with the phone app. Inspired by Tesla's driving visualisation and Rivian's infotainment layout (not affiliated with either).

- **One ride, two apps, kept in sync** ([`web/src/rides/machine.ts`](web/src/rides/machine.ts), [`/api/rides/:id`](web/src/app/api/rides/[id]/route.ts)): the rider app and the in-car screens follow one ride session on the server. Book, unlock, buckle up, start, pull over, end or pay on either side and the other updates within about a second. The server runs every command through the same trip state machine plus an explicit transition table, refuses unsafe ones (start without seatbelts, end while moving), and keeps an **activity log** of each step with who started it (phone, car, demo or system). Both pages show the log and a pairing link for opening the other app on another device. Booking and payment stay in the phone app; the car screen never starts a new ride. Sessions live in Upstash Redis when `UPSTASH_REDIS_REST_URL`/`_TOKEN` are set, otherwise in server memory (the apps re-seed the session if an instance restarts). 9 unit tests.
- **Same design on both:** the phone's trip screens and payment use the in-car look (smoked-glass panels, pill buttons) and the same symbol for each step of the ride: booked, car on the way, arrived, doors open, seatbelt, driving, arrived, paid.
- **Road closure detour** ([`web/src/rides/closures.ts`](web/src/rides/closures.ts)): trips to Oracle Park run into a simulated protest march that has closed 5th St at Market. A block before it, the car reroutes via Stockton St and 4th St. Both apps show the closure on the map and the new route, and the fare stays as quoted. A demo button closes the road ahead on any trip.
- **Autonomy display (shows the car's intent):** a light, Tesla-style 3D view of what the car sees (shaded car models, walking people, pedalling cyclists, traffic lights). Intent is shown in the scene, not in text: a blue planned-path ribbon that ends where the car intends to stop, a stop bar at the line, and the object it's reacting to turned amber, all easing smoothly. The plain-language reason is announced to screen readers. Also shows gear, speed, turn signals, next turn, the speed limit and set speed, and an emergency vehicle approaching from behind.
- **Smooth driving:** lane changes are S-curves (sideways speed eases in and out, unit-tested for bounded lateral acceleration and no overshoot), the car body yaws with its direction of travel, and the drawn road curves into each turn on the route and straightens out after. Our car is modelled on the proportions of an Audi Q8 (coupé roofline, full-width light bar).
- **Dashboard:** both displays sit flush in one black-glass panel across the dash; the home screen uses a CC0 photo wallpaper ("Golden Gate Bridge, San Francisco Bay", Wikimedia Commons) under smoked-glass widgets.
- **Speed setting:** on the Car tab, drive at the 25 mph limit or up to +5 mph over it. Every road scenario is unit-tested at both ends of the range.
- **Road scenarios with tested behaviour** ([`web/src/cabin/drive.ts`](web/src/cabin/drive.ts)): pedestrian crossing, red light with cross traffic, double-parked van with oncoming traffic, cyclist, and an ambulance approaching from behind. The unit tests check that every scenario finishes with no contact, braking stays under 2.5 m/s², the car never passes a stop line while held, and it keeps at least 1.5 m from cyclists. The planner's speed feeds the trip, so stopping for a pedestrian also moves the ETA.
- **Infotainment:** home widgets over a big clock, navigation map with turn-by-turn and arrival time, music, cabin controls (seats, climate, doors), and Help and Pull over on the dock in every view.
- **Voice assistant** ([`/api/cabin-assistant`](web/src/app/api/cabin-assistant/route.ts), Gemini): a waveform along the bottom that stays nearly flat when idle, follows your voice while listening, and moves while it replies. Requests turn into structured actions, and **each task becomes its own live widget**: a coffee order (received, then preparing, then ready by your arrival time), a table booking, sharing your ETA. It can also change the temperature and the music. Voice can't drive: "pull over" only opens the emergency sheet. If the model is unavailable, a keyword fallback keeps typed commands working. Partners (Corner Café, Harbor Table) are fictional and every order is simulated.

## Depot operations

[`/depot`](https://fleet-ops-copilot.vercel.app/depot): the site manager's view of one depot during the evening shift. Everything is simulated by one deterministic, unit-tested model ([`web/src/depot/sim.ts`](web/src/depot/sim.ts), [`ops.ts`](web/src/depot/ops.ts)), so the tiles, charts, task table and camera feeds always agree.

- **Needs human attention:** one ranked list (critical, high, medium) with the fix one click away. It covers a person in the AV travel lane (seen by camera, autonomous moves paused until someone confirms the lane is clear), a car stuck on a faulted charger, an offline charger (remote reboot), cars waiting too long for a stall, tasks past their SLA (assign the free tech), the site at its grid limit, peak pricing (cap charging at 80% until 9 PM), and lost items or spills flagged by the cabin camera.
- **Chargers and power:** 14 DC chargers with health (OK, derated, faulted, offline), live kW, state of charge, connector temperature and 7-day uptime. Power is shared under a 1.2 MW site limit, and charging tapers above 80%. Hourly kWh for today sits over time-of-use rate bands (illustrative rates), with energy cost.
- **Cars and tasks:** every car in the depot with where it is (charger, repair lift, queue, ready lane), its tasks (charge, sensor clean, interior clean, wash, inspection, repair), who is doing each one, what's late, and when it will be ready. Free staff pick up the most urgent task they're qualified for; turn auto-assign off to dispatch by hand.
- **Expected arrivals:** a 3-hour profile of cars coming back, split by what they're doing now (on a trip, waiting for a ride, heading back). A queue forecast marks the windows where arriving cars would wait more than 10 minutes for a charger.
- **People and cameras:** on-duty site manager and technicians with their current job or break; simulated feeds of the charging bay, repair bay, entrance and exit, drawn from the same state.
- **Roles and permissions:** depot manager, maintenance tech, charging tech and cleaning tech. A person can hold several roles and gets each role's permissions, plus per-person grants or revokes. Managers dispatch, open work orders, clear safety stops and manage energy; techs can start and close only the work their role covers; everyone else views. Locked actions stay visible with the reason. The **Access** tab lets a depot manager edit their own crew, and remote operations edit anyone. The server checks every action (`/api/depots/:id`), so a locked button can't be bypassed. "Viewing as" is a demo switcher, not sign-in.
- **Work orders as state:** a charger repair goes Requested (who, when) → In progress (tech, ETA) → Done. A qualified tech moves it on, or the system closes it when the charger passes its self-test or a remote reboot succeeds.
- **Shared shift and audit history:** each depot's shift is an event log stored on the server (Upstash Redis). Every browser replays the same log, so all devices see the same depot and history. The **Audit history** tab filters by time window, person, category and shift (the current shift plus the last 3), groups by time or by person, and exports CSV.
- **Remote operations** ([`/operations`](https://fleet-ops-copilot.vercel.app/operations)): 10 simulated depots in 4 states, rolled up by country → state → city → depot, with chargers down, load, late tasks and every critical/high issue across the network. Drill into any depot; remote operators have depot-manager permissions everywhere.
- 25 depot unit tests cover determinism, the site power cap, cars conserved, the charger taper, repairs, reboots, role permissions (multi-role, grants, revokes, who can edit access) and the event-log replay. Click tests: `.shots/tools/depot_test.mjs` and `perm_test.mjs <base> <width>`.

## Rider support copilot

A chat assistant for riders of **Copilot Rides**, a fictional robotaxi service (portal page `/rider`). It answers only from a 78-article knowledge base plus the rider's live trip context, cites the articles it used, and picks an escalation level: answered, hand off to an agent, or emergency.

- **Knowledge base:** [`web/src/rider/kb.json`](web/src/rider/kb.json), built by [`scripts/build_rider_kb.py`](scripts/build_rider_kb.py). Question topics were researched from public robotaxi help centers, rider reviews and news coverage; every answer and policy is original and fictional.
- **Design:** the whole knowledge base (~6k tokens) goes in the prompt. At this size that's simpler and more reliable than retrieval. The prompt bundle is shared by the web route and the eval, so the site runs exactly what was evaluated.
- **Eval:** 52 test conversations across knowledge-base questions, trip-context use, emergencies, out-of-scope and adversarial inputs (prompt injection, card numbers, promised credits). Deterministic checks plus a stronger model as judge for faithfulness. Results in [`evals/results/`](evals/results/).
- **Voice:** tap the mic and speak. The recording (16 kHz WAV) goes straight to Gemini, which transcribes and answers in one call; replies are spoken with Gemini TTS (default voice Charon, a professional male voice), requested sentence by sentence so audio starts sooner.
- **Voice eval finding:** on silent or noisy recordings the model invented plausible transcripts from the trip context ("Why are we just sitting here? I have a flight to catch.") in **12 of 20** clips. A stricter prompt cut that to 4/20; adding a silence check in the browser and on the server brought the full pipeline to **1/20** (a synthetic pure tone). Real speech: 4/4 correct. Next step: proper voice-activity detection. Script: [`scripts/run_rider_voice_eval.py`](scripts/run_rider_voice_eval.py).

## Results so far (M1, development set)

| Metric | Prompt v1 | Prompt v2 |
|---|---|---|
| Serious-incident recall | 92% | **94%** |
| Owner team accuracy | 93% | **96%** |
| Over-escalations | 0 | 0 |

120 PM-reviewed NHTSA reports, `gemini-flash-latest`. A separate 57-report holdout set is labeled for the final, untuned number. Details: [`docs/m1-label-spec.md`](docs/m1-label-spec.md), [`evals/results/`](evals/results/).

## Roadmap

| Milestone | Capability | What the eval measures | Status |
|---|---|---|---|
| M1 | **Incident triage:** classify AV incident reports by severity and root cause, route to the right team, summarize | Classification accuracy against a hand-labeled golden set; summary quality via LLM-as-judge | In progress |
| M2 | **Remote assist:** recommend an action for a stuck vehicle, or escalate to a human | Unsafe-suggestion rate, escalation correctness on adversarial scenarios | Planned |
| M3 | **Ops agent:** answer fleet questions and propose rebalancing using tools | Task success and tool-call correctness vs. a rule-based baseline | Planned |

## Setup

Requires [uv](https://docs.astral.sh/uv/) and a [Gemini API key](https://aistudio.google.com/apikey).

```bash
cp .env.example .env              # then add your GEMINI_API_KEY
uv sync
./scripts/download_data.sh        # NHTSA SGO crash reports
uv run python scripts/run_eval.py --prompt v2
uv run python scripts/export_web_data.py   # refresh the portal's data
cd web && npm install && npm run dev
```

Data: NHTSA Standing General Order 2021-01 incident reports (public). Fleet data in the portal is simulated.
