class OfflineMicCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.chunkSize = 4096;
    this.samples = new Float32Array(this.chunkSize);
    this.offset = 0;
    this.port.onmessage = (event) => {
      if (event.data?.type === "flush") {
        this.flush();
      }
    };
  }

  process(inputs, outputs) {
    for (const output of outputs) {
      for (const channel of output) channel.fill(0);
    }

    const input = inputs[0]?.[0];
    if (!input) return true;

    let inputOffset = 0;
    while (inputOffset < input.length) {
      const count = Math.min(this.chunkSize - this.offset, input.length - inputOffset);
      this.samples.set(input.subarray(inputOffset, inputOffset + count), this.offset);
      this.offset += count;
      inputOffset += count;
      if (this.offset === this.chunkSize) this.postSamples(this.samples);
    }
    return true;
  }

  flush() {
    if (this.offset > 0) {
      this.postSamples(this.samples.slice(0, this.offset));
    }
    this.port.postMessage({ type: "flushed" });
  }

  postSamples(samples) {
    this.samples = new Float32Array(this.chunkSize);
    this.offset = 0;
    this.port.postMessage({ type: "samples", samples: samples.buffer }, [samples.buffer]);
  }
}

registerProcessor("offline-mic-capture", OfflineMicCaptureProcessor);
