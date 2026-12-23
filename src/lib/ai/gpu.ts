/** Why this window can't run models on the GPU, in words, or null when it can. */
export async function gpuProblem(): Promise<string | null> {
  const elsewhere = "Install Ollama (ollama.com) or LM Studio (lmstudio.ai) and start it: TypeToTeX uses it by itself.";
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ features: Set<string> } | null> } }).gpu;
  if (!gpu) return `TypeToTeX can't run a model by itself on this computer: that needs Windows, or macOS 26 or later. ${elsewhere}`;
  const adapter = await gpu.requestAdapter().catch(() => null);
  // The models keep their numbers in 16 bits.
  return adapter?.features.has("shader-f16") ? null : `This computer's graphics can't run the models TypeToTeX downloads. ${elsewhere}`;
}
