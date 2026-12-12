import { describe, expect, it } from "vitest";
import { makeRoute } from "../rider-app/geo";
import { RIDER_HOME, SUGGESTED_PLACES } from "../rider-app/places";
import { blockedReason, reducer } from "../rider-app/trip";
import { boardedState } from "./demo";

const vehicle = { id: "AV-1029", model: "Sedan G5", color: "Pearl white", roofLight: { name: "teal", hex: "#2dd4bf" } };
const dest = SUGGESTED_PLACES[0];
const s = boardedState({ riderName: "Rishi", destination: dest, quote: { fare: 12, miles: 2, minutes: 8 }, vehicle, tripRoute: makeRoute([RIDER_HOME.pos, dest.pos]) });

describe("cabin demo start", () => {
  it("puts the rider in the car, parked, through the real state machine", () => {
    expect(s.phase).toBe("boarding");
    expect(s.trip?.riderInside).toBe(true);
    expect(s.trip?.parked).toBe(true);
  });

  it("still enforces the seatbelt rule", () => {
    expect(blockedReason(s, { type: "START" })).toMatch(/seatbelt/);
    const belted = reducer(s, { type: "BELT", seat: "rear_right" });
    expect(reducer(belted, { type: "START" }).phase).toBe("in_trip");
  });
});
