import Lean
import ProofTreeParse
import ProofTreeComments
import ProofTreeRecover

/-! # Wire v2 (PROTOTYPE): the proof as a tree, each fact said once

The current wire is Paperproof's shape: a flat `steps` list in which every
goal carries its whole printed context, plus ~20 sidecars keyed by
`position.start`. This module re-states the SAME harvest as one normalised
object (owner's ask, 2026-12-22, "the most perspicuous shape"):

* `hyps`  — every hypothesis printed ONCE; `from` is the step that introduced
  it (B2's `hypOrigins`, folded in), absent for the statement's own binders.
  A variable whose print changes later (an instantiated metavariable) gets a
  second entry with `of` naming the first.
* `goals` — every goal once, its context a list of `hyps` indices. Of several
  prints of one goal, the one with fewest metavariables wins (the client's
  `goalIndex` rule).
* `steps` — in SOURCE order. `on` is the goal a step works on, `makes` the
  goals it leaves, `spawns` the obligations it opens beside them; `reads` is
  `tacticDependsOn` as `hyps` indices; `kind` folds in recovery's `recovered`;
  `split` folds in B5's `branches`. `span` is the TIGHT source range (the
  delete slot's); `rawStop` is the parser's own stop where it differs (it
  takes the trailing trivia, and for a macro step such as `intro p q h` it is
  the INNER node's end, which is shorter).
* ids come from source order (`g0`, `s0`, …), never mvarIds.

Nothing reads it yet: `ppharness --wire2` emits it beside the old record, and
`web/probe/wire2.mjs` expands it back to the old shape and checks that
`proofToTree` draws the same tree from both. The other sidecars (comments,
slots, calc, ledgers, the widget-only groups) are untouched for now. -/

open Lean ProofTree.Parse

namespace ProofTree.Wire

structure Hyp where
  name  : String
  type  : String
  value : Option String := none
  /-- `"proof" | "data" | "universe"` (Paperproof's `mayBeProof`). -/
  kind  : String
  /-- The step that introduced it; absent for the statement's binders. -/
  «from» : Option String := none
  /-- A later print of the same variable as hyp `of`. -/
  «of»  : Option Nat := none
  deriving ToJson

structure Goal where
  id   : String
  /-- The case tag (`left`, `succ`, …); absent where Lean has none. -/
  name : Option String := none
  type : String
  ctx  : Array Nat
  deriving ToJson

structure Arm where
  tag      : Option String := none
  binders  : Option (Array String) := none
  pattern  : Option String := none
  goal     : Option String := none
  deriving ToJson

structure Split where
  form     : String
  «on»     : Option String := none
  withAlts : Option Bool := none
  arms     : Array Arm
  deriving ToJson

structure Step where
  id      : String
  «on»    : String
  kind    : String
  text    : String
  span    : Array Nat
  rawStop : Option (Array Nat) := none
  makes   : Array String
  spawns  : Option (Array String) := none
  reads   : Option (Array Nat) := none
  split   : Option Split := none
  deriving ToJson

structure Decl where
  name : Option String := none
  span : Option (Array Nat) := none
  deriving ToJson

structure Payload where
  v     : Nat := 2
  decl  : Decl
  hyps  : Array Hyp
  goals : Array Goal
  steps : Array Step
  deriving ToJson

/-- A built payload and the two lookups the sidecar fold needs: a step id by
the `position.start` every per-step sidecar is keyed on (the FIRST step at
that start), and a `g` id by the goal id a sidecar spells. -/
structure Built where
  payload : Payload
  stepAt  : Std.HashMap (Nat × Nat) String
  goalAt  : Std.HashMap String String
  /-- A hypothesis index by the fvarId it was printed for: its FIRST entry,
  the one a later print's `of` names. What the rich goals' `fvarIds` become. -/
  hypOf   : Std.HashMap String Nat

private def posLt (a b : Lsp.Position) : Bool :=
  a.line < b.line || (a.line == b.line && a.character < b.character)

private def pt (p : Lsp.Position) : Array Nat := #[p.line, p.character]

private def nonEmpty {α} (xs : Array α) : Option (Array α) :=
  if xs.isEmpty then none else some xs

/-- Build the v2 payload from one declaration's finished harvest: the parsed
and recovered steps and goals (`allGoals` in the order the wire has always
listed them, `HashSet.toList`, so both wires number orphan goals alike), and
the sidecars v2 folds in. -/
def build (steps : List ProofStep) (allGoals : List GoalInfo) (branches : Array BranchInfo) (origins : Array HypOrigin)
    (recovered : Array Recover.RecoveredStep) (slots : Array TacticSlot)
    (declRange : Option Lsp.Range) (name? : Option String) : Built := Id.run do
  -- Steps in source order; ties keep the parser's order.
  let indexed := steps.toArray.mapIdx fun i s => (i, s)
  let ordered := indexed.qsort (fun (i, a) (j, b) =>
    posLt a.position.start b.position.start
      || (a.position.start == b.position.start && i < j))
  let steps := ordered.map (·.2)
  let stepId (i : Nat) : String := s!"s{i}"
  -- The first step at each start owns that start (origins, splits, kinds).
  let mut ownerAt : Std.HashMap (Nat × Nat) Nat := {}
  for h : i in [0:steps.size] do
    let p := steps[i].position.start
    unless ownerAt.contains (p.line, p.character) do
      ownerAt := ownerAt.insert (p.line, p.character) i
  let mut originOf : Std.HashMap String String := {}
  for o in origins do
    if let some i := ownerAt[(o.start.line, o.start.character)]? then
      unless originOf.contains o.id do
        originOf := originOf.insert o.id (stepId i)
  -- Goals: first appearance in source order names them; the print with
  -- fewest metavariables is the one kept.
  let mut goalIdx : Std.HashMap Name Nat := {}
  let mut goalPrint : Array GoalInfo := #[]
  let offer (idx : Std.HashMap Name Nat) (prints : Array GoalInfo) (g : GoalInfo) :
      Std.HashMap Name Nat × Array GoalInfo :=
    match idx[g.id.name]? with
    | some k =>
      if ProofTree.mvarOccurrences g.type < ProofTree.mvarOccurrences prints[k]!.type
      then (idx, prints.set! k g) else (idx, prints)
    | none => (idx.insert g.id.name prints.size, prints.push g)
  for s in steps do
    for g in [s.goalBefore] ++ s.goalsAfter ++ s.spawnedGoals do
      (goalIdx, goalPrint) := offer goalIdx goalPrint g
  for g in allGoals do
    (goalIdx, goalPrint) := offer goalIdx goalPrint g
  let goalId (g : GoalInfo) : String := s!"g{goalIdx.getD g.id.name 0}"
  -- The goal ids the sidecars spell (`_uniq.402`, recovery's `goal_42_9`).
  let goalAt : Std.HashMap String String := goalIdx.fold (init := {})
    fun m n k => m.insert n.toString s!"g{k}"
  -- Hypotheses: one entry per (variable, print).
  let mut hyps : Array Hyp := #[]
  let mut hypAt : Std.HashMap (String × String × Option String × String × String) Nat := {}
  let mut firstOf : Std.HashMap String Nat := {}
  let mut goals : Array Goal := #[]
  for h : k in [0:goalPrint.size] do
    let g := goalPrint[k]
    let mut ctx : Array Nat := #[]
    for hy in g.hyps do
      let key := (hy.id, hy.type, hy.value, hy.isProof, hy.username)
      match hypAt[key]? with
      | some n => ctx := ctx.push n
      | none =>
        let n := hyps.size
        hyps := hyps.push {
          name := hy.username, type := hy.type, value := hy.value
          kind := hy.isProof, «from» := originOf[hy.id]?, «of» := firstOf[hy.id]? }
        hypAt := hypAt.insert key n
        unless firstOf.contains hy.id do firstOf := firstOf.insert hy.id n
        ctx := ctx.push n
    goals := goals.push {
      id := s!"g{k}"
      name := if g.username == "[anonymous]" then none else some g.username
      type := g.type, ctx }
  -- Steps.
  let slotStop (p : Lsp.Position) : Option Lsp.Position :=
    (slots.find? fun sl => sl.start == p).map (·.stop)
  let kindAt (p : Lsp.Position) : String :=
    ((recovered.find? fun rs => rs.start == p).map (·.kind)).getD "tactic"
  let mut out : Array Step := #[]
  for h : i in [0:steps.size] do
    let s := steps[i]
    let p := s.position
    let owns := ownerAt[(p.start.line, p.start.character)]? == some i
    let tight := (slotStop p.start).getD p.stop
    let before := goalPrint[goalIdx.getD s.goalBefore.id.name 0]!
    let reads := s.tacticDependsOn.toArray.filterMap fun fv =>
      (before.hyps.find? (·.id == fv)).bind fun hy =>
        hypAt[(hy.id, hy.type, hy.value, hy.isProof, hy.username)]?
          <|> firstOf[fv]?
    let split : Option Split := if !owns then none else
      (branches.find? fun b => b.stepStart == p.start).map fun b => {
        form := b.form, «on» := b.on
        withAlts := if b.withAlts then some true else none
        arms := b.arms.map fun a => {
          tag := if a.tag.isEmpty then none else some a.tag
          binders := nonEmpty a.binders
          pattern := a.pattern
          goal := a.goalId.bind (goalAt[·]?) } }
    out := out.push {
      id := stepId i, «on» := goalId s.goalBefore
      kind := if owns then kindAt p.start else "tactic"
      text := s.tacticString
      span := pt p.start ++ pt tight
      rawStop := if tight == p.stop then none else some (pt p.stop)
      makes := s.goalsAfter.toArray.map goalId
      spawns := nonEmpty (s.spawnedGoals.toArray.map goalId)
      reads := nonEmpty reads
      split }
  let stepAt : Std.HashMap (Nat × Nat) String :=
    ownerAt.fold (init := {}) fun m p i => m.insert p (stepId i)
  return { stepAt, goalAt, hypOf := firstOf, payload := {
    decl := {
      name := name?
      span := declRange.map fun d => pt d.start ++ pt d.end }
    hyps, goals, steps := out } }

/-- Derived `ToJson` writes `null` for an absent `Option`; v2 leaves the key
out, so an absent fact costs nothing on the wire. -/
partial def dropNulls : Json → Json
  | .obj kvs => Json.mkObj <| kvs.toArray.toList.filterMap fun (k, v) =>
      if v matches .null then none else some (k, dropNulls v)
  | .arr xs => .arr (xs.map dropNulls)
  | j => j

def Payload.json (p : Payload) : Json := dropNulls (toJson p)

/-! ## The sidecars

`fold` moves every plain-data sidecar of a finished v1 record into the payload
`build` made, by what it is ABOUT rather than by a position key:

* about a STEP (keyed by `position.start`) → a field of that step: `lemmas`
  (B3), `trace` (B4), `edit` (the tight edit and its tokens), `ledger` (Part
  E's rows, each row's goal as a `g` id), `calc` (the calc chain);
* about a GOAL (keyed by goal id) → a field of that goal: `calc` (the calc
  relation menu), `holes`;
* about a HYPOTHESIS → `usedBy` on it (D1's `haveUses`, its readers as step
  ids);
* about the DECLARATION or its source text → `decl`: `open` (the empty
  `:= by` block, its goal as a `g` id), `header`, and the positional lists a
  view attributes for itself — `comments`, `slots`, `lints`, `diagnostics`.

Positions become `[line, character]`. Nothing is dropped silently: an entry
whose key names no step or goal lands in `decl.unplaced` under its sidecar's
name, and a sidecar this fold does not know lands in `decl.other`. The
widget's RICH text — `taggedGoals` (Lean's own `InteractiveGoal`, its ids
rewritten to v2's: `remapTagged`), `tokenInfos`, and the static viewer's
`hovers` table their baked tags index — rides apart, under `rich`: it is
display data in Lean's shape, and on the live wire it holds RPC references. -/

/-- `{line, character}` → `[line, character]`, everywhere inside a value. -/
partial def compactPos : Json → Json
  | j@(.obj kvs) =>
    let kv := kvs.toArray
    match kv.size, j.getObjValAs? Nat "line", j.getObjValAs? Nat "character" with
    | 2, .ok l, .ok c => .arr #[toJson l, toJson c]
    | _, _, _ => Json.mkObj (kv.toList.map fun (k, v) => (k, compactPos v))
  | .arr xs => .arr (xs.map compactPos)
  | j => j

private def posOf? (j : Json) (key : String) : Option (Nat × Nat) :=
  match j.getObjVal? key with
  | .ok p => match p.getObjValAs? Nat "line", p.getObjValAs? Nat "character" with
    | .ok l, .ok c => some (l, c)
    | _, _ => none
  | .error _ => none

private def without (j : Json) (keys : List String) : Json :=
  match j with
  | .obj kvs => Json.mkObj <| kvs.toArray.toList.filter (!keys.contains ·.1)
  | j => j

private def arrOf (j : Json) (key : String) : Array Json :=
  match j.getObjVal? key with
  | .ok (.arr xs) => xs
  | _ => #[]

private def idx? (id : String) : Option Nat := (id.drop 1).toNat?

/-- The record fields `build` already said, and the rich groups left out. -/
private def consumed : List String :=
  ["steps", "allGoals", "hypOrigins", "branches", "recovered", "declRange",
   "taggedGoals", "tokenInfos", "hovers"]

/-- The id a client gives hypothesis `i` and goal `g`: `h<i>` / the `g` id.
The rich goals' `fvarIds` and `mvarId` are rewritten to them, so a tagged
print still finds its line by id. -/
def hypRef (i : Nat) : String := s!"h{i}"

/-- `taggedGoals` as v2 carries them: `goalId` a `g` id, the goal's own
`mvarId` the same, each hypothesis bundle's `fvarIds` `h` ids. An entry for a
goal v2 does not hold is dropped (the client could not place it either). -/
def remapTagged (b : Built) (entries : Array Json) : Array Json :=
  entries.filterMap fun e => do
    let g ← (e.getObjValAs? String "goalId").toOption.bind (b.goalAt[·]?)
    let goal := e.getObjValD "goal"
    let hyps := (match goal.getObjVal? "hyps" with | .ok (.arr xs) => xs | _ => #[]).map
      fun (h : Json) => match h.getObjVal? "fvarIds" with
        | .ok (.arr ids) => h.setObjVal! "fvarIds" (.arr (ids.map fun (i : Json) =>
            match i.getStr?.toOption.bind (b.hypOf[·]?) with
            | some n => toJson (hypRef n)
            | none => i))
        | _ => h
    let goal := (goal.setObjVal! "hyps" (.arr hyps))
    let goal := if (goal.getObjVal? "mvarId").isOk then goal.setObjVal! "mvarId" (toJson g) else goal
    return (e.setObjVal! "goalId" (toJson g)).setObjVal! "goal" goal

/-- Fold the v1 record's sidecars into the payload (see above). -/
def fold (b : Built) (proof : Json) : Json := Id.run do
  let base := b.payload.json
  let mut steps := arrOf base "steps"
  let mut goals := arrOf base "goals"
  let mut hyps := arrOf base "hyps"
  let mut decl := base.getObjValD "decl"
  let mut unplaced : Array (String × Array Json) := #[]
  let mut other : Array (String × Json) := #[]
  let mut header : Array (String × Json) := #[]
  let stepOf (e : Json) (key : String) : Option Nat :=
    (posOf? e key).bind (b.stepAt[·]?) |>.bind idx?
  let goalOf (e : Json) (key : String) : Option String :=
    match e.getObjValAs? String key with
    | .ok g => b.goalAt[g]?
    | .error _ => none
  let some (.obj fields) := (some proof : Option Json) | return base
  let mut rich : Array (String × Json) := #[]
  for k in ["taggedGoals", "tokenInfos", "hovers"] do
    match proof.getObjVal? k with
    | .ok (.arr xs) =>
      unless xs.isEmpty do
        rich := rich.push (k, if k == "taggedGoals" then .arr (remapTagged b xs) else .arr xs)
    | _ => pure ()
  for (key, val) in fields.toArray do
    if consumed.contains key then continue
    let entries := match val with | .arr xs => xs | _ => #[]
    let mut lost : Array Json := #[]
    match key with
    | "lemmaRefs" =>
      for e in entries do
        match stepOf e "stepStart" with
        | some i =>
          let prev := arrOf steps[i]! "lemmas"
          steps := steps.set! i (steps[i]!.setObjVal! "lemmas"
            (.arr (prev.push (compactPos (without e ["stepStart"])))))
        | none => lost := lost.push e
    | "automationTraces" | "tacticEdits" | "termLedgers" | "calcChains" =>
      let (field, at_) := match key with
        | "automationTraces" => ("trace", "stepStart")
        | "tacticEdits" => ("edit", "stepStart")
        | "termLedgers" => ("ledger", "tacticStart")
        | _ => ("calc", "tacticStart")
      for e in entries do
        let mut v := without e [at_]
        let mut ok := true
        if key == "termLedgers" then
          let rows := (arrOf e "rows").map fun r => (r, goalOf r "goalId")
          ok := rows.all (·.2.isSome)
          v := v.setObjVal! "rows" (.arr (rows.map fun (r, g) =>
            (without r ["goalId"]).setObjVal! "goal" (toJson g)))
        match stepOf e at_, ok with
        | some i, true =>
          if (steps[i]!.getObjVal? field).isOk then lost := lost.push e
          else steps := steps.set! i (steps[i]!.setObjVal! field (compactPos v))
        | _, _ => lost := lost.push e
    | "calcRelations" | "holes" =>
      for e in entries do
        match (goalOf e "goalId").bind idx? with
        | some k =>
          let mut v := without e ["goalId"]
          if key == "holes" then
            if let some i := stepOf e "ownerStart" then
              v := (without v ["ownerStart"]).setObjVal! "owner" (toJson s!"s{i}")
            let prev := arrOf goals[k]! "holes"
            goals := goals.set! k (goals[k]!.setObjVal! "holes"
              (.arr (prev.push (compactPos v))))
          else if (goals[k]!.getObjVal? "calc").isOk then lost := lost.push e
          else goals := goals.set! k (goals[k]!.setObjVal! "calc" (compactPos v))
        | none => lost := lost.push e
    | "haveUses" =>
      for e in entries do
        let name := (e.getObjValAs? String "name").toOption.getD ""
        let users := (arrOf e "users").map fun u =>
          (posOf? (Json.mkObj [("p", u)]) "p").bind (b.stepAt[·]?)
        let hit := (stepOf e "stepStart").bind fun i =>
          hyps.findIdx? fun h =>
            (h.getObjValAs? String "from").toOption == some s!"s{i}"
              && (h.getObjValAs? String "name").toOption == some name
              && !(h.getObjVal? "of").isOk
              -- One step can bind a name twice (`obtain ⟨k, hk | hk⟩`, one
              -- `hk` per arm): `haveUses` lists them in `hypOrigins`' order,
              -- which is the order `build` interned them in, so each entry
              -- takes the first such hypothesis not yet given its readers.
              && !(h.getObjVal? "usedBy").isOk
        match hit, users.all (·.isSome) with
        | some h, true =>
          hyps := hyps.set! h (hyps[h]!.setObjVal! "usedBy"
            (toJson (users.filterMap id)))
        | _, _ => lost := lost.push e
    | "openBlock" =>
      match (val.getObjVal? "goal").toOption.bind (goalOf · "id") with
      | some g =>
        decl := decl.setObjVal! "open"
          (compactPos ((without val ["goal"]).setObjVal! "goal" (toJson g)))
      | none => lost := lost.push val
    | "comments" | "lints" | "diagnostics" =>
      unless entries.isEmpty do decl := decl.setObjVal! key (compactPos val)
    | "deleteSlots" =>
      unless entries.isEmpty do decl := decl.setObjVal! "slots" (compactPos val)
    | "declHeader" => header := header.push ("text", val)
    | "declHeaderTokens" => header := header.push ("tokens", compactPos val)
    | "declHeaderStart" => header := header.push ("start", compactPos val)
    | "declHeaderNameStop" => header := header.push ("nameStop", compactPos val)
    | "declHeaderSigStop" => header := header.push ("sigStop", compactPos val)
    | "declHeaderBodyStop" => header := header.push ("bodyStop", compactPos val)
    | _ =>
      unless val matches .null || entries.isEmpty && val matches .arr _ do
        other := other.push (key, val)
    unless lost.isEmpty do unplaced := unplaced.push (key, lost)
  unless header.isEmpty do decl := decl.setObjVal! "header" (Json.mkObj header.toList)
  unless unplaced.isEmpty do
    decl := decl.setObjVal! "unplaced"
      (Json.mkObj (unplaced.toList.map fun (k, v) => (k, Json.arr v)))
  unless other.isEmpty do decl := decl.setObjVal! "other" (Json.mkObj other.toList)
  let out := base |>.setObjVal! "decl" decl |>.setObjVal! "hyps" (.arr hyps)
    |>.setObjVal! "goals" (.arr goals) |>.setObjVal! "steps" (.arr steps)
  return if rich.isEmpty then out else out.setObjVal! "rich" (Json.mkObj rich.toList)

end ProofTree.Wire
