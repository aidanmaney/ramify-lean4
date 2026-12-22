/-
Copyright The Formal Conjectures Authors (the definitions) and the hajos-lean authors (the proof).
Released under Apache 2.0 license; see NOTICE.
From https://github.com/8xp4jtb47i5h/hajos-lean (Hajos/Defs.lean and Hajos/Proof.lean,
commit 312b6d1). Changed here: the two files are joined into one, without their `module`
headers, and this header and the introduction were added. The proof is theirs, unedited.
-/
import Mathlib

/-!
# Hajós' conjecture is false

Hajós conjectured that a graph needing `k` colours contains a subdivision of the
complete graph on `k` vertices. Catlin found counterexamples in 1979. This one has 15
vertices: it needs 8 colours, and counting shows it has no room for a subdivided `K₈`.
-/

section Definitions

open SimpleGraph

namespace HajosConjecture

variable {V W : Type*}

/-- A **subdivision model** of `H` in `G`: an injective map `f` of the vertices of `H` to
*branch vertices* of `G`, together with, for each edge `w w'` of `H`, a path in `G` from
`f w` to `f w'` whose internal vertices avoid all branch vertices and are disjoint from the
internal vertices of the paths of all other edges. -/
structure IsSubdivisionModel (H : SimpleGraph W) (G : SimpleGraph V) (f : W → V)
    (P : ∀ w w', H.Adj w w' → G.Walk (f w) (f w')) : Prop where
  injective : Function.Injective f
  isPath : ∀ w w' h, (P w w' h).IsPath
  internal_avoid : ∀ w w' h x, x ∈ (P w w' h).support.tail.dropLast → x ∉ Set.range f
  internal_disjoint : ∀ w₁ w₁' h₁ w₂ w₂' h₂, s(w₁, w₁') ≠ s(w₂, w₂') →
    ∀ x, x ∈ (P w₁ w₁' h₁).support.tail.dropLast → x ∉ (P w₂ w₂' h₂).support.tail.dropLast

/-- `G` contains a **subdivision** of `H` (i.e. `H` is a topological minor of `G`). -/
def ContainsSubdivision (H : SimpleGraph W) (G : SimpleGraph V) : Prop :=
  ∃ (f : W → V) (P : ∀ w w', H.Adj w w' → G.Walk (f w) (f w')), IsSubdivisionModel H G f P

end HajosConjecture

end Definitions

/-!
## Catlin's counterexample

`G` is the lexicographic product `C₅[K₃]`: the vertex `i : Fin 15` lies in class `i / 3` of a
5-cycle of classes, and two distinct vertices are adjacent when their classes are equal or
consecutive on the cycle.

* `G` has no independent set of three vertices, so a colouring with 7 colours would put three
  vertices into one colour class; hence `χ(G) ≥ 8`.
* `G` contains no subdivision of `K₈`. Let `B` be the 8 branch vertices and `a i` the number of
  them in class `i`. Two branch vertices in classes `i` and `i + 2` are not adjacent, so the
  interior of their path is nonempty. Their only common neighbours lie in the middle class
  `i + 1`, so when that class lies entirely in `B`, the interior has at least two vertices.
  The interiors are pairwise disjoint and avoid `B`, so their sizes add up to at most
  `15 - 8 = 7`, while a finite check over all class counts `a` shows that the lower bounds add
  up to at least 8.
-/

open Finset SimpleGraph

namespace HajosProof

open HajosConjecture

/-- The class of a vertex in the 5-cycle of classes. -/
def cls (i : Fin 15) : Fin 5 := ⟨i.val / 3, by omega⟩

/-- Two classes are near when they are equal or consecutive on the 5-cycle. -/
def near (i j : Fin 5) : Bool := i == j || j == i + 1 || i == j + 1

/-- Adjacency of `C₅[K₃]` as a Boolean function. -/
def adjB (i j : Fin 15) : Bool := i != j && near (cls i) (cls j)

/-- Catlin's graph `C₅[K₃]`. -/
def G : SimpleGraph (Fin 15) where
  Adj i j := adjB i j = true
  symm := ⟨fun i j (h : adjB i j = true) => by revert i j; decide⟩
  loopless := ⟨fun i (h : adjB i i = true) => by revert i; decide⟩

instance instDecAdj (u v : Fin 15) : Decidable (G.Adj u v) :=
  inferInstanceAs (Decidable (adjB u v = true))

theorem adj_iff (u v : Fin 15) : G.Adj u v ↔ u ≠ v ∧ near (cls u) (cls v) = true := by
  revert u v; decide

/-! ## The chromatic number -/

theorem no_indep_three :
    ∀ a b c : Fin 15, a ≠ b → a ≠ c → b ≠ c → G.Adj a b ∨ G.Adj a c ∨ G.Adj b c := by
  decide +kernel

theorem not_colorable_seven : ¬ G.Colorable 7 := by
  rintro ⟨C⟩
  obtain ⟨y, -, hy⟩ := Finset.exists_lt_card_fiber_of_mul_lt_card_of_maps_to
    (s := (univ : Finset (Fin 15))) (t := (univ : Finset (Fin 7))) (f := C)
    (by simp) (n := 2) (by simp)
  obtain ⟨a, ha, b, hb, c, hc, hab, hac, hbc⟩ := Finset.two_lt_card.1 hy
  simp only [mem_filter, mem_univ, true_and] at ha hb hc
  rcases no_indep_three a b c hab hac hbc with h | h | h
  · exact C.valid h (ha.trans hb.symm)
  · exact C.valid h (ha.trans hc.symm)
  · exact C.valid h (hb.trans hc.symm)

theorem eight_le_chromaticNumber : ((8 : ℕ) : ℕ∞) ≤ G.chromaticNumber := by
  rw [le_chromaticNumber_iff_colorable]
  intro m hm
  by_contra h
  exact not_colorable_seven (hm.mono (by exact_mod_cast (by omega : m ≤ 7)))

/-! ## Classes -/

/-- The middle class between two classes at distance two on the 5-cycle. -/
def mid (i j : Fin 5) : Fin 5 := if j = i + 2 then i + 1 else j + 1

theorem near_symm : ∀ i j : Fin 5, near i j = near j i := by decide

theorem near_self : ∀ i : Fin 5, near i i = true := by decide

theorem mid_symm : ∀ i j : Fin 5, near i j = false → mid i j = mid j i := by decide

/-- Common neighbours of two vertices in classes at distance two lie in the middle class. -/
theorem common_mid : ∀ u v x : Fin 15, near (cls u) (cls v) = false →
    G.Adj u x → G.Adj x v → cls x = mid (cls u) (cls v) := by
  decide +kernel

theorem class_card : ∀ i : Fin 5, (univ.filter fun x : Fin 15 => cls x = i).card = 3 := by
  decide

/-- The number of vertices of `B` in class `i`. -/
def cnt (B : Finset (Fin 15)) (i : Fin 5) : ℕ := (B.filter fun x => cls x = i).card

theorem cnt_le_three (B : Finset (Fin 15)) (i : Fin 5) : cnt B i ≤ 3 := by
  rw [cnt, ← class_card i]
  exact card_le_card (filter_subset_filter _ (subset_univ _))

/-- A class with three vertices in `B` lies in `B`. -/
theorem mem_of_cnt_eq_three (B : Finset (Fin 15)) (i : Fin 5) (h : cnt B i = 3) (x : Fin 15)
    (hx : cls x = i) : x ∈ B := by
  have hsub : B.filter (fun x => cls x = i) ⊆ univ.filter (fun x : Fin 15 => cls x = i) :=
    filter_subset_filter _ (subset_univ _)
  have heq := eq_of_subset_of_card_le hsub (by rw [class_card i]; exact h.ge)
  have : x ∈ univ.filter (fun x : Fin 15 => cls x = i) := by simp [hx]
  rw [← heq] at this
  exact (mem_filter.1 this).1

/-! ## The counting certificate -/

/-- The lower bound for the interior of the path between branch vertices in classes `i` and
`j`, given the class counts `a`. -/
def lb (a : Fin 5 → ℕ) (i j : Fin 5) : ℕ :=
  if near i j = true then 0 else if a (mid i j) = 3 then 2 else 1

theorem lb_le_two (a : Fin 5 → ℕ) (i j : Fin 5) : lb a i j ≤ 2 := by
  unfold lb; split_ifs <;> omega

theorem lb_symm (a : Fin 5 → ℕ) (i j : Fin 5) : lb a i j = lb a j i := by
  unfold lb
  rw [near_symm i j]
  cases h : near j i
  · rw [mid_symm i j (by rw [near_symm]; exact h)]
  · rfl

/-- The total of the lower bounds over ordered pairs of branch vertices. -/
def total (a : Fin 5 → ℕ) : ℕ := ∑ i, ∑ j, a i * a j * lb a i j

/-- The finite check over all class counts. -/
theorem count_check_fin : ∀ a0 a1 a2 a3 a4 : Fin 4,
    (a0 : ℕ) + a1 + a2 + a3 + a4 = 8 → 16 ≤ total ![(a0 : ℕ), a1, a2, a3, a4] := by
  decide +kernel

theorem count_check (a : Fin 5 → ℕ) (h0 : a 0 < 4) (h1 : a 1 < 4) (h2 : a 2 < 4)
    (h3 : a 3 < 4) (h4 : a 4 < 4) (h : a 0 + a 1 + a 2 + a 3 + a 4 = 8) : 16 ≤ total a := by
  have ha : a = ![a 0, a 1, a 2, a 3, a 4] := by
    funext i; fin_cases i <;> rfl
  rw [ha]
  exact count_check_fin ⟨a 0, h0⟩ ⟨a 1, h1⟩ ⟨a 2, h2⟩ ⟨a 3, h3⟩ ⟨a 4, h4⟩ h

/-! ## Interiors of paths -/

/-- The interior of a walk. -/
def interior {V : Type*} {G : SimpleGraph V} {a b : V} (q : G.Walk a b) : List V :=
  q.support.tail.dropLast

/-- A path between distinct non-adjacent vertices has an interior vertex adjacent to its start,
and that vertex is either adjacent to the end or not the only interior vertex. -/
theorem interior_cases {V : Type*} {G : SimpleGraph V} :
    ∀ {a b : V} (q : G.Walk a b), a ≠ b → ¬ G.Adj a b → q.IsPath →
      ∃ x ∈ interior q, G.Adj a x ∧ (G.Adj x b ∨ ∃ y ∈ interior q, y ≠ x)
  | _, _, .nil, h, _, _ => absurd rfl h
  | _, _, .cons h1 .nil, _, hn, _ => absurd h1 hn
  | _, _, .cons h1 (.cons h2 .nil), _, _, _ => ⟨_, by simp [interior], h1, Or.inl h2⟩
  | _, _, .cons (v := x) h1 (.cons (v := y) h2 (.cons h3 q)), _, _, hp => by
      obtain ⟨z, zs, hz⟩ : ∃ z zs, q.support = z :: zs := ⟨_, _, (Walk.cons_tail_support q).symm⟩
      refine ⟨x, ?_, h1, Or.inr ⟨y, ?_, ?_⟩⟩
      · simp [interior, hz]
      · simp [interior, hz]
      · intro hyx
        have hp' := ((Walk.cons_isPath_iff _ _).1 hp).1
        have := ((Walk.cons_isPath_iff _ _).1 hp').2
        exact this (by simp [hyx])

/-! ## No subdivision of `K₈` -/

/-- Pairs `(w, w')` with `w < w'` index the edges of `K₈`. -/
def S : Finset (Fin 8 × Fin 8) := univ.filter (fun p => p.1 < p.2)

theorem sum_eq_two_mul (g : Fin 8 → Fin 8 → ℕ) (hs : ∀ a b, g a b = g b a)
    (hd : ∀ a, g a a = 0) : ∑ a, ∑ b, g a b = 2 * ∑ p ∈ S, g p.1 p.2 := by
  rw [← Finset.sum_product' univ univ (fun a b => g a b), univ_product_univ]
  rw [← Finset.sum_filter_add_sum_filter_not univ (fun p : Fin 8 × Fin 8 => p.1 < p.2)]
  rw [← Finset.sum_filter_add_sum_filter_not (univ.filter fun p : Fin 8 × Fin 8 => ¬ p.1 < p.2)
    (fun p => p.2 < p.1)]
  have hdiag : ∑ p ∈ (univ.filter fun p : Fin 8 × Fin 8 => ¬ p.1 < p.2).filter
      (fun p => ¬ p.2 < p.1), g p.1 p.2 = 0 := by
    apply Finset.sum_eq_zero
    intro p hp
    simp only [mem_filter, mem_univ, true_and, not_lt] at hp
    rw [le_antisymm hp.1 hp.2]
    exact hd _
  have hswap : ∑ p ∈ (univ.filter fun p : Fin 8 × Fin 8 => ¬ p.1 < p.2).filter
      (fun p => p.2 < p.1), g p.1 p.2 = ∑ p ∈ S, g p.1 p.2 := by
    refine Finset.sum_nbij' Prod.swap Prod.swap ?_ ?_ ?_ ?_ ?_
    · intro p hp
      simp [S] at hp ⊢
      exact hp.2
    · intro p hp
      simp [S] at hp ⊢
      exact ⟨hp.le, hp⟩
    · intro p _; rfl
    · intro p _; rfl
    · intro p _; exact hs _ _
  rw [hdiag, hswap, S]
  ring

/-- A sum over `Fin 8` of a function of the class, grouped by class. -/
theorem sum_by_class (c : Fin 8 → Fin 5) (h : Fin 5 → ℕ) :
    ∑ w, h (c w) = ∑ i, (univ.filter fun w => c w = i).card * h i := by
  rw [← Finset.sum_fiberwise_of_maps_to' (s := univ) (t := univ) (g := c)
    (fun _ _ => mem_univ _) h]
  simp [sum_const, smul_eq_mul]

theorem no_subdivision : ¬ ContainsSubdivision (completeGraph (Fin 8)) G := by
  rintro ⟨f, P, hm⟩
  set B : Finset (Fin 15) := univ.image f with hB
  have hBcard : B.card = 8 := by
    rw [hB, card_image_of_injective _ hm.injective]; simp
  have hmemB : ∀ x, x ∈ B ↔ x ∈ Set.range f := by
    intro x; simp [hB]
  set a : Fin 5 → ℕ := cnt B with ha
  -- the number of branch vertices in each class, counted through `f`
  have hcnt : ∀ i, (univ.filter fun w => cls (f w) = i).card = a i := by
    intro i
    rw [ha, cnt, hB, filter_image, card_image_of_injective _ hm.injective]
  -- the interior of the path of the edge `p`
  let J : Fin 8 × Fin 8 → Finset (Fin 15) := fun p =>
    if h : p.1 ≠ p.2 then (interior (P p.1 p.2 ((top_adj _ _).2 h))).toFinset else ∅
  have hJsub : ∀ p ∈ S, J p ⊆ Bᶜ := by
    intro p hp x hx
    have h : p.1 ≠ p.2 := (mem_filter.1 hp).2.ne
    simp only [J, ne_eq, h, not_false_eq_true, ↓reduceDIte, List.mem_toFinset] at hx
    rw [mem_compl, hmemB]
    exact hm.internal_avoid _ _ _ x hx
  have hJdisj : (S : Set (Fin 8 × Fin 8)).PairwiseDisjoint J := by
    intro p hp q hq hpq
    have hp' : p.1 < p.2 := (mem_filter.1 hp).2
    have hq' : q.1 < q.2 := (mem_filter.1 hq).2
    have hs : s(p.1, p.2) ≠ s(q.1, q.2) := by
      intro he
      rcases Sym2.eq_iff.1 he with ⟨h1, h2⟩ | ⟨h1, h2⟩
      · exact hpq (Prod.ext h1 h2)
      · rw [h1, h2] at hp'; exact absurd hp' (not_lt.2 hq'.le)
    rw [Function.onFun, Finset.disjoint_left]
    intro x hx hx'
    simp only [J, ne_eq, hp'.ne, hq'.ne, not_false_eq_true, ↓reduceDIte, List.mem_toFinset] at hx hx'
    exact hm.internal_disjoint _ _ _ _ _ _ hs x hx hx'
  have hupper : ∑ p ∈ S, (J p).card ≤ 7 := by
    rw [← card_biUnion hJdisj]
    calc (S.biUnion J).card ≤ Bᶜ.card := card_le_card (biUnion_subset.2 hJsub)
      _ = 7 := by rw [card_compl, hBcard]; simp
  have hlower : ∀ p ∈ S, lb a (cls (f p.1)) (cls (f p.2)) ≤ (J p).card := by
    intro p hp
    have h : p.1 ≠ p.2 := (mem_filter.1 hp).2.ne
    have hne : f p.1 ≠ f p.2 := fun e => h (hm.injective e)
    simp only [J, ne_eq, h, not_false_eq_true, ↓reduceDIte]
    cases hnear : near (cls (f p.1)) (cls (f p.2))
    swap
    · simp [lb, hnear]
    have hadj : ¬ G.Adj (f p.1) (f p.2) := by
      rw [adj_iff]; rintro ⟨-, h'⟩; rw [hnear] at h'; exact absurd h' (by decide)
    obtain ⟨x, hx, hax, hrest⟩ :=
      interior_cases (P p.1 p.2 ((top_adj _ _).2 h)) hne hadj (hm.isPath _ _ _)
    have hxB : x ∉ B := by rw [hmemB]; exact hm.internal_avoid _ _ _ x hx
    rcases hrest with hxb | ⟨y, hy, hyx⟩
    · have hmid := common_mid _ _ _ hnear hax hxb
      have h3 : a (mid (cls (f p.1)) (cls (f p.2))) ≠ 3 := fun h3 =>
        hxB (mem_of_cnt_eq_three B _ h3 x hmid)
      have hc : lb a (cls (f p.1)) (cls (f p.2)) = 1 := by simp [lb, hnear, h3]
      have : 1 ≤ (interior (P p.1 p.2 ((top_adj _ _).2 h))).toFinset.card :=
        card_pos.2 ⟨x, List.mem_toFinset.2 hx⟩
      omega
    · have h2 : 2 ≤ (interior (P p.1 p.2 ((top_adj _ _).2 h))).toFinset.card := by
        have hsub : ({x, y} : Finset (Fin 15)) ⊆
            (interior (P p.1 p.2 ((top_adj _ _).2 h))).toFinset := by
          intro z hz
          rcases mem_insert.1 hz with rfl | hz
          · exact List.mem_toFinset.2 hx
          · rw [mem_singleton.1 hz]; exact List.mem_toFinset.2 hy
        have := card_le_card hsub
        rw [card_pair (Ne.symm hyx)] at this
        exact this
      have := lb_le_two a (cls (f p.1)) (cls (f p.2))
      omega
  -- the total of the lower bounds, grouped by classes
  have htotal : total a = 2 * ∑ p ∈ S, lb a (cls (f p.1)) (cls (f p.2)) := by
    rw [← sum_eq_two_mul (fun w w' => lb a (cls (f w)) (cls (f w')))
      (fun _ _ => lb_symm _ _ _) (fun _ => by simp [lb, near_self])]
    rw [total, sum_by_class (fun w => cls (f w)) (fun i => ∑ w', lb a i (cls (f w')))]
    refine Finset.sum_congr rfl fun i _ => ?_
    rw [sum_by_class (fun w => cls (f w)) (fun j => lb a i j), hcnt, mul_sum]
    refine Finset.sum_congr rfl fun j _ => ?_
    rw [hcnt]; ring
  have hsum8 : a 0 + a 1 + a 2 + a 3 + a 4 = 8 := by
    have := card_eq_sum_card_fiberwise (f := cls) (s := B) (t := univ) (fun _ _ => mem_univ _)
    rw [hBcard, Fin.sum_univ_five] at this
    simp only [ha, cnt]
    omega
  have hcheck := count_check a (Nat.lt_succ_of_le (cnt_le_three B 0))
    (Nat.lt_succ_of_le (cnt_le_three B 1)) (Nat.lt_succ_of_le (cnt_le_three B 2))
    (Nat.lt_succ_of_le (cnt_le_three B 3)) (Nat.lt_succ_of_le (cnt_le_three B 4)) hsum8
  rw [htotal] at hcheck
  have := sum_le_sum hlower
  omega

/-- Hajós' conjecture fails for `k = 8`. -/
theorem hajos_conjecture : ¬
    ∀ {V : Type} [Fintype V] (G : SimpleGraph V) (k : ℕ),
      (k : ℕ∞) ≤ G.chromaticNumber → ContainsSubdivision (completeGraph (Fin k)) G := by
  intro h
  exact no_subdivision (h G 8 eight_le_chromaticNumber)

end HajosProof
