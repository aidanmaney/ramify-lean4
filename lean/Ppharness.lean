import Lean
import ProofTreeParse
import ProofTreeComments
import ProofTreeRecover
import ProofTreeHarvest
import ProofTreeWire

open Lean Elab ProofTree.Parse

namespace Ppharness

def resultToJson (r : Result) (comments : Array ProofTree.SourceComment)
    (holes : Array ProofTree.Hole)
    (calcChains : Array ProofTree.CalcChain)
    (calcRelations : Array ProofTree.CalcRelations)
    (deleteSlots : Array ProofTree.TacticSlot)
    (declRange : Option Lsp.Range)
    (recovered : Array ProofTree.Recover.RecoveredStep)
    (termLedgers : Array ProofTree.Recover.TermLedger)
    (hypOrigins : Array ProofTree.HypOrigin)
    (haveUses : Array ProofTree.HaveUse)
    (lemmaRefs : Array ProofTree.LemmaRef)
    (branches : Array ProofTree.BranchInfo)
    (openBlock : Option ProofTree.Recover.OpenBlock)
    (lints : Array ProofTree.Lint := #[]) : Json :=
  Json.mkObj [
    ("steps",    toJson r.steps),
    ("allGoals", toJson r.allGoals.toList),
    ("comments", toJson comments),
    ("holes", toJson holes),
    ("calcChains", toJson calcChains),
    ("calcRelations", toJson calcRelations),

    ("deleteSlots", toJson deleteSlots),

    ("declRange", match declRange with
      | some r => Json.mkObj [("start", toJson r.start), ("stop", toJson r.end)]
      | none => Json.null)
  ] |> fun base => Id.run do

    let mut out := base
    unless recovered.isEmpty do
      out := out.setObjVal! "recovered" (toJson recovered)
    unless termLedgers.isEmpty do
      out := out.setObjVal! "termLedgers" (toJson termLedgers)
    unless hypOrigins.isEmpty do
      out := out.setObjVal! "hypOrigins" (toJson hypOrigins)
    unless haveUses.isEmpty do
      out := out.setObjVal! "haveUses" (toJson haveUses)
    unless lemmaRefs.isEmpty do
      out := out.setObjVal! "lemmaRefs" (toJson lemmaRefs)
    unless branches.isEmpty do
      out := out.setObjVal! "branches" (toJson branches)
    if let some ob := openBlock then
      out := out.setObjVal! "openBlock" (toJson ob)
    -- D4: non-empty only, so a corpus generated without `--lint` is
    -- byte-identical to one generated before D4 existed.
    unless lints.isEmpty do
      out := out.setObjVal! "lints" (toJson lints)
    return out

def runParser (env : Environment) (fileMap : FileMap) (tree : InfoTree) :
    IO (Option Result) := do

  let coreCtx   : Core.Context := { fileName := "<ppharness>", fileMap := fileMap, options := {} }
  let coreState : Core.State   := { env := env }

  let (res, _) ← ((ProofTree.Parse.betterParserTree fileMap tree).run' (ctx := {}) (s := {})).toIO coreCtx coreState
  return res

/-- B4 — the automation traces for a whole FILE, in one extra elaboration.

Every automation tactic in the file is rewritten to its `?` form at once
(`ProofTree.traceRewrite`) and the file re-elaborated once; each `Try this`
message is matched back to its site by the rewritten text's own position. The
alternative — one splice and one elaboration per `simp` — costs a Mathlib
elaboration per automation step, which is what makes it unaffordable; a `?`
form behaves exactly as the bare one, so doing them together is sound.

Opaque sites (`omega`, `linarith`, …) need no elaboration at all and are still
returned, so the reader is told the tactic keeps no lemma list rather than
meeting silence. -/
def automationTracesFor (headerEnv finalEnv : Environment) (fileMap : FileMap)
    (fileName : String) (steps : List ProofStep) :
    IO (Array ProofTree.AutomationTrace) := do
  let sites := ProofTree.traceSites fileMap steps
  if sites.isEmpty then return #[]
  let msgs : Array (Lsp.Position × String) ←
    match ProofTree.traceRewrite fileMap.source sites with
    | none => pure #[]
    | some src2 => do
      let ictx := Parser.mkInputContext src2 fileName
      let (_, parserState, messages) ← Parser.parseHeader ictx
      -- The HEADER environment, not the finished one: re-elaborating the file
      -- against an environment that already holds its declarations reports
      -- nothing but "has already been declared".
      let st ← Lean.Elab.IO.processCommands ictx parserState
        (Command.mkState headerEnv messages {})
      let map2 := ictx.fileMap
      let mut acc : Array (Lsp.Position × String) := #[]
      for m in st.commandState.messages.toList do
        acc := acc.push (map2.leanPosToLspPos m.pos, ← m.data.toString)
      pure acc
  if (← IO.getEnv "PPH_TRACE_DEBUG").isSome then
    for s in sites do
      (← IO.getStderr).putStrLn s!"[site] {s.head} orig={s.stepStart.line}:{s.stepStart.character} new={s.newStart.line}:{s.newStart.character} ins={s.insertAt}"
    for (p, t) in msgs do
      (← IO.getStderr).putStrLn s!"[msg] {p.line}:{p.character} {t.take 60}"
  ProofTree.collectTraces finalEnv sites msgs

/-- The widget-only groups for one declaration, from the SAME harvest functions
the RPC calls (ProofTreeHarvest.lean): `diagnostics`, `tacticEdits`, the
`declHeader*` fields, and — baked, since a static page has no server to resolve
a reference — `taggedGoals`, `tokenInfos` and the `hovers` table their tags
index. `diags` is the whole file's; each record keeps those touching its own
range, as the view would. -/
def widgetDataFor (env : Environment) (fileMap : FileMap) (tree : InfoTree)
    (r : Result) (slots : Array ProofTree.TacticSlot)
    (calcChains : Array ProofTree.CalcChain)
    (declRange : Option Lsp.Range) (diags : Array ProofTree.TreeDiag) :
    IO (List (String × Json)) := do
  let diags := match declRange with
    | some dr => diags.filter fun (d : ProofTree.TreeDiag) =>
        ProofTree.posLE d.range.start dr.end && ProofTree.posLE dr.start d.range.stop
    | none => #[]
  let some stx := ProofTree.Recover.commandStx? tree
    | return [("diagnostics", toJson diags)]
  let ed ← ProofTree.harvestEdits env fileMap stx tree r.steps slots calcChains
  let hoverIdx := ProofTree.mkHoverIndex tree
  let tagged ← ProofTree.collectTaggedGoals tree
    (ProofTree.wantedGoalTypes r.allGoals.toList r.steps)
  let bake : ProofTree.BakeM (Array Json × Array Json) := do
    let goals ← tagged.mapM ProofTree.bakeGoal
    let mut infos : Array Json := #[]
    for t in ed.hoverTokens do
      if let some h ← (ProofTree.tokenHoverAt env stx hoverIdx fileMap t : IO _) then
        infos := infos.push (← ProofTree.bakeTokenHover fileMap t h)
    return (goals, infos)
  let ((goals, infos), st) ← bake.run {}
  let opt (k : String) (p? : Option Lsp.Position) : List (String × Json) :=
    match p? with | some p => [(k, toJson p)] | none => []
  return [("diagnostics", toJson diags),
          ("tacticEdits", toJson ed.tacticEdits),
          ("taggedGoals", Json.arr goals),
          ("tokenInfos", Json.arr infos),
          ("hovers", toJson st.popups),
          ("declHeader", toJson ed.declHeader),
          ("declHeaderTokens", toJson ed.declHeaderTokens)]
    ++ opt "declHeaderStart" ed.declHeaderStart
    ++ opt "declHeaderNameStop" ed.declHeaderNameStop
    ++ opt "declHeaderSigStop" ed.declHeaderSigStop
    ++ opt "declHeaderBodyStop" ed.declHeaderBodyStop

/-- Each record's wire payload (ProofTreeWire.lean): the finished harvest,
assembled in the old sidecar shape and folded into v2 as the LAST step, so
both wires go through the one fold. `proof` is the v2 payload; with `--v1`
the old shape stays as `proof` and v2 rides beside it as `v2` — what
`probe wire2` compares, and the only reader of the old shape left. -/
def addV2 (v1 : Bool) (builds : Array (Option ProofTree.Wire.Built))
    (out : Array Json) : Array Json :=
  out.mapIdx fun i obj =>
    match builds[i]?.join, obj.getObjVal? "proof" with
    | some b, .ok proof =>
      let v2 := ProofTree.Wire.fold b proof
      if v1 then obj.setObjVal! "v2" v2 else obj.setObjVal! "proof" v2
    | _, _ => obj

def parseSource (src : String) (fileName : String := "<ppharness>")
    (traces : Bool := false) (lint : Bool := false)
    (widgetData : Bool := false) (v1 : Bool := false) : IO (Array Json) := do

  initSearchPath (← findSysroot)
  let inputCtx := Parser.mkInputContext src fileName
  let (header, parserState, messages) ← Parser.parseHeader inputCtx
  let (env, messages) ← processHeader header {} messages inputCtx
  -- D4: the linters ride the ONE elaboration this harness already runs, so
  -- `--lint` costs the linter passes and not a second pass over the file.
  let commandState := Command.mkState env messages
    (if lint then ProofTree.withLinters {} else {})

  let frontendState ← Lean.Elab.IO.processCommands inputCtx parserState commandState
  let trees    := frontendState.commandState.infoState.trees.toList
  let finalEnv := frontendState.commandState.env
  let fileMap  := inputCtx.fileMap

  let allLints ← if lint then
      ProofTree.lintsOf fileMap frontendState.commandState.messages.toList
    else pure #[]
  -- The file's diagnostics, through core's own message → interactive
  -- diagnostic step and the widget's own `treeDiagOf`.
  let allDiags : Array ProofTree.TreeDiag ← if widgetData then
      frontendState.commandState.messages.toList.toArray.mapM fun m => do
        return ProofTree.treeDiagOf
          (← Widget.msgToInteractiveDiagnostic fileMap m (hasWidgets := true))
    else pure #[]
  let errorPositions := frontendState.commandState.messages.toList.foldl
    (init := #[]) fun acc m =>
      if m.severity matches .error then
        acc.push (fileMap.leanPosToLspPos m.pos)
      else acc
  let mut out := #[]
  let mut idx := 0
  -- Every harvested step in the file, so B4's traces cost ONE extra
  -- elaboration for the file rather than one per declaration.
  let mut allSteps : List ProofStep := []
  let mut starts : Array (Array Lsp.Position) := #[]
  let mut builds : Array (Option ProofTree.Wire.Built) := #[]
  for tree in trees do
    match ← runParser finalEnv fileMap tree with
    | some r0 =>
        let r0 := ProofTree.Recover.closeHiddenFinishers fileMap tree r0

        let fixup := ProofTree.labelFixup fileMap tree
        let r1 := { r0 with steps := r0.steps.map fun s =>
          { s with tacticString := fixup.apply s.position.start s.tacticString } }

        let slots := ProofTree.tacticSlots fileMap tree
        let calcChains := ProofTree.collectCalcChains fileMap tree
        let recovA ← ProofTree.Recover.recoverFailed fileMap tree r1.steps slots
          calcChains errorPositions

        let recovB ← ProofTree.Recover.recoverTerm fileMap tree
          (ProofTree.Recover.commandStx? tree) r1.steps

        let recovD ← ProofTree.Recover.recoverCalcLinks fileMap tree r1.steps

        let recovE ← ProofTree.Recover.recoverTermInStep fileMap tree r1.steps
        let recov : ProofTree.Recover.Recovery := {
          steps := recovA.steps ++ recovB.steps ++ recovD.steps ++ recovE.steps
          goals := recovA.goals ++ recovB.goals ++ recovD.goals ++ recovE.goals
          grafts := recovA.grafts ++ recovB.grafts ++ recovD.grafts ++ recovE.grafts
          recovered := recovA.recovered ++ recovB.recovered ++ recovD.recovered
                         ++ recovE.recovered
          ledgers := recovE.ledgers
          branches := recovB.branches ++ recovE.branches }

        let openBlock ← ProofTree.Recover.recoverOpenBlock fileMap tree
          (ProofTree.Recover.commandStx? tree) slots
        let r := recov.apply r1
        let r := match openBlock with
          | some ob => { r with allGoals := r.allGoals.insert ob.goal }
          | none => r

        if !(r.steps.isEmpty && r.allGoals.isEmpty) then

          let cmdRange := ProofTree.commandRange tree
          let comments := match cmdRange with
            | some range => ProofTree.commentsInRange src fileMap range
            | none => #[]
          let declRange := cmdRange.map fun r =>
            ⟨fileMap.utf8PosToLspPos r.start, fileMap.utf8PosToLspPos r.stop⟩

          -- Each declaration keeps the lints inside its OWN range: the
          -- elaboration is one pass over the file and the wire is per
          -- declaration, exactly as B4's traces are re-owned below.
          let lints := match declRange with
            | some dr => allLints.filter fun l =>
                ProofTree.posLE dr.start l.start && ProofTree.posLE l.start dr.end
            | none => #[]

          let holes := ProofTree.collectHoles fileMap tree slots

          let lemmaRefs ← ProofTree.lemmaRefs finalEnv fileMap tree r.steps
            (ProofTree.Recover.commandStx? tree >>= ProofTree.declName?)

          let branches ← ProofTree.branches fileMap tree r.steps
            (extra := recov.branches)

          let calcRelations ← ProofTree.collectCalcRelations tree <|
            ProofTree.calcRelationGoals
              (r.steps.toArray.map fun s =>
                { goalBefore := s.goalBefore.id.name.toString
                  goalsAfter := (s.goalsAfter.map (·.id.name.toString)).toArray
                  start := s.position.start
                  stop  := s.position.stop })
              calcChains
              (match openBlock with
                | some ob => #[ob.goal.id.name.toString]
                | none => #[])
          allSteps := allSteps ++ r.steps
          starts := starts.push (r.steps.toArray.map (·.position.start))
          let base := resultToJson r comments holes calcChains calcRelations
                          slots declRange recov.recovered recov.ledgers
                          (ProofTree.hypOrigins r.steps)
                          (ProofTree.haveUses r.steps) lemmaRefs branches
                          openBlock (lints := lints)
          let proof ← if widgetData then do
              let extra ← widgetDataFor finalEnv fileMap tree r slots calcChains
                declRange allDiags
              pure (extra.foldl (fun j (k, v) => j.setObjVal! k v) base)
            else pure base
          -- The declaration's name, where it has one: what a page links to.
          let name? := ProofTree.Recover.commandStx? tree >>= ProofTree.declName?
          -- The v2 payload, built from the same finished harvest; its
          -- sidecars are folded in once the record is whole (after B4's
          -- traces), in `addV2`.
          builds := builds.push (some (ProofTree.Wire.build r.steps r.allGoals.toList branches
            (ProofTree.hypOrigins r.steps) recov.recovered slots declRange
            (name?.map (·.toString))))
          out := out.push (Json.mkObj
            ([("index", toJson idx), ("proof", proof)] ++
              (if widgetData then
                [("name", match name? with
                  | some n => toJson n.toString
                  | none => Json.null)]
              else [])))
    | none => pure ()
    idx := idx + 1
  unless traces do return addV2 v1 builds out
  let all ← automationTracesFor env finalEnv fileMap fileName allSteps
  if all.isEmpty then return addV2 v1 builds out
  -- Back onto the record each site belongs to, by its step's own start: the
  -- traces are computed once for the file and the wire is per declaration.
  return addV2 v1 builds <| out.mapIdx fun i obj =>
    let owned : Array ProofTree.AutomationTrace := match starts[i]? with
      | some ps => all.filter fun t =>
          ps.any fun p => p.line == t.stepStart.line
            && p.character == t.stepStart.character
      | none => #[]
    if owned.isEmpty then obj
    else match obj.getObjVal? "proof" with
      | .ok proof =>
        obj.setObjVal! "proof" (proof.setObjVal! "automationTraces" (toJson owned))
      | .error _ => obj

end Ppharness
