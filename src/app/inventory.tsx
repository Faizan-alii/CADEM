import { ModulePlaceholder } from "@/components/ModulePlaceholder";

export default function Inventory() {
  return (
    <ModulePlaceholder
      title="Inventory"
      description="Emergency supply management will be added in a later phase."
      emptyTitle="No supplies listed"
      emptyMessage="Nothing can be tracked here yet. This screen does not create or change inventory data."
    />
  );
}
