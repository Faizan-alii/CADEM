import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { Button } from "@/components/Button";
import { TriageBadge } from "@/components/victims/TriageBadge";
import { colors, radius, sizing, spacing, triageColors, typography } from "@/constants/theme";
import { VICTIM_STATUS_LABELS, type Victim } from "@/data/models";

type LinkedVictimRowProps = {
  victim: Victim;
  // Removes the link only. The victim record itself is kept.
  onRemove: () => Promise<void>;
  disabled?: boolean;
};

// A victim linked to the incident. Removing the link needs a second, deliberate press.
export function LinkedVictimRow({ victim, onRemove, disabled = false }: LinkedVictimRowProps) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const name = victim.label ?? "Unlabelled record";

  async function confirmRemove() {
    if (busy) return;
    setBusy(true);
    await onRemove();
    setBusy(false);
    setConfirming(false);
  }

  return (
    <View style={styles.row}>
      <View style={[styles.bar, { backgroundColor: triageColors[victim.triagePriority] }]} />
      <View style={styles.body}>
        <Text style={styles.name} numberOfLines={2}>
          {name}
        </Text>
        <TriageBadge priority={victim.triagePriority} />
        <Text style={styles.line}>Status: {VICTIM_STATUS_LABELS[victim.status]}</Text>
        {confirming ? (
          <View style={styles.confirm}>
            <Text style={styles.confirmText}>Remove {name} from this incident? The victim record is kept.</Text>
            <Button label="Yes, remove from incident" onPress={confirmRemove} busy={busy} />
            <Button label="Cancel" variant="secondary" onPress={() => setConfirming(false)} disabled={busy} />
          </View>
        ) : (
          <Button label="Remove from incident" variant="secondary" onPress={() => setConfirming(true)} disabled={disabled} />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    backgroundColor: colors.surface,
    borderWidth: sizing.border,
    borderColor: colors.border,
    borderRadius: radius.md,
    overflow: "hidden",
  },
  bar: { width: 8 },
  body: { flex: 1, gap: spacing.sm, padding: spacing.md },
  name: { ...typography.sectionTitle, color: colors.textPrimary },
  line: { ...typography.supporting, color: colors.textSecondary },
  confirm: { gap: spacing.sm },
  confirmText: { ...typography.supporting, color: colors.textPrimary, fontWeight: "700" },
});
