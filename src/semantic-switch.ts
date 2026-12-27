// The "Semantic" ON/OFF switch at the end of the search box. It only shows and reports the
// state; what ON and OFF mean is decided elsewhere (semantic-search.ts, main.ts).

import { Platform, setIcon, setTooltip } from 'obsidian';

// With Mod. In the search window it shadows Obsidian's own Mod+S (save).
export const SEMANTIC_SWITCH_KEY = 's';
export function semanticSwitchModifier(): string { return Platform.isMacOS ? '⌘' : 'Ctrl'; }

const LABEL = 'Semantic';
const TOOLTIP = {
    on: 'Semantic search is on: finds notes by meaning, and by text. Click to search by text only.',
    off: 'Semantic search is off: finds notes by text only, without the embedding model. Click to turn it on.',
};

export class SemanticSwitch {
    private readonly el: HTMLElement;

    constructor(queryRowEl: HTMLElement, on: boolean, onToggle: () => void) {
        this.el = queryRowEl.createEl('button', {
            cls: 'seeker-semantic',
            attr: { type: 'button', role: 'switch', 'aria-label': `${LABEL} search` },
        });
        setIcon(this.el.createSpan({ cls: 'seeker-semantic-icon', attr: { 'aria-hidden': 'true' } }), 'sparkles');
        this.el.createSpan({ cls: 'seeker-semantic-label', text: LABEL });
        this.el.createSpan({ cls: 'seeker-semantic-track' }).createSpan({ cls: 'seeker-semantic-thumb' });
        // The text cursor (and the soft keyboard) stays in the search box.
        this.el.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); });
        this.el.addEventListener('click', onToggle);
        this.show(on);
    }

    show(on: boolean): void {
        this.el.setAttr('aria-checked', String(on));
        const shortcut = Platform.isMobile ? '' : ` (${semanticSwitchModifier()}+${SEMANTIC_SWITCH_KEY.toUpperCase()})`;
        setTooltip(this.el, (on ? TOOLTIP.on : TOOLTIP.off) + shortcut);
    }
}
