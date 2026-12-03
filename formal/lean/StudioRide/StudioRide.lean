import Lean

namespace StudioRide

/-- Abstract owner-local slot. A receipt identifier is an arbitrary natural number.
    No cryptographic or network-finality semantics are assumed by this model. -/
inductive Slot where
  | missing
  | executed (receipt : Nat)
  | finalized (receipt : Nat)
  deriving DecidableEq, Repr

def receiptId : Slot → Option Nat
  | .missing => none
  | .executed r => some r
  | .finalized r => some r

def submit (s : Slot) (attempt : Nat) : Slot :=
  match s with
  | .missing => .executed attempt
  | _ => s

def finalize : Slot → Slot
  | .executed r => .finalized r
  | s => s

def isFinal : Slot → Bool
  | .finalized _ => true
  | _ => false

theorem submit_idempotent (s : Slot) (first retry : Nat) :
    submit (submit s first) retry = submit s first := by
  cases s <;> rfl

theorem first_receipt_preserved (s : Slot) (retry original : Nat)
    (h : receiptId s = some original) :
    receiptId (submit s retry) = some original := by
  cases s with
  | missing => simp [receiptId] at h
  | executed r => exact h
  | finalized r => exact h

theorem finalize_preserves_receipt (s : Slot) :
    receiptId (finalize s) = receiptId s := by
  cases s <;> rfl

theorem finalize_idempotent (s : Slot) :
    finalize (finalize s) = finalize s := by
  cases s <;> rfl

theorem retry_after_finalization (s : Slot) (attempt retry : Nat) :
    submit (finalize (submit s attempt)) retry = finalize (submit s attempt) := by
  cases s <;> rfl

def readyToFulfill (need offer acceptance confirmation : Slot) : Bool :=
  isFinal need && isFinal offer && isFinal acceptance && isFinal confirmation

def closed (need offer acceptance confirmation fulfillment acknowledgment : Slot) : Bool :=
  readyToFulfill need offer acceptance confirmation &&
    isFinal fulfillment && isFinal acknowledgment

theorem no_fulfillment_before_confirmation_finality
    (need offer acceptance confirmation : Slot) (h : isFinal confirmation = false) :
    readyToFulfill need offer acceptance confirmation = false := by
  simp [readyToFulfill, h]

theorem closure_requires_all_finalized
    (need offer acceptance confirmation fulfillment acknowledgment : Slot)
    (h : closed need offer acceptance confirmation fulfillment acknowledgment = true) :
    isFinal need = true ∧ isFinal offer = true ∧ isFinal acceptance = true ∧
    isFinal confirmation = true ∧ isFinal fulfillment = true ∧ isFinal acknowledgment = true := by
  simpa [closed, readyToFulfill, and_assoc] using h

#print axioms submit_idempotent
#print axioms first_receipt_preserved
#print axioms finalize_preserves_receipt
#print axioms finalize_idempotent
#print axioms retry_after_finalization
#print axioms no_fulfillment_before_confirmation_finality
#print axioms closure_requires_all_finalized

end StudioRide
