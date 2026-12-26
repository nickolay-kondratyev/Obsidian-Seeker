import type { AttentionMarker } from './attention-marker';

/** The one owner of the shape rules: every change goes through it, so its listeners never miss one. */
export class AttentionMarkerSettings {
    /** Wrapped, so that two subscribers may pass the same function. */
    private subscriptions: ReadonlyArray<{ readonly listener: () => void }> = [];

    constructor(
        private readonly settings: { attentionMarkers: AttentionMarker[] },
        private readonly save: () => Promise<void>,
        private readonly logListenerError: (error: unknown) => void,
    ) {}

    /** Outermost first. */
    current(): readonly AttentionMarker[] {
        return this.settings.attentionMarkers;
    }

    change(markers: readonly AttentionMarker[]): Promise<void> {
        this.settings.attentionMarkers = [...markers];
        this.notify();
        return this.save();
    }

    /** Call after "Reset to defaults" replaced the rules in the settings object. */
    notifyReset(): void {
        this.notify();
    }

    /** Returns the unsubscribe function. */
    onChange(listener: () => void): () => void {
        const subscription = { listener };
        this.subscriptions = [...this.subscriptions, subscription];
        return () => {
            this.subscriptions = this.subscriptions.filter((other) => other !== subscription);
        };
    }

    /** Tells the listeners once more, then forgets them. */
    dispose(): void {
        this.notify();
        this.subscriptions = [];
    }

    private notify(): void {
        for (const { listener } of this.subscriptions) {
            try {
                listener();
            } catch (error) {
                // A listener is another plugin's code: its bug must not stop the others.
                this.logListenerError(error);
            }
        }
    }
}
