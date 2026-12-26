import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { loadDetector } from '../src/detect.js';

it("turns off the detector library's usage reports before the library loads", async () => {
  delete process.env.ORT_DISABLE_TELEMETRY;
  await expect(loadDetector('/no/such/model.onnx')).rejects.toThrow();
  expect(process.env.ORT_DISABLE_TELEMETRY).toBe('1');
  // A normal import at the top of the file would load the library first, before the switch is set.
  expect(readFileSync(new URL('../src/detect.ts', import.meta.url), 'utf8')).not.toMatch(/^import (?!type).*onnxruntime-node/m);
});
