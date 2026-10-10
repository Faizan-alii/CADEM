import { EmptyState } from "@/components/EmptyState";
import { Screen } from "@/components/Screen";
import { ScreenHeading } from "@/components/ScreenHeading";
import { StatusIndicator } from "@/components/StatusIndicator";

type ModulePlaceholderProps = {
  title: string;
  description: string;
  emptyTitle: string;
  emptyMessage: string;
  statusLabel?: string;
  statusVariant?: "info" | "alert";
};

// Used by modules that are routed but not built yet. It shows no data and creates none.
export function ModulePlaceholder({
  title,
  description,
  emptyTitle,
  emptyMessage,
  statusLabel = "Not yet implemented",
  statusVariant = "info",
}: ModulePlaceholderProps) {
  return (
    <Screen>
      <ScreenHeading title={title} description={description} />
      <StatusIndicator label={statusLabel} variant={statusVariant} />
      <EmptyState title={emptyTitle} message={emptyMessage} />
    </Screen>
  );
}
