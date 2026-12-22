import { describe, expect, it } from "vitest";
import {
  classifyDecline,
  emailAt,
  nextPaydaySlot,
  nextRetryAt,
  previewSchedule,
  RECOVERY_WINDOW_DAYS,
  RETRY_HOUR_UTC,
} from "@/lib/recovery/schedule";

const failedAt = new Date("2026-12-09T08:30:00Z"); // a Wednesday

describe("classifyDecline", () => {
  it("sorts decline codes into categories", () => {
    expect(classifyDecline("insufficient_funds")).toBe("funds");
    expect(classifyDecline("expired_card")).toBe("card_update");
    expect(classifyDecline("stolen_card")).toBe("hard");
    expect(classifyDecline("fraudulent")).toBe("hard");
    expect(classifyDecline("authentication_required")).toBe("customer_action");
    expect(classifyDecline("generic_decline")).toBe("soft");
    expect(classifyDecline("do_not_honor")).toBe("soft");
    expect(classifyDecline(null)).toBe("soft");
    expect(classifyDecline("SOMETHING_NEW")).toBe("soft");
  });
});

describe("nextRetryAt", () => {
  it("never retries hard declines or ones needing the customer", () => {
    expect(nextRetryAt({ category: "hard", failedAt, attemptsSoFar: 0 })).toBeNull();
    expect(nextRetryAt({ category: "customer_action", failedAt, attemptsSoFar: 0 })).toBeNull();
  });

  it("retries soft declines on day 1, 3, 5 and 8 on weekdays at the retry hour", () => {
    const all = previewSchedule("soft", failedAt);
    expect(all).toHaveLength(4);
    for (const d of all) {
      expect(d.getUTCHours()).toBe(RETRY_HOUR_UTC);
      expect([0, 6]).not.toContain(d.getUTCDay());
      expect(d.getTime()).toBeGreaterThan(failedAt.getTime());
    }
    // Day 1 Thu 10th; day 3 Sat 12th -> Mon 14th; day 5 is also Mon 14th, so it moves a day
    // rather than charging twice on one day; day 8 Thu 17th.
    expect(all.map((d) => d.toISOString().slice(0, 10))).toEqual(["2026-12-10", "2026-12-14", "2026-12-15", "2026-12-17"]);
  });

  it("aims insufficient-funds retries at paydays, at least two days apart", () => {
    const all = previewSchedule("funds", failedAt);
    expect(all.length).toBeGreaterThan(0);
    expect(all.length).toBeLessThanOrEqual(4);
    let prev = failedAt;
    for (const d of all) {
      expect(d.getTime() - prev.getTime()).toBeGreaterThanOrEqual(2 * 24 * 3600 * 1000 - 9 * 3600 * 1000);
      const isFriday = d.getUTCDay() === 5;
      const near1or15 = [1, 2, 3, 15, 16, 17].includes(d.getUTCDate());
      expect(isFriday || near1or15).toBe(true);
      prev = d;
    }
    // First payday at least 2 days after Wed 9 Dec is Fri 11 Dec.
    expect(all[0].toISOString()).toBe("2026-12-11T14:00:00.000Z");
  });

  it("retries an expired card once, after the account updaters have had a chance", () => {
    const all = previewSchedule("card_update", failedAt);
    expect(all).toHaveLength(1);
    expect(all[0].toISOString()).toBe("2026-12-14T14:00:00.000Z"); // day 4 is a Sunday -> Monday
  });

  it("never schedules past the recovery window", () => {
    for (const cat of ["soft", "funds", "card_update"] as const) {
      for (const d of previewSchedule(cat, failedAt)) {
        expect(d.getTime()).toBeLessThanOrEqual(failedAt.getTime() + RECOVERY_WINDOW_DAYS * 86400000);
      }
    }
  });

  it("does not schedule into the past after a late attempt", () => {
    const late = new Date("2026-12-15T20:00:00Z");
    const next = nextRetryAt({ category: "soft", failedAt, attemptsSoFar: 1, lastAttemptAt: late })!;
    expect(next.getTime()).toBeGreaterThan(late.getTime());
  });
});

describe("nextPaydaySlot", () => {
  it("picks the 1st when it comes before the next Friday", () => {
    const d = nextPaydaySlot(new Date("2026-12-30T00:00:00Z")); // Wed; Fri is Jan 1 anyway
    expect(d.toISOString()).toBe("2027-01-01T14:00:00.000Z");
  });
});

describe("emailAt", () => {
  it("sends reminders on day 0, 3, 7 and 12 and then stops", () => {
    expect(emailAt(0, failedAt)!.getTime()).toBe(failedAt.getTime());
    expect((emailAt(1, failedAt)!.getTime() - failedAt.getTime()) / 86400000).toBe(3);
    expect((emailAt(3, failedAt)!.getTime() - failedAt.getTime()) / 86400000).toBe(12);
    expect(emailAt(4, failedAt)).toBeNull();
  });
});
