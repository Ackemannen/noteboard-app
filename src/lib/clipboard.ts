import type { Point } from "@/lib/board-geometry";
import type { Connection } from "@/lib/connections";
import { sortByZ, type Note } from "@/lib/notes";

/**
 * Notes copied with Ctrl+C. Kept in localStorage so they can be pasted into
 * another board or tab; the system clipboard gets a plain-text version.
 */
export interface NoteClipboard {
  text: string;
  notes: Note[];
  /** Threads/arrows between the copied notes. */
  connections: Connection[];
}

const KEY = "collaboard:clipboard";
const normalize = (text: string) => text.replace(/\r\n/g, "\n").trim();

/** Plain-text version for other apps: each note's title and text. */
export function notesAsText(notes: Note[]) {
  return sortByZ(notes)
    .map((note) => [note.title, note.content].filter(Boolean).join("\n"))
    .join("\n\n");
}

export function writeNoteClipboard(clip: NoteClipboard) {
  try {
    localStorage.setItem(KEY, JSON.stringify(clip));
  } catch {}
}

/**
 * The copied notes, but only if the system clipboard still holds what we put
 * there (if the user copied something else since, pasting is theirs again).
 */
export function readNoteClipboard(systemText: string): NoteClipboard | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const clip = JSON.parse(raw) as NoteClipboard;
    return clip.notes?.length && normalize(clip.text) === normalize(systemText) ? clip : null;
  } catch {
    return null;
  }
}

/**
 * Copies of `notes`, and of the connections between them, with new ids,
 * moved by `offset` and stacked above `topZ` in their original order.
 */
export function cloneGroup(notes: Note[], connections: Connection[], offset: Point, topZ: number) {
  const newIds = new Map(notes.map((note) => [note.id, crypto.randomUUID()]));
  return {
    notes: sortByZ(notes).map((note, i) => ({
      ...note,
      id: newIds.get(note.id)!,
      x: note.x + offset.x,
      y: note.y + offset.y,
      z: topZ + 1 + i,
    })),
    connections: connections
      .filter((c) => newIds.has(c.fromId) && newIds.has(c.toId))
      .map((c) => ({
        ...c,
        id: crypto.randomUUID(),
        fromId: newIds.get(c.fromId)!,
        toId: newIds.get(c.toId)!,
      })),
  };
}
