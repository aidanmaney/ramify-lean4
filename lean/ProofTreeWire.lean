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

private def posLt (a b : Lsp.Position) : Bool :=
  a.line < b.line || (a.line == b.line && a.character < b.character)

private def pt (p : Lsp.Position) : Array Nat := #[p.line, p.character]

private def nonEmpty {α} (xs : Array α) : Option (Array α) :=
  if xs.isEmpty then none else some xs

/-- Build the v2 payload from one declaration's finished harvest: the parsed
and recovered `Result`, and the sidecars v2 folds in. -/
def build (r : Result) (branches : Array BranchInfo) (origins : Array HypOrigin)
    (recovered : Array Recover.RecoveredStep) (slots : Array TacticSlot)
    (declRange : Option Lsp.Range) (name? : Option Name) : Payload := Id.run do
  -- Steps in source order; ties keep the parser's order.
  let indexed := r.steps.toArray.mapIdx fun i s => (i, s)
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
  for g in r.allGoals.toList do
    (goalIdx, goalPrint) := offer goalIdx goalPrint g
  let goalId (g : GoalInfo) : String := s!"g{goalIdx.getD g.id.name 0}"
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
          goal := a.goalId.bind fun gid =>
            (goalIdx[gid.toName]?).map (s!"g{·}") } }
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
  return {
    decl := {
      name := name?.map (·.toString)
      span := declRange.map fun d => pt d.start ++ pt d.end }
    hyps, goals, steps := out }

/-- Derived `ToJson` writes `null` for an absent `Option`; v2 leaves the key
out, so an absent fact costs nothing on the wire. -/
partial def dropNulls : Json → Json
  | .obj kvs => Json.mkObj <| kvs.toArray.toList.filterMap fun (k, v) =>
      if v matches .null then none else some (k, dropNulls v)
  | .arr xs => .arr (xs.map dropNulls)
  | j => j

def Payload.json (p : Payload) : Json := dropNulls (toJson p)

end ProofTree.Wire
