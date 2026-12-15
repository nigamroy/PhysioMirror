import { describe, expect, it } from 'vitest';
import { assessCameraPosition, PositioningMonitor } from '../src/positioning.js';
import { makeLandmark, makePoseFrame } from '../src/fixtures/index.js';
import type { CorrectedFrame } from '../src/geometry/frame.js';
import { BLAZEPOSE } from '../src/types.js';
import type { ExerciseDefinition } from '../src/types.js';
import { angleFrame, corrected, correctedLandmark, EXT_DEF, FRAME_MS } from './helpers.js';

const FRONT_DEF: ExerciseDefinition = { ...EXT_DEF, id: 'test-front', cameraView: 'front' };

/** A good side-view frame: required landmarks mid-frame, shoulders overlapping in x. */
function goodFrame(ts: number): CorrectedFrame {
  return corrected(
    makePoseFrame(ts, {
      [BLAZEPOSE.LEFT_HIP]: makeLandmark(0.45, 0.55, 0, 0.95),
      [BLAZEPOSE.LEFT_KNEE]: makeLandmark(0.7, 0.56, 0, 0.95),
      [BLAZEPOSE.LEFT_ANKLE]: makeLandmark(0.72, 0.75, 0, 0.95),
      [BLAZEPOSE.LEFT_SHOULDER]: makeLandmark(0.44, 0.28, 0, 0.95),
      [BLAZEPOSE.RIGHT_SHOULDER]: makeLandmark(0.46, 0.28, 0, 0.95),
    }),
  );
}

/** Good frame with every landmark nudged by `dx`/`dy` (simulated movement). */
function shiftedFrame(ts: number, dx: number, dy: number): CorrectedFrame {
  const base = goodFrame(ts);
  for (const i of EXT_DEF.requiredLandmarks) {
    const l = base.landmarks[i];
    base.landmarks[i] = { ...l, x: l.x + dx, y: l.y + dy };
  }
  return base;
}

describe('assessCameraPosition', () => {
  it('reports ready on a well-framed side-view frame', () => {
    const out = assessCameraPosition(goodFrame(0), EXT_DEF);
    expect(out.ready).toBe(true);
    expect(out.issues).toEqual([]);
    expect(out.instructionKey).toBeUndefined();
  });

  it('reports show_full_body when required landmarks are missing', () => {
    const frame = goodFrame(0);
    frame.landmarks[BLAZEPOSE.LEFT_KNEE] = correctedLandmark(0.7, 0.56, 0, 0.3);
    const out = assessCameraPosition(frame, EXT_DEF);
    expect(out.ready).toBe(false);
    expect(out.instructionKey).toBe('positioning.show_full_body');
    expect(out.missingLandmarks).toEqual([BLAZEPOSE.LEFT_KNEE]);
    expect(out.issues).toContain('body_out_of_frame');
  });

  it('reports move_back when a required landmark hugs the frame edge', () => {
    const frame = goodFrame(0);
    frame.landmarks[BLAZEPOSE.LEFT_ANKLE] = correctedLandmark(0.98, 0.75, 0, 0.95);
    const out = assessCameraPosition(frame, EXT_DEF);
    expect(out.ready).toBe(false);
    expect(out.instructionKey).toBe('positioning.move_back');
    expect(out.issues).toContain('too_close');
  });

  it('reports step_closer when the body span is tiny', () => {
    const frame = corrected(
      makePoseFrame(0, {
        [BLAZEPOSE.LEFT_HIP]: makeLandmark(0.5, 0.5, 0, 0.95),
        [BLAZEPOSE.LEFT_KNEE]: makeLandmark(0.5, 0.55, 0, 0.95),
        [BLAZEPOSE.LEFT_ANKLE]: makeLandmark(0.5, 0.6, 0, 0.95),
        [BLAZEPOSE.LEFT_SHOULDER]: makeLandmark(0.44, 0.28, 0, 0.95),
        [BLAZEPOSE.RIGHT_SHOULDER]: makeLandmark(0.46, 0.28, 0, 0.95),
      }),
    );
    const out = assessCameraPosition(frame, EXT_DEF);
    expect(out.ready).toBe(false);
    expect(out.instructionKey).toBe('positioning.step_closer');
    expect(out.issues).toContain('too_far');
  });

  it('reports turn_sideways when a side-view exercise sees a front-facing torso', () => {
    const frame = goodFrame(0);
    frame.landmarks[BLAZEPOSE.LEFT_SHOULDER] = correctedLandmark(0.3, 0.28, 0, 0.95);
    frame.landmarks[BLAZEPOSE.RIGHT_SHOULDER] = correctedLandmark(0.7, 0.28, 0, 0.95);
    const out = assessCameraPosition(frame, EXT_DEF);
    expect(out.ready).toBe(false);
    expect(out.instructionKey).toBe('positioning.turn_sideways');
    expect(out.issues).toContain('wrong_camera_view');
  });

  it('reports face_camera when a front-view exercise sees a side profile', () => {
    const frame = corrected(
      makePoseFrame(0, {
        [BLAZEPOSE.LEFT_HIP]: makeLandmark(0.45, 0.55, 0, 0.95),
        [BLAZEPOSE.LEFT_KNEE]: makeLandmark(0.7, 0.56, 0, 0.95),
        [BLAZEPOSE.LEFT_ANKLE]: makeLandmark(0.72, 0.75, 0, 0.95),
        [BLAZEPOSE.LEFT_SHOULDER]: makeLandmark(0.5, 0.28, 0, 0.95),
        [BLAZEPOSE.RIGHT_SHOULDER]: makeLandmark(0.52, 0.28, 0, 0.95),
      }),
    );
    const out = assessCameraPosition(frame, FRONT_DEF);
    expect(out.ready).toBe(false);
    expect(out.instructionKey).toBe('positioning.face_camera');
  });

  it('reports level_shoulders on a tilted front view', () => {
    const frame = corrected(
      makePoseFrame(0, {
        [BLAZEPOSE.LEFT_HIP]: makeLandmark(0.45, 0.55, 0, 0.95),
        [BLAZEPOSE.LEFT_KNEE]: makeLandmark(0.7, 0.56, 0, 0.95),
        [BLAZEPOSE.LEFT_ANKLE]: makeLandmark(0.72, 0.75, 0, 0.95),
        [BLAZEPOSE.LEFT_SHOULDER]: makeLandmark(0.3, 0.2, 0, 0.95),
        [BLAZEPOSE.RIGHT_SHOULDER]: makeLandmark(0.7, 0.4, 0, 0.95),
      }),
    );
    const out = assessCameraPosition(frame, FRONT_DEF);
    expect(out.ready).toBe(false);
    expect(out.issues).toContain('not_level');
    expect(out.instructionKey).toBe('positioning.level_shoulders');
  });

  it('prioritises show_full_body over every other issue', () => {
    const frame = corrected(
      makePoseFrame(0, {
        [BLAZEPOSE.LEFT_HIP]: makeLandmark(0.98, 0.55, 0, 0.95), // edge → too_close
        [BLAZEPOSE.LEFT_KNEE]: makeLandmark(0.7, 0.56, 0, 0.2), // missing
        [BLAZEPOSE.LEFT_ANKLE]: makeLandmark(0.72, 0.75, 0, 0.95),
      }),
    );
    const out = assessCameraPosition(frame, EXT_DEF);
    expect(out.instructionKey).toBe('positioning.show_full_body');
  });
});

describe('PositioningMonitor', () => {
  it('becomes ready after a full stable window', () => {
    const monitor = new PositioningMonitor(EXT_DEF);
    let last = monitor.update(goodFrame(0));
    expect(last.ready).toBe(false);
    expect(last.instructionKey).toBe('positioning.hold_still');
    for (let i = 1; i <= 33; i++) {
      last = monitor.update(goodFrame(i * FRAME_MS));
    }
    expect(last.ready).toBe(true);
    expect(last.issues).toEqual([]);
  });

  it('stays unready while the patient is moving', () => {
    const monitor = new PositioningMonitor(EXT_DEF);
    let last;
    for (let i = 0; i < 40; i++) {
      // Alternating ±0.05 drift > 0.03 movement threshold, staying in frame.
      last = monitor.update(shiftedFrame(i * FRAME_MS, (i % 2) * 0.05, 0));
    }
    expect(last?.ready).toBe(false);
    expect(last?.issues).toContain('unstable');
    expect(last?.instructionKey).toBe('positioning.hold_still');
  });

  it('resets the window when a frame fails the gate', () => {
    const monitor = new PositioningMonitor(EXT_DEF);
    for (let i = 0; i <= 30; i++) {
      monitor.update(goodFrame(i * FRAME_MS));
    }
    const bad = goodFrame(31 * FRAME_MS);
    bad.landmarks[BLAZEPOSE.LEFT_ANKLE] = correctedLandmark(0.72, 0.75, 0, 0.2);
    const dropped = monitor.update(bad);
    expect(dropped.ready).toBe(false);
    expect(dropped.instructionKey).toBe('positioning.show_full_body');
    // Window restarted — not immediately ready even with good frames.
    expect(monitor.update(goodFrame(32 * FRAME_MS)).ready).toBe(false);
  });

  it('honours a shorter stable window', () => {
    const monitor = new PositioningMonitor(EXT_DEF, { stableWindowMs: 200 });
    monitor.update(goodFrame(0));
    const out = monitor.update(goodFrame(250));
    expect(out.ready).toBe(true);
  });

  it('reset() restarts the stability window', () => {
    const monitor = new PositioningMonitor(EXT_DEF, { stableWindowMs: 200 });
    monitor.update(goodFrame(0));
    monitor.update(goodFrame(250));
    monitor.reset();
    expect(monitor.update(goodFrame(500)).ready).toBe(false);
  });

  it('works on raw angle frames too (non-required landmarks parked)', () => {
    // angleFrame leaves shoulders at the default (0.5,0.5) — separation 0
    // counts as a valid side view.
    const monitor = new PositioningMonitor(EXT_DEF, { stableWindowMs: 100 });
    monitor.update(corrected(angleFrame(EXT_DEF, 90, 0)));
    expect(monitor.update(corrected(angleFrame(EXT_DEF, 90, 150))).ready).toBe(true);
  });
});
