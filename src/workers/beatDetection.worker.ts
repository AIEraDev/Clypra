import {
  analyzeBeatsFromPcm,
  type BeatDetectionOptions,
} from "@/core/audio/beatDetection";

interface BeatWorkerRequest {
  samples: Float32Array;
  sampleRate: number;
  options?: BeatDetectionOptions;
}

self.onmessage = (event: MessageEvent<BeatWorkerRequest>) => {
  const { samples, sampleRate, options } = event.data;
  const result = analyzeBeatsFromPcm(samples, sampleRate, options);
  self.postMessage(result);
};
