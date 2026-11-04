import {
  TRIAGE_PRIORITIES,
  VICTIM_LIMITS,
  VICTIM_STATUSES,
  type TriagePriority,
  type VictimStatus,
} from "../data/models";

// What the form holds while the user types: everything is text, nothing is chosen for them.
export type VictimFormValues = {
  label: string;
  ageText: string;
  area: string;
  triagePriority: TriagePriority | null;
  status: VictimStatus;
  notes: string;
};

export type VictimFormErrors = Partial<Record<"label" | "age" | "area" | "triagePriority" | "status" | "notes", string>>;

// What is saved once the form is valid.
export type VictimFormData = {
  label: string;
  ageYears: number | null;
  area: string | null;
  triagePriority: TriagePriority;
  status: VictimStatus;
  notes: string | null;
  // Set only by the Add form (null = no incident). Left out when editing, so an edit never changes the link.
  incidentId?: string | null;
};

export type VictimFormResult =
  | { ok: true; data: VictimFormData }
  | { ok: false; errors: VictimFormErrors };

export function validateVictimForm(values: VictimFormValues): VictimFormResult {
  const errors: VictimFormErrors = {};

  const label = values.label.trim().replace(/\s+/g, " ");
  if (label.length === 0) errors.label = "Enter a name or a temporary label.";
  else if (label.length > VICTIM_LIMITS.labelMax) {
    errors.label = `Use ${VICTIM_LIMITS.labelMax} characters or fewer.`;
  }

  let ageYears: number | null = null;
  const ageText = values.ageText.trim();
  if (ageText.length > 0) {
    if (!/^[0-9]{1,3}$/.test(ageText)) errors.age = "Age must be a whole number, for example 34.";
    else {
      ageYears = Number(ageText);
      if (ageYears > VICTIM_LIMITS.ageMax) {
        errors.age = `Age must be between 0 and ${VICTIM_LIMITS.ageMax}. Leave it empty if unknown.`;
      }
    }
  }

  const area = values.area.trim().replace(/\s+/g, " ");
  if (area.length > VICTIM_LIMITS.areaMax) errors.area = `Use ${VICTIM_LIMITS.areaMax} characters or fewer.`;

  if (values.triagePriority === null || !TRIAGE_PRIORITIES.includes(values.triagePriority)) {
    errors.triagePriority = "Choose a triage priority.";
  }
  if (!VICTIM_STATUSES.includes(values.status)) errors.status = "Choose a record status.";

  const notes = values.notes.trim();
  if (notes.length > VICTIM_LIMITS.notesMax) {
    errors.notes = `Notes can have ${VICTIM_LIMITS.notesMax} characters at most.`;
  }

  // The database also enforces this: a deceased record is never "in care".
  if (values.triagePriority === "DECEASED" && values.status === "IN_CARE" && !errors.status) {
    errors.status = "A DECEASED record cannot be In care. Choose another record status.";
  }

  // A missing person has not been found, so the record cannot be in care or transferred.
  if (values.triagePriority === "MISSING" && (values.status === "IN_CARE" || values.status === "TRANSFERRED") && !errors.status) {
    errors.status = "A MISSING record can only be Registered or Closed. When the person is found, change the triage priority.";
  }

  if (Object.keys(errors).length > 0 || values.triagePriority === null) return { ok: false, errors };
  return {
    ok: true,
    data: {
      label,
      ageYears,
      area: area.length > 0 ? area : null,
      triagePriority: values.triagePriority,
      status: values.status,
      notes: notes.length > 0 ? notes : null,
    },
  };
}
