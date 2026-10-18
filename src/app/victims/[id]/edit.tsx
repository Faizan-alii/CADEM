import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";

import { Button } from "@/components/Button";
import { EmptyState } from "@/components/EmptyState";
import { Screen } from "@/components/Screen";
import { ScreenHeading } from "@/components/ScreenHeading";
import { StatusIndicator } from "@/components/StatusIndicator";
import { VictimForm } from "@/components/victims/VictimForm";
import { toDataError } from "@/data/errors";
import type { Victim } from "@/data/models";
import { getVictim, updateVictim } from "@/data/victimRepository";

export default function EditVictim() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id: string }>();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;
  const [victim, setVictim] = useState<Victim | null | undefined>(undefined); // undefined = loading, null = missing
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getVictim(id)
      .then((found) => {
        if (!cancelled) setVictim(found);
      })
      .catch((failure: unknown) => {
        if (!cancelled) setLoadError(toDataError(failure).userMessage);
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  const goToList = () => router.dismissTo("/victims");

  if (loadError) {
    return (
      <Screen>
        <ScreenHeading title="Edit victim" />
        <StatusIndicator label={loadError} variant="alert" />
        <Button label="Back to victims" variant="secondary" onPress={goToList} />
      </Screen>
    );
  }
  if (victim === undefined) {
    return (
      <Screen>
        <ScreenHeading title="Edit victim" description="Loading..." />
      </Screen>
    );
  }
  if (victim === null) {
    return (
      <Screen>
        <ScreenHeading title="Edit victim" />
        <EmptyState title="Record not found" message="This record no longer exists on this phone." />
        <Button label="Back to victims" onPress={goToList} />
      </Screen>
    );
  }

  return (
    <Screen keyboardAware>
      <ScreenHeading title="Edit victim" description="The record keeps its ID and creation time." />
      <VictimForm
        initial={victim}
        submitLabel="Save changes"
        onCancel={() => router.back()}
        onSubmit={async (data) => {
          try {
            await updateVictim(victim.id, data);
            // Back to the details screen that is already open underneath, not a second copy of it.
            router.dismissTo({ pathname: "/victims/[id]", params: { id: victim.id, saved: "updated" } });
            return { ok: true };
          } catch {
            return { ok: false, message: "The changes could not be saved. The record was not changed. Please try again." };
          }
        }}
      />
    </Screen>
  );
}
