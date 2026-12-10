# Deck load error copy — implementation plan

Date: 2026-10-29
Spec: `docs/superpowers/specs/2026-10-29-deck-load-error-copy-design.md`
Branch: `fix/deck-unreadable-error` from `main` e8eeab8
Worktree: `D:/IdeaProjects/tmp/htmlppt-deck-unreadable-error`

## Global constraints

- Never commit or push on `main`; the user performs merges (`AGENTS.md:22-23`).
  A push is authorized per round only.
- RED before GREEN on every behavior change: run the new test first and record
  the failure reason (`CONTRIBUTING.md:104-110`).
- Never skip, delete, or loosen an existing case to reach green
  (`AGENTS.md:37`).
- Build and `verify` run sequentially only; they contend for the same outputs
  (`AGENTS.md:31`).
- One new locale key, added to `en`, `zh-Hans`, and `zh-Hant` in the same commit
  as the code that uses it (`AGENTS.md:50`).
- No token or tokenized URL in any message, log, or fixture (`AGENTS.md:46`).
- Files, comments, and docs in English (`AGENTS.md:54`).
- `dist/`, tarballs, and test artifacts stay out of commits
  (`CONTRIBUTING.md:155`).
- The running host on port 62917 belongs to the user; the main checkout's
  `dist/` is not rebuilt during this work.

## File structure

New:

- `packages/editor/src/host-error.ts` — pure host-error-code to localized copy.
- `packages/editor/src/host-error.test.ts` — Vitest, jsdom package.
- `e2e/load-error.spec.ts` — Playwright, tag `@feature:editor-load-error`.

Modified:

- `packages/host/src/server.ts` — `deckUnreadable()` carries `filePath`.
- `packages/host/test/server.test.ts` — exact payload assertion (cases at 1235,
  1265 and the directory case at 1474).
- `packages/editor/src/api.ts` — `fetchDeck` reads the payload;
  `DeckAuthError` gains `code` and `filePath`.
- `packages/editor/src/api.test.ts` — new cases; the raw-body case stays.
- `packages/editor/src/App.tsx` — boot catch branches by code;
  `openErrorMessage` delegates.
- `packages/editor/src/i18n/messages/en.ts`, `zh-Hans.ts`, `zh-Hant.ts` —
  `path.unreadableAt`.
- `docs/features.json` — `editor-load-error`.
- `docs/architecture.md` — one sentence on load-failure copy.

Untouched on purpose: `packages/cli`, `packages/mcp`, `packages/renderer`,
`packages/core`, `packages/runtime`, contract rules, host auth and cookie
handling.

## Task 1: Host payload names the deck

Files: `packages/host/src/server.ts:411-416`, `packages/host/test/server.test.ts`.

1. RED — extend the existing `deck-unreadable` assertions to expect
   `filePath`, and run the host lane:

   ```bash
   npm run test -w @htmlppt/host
   ```

   Confirm the failure is the missing field, not a fixture problem.
2. GREEN — add `filePath` to the object returned by `deckUnreadable()`. The
   value is the host's own bound path, already in scope at that call site; do
   not re-resolve it.
3. Confirm the `not-found` vs `deck-unreadable` split at `server.ts:640-652` is
   untouched, and that `POST /api/open` success/conflict shapes are unchanged.
4. Focused loop: `npm run loop -- test host:server`.

## Task 2: Pure code-to-copy mapping

Files: `packages/editor/src/host-error.ts` (new),
`packages/editor/src/host-error.test.ts` (new), the three locale catalogs.

1. Add `path.unreadableAt` to all three catalogs in one step, with the `{path}`
   placeholder, before writing code that references it.
2. RED — write `host-error.test.ts` covering:
   - `deck-unreadable` with `filePath` → `path.unreadableAt` naming the file;
   - `deck-unreadable` without `filePath` → existing `path.unreadable`;
   - `not-found`, `invalid-deck`, `unauthorized`, `host-closing`,
     `invalid-path`, `unsupported-extension` → their existing keys;
   - `deck-already-open` → origin only, never a tokenized URL;
   - unknown code, status 503 → `common.loadFailed` plus the status, and no
     substring of a JSON body;
   - no message body at all → same fallback.
   Run `npm run loop -- test packages/editor/src/host-error.test.ts` and confirm
   it fails on the missing module.
3. GREEN — implement the smallest pure function; no `fetch`, no DOM, no
   `App.tsx` import (`CONTRIBUTING.md:147` prefers pure functions here).
4. Move the `openErrorMessage` switch body (`App.tsx:536-558`) conceptually into
   the helper, keeping every existing output identical so current open-flow
   assertions do not need edits.

## Task 3: `fetchDeck` carries the code

Files: `packages/editor/src/api.ts:36-52`, `packages/editor/src/api.test.ts`.

1. RED — add cases asserting `fetchDeck` rejects with `code === 'deck-unreadable'`
   and `filePath` set when the host returns the Task 1 payload, that a 401
   yields `code === 'unauthorized'`, and that a 500 with a non-JSON body yields
   an empty `code` without leaking the body. Run the editor package and confirm
   only the new cases fail.
2. GREEN — parse the payload the same way `openDeck` already does
   (`api.ts:153-167`), keeping the "never fall back to the raw body" rule
   (`api.ts:162-164`). Add `code` and `filePath` to `DeckAuthError`; keep the
   existing `status` field and the class name.
3. Do not change `fetchDeck`'s success shape, so every existing caller is
   unaffected.

## Task 4: Boot catch branches by code

Files: `packages/editor/src/App.tsx:1860-1888`, `App.tsx:4497-4502`.

1. RED — unit test that a `deck-unreadable` boot failure produces the mapped
   copy while still entering host mode, and that a 401 still produces the
   unchanged empty-document recovery. If a boot-effect unit test cannot reach
   `App` without the host, prove it in Task 5 E2E instead and say so in the PR
   rather than weakening the assertion.
2. GREEN — split the `cause.status >= 500` branch at `App.tsx:1868-1879`:
   `unauthorized`/`forbidden-origin` keep today's path; other host codes enter
   host mode and surface `hostErrorMessage(...)`; the hostless case at
   `App.tsx:1880-1882` stays byte-for-byte.
3. Replace the stored `toMessage(cause)` display path at `App.tsx:4497-4502`
   with the mapped copy, leaving `slideOpError` and `exportError` untouched.
4. Keep the path field enabled so rebinding works; do not add a new affordance.

## Task 5: E2E reproduction and feature matrix

Files: `e2e/load-error.spec.ts` (new), `docs/features.json`.

1. Register `editor-load-error` as `planned`, then write the spec using
   `startCliHost` (`e2e/helpers.ts:87`) the way `e2e/recovery.spec.ts` does,
   against a real temp deck and the real CLI binary:
   - open the host, assert the deck renders;
   - delete the deck file, reload, assert the visible bar names the file and
     contains no `(500)`;
   - type the deck's new location into the path field, assert it loads — this is
     the manual recovery verified on 2026-10-29;
   - assert the same copy under `zh-Hant` and `zh-Hans`, using the two
     mechanisms `e2e/i18n.spec.ts` already proves: `test.use({ locale })` for
     browser-language detection and the `locale-select` control for a manual
     choice.
2. Confirm the spec fails against pre-fix code for the intended reason, then
   flip the id to `active`.
3. `npm run loop -- e2e e2e/load-error.spec.ts` while iterating; the real gate
   runs in Task 6.

## Task 6: Docs, gates, PR

1. `npm run build`, then exercise the manual path from `CONTRIBUTING.md:52-63`
   with a throwaway deck in a temp directory: `new`, `validate`, `open
   --no-browser`, delete the file, reload, read the message. Never point it at
   the user's deck.
2. `npm run lint`, `npm run lint:deps`, `npm run typecheck`, `npm run test:unit`,
   `npm run test:matrix`, then `npm run verify:fast`.
3. One full `npm run verify` alone on the final HEAD (`CONTRIBUTING.md:64`,
   `AGENTS.md:18`).
4. `docs/architecture.md` gets one sentence on load-failure copy; `README.md`
   needs no change because no command, contract attribute, or MCP tool moves.
5. Commit as `fix(editor): name the deck when a load fails`, body explaining the
   moved-deck incident, with `Tests:` lines naming the commands that actually
   ran and the SHA under test (`CONTRIBUTING.md:157-180`).
6. Push the branch only on the user's go-ahead for this round, open the PR, then
   watch the hosted CI matrix on the newest run and report job-by-job status.
   Propose merge only on an all-green matrix (`AGENTS.md:24-25`, `AGENTS.md:33`).

## Acceptance mapping

| Spec criterion | Proof |
| --- | --- |
| 1 names the file, no `(500)` | Task 2 unit, Task 5 E2E |
| 2 all three locales | Task 2 unit, Task 5 E2E locale cases |
| 3 401 behavior unchanged | Task 4 unit, existing host tests |
| 4 hostless standalone unchanged | existing `api.test.ts` + `App` cases, unmodified |
| 5 path field recovers a moved deck | Task 5 E2E rebind step |
| 6 no token in `deck-already-open` | Task 2 unit, existing `bootstrapOrigin` rule |
| 7 autosave/conflict/live-sync green | Task 6 full `verify`, hosted E2E lane |

## Status as of 2026-10-29

Every command below was run with the pipeline exit code preserved; the numbers
are observed output, not expectations.

- Task 1 — done. RED: `1 failed | 66 passed | 1 skipped` on
  `test/server.test.ts`, failing on the missing `filePath`. GREEN after adding
  the field; `@htmlppt/host` then `6 passed (6)`.
- Task 2 — done. RED: `Failed to resolve import "./host-error"`. GREEN: editor
  `37 passed (37)`. `path.unreadableAt` added to all three catalogs;
  `openErrorMessage` and `bootstrapOrigin` moved into `host-error.ts`.
- Task 3 — done. RED: three `expected undefined to be ...` assertion failures.
  GREEN: `api.test.ts` passes.
- Task 4 — done with the deviation recorded in spec section 7: the mapping is
  applied in `use-deck-controller.ts`'s `load` catch. The extra
  `openDeckAtPath` guard relaxation is proven by experiment: restoring the
  original guard makes the E2E rebind assertion fail, keeping it makes the suite
  pass.
- Task 5 — done. `editor-load-error` registered as `active`, spec executed with
  `3 passed (17.6 s)`. Playwright 1.64.1 needs `chromium_headless_shell-1248`;
  it was installed with `NODE_EXTRA_CA_CERTS` set to a bundle exported from the
  Windows certificate stores, because the corporate proxy intercepts the CDN and
  Node does not read that store. Verification stayed enabled.
- Task 6 — partial. Passed: `lint`, `lint:deps`, `typecheck`, `test:matrix`
  (`25 active, 26 tagged`), `@htmlppt/editor` unit, and all four integration
  lanes (`host 6`, `mcp 7`, `cli 2`, `renderer 1`). `npm run verify:fast` cannot
  pass on this machine because the core unit lane needs the missing browser, so
  the single full `npm run verify` this plan requires has **not** been run.
  Manual exercise used an isolated host (temp `HTMLPPT_HOME`, port 63193) and
  showed `Could not read C:\Users\liangha\AppData\Local\Temp\hp-verify\decks\a.html.
  Restore the file, or open another deck above.` with the status `Load failed`.
- Not started: nothing else in this plan. The autosave guard from spec section 6
  remains a follow-up.

## Status as of 2026-12-10

- Rebased onto `6f2f2c8`, the head that renamed the product to `htmlcraft`
  (`HTMLCRAFT_HOME`, `HTMLCRAFT_URL`, CLI prose). Conflicts were limited to
  `packages/host/src/server.ts` (main already interpolated the path into the
  unreadable message and renamed the command in it; the branch adds the
  `filePath` field) and `docs/features.json` (two appended feature entries).
  `packages/editor/src/i18n/messages/*` merged cleanly.
- Second guard site found and fixed. The 2026-10-29 change relaxed only
  `openDeckAtPath`; `pickDeck` carried the same `conflict || error` return, so
  the chooser button next to the error still refused a moved deck. Both sites now
  use one condition. `saveNow` is safe in that state because it returns when no
  master document is loaded, and a load failure keeps the master it already had,
  so the file it writes is real content rather than an empty document.
- `e2e/load-error.spec.ts` runs `4 passed (30.4 s)`. The added case drives the
  hidden-input chooser fallback and fails at `errorBar` count `1` with the
  original guard restored, so the coverage is discriminating.
- Environment notes. `npm install` here runs on npm 9.8.1, which strips the
  `libc` arrays the shipped lockfile carries; that churn is reverted and stays
  out of the change. One run of the suite showed `Host did not start in time`
  from the 15 s helper timeout; the rerun of the same file passed all four cases.
