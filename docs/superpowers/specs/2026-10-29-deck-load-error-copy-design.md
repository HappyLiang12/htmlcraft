# Deck load error copy — design

Date: 2026-10-29
Status: awaiting approval
Branch: `fix/deck-unreadable-error` from `main` e8eeab8

## 1. Problem

When the host cannot read the deck it is bound to, the editor shows the bare
string `Failed to load deck (500)`. That string is generated in the editor, not
by the host, and it discards the one piece of information that makes the
failure actionable: which file could not be read.

Reproduced on a live host on 2026-10-29. The bound deck had been moved out of a
deleted `dist-marp\` directory, so `GET /api/deck` answered:

```json
{"error":"deck-unreadable",
 "message":"Could not read C:\\Users\\…\\dist-marp\\agent-registry-options.html. Restore the deck file or stop the host with \"htmlppt stop\"."}
```

The host's payload is correct and actionable. The editor throws it away.

### 1.1 Where the copy is lost

- `packages/editor/src/api.ts:46-52` — `fetchDeck()` checks `response.ok` and
  throws `DeckAuthError(response.status)`. It never reads the body, so the
  error code and message are gone at the source.
- `packages/editor/src/api.ts:39-43` — the constructor synthesizes
  `Failed to load deck (${status})`, which is the only text that can reach the
  user.
- `packages/editor/src/use-deck-controller.ts:479-481` — the `load` action
  catches and stores `status: 'load-error'`, `error: toMessage(cause)`.
- `packages/editor/src/App.tsx:4497-4502` — the visible error bar renders
  `[error, slideOpError, exportError].filter(Boolean).join(' · ')`, so
  `Failed to load deck (500)` is what the user reads.

### 1.2 Two secondary defects in the same path

- The message is untranslated English inside a localized app, while
  `AGENTS.md:50` requires UI copy to live in the typed locale catalog. The
  toolbar already has `common.loadFailed` in all three locales, and
  `path.unreadable` already exists in all three (`en.ts:46`, `zh-Hans.ts:48`,
  `zh-Hant.ts:48`).
- `packages/editor/src/App.tsx:1868-1879` routes every status `>= 500` into the
  same branch as a 401 and then calls `actions.load()` with no deck, which
  renders an empty editable document. A 401 (stale cookie) legitimately wants
  that recovery path; a `deck-unreadable` 500 does not — it silently replaces
  the user's deck with a blank one in their mind, and the autosave hazard that
  creates is recorded in section 6.

### 1.3 What this incident is not

Not a defect in the newly merged PR #11 or #12, and not a host bug:
`packages/host/src/server.ts:411-416` returns the right code, message, and
status. Recovery was proven by `POST /api/open` against the deck's new
location: the store entry moved from key `22bc71f4…` (sha256 of the dead path)
to `ede924ae…` (sha256 of the live path), `GET /api/deck` returned 200, and the
revision became `6160ec6d…`, matching the file's own content hash.

## 2. Goals and non-goals

Goals:

- A deck load failure names the deck it failed on, in the user's language.
- One shared, unit-tested mapping from host error code to localized copy, used
  by both the boot load and the path-field open.
- The raw response body never reaches the screen, keeping the rule asserted in
  `packages/editor/src/api.test.ts:152` and the token rule at
  `AGENTS.md:46`.
- The path field stays usable, because rebinding is the documented recovery for
  a moved deck.

Non-goals:

- Not an autosave guard for the empty-document case (section 6, follow-up).
- No change to `deckUnreadable()`'s status code or to host auth, cookie, or
  token handling (`AGENTS.md:46`).
- No change to `401`/`403` recovery behavior, conflict banners, live sync,
  export, or standalone upload/download mode.
- No rename of `DeckAuthError` in this change; the misleading name is noted in
  section 6 instead.

## 3. Design

### 3.1 Host payload gains `filePath`

`packages/host/src/server.ts:411-416` returns `{ error, message }` with the
path embedded in prose. Add the structured field:

```ts
{ error: 'deck-unreadable', message: '…', filePath: string }
```

`POST /api/open` already returns `filePath` on success and on `conflict`
(`server.ts:511`, `App.tsx:1730` compares it), so the field is not a new
concept for this API. Per `AGENTS.md:38`, a shared payload change updates every
consumer's exact assertion in the same commit; the consumers named in section 5
are the full set found by searching for `deck-unreadable`.

### 3.2 `fetchDeck` carries a code and a path

`api.ts` mirrors the existing `DeckOpenError` shape (`api.ts:133-169`): parse
the payload, keep `status`, `code`, and `filePath`, and leave `message` empty
when the payload has none. `DeckAuthError` keeps its name in this change and
gains those two fields, so callers can branch on the code without seeing the
body.

The class name stays because renaming an exported symbol is a second logical
change (`AGENTS.md:37`, one logical change per commit).

### 3.3 One code-to-copy table

Extract the switch already living inside `openErrorMessage`
(`App.tsx:536-558`) into a pure module so both flows use it and it is unit
testable without rendering `App`:

- New `packages/editor/src/host-error.ts`:
  `hostErrorMessage({ code, status, filePath }, t): string`.
- `deck-unreadable` with a `filePath` → new key `path.unreadableAt` =
  `Could not read {path}. Restore the file, or open another deck above.`
- `deck-unreadable` without one (older host, or body absent) → existing
  `path.unreadable`.
- `not-found` → `path.notFound`; `invalid-deck` → `path.invalidDeck`;
  `unauthorized` → `path.unauthorized`; `host-closing` → `path.hostClosing`;
  `deck-already-open` → the existing origin-only rule (`App.tsx:552-556`,
  `bootstrapOrigin` at `App.tsx:526-534`), which must keep stripping the token.
- Unknown code or no JSON → `${t('common.loadFailed')} (${status})`. This is the
  fallback that replaces the current raw `Failed to load deck (500)`.
- `App.tsx` `openErrorMessage` delegates to the helper; its behavior is
  unchanged, so the existing open-flow tests stay green as written.

One new key per locale (`en`, `zh-Hans`, `zh-Hant`) with a `{path}`
placeholder — required because `zh-Hans` and `zh-Hant` are not derived from
`en`.

### 3.4 Boot catch keeps recovery reachable

`App.tsx:1868-1879` currently treats 401, 403, and every 5xx alike. Split it:

- `unauthorized` / `forbidden-origin` → unchanged: host mode plus an empty
  document, because refreshing or re-opening is the documented fix for a stale
  cookie.
- Any other host code (`deck-unreadable` included) → host mode, empty document,
  and the mapped message rendered in the existing error bar (`App.tsx:4497-4502`),
  with the path field left enabled.
- No host at all (a 404 on `/api/deck`, a network failure) → the current
  standalone fallback at `App.tsx:1880-1882` stays exactly as is.

The empty document is deliberately kept in this change: removing it is the
autosave-guard work in section 6, and doing both at once would mix two logical
changes.

## 4. Acceptance criteria

1. Missing deck at boot → the error bar shows the localized
   `path.unreadableAt` copy naming the file; it contains no `(500)` and no JSON
   fragment.
2. Same state in `en`, `zh-Hans`, and `zh-Hant`.
3. Stale-cookie 401 → behavior and copy unchanged (`path.unauthorized`).
4. Hostless static build → still lands in standalone mode with the launcher.
5. Path field usable after (1), and rebinding to a valid deck loads it — the
   manual recovery proven in section 1.3.
6. `deck-already-open` never prints a tokenized URL, only the origin.
7. Autosave, revision conflict, live-sync, and reload recovery stay green.

## 5. Testing

- RED first, per `AGENTS.md:18` and `CONTRIBUTING.md:104-123`; each behavior
  test is confirmed failing against pre-fix code before implementation.
- `packages/host/test/server.test.ts` (existing cases at 1235 and 1265 assert
  the `deck-unreadable` payload) → add `filePath` to the exact assertion.
- `packages/editor/src/api.test.ts` → `fetchDeck` exposes `code` and `filePath`,
  and the raw body never surfaces; the existing "never exposes a raw error
  body" case must still pass.
- `packages/editor/src/host-error.test.ts` (new) → the whole code table, the
  `filePath`-missing fallback, the unknown-status fallback, and the
  `deck-already-open` origin-only rule.
- `e2e/load-error.spec.ts` (new), tag `@feature:editor-load-error`, built on
  `startCliHost` (`e2e/helpers.ts:87`) the way `e2e/recovery.spec.ts` uses it:
  open a real host, delete the deck file, reload, assert the naming copy, then
  rebind through the path field and assert the deck loads.
- `docs/features.json` → register `editor-load-error` as `planned`, confirm the
  failing test, then flip to `active` (`CONTRIBUTING.md:123`).
- Gates: `npm run loop` for the focused files, then `npm run verify:fast` before
  the commit, then one full `npm run verify` alone on the final HEAD before the
  PR (`CONTRIBUTING.md:64-65`, `AGENTS.md:18`). Hosted CI on the pushed SHA is
  authoritative; local green is not a release claim (`AGENTS.md:32-33`).

## 6. Risks

- **Payload change blast radius.** Adding `filePath` touches host tests and any
  consumer asserting the exact body. Mitigation: search covered all of
  `packages/host`, `packages/mcp`, `packages/cli`, and the package smoke before
  this spec was written; the plan lists each edit.
- **Empty-document autosave hazard, unchanged here.** With a blank document in
  host mode, if the user restores the missing file and then types, autosave can
  write a blank deck over the restored file. This exists today and is not made
  worse; the follow-up is to suppress autosave until a deck has loaded. Not
  started.
- **Path disclosure.** The message now names a local file path on the user's own
  screen. It is the deck they opened, never a token, and `bootstrapOrigin` keeps
  stripping tokenized URLs (`App.tsx:526-534`). Flagging it because
  `AGENTS.md:46` treats the token as a capability secret.
- **Locale drift.** A single new key must land in all three catalogs in the same
  commit, or `zh` users see the English fallback.
- **Open question for approval:** whether the host should also add `filePath` to
  the 401 page path, which today is HTML rather than JSON. Not in scope;
  awaiting direction.

## 7. Implementation notes, as built 2026-10-29

Deviations from section 3, recorded here so the document matches the branch:

- The mapping is applied in `use-deck-controller.ts`'s `load` catch, not in the
  `App.tsx` boot catch. That catch is where the displayed string is created, and
  the controller already localizes its own error text (`translate`), so the boot
  catch needed no change and the empty-document recovery for 401 stayed
  untouched. `App.tsx`'s `openErrorMessage` now delegates to the shared table,
  which removes the duplicate switch and the duplicate `bootstrapOrigin`.
- Verification of acceptance criterion 5 exposed a second blocker that section 3
  did not know about: `App.tsx` `openDeckAtPath` returned before the request
  whenever `state.error` was set, which is exactly the load-failed state. The
  guard now blocks only on a conflict or a non-`load-error` failure. This is
  outside the originally approved scope and is unverified in a browser: the
  local environment cannot focus or type in the field, so the reasoning is
  program-level, not observed.
- Acceptance criteria 1 through 7 are green locally. Criterion 1 and 3 are also
  observed in a real browser: an isolated host (temporary `HTMLPPT_HOME`, port
  63193) showed `Could not read …\a.html. Restore the file, or open another deck
  above.` with the toolbar status `Load failed`.
- The `openDeckAtPath` guard relaxation is proven, not inferred. With the guard
  restored to its original one-line form, `e2e/load-error.spec.ts` fails at the
  rebind assertion (`errorBar` resolves to 1 element where 0 was expected); with
  the relaxation, all three specs pass. The host itself never refused: the
  blocked request was client-side, before `POST /api/open`.
- A third pass over the same defect class (2026-12-10, after rebasing onto the
  `htmlcraft` rename) found a second copy of that guard: `pickDeck` returned on
  any `state.error` too, so the chooser button in the same toolbar row as the
  error also refused a moved deck. It now shares the `openDeckAtPath` condition.
  Acceptance criterion 5 therefore covers both recovery affordances, and
  `e2e/load-error.spec.ts` carries a fourth case for the chooser.
- `e2e/load-error.spec.ts` runs `3 passed (17.6 s)` and `editor-load-error` is
  therefore registered `active` in `docs/features.json`. The count is superseded
  by the chooser case in the bullet above, which makes it four.
- Environment note: Playwright 1.64.1 needs `chromium_headless_shell-1248`,
  which this machine lacked, and the download was intercepted
  (`SELF_SIGNED_CERT_IN_CHAIN`). Windows already trusts the chain, so the fix is
  `NODE_EXTRA_CA_CERTS` pointed at a bundle exported from the local machine
  certificate stores; TLS verification stays on.
