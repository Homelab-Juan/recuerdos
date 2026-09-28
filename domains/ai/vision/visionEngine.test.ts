/**
 * Which engine reads the photo, and what is said when none can.
 *
 * The driver's own module is not loaded here: `lib/ai/resolver` is doubled, and
 * the drivers are plain objects, so the cases that matter — an on-device model
 * that is not installed, one that cannot see, and a cloud model with no key — are
 * all reachable without a model file or a network call.
 *
 * The property under test is negative: **nothing is returned as usable unless it
 * both reports vision and reports itself available.** A driver that resolves but
 * cannot see must be treated as absent, because the alternative is an extraction
 * that returns nothing and a proposal built out of the guess.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { t } from '@/i18n';

vi.mock('@/lib/ai/resolver', () => ({
  getLocalModelDriver: vi.fn(),
  resolveLocalModelDriver: vi.fn(),
}));

const { resolveVisionEngine } = await import('./visionEngine');
type VisionEngineDeps = import('./visionEngine').VisionEngineDeps;

const { getLocalModelDriver, resolveLocalModelDriver } = await import('@/lib/ai/resolver');
const localDriverMock = vi.mocked(getLocalModelDriver);
const driverForMock = vi.mocked(resolveLocalModelDriver);

function driver(
  overrides: {
    id?: string;
    vision?: boolean;
    available?: boolean;
    driverId?: string;
    displayName?: string;
    throws?: boolean;
  } = {},
) {
  return {
    id: overrides.id ?? 'llama-rn',
    manifest: {
      id: 'gemma-4-e2b-it',
      displayName: overrides.displayName ?? 'Gemma 4 E2B',
      description: '',
      version: '1.0.0',
      files: [],
      driverId: overrides.driverId ?? 'llama-rn',
      contextWindowTokens: 4096,
      vision: overrides.vision ?? true,
    },
    isAvailable: async () => {
      if (overrides.throws) throw new Error('runtime missing');
      return overrides.available ?? true;
    },
    capabilities: () => ({ vision: overrides.vision ?? true, streaming: false, contextWindowTokens: 4096 }),
  };
}

const NO_DRIVER = {
  localDriver: async () => {
    throw new Error('no runtime');
  },
  driverFor: async () => {
    throw new Error('no runtime');
  },
} as unknown as VisionEngineDeps;

beforeEach(() => {
  localDriverMock.mockReset();
  driverForMock.mockReset();
});

describe('an installed on-device model reads the photo', () => {
  it('returns it, attributed to the local model, naming the manifest', async () => {
    const onDevice = driver({ available: true });
    const result = await resolveVisionEngine({
      localDriver: async () => onDevice as never,
      driverFor: async () => onDevice as never,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.driver).toBe(onDevice);
    expect(result.engine.kind).toBe('localModel');
    // The badge reads `reason` as its second line, which is where the reader
    // learns *which* model looked at their receipt.
    expect(result.engine.reason).toBe('Gemma 4 E2B');
  });
});

describe('no vision model available', () => {
  it('refuses when the on-device model is not installed and no cloud candidate can be built', async () => {
    const result = await resolveVisionEngine({
      localDriver: async () => driver({ available: false }) as never,
      driverFor: async () => {
        throw new Error('no runtime for the cloud driver');
      },
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    // Nothing specific is missing that can be named, so it is reported as the
    // honest union: no vision model is available.
    expect(result.reason).toBe('no_vision');
    expect(result.engine.kind).toBe('unavailable');
    // `reason` is what the badge prints, so it must be the localized string for
    // the reason — asserted against `t()` so the test pins the wiring rather
    // than the copy, which is owned by i18n.
    expect(result.engine.reason).toBe(t('ai.receipt_no_vision_model'));
    expect(result.engine.reason?.length ?? 0).toBeGreaterThan(0);
  });

  it('refuses when the driver cannot see, even though it is installed', async () => {
    const result = await resolveVisionEngine({
      localDriver: async () => driver({ available: true, vision: false }) as never,
      driverFor: async () => driver({ available: false, driverId: 'gemini-api' }) as never,
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    // A blind driver is not a slower extraction, it is no extraction.
    expect(result.reason).toBe('no_api_key');
  });

  it('reports a missing key as a missing key, not as a missing model', async () => {
    const result = await resolveVisionEngine({
      localDriver: async () => driver({ available: false }) as never,
      driverFor: async () => driver({ available: false, driverId: 'gemini-api' }) as never,
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('no_api_key');
  });

  it('refuses without throwing when there is no runtime at all', async () => {
    const result = await resolveVisionEngine(NO_DRIVER);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.engine.kind).toBe('unavailable');
  });

  it('treats an availability probe that throws as unavailable', async () => {
    const result = await resolveVisionEngine({
      localDriver: async () => driver({ throws: true }) as never,
      driverFor: async () => driver({ available: false, driverId: 'gemini-api' }) as never,
    });
    expect(result.ok).toBe(false);
  });
});

describe('the cloud fallback', () => {
  it('is used only where the on-device one cannot run, and is attributed to it', async () => {
    const cloud = driver({ id: 'gemini-api', driverId: 'gemini-api', displayName: 'Gemma 4 26B (cloud)' });
    const result = await resolveVisionEngine({
      localDriver: async () => driver({ available: false }) as never,
      driverFor: async () => cloud as never,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.engine.kind).toBe('cloud');
    // `cloud:<manifestId>` so it is distinguishable from the on-device engine in
    // the settings screen's vocabulary, which keys cloud rows the same way.
    expect(result.engine.id).toBe('cloud:gemma-4-e2b-it');
    expect(result.engine.reason).toBe('Gemma 4 26B (cloud)');
  });

  it('prefers the on-device model when both are available', async () => {
    const cloud = driver({ id: 'gemini-api', driverId: 'gemini-api' });
    const result = await resolveVisionEngine({
      localDriver: async () => driver({ available: true }) as never,
      driverFor: async () => cloud as never,
    });
    expect(result.ok && result.engine.kind).toBe('localModel');
  });
});
