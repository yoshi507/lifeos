import { describe, expect, it } from "vitest";
import { emptyLifeData, type LifeData } from "../backup";
import { mergeById, mergeTombstones, pruneTombstones } from "../merge";
import {
  buildExtras,
  eventToRow,
  habitToRow,
  mergeRemoteState,
  rowToEvent,
  rowToHabit,
  rowToTask,
  taskToRow,
  type RemoteRows,
} from "../sync";
import type { Task } from "@/types";

const USER = "00000000-0000-4000-8000-000000000001";

const task = (partial: Partial<Task>): Task => ({
  id: "t1",
  title: "Task",
  status: "todo",
  priority: "medium",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  tags: [],
  ...partial,
});

const noRows: RemoteRows = { tasks: [], events: [], notes: [], goals: [], habits: [] };

describe("mergeById last-writer-wins", () => {
  it("newer updatedAt wins, ties keep local, order is stable", () => {
    const local = [
      { id: "a", updatedAt: "2026-01-02T00:00:00.000Z", v: "local-a" },
      { id: "b", updatedAt: "2026-01-01T00:00:00.000Z", v: "local-b" },
    ];
    const remote = [
      { id: "a", updatedAt: "2026-01-01T00:00:00.000Z", v: "remote-a" },
      { id: "b", updatedAt: "2026-01-03T00:00:00.000Z", v: "remote-b" },
      { id: "c", updatedAt: "2026-01-01T00:00:00.000Z", v: "remote-c" },
    ];
    expect(mergeById(local, remote).map((i) => i.v)).toEqual([
      "local-a",
      "remote-b",
      "remote-c",
    ]);
  });

  it("falls back to createdAt when updatedAt is missing (legacy items)", () => {
    const local = [{ id: "a", createdAt: "2026-01-01T00:00:00.000Z", v: "old" }];
    const remote = [{ id: "a", createdAt: "2026-02-01T00:00:00.000Z", v: "new" }];
    expect(mergeById(local, remote)[0].v).toBe("new");
  });
});

describe("tombstones", () => {
  it("merge keeps the latest deletion per item; prune drops ancient ones", () => {
    const merged = mergeTombstones(
      [{ id: "a", kind: "tasks", deletedAt: "2026-01-01T00:00:00.000Z" }],
      [{ id: "a", kind: "tasks", deletedAt: "2026-02-01T00:00:00.000Z" }]
    );
    expect(merged).toHaveLength(1);
    expect(merged[0].deletedAt).toBe("2026-02-01T00:00:00.000Z");

    const now = Date.parse("2026-12-12T00:00:00.000Z");
    expect(pruneTombstones(merged, 180, now)).toEqual([]);
    expect(
      pruneTombstones(
        [{ id: "b", kind: "notes", deletedAt: "2026-12-01T00:00:00.000Z" }],
        180,
        now
      )
    ).toHaveLength(1);
  });
});

describe("row mapping", () => {
  it("task round-trips through its row + extras (list/goal/urgent)", () => {
    const original = task({
      priority: "urgent",
      listId: "list-1",
      goalId: "goal-1",
      dueDate: "2026-02-01T00:00:00.000Z",
      tags: ["home"],
    });
    const row = taskToRow(original, USER);
    expect(row.user_id).toBe(USER);
    const extras = buildExtras({ ...emptyLifeData(), tasks: [original] });
    const restored = rowToTask(
      { ...row, priority: "high" }, // pre-migration downgrade on the wire
      extras.taskExtras[original.id]
    );
    expect(restored.priority).toBe("urgent");
    expect(restored.listId).toBe("list-1");
    expect(restored.goalId).toBe("goal-1");
    expect(restored.dueDate).toBe(original.dueDate);
    expect(restored.tags).toEqual(["home"]);
  });

  it("event/habit updatedAt rides in extras when the table lacks the column", () => {
    const event = {
      id: "e1",
      title: "Dentist",
      start: "2026-02-01T10:00:00.000Z",
      end: "2026-02-01T11:00:00.000Z",
      allDay: false,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-20T00:00:00.000Z",
    };
    const habit = {
      id: "h1",
      title: "Run",
      frequency: "daily" as const,
      streak: 3,
      bestStreak: 5,
      completedDates: ["2026-01-19"],
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-19T00:00:00.000Z",
    };
    const extras = buildExtras({ ...emptyLifeData(), events: [event], habits: [habit] });
    expect(rowToEvent(eventToRow(event, USER), extras.updatedAtById.e1).updatedAt).toBe(
      event.updatedAt
    );
    const restoredHabit = rowToHabit(habitToRow(habit, USER), extras.updatedAtById.h1);
    expect(restoredHabit.updatedAt).toBe(habit.updatedAt);
    expect(restoredHabit.completedDates).toEqual(["2026-01-19"]);
    expect(restoredHabit.bestStreak).toBe(5);
  });
});

describe("mergeRemoteState (sync merge)", () => {
  it("remote newer wins, local-only kept, extras collections merge in", () => {
    const local: LifeData = {
      ...emptyLifeData(),
      tasks: [
        task({ id: "shared", title: "Local old", updatedAt: "2026-01-01T00:00:00.000Z" }),
        task({ id: "local-only", title: "Offline task" }),
      ],
      reminders: [
        {
          id: "r-local",
          title: "Local reminder",
          datetime: "2026-02-01T09:00:00.000Z",
          repeat: "none",
          enabled: true,
          createdAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    };
    const rows: RemoteRows = {
      ...noRows,
      tasks: [
        taskToRow(
          task({ id: "shared", title: "Remote new", updatedAt: "2026-02-01T00:00:00.000Z" }),
          USER
        ),
      ],
    };
    const extras = buildExtras({
      ...emptyLifeData(),
      lists: [{ id: "l1", name: "Home", createdAt: "2026-01-01T00:00:00.000Z" }],
      reminders: [
        {
          id: "r-remote",
          title: "Remote reminder",
          datetime: "2026-02-02T09:00:00.000Z",
          repeat: "daily",
          enabled: true,
          createdAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    });

    const merged = mergeRemoteState(local, rows, extras);
    expect(merged.tasks.find((t) => t.id === "shared")?.title).toBe("Remote new");
    expect(merged.tasks.some((t) => t.id === "local-only")).toBe(true);
    expect(merged.lists.map((l) => l.id)).toEqual(["l1"]);
    expect(merged.reminders.map((r) => r.id).sort()).toEqual(["r-local", "r-remote"]);
  });

  it("without extras (migration not run) local lists/reminders/settings survive", () => {
    const local: LifeData = {
      ...emptyLifeData(),
      lists: [{ id: "l1", name: "Home", createdAt: "2026-01-01T00:00:00.000Z" }],
      settings: { ...emptyLifeData().settings, name: "Oliver" },
      settingsUpdatedAt: "2026-02-01T00:00:00.000Z",
    };
    const merged = mergeRemoteState(local, noRows, null);
    expect(merged.lists).toHaveLength(1);
    expect(merged.settings.name).toBe("Oliver");
  });

  it("a remote tombstone deletes the local item during sync", () => {
    const local: LifeData = {
      ...emptyLifeData(),
      tasks: [task({ id: "t1", updatedAt: "2026-01-01T00:00:00.000Z" })],
    };
    const extras = buildExtras({
      ...emptyLifeData(),
      deletedIds: [{ id: "t1", kind: "tasks", deletedAt: new Date(Date.now() - 86400000).toISOString() }],
    });
    expect(mergeRemoteState(local, noRows, extras).tasks).toEqual([]);
  });
});
