import { useState } from "react";
import { Alert, StyleSheet, Text, View } from "react-native";

import { Button } from "@/components/Button";
import { ChoiceGroup } from "@/components/ChoiceGroup";
import { Screen } from "@/components/Screen";
import { ScreenHeading } from "@/components/ScreenHeading";
import { SectionHeading } from "@/components/SectionHeading";
import { StatusIndicator } from "@/components/StatusIndicator";
import { TextField } from "@/components/TextField";
import { colors, radius, sizing, spacing, typography } from "@/constants/theme";
import { buildReport, REPORT_TYPES, type Report, type ReportType } from "@/reports/build";
import { RANGE_PRESETS, resolveRange, type RangePreset } from "@/reports/dateRange";
import { exportReport, type ExportFormat } from "@/reports/exportFile";

const PREVIEW_ROWS = 10;

// Pick a report and the dates, look at a preview, then export it as CSV or PDF. Reports are built from this phone's own
// records, work without internet, and are shared only when the user confirms.
export default function Reports() {
  const [type, setType] = useState<ReportType>("INCIDENTS");
  const [preset, setPreset] = useState<RangePreset>("ALL");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState<"preview" | ExportFormat | null>(null);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);

  const typeInfo = REPORT_TYPES.find((t) => t.value === type);

  // Any change of choice makes the shown preview out of date, so it is cleared: what is exported is always what was previewed.
  const choose = <T,>(set: (value: T) => void) => (value: T) => {
    set(value);
    setReport(null);
    setMessage(null);
  };

  const preview = async () => {
    if (busy) return;
    const range = resolveRange(preset, new Date(), { from, to });
    if (!range.ok) {
      setMessage({ text: range.message, ok: false });
      return;
    }
    setBusy("preview");
    setMessage(null);
    try {
      setReport(await buildReport(type, range.range));
    } catch {
      setReport(null);
      setMessage({ text: "The report could not be created.", ok: false });
    } finally {
      setBusy(null);
    }
  };

  const confirmExport = (format: ExportFormat) => {
    if (!report || busy) return;
    Alert.alert(
      "Share this report?",
      `${report.title} (${report.rangeLabel}) may contain sensitive emergency information. The file is not encrypted. Share it only with people who need it. Victim names and notes are never included.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: format === "csv" ? "Create CSV" : "Create PDF",
          onPress: async () => {
            setBusy(format);
            setMessage(null);
            const result = await exportReport(report, format);
            setBusy(null);
            setMessage(result.ok ? { text: `File created: ${result.fileName}`, ok: true } : { text: result.message, ok: false });
          },
        },
      ],
    );
  };

  return (
    <Screen keyboardAware>
      <ScreenHeading title="Reports" description="Built from the records on this phone. Works without internet." />

      <SectionHeading title="1. Report" />
      <ChoiceGroup label="Report type" options={REPORT_TYPES.map((t) => ({ value: t.value, label: t.label }))} value={type} onChange={choose(setType)} hideLabel />
      {typeInfo ? <Text style={styles.text}>{typeInfo.description}</Text> : null}

      <SectionHeading title="2. Dates" />
      <ChoiceGroup label="Dates" options={RANGE_PRESETS} value={preset} onChange={choose(setPreset)} hideLabel />
      {preset === "CUSTOM" ? (
        <View style={styles.dates}>
          <TextField label="From (YYYY-MM-DD)" value={from} onChangeText={choose(setFrom)} placeholder="2026-11-01" autoCapitalize="none" keyboardType="numbers-and-punctuation" />
          <TextField label="To (YYYY-MM-DD)" value={to} onChangeText={choose(setTo)} placeholder="2026-11-07" autoCapitalize="none" keyboardType="numbers-and-punctuation" />
        </View>
      ) : null}

      <Button label={busy === "preview" ? "Preparing..." : "Preview report"} onPress={preview} disabled={busy !== null} />
      {message ? <StatusIndicator label={message.text} variant={message.ok ? "info" : "alert"} /> : null}

      {report ? (
        <>
          <SectionHeading title="Preview" />
          <View style={styles.card}>
            <Text style={styles.title}>{report.title}</Text>
            <Text style={styles.meta}>Dates: {report.rangeLabel}</Text>
            <Text style={styles.meta}>Created: {report.generatedAt} (UTC)</Text>
            {report.summary.map((s) => (
              <View key={s.label} style={styles.summaryRow}>
                <Text style={[styles.text, styles.summaryLabel]}>{s.label}</Text>
                <Text style={styles.summaryValue}>{s.value}</Text>
              </View>
            ))}
          </View>

          {report.rows.length === 0 ? (
            <Text style={styles.text}>No records in the selected dates.</Text>
          ) : (
            <View style={styles.card}>
              <Text style={styles.meta}>
                Showing {Math.min(PREVIEW_ROWS, report.rows.length)} of {report.totalRows} records. The file has all of them.
              </Text>
              {report.rows.slice(0, PREVIEW_ROWS).map((row, index) => (
                <Text key={index} style={styles.rowText} numberOfLines={3}>
                  {row
                    .map((value, column) => (value === null || value === "" ? null : `${report.columns[column]}: ${value}`))
                    .filter((part) => part !== null)
                    .slice(0, 4)
                    .join("  |  ")}
                </Text>
              ))}
            </View>
          )}
          {report.notes.map((note) => (
            <Text key={note} style={styles.meta}>
              {note}
            </Text>
          ))}
          <Text style={styles.meta}>The CSV file holds the table only. The PDF also holds the summary.</Text>

          <SectionHeading title="3. Export" />
          <Button label={busy === "csv" ? "Creating CSV..." : "Export CSV"} onPress={() => confirmExport("csv")} disabled={busy !== null} />
          <Button label={busy === "pdf" ? "Creating PDF..." : "Export PDF"} variant="secondary" onPress={() => confirmExport("pdf")} disabled={busy !== null} />
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  dates: { gap: spacing.sm },
  card: {
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderWidth: sizing.border,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  summaryRow: { flexDirection: "row", justifyContent: "space-between", gap: spacing.md },
  summaryLabel: { flex: 1 },
  summaryValue: { ...typography.body, color: colors.textPrimary, fontWeight: "700" },
  title: { ...typography.sectionTitle, color: colors.textPrimary },
  text: { ...typography.body, color: colors.textSecondary },
  rowText: { ...typography.meta, color: colors.textSecondary },
  meta: { ...typography.meta, color: colors.textMuted },
});
