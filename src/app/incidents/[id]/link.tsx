import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { Button } from "@/components/Button";
import { EmptyState } from "@/components/EmptyState";
import { Screen } from "@/components/Screen";
import { ScreenHeading } from "@/components/ScreenHeading";
import { StatusIndicator } from "@/components/StatusIndicator";
import { TextField } from "@/components/TextField";
import { VictimCard } from "@/components/victims/VictimCard";
import { colors, radius, spacing, typography } from "@/constants/theme";
import { toDataError } from "@/data/errors";
import { getIncident } from "@/data/incidentRepository";
import type { Incident, Victim } from "@/data/models";
import { listVictims, setVictimIncident } from "@/data/victimRepository";

export default function LinkVictim() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id: string }>();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;

  const [incident, setIncident] = useState<Incident | null | undefined>(undefined); // undefined = loading, null = missing
  const [victims, setVictims] = useState<Victim[] | null>(null);
  const [searchText, setSearchText] = useState("");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Victim | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const latestRequest = useRef(0);

  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchText.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchText]);

  useEffect(() => {
    let cancelled = false;
    getIncident(id)
      .then((found) => {
        if (!cancelled) setIncident(found);
      })
      .catch((problem: unknown) => {
        if (!cancelled) setError(toDataError(problem).userMessage);
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  // Only victims that are not linked to any incident are offered. To move a victim to another incident,
  // first remove it from the current one on that incident's screen.
  useEffect(() => {
    const request = ++latestRequest.current;
    listVictims({ unlinked: true, search, orderBy: "priority", limit: 100 })
      .then((list) => {
        if (request === latestRequest.current) setVictims(list);
      })
      .catch((problem: unknown) => {
        if (request === latestRequest.current) setError(toDataError(problem).userMessage);
      });
  }, [search]);

  async function confirmLink() {
    if (!selected || !incident || busy) return;
    setFailure(null);
    setBusy(true);
    try {
      await setVictimIncident(selected.id, incident.id);
      router.dismissTo({ pathname: "/incidents/[id]", params: { id: incident.id, saved: "linked" } });
    } catch {
      setFailure("The victim could not be linked. Nothing was changed. Please try again.");
      setBusy(false);
    }
  }

  const back = () => router.back();

  if (error) {
    return (
      <Screen>
        <ScreenHeading title="Link a victim" />
        <StatusIndicator label={error} variant="alert" />
        <Button label="Back" variant="secondary" onPress={back} />
      </Screen>
    );
  }
  if (incident === undefined) {
    return (
      <Screen>
        <ScreenHeading title="Link a victim" description="Loading..." />
      </Screen>
    );
  }
  if (incident === null) {
    return (
      <Screen>
        <ScreenHeading title="Link a victim" />
        <EmptyState title="Incident not found" message="This incident no longer exists on this phone." />
        <Button label="Back" onPress={back} />
      </Screen>
    );
  }

  return (
    <Screen keyboardAware>
      <ScreenHeading title="Link a victim" description={`Choose a victim to add to: ${incident.title}`} />
      {selected ? (
        <View style={styles.confirm}>
          <Text style={styles.confirmText}>
            Link {selected.label ?? "this record"} to this incident?
          </Text>
          {failure ? <StatusIndicator label={failure} variant="alert" /> : null}
          <Button label="Link victim" onPress={confirmLink} busy={busy} />
          <Button label="Choose another" variant="secondary" onPress={() => setSelected(null)} disabled={busy} />
        </View>
      ) : null}
      <TextField
        label="Search victims by name or label"
        value={searchText}
        onChangeText={setSearchText}
        placeholder="Type part of a name"
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
      />
      {victims === null ? (
        <Text style={styles.note}>Loading victims...</Text>
      ) : victims.length === 0 ? (
        <EmptyState
          title={search ? "No matching victims" : "No unassigned victims"}
          message={
            search
              ? `No unassigned victim matches "${search}".`
              : "Every registered victim is already linked to an incident, or none are registered yet. Register a victim in the Victims tab first."
          }
        />
      ) : (
        <>
          <Text style={styles.note}>Showing victims that are not linked to any incident.</Text>
          {victims.map((victim) => (
            <VictimCard key={victim.id} victim={victim} onPress={() => setSelected(victim)} />
          ))}
        </>
      )}
      <Button label="Back to incident" variant="secondary" onPress={back} disabled={busy} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  confirm: {
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderWidth: 3,
    borderColor: colors.yellow,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  confirmText: { ...typography.body, color: colors.textPrimary, fontWeight: "700" },
  note: { ...typography.supporting, color: colors.textSecondary, marginBottom: -spacing.sm },
});
