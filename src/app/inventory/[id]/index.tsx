import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { Button } from "@/components/Button";
import { EmptyState } from "@/components/EmptyState";
import { StockBadge } from "@/components/inventory/StockBadge";
import { Screen } from "@/components/Screen";
import { ScreenHeading } from "@/components/ScreenHeading";
import { StatusIndicator } from "@/components/StatusIndicator";
import { colors, radius, sizing, spacing, typography } from "@/constants/theme";
import { toDataError } from "@/data/errors";
import { getSupply } from "@/data/inventoryRepository";
import { type Supply, isLowStock } from "@/data/models";
import { getRescuer } from "@/data/rescuerRepository";
import { formatTime } from "@/victims/format";

const SAVED_MESSAGES: Record<string, string> = {
  created: "Supply saved on this phone.",
  updated: "Changes saved.",
};

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue} selectable>
        {value}
      </Text>
    </View>
  );
}

export default function SupplyDetails() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id: string; saved?: string }>();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;
  const saved = Array.isArray(params.saved) ? params.saved[0] : params.saved;

  const [supply, setSupply] = useState<Supply | null | undefined>(undefined); // undefined = loading, null = missing
  const [updater, setUpdater] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  // Come back into view (after an edit): read the saved record again.
  useFocusEffect(
    useCallback(() => {
      setReload((count) => count + 1);
    }, []),
  );

  useEffect(() => {
    let cancelled = false;
    setLoadError(null);
    getSupply(id)
      .then(async (found) => {
        if (cancelled) return;
        setSupply(found);
        if (!found) return;
        const rescuer = found.updatedBy ? await getRescuer(found.updatedBy) : null;
        if (!cancelled) setUpdater(rescuer?.displayName ?? null);
      })
      .catch((failure: unknown) => {
        if (!cancelled) setLoadError(toDataError(failure).userMessage);
      });
    return () => {
      cancelled = true;
    };
  }, [id, reload]);

  // dismissTo goes back to the list that is already in the stack instead of adding another copy.
  const goToList = () => router.dismissTo("/inventory");

  if (loadError) {
    return (
      <Screen>
        <ScreenHeading title="Supply" />
        <StatusIndicator label={loadError} variant="alert" />
        <Button label="Back to inventory" variant="secondary" onPress={goToList} />
      </Screen>
    );
  }
  if (supply === undefined) {
    return (
      <Screen>
        <ScreenHeading title="Supply" description="Loading..." />
      </Screen>
    );
  }
  if (supply === null) {
    return (
      <Screen>
        <ScreenHeading title="Supply" />
        <EmptyState title="Supply not found" message="This supply no longer exists on this phone." />
        <Button label="Back to inventory" onPress={goToList} />
      </Screen>
    );
  }

  return (
    <Screen>
      <ScreenHeading title={supply.name} />
      {saved && SAVED_MESSAGES[saved] ? <StatusIndicator label={SAVED_MESSAGES[saved]} /> : null}
      <StockBadge low={isLowStock(supply)} />
      <View style={styles.card}>
        <Row label="Quantity" value={`${supply.quantity} ${supply.unit}`} />
        <Row label="Unit" value={supply.unit} />
        <Row label="Minimum stock" value={String(supply.minStock)} />
        <Row label="Last updated" value={formatTime(supply.updatedAt)} />
        <Row label="Updated by" value={supply.updatedBy ? (updater ?? "Unknown rescuer") : "Not recorded"} />
        <Row label="Supply ID" value={supply.id} />
      </View>
      <Button label="Edit supply" onPress={() => router.push({ pathname: "/inventory/[id]/edit", params: { id: supply.id } })} />
      <Button label="Back to inventory" variant="secondary" onPress={goToList} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderWidth: sizing.border,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  row: { gap: spacing.xs },
  rowLabel: { ...typography.meta, color: colors.textMuted },
  rowValue: { ...typography.body, color: colors.textPrimary },
});
