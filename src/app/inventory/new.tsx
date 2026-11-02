import { useRouter } from "expo-router";

import { useAuth } from "@/auth/AuthProvider";
import { SupplyForm } from "@/components/inventory/SupplyForm";
import { Screen } from "@/components/Screen";
import { ScreenHeading } from "@/components/ScreenHeading";
import { createSupply } from "@/data/inventoryRepository";
import { supplySaveFailureMessage } from "@/inventory/supplyForm";

export default function AddSupply() {
  const router = useRouter();
  const { state } = useAuth();
  const rescuerId = state.status === "unlocked" ? state.profile.id : null;

  return (
    <Screen keyboardAware>
      <ScreenHeading title="Add supply" description="All four fields are required. Quantities are whole numbers." />
      <SupplyForm
        submitLabel="Save supply"
        onCancel={() => router.back()}
        onSubmit={async (data) => {
          if (rescuerId === null) return { ok: false, message: "Unlock the app before saving." };
          try {
            const saved = await createSupply({ ...data, updatedBy: rescuerId });
            // Only after the database has confirmed the save do we leave the form.
            router.replace({ pathname: "/inventory/[id]", params: { id: saved.id, saved: "created" } });
            return { ok: true };
          } catch (problem) {
            return { ok: false, message: supplySaveFailureMessage(problem, "save") };
          }
        }}
      />
    </Screen>
  );
}
