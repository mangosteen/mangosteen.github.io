// Scale the PCM used for fingerprinting; the waveform and diagnostic meter see raw input.
export class InputGain {
    constructor(rate, channels, micGain) {
        this.samplesPerSecond = rate * channels;
        this.micGain = micGain;
        this.level = 0;
    }
    apply(pcm) {
        let power = 0, peak = 0;
        for (const sample of pcm) {
            power += sample * sample;
            peak = Math.max(peak, Math.abs(sample));
        }
        const rms = Math.sqrt(power / pcm.length);
        // Fast attack and a one-second release avoid pumping between syllables.
        this.level = Math.max(rms, this.level * Math.exp(-pcm.length / this.samplesPerSecond));
        if (!peak) return 1;
        const gain = Math.max(1, Math.min(1024, 0.12 / (this.level * this.micGain),
            0.95 / (peak * this.micGain)));
        for (let i = 0; i < pcm.length; i++) pcm[i] *= gain;
        return gain;
    }
}
