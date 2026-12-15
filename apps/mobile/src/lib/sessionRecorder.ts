/**
 * Session landmark recording — Sanchalan P3-T5.
 *
 * Captures the raw {@link PoseFrame} sequence of a live exercise session so
 * a clinician can later replay it as a stick figure (P6-T3). Recording is
 * local-only: `stop()` hands back a landmark-fixture-shaped payload and
 * {@link saveSessionRecording} writes it under
 * `<documents>/session-recordings/<sessionId>.json`, where `sessionId` is
 * the session upload's `client_request_id` so the upload path can find the
 * file later.
 *
 * Consent: every payload carries `uploadable` — stamped from the
 * recording-upload consent flag at `stop()` time. The file is always kept
 * (local replay needs it); `uploadable: false` means it must never leave
 * the device. Never default-enable — see AGENTS.md privacy rules.
 *
 * Memory bound: frames are decimated to ≤ {@link RECORDING_MAX_FPS} fps on
 * append (matches MediaPipeLiveSource's ~15 fps cadence, so this is usually
 * a no-op) and hard-capped at {@link RECORDING_MAX_FRAMES}; past the cap the
 * recording is marked `truncated`. Appending is O(1) — serialization happens
 * once, lazily, in `stop()`.
 */
import { Directory, File, Paths } from 'expo-file-system';
import type { PoseFrame } from '@physiomirror/exercise-engine';

import type { LandmarkFixture } from '../pose/fixtureTypes';

/** Effective capture rate ceiling — same cadence as MediaPipeLiveSource. */
export const RECORDING_MAX_FPS = 15;

/** Hard frame cap: ~12 minutes at 15 fps — beyond any prescribed dose. */
export const RECORDING_MAX_FRAMES = 15 * 60 * 12;

/** Directory (under Paths.document) that holds session recordings. */
export const RECORDING_DIR_NAME = 'session-recordings';

export interface RecordingMeta {
  /** Exercise definition id, e.g. 'straight_leg_raise'. */
  exerciseId: string;
  /**
   * Local session identity — reuse the session upload's
   * `client_request_id` so a later upload pass can correlate the file with
   * the server-side session row.
   */
  sessionId: string;
}

/** Frame-index range covering one completed rep (inclusive both ends). */
export interface RepRange {
  repIndex: number;
  startIndex: number;
  endIndex: number;
}

/**
 * On-disk payload: the landmark-fixture shape (fixtures/README.md) with
 * `scenario: 'recorded'`, plus recording metadata a replay/upload pass
 * needs. `expected` stays empty — a recording asserts nothing about reps.
 */
export interface RecordedSession extends Omit<LandmarkFixture, 'scenario'> {
  scenario: 'recorded';
  sessionId: string;
  /** Wall-clock ms when `start()` ran. */
  recordedAtMs: number;
  /** True only when recording-upload consent was granted at stop() time. */
  uploadable: boolean;
  /** True when {@link RECORDING_MAX_FRAMES} was hit and frames were dropped. */
  truncated: boolean;
  /** Per-rep frame-index ranges — a quality pass slices worst-N reps. */
  repRanges: RepRange[];
}

/**
 * Append-only frame buffer with fps decimation, a hard frame cap and
 * rep-range tracking. Pure logic — no React Native imports — so jest can
 * drive it directly.
 */
export class SessionRecorder {
  private readonly minIntervalMs: number;
  private readonly maxFrames: number;
  private meta: RecordingMeta | null = null;
  private startedAtMs = 0;
  private frames: PoseFrame[] = [];
  private repRanges: RepRange[] = [];
  /** Index of the first frame not yet covered by a rep range. */
  private repStartIndex = 0;
  private lastKeptAtMs: number | null = null;
  private truncated = false;

  constructor(options: { maxFps?: number; maxFrames?: number } = {}) {
    this.minIntervalMs = 1000 / (options.maxFps ?? RECORDING_MAX_FPS);
    this.maxFrames = options.maxFrames ?? RECORDING_MAX_FRAMES;
  }

  /** Frames kept so far (post-decimation). */
  get frameCount(): number {
    return this.frames.length;
  }

  /** (Re)start the buffer; clears any previous recording. */
  start(meta: RecordingMeta, nowMs: number = Date.now()): void {
    this.meta = meta;
    this.startedAtMs = nowMs;
    this.frames = [];
    this.repRanges = [];
    this.repStartIndex = 0;
    this.lastKeptAtMs = null;
    this.truncated = false;
  }

  /**
   * O(1) append. Frames closer than `1000/maxFps` ms to the last kept frame
   * are dropped; past `maxFrames` the recording truncates (the flag lands
   * in the payload so replay knows the tail is missing).
   */
  recordFrame(frame: PoseFrame): void {
    if (!this.meta || this.truncated) return;
    if (this.lastKeptAtMs !== null && frame.timestampMs - this.lastKeptAtMs < this.minIntervalMs) {
      return;
    }
    if (this.frames.length >= this.maxFrames) {
      this.truncated = true;
      return;
    }
    this.frames.push(frame);
    this.lastKeptAtMs = frame.timestampMs;
  }

  /**
   * Record that rep `repIndex` completed at the current end of the buffer.
   * Call once per rep-count increment; reps with no kept frames (e.g. fully
   * decimated away) contribute no range — their frames fold into the next
   * range instead.
   */
  markRepCompleted(repIndex: number): void {
    if (!this.meta) return;
    const endIndex = this.frames.length - 1;
    if (endIndex < this.repStartIndex) return;
    this.repRanges.push({ repIndex, startIndex: this.repStartIndex, endIndex });
    this.repStartIndex = this.frames.length;
  }

  /**
   * Finish recording and build the serializable payload. Returns null when
   * nothing was captured (or `start()` never ran). `uploadConsented` stamps
   * the `uploadable` flag — pass the recording-upload consent check result;
   * defaults to false so a missing check can never mark a file uploadable.
   */
  stop(options: { uploadConsented?: boolean } = {}): RecordedSession | null {
    const meta = this.meta;
    const frames = this.frames;
    if (!meta || frames.length === 0) return null;
    const first = frames[0].timestampMs;
    const last = frames[frames.length - 1].timestampMs;
    const spanSec = Math.max(0, last - first) / 1000;
    const recording: RecordedSession = {
      exerciseId: meta.exerciseId,
      scenario: 'recorded',
      fps: spanSec > 0 ? Math.round(frames.length / spanSec) : 0,
      expected: {},
      sessionId: meta.sessionId,
      recordedAtMs: this.startedAtMs,
      uploadable: options.uploadConsented === true,
      truncated: this.truncated,
      repRanges: [...this.repRanges],
      frames: [...frames],
    };
    this.meta = null;
    this.frames = [];
    this.repRanges = [];
    return recording;
  }
}

// --- on-disk storage (expo-file-system) --------------------------------------

/** Filename for one recording — sessionId is a `crid_*` (already safe). */
export function recordingFileName(sessionId: string): string {
  return `${sessionId.replace(/[^A-Za-z0-9_-]/g, '_')}.json`;
}

/** Inverse of {@link recordingFileName} for real `crid_*` ids (which need
 * no sanitization) — strips the `.json` suffix. */
export function sessionIdFromRecordingFileName(name: string): string {
  return name.endsWith('.json') ? name.slice(0, -'.json'.length) : name;
}

function recordingsDir(): Directory {
  return new Directory(Paths.document, RECORDING_DIR_NAME);
}

/** File handle for one session's recording — may not exist on disk. */
export function sessionRecordingFile(sessionId: string): File {
  return new File(recordingsDir(), recordingFileName(sessionId));
}

/** Serialize + write one recording; returns the written File. */
export function saveSessionRecording(recording: RecordedSession): File {
  const dir = recordingsDir();
  dir.create({ intermediates: true, idempotent: true });
  const file = new File(dir, recordingFileName(recording.sessionId));
  file.create({ overwrite: true, intermediates: true });
  file.write(JSON.stringify(recording));
  return file;
}

export interface RecordingFileInfo {
  name: string;
  uri: string;
  /** Bytes on disk. */
  size: number;
  modifiedAtMs: number | null;
}

/** All saved session recordings, newest first. */
export function listSessionRecordings(): RecordingFileInfo[] {
  const dir = recordingsDir();
  if (!dir.exists) return [];
  return dir
    .list()
    .filter((entry): entry is File => entry instanceof File && entry.name.endsWith('.json'))
    .map((file) => ({
      name: file.name,
      uri: file.uri,
      size: file.size,
      modifiedAtMs: file.modificationTime,
    }))
    .sort((a, b) => (b.modifiedAtMs ?? 0) - (a.modifiedAtMs ?? 0));
}
