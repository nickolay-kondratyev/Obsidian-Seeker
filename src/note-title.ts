// The note's display title: the file basename without extension. Deliberately
// NOT chunk.title — that's the hierarchical "Note > H1 > H2" embed string (with
// aliases appended); the heading part is shown separately as the breadcrumb.
export function noteTitle(notePath: string): string {
    const base = notePath.split('/').pop() ?? notePath;
    return base.replace(/\.md$/i, '');
}
