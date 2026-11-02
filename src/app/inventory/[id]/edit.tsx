import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";

import { useAuth } from "@/auth/AuthProvider";
import { Button } from "@/components/Button";
import { EmptyState } from "@/components/EmptyState";
import { SupplyForm } from "@/components/inventory/SupplyForm";
import { Screen } from "@/components/Screen";
import { ScreenHeading } from "@/components/ScreenHeading";
import { StatusIndicator } from "@/components/StatusIndicator";
import { toDataError } from "@/data/errors";
import { getSupply, updateSupply } from "@/data/inventoryRepository";
import type { Supply } from "@/data/models";
import { supplySaveFailureMessage } from "@/inventory/supplyForm";

export default function EditSupply() {
  const router = useRouter();
  const { state } = useAuth();
  const rescuerId = state.status === "unlocked" ? state.profile.id : null;
  const params = useLocalSearchParams<{ id: string }>();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;
  const [supply, setSupply] = useState<Supply | null | undefined>(undefined); // undefined = loading, null = missing
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getSupply(id)
      .then((found) => {
        if (!cancelled) setSupply(found);
      })
      .catch((failure: unknown) => {
        if (!cancelled) setLoadError(toDataError(failure).userMessage);
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  const goToList = () => router.dismissTo("/inventory");

  if (loadError) {
    return (
      <Screen>
        <ScreenHeading title="Edit supply" />
        <StatusIndicator label={loadError} variant="alert" />
        <Button label="Back to inventory" variant="secondary" onPress={goToList} />
      </Screen>
    );
  }
  if (supply === undefined) {
    return (
      <Screen>
        <ScreenHeading title="Edit supply" description="Loading..." />
      </Screen>
    );
  }
  if (supply === null) {
    return (
      <Screen>
        <ScreenHeading title="Edit supply" />
        <EmptyState title="Supply not found" message="This supply no longer exists on this phone." />
        <Button label="Back to inventory" onPress={goToList} />
      </Screen>
    );
  }

  return (
    <Screen keyboardAware>
      <ScreenHeading title="Edit supply" description="The record keeps its ID. The update time and your name are refreshed." />
      <SupplyForm
        initial={supply}
        submitLabel="Save changes"
        onCancel={() => router.back()}
        onSubmit={async (data) => {
          if (rescuerId === null) return { ok: false, message: "Unlock the app before saving." };
          try {
            await updateSupply(supply.id, { ...data, updatedBy: rescuerId });
            // Back to the details screen that is already open underneath, not a second copy of it.
            router.dismissTo({ pathname: "/inventory/[id]", params: { id: supply.id, saved: "updated" } });
            return { ok: true };
          } catch (problem) {
            return { ok: false, message: supplySaveFailureMessage(problem, "update") };
          }
        }}
      />
    </Screen>
  );
}
