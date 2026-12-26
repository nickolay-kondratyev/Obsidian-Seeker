# Seeker API

Other Obsidian plugins can read the user's [shape rules](https://github.com/nickolay-kondratyev/Obsidian-Seeker#shapes) and draw the same shapes. The types and the exact contract are in [`src/seeker-api.ts`](https://github.com/nickolay-kondratyev/Obsidian-Seeker/blob/main/src/seeker-api.ts).

```ts
const api = this.app.plugins.getPlugin('seeker')?.api; // undefined while Seeker is not running
```

- `getAttentionMarkersV1()` returns the rules, outermost shape first. An empty list means that the user wants no shapes.
- `onChangeV1(listener)` calls `listener` after each change, and once when Seeker stops. It returns the unsubscribe function.
- The workspace event `seeker:api-ready` fires each time Seeker has set `api`, with the api as its argument.

Seeker can load after your plugin, or be turned off and on. So:

1. Use `api` if it is there, and also listen for `seeker:api-ready`.
2. In your `onChangeV1` listener, look `api` up again. When it is `undefined`, Seeker has stopped: use your own default.
3. Call the unsubscribe function when your plugin unloads.

A breaking change gets a new method (`...V2`); the `V1` methods stay.
