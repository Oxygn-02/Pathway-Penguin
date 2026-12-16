import { describe, it, expect } from "vitest";
import { decideLimit } from "../lib/rateLimiter.js";

describe("decideLimit", () => {
  it("allows normal bursts (a full pathway generation)", () => {
    expect(decideLimit({ minute: 100, hour: 100, day: 100 })).toBe("ok");
    expect(decideLimit({ minute: 120, hour: 120, day: 120 })).toBe("ok");
  });

  it("blocks once a window goes over its limit", () => {
    expect(decideLimit({ minute: 121, hour: 121, day: 121 })).toBe("minute_limit");
    expect(decideLimit({ minute: 1, hour: 1501, day: 1501 })).toBe("hour_limit");
    expect(decideLimit({ minute: 1, hour: 1, day: 6001 })).toBe("day_limit");
  });
});
