"use client";

export interface SightMarkEntry {
  distanceM: number;
  mark: string;
  note?: string;
  updatedAt: number;
}

const STORAGE_PREFIX = "archery101010_sight_marks_v1_";

function getStorageKey(userUid: string, bowId?: string): string {
  const safeUid = (userUid || "guest").trim() || "guest";
  const safeBow = (bowId || "default").trim() || "default";
  return `${STORAGE_PREFIX}${safeUid}_${safeBow}`;
}

export function loadSightMarks(userUid: string, bowId?: string): SightMarkEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(getStorageKey(userUid, bowId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is SightMarkEntry =>
          item &&
          typeof item === "object" &&
          typeof item.distanceM === "number" &&
          Number.isFinite(item.distanceM) &&
          item.distanceM > 0 &&
          typeof item.mark === "string" &&
          item.mark.trim().length > 0
      )
      .sort((a, b) => a.distanceM - b.distanceM);
  } catch {
    return [];
  }
}

export function saveSightMark(
  userUid: string,
  distanceM: number,
  mark: string,
  bowId?: string,
  note?: string
): SightMarkEntry[] {
  const cleanMark = String(mark ?? "").trim();
  const cleanDist = Math.round(Number(distanceM));
  if (!cleanMark || !Number.isFinite(cleanDist) || cleanDist <= 0) {
    return loadSightMarks(userUid, bowId);
  }
  const current = loadSightMarks(userUid, bowId);
  const nextEntry: SightMarkEntry = {
    distanceM: cleanDist,
    mark: cleanMark,
    ...(note && note.trim() ? { note: note.trim() } : {}),
    updatedAt: Date.now()
  };
  const next = [...current.filter((e) => e.distanceM !== cleanDist), nextEntry].sort(
    (a, b) => a.distanceM - b.distanceM
  );
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(getStorageKey(userUid, bowId), JSON.stringify(next));
    } catch {}
  }
  return next;
}

export function deleteSightMark(
  userUid: string,
  distanceM: number,
  bowId?: string
): SightMarkEntry[] {
  const cleanDist = Math.round(Number(distanceM));
  const next = loadSightMarks(userUid, bowId).filter((e) => e.distanceM !== cleanDist);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(getStorageKey(userUid, bowId), JSON.stringify(next));
    } catch {}
  }
  return next;
}

export function mergeSightMarksFromSessions(
  userUid: string,
  sessions: Array<{
    distance?: number;
    sightMark?: string | number;
    timestamp?: number;
  }>,
  bowId?: string
): SightMarkEntry[] {
  const map = new Map<number, SightMarkEntry>();
  for (const existing of loadSightMarks(userUid, bowId)) {
    map.set(existing.distanceM, existing);
  }
  for (const s of sessions) {
    const dist = Math.round(Number(s?.distance));
    const rawMark = s?.sightMark !== undefined && s?.sightMark !== null ? String(s.sightMark).trim() : "";
    if (!Number.isFinite(dist) || dist <= 0 || !rawMark) continue;
    const ts = typeof s.timestamp === "number" ? s.timestamp : 0;
    const prev = map.get(dist);
    if (!prev || ts > prev.updatedAt) {
      map.set(dist, {
        distanceM: dist,
        mark: rawMark,
        ...(prev?.note ? { note: prev.note } : {}),
        updatedAt: ts || Date.now()
      });
    }
  }
  return Array.from(map.values()).sort((a, b) => a.distanceM - b.distanceM);
}
