import { describe, expect, it } from "vitest";
import { dayToIso, dayValue, formatRs, sumRs, toCsv } from "../money";
import { daysBetween, groupTasks, taskProgress } from "../planTasks";
import { currentSeason, inSeason } from "../season";

describe("money", () => {
  it("writes rupees the Indian way, with paise only when needed", () => {
    expect(formatRs(1234567)).toBe("12,34,567");
    expect(formatRs(99.5)).toBe("99.50");
    expect(formatRs(undefined)).toBe("0");
  });

  it("adds up records and ignores bad amounts", () => {
    expect(sumRs([{ amountRs: "100.50" }, { amountRs: 50 }, { amountRs: null }])).toBe(150.5);
    expect(sumRs(null)).toBe(0);
  });

  it("keeps a past day the same day after converting it", () => {
    expect(dayValue(dayToIso("2026-11-03"))).toBe("2026-11-03");
  });

  it("makes a CSV that cannot run formulas in Excel", () => {
    const csv = toCsv([["Item", "₹"], ['=HYPERLINK("x")', -5], ["Urea, 2 bags", 540]]);
    expect(csv.split("\r\n")).toEqual(["Item,₹", '"\'=HYPERLINK(""x"")",-5', '"Urea, 2 bags",540']);
  });
});

describe("plan tasks", () => {
  const task = (date, endDate, more) => ({ date, endDate, status: "pending", priority: "medium", ...more });

  it("sorts tasks into overdue, now, next and finished", () => {
    const groups = groupTasks(
      [
        task("2026-12-01", "2026-12-05", { _id: "late" }),
        task("2026-12-20", "2026-12-30", { _id: "open" }),
        task("2026-12-25", "2026-12-25", { _id: "urgent", priority: "critical" }),
        task("2026-12-26", "2026-12-28", { _id: "next" }),
        task("2026-12-01", "2026-12-02", { _id: "done", status: "done" }),
        null,
      ],
      "2026-12-25",
    );
    const ids = Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, v.map((t) => t._id)]));
    expect(ids).toEqual({ overdue: ["late"], now: ["urgent", "open"], next: ["next"], finished: ["done"] });
  });

  it("leaves skipped tasks out of the progress", () => {
    expect(taskProgress([{ status: "done" }, { status: "pending" }, { status: "skipped" }])).toEqual({ done: 1, total: 2 });
  });

  it("counts whole days across months", () => {
    expect(daysBetween("2026-02-27", "2026-03-02")).toBe(3);
    expect(daysBetween("2026-12-25", "2026-12-20")).toBe(-5);
  });
});

describe("season", () => {
  it("knows Kharif and Rabi, and Rabi across the new year", () => {
    expect(currentSeason(new Date(2026, 6, 1)).label).toBe("Kharif 2026");
    expect(currentSeason(new Date(2026, 11, 25)).label).toBe("Rabi 2026–27");
    expect(currentSeason(new Date(2027, 1, 1)).label).toBe("Rabi 2026–27");
  });

  it("keeps only this season's records", () => {
    const records = [{ date: "2026-10-30T12:00:00" }, { date: "2026-11-02T12:00:00" }, { date: "2027-01-10T12:00:00" }];
    expect(inSeason(records, new Date(2026, 11, 25))).toHaveLength(2);
  });
});
