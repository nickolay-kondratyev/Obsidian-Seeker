// Custom search commands manager modal: add, edit and delete the saved queries
// that become `Search: <name>` palette commands. Opened from the plugin's
// "Custom search commands" command and the settings tab.
//
// The modal owns a draft copy; nothing is persisted until Save validates every
// row (name + non-empty query + unique name). Save hands the finalized list to
// the plugin, which re-registers the palette commands and persists settings.
// Closing without saving discards edits.

import { App, Modal, Notice, setIcon } from 'obsidian';
import {
    customSearchCommandErrors,
    finalizeCustomSearchCommands,
    type CustomSearchCommand,
} from './custom-search-commands';

export class CustomSearchCommandsModal extends Modal {
    private draft: CustomSearchCommand[];
    private rowsEl: HTMLElement | null = null;
    private saving = false;

    constructor(
        app: App,
        initial: readonly CustomSearchCommand[],
        private onSave: (commands: CustomSearchCommand[]) => Promise<void>,
    ) {
        super(app);
        this.draft = initial.map(cmd => ({ ...cmd }));
    }

    onOpen(): void {
        this.modalEl.addClass('seeker-custom-modal');
        this.titleEl.setText('Custom search commands');
        const { contentEl } = this;
        contentEl.empty();
        contentEl.createEl('p', {
            cls: 'seeker-custom-desc',
            text: 'Each command opens Search with its query pre-filled: filters appear as active pills you can type straight after. Saved commands appear in the command palette as Search: <name>.',
        });
        this.rowsEl = contentEl.createDiv({ cls: 'seeker-custom-rows' });
        const add = contentEl.createEl('button', { cls: 'seeker-custom-add', text: 'Add command' });
        add.type = 'button';
        add.addEventListener('click', () => {
            this.draft.push({ id: '', name: '', query: '' });
            this.renderRows();
            const names = this.rowsEl?.querySelectorAll<HTMLInputElement>('.seeker-custom-name');
            names?.[names.length - 1]?.focus();
        });
        const footer = contentEl.createDiv({ cls: 'seeker-custom-footer' });
        const cancel = footer.createEl('button', { text: 'Cancel' });
        cancel.type = 'button';
        cancel.addEventListener('click', () => this.close());
        const save = footer.createEl('button', { cls: 'mod-cta', text: 'Save' });
        save.type = 'button';
        save.addEventListener('click', () => { void this.save(); });
        this.renderRows();
    }

    onClose(): void {
        this.contentEl.empty();
    }

    private renderRows(): void {
        const rowsEl = this.rowsEl;
        if (!rowsEl) return;
        rowsEl.empty();
        if (this.draft.length === 0) {
            rowsEl.createDiv({ cls: 'seeker-custom-empty', text: 'No custom commands yet.' });
            return;
        }
        this.draft.forEach((cmd, index) => {
            const row = rowsEl.createDiv({ cls: 'seeker-custom-row' });
            const name = row.createEl('input', { cls: 'seeker-custom-name' });
            name.type = 'text';
            name.value = cmd.name;
            name.placeholder = 'Name, e.g. Project notes';
            name.setAttribute('aria-label', 'Command name');
            name.addEventListener('input', () => {
                cmd.name = name.value;
                this.clearErrors();
            });
            const query = row.createEl('input', { cls: 'seeker-custom-query' });
            query.type = 'text';
            query.value = cmd.query;
            query.placeholder = 'Query or filter, e.g. tag:#project path:"Work/*"';
            query.setAttribute('aria-label', 'Search query or filter');
            query.addEventListener('input', () => {
                cmd.query = query.value;
                this.clearErrors();
            });
            const remove = row.createEl('button', { cls: 'clickable-icon seeker-custom-remove' });
            remove.type = 'button';
            remove.setAttribute('aria-label', 'Delete this command');
            setIcon(remove, 'trash-2');
            remove.addEventListener('click', () => {
                this.draft.splice(index, 1);
                this.renderRows();
            });
            row.createDiv({ cls: 'seeker-custom-row-error' });
        });
    }

    // Clear every row's error on any edit: cross-row errors (duplicate name) are
    // shown on every row that shares the name, so a per-row clear leaves a stale
    // error on the sibling row after it becomes unique. Save re-validates all rows.
    private clearErrors(): void {
        this.rowsEl?.querySelectorAll<HTMLElement>('.seeker-custom-row-error').forEach(error => {
            error.textContent = '';
        });
    }

    private async save(): Promise<void> {
        if (this.saving) return;
        const errors = customSearchCommandErrors(this.draft);
        const rowEls = this.rowsEl?.querySelectorAll<HTMLElement>('.seeker-custom-row');
        let hasError = false;
        errors.forEach((error, index) => {
            const errorEl = rowEls?.[index]?.querySelector<HTMLElement>('.seeker-custom-row-error');
            if (errorEl) errorEl.textContent = error ?? '';
            if (error !== null) hasError = true;
        });
        if (hasError) return;
        this.saving = true;
        try {
            await this.onSave(finalizeCustomSearchCommands(this.draft));
            this.close();
        } catch (e) {
            console.error('[seeker] custom search commands save failed:', e);
            new Notice('Seeker: could not save custom search commands. See the developer console.');
        } finally {
            this.saving = false;
        }
    }
}
