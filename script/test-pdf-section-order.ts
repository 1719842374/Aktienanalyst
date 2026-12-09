/**
 * Server-PDF sortiert Sektionsbilder wie STOCK_SECTION_IDS.
 * Ausführen: npx tsx script/test-pdf-section-order.ts
 */
import assert from "node:assert/strict";
import { sanitizeSectionImages } from "../server/pdf-export";

const img = "data:image/png;base64,aaaa";
const ordered = sanitizeSectionImages([
  { id: 14, label: "14 · PESTEL", dataUrl: img },
  { id: 21, label: "13a · FRAGILITÄTSINDEX", dataUrl: img },
  { id: 20, label: "20 · ZUSAMMENFASSUNG", dataUrl: img },
  { id: 13, label: "13 · MOAT", dataUrl: img },
  { id: 1, label: "1 · EXEC", dataUrl: img },
]);
assert.deepEqual(ordered.map((row) => row.id), [1, 13, 21, 14, 20]);
assert.equal(ordered.find((row) => row.id === 21)?.label, "13a · FRAGILITÄTSINDEX");

const plain = sanitizeSectionImages([14, 13, 1].map((id) => ({ id, label: String(id), dataUrl: img })));
assert.deepEqual(plain.map((row) => row.id), [1, 13, 14]);
console.log("Server-PDF-Reihenfolge 13 → 21 → 14 grün");
