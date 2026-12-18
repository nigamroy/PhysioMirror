import { describe, expect, jest, test } from '@jest/globals';
import { render } from '@testing-library/react-native';

import { LivePoseCamera } from '../src/components/LivePoseCamera';
import { coverTransform } from '../src/components/PoseOverlay';
import type { MediaPipeLiveSource } from '../src/pose/MediaPipeLiveSource';

describe('coverTransform', () => {
  test('same aspect as the view is the identity fill', () => {
    expect(coverTransform(480, 854, 480, 854)).toEqual({ scale: 1, offsetX: 0, offsetY: 0 });
  });

  test('a 16:9 frame under a taller 20:9 view crops the sides and keeps the centre', () => {
    const { scale, offsetX, offsetY } = coverTransform(480, 854, 400, 889);
    expect(scale).toBeCloseTo(889 / 854, 6);
    expect(offsetY).toBeCloseTo(0, 6);
    expect(offsetX).toBeGreaterThan(0);
    // The frame centre lands on the view centre, the frame edges outside it.
    expect(0.5 * 480 * scale - offsetX).toBeCloseTo(200, 6);
    expect(0 * 480 * scale - offsetX).toBeLessThan(0);
    expect(1 * 480 * scale - offsetX).toBeGreaterThan(400);
  });
});

describe('LivePoseCamera landmarker lifecycle', () => {
  function fakeSource() {
    const dispose = jest.fn();
    const createLandmarker = jest.fn(() => ({ detectPose: jest.fn(), dispose, variant: 'lite' }));
    const source = { createLandmarker, ingest: jest.fn() } as unknown as MediaPipeLiveSource;
    return { source, createLandmarker, dispose };
  }

  test('parent re-renders with new inline callbacks do not rebuild the native detector', async () => {
    const { source, createLandmarker, dispose } = fakeSource();
    const onReady = jest.fn();
    const view = await render(
      <LivePoseCamera
        source={source}
        isActive
        device={undefined}
        onPluginError={() => undefined}
        onReady={() => onReady()}
      />,
    );
    for (let i = 0; i < 5; i++) {
      await view.rerender(
        <LivePoseCamera
          source={source}
          isActive
          device={undefined}
          onPluginError={() => undefined}
          onReady={() => onReady()}
        />,
      );
    }
    expect(createLandmarker).toHaveBeenCalledTimes(1);
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(dispose).not.toHaveBeenCalled();

    await view.unmount();
    expect(dispose).toHaveBeenCalledTimes(1);
  });
});
