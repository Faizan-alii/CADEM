import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, Text } from "react-native";

import { Button } from "@/components/Button";
import { ChoiceGroup, type ChoiceOption } from "@/components/ChoiceGroup";
import { EmptyState } from "@/components/EmptyState";
import { CardGrid } from "@/components/CardGrid";
import { IncidentCard } from "@/components/incidents/IncidentCard";
import { Screen } from "@/components/Screen";
import { ScreenHeading } from "@/components/ScreenHeading";
import { StatusIndicator } from "@/components/StatusIndicator";
import { TextField } from "@/components/TextField";
import { colors, incidentStatusColors, spacing, typography } from "@/constants/theme";
import { toDataError } from "@/data/errors";
import { countIncidentsByStatus, listIncidents } from "@/data/incidentRepository";
import { INCIDENT_STATUSES, INCIDENT_STATUS_LABELS, isIncidentStatus, type IncidentCounts, type IncidentStatus, type IncidentSummary } from "@/data/models";

type Filter = "ALL" | IncidentStatus;
const PAGE_LIMIT = 100;

export default function IncidentList() {
  const router = useRouter();
  const [searchText, setSearchText] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("ALL");
  // The dashboard opens this list with ?status=... (or none for all incidents); `at` changes with every tap.
  const params = useLocalSearchParams<{ status?: string; at?: string }>();
  const linkedStatus = Array.isArray(params.status) ? params.status[0] : params.status;
  const linkedAt = Array.isArray(params.at) ? params.at[0] : params.at;
  useEffect(() => {
    if (linkedAt === undefined) return;
    setFilter(isIncidentStatus(linkedStatus) ? linkedStatus : "ALL");
  }, [linkedStatus, linkedAt]);
  const [incidents, setIncidents] = useState<IncidentSummary[] | null>(null);
  const [counts, setCounts] = useState<IncidentCounts | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const latestRequest = useRef(0);

  // Search runs shortly after typing stops, so every keystroke does not hit the database.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchText.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchText]);

  // Reload whenever this screen comes back into view (after creating or editing an incident).
  useFocusEffect(
    useCallback(() => {
      setReload((count) => count + 1);
    }, []),
  );

  useEffect(() => {
    const request = ++latestRequest.current;
    setError(null);
    Promise.all([
      listIncidents({
        search,
        status: filter === "ALL" ? undefined : filter,
        orderBy: "active-first",
        limit: PAGE_LIMIT,
      }),
      countIncidentsByStatus(),
    ])
      .then(([list, totals]) => {
        if (request !== latestRequest.current) return; // an older answer arrived late
        setIncidents(list);
        setCounts(totals);
      })
      .catch((failure: unknown) => {
        if (request !== latestRequest.current) return;
        setError(toDataError(failure).userMessage);
      });
  }, [search, filter, reload]);

  const filterOptions: readonly ChoiceOption<Filter>[] = [
    { value: "ALL", label: `All (${counts?.total ?? 0})` },
    ...INCIDENT_STATUSES.map((status) => ({
      value: status,
      label: `${INCIDENT_STATUS_LABELS[status]} (${counts?.[status] ?? 0})`,
      color: incidentStatusColors[status],
    })),
  ];

  function emptyMessage(): { title: string; message: string } {
    if (counts && counts.total === 0) {
      return {
        title: "No incidents yet",
        message: "Press Create Incident to record the first one. Incidents are saved on this phone and need no internet.",
      };
    }
    const filterName = filter === "ALL" ? null : INCIDENT_STATUS_LABELS[filter];
    if (search && filterName) {
      return { title: "No matching incidents", message: `No ${filterName} incidents match "${search}".` };
    }
    if (search) return { title: "No matching incidents", message: `No incidents match "${search}".` };
    return { title: "No incidents in this group", message: `No incidents have the status ${filterName}.` };
  }

  return (
    <Screen keyboardAware>
      <ScreenHeading title="Incidents" description="Record emergency incidents and follow their status. Records stay on this phone." />
      <Button label="Create Incident" onPress={() => router.push("/incidents/new")} />
      <TextField
        label="Search by title or description"
        value={searchText}
        onChangeText={setSearchText}
        placeholder="Type part of a title"
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        returnKeyType="search"
      />
      <ChoiceGroup label="Filter by incident status" hideLabel compact options={filterOptions} value={filter} onChange={setFilter} />
      {error ? (
        <>
          <StatusIndicator label={error} variant="alert" />
          <Button label="Try again" variant="secondary" onPress={() => setReload((count) => count + 1)} />
        </>
      ) : incidents === null ? (
        <Text style={styles.note}>Loading incidents...</Text>
      ) : incidents.length === 0 ? (
        <EmptyState {...emptyMessage()} />
      ) : (
        <>
          <Text style={styles.note}>
            {incidents.length} {incidents.length === 1 ? "incident" : "incidents"} shown
            {incidents.length === PAGE_LIMIT ? `. Only the first ${PAGE_LIMIT} are listed; narrow the search to see others.` : ""}
          </Text>
          <CardGrid>
            {incidents.map((incident) => (
              <IncidentCard
                key={incident.id}
                incident={incident}
                onPress={() => router.push({ pathname: "/incidents/[id]", params: { id: incident.id } })}
              />
            ))}
          </CardGrid>
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  note: { ...typography.supporting, color: colors.textSecondary, marginBottom: -spacing.sm },
});
