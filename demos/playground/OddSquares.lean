/-!
# The odd numbers add up to squares

`1 + 3 + 5 + ⋯ + (2n − 1) = n²`: each odd number adds one more L-shaped
border to the square before it. The proof is by induction on `n`.
-/
-- @depth 6
-- @try omega
-- @try simp [odds]
-- @try grind
-- @try simp [odds, *]
-- @try rw [odds, ih]
-- @try simp_all [odds]
/-- `odds n` is `1 + 3 + ⋯ + (2n − 1)`, the first `n` odd numbers added up. -/
def odds : Nat → Nat
  | 0 => 0
  | n + 1 => odds n + (2 * n + 1)

theorem odds_eq_sq : ∀ n : Nat, odds n = n * n := by
  intro n
  -- True for 0, and if true for `k` then true for `k + 1`.
  induction n
  · rfl
  · -- Add the next odd number, `2k + 1`, to the sum for `k`, which is `k²`.
    rename_i k ih
    rw [odds, ih]
    -- `k² + (2k + 1) = (k + 1)²`.
    grind
