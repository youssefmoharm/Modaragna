import { INPUT, type Detail, type View } from './frame.js';

/** A person in the whole picture, as fractions of its width and height. */
export type Box = { p: number; x0: number; y0: number; x1: number; y1: number };

/**
 * Chosen by comparing the counts with 84 labelled public street and mall photos (MOT17): at these values
 * the total is closest to the number of people who are at least a quarter visible.
 */
export const CONFIDENCE: Record<Detail, number> = { normal: 0.5, fast: 0.4 };
const PERSON = 0;
/** Boxes that touch the inner border of a part show half a person; the neighbouring view has the whole one. */
const EDGE = 0.01;

/** RGB bytes to the detector's input: channels first, 0 to 1. */
export function toTensor(rgb: Buffer): Float32Array {
  const n = INPUT * INPUT;
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) out[c * n + i] = rgb[i * 3 + c]! / 255;
  return out;
}

/** The detector's answer for one view as people in the whole picture. `logits` holds 80 classes per box, `boxes` centre, width and height. */
export function people(logits: Float32Array, boxes: Float32Array, view: Pick<View, 'x' | 'y' | 'size'>, confidence: number): Box[] {
  const count = boxes.length / 4;
  const classes = logits.length / count;
  const found: Box[] = [];
  for (let i = 0; i < count; i++) {
    const p = 1 / (1 + Math.exp(-logits[i * classes + PERSON]!));
    if (p < confidence) continue;
    const [cx, cy, w, h] = [boxes[i * 4]!, boxes[i * 4 + 1]!, boxes[i * 4 + 2]!, boxes[i * 4 + 3]!];
    const [x0, y0, x1, y1] = [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2];
    const far = 1 - 1e-3;
    const cut =
      (x0 < EDGE && view.x > 0) || (y0 < EDGE && view.y > 0) || (x1 > 1 - EDGE && view.x + view.size < far) || (y1 > 1 - EDGE && view.y + view.size < far);
    if (!cut) found.push({ p, x0: view.x + x0 * view.size, y0: view.y + y0 * view.size, x1: view.x + x1 * view.size, y1: view.y + y1 * view.size });
  }
  return found;
}

const area = (b: Box) => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);

/** The same person seen in several views is counted once: a box that mostly overlaps a surer one is dropped. */
export function unique(boxes: Box[]): Box[] {
  const kept: Box[] = [];
  for (const b of [...boxes].sort((a, c) => c.p - a.p)) {
    const same = kept.some((k) => {
      const shared = Math.max(0, Math.min(b.x1, k.x1) - Math.max(b.x0, k.x0)) * Math.max(0, Math.min(b.y1, k.y1) - Math.max(b.y0, k.y0));
      return shared / (area(b) + area(k) - shared) >= 0.6 || shared / Math.min(area(b), area(k)) >= 0.8;
    });
    if (!same) kept.push(b);
  }
  return kept;
}

export async function loadDetector(modelFile: string, threads?: number) {
  // ONNX Runtime sends usage data to Microsoft unless this is set before it loads. Only the number may leave.
  process.env.ORT_DISABLE_TELEMETRY = '1';
  const ort = await import('onnxruntime-node');
  const session = await ort.InferenceSession.create(modelFile, { executionProviders: ['cpu'], ...(threads ? { intraOpNumThreads: threads } : {}) });
  /** How many people are in the picture. Only the number leaves this function. */
  return async (looks: View[], confidence: number): Promise<number> => {
    const all: Box[] = [];
    for (const view of looks) {
      const out = await session.run({ pixel_values: new ort.Tensor('float32', toTensor(view.rgb), [1, 3, INPUT, INPUT]) });
      all.push(...people(out.logits!.data as Float32Array, out.pred_boxes!.data as Float32Array, view, confidence));
    }
    return unique(all).length;
  };
}
