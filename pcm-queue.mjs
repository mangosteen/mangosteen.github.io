export class PcmQueue {
    constructor(period) {
        this.period = period;
        this.blocks = [];
        this.resetPending = false;
        this.lastMatch = -Infinity;
    }
    get length() { return this.blocks.length; }

    push(block) {
        let dropped = 0;
        if (this.length && block.time - this.blocks[0].time >= 2) {
            dropped = this.length;
            this.blocks.length = 0;
            this.resetPending = true;
            this.lastMatch = -Infinity;
        }
        this.blocks.push(block);
        return dropped;
    }

    shift() {
        const block = this.blocks.shift();
        // Feed every buffered block to the engine, then match at the current playhead.
        const match = !this.length && block.time - this.lastMatch >= this.period;
        if (match) this.lastMatch = block.time;
        const reset = this.resetPending;
        this.resetPending = false;
        return {...block, match, reset};
    }
}
