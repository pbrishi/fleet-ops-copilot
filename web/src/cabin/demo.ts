import { makeRoute, type Route } from "../rider-app/geo";
import { RIDER_HOME, type Place } from "../rider-app/places";
import { initialState, reducer, type Action, type State, type VehicleInfo } from "../rider-app/trip";

// The cabin demo starts with the rider already sitting in the car at Union Square. Rather than
// faking a state, it runs the real trip state machine through pickup and boarding, so every safety
// rule (doors, seat sensors, seatbelts) still applies from here on.
export function boardedState(opts: { riderName: string; destination: Place; quote: { fare: number; miles: number; minutes: number }; vehicle: VehicleInfo; tripRoute: Route; simTime?: number }): State {
  const pickup = { name: RIDER_HOME.name, pos: RIDER_HOME.pos };
  const alreadyThere = makeRoute([pickup.pos, pickup.pos]);
  const actions: Action[] = [
    { type: "SIGN_IN", name: opts.riderName },
    { type: "REQUEST", destination: opts.destination, pickup, quote: opts.quote },
    { type: "MATCHED", vehicle: opts.vehicle, start: pickup.pos, pickupRoute: alreadyThere, tripRoute: opts.tripRoute },
    { type: "TICK", dt: 1 },
    { type: "RIDER_AT_CAR" },
    { type: "UNLOCK" },
    { type: "BOARD" },
  ];
  const s = actions.reduce(reducer, { ...initialState, simTime: opts.simTime ?? 0 });
  return { ...s, notice: undefined };
}
