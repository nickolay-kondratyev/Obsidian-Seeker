const LEADING_TAG_MARKS = /^#+/u;
const TAG_SEPARATORS = /[\s,]+/u;

/** Tags as the user types them in a settings field. */
export class TagList {
    /** Reads typed tags: `#pinned, #pin` is `pinned` and `pin`. Commas or spaces separate; `#` is optional. */
    static parse(text: string): readonly string[] {
        const tags = text.split(TAG_SEPARATORS).map((tag) => TagList.withoutMark(tag));
        return [...new Set(tags.filter((tag) => tag !== ''))];
    }

    /** The text that {@link parse} reads back to the same tags. */
    static format(tags: readonly string[]): string {
        return tags.map((tag) => `#${tag}`).join(', ');
    }

    /** The one spelling of a tag that rules and notes compare: `ui`, never `#ui`. */
    static withoutMark(tag: string): string {
        return tag.replace(LEADING_TAG_MARKS, '');
    }
}
