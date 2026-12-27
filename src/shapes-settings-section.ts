import { Setting } from 'obsidian';
import {
    ATTENTION_MARKER_SHAPE_LABELS,
    ATTENTION_MARKER_SHAPES,
    type AttentionMarker,
} from './attention-markers/attention-marker';
import { AttentionMarkerListEditor } from './attention-markers/attention-marker-list-editor';
import type { AttentionMarkerSettings } from './attention-markers/attention-marker-settings';
import { TagList } from './attention-markers/tag-list';

const RULE_CLASS = 'seeker-shape-rule';

/**
 * The "Shapes" section of the settings tab: one row per shape rule, then "Add shape".
 * Keep one instance per open tab: it remembers the last removed rule for "Undo remove".
 */
export class ShapesSettingsSection {
    private readonly editor: AttentionMarkerListEditor;

    constructor(markers: AttentionMarkerSettings) {
        this.editor = new AttentionMarkerListEditor(markers);
    }

    render(sectionEl: HTMLElement): void {
        sectionEl.empty();
        new Setting(sectionEl).setName('Shapes').setHeading();
        sectionEl.createDiv({
            cls: 'setting-item-description seeker-section-intro seeker-shapes-intro',
            text: 'A note with any of a rule’s tags gets its shape on the results board. When several rules match, their shapes are nested: the first rule in this list is the outermost. The Ticket Explorer plugin draws the same shapes on CTH notes.',
        });
        this.editor.markers.forEach((marker, index) => this.addRuleRow(sectionEl, marker, index));
        this.addActionsRow(sectionEl);
    }

    /** WHY an edit does not render again: a new input would lose the focus and the half-typed text. */
    private addRuleRow(sectionEl: HTMLElement, marker: AttentionMarker, index: number): void {
        const row = new Setting(sectionEl).setClass(RULE_CLASS);
        row.addDropdown((dropdown) => {
            for (const shape of ATTENTION_MARKER_SHAPES) dropdown.addOption(shape, ATTENTION_MARKER_SHAPE_LABELS[shape]);
            dropdown.setValue(marker.shape).onChange((value) => {
                const shape = ATTENTION_MARKER_SHAPES.find((candidate) => candidate === value);
                if (shape !== undefined) this.editor.edit(index, { shape });
            });
            dropdown.selectEl.setAttr('aria-label', 'Shape');
        });
        row.addText((text) => {
            text.setPlaceholder('Tags, e.g. #decision, #action')
                .setValue(TagList.format(marker.tags))
                .onChange((value) => this.editor.edit(index, { tags: TagList.parse(value) }));
            text.inputEl.addClass('seeker-shape-rule-tags');
            text.inputEl.setAttr('aria-label', 'Tags that get this shape');
        });
        row.addColorPicker((picker) => picker.setValue(marker.color).onChange((color) => this.editor.edit(index, { color })));
        row.controlEl.querySelector('input[type="color"]')?.setAttribute('aria-label', 'Shape color');
        this.addMoveButton(sectionEl, row, { icon: 'arrow-up', tooltip: 'Move out', from: index, to: index - 1 });
        this.addMoveButton(sectionEl, row, { icon: 'arrow-down', tooltip: 'Move in', from: index, to: index + 1 });
        row.addExtraButton((button) => button.setIcon('trash-2').setTooltip('Remove this shape').onClick(() => {
            this.editor.remove(index);
            this.render(sectionEl);
        }));
    }

    private addMoveButton(sectionEl: HTMLElement, row: Setting, move: { icon: string; tooltip: string; from: number; to: number }): void {
        row.addExtraButton((button) => button
            .setIcon(move.icon)
            .setTooltip(move.tooltip)
            .setDisabled(!this.editor.hasPlace(move.to))
            .onClick(() => {
                this.editor.move(move.from, move.to);
                this.render(sectionEl);
            }));
    }

    private addActionsRow(sectionEl: HTMLElement): void {
        const row = new Setting(sectionEl).setDesc(this.editor.markers.length === 0 ? 'No shapes. Every note shows only its color.' : '');
        if (this.editor.canUndoRemove()) {
            row.addButton((button) => button.setButtonText('Undo remove').onClick(() => {
                this.editor.undoRemove();
                this.render(sectionEl);
            }));
        }
        row.addButton((button) => button.setButtonText('Add shape').onClick(() => {
            this.editor.add();
            this.render(sectionEl);
            const tagInputs = sectionEl.querySelectorAll<HTMLInputElement>(`.${RULE_CLASS} input[type="text"]`);
            tagInputs[tagInputs.length - 1]?.focus();
        }));
    }
}
