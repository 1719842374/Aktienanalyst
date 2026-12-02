---
title: Offen Segment-TAM Quellenwahl
date: 2026-12-02
status: Entwurf
main_sha: 679d069758a7037f236b1aa678b8944f1eb50f6d
---

# Segment-TAM: Quellenwahl, Zeitfenster, Log-CAGR

Entwurf der Ideengenerierung (Analyse-Analyst). Philip, 02.12.2026 22:13 Europe/Madrid, plus die Gruppen-Ergänzungen vom selben Abend. Der Text schlägt vor. Er ändert keine Scores, Ratings, Entries oder Peers und enthält keine festen TAM-Werte pro Ticker.

main zum Abgleich: `679d069758a7037f236b1aa678b8944f1eb50f6d` (2026-12-02 21:31 +0100, `#535`).

## 1. Soll-Ist

| Punkt | Ist auf `679d0697` | Soll (dieser Entwurf) |
| --- | --- | --- |
| Herkunft der Segment-TAM | Festkatalog in `server/sector-data.ts:269-297`, Alias über den Segmentnamen (`:392-411`). Kein Bezugsjahr, kein Endjahr, kein URL, kein Zitat. | Strukturierte externe Quelle je Segment. Ohne URL und wörtliches Zitat wird nichts gespeichert. |
| AAPL und NVO in der Segment-Tabelle | Namensabgleich ohne Treffer. Karte `tamTotal` null, `tamCAGR` null, Label „Segment-TAM unzuverlässig“. Siehe Abschnitt 4. | Dieselbe Tabelle zeigt nur einen belegten Wert oder den Satz „keine belegte Quelle“, ohne Zahl. |
| Weg, wenn der Katalog leer ist | Button „N/A mit KI schätzen“ (`client/src/components/sections/Section7.tsx:348-372`) ruft `POST /api/segment-tam-estimate` auf. Der Prompt bittet um eine Zahl und einen freien Quellennamen (`server/tam-na-fill.ts:144-166`). | Kein stiller Rückfall auf eine freie Schätzung. Die KI darf nur belegte Quellen extrahieren. Fehlt jede Quelle, bleibt die Zelle ohne Zahl. |
| CAGR | Übernommene Katalogzahl oder Modellzahl. Kein Nachrechnen aus Basis- und Endwert. UI-Text „p.a. (5Y Prognose)“ ist fest (`Section7.tsx:318`). | `g = ln(V_end / V_base) / n` mit `n = Endjahr − Basisjahr`. Vergleich mit der angegebenen Rate nur in derselben Konvention. |
| Zeitfenster | Wird nicht gespeichert. | Veröffentlichungsdatum, Basisjahr, Endjahr. Report älter als 24 Monate oder Basisjahr mehr als 2 Jahre alt: Markierung „veraltet“. Kein Hochrechnen auf heute. |
| Mehrere Quellen | Eine Zeichenkette `tamSource`. | Gleicher Markt, gleiche Preisbasis, gleicher Mengenbegriff, gleiches Fenster: n = 1 Einzelquelle, n = 2 der kleinere Wert plus Spanne, n ≥ 3 der Median. Min und Max immer sichtbar. Das Maximum wird nicht gewählt. |
| Ausreißer | Keiner. CAGR −30 bis +80 wird akzeptiert (`shared/tam-na-fill.ts:21-22`). Segmentwachstum bis +200 (`:24-25`). | Nur bei n ≥ 3. `|g_i − med(g)| > max(2 pp, 0,5 · \|med(g)\|)` . Startwerte, Rechnung in Abschnitt 7. |
| Währung | Abschlüsse zum Spot (`server/fmp.ts:906-980`). Segmentzeilen tragen `reportedCurrency` (`server/fmp.ts:361-372`), das Mapping in `server/analyze-route.ts:1043-1068` lässt das Feld weg. `#505` (Spot auf Segmenten) ist durch `#520` aus dem Tree. | TAM-Niveau zum FX des Basisjahrs der Quelle. Keine zweite Umrechnung, wenn der laufende Währungsfix die Zeile schon in USD hat. |
| Score | `tamCAGR` steckt nicht in `qualityScore`, Gates, Moat oder Entry. Beleg in Abschnitt 5. | So lassen. Ein Anschluss an `dcfGrowthRate` wäre eine Score-Änderung und braucht Philips Vorher/Nachher für NVO und AAPL. |

## 2. Git-Historie

Letzte drei Wochen und der November davor, nur die TAM-, Segment- und Währungscommits auf `origin/main`. Offene PRs am 02.12.2026.

Gemergt, im heutigen Tree durch `#520` wieder auf dem Stand von `4220d4e9` (16.11.2026):

| SHA | Datum | Betreff |
| --- | --- | --- |
| `be1a9a9c` | 02.11. | `#427` fehlendes Segmentwachstum aus Vorperioden |
| `dd30e8b7` | 09.11. | `#465` Jahrestabelle, Sankey, Untersegmente |
| `727ca998` | 11.11. | `#483` Elternsegment nicht als eigenes Kind |
| `6d9f08f3` | 18.11. | `#486` bekannte Fakten an die Schätz-KI |
| `2911cfcf` | 18.11. | `#316` n/a statt Global-Market-5 % ohne Sektor und Umsatz |
| `7c2ea1ea` | 18.11. | `#505` Abschlüsse, Segmente und Jahresreihe in USD, Spot-Kurs |
| `cd26c249` | 18.11. | `#507` KI-YoY für kuratierte Segmente ohne Wachstum |
| `65ba08dd` | 25.11. | `#520` Revert auf `4220d4e9` |

`#520` ist ein Vorfahr von main. Der Tree danach ist der Stand vom 16.11. plus spätere Commits (Podcast, DCF-Flag, Doku). Die vier November-Fixes `#316`, `#486`, `#505`, `#507` sind im Tree von `679d0697` nicht enthalten. `#505` rechnete Segmente mit `getFxRateToUsd` um, also zum Spot, nicht zum Basisjahr (`7c2ea1ea`, `convertSegmentRowsToUsd`).

Offen, Draft, nicht mergen aus diesem Entwurf:

- `#492` Bereich für fehlende Segmente und Regionen. Betrifft Lückenzeilen unter dem Elternsegment, nicht die TAM-Quellenwahl. `server/segment-gap-route.ts` fehlt auf main.
- `#515` will die 5-%-Branchenanzeige aus `#316` zurück. `#522` will das Gegenteil: Branchenwachstum ohne unbeschriftete 5 %. `#514` will bei fehlendem `tamCAGR` den Peer-Median statt n/a. Die drei PRs hängen an derselben Zeile `Section7.tsx:40`.
- `#431` SAP.DE nur mit Beleg. Keine `.DE`-Tests in diesem Entwurf.
- `#474` FX-Fehler soll Cache-Kurs oder null liefern. Betrifft den Kurs, nicht das TAM-Basisjahr.

Der Währungsagent `bc-fa8dc840` war von hier nicht lesbar (0 Treffer). Die Anbindung unten beschreibt den Vertrag, ohne seinen Diff zu raten.

### Was seit Anfang November in der Anzeige fehlt oder n/a wurde

Auf `7aaa13ce` (18.11., enthält `#316`) setzt die Branchenzeile in Sektion 9 bei unbekannter Branche keine 5 %. Der Balken bekommt `null`. Heute steht wieder:

```40:40:client/src/components/sections/Section7.tsx
  const sectorGrowth = data.tamAnalysis?.tamCAGR ?? 5;
```

Für AAPL und NVO ist `tamCAGR` im Segmentpfad null (Abschnitt 4). Die Kachel „Branchen-CAGR“ zeigt dann n/a (`Section7.tsx:317`). Die Zeile „Revenue Growth vs. Branche“ zeigt trotzdem 5 (`Section7.tsx:285`). Das ist die Rücknahme von `#316` durch `#520`, keine neue Lücke im Katalog.

Der else-Zweig „Global Market“, 5 %, 5.000 Mrd. USD steht auf main und stand auch auf `7aaa13ce`:

```525:526:server/sector-data.ts
  } else {
    tamTotal = 5000; tamLabel = 'Global Market'; tamCAGR = 5; tamSource = 'IMF / World Bank GDP Growth Estimate';
```

Er gilt nur, wenn weniger als zwei Segmente ankommen (`generateTAMAnalysis`, Abzweig ab `:529`). `#316` hatte lediglich den Fall „Sektor und Branche leer und kein Umsatz“ auf n/a gestellt. Diesen Zweig gibt es auf `679d0697` nicht.

Segmentumsätze in USD aus `#505` sind mitrevertet. Eine Segmentzeile, die im gemeldeten Abschluss nicht USD ist, bleibt in der Berichtswährung, während die Konzernzahl schon zum Spot in USD liegt. Die kuratierte NVO-Aufteilung skaliert Prozente auf die bereits umgerechnete Konzernzahl (`analyze-route.ts:1148-1151`) und ist damit USD zum Statement-Spot, nicht zum TAM-Basisjahr.

Die Segment-TAM-Zellen von AAPL und NVO sind nicht erst seit November n/a. Der Namensabgleich trifft sie auf dem heutigen Katalog nicht. Das war vor `#520` genauso, weil keiner der November-Commits die Alias-Liste um iPhone, Services, GLP-1 oder Insulin erweitert hat.

## 3. Ist-Kette

Sektion 9 „Rel. Bewertung“ rendert `Section7` (`client/src/pages/Dashboard.tsx:83` und `:704`). Der Kommentar in `analyze-route.ts:2081` nennt dieselbe Karte „Section 7“. Die Datei ist `Section7.tsx`, die sichtbare Sektion ist 9.

1. UI. `Section7.tsx:38-40` liest `tamAnalysis`. `:127-149` sendet die sichtbaren Zeilen per `apiRequest` (`client/src/lib/queryClient.ts`, Import Zeile 11) an `POST /api/segment-tam-estimate`. Die Sitzung hält die Fills nur in React-State (`:65`). „Clear“ verwirft sie (`:374-381`). Die Legende sagt „Violett/KI = Schätzung“ (`:386-388`). Die Quellenzeile ist eine zusammengeklebte Zeichenkette (`:590-592`). Bezugsjahr, Fenster, Anzahl und Spanne stehen nicht da. Der Zusatz „p.a. (5Y Prognose)“ (`:318`) hängt an jeder Branchen-CAGR, auch wenn die Zahl kein Fünfjahresfenster hat.
2. Route. `server/routes.ts:583-584` registriert `registerSegmentTamEstimateRoute`. Parallel existiert `POST /api/analyze/:ticker/tam-na-fill` (`analyze-route.ts:2766-2773`). Beide rufen `requestTamNaFills` auf. Die Schätzroute filtert danach mit `retainSourcedTamNaFills` (`server/segment-tam-estimate-route.ts:23-31`).
3. Handler. `server/tam-na-fill.ts:144-166` verlangt `tamSize` in Mrd. USD, `tamCAGR` in Prozent und `tamSource` als Text. Ein Peer-Median des Umsatz-YoY darf die Lücke füllen (`:141-142`). `shared/tam-na-fill.ts:346` übernimmt die CAGR, wenn sie zwischen −30 und +80 liegt und die Größe zwischen 0 und 100.000 Mrd. liegt. `:410-417` verwirft TAM ohne Quellentext. URL, Zitat, Datum, Basisjahr und Endjahr gibt es nicht. Anteil am TAM und vs. TAM sind Formeln (`deriveTamShare`, `deriveOutperforming`) und kommen nicht aus dem Modell.
4. Katalog davor. `generateTAMAnalysis` (`server/sector-data.ts:459`) läuft in `analyze-route.ts:1327` auf den Segmenten aus Schritt 7. Ab zwei Segmenten entscheidet nur `matchSegmentTAM` (`:570-574`). Treffer kopiert Größe, CAGR, Label und Quellnamen aus `TAM_CATALOG`. Gewichtung nur über Treffer (`:604-614`). Quality `unreliable`, wenn die Abdeckung unter 70 % liegt oder weniger als zwei verschiedene Labels treffen (`assessTamQuality`, `:432-437`). Dann sind `tamTotal` und `tamCAGR` null (`:631-648`). Unter zwei Segmenten bleibt der Sektor-Dummy, quality `weak` (`:684-697`).
5. Schema. `TAMSegment` und `TAMAnalysis` (`shared/schema.ts:44-85`) haben `tamSize`, `tamCAGR`, `tamLabel`, `tamSource`, `matched`, `quality`, `coveragePct`. Kein Publisher, kein URL, kein Zitat, kein Datum, kein Fenster, keine Währung, keine Marktdefinition.

Der kuratierte NVO-Block (`analyze-route.ts:1082-1092`) ist eine Umsatzaufteilung aus dem Geschäftsbericht FY2024, kein TAM. Die Prozente 43,6 / 22,4 / 25,7 / 5,4 / 2,9 sind Segmentmix, nicht Marktgröße. Diesen Block lässt der Entwurf unangetastet.

## 4. Ist-Lauf AAPL und NVO

Live-FMP und Live-KI sind in dieser Umgebung nicht gelaufen. `FMP_API_KEY` und `OPENROUTER_API_KEY` sind nicht gesetzt, eine `.env` liegt nicht im Repo. Ein `POST /api/analyze` auf Produktion ist hier nicht erfolgt.

Gelaufen ist `matchSegmentTAM` und `generateTAMAnalysis` lokal gegen den Katalog auf `679d0697`. Die Segmentnamen für NVO sind die kuratierten Namen aus `analyze-route.ts:1086-1091`. Die Namen für AAPL sind die üblichen Produktnamen iPhone, Services, Wearables Home And Accessories, Mac, iPad. Ein abweichender Live-Name wäre neu zu mappen. Die Funktion sieht nur den Namen.

| Segment | matched | tamSize | tamCAGR | tamSource |
| --- | --- | --- | --- | --- |
| iPhone | false | null | null | null |
| Services | false | null | null | null |
| Wearables Home And Accessories | false | null | null | null |
| Mac | false | null | null | null |
| iPad | false | null | null | null |
| GLP-1 Diabetes (Ozempic/Rybelsus) | false | null | null | null |
| Obesity Care (Wegovy/Saxenda) | false | null | null | null |
| Insulin & Other Diabetes | false | null | null | null |
| Rare Disease | false | null | null | null |
| Other | false | null | null | null |

Karte bei diesen Zeilen, beide Titel: `tamTotal` null, `tamCAGR` null, `tamSource` „Mapping unvollständig“, `quality` unreliable, `coveragePct` 0, `marketShare` null. Die UI zeigt die Segment-TAM-Zellen als n/a, bis jemand den KI-Button drückt. Was die KI dann liefert, ist sitzungsweise und hier nicht belegt.

Nur zur Abgrenzung, nicht der Pfad dieser beiden Titel: unter zwei Segmenten liefert der Healthcare-Dummy 1.700 Mrd. USD, 6 %, „IQVIA Pharma Market Forecast“, und der Technology-Dummy 5.500 Mrd. USD, 8 %, „Gartner IT Spending Forecast“ (`sector-data.ts:484-493`). Das sind Katalogkonstanten ohne Jahr. AAPL und NVO erreichen diesen Pfad nicht, sobald die Segmentliste mindestens zwei Zeilen hat.

## 5. Score, Rating, Entry

Geprüft auf `679d0697`. TAM und TAM-CAGR fließen nicht in Score, Rating oder Entry.

- `qualityScore` kommt aus Gesundheit und Moat (`server/scoring-integration.ts:81-86` und Aufruf `:287`). Kein TAM-Argument.
- `relativeGrowthDeltaYoYPp` ist Konzernumsatzwachstum minus Peer-Median (`scoring-integration.ts:207-221`). Der Kommentar in `scoring-gates.ts:285-286` nennt die Segment-TAM als Beispiel. Der verdrahtete Input ist der Peer-Vergleich.
- `dcfGrowthRate` ist `min(max(revenueGrowth / 100, −0,05), 0,25)` (`analyze-route.ts:1745`). `dcfGrowthCapFromTam` (`sector-data.ts:448-457`, Aufruf `analyze-route.ts:1740-1744`) wird danach nicht gelesen. Der Kommentar in `:1738-1739` sagt dasselbe: die Kappe ändert den DCF-Wert nicht. `useSegmentCagr` bleibt eine ungenutzte Note.
- Der KI-Fill schreibt Coverage, `tamTotal`, quality und das DCF-Gate bewusst nicht um (`server/tam-na-fill.ts:14-15`).
- Moat kommt aus `applyScalePermanentCapitalMoat` (`analyze-route.ts:1569` und `:1869`), ohne `tamAnalysis`.
- Eine Suche nach `entryZone`, `entryPrice` und `buyZone` im Server trifft keinen TAM-Konsumenten.

Folge für die Freigabe: ein neuer Anzeigewert in der Segment-Tabelle ist auf diesem Stand keine Score-Änderung. Sobald eine Umsetzung `dcfGrowthRate`, `qualityScore`, `moatRating`, ein Gate oder einen Entry aus der neuen CAGR speist, ist jeder neue Wert eine Score-Änderung. Dann braucht es Philips Vorher/Nachher für NVO und AAPL, bevor etwas gemergt wird. Ein automatischer Abschlag auf die Prognose wäre genau so eine Score-Frage. Dieser Entwurf sieht keinen Abschlag vor.

`TAM_SHARE_WARN` von 25 (`sector-data.ts:255`) setzt quality auf `weak` (`:438`) und kann damit die gewichtete Karte verändern. Die neuen Anteilsschwellen 60 % und 1 % ersetzen diese 25 nicht.

## 6. Soll

Alles generisch. Keine TAM-Konstante pro Ticker. Der Katalog bleibt die heutige Fact-Zeile, bis eine belegte Quelle dieselbe Zelle ersetzt. Eine belegte Quelle überschreibt eine Katalogzahl nur in der Anzeige der Segment-Tabelle und lässt `tamTotal`, quality und `dcfGrowthRate` unverändert, bis Philip den Anschluss freigibt.

### 6.1 Quelle

Pflicht, sonst Status „unbelegt“ und nicht speichern:

| Feld | Inhalt |
| --- | --- |
| publisher | Verlag oder Behörde |
| reportTitle | Titel |
| url | Direktlink |
| verbatimQuote | Wörtlicher Satz, der die Zahlen trägt |
| publicationDate | Datum des Reports |
| baseYear, baseValue, currency | Niveau im Basisjahr |
| forecastEndYear, forecastValue | Niveau am Ende, falls der Report es nennt |
| statedCagr, statedConvention | Angegebene Rate, `compound` oder `log` oder `unknown` |
| marketDefinition | Was der Markt einschließt |
| priceBasis | `list_gross` oder `net` |
| measure | `value` oder `volume` |
| geography | Raum |
| rankClass | `filing`, `association`, `regulator`, `researcher_pr` |

Rangfolge, wenn mehrere belegte Quellen dasselbe Fenster und dieselbe Definition haben: Unternehmensangabe (10-K, 20-F, Investor Day), dann Verband und Zulassungsdaten, dann Pressemitteilung eines Marktforschers. Die Rangfolge bricht nicht die Regel „nie das Maximum“. Sie entscheidet nur, welche Quelle bei sonst gleichem Informationsstand zuerst geprüft wird. Ein höherer Rang macht eine große CAGR nicht gültiger.

Ohne URL oder ohne Zitat: nicht speichern. Kein Ersatz durch eine freie Modellzahl. Keine Quelle im Segment: Ausgabe „keine belegte Quelle“, die Zelle bleibt ohne TAM und ohne CAGR.

### 6.2 Definition und Aggregat

Aggregiert wird nur innerhalb eines Schlüssels aus Marktdefinition, Preisbasis, `value`/`volume` und Geografie und nur bei gleichem Basisjahr und gleichem Endjahr. Zwei Niveaus aus verschiedenen Jahren werden nicht gemittelt und nicht auf heute fortgeschrieben.

Abweichende Definitionen stehen daneben und zählen nicht ins n des Aggregats. Volumen-CAGR ist keine Umsatz-CAGR. Sie bleibt als eigene Zeile stehen. Das betrifft Märkte mit Generika und Patentablauf, weil Stückwachstum und Umsatzwachstum dort auseinanderlaufen. Es gibt dafür keine NVO-Sonderzahl.

### 6.3 Log-Wachstum

Für jede belegte Quelle mit beiden Niveaus und `V_base > 0`, `V_end > 0`:

```
n = forecastEndYear - baseYear
g = ln(V_end / V_base) / n
```

`n` unter 1 verwirft die Quelle. Die angezeigte Einheit ist das log-Wachstum, nicht stillschweigend die compound-CAGR `(V_end / V_base)^(1/n) − 1`.

Prüfung gegen die angegebene Rate, gleiche Konvention:

- Steht `compound` im Report, wird `ln(1 + statedCagr)` mit `g` verglichen. Der Abstand `statedCagr − ln(1 + statedCagr)` ist unabhängig von `n`.
- Steht `log`, wird `statedCagr` direkt mit `g` verglichen.
- Steht `unknown`, gilt die Branchenüblichkeit compound, und der Vergleich läuft über `ln(1 + statedCagr)`.

Abstand über 0,5 Prozentpunkte: Quelle verwerfen, nicht speichern. Begründung der Schwelle: sie fängt einen falschen Endwert oder ein falsch gelesenes Fenster, nicht den Unterschied der beiden Formeln. Der Formelunterschied selbst liegt bei 6 % compound schon bei 0,17 pp und bei 10 % bei 0,47 pp. Ab etwa 10,5 % compound liegt er über 0,5 pp (Abschnitt 7). Ein Vergleich von log-`g` mit der untransformierten compound-Angabe würde jede konsistente GLP-1-Quelle und viele Technologiemärkte verwerfen. Die 0,5 pp gelten deshalb nur nach der Umrechnung in dieselbe Konvention. Die Schwelle bleibt zur Freigabe offen, weil sie Quellen löscht. Sie ändert auf dem heutigen Stand keinen Score.

Fehlen die beiden Niveaus im Zitat, kann `g` nicht geprüft werden. Die Quelle ist dann für die Rate unbelegt und wird nicht gespeichert. Eine nackte „CAGR 18 %“ ohne Basis und Ende reicht nicht.

### 6.4 Auswahl

Gezählt werden nur gespeicherte Quellen desselben Schlüssels und desselben Fensters, die nicht „veraltet“ sind.

| n | Gewählter Wert | Ausreißer |
| --- | --- | --- |
| 0 | „keine belegte Quelle“, keine Zahl | — |
| 1 | die eine Rate, Kennzeichnung „Einzelquelle“ | keine Ausreißer-Logik |
| 2 | der kleinere der beiden Werte, dazu die Spanne | keine Ausreißer-Logik |
| ≥ 3 | der Median | Flag nach Abschnitt 6.5, der Punkt bleibt im Median |

Min und Max der gezählten Quellen werden immer angezeigt. Das Maximum wird nie als gewählter Wert genommen. Bei n ≥ 3 ist der Median der gewählte Wert, auch wenn das Maximum geflaggt ist. Das Flag entfernt den Punkt nicht aus n. Würde man ihn vorher streichen, fiele das Beispiel 2 % / 3 % / 6 % auf die n = 2-Regel und der gewählte Wert wäre 2 % statt des Medians 3 %. Das steht hier nicht.

Dieselbe Zählung gilt für das Niveau in USD, aber nur wenn jede Quelle dasselbe Basisjahr hat und der FX-Schritt aus Abschnitt 8 gelaufen ist. Unterschiedliche Basisjahre: Niveaus nebeneinander, kein Median.

### 6.5 Ausreißer

Nur bei n ≥ 3:

```
|g_i − med(g)| > max(δ_abs, ρ · |med(g)|)
```

Startwerte nach der Korrektur vom 02.12.2026: `δ_abs = 2` Prozentpunkte, `ρ = 0,5`. Beide sind relativ zum Median gesetzt, damit eine feste Spanne nicht in einem reifen Markt zu weit und in einem schnellen Markt zu eng ist. `δ_abs` ist der Boden in Prozentpunkten. `ρ` skaliert mit dem Niveau der Rate. Die Rechnung, warum 3 pp den AAPL-Fall nicht markiert, steht in Abschnitt 7. Festgelegt ist der Startwert 2 pp erst, wenn Philip die Rechnung so akzeptiert. Bis dahin bleiben 2 und 0,5 Diskussionswerte und sind als solche im Code zu benennen, nicht als stille Konstante ohne Kommentar.

### 6.6 Zeitsample

Gespeichert werden Veröffentlichungsdatum, Basisjahr und Endjahr.

- Report älter als 24 Monate gegenüber dem Analysetag, oder Basisjahr mehr als zwei Kalenderjahre vor dem Analysetag: Markierung „veraltet“. Die Quelle zählt nicht ins n. Sie bleibt sichtbar, damit man sieht, warum sie nicht gewählt wurde.
- Nicht auf heute hochrechnen. Ein Restfenster ab dem laufenden Jahr nur, wenn der Report die Zwischenwerte selbst nennt. Jede Kürzung eines veröffentlichten Fensters ist eine Extrapolation und wird so beschriftet. Ohne Zwischenwerte bleibt das veröffentlichte Fenster ganz, auch wenn es länger als 7 Jahre ist, mit dem Hinweis „Fenster über 7 Jahre“. Philips Grenze von etwa 5 bis 7 Jahren erzeugt keine neue Zahl.

### 6.7 Plausibilität, nur Anzeige

- Historie derselben Definition, letzte 3 bis 5 Jahre, falls beide Enden belegt sind. Liegt die Prognose um mehr als `δ_abs` über dieser Historie, Text „Prognose deutlich über Historie“. Kein Abschlag.
- Impliziter Anteil = Segmentumsatz in USD / gewähltes TAM-Niveau in USD, gleiche Definition. Über etwa 60 %: „Definition zu eng“. Unter etwa 1 %: „Definition zu weit“. Die 25-%-Warnung des Katalogs bleibt daneben, unverändert.
- Segmentumsatz größer als das gewählte TAM derselben Definition: die Definition passt nicht. Zelle ohne Anteil, mit dem Hinweis. Kein stilles Kappen des Umsatzes.
- Nominale BIP-Wachstumsrate ist eine Untergrenze nur für reife Märkte mit `measure = value`. Sie wird als Vergleich gezeigt, nicht als Floor, der die Rate anhebt. Ob ein Markt reif ist, entscheidet die Marktdefinition, nicht der Ticker.

### 6.8 UI, nur Inhalt

Layout bleibt eine Design-Frage an Philip über den Stabschef. Inhalt je Segmentzeile, sobald die Quellenwahl gebaut ist:

- gewählter Wert oder „keine belegte Quelle“
- Kennzeichnung Einzelquelle, Spanne oder Median
- n, Minimum, Maximum
- Publisher, Jahr der Veröffentlichung, Basisjahr–Endjahr
- „veraltet“, „Ausreißer“, „abweichende Definition“, „Extrapolation“, „Volumen, nicht Umsatz“, „Prognose deutlich über Historie“, „Definition zu eng“, „Definition zu weit“
- kein Badge „KI-Schätzung“ für eine Zahl, die das Modell ohne Zitat gesetzt hat, weil eine solche Zahl nicht mehr ankommt

### 6.9 Grenzen

Paywall ohne zitierbaren Ausschnitt und ohne URL: unbelegt. Veraltete Reports: sichtbar, nicht im Aggregat. Doppelzählung überlappender Segmente: jedes Segment behält seine eigene Definition, die Konzernkarte summiert die TAM-Niveaus nicht. n/a statt einer erfundenen Zahl. Der bestehende Katalog darf eine leere Zelle nicht mit „Global Market 5 %“ füllen, wenn die neue Quellenwahl „keine belegte Quelle“ sagt. Die Zeile `Section7.tsx:40` darf dafür nicht weiter auf 5 fallen.

## 7. Rechnung zu δ und zur 0,5-pp-Prüfung

Ausreißer nur bei drei oder mehr Quellen. Schwelle `max(δ_abs, ρ · |Median|)`, Flag bei streng größer.

AAPL, drei Quellen 2 %, 3 % und 6 %. Median 3 %.

| δ_abs | ρ | Schwelle | Abstand der 6 % | Flag |
| --- | --- | --- | --- | --- |
| 2 pp | 0,5 | max(2, 1,5) = 2 pp | 3 pp | ja |
| 3 pp | 0,5 | max(3, 1,5) = 3 pp | 3 pp | nein, 3 ist nicht größer als 3 |

Deshalb ist der Startwert 2 pp und nicht 3 pp. Eine Regel „mehr als das Doppelte des Medians“ markiert 6 % gegen den Median 3 % ebenfalls nicht, weil 6 nicht größer als 6 ist. Dieselbe feste Verdopplung markiert 24 % gegen 18 % nicht, weil 24 / 18 = 1,33.

GLP-1, zwei Quellen 18 % und 24 %. n = 2. Keine Ausreißer-Logik. Gewählt wird 18 %, die Spanne 18–24 % wird gezeigt. Das Maximum 24 % wird nicht gewählt.

Formelvergleich, compound-Angabe gegen log-`g = ln(1 + c)`. Der Abstand hängt nicht von der Jahreszahl ab.

| Angegebene compound-CAGR | log-g | Abstand |
| --- | --- | --- |
| 6 % | 5,827 % | 0,173 pp |
| 10 % | 9,531 % | 0,469 pp |
| 10,5 % | 9,985 % | 0,515 pp |
| 18 % | 16,551 % | 1,449 pp |
| 24 % | 21,511 % | 2,489 pp |

Werden die 18 % als compound gelesen und mit `ln(1,18)` verglichen, liegt der Abstand bei 0. Eine Quelle, deren Zitat zu Basis und Ende passt, bleibt erhalten. Ein Vergleich ohne diese Umrechnung würde sie löschen.

## 8. Währung NVO

NVO berichtet in DKK, das ADR notiert in USD. Die Abschlüsse laufen durch `convertFmpRowsToUsd` zum Spot (`server/fmp.ts:906-980`, Cache eine Stunde, `getFxRateToUsd`). Segmentzeilen behalten `reportedCurrency` (`:361-372`) und werden auf main nicht umgerechnet. `analyze-route.ts:1043-1068` kopiert die Währung nicht in `RevenueSegment`.

Der TAM einer Quelle wird zum FX des Basisjahrs dieser Quelle in USD gebracht, nicht zum Spot des Analysetags. Gespeichert werden Paar, Kurs, Datum (Jahresende des Basisjahrs oder das vom Report genannte Datum) und die Herkunft des Kurses.

Keine doppelte Umrechnung. Ist die Segmentzeile oder die Quelle schon als USD markiert, weil der Währungsfix sie umgerechnet hat (`_fxConverted` auf Statement-Zeilen, künftig dasselbe Muster auf Segmenten), bleibt sie so. Der Anteil benutzt Zähler und Nenner in USD. Liegt der Segmentumsatz zum Spot in USD und das TAM zum Basisjahr in USD, mischt der Anteil zwei Zeitpunkte. Das ist zu kennzeichnen, nicht still zu verrechnen. Der Fix aus `bc-fa8dc840` liefert die Statement- und Segment-USD-Zeile. Diese Spec erfindet keinen zweiten Spot-Pfad und rechnet eine bereits umgerechnete Zeile nicht noch einmal. `#505` wäre dafür der falsche Kurs, selbst wenn der Revert zurückgenommen wird, weil er den Spot nimmt.

Die kuratierte NVO-Umsatzzeile ist bereits ein Anteil der USD-Konzernzahl. Sie darf nicht ein zweites Mal mit einem DKK-Kurs multipliziert werden.

## 9. Akzeptanz und Tests

Live, außerhalb der CI, nur NVO und AAPL. Keine `.DE`-Ticker. Der Live-Lauf prüft die sichtbare Segment-Tabelle: entweder belegte Quelle mit URL, Zitat, Jahren und Kennzeichnung, oder der Satz „keine belegte Quelle“ ohne Zahl. Er prüft, dass `qualityScore`, `dcfGrowthRate` und `moatRating` vor und nach der Anzeige gleich bleiben.

CI ohne Netz, Fixtures unter `script/`. Keine festen TAM-Werte für AAPL oder NVO im Produktionscode. Die Fixtures tragen synthetische Quellen:

| Fall | Erwartung |
| --- | --- |
| keine URL oder kein Zitat | nichts gespeichert, Ausgabe „keine belegte Quelle“, keine Zahl |
| n = 1 | „Einzelquelle“, kein Ausreißer-Flag |
| n = 2, Raten 18 und 24 | gewählt 18, Spanne 18–24, kein Ausreißer-Flag, 24 nicht gewählt |
| zwei Definitionen oder value gegen volume | zwei Blöcke, kein gemeinsames n |
| n = 3, Raten 2, 3 und 6, δ_abs = 2, ρ = 0,5 | Median 3, 6 geflaggt, 6 nicht gewählt |
| dieselbe Reihe mit δ_abs = 3 | 6 nicht geflaggt, damit die Schwelle nicht wieder auf 3 rutscht ohne dass der Test es zeigt |
| compound 18 % mit passenden Endwerten | Quelle bleibt, log-g = ln(1,18) |
| compound 18 % gegen rohes log-g ohne Umrechnung | darf nicht die Implementierung sein; der Test erwartet den Vergleich nach Umrechnung |
| Report älter als 24 Monate | „veraltet“, zählt nicht ins n |
| Segmentumsatz schon `_fxConverted` nach USD, Quelle in USD | kein zweiter FX-Faktor |

## 10. Betroffene Dateien, wenn der Entwurf gebaut wird

Nur lesen und später anfassen. Dieser PR ändert davon nichts.

- `client/src/components/sections/Section7.tsx`
- `client/src/lib/queryClient.ts` (nur der bestehende `apiRequest`-Aufruf)
- `client/src/pages/Dashboard.tsx` (Sektion 9, keine Layout-Änderung ohne Philip)
- `server/routes.ts`
- `server/segment-tam-estimate-route.ts`
- `server/tam-na-fill.ts`
- `server/analyze-route.ts` (Segment-Mapping und die ungenutzte DCF-Kappe, nicht `dcfGrowthRate`)
- `server/sector-data.ts` (Katalog bleibt Fact, bis eine belegte Quelle die Anzeige ersetzt)
- `server/fmp.ts` (Währung der Segmentzeile, Anschluss an den laufenden Fix, kein neuer Spot)
- `shared/tam-na-fill.ts`
- `shared/schema.ts` (additive Felder, keine Score-Felder)
- neue reine Funktion für Auswahl und Log-g, plus `script/`-Fixtures

Nicht anfassen: `researcher.ts`, Score-Mapping, Moat, Peer-Auswahl, der kuratierte NVO-Mix als Umsatzquelle.

## 11. Offene Fragen an Philip

Design und Score stehen getrennt von der Quellenregel.

Design, über den Stabschef:

- Wie die Kennzeichnungen in Sektion 9 sitzen. Der Inhalt steht in Abschnitt 6.8. Das Layout nicht.

Score, nur falls die neue Rate später irgendwohin verdrahtet wird:

- Heute fließt sie nicht hinein (Abschnitt 5). Ein Anschluss an `dcfGrowthRate` oder an die 25-%-Quality braucht Vorher/Nachher für NVO und AAPL. Ein Abschlag „Prognose über Historie“ wäre dieselbe Frage. Der Entwurf macht den Abschlag nicht.

Methodik, Startwerte, noch nicht als endgültige Konstante behandelt:

- `δ_abs = 2` pp und `ρ = 0,5` nach der Rechnung in Abschnitt 7. `δ_abs = 3` markiert die 6 % im AAPL-Beispiel nicht.
- 0,5 pp nur nach gleicher Konvention. Ohne die log-Umrechnung einer compound-Angabe fallen 18 % und 24 % durch.
- 24 Monate und zwei Jahre für „veraltet“.
- 60 % und 1 % als reine Anteilshinweise, neben den bestehenden 25 %.
- Fenster über 7 Jahre bleiben sichtbar und werden nicht abgeschnitten, solange der Report keine Zwischenwerte nennt.
- Ob der Währungsfix aus `bc-fa8dc840` den Segmentumsatz schon in USD liefert und welchen Kurs er verwendet. Dieser Entwurf konnte den Agenten nicht lesen. Der TAM-Kurs ist der des Basisjahrs. Eine schon umgerechnete Zeile wird nicht erneut umgerechnet.
