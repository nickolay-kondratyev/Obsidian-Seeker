import { Setting } from 'obsidian';
import type { HeatScale } from './result-board/heat-scale';
import { HeatScaleEditor, type HeatEnd } from './result-board/heat-scale-editor';

interface HeatEndCopy {
    readonly name: string;
    readonly desc: string;
    readonly minutesLabel: string;
    readonly colorLabel: string;
    readonly resetTooltip: string;
}

const HEAT_END_COPY: Record<HeatEnd, HeatEndCopy> = {
    hot: {
        name: 'Hot',
        desc: 'Notes you opened or changed up to this many minutes ago.',
        minutesLabel: 'Hot up to, in minutes',
        colorLabel: 'Hot color',
        resetTooltip: 'Reset hot time and color to default',
    },
    cold: {
        name: 'Cold',
        desc: 'Notes you last opened or changed this many minutes ago or more.',
        minutesLabel: 'Cold from, in minutes',
        colorLabel: 'Cold color',
        resetTooltip: 'Reset cold time and color to default',
    },
};

/** The "Tile colors" section of the settings tab: the hot and the cold end of the results board's color scale. */
export class TileColorsSettingsSection {
    constructor(private readonly scale: { current(): HeatScale; save(scale: HeatScale): void }) {}

    render(sectionEl: HTMLElement): void {
        this.renderWith(sectionEl, new HeatScaleEditor(this.scale));
    }

    private renderWith(sectionEl: HTMLElement, editor: HeatScaleEditor): void {
        sectionEl.empty();
        new Setting(sectionEl).setName('Tile colors').setHeading();
        sectionEl.createDiv({
            cls: 'setting-item-description seeker-section-intro',
            text: 'The color of a tile on the results board shows when you last opened or changed the note. Between hot and cold, it fades from one color to the other.',
        });
        const errorEl = createDiv({ cls: 'seeker-tile-colors-error', attr: { role: 'alert' } });
        // WHY in place: rendering again would take the focus from the input.
        const paintError = (): void => {
            const error = editor.timesError();
            errorEl.setText(error ?? '');
            errorEl.toggle(error !== null);
        };
        for (const end of ['hot', 'cold'] as const) this.addEndRow(sectionEl, editor, end, paintError);
        sectionEl.append(errorEl);
        paintError();
    }

    private addEndRow(sectionEl: HTMLElement, editor: HeatScaleEditor, end: HeatEnd, paintError: () => void): void {
        const copy = HEAT_END_COPY[end];
        const row = new Setting(sectionEl).setClass('seeker-tile-color').setName(copy.name).setDesc(copy.desc);
        row.addText((text) => {
            text.setValue(editor.minutesTextOf(end)).onChange((value) => {
                editor.setMinutesText(end, value);
                paintError();
            });
            text.inputEl.type = 'number';
            text.inputEl.min = '0';
            text.inputEl.setAttr('aria-label', copy.minutesLabel);
        });
        row.controlEl.createSpan({ cls: 'setting-item-description', text: 'min' });
        row.addColorPicker((picker) => picker.setValue(editor.colorOf(end)).onChange((color) => editor.setColor(end, color)));
        row.controlEl.querySelector('input[type="color"]')?.setAttribute('aria-label', copy.colorLabel);
        row.addExtraButton((button) => button.setIcon('lucide-rotate-ccw').setTooltip(copy.resetTooltip).onClick(() => {
            editor.reset(end);
            this.renderWith(sectionEl, editor);
        }));
    }
}
