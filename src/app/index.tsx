import { Screen } from "@/components/Screen";
import { ScreenHeading } from "@/components/ScreenHeading";
import { SectionHeading } from "@/components/SectionHeading";
import { StatusIndicator } from "@/components/StatusIndicator";
import { ModuleCard } from "@/components/ModuleCard";

export default function Dashboard() {
  return (
    <Screen>
      <ScreenHeading
        eyebrow="CADEM"
        title="Dashboard"
        description="Context-Aware Disaster Emergency Mesh: an offline-first app for rescue teams working without internet."
      />
      <StatusIndicator label="Built for offline use. Storage and sync are not built yet." />
      <SectionHeading title="Modules" />
      <ModuleCard
        title="Victims"
        description="Record victims and assign triage status."
        href="/victims"
      />
      <ModuleCard
        title="Incidents"
        description="Log emergency incidents and their status."
        href="/incidents"
      />
      <ModuleCard
        title="Inventory"
        description="Track emergency supplies and stock."
        href="/inventory"
      />
      <ModuleCard
        title="Sync Center"
        description="Exchange records with nearby devices and the cloud."
        href="/sync"
      />
    </Screen>
  );
}
