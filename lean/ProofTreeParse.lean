import Lean

/-! # The proof-step parser

Ramify's walk over a declaration's `InfoTree` that turns each user-written
`TacticInfo` into a `ProofStep`: the goal before, the goals after, the
hypotheses the step read, and the goals it spawned. Both wires (the widget's
RPC and `ppharness`) and every re-elaboration go through `betterParserTree`
at the bottom of this file, so their step lists stay comparable.

## Where this came from

Until 2026-12 Ramify required Paperproof (pinned at commit
`c85fb0b45ce9ebaaa4715c7d043aadda80306c46`) for this parser. The first half of
this file is an adapted copy of that commit's `Services/BetterParser.lean` and
`Services/GetTacticSubstring.lean`, moved into `ProofTree.Parse` so nothing in
Ramify imports `Paperproof.Services` any more. The data structures keep
Paperproof's field names and order, so the JSON both wires emit is unchanged
(`web/src/paperproof.ts` still mirrors them). Changes from upstream: the
namespace; `ProofStep.theorems` is `List Json`, always `[]` (Ramify never
called `GetTheorems`, so that file is not copied); `BetterParser_Tree`,
`BetterParser_SingleTactic` and `parseTacticBody` are not copied, because
`betterParserTree` below replaced them (audit W2).

Paperproof's licence, which covers the adapted parts:

    MIT License

    Copyright (c) 2023 Anton Kovsharov

    Permission is hereby granted, free of charge, to any person obtaining a copy
    of this software and associated documentation files (the "Software"), to deal
    in the Software without restriction, including without limitation the rights
    to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
    copies of the Software, and to permit persons to whom the Software is
    furnished to do so, subject to the following conditions:

    The above copyright notice and this permission notice shall be included in all
    copies or substantial portions of the Software.

    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
    IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
    FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
    AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
    LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
    OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
    SOFTWARE.
-/

open Lean Elab Server

namespace ProofTree.Parse

/-! ## The step data (from Paperproof's `BetterParser.lean`) -/

structure Hypothesis where
  username : String
  type : String
  value : Option String
  -- unique identifier for the hypothesis, fvarId
  id : String
  isProof : String
  deriving Inhabited, ToJson, FromJson

structure GoalInfo where
  username : String
  type : String
  hyps : List Hypothesis
  -- unique identifier for the goal, mvarId
  id : MVarId
  deriving Inhabited, ToJson, FromJson

instance : BEq GoalInfo where
  beq g1 g2 := g1.id == g2.id

instance : Hashable GoalInfo where
  hash g := hash g.id

structure ProofStepPosition where
  start: Lsp.Position
  stop: Lsp.Position
  deriving Inhabited, ToJson, FromJson

structure ProofStep where
  tacticString    : String
  goalBefore      : GoalInfo
  goalsAfter      : List GoalInfo
  tacticDependsOn : List String
  spawnedGoals    : List GoalInfo
  position        : ProofStepPosition
  /-- Always `[]`: upstream fills it from `GetTheorems` on its single-tactic
  path only, which Ramify never used. Kept so the wire is unchanged. -/
  theorems        : List Json := []
  deriving Inhabited, ToJson, FromJson

structure Result where
  steps : List ProofStep
  allGoals : Std.HashSet GoalInfo

/-! ## The walk's helpers (from Paperproof's `BetterParser.lean`) -/

def stepGoalsAfter (step : ProofStep) : List GoalInfo := step.goalsAfter ++ step.spawnedGoals

def noInEdgeGoals (allGoals : Std.HashSet GoalInfo) (steps : List ProofStep) : Std.HashSet GoalInfo :=
  -- Some of the orphaned goals might be matched by tactics in sibling subtrees, e.g. for tacticSeq.
  (steps.flatMap stepGoalsAfter).foldl Std.HashSet.erase allGoals

/-
  Instead of doing parsing of what user wrote (it wouldn't work for linarith etc),
  let's do the following.
  We have assigned something to our goal in mctxAfter.
  All the fvars used in these assignments are what was actually used instead of what was in syntax.
-/
def findHypsUsedByTactic (goalId: MVarId) (goalDecl : MetavarDecl) (mctxAfter : MetavarContext) : MetaM (List String) := do
  let some expr := mctxAfter.eAssignment.find? goalId
    | return []

  -- Need to instantiate it to get all fvars
  let fullExpr ← instantiateExprMVars expr
  let fvarIds := (collectFVars {} fullExpr).fvarIds
  let fvars := fvarIds.filterMap goalDecl.lctx.find?
  return fvars.map (fun x => x.fvarId.name.toString) |>.toList

-- This is used to match goalsBefore with goalsAfter to see what was assigned to what
def findMVarsAssigned (goalId : MVarId) (mctxAfter : MetavarContext) : MetaM (List MVarId) := do
  let some expr := mctxAfter.eAssignment.find? goalId
    | return []
  let (_, s) ← (Meta.collectMVars expr).run {}
  return s.result.toList

def mayBeProof (expr : Expr) : MetaM String := do
  let type : Expr ← Lean.Meta.inferType expr
  if ← Meta.isProof expr then
    return "proof"
  if type.isSort then
    return "universe"
  else
    return "data"

/-- One goal, printed: every hypothesis and the target. `printGoalInfoMemo`
below is the same print with a per-declaration table; the recovery passes in
`ProofTreeRecover.lean` call this one for the few goals they mint. -/
def printGoalInfo (printCtx : ContextInfo) (id : MVarId) : MetaM GoalInfo := do
  let some decl := printCtx.mctx.findDecl? id
    | throwError "goalNotFoundInMctx"
  -- to get tombstones in name ✝ for unreachable hypothesis
  let lctx := decl.lctx |>.sanitizeNames.run' {options := {}}
  let ppContext := printCtx.toPPContext lctx
  let hyps ← lctx.foldrM (init := []) (fun hypDecl acc => do
    if hypDecl.isAuxDecl || hypDecl.isImplementationDetail then
      return acc
    let type ← ppExprWithInfos ppContext hypDecl.type
    let value ← hypDecl.value?.mapM (fun expr => ppExprWithInfos ppContext expr)
    let isProof : String ← printCtx.runMetaM decl.lctx (mayBeProof hypDecl.toExpr)
    return ({
      username := hypDecl.userName.toString,
      type     := type.fmt.pretty,
      value    := value.map (·.fmt.pretty),
      id       := hypDecl.fvarId.name.toString,
      isProof  := isProof
    } : Hypothesis) :: acc)
  return {
    username := decl.userName.toString
    type     := (← ppExprWithInfos ppContext decl.type).fmt.pretty
    hyps     := hyps
    id       := id
  }

-- Returns unassigned goals from the provided list of goals
def getUnassignedGoals (goals : List MVarId) (mctx : MetavarContext) : MetaM (List MVarId) := do
  goals.filterMapM fun id => do
    if let none := mctx.findDecl? id then
      return none
    if mctx.eAssignment.contains id ||
       mctx.dAssignment.contains id then
      return none
    return some id

def prettifySteps (stx : Syntax) (steps : List ProofStep) (tacticString : String) : List ProofStep := Id.run do
  match stx with
  | `(tactic| rw [$_,*] $(_)?)
  | `(tactic| rewrite [$_,*] $(_)?) =>
    let prettify (tStr : String) :=
      let res := (tStr.trimAscii.toString.dropEndWhile (· == ',')).toString
      -- rw puts final rfl on the "]" token
      if res == "]" then "rfl" else res
    return steps.map fun a => { a with tacticString := s!"rw [{prettify a.tacticString}]" }
  | `(tactic| intro $_ $_ $_*) =>
    -- intro with 2+ names generates one child TacticInfo per name; merge into a single step
    if steps.isEmpty then return steps
    return [{ steps.head! with
      tacticString        := tacticString,
      goalsAfter          := steps.getLast!.goalsAfter,
      tacticDependsOn     := (steps.flatMap (·.tacticDependsOn)).eraseDups }]
  | _ => return steps

-- Comparator for names, e.g. so that _uniq.34 and _uniq.102 go in the right order.
-- That's not completely right because it doesn't compare prefixes but
-- it's much shorter to write than correct version and serves the purpose.
def nameNumLt (n1 n2 : Name) : Bool :=
  match n1, n2 with
  | .num _ n₁, .num _ n₂ => n₁ < n₂
  | .num _ _,  _ => true
  | _, _ => false

/--
  By default, `.getSubstring()` captures empty lines and comments after the tactic - this function removes them.
-/
def prettifyTacticString (tacticString: String) : String :=
  ((tacticString.splitOn "\n").head?.getD tacticString).trimAscii.toString

def getProofStepPosition (fileMap : FileMap) (tacticSubstring: Substring.Raw) : ProofStepPosition := {
  start := Lean.FileMap.utf8PosToLspPos fileMap tacticSubstring.startPos,
  stop  := Lean.FileMap.utf8PosToLspPos fileMap tacticSubstring.stopPos
}

/-- From Paperproof's `GetTacticSubstring.lean`.
  InfoTree has a lot of non-user-written intermediate `TacticInfo`s, this function returns `none` for those.
  @EXAMPLES
  `tInfo.stx`               //=> `(Tactic.tacticSeq1Indented [(Tactic.exact "exact" (Term.proj ab "." (fieldIdx "2")))])`
  `tInfo.stx.getSubstring?` //=> `(some (exact ab.2 ))`
  `tInfo.stx`               //=> `(Tactic.rotateRight "rotate_right" []) -- (that's not actually present in our proof)`
  `tInfo.stx.getSubstring?` //=> `None`
-/
def getTacticSubstring (tInfo : TacticInfo) : Option Substring.Raw :=
  match tInfo.stx.getSubstring? with
  | .some substring => substring
  | .none => none

end ProofTree.Parse

/-! ## W2 (audit 2026-11) — the harvest, with each hypothesis printed once

Paperproof's `BetterParser_Tree` printed every hypothesis of every goal
before and after every step (`printGoalInfo`, one `ppExprWithInfos` and one
`isProof` check per hypothesis per goal), so a 250-step proof whose context
grows by one `have` a step prints ~31 k hypotheses — 23.5 s cold, measured on
the audit's `audit_long`. The context of hypothesis `h3` is the same print in
all 247 goals that carry it.

`betterParserTree` is that parser with ONE change: `printGoalInfoMemo` looks
each hypothesis up in a table that lives for one call (one declaration) before
printing it. Everything else — the goal matching, `prettifySteps`, the
orphaned goals, the order of steps — is Paperproof's code verbatim, through
the helpers above, so the output is the same strings.

THE KEY is everything the print reads: the type and value with the print
context's metavariables INSTANTIATED (the print instantiates them itself, so
two raw types that instantiate alike print alike), compared with BINDER NAMES
(`Expr`'s own `BEq` is alpha equivalence and `∀ x, …` does not print as
`∀ y, …`), plus the display name the sanitized context gives every free
variable the expression mentions (`x✝` versus `x`). Shadowing is the only way
another name in the context changes a print, and under `pp.safeShadowing`
(the default) that happens only for a variable the expression mentions, which
is in the key. -/

namespace ProofTree.Parse

/-- An expression compared WITH binder names (`Expr.equal`). -/
structure StrictExpr where
  e : Expr

instance : BEq StrictExpr := ⟨fun a b => a.e.equal b.e⟩
instance : Hashable StrictExpr := ⟨fun a => hash a.e⟩

structure HypKey where
  type  : StrictExpr
  value : Option StrictExpr
  names : Array (FVarId × Name)
  deriving BEq, Hashable

structure HypPrint where
  type    : String
  value   : Option String
  isProof : String

abbrev Memo := IO.Ref (Std.HashMap HypKey HypPrint)

/-- The display name of every free variable `es` mention, in a fixed order. -/
private def freeNames (lctx : LocalContext) (es : List Expr) : Array (FVarId × Name) :=
  let s := es.foldl (fun s e => collectFVars s e) {}
  s.fvarIds.filterMap fun id => (lctx.find? id).map fun d => (id, d.userName)

/-- `printGoalInfo`, each hypothesis through `memo`. -/
def printGoalInfoMemo (memo : Memo) (printCtx : ContextInfo) (id : MVarId) :
    MetaM GoalInfo := do
  let some decl := printCtx.mctx.findDecl? id
    | throwError "goalNotFoundInMctx"
  -- to get tombstones in name ✝ for unreachable hypothesis
  let lctx := decl.lctx |>.sanitizeNames.run' {options := {}}
  let ppContext := printCtx.toPPContext lctx
  let inst (e : Expr) : Expr :=
    if e.hasMVar then (instantiateMVarsCore printCtx.mctx e).1 else e
  let hyps ← lctx.foldrM (init := []) (fun hypDecl acc => do
    if hypDecl.isAuxDecl || hypDecl.isImplementationDetail then
      return acc
    let ty := inst hypDecl.type
    let val := hypDecl.value?.map inst
    let key : HypKey :=
      { type := ⟨ty⟩, value := val.map (⟨·⟩), names := freeNames lctx (ty :: val.toList) }
    let p ← match (← memo.get)[key]? with
      | some p => pure p
      | none => do
        let type ← ppExprWithInfos ppContext hypDecl.type
        let value ← hypDecl.value?.mapM (fun expr => ppExprWithInfos ppContext expr)
        let isProof : String ← printCtx.runMetaM decl.lctx (mayBeProof hypDecl.toExpr)
        let p : HypPrint :=
          { type := type.fmt.pretty, value := value.map (·.fmt.pretty), isProof }
        memo.modify (·.insert key p)
        pure p
    return ({
      username := hypDecl.userName.toString,
      type     := p.type,
      value    := p.value,
      id       := hypDecl.fvarId.name.toString,
      isProof  := p.isProof
    } : Hypothesis) :: acc)
  return {
    username := decl.userName.toString
    type     := (← ppExprWithInfos ppContext decl.type).fmt.pretty
    hyps     := hyps
    id       := id
  }

/-- Paperproof's `getGoalsChange`, printing through `memo`. -/
def goalsChangeMemo (memo : Memo) (ctx : ContextInfo) (tInfo : TacticInfo) :
    MetaM (List (List String × GoalInfo × List GoalInfo)) := do
  let goalMVars := tInfo.goalsBefore ++ tInfo.goalsAfter
  let printCtx := {ctx with mctx := tInfo.mctxAfter}
  let mut goalsBefore ← getUnassignedGoals goalMVars tInfo.mctxBefore
  let mut goalsAfter ← getUnassignedGoals goalMVars tInfo.mctxAfter
  let commonGoals := goalsBefore.filter fun g => goalsAfter.contains g
  goalsBefore := goalsBefore.filter (!commonGoals.contains ·)
  goalsAfter :=  goalsAfter.filter (!commonGoals.contains ·)
  let mut result : List (List String × GoalInfo × List GoalInfo) := []
  for goalBefore in goalsBefore do
    if let some goalDecl := tInfo.mctxBefore.findDecl? goalBefore then
      let assignedMVars ← ctx.runMetaM goalDecl.lctx (findMVarsAssigned goalBefore tInfo.mctxAfter)
      let tacticDependsOn ← ctx.runMetaM goalDecl.lctx
          (findHypsUsedByTactic goalBefore goalDecl tInfo.mctxAfter)
      result := (
        tacticDependsOn,
        ← printGoalInfoMemo memo printCtx goalBefore,
        ← goalsAfter.filter assignedMVars.contains |>.mapM (printGoalInfoMemo memo printCtx)
      ) :: result
  return result

/-- Paperproof's `parseTacticBody`, printing through `memo`. -/
def tacticBodyMemo (memo : Memo) (fileMap : FileMap) (ctx : ContextInfo)
    (tInfo : TacticInfo) (tacticSubstring : Substring.Raw) (steps : List ProofStep)
    (allGoals : Std.HashSet GoalInfo) (tacticString : String) : MetaM Result := do
  let steps := prettifySteps tInfo.stx steps tacticString
  let position := getProofStepPosition fileMap tacticSubstring
  let proofTreeEdges ← goalsChangeMemo memo ctx tInfo
  let currentGoals := proofTreeEdges.map (fun ⟨ _, g₁, gs ⟩ => g₁ :: gs) |>.flatten
  let allGoals := allGoals.insertMany $ currentGoals
  let orphanedGoals := currentGoals.foldl Std.HashSet.erase (noInEdgeGoals allGoals steps)
    |>.toArray.insertionSort (nameNumLt ·.id.name ·.id.name) |>.toList
  let newSteps := proofTreeEdges.filterMap fun ⟨ tacticDependsOn, goalBefore, goalsAfter ⟩ =>
    if steps.map (·.goalBefore) |>.elem goalBefore then
      none
    else
      some {
        tacticString,
        goalBefore,
        goalsAfter,
        tacticDependsOn,
        spawnedGoals := orphanedGoals
        position,
        theorems := []
      }
  return { steps := newSteps ++ steps, allGoals }

/-- Paperproof's `BetterParser_Tree` with one hypothesis table for the
whole call. Both wires and every re-elaboration (cf, `checkRewrite`'s counts)
use this, so their step lists stay comparable. -/
def betterParserTree (fileMap : FileMap) (infoTree : InfoTree) : MetaM (Option Result) := do
  let memo : Memo ← IO.mkRef {}
  infoTree.visitM (postNode := fun ctx info _ results => do
    let results : List Result := results.filterMap id
    let steps : List ProofStep := (results.map (λ result => result.steps)).flatten
    let allGoals : Std.HashSet GoalInfo :=
      Std.HashSet.ofList ((results.map (λ result => result.allGoals.toList)).flatten)
    let .some ctx := info.updateContext? ctx              | panic! "unexpected context node"
    let .ofTacticInfo tInfo := info                       | return { steps, allGoals }
    let .some tacticSubstring := getTacticSubstring tInfo | return { steps, allGoals }
    let tacticString := prettifyTacticString (Substring.Raw.toString tacticSubstring)
    tacticBodyMemo memo fileMap ctx tInfo tacticSubstring steps allGoals tacticString
  )

end ProofTree.Parse
