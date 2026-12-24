import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  settingNumber,
  settleWeeks,
  weeksOwed,
  addCompletion,
  assignLabel,
  centsToMinutes,
  choreFromRow,
  completionCount,
  completionDay,
  createChoreStatement,
  earnedCents,
  fmtMin,
  getPreviousIsoWeek,
  isoWeek,
  isAssigned,
  isDone,
  isDoneNow,
  isDuplicateRowError,
  isoWeek,
  owedCents,
  possibleCents,
  rewardText,
  previousWeekLabel,
  publishAppEvent,
  removeCompletion,
  sendWithRetry,
  settingsFromRows,
  speaksForOthers,
  switchableMembers,
  tickStatement,
  todayStr,
  untickStatement,
  updateChoreStatement,
  weekDates,
  weekLabel,
  weeklyAllowance,
} from "../src/logic.js";

const oneLine = ({ sql, params }) => ({ sql: sql.replace(/\s+/g, " "), params });
// Noon on a named local day, as the page builds the household's day.
const day = (ymd) => new Date(`${ymd}T12:00:00`);

const WEEK = "2026-W20"; // Mon May 11 – Sun May 17
const alex = { id: "alex", name: "Alex", role: "adult", email: "alex@example.com" };
const jordan = { id: "jordan", name: "Jordan", role: "child" };
const casey = { id: "casey", name: "Casey", role: "child", email: "casey@example.com" };
const members = [alex, jordan, casey];
const bed = { id: "bed", name: "Make bed", points: 2, assignedTo: ["children"], frequency: "daily" };
const dishes = { id: "dishes", name: "Dishes", points: 5, assignedTo: ["jordan"], frequency: "weekly" };
const tick = (memberId, on = "") => ({ memberId, day: on });

describe("which week and day a tick counts for", () => {
  it("numbers weeks the ISO way across new year and in a 53-week year", () => {
    expect(isoWeek(day("2024-12-30"))).toBe("2025-W01");
    expect(isoWeek(day("2027-01-03"))).toBe("2026-W53"); // a Sunday
    expect(isoWeek(day("2027-01-04"))).toBe("2027-W01"); // the Monday after
    expect(isoWeek(day("2026-02-23"))).toBe("2026-W09");
  });

  it("the week before crosses the year with it", () => {
    expect(getPreviousIsoWeek(day("2026-05-17"))).toBe("2026-W19");
    expect(getPreviousIsoWeek(day("2027-01-04"))).toBe("2026-W53");
    expect(previousWeekLabel(day("2026-05-13"))).toBe("May 4 – May 10");
  });

  it("a week runs Monday to Sunday, for a Sunday too", () => {
    const week = ["2026-05-11", "2026-05-12", "2026-05-13", "2026-05-14", "2026-05-15", "2026-05-16", "2026-05-17"];
    expect(weekDates(day("2026-05-11"))).toEqual(week);
    expect(weekDates(day("2026-05-14"))).toEqual(week);
    expect(weekDates(day("2026-05-17"))).toEqual(week);
    expect(weekLabel(day("2026-04-30"))).toBe("Apr 27 – May 3");
    expect(todayStr(day("2026-01-05"))).toBe("2026-01-05");
  });

  it("a daily chore is ticked for the day, a weekly or unknown one for the week", () => {
    expect(completionDay(bed, "2026-05-13")).toBe("2026-05-13");
    expect(completionDay(dishes, "2026-05-13")).toBe("");
    expect(completionDay(undefined, "2026-05-13")).toBe("");
  });

  it("a weekly chore stays done all week and opens again the next Monday", () => {
    const completions = { [WEEK]: { dishes: [tick("jordan")] } };
    expect(isDoneNow(dishes, "jordan", completions, day("2026-05-17"))).toBe(true);
    expect(isDoneNow(dishes, "jordan", completions, day("2026-05-18"))).toBe(false);
  });
});

describe("the ticks in memory", () => {
  it("keeps one entry per member and day, however often it is read", () => {
    const completions = {};
    const monday = { week: WEEK, choreId: "bed", memberId: "jordan", day: "2026-05-11" };
    addCompletion(completions, monday);
    addCompletion(completions, monday);
    addCompletion(completions, { ...monday, day: "2026-05-12" });
    addCompletion(completions, { ...monday, memberId: "casey" });
    addCompletion(completions, { ...monday, choreId: "dishes", day: "" });
    expect(completions).toEqual({
      [WEEK]: {
        bed: [tick("jordan", "2026-05-11"), tick("jordan", "2026-05-12"), tick("casey", "2026-05-11")],
        dishes: [tick("jordan")],
      },
    });
  });

  it("an untick takes away that member's day and nothing else", () => {
    const completions = { [WEEK]: { bed: [tick("jordan", "2026-05-11"), tick("jordan", "2026-05-12"), tick("casey", "2026-05-11")] } };
    removeCompletion(completions, { week: WEEK, choreId: "bed", memberId: "jordan", day: "2026-05-11" });
    expect(completions[WEEK].bed).toEqual([tick("jordan", "2026-05-12"), tick("casey", "2026-05-11")]);
  });

  it("an untick of something never loaded changes nothing", () => {
    const completions = { [WEEK]: {} };
    removeCompletion(completions, { week: "2026-W21", choreId: "bed", memberId: "jordan", day: "" });
    removeCompletion(completions, { week: WEEK, choreId: "bed", memberId: "jordan", day: "" });
    expect(completions).toEqual({ [WEEK]: {} });
  });

  it("a chore nobody ticked this week counts nothing", () => {
    expect(completionCount("bed", "jordan", { [WEEK]: {} }, WEEK)).toBe(0);
    expect(isDone("bed", "jordan", { [WEEK]: {} }, WEEK)).toBe(false);
  });
});

describe("what is saved", () => {
  it("a tick is one plain insert, never one that ignores or replaces a row", () => {
    const statement = oneLine(tickStatement({ choreId: "bed", memberId: "jordan", week: WEEK, day: "2026-05-11", completedAt: "2026-05-11T20:00:00.000Z" }));
    expect(statement).toEqual({
      sql: "INSERT INTO app_chore_tracker__completions (chore_id, member_id, week, day, completed_at) VALUES (?, ?, ?, ?, ?)",
      params: ["bed", "jordan", WEEK, "2026-05-11", "2026-05-11T20:00:00.000Z"],
    });
  });

  it("an untick names the one row by its whole key", () => {
    expect(untickStatement({ choreId: "bed", memberId: "jordan", week: WEEK, day: "2026-05-11" })).toEqual({
      sql: "DELETE FROM app_chore_tracker__completions WHERE chore_id = ? AND member_id = ? AND week = ? AND day = ?",
      params: ["bed", "jordan", WEEK, "2026-05-11"],
    });
  });

  it("a chore keeps its points, who it is for and how often", () => {
    expect(createChoreStatement(bed, { id: "new", createdAt: "2026-05-11T00:00:00.000Z" })).toEqual({
      sql: "INSERT INTO app_chore_tracker__chores (id, name, points, assigned_to, frequency, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      params: ["new", "Make bed", 2, '["children"]', "daily", "2026-05-11T00:00:00.000Z"],
    });
    expect(updateChoreStatement({ ...bed, points: 3 })).toEqual({
      sql: "UPDATE app_chore_tracker__chores SET name = ?, points = ?, assigned_to = ?, frequency = ? WHERE id = ?",
      params: ["Make bed", 3, '["children"]', "daily", "bed"],
    });
  });

  it("a stored chore reads back as it was saved", () => {
    expect(choreFromRow({ id: "bed", name: "Make bed", points: 2, assigned_to: '["children"]', frequency: "daily" })).toEqual(bed);
  });

  it("points that are not a number are worth nothing, and missing columns take their defaults", () => {
    expect(choreFromRow({ id: "x", name: "X", points: "<b>9</b>", assigned_to: null, frequency: null }))
      .toEqual({ id: "x", name: "X", points: 0, assignedTo: [], frequency: "weekly" });
    expect(choreFromRow({ id: "x", name: "X", points: "7", assigned_to: "[]" }).points).toBe(7);
  });

  it("stored settings replace the defaults one by one; an unreadable number does not", () => {
    const defaults = { centsPerPoint: 10, rewardType: "money", minutesPerPoint: 5 };
    expect(settingsFromRows([
      { key: "centsPerPoint", value: "25" }, { key: "rewardType", value: "both" }, { key: "minutesPerPoint", value: "3" },
    ], defaults)).toEqual({ centsPerPoint: 25, rewardType: "both", minutesPerPoint: 3 });
    expect(settingsFromRows([{ key: "lastSummaryWeek", value: WEEK }], { ...defaults, centsPerPoint: 40, minutesPerPoint: 9 }))
      .toEqual({ centsPerPoint: 40, rewardType: "money", minutesPerPoint: 9 });
    expect(settingsFromRows([{ key: "centsPerPoint", value: "NaN" }, { key: "minutesPerPoint", value: "" }], defaults)).toEqual(defaults);
    expect(defaults).toEqual({ centsPerPoint: 10, rewardType: "money", minutesPerPoint: 5 });
  });
});

describe("who a chore is for, and who may tick for whom", () => {
  it("names the group or the people", () => {
    expect(assignLabel({ assignedTo: ["all"] }, members)).toBe("Everyone");
    expect(assignLabel({ assignedTo: ["children"] }, members)).toBe("All kids");
    expect(assignLabel({ assignedTo: [] }, members)).toBe("Nobody yet");
    expect(assignLabel({ assignedTo: ["jordan", "casey"] }, members)).toBe("Jordan, Casey");
    // Someone who has left the household is shown by id rather than dropped.
    expect(assignLabel({ assignedTo: ["jordan", "gone"] }, members)).toBe("Jordan, gone");
  });

  it("gives a group chore to nobody the member list does not know", () => {
    expect(isAssigned({ assignedTo: ["children"] }, "gone", members)).toBe(false);
    expect(isAssigned({ assignedTo: ["adults"] }, "gone", members)).toBe(false);
    expect(isAssigned({ assignedTo: null }, "jordan", members)).toBe(false);
    expect(isAssigned({ assignedTo: ["adults", "jordan"] }, "jordan", members)).toBe(true);
  });

  it("offers a parent themselves and the kids without a login, never a kid with one", () => {
    expect(switchableMembers(members, "alex", true)).toEqual([alex, jordan]);
    expect(switchableMembers([...members, { id: "sam", role: "adult" }], "alex", true)).toEqual([alex, jordan]);
  });

  it("offers everyone else only themselves", () => {
    expect(switchableMembers(members, "casey", false)).toEqual([casey]);
    expect(switchableMembers(members, undefined, false)).toEqual([]);
  });

  it("an unknown kind of space is not a household", () => {
    expect(speaksForOthers(alex, { tenantKind: "roster" })).toBe(false);
    expect(speaksForOthers(jordan, { tenantKind: "household" })).toBe(false);
  });
});

describe("what a week can earn", () => {
  const settings = { centsPerPoint: 10, minutesPerPoint: 5, rewardType: "both" };

  it("a daily chore can pay seven times, a weekly one once", () => {
    // 2 pts × 7 days + 5 pts = 19 pts at 10 cents.
    expect(possibleCents([bed, dishes], settings)).toBe(190);
    expect(possibleCents([], settings)).toBe(0);
  });

  it("every day of a daily chore earns exactly the possible amount", () => {
    const all = { [WEEK]: { bed: weekDates(day("2026-05-13")).map(d => tick("casey", d)) } };
    expect(earnedCents("casey", [bed], members, all, settings, WEEK)).toBe(possibleCents([bed], settings));
  });

  it("is said in what the household pays in, never dollars when that is only screen time", () => {
    expect(rewardText(190, { ...settings, rewardType: "money" })).toBe("$1.90");
    expect(rewardText(190, { ...settings, rewardType: "screen_time" })).toBe("1h 35m screen time");
    expect(rewardText(190, settings)).toBe("$1.90 + 1h 35m screen time");
  });

  it("turns points into screen time by the household's rate, in whole minutes", () => {
    expect(centsToMinutes(190, settings)).toBe(95);
    expect(centsToMinutes(50, { centsPerPoint: 20, minutesPerPoint: 1 })).toBe(3); // 2.5 rounds up
    expect(centsToMinutes(190, { centsPerPoint: 0, minutesPerPoint: 5 })).toBe(0);
  });

  it("words minutes as hours from sixty up", () => {
    expect([0, 59, 60, 61, 90, 120, 150].map(fmtMin)).toEqual(["0m", "59m", "1h", "1h 1m", "1h 30m", "2h", "2h 30m"]);
  });

  it("owes money when the reward type was never set", () => {
    expect(owedCents(450, undefined)).toBe(450);
  });
});

describe("the weekly allowance", () => {
  const chores = [bed, dishes];
  // Jordan: bed on two days (4 pts) and the dishes (5 pts) = 9 pts.
  const completions = {
    [WEEK]: { bed: [tick("jordan", "2026-05-11"), tick("jordan", "2026-05-12"), tick("casey", "2026-05-11")], dishes: [tick("jordan")] },
    "2026-W21": { bed: [tick("jordan", "2026-05-18")] },
  };
  const week = (rewardType) => ({ chores, members, completions, settings: { centsPerPoint: 10, minutesPerPoint: 8, rewardType }, week: WEEK });

  it("in a money household pays the points and no minutes", () => {
    expect(weeklyAllowance(jordan, week("money"))).toEqual({
      line: "✅ Jordan: 2/2 chores · $0.90 earned",
      earnDesc: "$0.90",
      payload: {
        member_id: "jordan", member_name: "Jordan", cents_earned: 90, minutes_earned: 0, reward_type: "money",
        note: "Chores — week of 2026-W20", source_label: "Chores", week: WEEK, chores_done: 2, chores_assigned: 2,
      },
    });
  });

  it("in a screen-time household sends minutes and never a deposit", () => {
    const { line, payload } = weeklyAllowance(jordan, week("screen_time"));
    expect(line).toBe("✅ Jordan: 2/2 chores · 1h 12m screen time earned");
    expect(payload).toMatchObject({ cents_earned: 0, minutes_earned: 72, reward_type: "screen_time" });
  });

  it("in a household with both sends both", () => {
    const { earnDesc, payload } = weeklyAllowance(jordan, week("both"));
    expect(earnDesc).toBe("$0.90 + 1h 12m screen time");
    expect(payload).toMatchObject({ cents_earned: 90, minutes_earned: 72, reward_type: "both" });
  });

  it("marks a kid who left a chore undone, and still reports one who did nothing", () => {
    const both = { ...week("money"), chores: [bed, { ...dishes, assignedTo: ["children"] }] };
    expect(weeklyAllowance(casey, both).line).toBe("🔲 Casey: 1/2 chores · $0.20 earned");
    expect(weeklyAllowance(casey, { ...both, completions: {} })).toMatchObject({
      line: "🔲 Casey: 0/2 chores · $0.00 earned", payload: { cents_earned: 0, chores_done: 0, chores_assigned: 2 },
    });
  });

  it("leaves out a member with no chores", () => {
    expect(weeklyAllowance(alex, week("money"))).toBeNull();
  });
});

describe("sending to the hub", () => {
  it("counts a network failure at the end as worth another try", async () => {
    const slept = [];
    const result = await sendWithRetry(async () => { throw new Error("offline"); }, { sleep: async ms => { slept.push(ms); } });
    expect(result).toEqual({ ok: false, status: 0, retryable: true });
    expect(slept).toEqual([500, 2000]);
  });

  it("treats 500 itself as the hub's fault and 499 as final", async () => {
    const once = (status) => sendWithRetry(async () => ({ ok: false, status }), { delays: [] });
    expect((await once(500)).retryable).toBe(true);
    expect((await once(499)).retryable).toBe(false);
  });

  it("sends an empty payload and a JSON type when an event carries none", async () => {
    const sent = [];
    await publishAppEvent("/events", { type: "chore.streak", subjectId: "jordan", key: "k" }, {
      fetchImpl: async (url, init) => { sent.push({ url, ...init, body: JSON.parse(init.body) }); return { ok: true, status: 200 }; },
    });
    expect(sent).toEqual([{
      url: "/events", method: "POST", headers: { "Content-Type": "application/json" },
      body: { type: "chore.streak", subject_id: "jordan", payload: {}, idempotency_key: "k" },
    }]);
  });

  it("does not take another table's duplicate for an already ticked chore", () => {
    expect(isDuplicateRowError("unique constraint failed: completions.chore_id")).toBe(true);
    expect(isDuplicateRowError("UNIQUE constraint failed: app_chore_tracker__old_completions_log.id")).toBe(false);
    expect(isDuplicateRowError("UNIQUE constraint failed: app_chore_tracker__chores.id", "chores")).toBe(true);
  });
});

describe("a number setting", () => {
  it("takes a whole number from 1 to its most, and nothing else", () => {
    expect(["1", " 25 ", "1000", 10].map(v => settingNumber(v, 1000))).toEqual([1, 25, 1000, 10]);
    expect(["", " ", "0", "-5", "1.5", "1001", "ten", "NaN", undefined].map(v => settingNumber(v, 1000))).toEqual(Array(9).fill(null));
  });
});

describe("the weeks still to be paid out", () => {
  const today = new Date("2026-06-17T12:00:00"); // Wednesday of 2026-W25
  const weeks = last => weeksOwed(last, today).map(w => w.week);

  it("are every finished week since the last summary, oldest first", () => {
    expect(weeks("2026-W24")).toEqual([]);
    expect(weeks("2026-W23")).toEqual(["2026-W24"]);
    expect(weeks("2026-W20")).toEqual(["2026-W21", "2026-W22", "2026-W23", "2026-W24"]);
  });
  it("never include the week still running, or one already ahead", () => {
    expect(weeks("2026-W25")).toEqual([]);
    expect(weeks("2026-W30")).toEqual([]);
  });
  it("are only the week just gone when no last summary is on record", () => {
    for (const last of [null, undefined, "", "junk", "x2026-W01", "2026-W010"]) expect(weeks(last), String(last)).toEqual(["2026-W24"]);
  });
  it("cross the year, and stop at a year", () => {
    expect(weeksOwed("2025-W51", new Date("2026-01-07T12:00:00")).map(w => w.week)).toEqual(["2025-W52", "2026-W01"]);
    expect(weeks("2020-W01")).toHaveLength(52);
  });
  it("each come with a date in them, for the recap's heading", () => {
    for (const { week, date } of weeksOwed("2026-W20", today)) expect(isoWeek(date)).toBe(week);
    expect(today.getDate()).toBe(17);
  });
});

describe("settling the weeks owed", () => {
  const run = async (weeks, answers) => {
    const log = [];
    const result = await settleWeeks(weeks.map(week => ({ week })), {
      settle: async ({ week }) => { log.push(`pay ${week}`); return answers[week]; },
      mark: async ({ week }) => { log.push(`mark ${week}`); },
    });
    return { log, ...result };
  };
  it("pays and marks each in turn, and recaps the newest", async () => {
    expect(await run(["a", "b"], { a: ["A"], b: [] })).toEqual({
      log: ["pay a", "mark a", "pay b", "mark b"], finished: true, recap: { week: "b", lines: [] },
    });
  });
  it("stops at one to be tried again, leaving it and the rest owed", async () => {
    expect(await run(["a", "b", "c"], { a: ["A"], b: null, c: ["C"] })).toEqual({
      log: ["pay a", "mark a", "pay b"], finished: false, recap: { week: "a", lines: ["A"] },
    });
  });
  it("has nothing to do when nothing is owed", async () => {
    expect(await run([], {})).toEqual({ log: [], finished: true, recap: null });
  });
});

describe("a chore added by an automation", () => {
  it("is for all the kids, as the add form starts out: one for nobody is never seen or ticked", () => {
    const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
    const { values } = manifest.automation_actions.add_chore.steps[0];
    const chore = choreFromRow({ id: "c1", name: "Bins", points: 5, frequency: "weekly", assigned_to: values.assigned_to });
    expect(chore.assignedTo).toEqual(["children"]);
    expect(members.filter(m => isAssigned(chore, m.id, members)).map(m => m.role)).toContain("child");
  });
});

describe("the page and its widget", () => {
  const read = file => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");
  it("escape who a chore is for: a member's name is whatever they typed", () => {
    expect(read("index.html").match(/.{4}assignLabel\(c/g)).toEqual(["esc(assignLabel(c"]);
  });
  it("fall back to the default when the stored points setting is not a number", () => {
    expect(settingsFromRows([{ key: "centsPerPoint", value: "NaN" }], {}).centsPerPoint).toBe(10);
    expect(read("widget.html")).toContain("settings = settingsFromRows(settRows, settings);");
  });
});
