import { ModulePlaceholder } from "@/components/ModulePlaceholder";

export default function Sync() {
  return (
    <ModulePlaceholder
      title="Sync Center"
      description="Device-to-device data exchange and cloud synchronization will be added in a later phase."
      statusLabel="Synchronization is not available yet"
      statusVariant="alert"
      emptyTitle="Nothing to synchronize"
      emptyMessage="This screen does not scan QR codes, find nearby devices, or sync any data."
    />
  );
}
