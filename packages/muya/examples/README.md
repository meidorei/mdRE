# Muya browser demo

This Vite and TypeScript example imports `@muyajs/core` through the mdRE workspace. Use it to try editing, plugin registration and live option changes in a browser. For Electron menus, file handling or session recovery, run the [desktop app](../../../docs/DEVELOPMENT.md#运行与构建).

## Run the demo

With [workspace dependencies](../../../docs/DEVELOPMENT.md#环境与依赖) available, run this command from the repository root.

```sh
pnpm -C packages/muya/examples dev:demo
```

Open the local URL printed by Vite, normally on port 5173. The package resolves Muya source and CSS directly. Stop the server with `Ctrl+C`.

## Where to make changes

- [index.html](index.html) contains the editor mount, controls and language selector.
- [src/main.ts](src/main.ts) registers plugins before initialization, supplies demo image callbacks, selects locales and binds toolbar actions. Its demo callbacks return sample URLs. Use host-specific callbacks for real file selection or upload.
- [src/data.ts](src/data.ts) supplies the initial Markdown. [src/style.css](src/style.css) styles the demo page.

The [Playwright suite](../e2e/README.md) has its own host and fixtures. Reproduce a bug in the demo, then add the regression to the appropriate engine or browser suite. See the [Muya API](../README.md#api-at-a-glance) for document and selection snapshots.
