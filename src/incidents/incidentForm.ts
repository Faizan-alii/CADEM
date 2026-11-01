import { INCIDENT_LIMITS } from "../data/models";

export type IncidentFormValues = { title: string; description: string };
export type IncidentFormErrors = Partial<Record<"title" | "description", string>>;
export type IncidentFormData = { title: string; description: string | null };
export type IncidentFormResult = { ok: true; data: IncidentFormData } | { ok: false; errors: IncidentFormErrors };

export function validateIncidentForm(values: IncidentFormValues): IncidentFormResult {
  const errors: IncidentFormErrors = {};

  const title = values.title.trim().replace(/\s+/g, " ");
  if (title.length === 0) errors.title = "Enter a short title for the incident.";
  else if (title.length > INCIDENT_LIMITS.titleMax) {
    errors.title = `Use ${INCIDENT_LIMITS.titleMax} characters or fewer.`;
  }

  const description = values.description.trim();
  if (description.length > INCIDENT_LIMITS.descriptionMax) {
    errors.description = `The description can have ${INCIDENT_LIMITS.descriptionMax} characters at most.`;
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, data: { title, description: description.length > 0 ? description : null } };
}
