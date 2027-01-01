// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ compute: vi.fn(), init: vi.fn(() => Promise.resolve()) }));
vi.mock('@/models/terrain/VolumeKernel', () => ({ initVolumeKernel: mock.init }));
vi.mock('@/models/terrain/ExcavationOperations', () => ({
  applyExcavation: vi.fn(),
  stabilizeExcavation: () => {
    throw new WebAssembly.RuntimeError('memory access out of bounds');
  },
}));
vi.mock('@/models/terrain/ExcavationCompute', () => ({ computeExcavation: mock.compute }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  mock.compute.mockReset();
  mock.init.mockReset().mockResolvedValue(undefined);
});
it('never starts queued kernel work after a trap, before parent termination can arrive', async () => {
  const scope = {
    onmessage: undefined as ((e: unknown) => void) | undefined,
    postMessage: vi.fn(),
  };
  vi.stubGlobal('self', scope);
  mock.compute.mockImplementation(() => {
    throw new WebAssembly.RuntimeError('memory access out of bounds');
  });
  let resolveReady!: () => void;
  mock.init.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      resolveReady = resolve;
    })
  );
  await import('@/models/terrain/Excavation.worker');
  scope.onmessage!({ data: { id: 1, job: { kind: 'support' } } });
  scope.onmessage!({ data: { id: 2, job: { kind: 'support' } } });
  expect(mock.compute).not.toHaveBeenCalled();
  resolveReady();
  await vi.waitFor(() => expect(scope.postMessage).toHaveBeenCalledTimes(1));
  expect(scope.postMessage.mock.calls[0][0]).toMatchObject({ id: 1, fatal: true });
  expect(mock.compute).toHaveBeenCalledTimes(1);
});

it('preserves the fatal kernel type through the real computation boundary', async () => {
  const actual = await vi.importActual<typeof import('@/models/terrain/ExcavationCompute')>(
    '@/models/terrain/ExcavationCompute'
  );
  expect(() =>
    actual.computeExcavation({
      kind: 'support',
      state: { version: 1, patches: {}, removedVolume: 0, manualRemainder: 0, autoOrdinal: {} },
      seeds: [],
      id: 'trap',
    })
  ).toThrow(WebAssembly.RuntimeError);
});

it('attributes a fatal reply to the trapping request when an earlier refusal catch is queued', async () => {
  const scope = {
    onmessage: undefined as ((e: unknown) => void) | undefined,
    postMessage: vi.fn(),
  };
  vi.stubGlobal('self', scope);
  let resolveReady!: () => void;
  mock.init.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      resolveReady = resolve;
    })
  );
  mock.compute.mockImplementationOnce(() => {
    throw new Error('Ordinary geometry refusal');
  });
  mock.compute.mockImplementationOnce(() => {
    throw new WebAssembly.RuntimeError('memory access out of bounds');
  });
  await import('@/models/terrain/Excavation.worker');
  scope.onmessage!({ data: { id: 1, job: { kind: 'support' } } });
  scope.onmessage!({ data: { id: 2, job: { kind: 'support' } } });
  resolveReady();
  await vi.waitFor(() => expect(scope.postMessage).toHaveBeenCalledTimes(2));
  expect(scope.postMessage.mock.calls.map(([reply]) => reply)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: 1, fatal: false }),
      expect.objectContaining({ id: 2, fatal: true }),
    ])
  );
});
