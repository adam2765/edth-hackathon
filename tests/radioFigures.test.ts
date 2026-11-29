import { describe, expect, it } from "vitest";
import { figurePoints } from "../scripts/radio-figures";

describe("radio figures", () => {
  it("uses the same cumulative WER as the synthesis table", () => {
    const points = figurePoints();
    const expectedAnalog = [0.297, 0.186, 0.09, 0.06];
    const expectedDigital = [0.76, 0.71, 0.52, 0.22];
    const expectedBitrate = [0.22, 0.1, 0.07];
    points.analog.forEach((p, i) => expect(p.wer).toBeCloseTo(expectedAnalog[i], 2));
    points.digital.forEach((p, i) => expect(p.wer).toBeCloseTo(expectedDigital[i], 2));
    points.bitrate.forEach((p, i) => expect(p.wer).toBeCloseTo(expectedBitrate[i], 2));
  });
});
