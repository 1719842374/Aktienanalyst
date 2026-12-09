import type { StockAnalysis } from "@shared/schema";
import { fragilityLevelLabel } from "@shared/fragility-contract";
import { FRAGILITY_SECTION_BADGE, FRAGILITY_SECTION_ID } from "@shared/ui-locale";
import { usePublishChatSection } from "@/lib/chatSectionData";
import { SectionCard } from "../SectionCard";
import { FragilityIndexCard } from "./FragilityIndexCard";

interface Props {
  data: StockAnalysis;
  refreshing?: boolean;
  onRefresh?: () => void;
}

/** Eigene Sektion direkt nach Moat / Porter. Nur Anzeige. */
export function FragilityIndexSection({ data, refreshing, onRefresh }: Props) {
  const fragility = data.fragility;
  usePublishChatSection("stock", String(FRAGILITY_SECTION_ID), {
    fragilityStatus: fragility?.status ?? "n/a — noch nicht berechnet",
    fragilityWert: fragility?.value ?? null,
    fragilityStufe: fragility?.level ? fragilityLevelLabel(fragility.level) : null,
    fragilityAbdeckung: fragility ? Math.round(fragility.coverage * 100) : null,
    fragilityGrund: fragility?.naReason ?? null,
  });
  return (
    <SectionCard
      number={FRAGILITY_SECTION_BADGE}
      title="FRAGILITÄTSINDEX"
      subtitle="Konzentrationsrisiko · nur Anzeige"
    >
      <FragilityIndexCard fragility={fragility} refreshing={refreshing} onRefresh={onRefresh} showHeading={false} />
    </SectionCard>
  );
}
