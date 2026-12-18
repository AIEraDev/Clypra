export interface CompositionMetricSample {
  visualLayers: number;
  videoLayers: number;
  textLayers: number;
  imageLayers: number;
  audioClips: number;
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((sorted.length - 1) * p));
  return sorted[index] ?? 0;
}

export function buildCompositionMetrics(
  samples: CompositionMetricSample[],
  activeTextEvents: Record<string, unknown>[],
) {
  const values = (key: keyof CompositionMetricSample) => samples.map((sample) => sample[key]);
  const visual = values("visualLayers");
  const video = values("videoLayers");
  const text = values("textLayers");
  const image = values("imageLayers");
  const audio = values("audioClips");
  const stats = (input: number[]) => ({
    p50: percentile(input, 0.5),
    p95: percentile(input, 0.95),
    p99: percentile(input, 0.99),
  });

  return {
    maxVisualLayers: Math.max(0, ...visual),
    maxMediaLayers: Math.max(0, ...video, ...image),
    maxAudioClips: Math.max(0, ...audio),
    visualLayerPercentiles: stats(visual),
    videoLayerPercentiles: stats(video),
    textLayerPercentiles: stats(text),
    imageLayerPercentiles: stats(image),
    audioClipPercentiles: stats(audio),
    activeTextEvents,
  };
}
