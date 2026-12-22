/-!
# How to read a Ramify tree

Blue boxes are goals, what is left to prove, with what you may assume above
the `⊢` line. Green boxes are tactics, the steps that turn one goal into the
next. A step that splits a goal opens one branch per case.
-/
-- @try exact Or.inl h
-- @try exact Or.inr h
-- @try omega
theorem tour_reading : ∀ n m : Nat, n ≤ m ∨ m ≤ n := by
  intro n m
  -- .mark The split is the whole proof: `Nat.le_total` hands back one of two
  -- cases, and each branch closes with the hypothesis it was given.
  rcases Nat.le_total n m with h | h
  · left
    exact h
  · right
    exact h
