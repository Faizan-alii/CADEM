import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, Text } from "react-native";

import { Button } from "@/components/Button";
import { ChoiceGroup, type ChoiceOption } from "@/components/ChoiceGroup";
import { EmptyState } from "@/components/EmptyState";
import { Screen } from "@/components/Screen";
import { ScreenHeading } from "@/components/ScreenHeading";
import { StatusIndicator } from "@/components/StatusIndicator";
import { TextField } from "@/components/TextField";
import { CardGrid } from "@/components/CardGrid";
import { VictimCard } from "@/components/victims/VictimCard";
import { colors, spacing, triageColors, typography } from "@/constants/theme";
import { TRIAGE_LABELS, TRIAGE_PRIORITIES, isTriagePriority, type TriagePriority, type Victim, type VictimCounts } from "@/data/models";
import { toDataError } from "@/data/errors";
import { countVictimsByPriority, listVictims } from "@/data/victimRepository";

type Filter = "ALL" | TriagePriority;
const PAGE_LIMIT = 100;

export default function VictimList() {
  const router = useRouter();
  const [searchText, setSearchText] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("ALL");
  // The dashboard opens this list with ?priority=... (or none for all victims); `at` changes with every tap.
  const params = useLocalSearchParams<{ priority?: string; at?: string }>();
  const linkedPriority = Array.isArray(params.priority) ? params.priority[0] : params.priority;
  const linkedAt = Array.isArray(params.at) ? params.at[0] : params.at;
  useEffect(() => {
    if (linkedAt === undefined) return;
    setFilter(isTriagePriority(linkedPriority) ? linkedPriority : "ALL");
  }, [linkedPriority, linkedAt]);
  const [victims, setVictims] = useState<Victim[] | null>(null);
  const [counts, setCounts] = useState<VictimCounts | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const latestRequest = useRef(0);

  // Search runs shortly after typing stops, so every keystroke does not hit the database.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchText.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchText]);

  // Reload whenever this screen comes back into view (after adding or editing a record).
  useFocusEffect(
    useCallback(() => {
      setReload((count) => count + 1);
    }, []),
  );

  useEffect(() => {
    const request = ++latestRequest.current;
    setError(null);
    Promise.all([
      listVictims({
        search,
        triagePriority: filter === "ALL" ? undefined : filter,
        orderBy: "priority",
        limit: PAGE_LIMIT,
      }),
      countVictimsByPriority(),
    ])
      .then(([list, totals]) => {
        if (request !== latestRequest.current) return; // an older answer arrived late
        setVictims(list);
        setCounts(totals);
      })
      .catch((failure: unknown) => {
        if (request !== latestRequest.current) return;
        setError(toDataError(failure).userMessage);
      });
  }, [search, filter, reload]);

  const filterOptions: readonly ChoiceOption<Filter>[] = [
    { value: "ALL", label: `All (${counts?.total ?? 0})` },
    ...TRIAGE_PRIORITIES.map((priority) => ({
      value: priority,
      label: `${TRIAGE_LABELS[priority]} (${counts?.[priority] ?? 0})`,
      color: triageColors[priority],
    })),
  ];

  function emptyMessage(): { title: string; message: string } {
    if (counts && counts.total === 0) {
      return {
        title: "No victims registered yet",
        message: "Press Add Victim to register the first one. Records are saved on this phone and need no internet.",
      };
    }
    const filterName = filter === "ALL" ? null : TRIAGE_LABELS[filter];
    if (search && filterName) {
      return { title: "No matching records", message: `No ${filterName} records match "${search}".` };
    }
    if (search) return { title: "No matching records", message: `No records match "${search}".` };
    return { title: "No records in this group", message: `No victims have the triage priority ${filterName}.` };
  }

  return (
    <Screen keyboardAware>
      <ScreenHeading title="Victims" description="Register victims and set their triage priority. Records stay on this phone." />
      <Button label="Add Victim" onPress={() => router.push("/victims/new")} />
      <TextField
        label="Search by name or label"
        value={searchText}
        onChangeText={setSearchText}
        placeholder="Type part of a name"
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        returnKeyType="search"
      />
      <ChoiceGroup label="Filter by triage priority" hideLabel compact options={filterOptions} value={filter} onChange={setFilter} />
      {error ? (
        <>
          <StatusIndicator label={error} variant="alert" />
          <Button label="Try again" variant="secondary" onPress={() => setReload((count) => count + 1)} />
        </>
      ) : victims === null ? (
        <Text style={styles.note}>Loading victims...</Text>
      ) : victims.length === 0 ? (
        <EmptyState {...emptyMessage()} />
      ) : (
        <>
          <Text style={styles.note}>
            {victims.length} {victims.length === 1 ? "record" : "records"} shown
            {victims.length === PAGE_LIMIT ? `. Only the first ${PAGE_LIMIT} are listed; narrow the search to see others.` : ""}
          </Text>
          <CardGrid>
            {victims.map((victim) => (
              <VictimCard
                key={victim.id}
                victim={victim}
                onPress={() => router.push({ pathname: "/victims/[id]", params: { id: victim.id } })}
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
