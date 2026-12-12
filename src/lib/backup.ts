import type {
  CalendarEvent,
  ChatMessage,
  Goal,
  Habit,
  Note,
  NotificationItem,
  Reminder,
  Task,
  TaskList,
  Tombstone,
  UserSettings,
} from "@/types";
import { mergeCollection, mergeTombstones, pruneTombstones } from "./merge";

/**
 * Backup export/import. A backup is a single JSON file containing every
 * locally-stored collection. Import validates and sanitises the file before
 * anything touches the store, and merge mode is non-destructive:
 * last-writer-wins per item, nothing local is removed except items a newer
 * tombstone in the backup says were deleted.
 */

export const BACKUP_APP = "lifeos";
export const BACKUP_VERSION = 1;
/** Refuse absurd files before parsing them into the store. */
export const MAX_BACKUP_BYTES = 10 * 1024 * 1024;
const MAX_ITEMS_PER_COLLECTION = 10_000;

export interface LifeData {
  tasks: Task[];
  events: CalendarEvent[];
  notes: Note[];
  goals: Goal[];
  habits: Habit[];
  lists: TaskList[];
  reminders: Reminder[];
  notifications: NotificationItem[];
  settings: UserSettings;
  settingsUpdatedAt: string;
  chatMessages: ChatMessage[];
  deletedIds: Tombstone[];
}

export interface LifeBackup {
  app: typeof BACKUP_APP;
  version: number;
  exportedAt: string;
  data: LifeData;
}

export const DEFAULT_SETTINGS: UserSettings = {
  name: "",
  email: "",
  theme: "system",
  weekStartsOn: 1,
  aiEnabled: true,
  onboardingComplete: false,
};

export function emptyLifeData(): LifeData {
  return {
    tasks: [],
    events: [],
    notes: [],
    goals: [],
    habits: [],
    lists: [],
    reminders: [],
    notifications: [],
    settings: { ...DEFAULT_SETTINGS },
    settingsUpdatedAt: new Date(0).toISOString(),
    chatMessages: [],
    deletedIds: [],
  };
}

export function createBackup(data: LifeData, exportedAt = new Date().toISOString()): LifeBackup {
  return {
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    exportedAt,
    data: {
      tasks: data.tasks,
      events: data.events,
      notes: data.notes,
      goals: data.goals,
      habits: data.habits,
      lists: data.lists,
      reminders: data.reminders,
      notifications: data.notifications,
      settings: data.settings,
      settingsUpdatedAt: data.settingsUpdatedAt,
      chatMessages: data.chatMessages.slice(-50),
      deletedIds: pruneTombstones(data.deletedIds),
    },
  };
}

export function backupFilename(exportedAt = new Date()): string {
  return `lifeos-backup-${exportedAt.toISOString().slice(0, 10)}.json`;
}

export interface ValidationResult {
  ok: boolean;
  data?: LifeData;
  exportedAt?: string;
  errors: string[];
  warnings: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sanitiseCollection<T extends { id: string }>(
  value: unknown,
  name: string,
  warnings: string[]
): T[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    warnings.push(`"${name}" was not a list and was skipped.`);
    return [];
  }
  const items = value.filter((item): item is T => {
    return isRecord(item) && typeof item.id === "string" && item.id.length > 0;
  });
  const dropped = value.length - items.length;
  if (dropped > 0) {
    warnings.push(`${dropped} item(s) in "${name}" had no valid id and were skipped.`);
  }
  if (items.length > MAX_ITEMS_PER_COLLECTION) {
    warnings.push(
      `"${name}" had more than ${MAX_ITEMS_PER_COLLECTION} items; only the first ${MAX_ITEMS_PER_COLLECTION} were imported.`
    );
    return items.slice(0, MAX_ITEMS_PER_COLLECTION);
  }
  return items;
}

function sanitiseSettings(value: unknown): UserSettings {
  if (!isRecord(value)) return { ...DEFAULT_SETTINGS };
  const theme = value.theme;
  return {
    name: typeof value.name === "string" ? value.name : "",
    email: typeof value.email === "string" ? value.email : "",
    theme: theme === "light" || theme === "dark" || theme === "system" ? theme : "system",
    weekStartsOn: value.weekStartsOn === 0 ? 0 : 1,
    aiEnabled: value.aiEnabled !== false,
    onboardingComplete: value.onboardingComplete === true,
    notificationsEnabled:
      typeof value.notificationsEnabled === "boolean" ? value.notificationsEnabled : undefined,
  };
}

const TOMBSTONE_KINDS = new Set([
  "tasks",
  "events",
  "notes",
  "goals",
  "habits",
  "lists",
  "reminders",
]);

function sanitiseTombstones(value: unknown): Tombstone[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (t): t is Tombstone =>
      isRecord(t) &&
      typeof t.id === "string" &&
      typeof t.kind === "string" &&
      TOMBSTONE_KINDS.has(t.kind) &&
      typeof t.deletedAt === "string" &&
      !Number.isNaN(Date.parse(t.deletedAt))
  );
}

/**
 * Validate an unknown parsed JSON value as a LifeOS backup. Accepts the
 * wrapped format produced by createBackup; also accepts a bare LifeData
 * object (handy for hand-edited files) with a warning.
 */
export function validateBackup(input: unknown): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!isRecord(input)) {
    return { ok: false, errors: ["Backup file is not a JSON object."], warnings };
  }

  let rawData: unknown = input;
  let exportedAt: string | undefined;

  if ("data" in input || "app" in input || "version" in input) {
    if (input.app !== undefined && input.app !== BACKUP_APP) {
      errors.push(`This backup is for "${String(input.app)}", not LifeOS.`);
    }
    if (typeof input.version === "number" && input.version > BACKUP_VERSION) {
      errors.push(
        `Backup version ${input.version} is newer than this app understands (${BACKUP_VERSION}). Update LifeOS first.`
      );
    }
    if (typeof input.exportedAt === "string") exportedAt = input.exportedAt;
    rawData = input.data;
    if (!isRecord(rawData)) {
      errors.push('Backup has no "data" object.');
    }
  } else {
    warnings.push("File had no LifeOS backup header; treating it as raw LifeOS data.");
  }

  if (errors.length > 0 || !isRecord(rawData)) {
    return { ok: false, errors, warnings };
  }

  const data: LifeData = {
    tasks: sanitiseCollection<Task>(rawData.tasks, "tasks", warnings),
    events: sanitiseCollection<CalendarEvent>(rawData.events, "events", warnings),
    notes: sanitiseCollection<Note>(rawData.notes, "notes", warnings),
    goals: sanitiseCollection<Goal>(rawData.goals, "goals", warnings),
    habits: sanitiseCollection<Habit>(rawData.habits, "habits", warnings),
    lists: sanitiseCollection<TaskList>(rawData.lists, "lists", warnings),
    reminders: sanitiseCollection<Reminder>(rawData.reminders, "reminders", warnings),
    notifications: sanitiseCollection<NotificationItem>(
      rawData.notifications,
      "notifications",
      warnings
    ),
    settings: sanitiseSettings(rawData.settings),
    settingsUpdatedAt:
      typeof rawData.settingsUpdatedAt === "string" &&
      !Number.isNaN(Date.parse(rawData.settingsUpdatedAt))
        ? rawData.settingsUpdatedAt
        : new Date(0).toISOString(),
    chatMessages: sanitiseCollection<ChatMessage>(rawData.chatMessages, "chatMessages", warnings),
    deletedIds: sanitiseTombstones(rawData.deletedIds),
  };

  return { ok: true, data, exportedAt, errors, warnings };
}

export type ImportMode = "merge" | "replace";

/**
 * Combine imported data with current data.
 * - merge: last-writer-wins per item; local-only items are kept; settings
 *   follow whichever side changed them most recently.
 * - replace: imported data wins wholesale (caller confirms first).
 */
export function importBackup(current: LifeData, incoming: LifeData, mode: ImportMode): LifeData {
  if (mode === "replace") {
    return { ...incoming, deletedIds: pruneTombstones(incoming.deletedIds) };
  }

  const tombstones = pruneTombstones(mergeTombstones(current.deletedIds, incoming.deletedIds));
  const settingsFromIncoming =
    Date.parse(incoming.settingsUpdatedAt) > Date.parse(current.settingsUpdatedAt);

  return {
    tasks: mergeCollection(current.tasks, incoming.tasks, tombstones, "tasks"),
    events: mergeCollection(current.events, incoming.events, tombstones, "events"),
    notes: mergeCollection(current.notes, incoming.notes, tombstones, "notes"),
    goals: mergeCollection(current.goals, incoming.goals, tombstones, "goals"),
    habits: mergeCollection(current.habits, incoming.habits, tombstones, "habits"),
    lists: mergeCollection(current.lists, incoming.lists, tombstones, "lists"),
    reminders: mergeCollection(current.reminders, incoming.reminders, tombstones, "reminders"),
    notifications: mergeCollection(
      current.notifications,
      incoming.notifications,
      [],
      "tasks" // notifications have no tombstones; kind is unused with an empty list
    ),
    settings: settingsFromIncoming ? incoming.settings : current.settings,
    settingsUpdatedAt: settingsFromIncoming
      ? incoming.settingsUpdatedAt
      : current.settingsUpdatedAt,
    chatMessages: mergeCollection(current.chatMessages, incoming.chatMessages, [], "tasks")
      .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp))
      .slice(-50),
    deletedIds: tombstones,
  };
}

export function countData(data: LifeData): Record<string, number> {
  return {
    tasks: data.tasks.length,
    events: data.events.length,
    notes: data.notes.length,
    goals: data.goals.length,
    habits: data.habits.length,
    lists: data.lists.length,
    reminders: data.reminders.length,
    notifications: data.notifications.length,
  };
}
