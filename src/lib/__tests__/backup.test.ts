import { describe, expect, it } from "vitest";
import {
  createBackup,
  emptyLifeData,
  importBackup,
  validateBackup,
  type LifeData,
} from "../backup";
import type { Task } from "@/types";

const daysAgo = (days: number) =>
  new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

const task = (id: string, title: string, updatedAt: string): Task => ({
  id,
  title,
  status: "todo",
  priority: "medium",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt,
  tags: [],
});

function sampleData(): LifeData {
  return {
    ...emptyLifeData(),
    tasks: [task("t1", "First", "2026-01-02T00:00:00.000Z")],
    notes: [
      {
        id: "n1",
        title: "Note",
        content: "hello",
        tags: ["x"],
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ],
    settings: {
      name: "Oliver",
      email: "",
      theme: "dark",
      weekStartsOn: 1,
      aiEnabled: true,
      onboardingComplete: true,
    },
    settingsUpdatedAt: "2026-01-03T00:00:00.000Z",
    deletedIds: [{ id: "gone", kind: "tasks", deletedAt: daysAgo(1) }],
  };
}

describe("backup round-trip", () => {
  it("export -> JSON -> validate -> replace reproduces the data", () => {
    const data = sampleData();
    const backup = createBackup(data, "2026-01-05T00:00:00.000Z");
    const parsed: unknown = JSON.parse(JSON.stringify(backup));
    const result = validateBackup(parsed);

    expect(result.ok).toBe(true);
    expect(result.exportedAt).toBe("2026-01-05T00:00:00.000Z");
    const restored = importBackup(emptyLifeData(), result.data!, "replace");
    expect(restored.tasks).toEqual(data.tasks);
    expect(restored.notes).toEqual(data.notes);
    expect(restored.settings).toEqual(data.settings);
    expect(restored.deletedIds).toEqual(data.deletedIds);
  });

  it("rejects non-objects, wrong app and future versions", () => {
    expect(validateBackup("nope").ok).toBe(false);
    expect(validateBackup(null).ok).toBe(false);
    expect(validateBackup({ app: "other", version: 1, data: {} }).ok).toBe(false);
    expect(validateBackup({ app: "lifeos", version: 99, data: {} }).ok).toBe(false);
    expect(validateBackup({ app: "lifeos", version: 1 }).ok).toBe(false);
  });

  it("sanitises malformed collections instead of crashing", () => {
    const result = validateBackup({
      app: "lifeos",
      version: 1,
      data: {
        tasks: [task("ok", "Ok", "2026-01-01T00:00:00.000Z"), { title: "no id" }, 42],
        events: "not-a-list",
        settings: { theme: "purple", weekStartsOn: 7 },
        deletedIds: [{ id: "x", kind: "bogus", deletedAt: "2026-01-01T00:00:00.000Z" }],
      },
    });
    expect(result.ok).toBe(true);
    expect(result.data!.tasks.map((t) => t.id)).toEqual(["ok"]);
    expect(result.data!.events).toEqual([]);
    expect(result.data!.settings.theme).toBe("system");
    expect(result.data!.settings.weekStartsOn).toBe(1);
    expect(result.data!.deletedIds).toEqual([]);
    expect(result.warnings.length).toBeGreaterThan(0);
  });
});

describe("import merge (non-destructive, last-writer-wins)", () => {
  it("keeps local-only items, adds backup-only items, newer edit wins", () => {
    const current: LifeData = {
      ...emptyLifeData(),
      tasks: [
        task("shared", "Local newer", "2026-02-01T00:00:00.000Z"),
        task("local-only", "Mine", "2026-01-01T00:00:00.000Z"),
      ],
    };
    const incoming: LifeData = {
      ...emptyLifeData(),
      tasks: [
        task("shared", "Backup older", "2026-01-01T00:00:00.000Z"),
        task("backup-only", "Theirs", "2026-01-01T00:00:00.000Z"),
      ],
    };
    const merged = importBackup(current, incoming, "merge");
    const byId = Object.fromEntries(merged.tasks.map((t) => [t.id, t.title]));
    expect(byId).toEqual({
      shared: "Local newer",
      "local-only": "Mine",
      "backup-only": "Theirs",
    });
  });

  it("a newer tombstone in the backup deletes the local item", () => {
    const current: LifeData = {
      ...emptyLifeData(),
      tasks: [task("t1", "Delete me", "2026-01-01T00:00:00.000Z")],
    };
    const incoming: LifeData = {
      ...emptyLifeData(),
      deletedIds: [{ id: "t1", kind: "tasks", deletedAt: daysAgo(1) }],
    };
    expect(importBackup(current, incoming, "merge").tasks).toEqual([]);
  });

  it("an edit after the deletion survives the tombstone", () => {
    const current: LifeData = {
      ...emptyLifeData(),
      tasks: [task("t1", "Restored", "2026-03-01T00:00:00.000Z")],
    };
    const incoming: LifeData = {
      ...emptyLifeData(),
      deletedIds: [{ id: "t1", kind: "tasks", deletedAt: "2026-02-01T00:00:00.000Z" }],
    };
    expect(importBackup(current, incoming, "merge").tasks).toHaveLength(1);
  });

  it("settings follow whichever side changed them last", () => {
    const current: LifeData = {
      ...emptyLifeData(),
      settings: { ...emptyLifeData().settings, name: "Current" },
      settingsUpdatedAt: "2026-02-01T00:00:00.000Z",
    };
    const older: LifeData = {
      ...emptyLifeData(),
      settings: { ...emptyLifeData().settings, name: "Older backup" },
      settingsUpdatedAt: "2026-01-01T00:00:00.000Z",
    };
    expect(importBackup(current, older, "merge").settings.name).toBe("Current");

    const newer: LifeData = {
      ...older,
      settings: { ...older.settings, name: "Newer backup" },
      settingsUpdatedAt: "2026-03-01T00:00:00.000Z",
    };
    expect(importBackup(current, newer, "merge").settings.name).toBe("Newer backup");
  });
});
