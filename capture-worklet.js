class Capture extends AudioWorkletProcessor {
    constructor(options) {
        super();
        this.channels = options.processorOptions.channels;
        this.frames = 0;
        this.batch = new Float32Array(2048 * this.channels);
    }
    process(inputs) {
        const mono = inputs[0][0];
        if (mono) {
            for (let i = 0; i < mono.length; i++) {
                for (let c = 0; c < this.channels; c++)
                    this.batch[this.frames++] = (inputs[0][c] || mono)[i];
                if (this.frames === this.batch.length) {
                    this.port.postMessage({pcm: this.batch, time: (currentFrame + i + 1) / sampleRate},
                        [this.batch.buffer]);
                    this.batch = new Float32Array(2048 * this.channels);
                    this.frames = 0;
                }
            }
        }
        return true;
    }
}
registerProcessor("capture-pcm", Capture);
