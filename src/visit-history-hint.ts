// The small icon in the search box that shows while Visit History cannot be used, and
// the explanation it opens below the box.

import { setIcon, setTooltip } from 'obsidian';
import { VISIT_HISTORY_PLUGIN_URL, type VisitHistoryState } from './visit-history';

type UnusableState = Exclude<VisitHistoryState, 'ready' | 'starting'>;

// What is wrong, and the step that solves it.
const STATE_COPY: Record<UnusableState, { title: string; step: string }> = {
    'not-installed': {
        title: 'Visit History is not installed',
        step: 'To use it: open its plugin page, then install and enable it.',
    },
    disabled: {
        title: 'Visit History is turned off',
        step: 'To use it: turn it on under Settings → Community plugins.',
    },
    outdated: {
        title: 'Visit History needs an update',
        step: 'Your version cannot list the files you visited. Update it under Settings → Community plugins → Check for updates.',
    },
    slow: {
        title: 'Visits can be missing from this list',
        step: 'Visit History did not answer in time. To include its visits: search again, or close and open this window.',
    },
    failed: {
        title: 'Visit History could not be read',
        step: 'Seeker tries again the next time you open this window. For the error, see Settings → Seeker → Generate logging report.',
    },
};
const PURPOSE = 'With the Visit History plugin, Seeker knows which files you visited last. It lists them first before you type and when you type only filters, and the opened-after: filter uses them too.';
const WITHOUT_IT = 'Without it, Seeker uses its own record. That has only the files opened since Seeker started keeping it.';

export interface VisitHistoryHintDeps {
    openUrl(url: string): void;
    // The explanation opened or closed.
    onToggled(open: boolean): void;
    // The user closed the explanation, or the focused part of the hint went away.
    returnFocus(): void;
}

export class VisitHistoryHint {
    private readonly iconEl: HTMLElement;
    private state: VisitHistoryState = 'ready';
    private open = false;

    // `panelSlot`: an empty element for the explanation; CSS collapses it while empty.
    constructor(queryRowEl: HTMLElement, private readonly panelSlot: HTMLElement, private readonly deps: VisitHistoryHintDeps) {
        this.iconEl = queryRowEl.createEl('button', { cls: 'seeker-visits-hint clickable-icon', attr: { type: 'button' } });
        setIcon(this.iconEl, 'info');
        this.iconEl.addEventListener('click', () => {
            if (this.open) this.close();
            else this.setOpen(true);
        });
        this.render();
    }

    show(state: VisitHistoryState): void {
        if (state === this.state) return;
        this.state = state;
        // Not close(): the user can be typing, and focusing the field moves the caret.
        const hadFocus = [this.iconEl, this.panelSlot].some(el => el.matches(':focus-within'));
        if (this.unusableState() === null) this.setOpen(false);
        this.render();
        if (hadFocus) this.deps.returnFocus();
    }

    isOpen(): boolean {
        return this.open;
    }

    close(): void {
        if (!this.open) return;
        this.setOpen(false);
        this.deps.returnFocus();
    }

    private setOpen(open: boolean): void {
        if (open === this.open) return;
        this.open = open;
        this.render();
        this.deps.onToggled(open);
    }

    private unusableState(): UnusableState | null {
        return this.state === 'ready' || this.state === 'starting' ? null : this.state;
    }

    private render(): void {
        const state = this.unusableState();
        this.iconEl.toggle(state !== null);
        this.iconEl.setAttr('aria-expanded', String(this.open));
        this.panelSlot.empty();
        if (state === null) return;
        const { title, step } = STATE_COPY[state];
        const label = `${title}. Show how Seeker uses it.`;
        this.iconEl.setAttr('aria-label', label);
        setTooltip(this.iconEl, label);
        if (!this.open) return;

        const panel = this.panelSlot.createDiv({ cls: 'seeker-visits-panel', attr: { role: 'region', 'aria-label': title } });
        panel.createDiv({ cls: 'seeker-visits-panel-title', text: title });
        for (const text of [PURPOSE, WITHOUT_IT, step]) panel.createEl('p', { text });
        const buttons = panel.createDiv({ cls: 'seeker-visits-panel-buttons' });
        buttons.createEl('button', { cls: 'mod-cta', text: 'Open plugin page' })
            .addEventListener('click', () => this.deps.openUrl(VISIT_HISTORY_PLUGIN_URL));
        buttons.createEl('button', { text: 'Close' }).addEventListener('click', () => this.close());
    }
}
