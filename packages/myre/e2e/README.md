# myRE browser tests

The `myre-e2e` workspace uses Playwright to exercise the real contenteditable surface, selection, keyboard input, floating tools, diagrams and exports. For operating-system menus, source mode or file recovery, use the [desktop E2E tests](../../../docs/DEVELOPMENT.md#按改动验证).

## Running locally

Start with a [prepared mdRE workspace](../../../docs/DEVELOPMENT.md#环境与依赖) and the browsers needed for the chosen projects. Run these commands from the repository root.

```sh
pnpm -C packages/myre exec tsc --noEmit -p e2e/tsconfig.json
pnpm -C packages/myre/e2e exec playwright test --list
pnpm -C packages/myre/e2e e2e:chromium
pnpm -C packages/myre/e2e exec playwright test tests/smoke/boot.spec.ts --project=chromium
```

The [Playwright configuration](playwright.config.ts) starts [Vite](vite.config.ts) on `http://localhost:5174` with a strict port. Local runs can reuse a server on that port. Check that it serves [host/](host/) if the wrong page appears. The [examples demo](../examples/README.md) runs separately.

The [segmenter regression](tests/editing/segmenter.spec.ts) exercises search, replacement and undo on combining marks and joined emoji. One run uses the browser default. Another removes `Intl.Segmenter` on a fresh test page so the host has to import its bundled polyfill. Vite converts the package’s UMD entry to an ES module. The browser only requests it when the native constructor is missing. The [accessibility checks](tests/a11y/host-scan.spec.ts) also require the test workspace’s `@axe-core/playwright` package.

| Project | Local command | Browser choice |
| --- | --- | --- |
| Chromium | `pnpm -C packages/myre/e2e e2e:chromium` | Uses the installed Chrome channel by default. A truthy `CI` or `PLAYWRIGHT_USE_BUNDLED_CHROMIUM` selects Playwright Chromium |
| Firefox | `pnpm -C packages/myre/e2e e2e:firefox` | Requires the corresponding Playwright browser |
| WebKit | `pnpm -C packages/myre/e2e e2e:webkit` | Requires the corresponding Playwright browser |
| All projects | `pnpm -C packages/myre/e2e e2e` | Runs the configured projects with the exclusions below |

Use `e2e:ui` or `e2e:headed` in this package for interactive debugging. To inspect a report, run `pnpm -C packages/myre/e2e e2e:chromium --reporter=html` and then `pnpm -C packages/myre/e2e e2e:report`. Direct screenshots, recordings and other visual evidence outside the repository.

Check installed browsers before a run. The `e2e:install` script downloads all three browsers and requests system dependencies. Obtain explicit approval for environment changes first. Configured projects and CI-specific options describe available runs. Record which projects actually ran.

## Adding a spec

1. Choose a category in [tests/](tests/) and create a `*.spec.ts` file. Use [smoke/boot.spec.ts](tests/smoke/boot.spec.ts) as a small example.
2. Import `test` and `expect` from [fixtures/myre.ts](tests/fixtures/myre.ts). Its automatic fixture opens the [host page](host/index.html) and waits for `window.myRE.editor.scrollPage`. [host/main.ts](host/main.ts) registers plugins, exposes `window.myRE` and supplies deterministic test callbacks.
3. Reuse [selectors](tests/helpers/selectors.ts), [keyboard helpers](tests/helpers/keyboard.ts) and [API helpers](tests/helpers/api.ts). [types.d.ts](types.d.ts) declares the host globals. Use `slowType()` for multi-character input that must pass through live editing rules. Its default delay is 30 ms per character.
4. Call `window.myRE!.flush()` before reading `getMarkdown()` or `getState()` after input. Assert document semantics through the public API. For focus or geometry regressions check the real DOM too. Some floating tools hide with opacity and remain mounted.

## Coverage limits

- Firefox and WebKit exclude `inline/format-toolbar.spec.ts`, `inline/shortcuts.spec.ts` and `editing/search-replace.spec.ts`. Check [testIgnore](playwright.config.ts) before interpreting a green run.
- Native clipboard permissions restrict some cases to Chromium. Some synthetic IME tests skip WebKit. Verify real IME composition separately when changing input behavior.
- [Accessibility scans](tests/a11y/host-scan.spec.ts) fail on critical violations and exclude the host toolbar.
- The [performance smoke test](tests/stability/perf.spec.ts) checks 10,000 paragraphs on the Vite development server, with a 60-second budget for `setContent`. Production performance needs separate measurement.
- The [E2E package](package.json) has no dedicated type-check script. The engine's unit, static conformance and inline suites are [separate checks](../README.md#development).
