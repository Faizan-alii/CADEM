import { useRouter } from "expo-router";

import { useAuth } from "@/auth/AuthProvider";
import { IncidentForm } from "@/components/incidents/IncidentForm";
import { Screen } from "@/components/Screen";
import { ScreenHeading } from "@/components/ScreenHeading";
import { createIncident } from "@/data/incidentRepository";

export default function CreateIncident() {
  const router = useRouter();
  const { state } = useAuth();
  const rescuerId = state.status === "unlocked" ? state.profile.id : null;

  return (
    <Screen keyboardAware>
      <ScreenHeading title="Create incident" description="Only the title is required. A new incident starts as Open." />
      <IncidentForm
        submitLabel="Save incident"
        onCancel={() => router.back()}
        onSubmit={async (data) => {
          if (rescuerId === null) return { ok: false, message: "Unlock the app before saving." };
          try {
            const saved = await createIncident({ ...data, reportedBy: rescuerId });
            // Only after the database has confirmed the save do we leave the form.
            router.replace({ pathname: "/incidents/[id]", params: { id: saved.id, saved: "created" } });
            return { ok: true };
          } catch {
            return { ok: false, message: "The incident could not be saved. Nothing was changed. Please try again." };
          }
        }}
      />
    </Screen>
  );
}
