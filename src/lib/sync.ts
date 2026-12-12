import { create } from "zustand";
import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  CalendarEvent,
  Goal,
  Habit,
  Note,
  Priority,
  Task,
} from "@/types";
import { supabase, isSupabaseConfigured } from "./supabase/client";
import {
  emptyLifeData,
  importBackup,
  type LifeData,
} from "./backup";
import { pruneTombstones } from "./merge";
import { useLifeStore } from "@/store/useLifeStore";

/**
 * Supabase sync.
 *
 * Tasks/events/notes/goals/habits sync to their existing tables (RLS:
 * users only ever see their own rows). Everything without a table — lists,
 * reminders, notifications, settings, chat, deletion tombstones, and the
 * task fields the tasks table has no columns for (listId/goalId, "urgent"
 * priority before the migration) — syncs as one JSON document in
 * `lifeos_state` (see supabase/migrations/20261212_lifeos_sync.sql).
 *
 * Conflicts resolve last-writer-wins per item on updatedAt. Local
 * localStorage state is always the offline fallback: if sync fails for any
 * reason (offline, missing env, migration not run yet) the app keeps working
 * locally and the status below says why.
 */

export type SyncState =
  | "not-configured"
  | "signed-out"
  | "idle"
  | "syncing"
  | "synced"
  | "offline"
  | "error";

export interface SyncStatus {
  state: SyncState;
  lastSyncedAt: string | null;
  message: string;
  /** False when the lifeos_state table is missing (migration not run). */
  extrasSynced: boolean | null;
}

interface SyncStatusStore extends SyncStatus {
  setStatus: (status: Partial<SyncStatus>) => void;
}

export const useSyncStatus = create<SyncStatusStore>()((set) => ({
  state: isSupabaseConfigured ? "signed-out" : "not-configured",
  lastSyncedAt:
    typeof window !== "undefined"
      ? window.localStorage.getItem("lifeos-last-synced-at")
      : null,
  message: isSupabaseConfigured
    ? "Sign in to sync."
    : "Cloud sync is not configured; data stays on this device.",
  extrasSynced: null,
  setStatus: (status) => set(status),
}));

function setStatus(status: Partial<SyncStatus>) {
  useSyncStatus.getState().setStatus(status);
  if (status.lastSyncedAt && typeof window !== "undefined") {
    window.localStorage.setItem("lifeos-last-synced-at", status.lastSyncedAt);
  }
}

/* ------------------------------------------------------------------ */
/* Row mapping (pure, unit-tested)                                     */
/* ------------------------------------------------------------------ */

export interface TaskExtras {
  listId?: string;
  goalId?: string;
  priority?: Priority;
}

export interface SyncExtras {
  version: 1;
  updatedAt: string;
  lists: LifeData["lists"];
  reminders: LifeData["reminders"];
  notifications: LifeData["notifications"];
  settings: LifeData["settings"];
  settingsUpdatedAt: string;
  chatMessages: LifeData["chatMessages"];
  deletedIds: LifeData["deletedIds"];
  taskExtras: Record<string, TaskExtras>;
  /** updatedAt for entities whose table may not have an updated_at column yet. */
  updatedAtById: Record<string, string>;
}

export function buildExtras(data: LifeData, updatedAt = new Date().toISOString()): SyncExtras {
  const taskExtras: Record<string, TaskExtras> = {};
  for (const task of data.tasks) {
    if (task.listId || task.goalId || task.priority === "urgent") {
      taskExtras[task.id] = {
        listId: task.listId,
        goalId: task.goalId,
        priority: task.priority,
      };
    }
  }
  const updatedAtById: Record<string, string> = {};
  for (const item of [...data.events, ...data.goals, ...data.habits]) {
    if (item.updatedAt) updatedAtById[item.id] = item.updatedAt;
  }
  return {
    version: 1,
    updatedAt,
    lists: data.lists,
    reminders: data.reminders,
    notifications: data.notifications,
    settings: data.settings,
    settingsUpdatedAt: data.settingsUpdatedAt,
    chatMessages: data.chatMessages.slice(-50),
    deletedIds: pruneTombstones(data.deletedIds),
    taskExtras,
    updatedAtById,
  };
}

type Row = Record<string, unknown>;

const str = (v: unknown): string | undefined =>
  typeof v === "string" && v.length > 0 ? v : undefined;
const strArray = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

export function taskToRow(task: Task, userId: string): Row {
  return {
    id: task.id,
    user_id: userId,
    title: task.title,
    description: task.description ?? null,
    status: task.status,
    // Pre-migration the check constraint rejects "urgent"; pushTable retries
    // those rows as "high" and the real value rides in taskExtras.
    priority: task.priority,
    due_date: task.dueDate ?? null,
    tags: task.tags ?? [],
    created_at: task.createdAt,
    updated_at: task.updatedAt,
  };
}

export function rowToTask(row: Row, extras?: TaskExtras): Task {
  const priority = extras?.priority ?? (str(row.priority) as Priority | undefined) ?? "medium";
  return {
    id: String(row.id),
    title: str(row.title) ?? "",
    description: str(row.description),
    status: (str(row.status) as Task["status"]) ?? "todo",
    priority,
    dueDate: str(row.due_date),
    createdAt: str(row.created_at) ?? new Date(0).toISOString(),
    updatedAt: str(row.updated_at) ?? str(row.created_at) ?? new Date(0).toISOString(),
    tags: strArray(row.tags),
    goalId: extras?.goalId,
    listId: extras?.listId,
  };
}

export function eventToRow(event: CalendarEvent, userId: string): Row {
  return {
    id: event.id,
    user_id: userId,
    title: event.title,
    description: event.description ?? null,
    start_at: event.start,
    end_at: event.end,
    all_day: event.allDay,
    color: event.color ?? null,
    created_at: event.createdAt ?? event.updatedAt ?? new Date().toISOString(),
  };
}

export function rowToEvent(row: Row, updatedAt?: string): CalendarEvent {
  return {
    id: String(row.id),
    title: str(row.title) ?? "",
    description: str(row.description),
    start: str(row.start_at) ?? new Date(0).toISOString(),
    end: str(row.end_at) ?? str(row.start_at) ?? new Date(0).toISOString(),
    allDay: row.all_day === true,
    color: str(row.color),
    createdAt: str(row.created_at),
    updatedAt: updatedAt ?? str(row.updated_at) ?? str(row.created_at),
  };
}

export function noteToRow(note: Note, userId: string): Row {
  return {
    id: note.id,
    user_id: userId,
    title: note.title,
    content: note.content ?? "",
    tags: note.tags ?? [],
    created_at: note.createdAt,
    updated_at: note.updatedAt,
  };
}

export function rowToNote(row: Row): Note {
  return {
    id: String(row.id),
    title: str(row.title) ?? "",
    content: typeof row.content === "string" ? row.content : "",
    tags: strArray(row.tags),
    createdAt: str(row.created_at) ?? new Date(0).toISOString(),
    updatedAt: str(row.updated_at) ?? str(row.created_at) ?? new Date(0).toISOString(),
  };
}

export function goalToRow(goal: Goal, userId: string): Row {
  return {
    id: goal.id,
    user_id: userId,
    title: goal.title,
    description: goal.description ?? null,
    progress: goal.progress ?? 0,
    status: goal.status ?? "active",
    target_date: goal.targetDate ?? null,
    created_at: goal.createdAt,
  };
}

export function rowToGoal(row: Row, updatedAt?: string): Goal {
  return {
    id: String(row.id),
    title: str(row.title) ?? "",
    description: str(row.description),
    progress: typeof row.progress === "number" ? row.progress : 0,
    targetDate: str(row.target_date),
    createdAt: str(row.created_at) ?? new Date(0).toISOString(),
    updatedAt: updatedAt ?? str(row.updated_at) ?? str(row.created_at),
    status: (str(row.status) as Goal["status"]) ?? "active",
  };
}

export function habitToRow(habit: Habit, userId: string): Row {
  return {
    id: habit.id,
    user_id: userId,
    title: habit.title,
    description: habit.description ?? null,
    frequency: habit.frequency ?? "daily",
    streak: habit.streak ?? 0,
    best_streak: habit.bestStreak ?? 0,
    completed_dates: habit.completedDates ?? [],
    color: habit.color ?? null,
    created_at: habit.createdAt,
  };
}

export function rowToHabit(row: Row, updatedAt?: string): Habit {
  return {
    id: String(row.id),
    title: str(row.title) ?? "",
    description: str(row.description),
    frequency: row.frequency === "weekly" ? "weekly" : "daily",
    streak: typeof row.streak === "number" ? row.streak : 0,
    bestStreak: typeof row.best_streak === "number" ? row.best_streak : 0,
    completedDates: strArray(row.completed_dates),
    color: str(row.color),
    createdAt: str(row.created_at) ?? new Date(0).toISOString(),
    updatedAt: updatedAt ?? str(row.updated_at) ?? str(row.created_at),
  };
}

export interface RemoteRows {
  tasks: Row[];
  events: Row[];
  notes: Row[];
  goals: Row[];
  habits: Row[];
}

/** Turn pulled rows + extras into a LifeData, then LWW-merge with local. */
export function mergeRemoteState(
  local: LifeData,
  rows: RemoteRows,
  extras: SyncExtras | null
): LifeData {
  const remote: LifeData = {
    ...emptyLifeData(),
    tasks: rows.tasks.map((row) => rowToTask(row, extras?.taskExtras[String(row.id)])),
    events: rows.events.map((row) => rowToEvent(row, extras?.updatedAtById[String(row.id)])),
    notes: rows.notes.map(rowToNote),
    goals: rows.goals.map((row) => rowToGoal(row, extras?.updatedAtById[String(row.id)])),
    habits: rows.habits.map((row) => rowToHabit(row, extras?.updatedAtById[String(row.id)])),
    lists: extras?.lists ?? [],
    reminders: extras?.reminders ?? [],
    notifications: extras?.notifications ?? [],
    settings: extras?.settings ?? emptyLifeData().settings,
    settingsUpdatedAt: extras?.settingsUpdatedAt ?? new Date(0).toISOString(),
    chatMessages: extras?.chatMessages ?? [],
    deletedIds: extras?.deletedIds ?? [],
  };
  return importBackup(local, remote, "merge");
}

/* ------------------------------------------------------------------ */
/* Sync orchestration                                                  */
/* ------------------------------------------------------------------ */

export interface SyncResult {
  ok: boolean;
  state: SyncState;
  message: string;
  pushedRows: number;
  failedRows: number;
  extrasSynced: boolean | null;
}

let syncInFlight: Promise<SyncResult> | null = null;
/** Set while applying merged remote state so the change doesn't echo back. */
let applyingRemoteState = false;
export function isApplyingRemoteState(): boolean {
  return applyingRemoteState;
}

function isMissingTableError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    /does not exist|schema cache/i.test(error.message ?? "")
  );
}

async function pushTable(
  client: SupabaseClient,
  table: string,
  rows: Row[]
): Promise<{ pushed: number; failed: number }> {
  if (rows.length === 0) return { pushed: 0, failed: 0 };
  const { error } = await client.from(table).upsert(rows);
  if (!error) return { pushed: rows.length, failed: 0 };

  // One bad row (e.g. "urgent" priority before the migration, or a
  // non-UUID id from a hand-edited backup) must not block the rest.
  let pushed = 0;
  let failed = 0;
  for (const row of rows) {
    const { error: rowError } = await client.from(table).upsert(row);
    if (!rowError) {
      pushed++;
    } else if (table === "tasks" && row.priority === "urgent") {
      const { error: retryError } = await client
        .from(table)
        .upsert({ ...row, priority: "high" });
      if (retryError) failed++;
      else pushed++;
    } else {
      failed++;
    }
  }
  return { pushed, failed };
}

async function doSync(): Promise<SyncResult> {
  if (!supabase || !isSupabaseConfigured) {
    const result: SyncResult = {
      ok: false,
      state: "not-configured",
      message: "Cloud sync is not configured; data stays on this device.",
      pushedRows: 0,
      failedRows: 0,
      extrasSynced: null,
    };
    setStatus({ state: result.state, message: result.message });
    return result;
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    const result: SyncResult = {
      ok: false,
      state: "signed-out",
      message: "Sign in to sync.",
      pushedRows: 0,
      failedRows: 0,
      extrasSynced: null,
    };
    setStatus({ state: result.state, message: result.message });
    return result;
  }

  setStatus({ state: "syncing", message: "Syncing…" });

  try {
    const tables = ["tasks", "events", "notes", "goals", "habits"] as const;
    const rows = {} as RemoteRows;
    for (const table of tables) {
      const { data, error } = await supabase.from(table).select("*").eq("user_id", user.id);
      if (error) throw error;
      rows[table] = (data ?? []) as Row[];
    }

    let extras: SyncExtras | null = null;
    let extrasSynced: boolean | null = true;
    const { data: extrasRow, error: extrasError } = await supabase
      .from("lifeos_state")
      .select("data")
      .eq("user_id", user.id)
      .maybeSingle();
    if (extrasError) {
      if (isMissingTableError(extrasError)) {
        extrasSynced = false;
      } else {
        throw extrasError;
      }
    } else if (extrasRow?.data) {
      extras = extrasRow.data as SyncExtras;
    }

    const local = useLifeStore.getState().getLifeData();
    const merged = mergeRemoteState(local, rows, extras);

    if (JSON.stringify(merged) !== JSON.stringify(local)) {
      applyingRemoteState = true;
      try {
        useLifeStore.getState().replaceData(merged);
      } finally {
        applyingRemoteState = false;
      }
    }

    let pushedRows = 0;
    let failedRows = 0;
    const pushes: Array<[string, Row[]]> = [
      ["tasks", merged.tasks.map((t) => taskToRow(t, user.id))],
      ["events", merged.events.map((e) => eventToRow(e, user.id))],
      ["notes", merged.notes.map((n) => noteToRow(n, user.id))],
      ["goals", merged.goals.map((g) => goalToRow(g, user.id))],
      ["habits", merged.habits.map((h) => habitToRow(h, user.id))],
    ];
    for (const [table, tableRows] of pushes) {
      const { pushed, failed } = await pushTable(supabase, table, tableRows);
      pushedRows += pushed;
      failedRows += failed;
    }

    // Apply deletions to the cloud tables.
    for (const table of tables) {
      const ids = merged.deletedIds.filter((t) => t.kind === table).map((t) => t.id);
      if (ids.length > 0) {
        await supabase.from(table).delete().eq("user_id", user.id).in("id", ids);
      }
    }

    if (extrasSynced) {
      const { error } = await supabase.from("lifeos_state").upsert({
        user_id: user.id,
        data: buildExtras(merged),
        updated_at: new Date().toISOString(),
      });
      if (error) {
        if (isMissingTableError(error)) extrasSynced = false;
        else throw error;
      }
    }

    const now = new Date().toISOString();
    const message =
      extrasSynced === false
        ? "Tasks/events/notes/goals/habits synced. Lists, reminders and settings need the one-time database migration (see README)."
        : failedRows > 0
          ? `Synced, but ${failedRows} item(s) could not be uploaded (kept safely on this device).`
          : "Synced.";
    setStatus({ state: "synced", lastSyncedAt: now, message, extrasSynced });
    return { ok: true, state: "synced", message, pushedRows, failedRows, extrasSynced };
  } catch (error) {
    const offline =
      typeof navigator !== "undefined" && !navigator.onLine
        ? true
        : error instanceof TypeError;
    const message = offline
      ? "Offline — changes are saved on this device and will sync when you reconnect."
      : `Sync failed (${error instanceof Error ? error.message : "unknown error"}). Data is safe on this device.`;
    setStatus({ state: offline ? "offline" : "error", message });
    return {
      ok: false,
      state: offline ? "offline" : "error",
      message,
      pushedRows: 0,
      failedRows: 0,
      extrasSynced: null,
    };
  }
}

/** Run a sync; concurrent calls share the in-flight run. Never throws. */
export function syncNow(): Promise<SyncResult> {
  if (!syncInFlight) {
    syncInFlight = doSync().finally(() => {
      syncInFlight = null;
    });
  }
  return syncInFlight;
}
