/-!
# Cantor's diagonal argument

No `f` maps `α` onto its predicates (its subsets). If one did, some `d` would
hit the diagonal, `fun x => ¬ f x x`, and `f d d` could be neither true nor
false.
-/
-- @depth 5
-- @try exact hdd
-- @try rw [hd] at hdd
-- @try contradiction
theorem cantor : ∀ (α : Type) (f : α → α → Prop), ¬ Function.Surjective f := by
  -- Suppose `f` were onto.
  intro α f h
  -- The diagonal: the points not in their own image. Being onto, `f`
  -- reaches it from some point `d`.
  obtain ⟨d, hd⟩ := h (fun x => ¬ f x x)
  -- Is `d` in its own image `f d`? Either answer contradicts itself.
  by_cases hdd : f d d
  · -- If `f d d`, then `d` is on the diagonal, so `¬ f d d`.
    apply absurd hdd
    rw [hd] at hdd
    exact hdd
  · -- If not, `d` passes the diagonal's test, so `f d d` after all.
    apply hdd
    rw [hd]
    exact hdd
