'use client';

/**
 * Stick-figure replay of a consented session recording (Sanchalan P6-T3).
 *
 * The ONLY dashboard surface that renders raw landmarks — the endpoint is
 * authz-gated server-side and payloads are never logged. Lazy: nothing is
 * fetched until the clinician clicks "View recording"; a 404 (no consented
 * recording) renders as a quiet unavailable note, not an error.
 */
import { useEffect, useMemo, useRef, useState } from 'react';

import { useAuth } from '@/components/auth-provider';
import { ApiError, api } from '@/lib/client';
import {
  POSE_BONES,
  isVisible,
  normalizeRepRanges,
  projectLandmark,
  recordingAspect,
  repIndexAtFrame,
} from '@/lib/replay';
import type { RecordingFrame, SessionRecordingOut } from '@/lib/types';

type State =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'unavailable' }
  | { status: 'error'; message: string }
  | { status: 'ready'; recording: SessionRecordingOut };

const BONE_COLOR = '#94a3b8';
const JOINT_COLOR = '#0d9488';
const REP_BONE_COLOR = '#0d9488';

function SkeletonFigure({
  frame,
  aspect,
  inRep,
}: {
  frame: RecordingFrame;
  aspect: number;
  inRep: boolean;
}) {
  const landmarks = frame.landmarks;
  const point = (i: number) => projectLandmark(landmarks[i], aspect);
  const shown = (i: number) => i < landmarks.length && isVisible(landmarks[i]);
  const stroke = inRep ? REP_BONE_COLOR : BONE_COLOR;
  return (
    <>
      {POSE_BONES.map(([a, b], i) =>
        shown(a) && shown(b) ? (
          <line
            key={`b${i}`}
            x1={point(a).x}
            y1={point(a).y}
            x2={point(b).x}
            y2={point(b).y}
            stroke={stroke}
            strokeWidth={0.012}
            strokeLinecap="round"
          />
        ) : null,
      )}
      {landmarks.map((landmark, i) =>
        isVisible(landmark) ? (
          <circle
            key={`j${i}`}
            data-testid={`replay-joint-${i}`}
            cx={point(i).x}
            cy={point(i).y}
            r={0.012}
            fill={JOINT_COLOR}
          />
        ) : null,
      )}
    </>
  );
}

function Player({ recording }: { recording: SessionRecordingOut }) {
  const frames = recording.payload.frames;
  const fps = recording.fps > 0 ? recording.fps : recording.payload.fps || 15;
  const aspect = useMemo(() => recordingAspect(frames), [frames]);
  const repRanges = useMemo(() => normalizeRepRanges(recording.rep_ranges), [recording]);

  const [frameIndex, setFrameIndex] = useState(0);
  const [playing, setPlaying] = useState(false);

  // Advance one frame per tick; stop at the last frame.
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      setFrameIndex((i) => {
        if (i >= frames.length - 1) {
          setPlaying(false);
          return i;
        }
        return i + 1;
      });
    }, 1000 / fps);
    return () => clearInterval(id);
  }, [playing, fps, frames.length]);

  const frame = frames[Math.min(frameIndex, frames.length - 1)];
  const rep = repIndexAtFrame(repRanges, frameIndex);
  const pad = 0.06;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2 text-xs text-slate-500">
        <span className="tabular-nums">
          frame {frameIndex + 1}/{frames.length}
          {frame ? ` · ${(frame.timestampMs / 1000).toFixed(1)}s` : ''}
        </span>
        {rep !== null ? (
          <span className="rounded-full bg-teal-100 px-2 py-0.5 text-[11px] font-medium text-teal-800">
            rep {rep + 1}
          </span>
        ) : null}
        {recording.truncated ? (
          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">
            truncated recording
          </span>
        ) : null}
      </div>
      <svg
        data-testid="replay-canvas"
        viewBox={`${-pad * aspect} ${-pad} ${aspect * (1 + 2 * pad)} ${1 + 2 * pad}`}
        className="h-64 w-full rounded-md bg-slate-900"
        role="img"
        aria-label="Recorded movement replay"
      >
        {frame ? <SkeletonFigure frame={frame} aspect={aspect} inRep={rep !== null} /> : null}
      </svg>
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => {
            // Restart from the top when replaying a finished recording.
            if (!playing && frameIndex >= frames.length - 1) setFrameIndex(0);
            setPlaying((p) => !p);
          }}
          className="rounded-md border border-teal-600 px-3 py-1 text-xs font-medium text-teal-700 transition-colors hover:bg-teal-50"
        >
          {playing ? 'Pause' : 'Play'}
        </button>
        <input
          type="range"
          aria-label="Scrub recording"
          min={0}
          max={Math.max(0, frames.length - 1)}
          value={frameIndex}
          onChange={(e) => {
            setPlaying(false);
            setFrameIndex(Number(e.target.value));
          }}
          className="h-1.5 flex-1 accent-teal-600"
        />
      </div>
    </div>
  );
}

export function RecordingReplay({ sessionId }: { sessionId: string }) {
  const { accessToken } = useAuth();
  const [state, setState] = useState<State>({ status: 'idle' });
  const started = useRef(false);

  function load() {
    if (!accessToken || started.current) return;
    started.current = true;
    setState({ status: 'loading' });
    api
      .getSessionRecording(accessToken, sessionId)
      .then((recording) => {
        if (recording.payload.frames.length === 0) {
          setState({ status: 'unavailable' });
        } else {
          setState({ status: 'ready', recording });
        }
      })
      .catch((err: unknown) => {
        if (err instanceof ApiError && (err.status === 404 || err.status === 403)) {
          // 404: no recording; 403: not permitted (e.g. caregiver role).
          setState({ status: 'unavailable' });
        } else {
          setState({
            status: 'error',
            message: err instanceof ApiError ? err.message : 'Failed to load recording',
          });
        }
      });
  }

  if (state.status === 'idle') {
    return (
      <button
        type="button"
        onClick={load}
        className="rounded-md border border-teal-600 px-3 py-1.5 text-xs font-medium text-teal-700 transition-colors hover:bg-teal-50"
      >
        View recording
      </button>
    );
  }
  if (state.status === 'loading') {
    return <p className="text-xs text-slate-500">Loading recording…</p>;
  }
  if (state.status === 'unavailable') {
    return (
      <p className="text-xs text-slate-400">
        No recording available — replay requires the patient&apos;s recording-upload consent.
      </p>
    );
  }
  if (state.status === 'error') {
    return (
      <p role="alert" className="text-xs text-red-700">
        {state.message}
      </p>
    );
  }
  return <Player recording={state.recording} />;
}
