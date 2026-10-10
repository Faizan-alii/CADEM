import { ModulePlaceholder } from "@/components/ModulePlaceholder";

export default function Victims() {
  return (
    <ModulePlaceholder
      title="Victims"
      description="Victim recording and triage will be added in a later phase."
      emptyTitle="No victim records"
      emptyMessage="Nothing can be recorded here yet. This screen does not create or save victim records."
    />
  );
}
