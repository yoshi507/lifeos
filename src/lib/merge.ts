import type { Tombstone, TombstoneKind } from "@/types";

/**
 * Last-writer-wins merge helpers shared by backup import and Supabase sync.
 * Pure functions only — no storage, no network — so they are unit-testable.
 */

export interface Mergeable {
  id: string;
  createdAt?: string;
  updatedAt?: string;
}

/** Best available modification timestamp for an item (ms since epoch, 0 if none/invalid). */
export function timestampOf(item: Mergeable): number {
  for (const value of [item.updatedAt, item.createdAt]) {
    if (value) {
      const t = Date.parse(value);
      if (!Number.isNaN(t)) return t;
    }
  }
  return 0;
}

/**
 * Merge two collections by id, last-writer-wins on updatedAt/createdAt.
 * Ties keep the local copy (avoids churn when both sides are identical).
 * Result order: local order first (with winners substituted), then remote-only
 * items in remote order.
 */
export function mergeById<T extends Mergeable>(local: T[], remote: T[]): T[] {
  const remoteById = new Map(remote.map((item) => [item.id, item]));
  const seen = new Set<string>();
  const out: T[] = [];

  for (const item of local) {
    seen.add(item.id);
    const other = remoteById.get(item.id);
    out.push(other && timestampOf(other) > timestampOf(item) ? other : item);
  }
  for (const item of remote) {
    if (!seen.has(item.id)) out.push(item);
  }
  return out;
}

/** Union of two tombstone lists; for the same kind+id the later deletion wins. */
export function mergeTombstones(a: Tombstone[], b: Tombstone[]): Tombstone[] {
  const byKey = new Map<string, Tombstone>();
  for (const t of [...a, ...b]) {
    const key = `${t.kind}:${t.id}`;
    const existing = byKey.get(key);
    if (!existing || Date.parse(t.deletedAt) > Date.parse(existing.deletedAt)) {
      byKey.set(key, t);
    }
  }
  return [...byKey.values()];
}

/**
 * Drop items deleted after their last modification. An item edited after it
 * was deleted (e.g. restored on another device) survives.
 */
export function applyTombstones<T extends Mergeable>(
  items: T[],
  tombstones: Tombstone[],
  kind: TombstoneKind
): T[] {
  const deletedAt = new Map(
    tombstones.filter((t) => t.kind === kind).map((t) => [t.id, Date.parse(t.deletedAt)])
  );
  if (deletedAt.size === 0) return items;
  return items.filter((item) => {
    const deleted = deletedAt.get(item.id);
    return deleted === undefined || Number.isNaN(deleted) || timestampOf(item) > deleted;
  });
}

/** Merge + tombstone-filter one collection in one step. */
export function mergeCollection<T extends Mergeable>(
  local: T[],
  remote: T[],
  tombstones: Tombstone[],
  kind: TombstoneKind
): T[] {
  return applyTombstones(mergeById(local, remote), tombstones, kind);
}

/** Prune tombstones older than `maxAgeDays` so the list cannot grow forever. */
export function pruneTombstones(
  tombstones: Tombstone[],
  maxAgeDays = 180,
  nowMs = Date.now()
): Tombstone[] {
  const cutoff = nowMs - maxAgeDays * 24 * 60 * 60 * 1000;
  return tombstones.filter((t) => {
    const deleted = Date.parse(t.deletedAt);
    return Number.isNaN(deleted) || deleted >= cutoff;
  });
}
