import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";

import { Button } from "@/components/Button";
import { EmptyState } from "@/components/EmptyState";
import { IncidentForm } from "@/components/incidents/IncidentForm";
import { Screen } from "@/components/Screen";
import { ScreenHeading } from "@/components/ScreenHeading";
import { StatusIndicator } from "@/components/StatusIndicator";
import { toDataError } from "@/data/errors";
import { getIncident, updateIncident } from "@/data/incidentRepository";
import type { Incident } from "@/data/models";

export default function EditIncident() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id: string }>();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;
  const [incident, setIncident] = useState<Incident | null | undefined>(undefined); // undefined = loading, null = missing
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getIncident(id)
      .then((found) => {
        if (!cancelled) setIncident(found);
      })
      .catch((failure: unknown) => {
        if (!cancelled) setLoadError(toDataError(failure).userMessage);
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  const goToList = () => router.dismissTo("/incidents");

  if (loadError) {
    return (
      <Screen>
        <ScreenHeading title="Edit incident" />
        <StatusIndicator label={loadError} variant="alert" />
        <Button label="Back to incidents" variant="secondary" onPress={goToList} />
      </Screen>
    );
  }
  if (incident === undefined) {
    return (
      <Screen>
        <ScreenHeading title="Edit incident" description="Loading..." />
      </Screen>
    );
  }
  if (incident === null) {
    return (
      <Screen>
        <ScreenHeading title="Edit incident" />
        <EmptyState title="Incident not found" message="This incident no longer exists on this phone." />
        <Button label="Back to incidents" onPress={goToList} />
      </Screen>
    );
  }

  return (
    <Screen keyboardAware>
      <ScreenHeading title="Edit incident" description="The incident keeps its ID, creation time and status." />
      <IncidentForm
        initial={incident}
        submitLabel="Save changes"
        onCancel={() => router.back()}
        onSubmit={async (data) => {
          try {
            await updateIncident(incident.id, data);
            // Back to the details screen that is already open underneath, not a second copy of it.
            router.dismissTo({ pathname: "/incidents/[id]", params: { id: incident.id, saved: "updated" } });
            return { ok: true };
          } catch {
            return { ok: false, message: "The changes could not be saved. The incident was not changed. Please try again." };
          }
        }}
      />
    </Screen>
  );
}
