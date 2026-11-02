import { useRouter } from "expo-router";

import { useAuth } from "@/auth/AuthProvider";
import { Screen } from "@/components/Screen";
import { ScreenHeading } from "@/components/ScreenHeading";
import { VictimForm } from "@/components/victims/VictimForm";
import { toDataError } from "@/data/errors";
import { createVictim } from "@/data/victimRepository";

export default function AddVictim() {
  const router = useRouter();
  const { state } = useAuth();
  const rescuerId = state.status === "unlocked" ? state.profile.id : null;

  return (
    <Screen keyboardAware>
      <ScreenHeading title="Add victim" description="You choose the triage priority. CADEM never picks it for you." />
      <VictimForm
        offerIncident
        submitLabel="Save victim"
        onCancel={() => router.back()}
        onSubmit={async (data) => {
          if (rescuerId === null) return { ok: false, message: "Unlock the app before saving." };
          try {
            const saved = await createVictim({ ...data, createdBy: rescuerId });
            // Only after the database has confirmed the save do we leave the form.
            router.replace({ pathname: "/victims/[id]", params: { id: saved.id, saved: "created" } });
            return { ok: true };
          } catch (problem) {
            if (toDataError(problem).code === "not-found") {
              return { ok: false, message: "The selected incident no longer exists. Clear it or choose another. Nothing was saved." };
            }
            return { ok: false, message: "The record could not be saved. Nothing was changed. Please try again." };
          }
        }}
      />
    </Screen>
  );
}
