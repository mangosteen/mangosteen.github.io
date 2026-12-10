export class ForegroundSession {
    constructor({readEnabled, writeEnabled, start}) {
        this.readEnabled = readEnabled;
        this.writeEnabled = writeEnabled;
        this.start = start;
    }
    async update(ready, visible) {
        this.ready = ready;
        this.visible = visible;
        if (!ready || !visible || !this.readEnabled()) {
            this.controller?.abort();
            this.controller = null;
        } else if (!this.controller) {
            const controller = new AbortController();
            this.controller = controller;
            try { await this.start(controller.signal); }
            catch (error) {
                if (controller.signal.aborted) return;
                controller.abort();
                this.controller = null;
                throw error;
            }
        }
    }
    enable(value) {
        this.writeEnabled(value);
        return this.update(this.ready, this.visible);
    }
}
