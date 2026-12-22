# Changelog

## 1.1.0 — unreleased

Released together with extension 1.1.0; the release-table row in INSTALL.md is added when it is tagged.

**Follows Lean**
- Built for Lean v4.37.1, with Mathlib v4.37.1 and ProofWidgets v0.0.123 (was v4.32.2 / v0.0.105). The playground's WebAssembly engine stays on v4.32.2.
- A weekly job moves Ramify to each new Lean release (with Mathlib's matching tag and the ProofWidgets it pins), builds the package, elaborates the demo and the tour, and opens a pull request (`scripts/bump-toolchain.sh`, `.github/workflows/toolchain-bump.yml`). INSTALL.md lists which release is built for which Lean.

**The tree**
- Programs draw as trees too: `def`, `instance` and `abbrev` go through the term walk, and `do` blocks draw as a spine.
- A legibility pass: bold targets, the path to the cursor, and hypotheses that say which step introduced them.
- VS Code's own idioms: codicons, the editor's squiggles for diagnostics (no left ribbon), its context menu and check menus, a lightbulb with Quick Fix and Refactor, and a docked status band with Restart File.
- Name the cases: a Quick Fix that writes `cases … with | tag names =>` for an unnamed `cases` or `induction`, checked by the live server.
- One appearance: the classic skin is gone.
- Fold chevrons, a hop chip, and brief mode keeps the statement of a `have`.
- Scrolling: no hover while the tree scrolls, and panning runs off the main thread.
- `exact?`, `apply?` and `rw?` offer what they found as a Quick Fix on their step (`Write what exact? found`), checked by Lean before it is written.
- An open goal's `+` is now a slot for the next step: an empty tactic box with a blinking caret, hung from the goal, in place of the small dashed chip.
- Paperproof is no longer a dependency. Its parser is adapted into Ramify (`lean/ProofTreeParse.lean`, MIT, credited in NOTICE), so an install pulls only ProofWidgets; the trees are byte-for-byte the same.
- Long files: the server keeps the last few proofs, lints and traces per file instead of one, and a proof's payload carries only its own diagnostics, so a message elsewhere in the file no longer re-harvests the proof under the cursor.

**Settings that stay**
- The lens no longer hides tabs, breadcrumbs, the minimap and sticky scroll: it did so by changing four user-level settings, which a crash or a second window could leave changed. `ramify.lensHideChrome` is gone; a strip an older version left behind is repaired on start.
- Layout, context, comments, width and the reading options are now settings (`ramify.view.*`, `ramify.reading.*`, `ramify.diagnostics.autoOpen`), so a choice made in the tree persists across windows and sessions.

**The extension**
- Warns when the project's Ramify Lean package and the extension are different versions, and offers to install the extension the package came with.
- The model features default to `claude-haiku-5-5`.
- Publishes the theme the window actually shows, not `workbench.colorTheme`.

**On the web**
- The playground: a theorem, a source pane that is the source of truth, and the tree beside it, in the browser with nothing installed. Optional live Lean (a one-time ~47 MB download) checks any tactic with real Lean compiled to WebAssembly; elsewhere the playground answers from steps computed in advance.
- The landing page shows the playground as a picture that links to it (`playground.html?start=almost`, also `solved`: the theorem's own proof, all but its last line); nothing on the index is live. Its prose is one plain headline, a button on each picture and the cards' titles; long card titles are shortened in `demos/site.txt`. The index is set in Averia Serif Libre (self-hosted, OFL), with centred blue titles and nothing boxed. Its gallery shows three proofs and a pile of the rest that opens on a click.

**The static viewer**
- Proofs can be published as a static website, or as one self-contained HTML file, that draws the same tree as the infoview with no Lean server: hovers, comments, diagnostics, every layout and reading option, and a coloured source pane beside the tree that the tree follows. Lean runs once, on the author's machine (`web/scripts/publish.mjs`); see `docs/viewer.md`.
- `ppharness --widget-data` emits what only the widget carried before (diagnostics, tactic tokens, the declaration header, tagged goals and token hovers), from the same harvest functions the widget calls.
- The `?` panel no longer mentions model polish, flag writes or the frontier chips where they cannot be used.

## 1.0.0 — 2026-09-28

The first stable release. The 0.0.x releases were pre-release builds; there is no upgrade path to describe from them beyond installing this one.

**The tree**
- A Lean proof drawn as a tree of goals and tactics, live in the VS Code infoview, following the cursor; every tree starts from Paperproof's parser (see NOTICE).
- Four layouts — stacked, spine, tracks, wide — with a width setting, calc chains drawn as ledgers, and recovery for failed tactics, term-mode proofs and an empty `:= by`.

**Reading**
- Cuts: hide a goal's subtree with `−`, skip a step with `◌` (a break in the line and a caption say what went), `.fold` and `.none` in the source seed them, ⌥-click on the rail's `−` / `+` to fold or unfold every branch.
- Marks: an ordered reading of a proof (`.mark` in the source, or your own from the corner nub), stepped with `<` and `>`.
- Narration: one templated sentence per tactic, folded up the tree; optional model polish, off by default.
- Context breadth, brief labels, hypothesis origins, and what `simp`, `grind` and `aesop` used.
- Undo on bulk view actions: Reset tree, collapse all, expand all and clear temporary marks each offer an Undo button in their toast.
- Clear temporary marks from the Marks panel (source `.mark`s stay); Reset tree clears them too.
- The Marks counter stays on its node: it appears at the free end of the status bar, so nothing else shifts when the first mark is dropped.
- Dismissed errors stay dismissed: the message strip reopens only for an error you have not already put away.

**Keyboard and calm**
- Keyboard access to frontier chips (also in the `⋯` menu), to selection (Shift+↑/↓ then the pill's chips), and to a calc ledger's rows.
- A calmer hover bar (one pill) and diagnostic ribbons (thinner, with a faint wash); warnings have their own colour.

**Editing**
- Type a tactic into a node, add one to an unsolved goal, stub with `sorry`, grow a `calc`, edit comments, delete a step, undo. Every edit is an ordinary editor edit.

**Restructuring, each checked by Lean before it is offered**
- Inline a single-use `have`, or pull a `(by …)` out as one (then Rename Symbol); replace a closing run with one automation tactic, or write out what it used; rename a hypothesis to Mathlib's convention; the by-contradiction analysis; a model that may only choose among these (off by default).

**Errors**
- Clearer messages: a failed model request points at Ramify: Set model API key, a silent extension says to check the Ramify output channel, and a rejected proof tree suggests Restart File.

**Lints and diagnostics**
- Mathlib's own linters, with a fix where one edit is enough; diagnostics on the node, a count on the status bar and a message strip.

**The extension**
- The lens, show in source, hover highlights, undo/redo from the tree, theme-accurate colours, experience presets (`beginner`, `intermediate`, `expert`) and hover-bar settings, each settable per workspace folder. The lens hides tabs, breadcrumbs, the minimap and sticky scroll through user settings while it is open (`ramify.lensHideChrome` turns this off).

**Accessibility**
- The tree is keyboard-operable: `Tab` into it, `↑` `↓` `Home` `End` move through the boxes, `→` and `←` open or fold a goal (else step in or out), `Enter` goes to the source, `F2` edits a tactic, `⇧F10` opens a node's moves menu. A focus ring shows the box you are on.
- Status-bar panels and the `⋯` menu are keyboard-operable with proper menu roles; toasts are announced by screen readers; the `?` panel is a dialog with a "Reading this" section.
- Text contrast meets WCAG AA in the default light and dark themes; scrolling is not eased under `prefers-reduced-motion`.

**Performance**
- Proofs of a thousand tactics or more open in tens of milliseconds in the compact layouts. The wide layout switches to a faster packing above about 200 tactics (it was two seconds at 1000); smaller proofs draw exactly as before. Very long proofs (more than 6000 steps) no longer overflow the stack.
- Completing a lemma name while typing into a node takes 1–40 ms instead of about 800 ms on a Mathlib file; the index is built in the background when the first proof tree loads (a few seconds).

**Hardening in 1.0**
- A render error in the tree draws a message and a retry instead of blanking the infoview; failed edits are reported instead of dropped.
- The extension treats every request file as untrusted: size cap, shape checks, document ownership, an allowlist for the settings it will write back, and a watcher that recovers from errors.
- The extension's request files (in `~/.proof-tree-companion`) are written atomically (and found through `USERPROFILE` where `HOME` is unset); model requests are capped and answered by one window.
- Lean side: one-click automation (`⇓`) gives each candidate a heartbeat budget, so `aesop` or `grind` on a run they cannot close gives up instead of holding the server; a superseded counterfactual elaboration is cancelled; the tree cache notices a change in the diagnostics themselves, not only their number; a file with nothing elaborated yet answers "no proof here" instead of an error; a rewrite check refuses edits outside the declaration.
- The extension activates on startup, so the editor settings the lens changed are restored after a crash in any window.
- CI: typecheck, lint, offline probes, a stale-bundle check, the Mathlib-free package build, the tour, packaging, and a check that every setting is documented; `npm test` runs the same gate locally, including a behaviour fingerprint of the layout engine. `scripts/sync-main.sh` prepares the install branch.
- Docs: supported versions, uninstall, security notes, contributing guide; the dependency is pinned to `v1.0.0`.

**Under the hood**
- A simplify pass before 1.0, with the behaviour fingerprint unchanged: one post-order walk, one move gate and look table, one reading-options table and override hook, one request-handler shape in the extension, shared string and hash helpers. The extension now writes every theme-file setting per workspace folder (not only the experience level and hover bar), a `tryClose` answer is keyed on its candidate list and can be cancelled, and `vsce` is pinned to 4.0.0 in CI and `package.sh`.
