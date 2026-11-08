import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, Text } from "react-native";

import { Button } from "@/components/Button";
import { EmptyState } from "@/components/EmptyState";
import { CardGrid } from "@/components/CardGrid";
import { SupplyCard } from "@/components/inventory/SupplyCard";
import { Screen } from "@/components/Screen";
import { ScreenHeading } from "@/components/ScreenHeading";
import { StatusIndicator } from "@/components/StatusIndicator";
import { TextField } from "@/components/TextField";
import { colors, spacing, typography } from "@/constants/theme";
import { toDataError } from "@/data/errors";
import { listSupplies } from "@/data/inventoryRepository";
import { type Supply, isLowStock } from "@/data/models";

const PAGE_LIMIT = 100;

export default function InventoryList() {
  const router = useRouter();
  const [searchText, setSearchText] = useState("");
  const [search, setSearch] = useState("");
  const [supplies, setSupplies] = useState<Supply[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const latestRequest = useRef(0);

  // Search runs shortly after typing stops, so every keystroke does not hit the database.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchText.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchText]);

  // Reload whenever this screen comes back into view (after adding or editing a supply).
  useFocusEffect(
    useCallback(() => {
      setReload((count) => count + 1);
    }, []),
  );

  useEffect(() => {
    const request = ++latestRequest.current;
    setError(null);
    listSupplies({ search, limit: PAGE_LIMIT })
      .then((list) => {
        if (request === latestRequest.current) setSupplies(list);
      })
      .catch((failure: unknown) => {
        if (request === latestRequest.current) setError(toDataError(failure).userMessage);
      });
  }, [search, reload]);

  const lowCount = supplies?.filter(isLowStock).length ?? 0;

  return (
    <Screen keyboardAware>
      <ScreenHeading title="Inventory" description="Track emergency supplies. Records stay on this phone." />
      <Button label="Add Supply" onPress={() => router.push("/inventory/new")} />
      <TextField
        label="Search by supply name"
        value={searchText}
        onChangeText={setSearchText}
        placeholder="Type part of a name"
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        returnKeyType="search"
      />
      {error ? (
        <>
          <StatusIndicator label={error} variant="alert" />
          <Button label="Try again" variant="secondary" onPress={() => setReload((count) => count + 1)} />
        </>
      ) : supplies === null ? (
        <Text style={styles.note}>Loading supplies...</Text>
      ) : supplies.length === 0 ? (
        search ? (
          <EmptyState title="No matching items" message={`No supply name matches "${search}".`} />
        ) : (
          <EmptyState
            title="No supplies yet"
            message="Press Add Supply to record the first one. Supplies are saved on this phone and need no internet."
          />
        )
      ) : (
        <>
          <Text style={styles.note}>
            {supplies.length} {supplies.length === 1 ? "supply" : "supplies"} shown, {lowCount} low stock
            {supplies.length === PAGE_LIMIT ? `. Only the first ${PAGE_LIMIT} are listed; narrow the search to see others.` : ""}
          </Text>
          <CardGrid>
            {supplies.map((supply) => (
              <SupplyCard
                key={supply.id}
                supply={supply}
                onPress={() => router.push({ pathname: "/inventory/[id]", params: { id: supply.id } })}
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
