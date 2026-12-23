import { Qwen2_5_VLForConditionalGeneration, Tensor } from "@huggingface/transformers";
import { describe, expect, it } from "vitest";
import { pickAnswerer, pickModel, pickVisionModel, pickWriter } from "./models";
import { DEFAULT_AI } from "./settings";
import { DEFAULT_VISION_MODEL, mendPositions } from "./vision";

// The library's own code, without a model: which place does it give the words of an answer?
describe("answers without a picture", () => {
  const places = (mend: boolean, length: number, padding = 0) => {
    const model = Object.create(Qwen2_5_VLForConditionalGeneration.prototype);
    model.config = { vision_config: { spatial_merge_size: 2 } };
    model.sessions = { decoder_model_merged: { inputNames: ["position_ids"] } };
    if (mend) mendPositions(model);
    const ids = new Tensor("int64", new BigInt64Array(length).fill(7n), [1, length]);
    const mask = new Tensor("int64", BigInt64Array.from({ length }, (_, i) => (i < padding ? 0n : 1n)), [1, length]);
    const first = model.prepare_inputs_for_generation(ids, { input_ids: ids, attention_mask: mask }, {});
    const one = new Tensor("int64", BigInt64Array.from([7n]), [1, 1]);
    const next = model.prepare_inputs_for_generation(one, { input_ids: one, attention_mask: mask, rope_deltas: first.rope_deltas, past_key_values: { get_seq_length: () => length } }, {});
    return { prompt: Number(first.position_ids.data[length - 1]), answer: Array.from(next.position_ids.data as BigInt64Array, Number) };
  };
  it("go on right after the prompt", () => {
    expect(places(true, 900)).toEqual({ prompt: 899, answer: [900, 900, 900] });
    expect(places(true, 10, 4)).toEqual({ prompt: 5, answer: [6, 6, 6] });
  });
  it("needs mending: when this fails, the library is corrected and mendPositions can go", () => {
    expect(places(false, 900).answer[0]).toBe(2700);
  });
});

it("the default picture model is one that's offered", () => {
  expect(DEFAULT_AI.visionModel).toBe(DEFAULT_VISION_MODEL);
});

describe("the AI switch", () => {
  it("gives no model to anything while it's off", async () => {
    for (const provider of ["auto", "chrome", "webllm", "server"] as const) {
      const off = { ...DEFAULT_AI, provider, enabled: false };
      expect(await Promise.all([pickModel(off), pickVisionModel(off), pickWriter(off), pickAnswerer(off)])).toEqual([null, null, null, null]);
    }
  });
});
