# Offen_WORK_BUFFETT_ASIA_10Y.md — Priorisierte Makro-Erweiterungen (GuruFocus-Vergleich)

> **Stand: 18.10.2026**  
> Priorisierte, wirklich relevante Punkte aus dem GuruFocus-Feature-Vergleich.  
> Alle anderen GuruFocus-Menüpunkte (Score Board, Hot Picks, Sector Picks, GF Value, Fund Letters, Options Holdings etc.) sind bewusst **nicht** enthalten – entweder bereits abgedeckt oder kein Mehrwert im aktuellen Setup.

**Ziel:** Nur die drei Punkte umsetzen, die Philip explizit als relevant markiert hat.

---

## 1. Buffett Indicator als Makro-Kontext

### Ist-Zustand
- Kein Buffett Indicator im Aktienanalyst-Dashboard.
- Referenz-Screenshot (currentmarketvaluation.com): Stand 30.06.2026 bei **+2,6 Standardabweichungen** über dem historischen Trend → stark überbewertet.

### Soll-Zustand
- nur Rezessionsdashboard (`RecessionDashboard.tsx:194` `BuffettRatioPanel`).
- Vermerk: Entscheidung Philip 01.11.2026 15:20, von Stabschef übermittelt: „In der Aktienanalyse kommt kein Buffett-Indikator, nur im Rezessionsdashboard.“
- Anzeige:
  - Aktueller Wert (Std-Dev vom historischen Trend oder Percentile).
  - Kurze Einordnung (stark überbewertet / überbewertet / fair / unterbewertet).
  - Optional: kleiner historischer Chart oder Link auf den Verlauf.
- Kein 1:1-Nachbau von GuruFocus. Ein aktueller Std-Dev-Wert + Einordnung reicht.

### Datenquelle & Implementierung
- Daten: Wilshire 5000 / GDP oder vergleichbare öffentliche Quelle (FRED `WILL5000PR` + GDP, oder etablierte Berechnung).
- Backend: neuer kleiner Endpoint oder Erweiterung der bestehenden Makro-/Researcher-Pipeline.
- Frontend: neue kleine Komponente oder Overlay in der bestehenden Aktienanalyse-Page.
- Caching analog zu anderen Makro-Indikatoren (z. B. 10Y, VIX).

### Acceptance Criteria
- Aktueller Buffett-Indikator-Wert wird angezeigt.
- Einordnung (Std-Dev oder Zone) ist sichtbar und korrekt.
- Keine Abhängigkeit von bezahlten GuruFocus-Daten.
- Ladezeit und Fehlerbehandlung (N/A-Fallback) sauber.

### Soll-Ist 25.10.2026 (HEAD `09750838`)
- Soll: Karte bei S12 mit Std-Dev/Zone, ohne GuruFocus, N/A-Fallback.
- Ist: ✅ #319 `4eaf1115` (Karte S12) auf Basis #274 `99a06d1b` (robust, Grund statt 502); EU/CN-Erweiterung ✅ #320 `09750838`; Asia-Benchmark (^TPX) **offen**.
- Nachtrag 01.11.2026, Tip `aa0b6f2a` (SHA per GitHub-API, #355 `597953dfc4b7ba41388b132bd0dd8dfa241beab6` PASS Soft): Bis zur Entscheidung 15:20 stand in Zeile 18: „Kompakter Makro-Indikator in der Aktienanalyse-Sektion (z. B. neben Sektion 12 Technische Analyse oder als eigener kleiner Filter/Karte).“ Vor #355 (`597953df^`) stand der Import in `client/src/pages/Dashboard.tsx:52` und der Render in `:686` (`<TechnicalChart data={data} /><BuffettMacroCard />` in Sektion 12). Auf main `aa0b6f2a` hat `Dashboard.tsx` keinen Treffer auf `BuffettMacroCard`. Der Import der Sektion ist nur `TechnicalChart` (`Dashboard.tsx:51`). Sektion 12 rendert nur `<TechnicalChart data={data} />` (`Dashboard.tsx:685`). `export function BuffettMacroCard` bleibt `client/src/components/sections/BuffettMacroCard.tsx:20`. Aufruf nur im Test `script/test-buffett-stock-card.ts:49`, Negativprüfung `:84` (`Aktien-Dashboard importiert und mountet BuffettMacroCard nicht`). `RecessionDashboard.tsx:13` importiert `BuffettRatioPanel`, `:194` rendert es. Der Satz „§1 seit #355 nicht erfüllt“ (Zeile 18 verlangte die Aktienanalyse-Sektion, das Panel liegt auf der Rezessionsseite) ist überholt. Entscheidung Philip 01.11.2026 15:20, von Stabschef übermittelt: „In der Aktienanalyse kommt kein Buffett-Indikator, nur im Rezessionsdashboard.“ Soll Zeile 18: nur Rezessionsdashboard (`RecessionDashboard.tsx:194` `BuffettRatioPanel`). Ampel §1: ✅ erfüllt. Beleg #355 `597953dfc4b7ba41388b132bd0dd8dfa241beab6` und `script/test-buffett-stock-card.ts:84`. Datei bleibt `Offen_` (§2 offen, Asia ^TPX offen).

**Priorität:** Hoch  
**Aufwand:** 0,5–1 Tag

---

## 2. Asien-Aggregation im Rezession-/Korrektur-Dashboard

### Ist-Zustand (Bug / Ungenauigkeit)
- Aktuell nur **„Asien (Japan)“** als Tab/Region.
- Asien besteht aus mehr als Japan (China, Südkorea, Taiwan, Indien etc.).
- Die 50 %- „Moderat“-Bewertung und Top-Treiber gelten nur für Japan, nicht für eine echte Asien-Aggregation.

### Soll-Zustand
- Region heißt **„Asien“** (nicht mehr „Asien (Japan)“).
- Aggregation mindestens von **Japan + China** (idealerweise weitere relevante Märkte: Südkorea, Taiwan, Indien).
- Die Katalog-Bewertung (Rezession / Korrektur), Prozentwert, Zone und Top-3-Treiber werden auf der **aggregierten Asien-Ebene** berechnet und angezeigt.
- Datenquellen entsprechend erweitert und gewichtet.

### Technische Umsetzung
- Backend (`server/recession.ts` + regionale Kataloge):
  - Asien-Region als gewichtete Aggregation definieren.
  - Datenquellen für China + Japan (+ weitere) einbinden.
  - Scoring und Treiber auf aggregierter Ebene rechnen.
- Frontend (RecessionDashboard):
  - Label von „Asien (Japan)“ auf „Asien“ ändern.
  - Anzeige der aggregierten Werte und Treiber.

### Acceptance Criteria
- Tab/Label zeigt „Asien“.
- Bewertung und Top-Treiber basieren auf aggregierten Daten (nicht nur Japan).
- Keine Regression bei US- und Europa-Katalogen.
- N/A-Slots sauber behandelt.

### Soll-Ist 25.10.2026 (HEAD `09750838`)
- Soll: Label „Asien“, Aggregation mind. Japan + China, Score/Treiber aggregiert.
- Ist: kein Commit dazu gemeldet oder geprüft → **OFFEN**.
- Nachtrag 25.10.2026 19:34 (HEAD `35037f92`): §2 Asien-Aggregation: OFFEN. Vorgabe Philip 17:11 (von Stabschef übermittelt): dritter Markt China über ASHR. Ob §2 damit erfüllt ist, klärt Stabschef. Datei bleibt **Offen_**, bis §2 geklärt ist.

### Soll-Ist 09.11.2026 (HEAD main `01bf6089`) — §2 Asien

- Soll: Label „Asien“, Aggregation mind. Japan + China (BIP), ASHR Vol/KGV, Score/Treiber aggregiert.
- Ist auf main: unverändert Japan-lastig („Asien (Japan)“ / Katalog Japan) — §2 **OFFEN**.
- Draft PR #470 „feat(recession): Asien-Katalog aus Japan und China (BIP, ASHR)“ Head `e8a0e7564df9ce1cb4d9444079edf73307795262` (live 09.11.: state=open, draft=true, merged=false, mergeable_state=clean, Basis main `01bf6089`, 10 Dateien +892/−18). Merge **HOLD**. Nicht als erledigt führen.
- §1 ✅ / §3 ✅ bleiben; Datei bleibt `Offen_`.

> Erledigt laut Philips Entscheid 09.12.2026 22:11 (PR #470: offen, PR #377: offen). §2 gilt als erledigt. Die Datei bleibt `Offen_`, weil §1 (Asia ^TPX, PRs #319, #320, #355) und §3 (PR #267) nicht in dieser Liste stehen. Der Satz „Nicht als erledigt führen“ darüber bleibt als historischer Stand vom 09.11.2026 stehen.

**Priorität:** Hoch (konkreter Fix, den Philip angesprochen hat)  
**Aufwand:** 1–1,5 Tage

---

## 3. 10-Year Treasury als Overlay in der Technischen Analyse

### Ist-Zustand
- 10Y Treasury Interest Rates sind bereits implementiert (Daten vorhanden).
- Noch **nicht** als Overlay in der Sektion **12 Technische Analyse** im Aktienanalyse-Dashboard.

### Soll-Zustand
- 10Y Treasury Yield als Overlay (oder Toggle) im technischen Chart der Aktienanalyse (Sektion 12).
- Zinskontext direkt im Chart sichtbar (steigende/fallende Zinsen im Vergleich zum Aktienchart).
- Optional: einfache Annotation oder Farbe bei signifikanten Bewegungen.

### Technische Umsetzung
- Daten sind bereits vorhanden → nur Frontend-Overlay + ggf. kleine Anpassung der Chart-Komponente.
- Wiederverwendung der bestehenden 10Y-Fetch-Logik.
- Kein neues Backend nötig, falls die Daten schon im Analyse-Response stecken; sonst kleiner Endpoint-Erweiterung.

### Acceptance Criteria
- 10Y-Linie erscheint als Overlay im Technischen Analyse-Chart.
- Toggle oder klare Sichtbarkeit.
- Keine Performance-Probleme durch den Overlay.
- Sauberer Fallback bei fehlenden Daten.

### Soll-Ist 25.10.2026 (HEAD `09750838`)
- Soll: 10Y-Treasury-Linie als Overlay/Toggle in `TechnicalChart`.
- Ist: #267 (Squash vor `4820aaa3`) bringt ein Real10Y-Overlay (FRED DFII10, real) in `TechnicalChart.tsx`; nominaler 10Y laut Spec nicht belegt → **🟡 Teil**, Entscheidung „DFII10 reicht?“ offen.
- Nachtrag 25.10.2026 19:34 (HEAD `35037f92`): §3 10Y-Overlay S12: ✅ über #267 Real10Y (DFII10) in `TechnicalChart.tsx`. Grund: Entscheidung Philip 19:33, dass Real 10Y reicht (von Stabschef übermittelt). Status jetzt ✅ (nicht mehr 🟡).

### Soll-Ist 27.11.2026 (Kopf `d78c370492899c58bec150b8c3e0f2e6a37c9e6d`)

Die Blöcke darüber bleiben stehen. Dieser Block ist der Nachzug, Prefix bleibt `Offen_`.

| Abschnitt | Soll | Ist auf `d78c3704` | fehlt | Status |
|---|---|---|---|---|
| §1 | Buffett nur im Rezessionsdashboard | `RecessionDashboard.tsx:13` Import, `:196` `<BuffettRatioPanel />`. Kein `BuffettMacroCard` in `client/src/pages/Dashboard.tsx`. #355 `597953df` | — | erledigt |
| §1 Asia ^TPX | Benchmark im Buffett-Endpunkt | kein `^TPX` in `server/buffett-route.ts`. `^TPX` steht in `server/recession-regions.ts:274` (Index-KGV, nicht dieser Endpunkt) | Asia-Benchmark | offen |
| §2 | Label „Asien“, Aggregation mindestens Japan und China | `RegionGaugeSwitch.tsx:10` „Asien (Japan)“. Kein Commit an dieser Datei in `4286b44f..d78c3704` | Aggregation und Score. #413 nicht anfassen | offen |
| §3 | 10Y-Overlay in der Aktien-TA | `TechnicalChart.tsx:265` Real10Y, FRED DFII10, Toggle `button-real10y`. Philip 25.10. 19:33 | — | erledigt |

Datei bleibt `Offen_` wegen §2 und Asia ^TPX.

> Nachtrag 09.12.2026 22:11 Europe/Madrid: §2 ist laut Philips Entscheid erledigt (PR #470 und #377, beide offen). Der Dateiname bleibt `Offen_` wegen §1 Asia ^TPX und der PRs außerhalb der Liste. Die Tabelle darüber bleibt als Stand `d78c3704` stehen.

**Priorität:** Mittel (optional, aber sauber und relativ wenig Aufwand)  
**Aufwand:** 2–4 Stunden

---

## Priorisierung & Reihenfolge

| # | Feature                          | Priorität | Aufwand     | Bemerkung                          |
|---|----------------------------------|-----------|-------------|------------------------------------|
| 1 | Asien-Aggregation (Rezession)    | Hoch      | 1–1,5 Tage | Konkreter Fix, den Philip genannt hat |
| 2 | Buffett Indicator                | Hoch      | 0,5–1 Tag  | Nützlicher Makro-Kontext           |
| 3 | 10Y Treasury Overlay (TA)        | Mittel    | 2–4 h      | Daten schon da, nur Overlay        |

---

## Was bewusst **nicht** umgesetzt wird

- GuruFocus Score Board / Hot Picks / Guru Bargains (bereits über Screening + Trend-Gates abbildbar)
- Sector Picks / Industry Trends (bereits über Sektor-Analysen und 3D-Value-Chain abgedeckt)
- GF Value / Shiller P/E 1:1 (eigene Valuation-Modelle: Reverse DCF, Fast-Grower etc. sind stärker)
- Fund Letters Archive, Mutual Funds, Options Holdings, European Shorting, Geographic Trend in GuruFocus-Tiefe
- Alle weiteren Economic Indicators außer dem, was bereits existiert oder oben genannt ist

---

## Nächste Schritte

1. Asien-Aggregation als erstes Ticket anlegen und umsetzen.
2. Buffett Indicator als kompakte Karte/Overlay spezifizieren und bauen.
3. 10Y Overlay in Sektion 12 Technische Analyse ergänzen.
4. Nach Umsetzung jeweils in `WORK_IMPLEMENTIERUNG_OFFEN.md` / Ampel dokumentieren und auf `fertig_` umbenennen.

---

*Erstellt am 18.10.2026 auf Basis des GuruFocus-Vergleichs und Philips Priorisierung.  
Repo: https://github.com/1719842374/Aktienanalyst*
