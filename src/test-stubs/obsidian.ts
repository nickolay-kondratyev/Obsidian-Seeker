// Test-only runtime stub for `obsidian` (the real npm package is types-only;
// esbuild externalizes it in the real build). This alias replaces `obsidian` for
// the ENTIRE vitest suite (see vitest.config.mts), so any value a test
// transitively imports must be provided here. Add new runtime exports as code
// under test reaches for them — a missing export surfaces as `undefined` at use
// (e.g. `instanceof TFile` throwing), not a clear error.
//
// Platform's device-class flags drive platform.ts's compute-backend allowlist.
// Tests mutate these to pose as different devices; the object is shared (one
// module instance).
export const Platform = {
    isMobile: false,
    isIosApp: false,
    isAndroidApp: false,
    isTablet: false,
    isPhone: false,
    isLinux: false,
};

// Minimal runtime stubs for the values search.ts / main.ts read at module load
// or use with `instanceof`. Kept intentionally thin — extend as needed.
export class TFile {
    path = '';
    name = '';      // with extension
    basename = '';  // without extension
    stat = { mtime: 0, ctime: 0, size: 0 };
    // Real Obsidian TFiles carry the lowercased extension; the index path reads
    // it (indexable-file.ts gates `.base` / `.canvas` on `f.extension`; FakeVault
    // derives it from the path). Default '' so existing tests that only set
    // path/stat are unaffected.
    extension = '';
}
export class Notice {
    constructor(_message?: string | DocumentFragment, _timeout?: number) {}
    setMessage(_message: string): this {
        return this;
    }
    hide(): void {}
}
export function setIcon(_el: HTMLElement, _iconId: string): void {}
// The parts of Obsidian's CachedMetadata that a search result's tags come from.
export function getAllTags(cache: { tags?: Array<{ tag: string }>; frontmatter?: { tags?: string[] } }): string[] | null {
    return [...(cache.tags ?? []).map(({ tag }) => tag), ...(cache.frontmatter?.tags ?? []).map(tag => `#${tag}`)];
}
export function setTooltip(_el: HTMLElement, _tooltip: string): void {}

// Class stubs for the values search-modal.ts binds at MODULE LOAD (`class
// SeekerSearchModal extends Modal`), so importing that module for a unit test of
// one of its pure exports (titleNavCoverage) doesn't die on `extends undefined`.
// Bodies stay empty on purpose: nothing here is exercised, and a stub with
// behaviour would invite tests that assert against the stub instead of Obsidian.
export class Component {
    onload(): void {}
    onunload(): void {}
}
export class Modal extends Component {
    constructor(_app?: unknown) {
        super();
    }
    open(): void {}
    close(): void {}
}
// search-modal.ts adds Escape scopes on top of the modal's.
export class Scope {
    constructor(_parent?: unknown) {}
    register(_modifiers: unknown, _key: unknown, _func: unknown): void {}
}
export class MarkdownView extends Component {}
// similar-notes-view.ts binds `extends ItemView` at module load.
export class ItemView extends Component {
    navigation = true;
    constructor(public leaf: unknown) {
        super();
    }
    onResize(): void {}
}
// main.ts binds `extends Plugin` and settings-tab.ts `extends PluginSettingTab`
// at module load. Plugin carries only the constructor fields + the register*
// hooks a plugin-level test drives (boot-layout-ready.test.ts); registration is
// a no-op here — the test spies on what it needs to tear down.
export class Plugin extends Component {
    constructor(public app: unknown, public manifest: unknown) {
        super();
    }
    registerEvent(_ref: unknown): void {}
    registerDomEvent(_el: unknown, _type: string, _cb: unknown): void {}
    registerInterval(id: number): number {
        return id;
    }
}
export class PluginSettingTab {
    constructor(public app: unknown, public plugin: unknown) {}
}
export const MarkdownRenderer = {
    render: async (): Promise<void> => {},
};

// Obsidian's real `parseYaml` is a thin wrapper over a YAML parser, so the
// dev-only `yaml` dependency is a faithful runtime stand-in for tests (base-
// extractor.ts is the only consumer). The real build uses Obsidian's export at
// zero bundle cost; `yaml` never ships. (`yaml.parse` returns `any`, so the
// result is widened to `unknown` to match Obsidian's typed signature.)
import { parse as parseYamlImpl } from 'yaml';
export function parseYaml(yaml: string): unknown {
    return parseYamlImpl(yaml) as unknown;
}
