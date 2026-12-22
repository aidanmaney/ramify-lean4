/-!
# √2 is irrational

There is no fraction `p / q` in lowest terms whose square is 2: if there
were, `p` and `q` would both be even.
-/
-- @depth 9
-- @try omega
theorem sqrt_two_irrational :
    ¬ ∃ p q : Nat, 0 < q ∧ Nat.Coprime p q ∧ p ^ 2 = 2 * q ^ 2 := by
  -- If `n²` is even then `n` is even: the parity fact the argument leans on.
  -- (An odd number's square is odd: check both remainders.)
  have even_of_even_sq : ∀ n : Nat, n ^ 2 % 2 = 0 → n % 2 = 0 :=
    fun n h => by rcases Nat.mod_two_eq_zero_or_one n with h0 | h1 <;> simp_all [Nat.pow_mod]
  -- Suppose `p / q` were such a fraction, in lowest terms.
  rintro ⟨p, q, hq, hcop, h⟩
  -- `p² = 2q²` is even, so `p` is even: `p = 2k`.
  have hp : p % 2 = 0 := even_of_even_sq p (by omega)
  obtain ⟨k, rfl⟩ : ∃ k, p = 2 * k := ⟨p / 2, by omega⟩
  -- Then `4k² = 2q²`, so `q² = 2k²` is even too, and so is `q`.
  have hq2 : q ^ 2 = 2 * k ^ 2 := by rw [Nat.mul_pow] at h; omega
  have hqe : q % 2 = 0 := even_of_even_sq q (by omega)
  -- Now 2 divides both `p` and `q`, but the fraction was in lowest terms.
  have h2 : 2 ∣ Nat.gcd (2 * k) q := Nat.dvd_gcd ⟨k, rfl⟩ (Nat.dvd_of_mod_eq_zero hqe)
  rw [hcop.gcd_eq_one] at h2
  omega
