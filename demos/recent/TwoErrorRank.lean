/-
Copyright (c) 2026 The two-error-rank-bounds contributors.
Released under the MIT license, whose text is at the end of this file; see NOTICE.
From https://github.com/huangliangmengdie/two-error-rank-bounds (Proof/Spread/ATGMinor,
ATGLattice, ATGProject, ATGDet, ATGBound and ATGBlocks.lean, commit 3ae9e7e). Changed here:
the six files are joined into one, without their `module` headers; five lines use the names
two Mathlib lemmas have in v4.37.1; and this header and the introduction were added.
-/
import Mathlib

/-!
# A rank bound from arithmetic tensor geometry

Write a large identity matrix as `2⁻ᵇ Z + 2^q G` plus a small error, with `Z` and `G` made
of integers. Then `Z` cannot have small rank. OpenAI's *Arithmetic tensor geometry*
(December 2026) proves a bound of this kind, its Theorem 2.1. This version is from an
independent preprint, not yet peer reviewed.
-/

/-! Rectangular minor extraction and two trace estimates for real matrices.
All ranks in this development are ordinary real matrix ranks. -/
noncomputable section
namespace Spread.ATG
open Matrix Finset Module
open scoped Matrix
variable {I J : Type} [Fintype I] [Fintype J]

omit [Fintype I] in
theorem columns (A : Matrix I J ℝ) {m : ℕ} (hm : A.rank=m) :
    ∃ c : Fin m → J, Function.Injective c ∧
       Submodule.span ℝ (Set.range (A.col ∘ c)) = Submodule.span ℝ (Set.range A.col) := by
  obtain ⟨T,f,hf,h,e⟩ := exists_linearIndependent' ℝ A.col
  let _ := Fintype.ofInjective f hf
  have r : Fintype.card T = m := by
    rw [←hm,←finrank_span_range_col,←h,finrank_span_eq_card e]
  let u := (Fintype.equivFinOfCardEq r).symm
  refine ⟨f ∘ u, hf.comp u.injective,?_⟩
  change Submodule.span ℝ (Set.range ((A.col ∘ f) ∘ u)) = _
  rw [u.surjective.range_comp,h]

theorem full_rank [DecidableEq I] {A : Matrix I I ℝ} (h : A.rank = Fintype.card I) :
    IsUnit A.det := by
  rw [←isUnit_iff_isUnit_det,←mulVec_surjective_iff_isUnit,mulVec_surjective_iff_rank_eq_card]
  exact h

theorem minor (A : Matrix I J ℝ) :
    ∃ r : Fin A.rank → I, ∃ c : Fin A.rank → J,
      Function.Injective r ∧ Function.Injective c ∧ (A.submatrix r c).det ≠ 0 := by
  obtain ⟨c,hc,e⟩ := columns A (m:=A.rank) rfl
  let C := A.submatrix id c
  have ec : C.rank = A.rank := by
    exact (finrank_span_range_col C).trans ((congrArg (fun S : Submodule ℝ (I → ℝ) => finrank ℝ S) e).trans (finrank_span_range_col A).symm)
  obtain ⟨r,hr,f⟩ := columns Cᵀ (m:=A.rank) (by rw [rank_transpose,ec])
  refine ⟨r,c,hr,hc,?_⟩
  apply IsUnit.ne_zero
  apply full_rank
  rw [Fintype.card_fin]
  refine Eq.trans ?_ ec
  rw [←finrank_span_range_row,←finrank_span_range_row C]
  exact congrArg (fun S : Submodule ℝ (Fin A.rank → ℝ) => finrank ℝ S) f

def energy (M : Matrix I J ℝ) := ∑ j, ∑ i, M i j ^ 2

lemma energy_nonneg (M : Matrix I J ℝ) : 0 ≤ energy M :=
  sum_nonneg fun _ _ => sum_nonneg fun _ _ => sq_nonneg _

lemma trace_gram (M : Matrix I J ℝ) : (Mᵀ * M).trace = energy M := by
  simp only [trace,diag_apply,Matrix.mul_apply,transpose_apply,energy,sq]

lemma sum_inj_le {f : I → J} (hf : Function.Injective f) (g : J → ℝ)
    (hg : ∀ j, 0 ≤ g j) : ∑ i, g (f i) ≤ ∑ j, g j := by
  classical
  rw [←sum_image hf.injOn]
  exact sum_le_sum_of_subset_of_nonneg (subset_univ _) (fun j _ _ => hg j)

lemma energy_sub {K L : Type} [Fintype K] [Fintype L] (M : Matrix I J ℝ)
    {r : K → I} {c : L → J} (hr : Function.Injective r) (hc : Function.Injective c) :
    energy (M.submatrix r c) ≤ energy M := by
  unfold energy
  refine le_trans ?_ (sum_inj_le hc _ (fun _ => sum_nonneg fun _ _ => sq_nonneg _))
  exact sum_le_sum fun j _ => sum_inj_le hr (fun i => M i (c j)^2) (fun _ => sq_nonneg _)

end Spread.ATG

end

/-! A divisibility witness for each minor after clearing denominators.
No separation between the sizes of the two errors is assumed. -/
noncomputable section
namespace Spread.ATG
open Matrix Finset Module
open scoped Matrix
variable {I J : Type}

def cast (Z : Matrix I J ℤ) : Matrix I J ℝ := Z.map (Int.castRingHom ℝ)

def approx (b q : ℕ) (Z G : Matrix I J ℤ) : Matrix I J ℝ :=
  (2^b : ℝ)⁻¹ • cast Z + (2^q : ℝ) • cast G

lemma approx_select {K L : Type} (b q : ℕ) (Z G : Matrix I J ℤ) (r : K → I) (c : L → J) :
    (approx b q Z G).submatrix r c = approx b q (Z.submatrix r c) (G.submatrix r c) := rfl

variable [Fintype I] [DecidableEq I]

lemma det_cast (A : Matrix I I ℤ) : (cast A).det = (A.det:ℝ) :=
  ((Int.castRingHom ℝ).map_det A).symm

lemma row_bound (s : Finset I) (Z Y : Matrix I I ℤ)
    (h : (Matrix.of (s.piecewise Z Y)).det ≠ 0) : s.card ≤ (cast Z).rank := by
  have g : (cast (Matrix.of (s.piecewise Z Y))).det ≠ 0 := by rw [det_cast];exact_mod_cast h
  have t := (linearIndependent_rows_of_det_ne_zero g).comp (fun i : ↥s => i.val)
    Subtype.val_injective
  rw [←Fintype.card_coe,←finrank_span_eq_card t,←finrank_span_range_row]
  apply Submodule.finrank_mono
  apply Submodule.span_mono
  rintro _ ⟨i,rfl⟩
  exact ⟨i.val,by funext j;simp [cast,Function.comp,Finset.piecewise,i.property]⟩

lemma mixed (s : Finset I) (Z Y : Matrix I I ℤ) (m : ℤ) :
    detRowAlternating (s.piecewise Z (m • Y)) =
      m^sᶜ.card * (Matrix.of (s.piecewise Z Y)).det := by
  let f (i : I) := if i ∈ sᶜ then m else 1
  have a : s.piecewise Z (m • Y) = fun i => f i • s.piecewise Z Y i := by
    funext i j
    by_cases h : i ∈ s <;> simp [Finset.piecewise,f,h]
  have b : ∏ i, f i = m^sᶜ.card := by
    unfold f
    rw [Finset.prod_ite_mem _ _ (fun _ => m),univ_inter,prod_const]
  rw [a,AlternatingMap.map_smul_univ,b]
  rfl

lemma det_divisible (Z G : Matrix I I ℤ) (m : ℤ) :
    m^Fintype.card I ∣ m^(cast Z).rank * (Z + m • G).det := by
  have x : (Z + m • G).det =
      ∑ s : Finset I, detRowAlternating (s.piecewise Z (m • G)) := by
    exact detRowAlternating.map_add_univ Z (m • G)
  rw [x,mul_sum]
  refine Finset.dvd_sum fun s _ => ?_
  rw [mixed,←mul_assoc,←pow_add]
  by_cases e : (Matrix.of (s.piecewise Z G)).det = 0
  · simp [e]
  apply dvd_mul_of_dvd_left
  apply pow_dvd_pow
  rw [card_compl]
  have h := row_bound s Z G e
  omega

theorem scaled (b q : ℕ) (Z G : Matrix I I ℤ) :
    ((Z + (2^(b+q):ℤ) • G).det:ℝ) =
      (2^b:ℝ)^Fintype.card I * (approx b q Z G).det := by
  rw [←det_cast,←det_smul]
  congr 1
  ext i j
  simp only [cast,approx,Matrix.map_apply,Int.coe_castRingHom,Matrix.add_apply,Matrix.smul_apply,
    smul_eq_mul,Int.cast_add,Int.cast_mul,Int.cast_pow,Int.cast_ofNat,pow_add]
  field_simp

theorem norm_lower (b q : ℕ) (Z G : Matrix I I ℤ) (h : (approx b q Z G).det ≠ 0) :
    (2^(b+q):ℝ)^Fintype.card I ≤
      (2^(b+q):ℝ)^(cast Z).rank * ((2^b:ℝ)^Fintype.card I * |(approx b q Z G).det|) := by
  have d : (Z + (2^(b+q):ℤ) • G).det ≠ 0 := by
    intro e
    have g := scaled b q Z G
    rw [e,Int.cast_zero] at g
    exact mul_ne_zero (by positivity) h g.symm
  have e := Int.le_of_dvd (abs_pos.mpr (mul_ne_zero
    (show ((2^(b+q):ℤ)^(cast Z).rank) ≠ 0 by positivity) d))
    ((dvd_abs _ _).mpr (det_divisible Z G (2^(b+q))))
  have g := Int.cast_le (R:=ℝ) |>.mpr e
  rw [Int.cast_abs,Int.cast_mul,scaled b q Z G] at g
  push_cast at g
  rw [abs_mul,abs_of_pos (by positivity),abs_mul,abs_of_pos (by positivity)] at g
  exact g

end Spread.ATG

end

/-! The energy that can be saved by subtracting a matrix of rank s is
at most s. Retaining the remainder gives a stronger log-determinant bound. -/
noncomputable section
namespace Spread.ATG
open Matrix Finset Module
open scoped Matrix
variable {I : Type} [Fintype I]

theorem projection (A : Matrix I I ℝ) :
    ∃ P : Matrix I I ℝ, Pᵀ=P ∧ P*P=P ∧ P*A=A ∧ P.trace=(A.rank:ℝ) := by
  obtain ⟨c,_,e⟩ := columns A (m:=A.rank) rfl
  let C := A.submatrix id c
  have ec : C.rank = A.rank := by
    exact (finrank_span_range_col C).trans ((congrArg
      (fun S : Submodule ℝ (I → ℝ) => finrank ℝ S) e).trans (finrank_span_range_col A).symm)
  let B := Cᵀ * C
  have u : IsUnit B.det := full_rank (by rw [show B = Cᵀ*C from rfl,rank_transpose_mul_self,
    Fintype.card_fin,ec])
  let P := C * B⁻¹ * Cᵀ
  have fixed : P*C=C := by
    unfold P
    rw [Matrix.mul_assoc,Matrix.mul_assoc,show Cᵀ*C = B from rfl,nonsing_inv_mul _ u,Matrix.mul_one]
  refine ⟨P,?_,?_,?_,?_⟩
  · have sym : Bᵀ=B := by rw [show B = Cᵀ*C from rfl,transpose_mul,transpose_transpose]
    rw [show P = C * B⁻¹ * Cᵀ from rfl,transpose_mul,transpose_transpose,
      transpose_mul,transpose_nonsing_inv,sym,Matrix.mul_assoc]
  · conv_lhs => rhs; unfold P
    rw [←Matrix.mul_assoc,←Matrix.mul_assoc,fixed]
  · have h (i : I) : A.col i ∈ LinearMap.range C.mulVecLin := by
      rw [range_mulVecLin]
      change A.col i ∈ Submodule.span ℝ (Set.range (A.col ∘ c))
      rw [e]
      exact Submodule.subset_span (Set.mem_range_self _)
    ext i j
    have a : P *ᵥ A.col j = A.col j := by
      obtain ⟨v,hv⟩ := h j
      rw [←hv,mulVecLin_apply,mulVec_mulVec,fixed]
    exact congrFun a i
  · unfold P
    rw [trace_mul_cycle,show Cᵀ*C=B from rfl,mul_nonsing_inv B u,trace_one,Fintype.card_fin]

def saving (A : Matrix I I ℝ) := 2 * A.trace - energy A

lemma product_trace (P A : Matrix I I ℝ) : (Pᵀ * A).trace = ∑ j, ∑ i, P i j * A i j := by
  simp only [trace,diag_apply,Matrix.mul_apply,transpose_apply]

lemma line_bound (A : Matrix I I ℝ) (t : ℝ) :
    0 ≤ energy A - 2*t*A.trace + t^2*A.rank := by
  obtain ⟨P,sy,h₁,h₂,tr⟩ := projection A
  have q : energy P = A.rank := by rw [←trace_gram,sy,h₁,tr]
  have c : (Pᵀ * A).trace = A.trace := by rw [sy,h₂]
  rw [←q,←c,product_trace,energy,energy,mul_sum,mul_sum,←sum_sub_distrib,←sum_add_distrib]
  apply sum_nonneg
  intro j _
  rw [mul_sum,mul_sum,←sum_sub_distrib,←sum_add_distrib]
  exact sum_nonneg fun i _ => by
    nlinarith only [sq_nonneg (A i j - t * P i j)]

lemma saving_le (A : Matrix I I ℝ) : saving A ≤ A.rank := by
  unfold saving
  linarith only [line_bound A 1]

lemma energy_saving (A : Matrix I I ℝ) :
    energy A + 2*saving A ≤ 4*A.rank := by
  unfold saving
  linarith only [line_bound A 2]

end Spread.ATG

end

/-! Compare the dyadic lower bound with a tangent to the log-determinant
on the Gram matrix. The tangent at the squared singular value four
avoids the loss for large relative errors in the rank-only estimate. -/
noncomputable section
namespace Spread.ATG
open Matrix Finset Real
open scoped Matrix
variable {I J : Type} [Fintype I] [Fintype J]

lemma log_lower [DecidableEq I] (b q : ℕ) (Z G : Matrix I I ℤ)
    (h : (approx b q Z G).det ≠ 0) :
    q * (Fintype.card I:ℝ) * log 2 ≤
      (q+(b:ℝ)) * (cast Z).rank * log 2 + log |(approx b q Z G).det| := by
  have e := log_le_log (by positivity) (norm_lower b q Z G h)
  rw [log_mul (by positivity) (by positivity),log_mul (by positivity) (abs_ne_zero.mpr h),
    log_pow,log_pow,log_pow,log_pow,log_pow,log_pow] at e
  push_cast at e
  linarith only [e]

lemma tangent {x c : ℝ} (hx : 0 < x) (hc : 0 < c) :
    log x ≤ 2*log c + x/(c^2) - 1 := by
  have e := log_le_sub_one_of_pos (div_pos hx (pow_pos hc 2))
  rw [log_div hx.ne' (pow_pos hc 2).ne',log_pow] at e
  push_cast at e
  linarith only [e]

lemma log_upper [DecidableEq I] (M : Matrix I I ℝ)
    (h : M.det ≠ 0) {c : ℝ} (hc : 0 < c) :
    2 * log |M.det| ≤ Fintype.card I * (2*log c - 1) + energy M / c^2 := by
  have g : (Mᵀ * M).PosSemidef := by
    rw [←conjTranspose_eq_transpose_of_trivial]
    exact posSemidef_conjTranspose_mul_self _
  let x := g.isHermitian.eigenvalues
  have p : |M.det|^2 = ∏ i, x i := by
    rw [sq_abs,sq,←det_transpose M] -- the determinant of the transpose is unchanged
    simpa only [Matrix.det_mul,det_transpose,RCLike.ofReal_real_eq_id, id_eq] using
      g.isHermitian.det_eq_prod_eigenvalues
  have e : energy M = ∑ i, x i := by
    rw [←trace_gram]
    exact g.isHermitian.trace_eq_sum_eigenvalues
  have t : ∀ i ∈ (univ : Finset I), x i ≠ 0 := prod_ne_zero_iff.mp (by rw [←p];positivity)
  have s := sum_le_sum (s:=univ) fun i hi =>
    show log (x i) ≤ (2*log c-1)+x i/c^2 from by
      linarith only [tangent ((g.eigenvalues_nonneg i).lt_of_ne (t i hi).symm) hc]
  rw [←log_prod t,←p,log_pow,sum_add_distrib,sum_const,nsmul_eq_mul,card_univ,
    ←sum_div,←e] at s
  simpa only [Nat.cast_ofNat] using s

/-- A comparison with a free positive scale. -/
theorem compare (b q : ℕ) (Z G : Matrix I J ℤ) {c : ℝ} (hc : 0 < c) :
    let B := approx b q Z G
    q*(B.rank:ℝ)*log 2 ≤ (q+(b:ℝ))*(cast Z).rank*log 2 +
      (B.rank*(2*log c - 1) + energy B / c^2)/2 := by
  let B := approx b q Z G
  obtain ⟨r,t,hr,ht,h⟩ := minor B
  have a := log_lower b q (Z.submatrix r t) (G.submatrix r t) h
  have u := log_upper (B.submatrix r t) h hc
  rw [Fintype.card_fin] at a u
  have p : (q+(b:ℝ))*(cast (Z.submatrix r t)).rank*log 2 ≤
      (q+(b:ℝ))*(cast Z).rank*log 2 := by
    have w : (cast (Z.submatrix r t)).rank ≤ (cast Z).rank :=
      rank_submatrix_le (cast Z) r t
    gcongr
  have v := div_le_div_of_nonneg_right (energy_sub B hr ht) (sq_nonneg c)
  change q*(B.rank:ℝ)*log 2 ≤ _ + (B.rank*(2*log c - 1) + energy B / c^2)/2
  change (q:ℝ)*B.rank*log 2 ≤ _ + log |(B.submatrix r t).det| at a
  linarith only [a,u,p,v]

end Spread.ATG

end

/-! Two-error rank bounds for identity blocks. The loss in the size
of the nonzero minor and the surviving energy are linked. Keeping that
link gives log₂(1+ε), including for fixed positive relative error.
The second estimate is uniform in ε and useful for unequal fibres. -/
noncomputable section
namespace Spread.ATG
open Matrix Finset Real
variable {I : Type} [Fintype I]

def price (b q : ℕ) := (q+(b:ℝ))*log 2

def floorCost (q : ℕ) := ((q:ℝ)-1)*log 2 + 1/4

lemma price_pos (b : ℕ) {q : ℕ} (hq : 1 ≤ q) : 0 < price b q :=
  mul_pos (by have : (0:ℝ) < q := by exact_mod_cast (by omega : 0 < q)
              positivity) (log_pos (by norm_num))

lemma floorCost_pos {q : ℕ} (hq : 1 ≤ q) : 0 < floorCost q :=
  add_pos_of_nonneg_of_pos (mul_nonneg
    (sub_nonneg.mpr (by exact_mod_cast hq)) (log_nonneg (by norm_num))) (by norm_num)

theorem uniform (b : ℕ) {q : ℕ} (hq : 1 ≤ q) (Z G : Matrix I I ℤ) :
    floorCost q * saving (approx b q Z G) ≤ price b q * (cast Z).rank := by
  have a := compare b q Z G (c:=2) (by norm_num)
  have e := energy_saving (approx b q Z G)
  have h : 0 ≤ ((q:ℝ)-1)*log 2 := mul_nonneg
    (sub_nonneg.mpr (by exact_mod_cast hq)) (log_nonneg (by norm_num))
  have s := mul_le_mul_of_nonneg_left (saving_le (approx b q Z G)) h
  unfold floorCost price
  dsimp only at a
  linarith only [a,s,e]

lemma energy_control (A : Matrix I I ℝ) {ε : ℝ} (he : 0 ≤ ε)
    (h : (1-ε^2)*A.rank ≤ saving A) :
    energy A ≤ (1+ε)^2*A.rank := by
  by_cases z : ε = 0
  · subst ε
    have e : saving A = A.rank := by linarith only [h,saving_le A]
    -- Use positive tangents approaching the equality case.
    have t : ∀ δ : ℝ, 0 < δ → energy A ≤ (1+δ)^2*A.rank := by
      intro δ hd
      have r := line_bound A (1+δ)
      unfold saving at e
      apply le_of_mul_le_mul_left _ hd
      have h0 := mul_nonneg (sq_nonneg δ) (Nat.cast_nonneg (α:=ℝ) A.rank)
      have h1 := mul_nonneg hd.le h0
      nlinarith only [r, e, congrArg (fun x : ℝ => δ*x) e, h0,h1]
    have g : Continuous (fun δ : ℝ => (1+δ)^2*(A.rank:ℝ)) := by fun_prop
    exact le_of_tendsto_of_tendsto tendsto_const_nhds
      (g.continuousWithinAt (s:=Set.Ioi 0) (x:=0)) (Filter.eventually_of_mem self_mem_nhdsWithin t)
  apply le_of_mul_le_mul_left _ (lt_of_le_of_ne he (Ne.symm z))
  have a := line_bound A (1+ε)
  have r := mul_le_mul_of_nonneg_left h (show 0 ≤ 1+ε by linarith)
  unfold saving at r
  linarith only [a,r]

variable [DecidableEq I]

def loss (A : Matrix I I ℝ) := energy (1-A)

lemma saving_eq (A : Matrix I I ℝ) : saving A = Fintype.card I - loss A := by
  have a : loss A = Fintype.card I - 2*A.trace + energy A := by
    have d (j : I) : (∑ i, ((1-A) i j)^2) = 1 - 2*A j j + ∑ i, A i j ^ 2 := by
      have e (i : I) : ((1-A) i j)^2 =
          (if i=j then 1-2*A j j else 0) + (A i j)^2 := by
        by_cases h : i=j
        · subst i;rw [Matrix.sub_apply,Matrix.one_apply_eq,ite_eq_left rfl];ring
        rw [Matrix.sub_apply,Matrix.one_apply_ne h,ite_eq_right h];ring
      simp only [e,sum_add_distrib,Fintype.sum_ite_eq']
    simp only [loss,energy,d,sum_add_distrib,sum_sub_distrib,sum_const,card_univ,
      nsmul_eq_mul,mul_one,←mul_sum,trace,diag_apply]
  rw [a,saving]
  ring

theorem identity_bound (b : ℕ) {q : ℕ} (hq : 1 ≤ q) (Z G : Matrix I I ℤ)
    {ε : ℝ} (he : 0 ≤ ε) (h1 : ε < 1)
    (herr : loss (approx b q Z G) ≤ ε^2*Fintype.card I) :
    ((q:ℝ)*log 2 - log (1+ε)) * ((1-ε^2)*Fintype.card I) ≤
      price b q * (cast Z).rank := by
  let B := approx b q Z G
  have h : (1-ε^2)*Fintype.card I ≤ saving B := by
    rw [saving_eq];dsimp only [B];linarith only [herr]
  have hc : 0 < 1 + ε := by linarith
  have a : 0 ≤ 1-ε^2 := by nlinarith
  have t := mul_le_mul_of_nonneg_left
    (show (B.rank:ℝ) ≤ Fintype.card I by exact_mod_cast B.rank_le_card_height) a
  have e := energy_control B he (t.trans h)
  have w : energy B / (1+ε)^2 ≤ B.rank :=
    (div_le_iff₀ (pow_pos hc 2)).mpr (by rwa [mul_comm])
  have x : 0 ≤ (q:ℝ)*log 2 - log (1+ε) := by
    have s : 1 ≤ (q:ℝ) := by exact_mod_cast hq
    have y := log_le_log hc (show 1+ε ≤ 2 by linarith)
    nlinarith only [y,mul_le_mul_of_nonneg_right s (log_nonneg (by norm_num : (1:ℝ)≤2))]
  refine le_trans (mul_le_mul_of_nonneg_left (h.trans (saving_le B)) x) ?_
  have u := compare b q Z G hc
  dsimp only at u
  unfold price
  dsimp only [B] at *
  linarith only [u,w]

end Spread.ATG

end

/-! A product of shared indices, flattened along any cut, consists of
identity blocks and zero padding up to row/column permutations. The
maps below index the nonzero part without assuming a particular order. -/
noncomputable section
namespace Spread.ATG
open Matrix Finset Real
variable {I J K A D : Type} [Fintype I] [Fintype J] [Fintype K] [DecidableEq K]
  [Fintype A] [Fintype D]

/-- Average over copies of the same identity block. The total
Frobenius error may also have contributions on the padded rows. -/
theorem blocks [Nonempty A] [Nonempty D] (Y : Matrix I J ℝ)
    (r : A × K → I) (c : D × K → J)
    (hr : Function.Injective r) (hc : Function.Injective c)
    (hid : ∀ a d i j, Y (r (a,i)) (c (d,j)) = if i=j then 1 else 0)
    (b : ℕ) {q : ℕ} (hq : 1 ≤ q) (Z G : Matrix I J ℤ)
    {ε : ℝ} (he : 0 ≤ ε) (h1 : ε < 1)
    (herr : energy (Y - approx b q Z G) ≤
      Fintype.card A * (Fintype.card D * (ε^2 * Fintype.card K))) :
    ((q:ℝ)*log 2 - log (1+ε)) * ((1-ε^2)*Fintype.card K) ≤
      price b q * (cast Z).rank := by
  let R (a : A) (i : K) := r (a,i)
  let C (d : D) (j : K) := c (d,j)
  let E := Y - approx b q Z G
  have tot : (∑ a, ∑ d, energy (E.submatrix (R a) (C d))) ≤
      Fintype.card A * (Fintype.card D * (ε^2 * Fintype.card K)) := by
    refine le_trans ?_ ((energy_sub E hr hc).trans herr)
    simp only [energy,Fintype.sum_prod_type,submatrix_apply,R,C]
    rw [sum_comm]
    exact le_of_eq (sum_congr rfl fun _ _ => sum_comm)
  obtain ⟨a,d,small⟩ : ∃ a d, energy (E.submatrix (R a) (C d)) ≤ ε^2 * Fintype.card K := by
    by_contra! hn
    apply tot.not_gt
    have w : (∑ _a : A, ∑ _d : D, ε^2 * Fintype.card K) =
        Fintype.card A * (Fintype.card D * (ε^2 * Fintype.card K)) := by
      rw [sum_const,card_univ,nsmul_eq_mul,sum_const,card_univ,nsmul_eq_mul]
    rw [←w]
    exact sum_lt_sum_of_nonempty univ_nonempty fun a _ =>
      sum_lt_sum_of_nonempty univ_nonempty fun d _ => hn a d
  have w : Y.submatrix (R a) (C d) = 1 := by
    ext i j
    simp only [R,C,submatrix_apply,hid,Matrix.one_apply]
  change energy (Y.submatrix (R a) (C d) - (approx b q Z G).submatrix (R a) (C d)) ≤ _ at small
  rw [w,approx_select] at small
  have low := identity_bound b hq (Z.submatrix (R a) (C d)) (G.submatrix (R a) (C d)) he h1 small
  apply le_trans low
  exact mul_le_mul_of_nonneg_left
    (Nat.cast_le.mpr (rank_submatrix_le (cast Z) (R a) (C d))) (price_pos b hq).le

end Spread.ATG

end

/-
MIT License

Copyright (c) 2026 The two-error-rank-bounds contributors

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
