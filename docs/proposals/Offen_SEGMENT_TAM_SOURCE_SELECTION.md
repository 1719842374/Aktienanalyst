---
title: Offen Segment-TAM Quellenwahl
date: 2026-12-02
status: Entwurf
main_sha: 679d069758a7037f236b1aa678b8944f1eb50f6d
---

# Segment-TAM: Quellenwahl, Zeitfenster, Log-CAGR

Entwurf der Ideengenerierung (Analyse-Analyst). Philip, 02.12.2026 22:13 Europe/Madrid, plus die Gruppen-Ergänzungen vom selben Abend. Nachtrag derselben Nacht: Schwellen kommen aus den Daten, Gewichte sind benannte Parameter. Der Text schlägt vor. Er ändert keine Scores, Ratings, Entries oder Peers und enthält keine festen TAM-Werte pro Ticker.

main zum Abgleich der Kette in den Abschnitten 1 bis 12: `679d069758a7037f236b1aa678b8944f1eb50f6d` (2026-12-02 21:31 +0100, `#535`). Der spätere main-Stand steht in Abschnitt 13. `#532` ändert diese Datei nicht. `Section7.tsx:40` und `sector-data.ts:526` sind auf dem neueren main dieselben Zeilen.

## 1. Soll-Ist

| Punkt | Ist auf `679d0697` | Soll (dieser Entwurf) |
| --- | --- | --- |
| Herkunft der Segment-TAM | Festkatalog in `server/sector-data.ts:269-297`, Alias über den Segmentnamen (`:392-411`). Kein Bezugsjahr, kein Endjahr, kein URL, kein Zitat. | Strukturierte externe Quelle je Segment. Ohne URL und wörtliches Zitat wird nichts gespeichert. |
| AAPL und NVO in der Segment-Tabelle | Namensabgleich ohne Treffer. Karte `tamTotal` null, `tamCAGR` null, Label „Segment-TAM unzuverlässig“. Siehe Abschnitt 4. | Dieselbe Tabelle zeigt nur einen belegten Wert oder den Satz „keine belegte Quelle“, ohne Zahl. |
| Weg, wenn der Katalog leer ist | Button „N/A mit KI schätzen“ (`client/src/components/sections/Section7.tsx:348-372`) ruft `POST /api/segment-tam-estimate` auf. Der Prompt bittet um eine Zahl und einen freien Quellennamen (`server/tam-na-fill.ts:144-166`). | Kein stiller Rückfall auf eine freie Schätzung. Die KI darf nur belegte Quellen extrahieren. Fehlt jede Quelle, bleibt die Zelle ohne Zahl. |
| CAGR | Übernommene Katalogzahl oder Modellzahl. Kein Nachrechnen aus Basis- und Endwert. UI-Text „p.a. (5Y Prognose)“ ist fest (`Section7.tsx:318`). | `g = ln(V_end / V_base) / n` mit `n = Endjahr − Basisjahr`. Vergleich mit der angegebenen Rate nur in derselben Konvention. |
| Zeitfenster | Wird nicht gespeichert. | Veröffentlichungsdatum, Basisjahr, Endjahr. Veraltet ist relativ zum jüngsten Kandidaten derselben Definition, plus eine absolute Obergrenze. Beides benannte Parameter. Kein Hochrechnen auf heute. |
| Mehrere Quellen | Eine Zeichenkette `tamSource`. | Gewählt wird der Kandidat mit dem kleinsten belegten Prognosefehler. Der Median ist nur der Rückfall ohne Ist-Paar und trägt das Label „ohne Prognose-Track-Record“. |
| Ausreißer | Keiner. CAGR −30 bis +80 wird akzeptiert (`shared/tam-na-fill.ts:21-22`). Segmentwachstum bis +200 (`:24-25`). | Nur bei n ≥ 3, über MAD: `\|g_i − med\| > c · 1,4826 · MAD`. Darunter nur die Spanne. |
| Zugang | Katalognamen und, auf Knopf, eine freie KI-Zahl. IQVIA steht als Text im Healthcare-Dummy (`sector-data.ts:491-493`), ohne Abruf. | Laut `bc-fa8dc840` liefern die angebundenen freien Quellen keinen Segment-TAM in USD. IQVIA, Evaluate und Statista sind nicht zugänglich. Bis ein öffentliches Zitat die Pflichtfelder erfüllt, zeigen NVO und AAPL „keine belegte Quelle“. |
| Währung | Abschlüsse zum Spot (`server/fmp.ts:906-980`). Segmentzeilen tragen `reportedCurrency` (`server/fmp.ts:361-372`), das Mapping in `server/analyze-route.ts:1043-1068` lässt das Feld weg. `#505` ist durch `#520` aus dem Tree. | Keine TAM-Umrechnung, bevor `#474` (FX null statt 1) auf main liegt. Den Währungsteil von `#505` nicht neu bauen. Philip entscheidet. |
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
- `#515` will die 5-%-Branchenanzeige aus `#316` zurück. `#514` will bei fehlendem `tamCAGR` den Peer-Median statt n/a. `#522` nimmt das `?? 5` heraus und setzt eine eigene Peer-Kette. Befund in Abschnitt 12. Die drei PRs hängen an `Section7.tsx:40`.
- `#431` SAP.DE nur mit Beleg. Keine `.DE`-Tests in diesem Entwurf.
- `#474` FX-Fehler soll Cache-Kurs oder null liefern statt Kurs 1. Jede spätere TAM-Umrechnung setzt diesen PR voraus. Diesen Entwurf baut ihn nicht.

`bc-fa8dc840` war von hier nicht als Transcript lesbar. Sein Zugangsbefund ist in Abschnitt 4 als Ist übernommen, ohne seinen Diff zu raten.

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

Zugang, laut `bc-fa8dc840`, hier nicht erneut gegen die Quellen geprüft: die angebundenen freien Quellen liefern keinen Segment-TAM in USD. IQVIA, Evaluate und Statista sind nicht zugänglich. Kandidaten kommen deshalb vorerst nur aus öffentlichen Zitaten, etwa Unternehmensberichten oder Pressemitteilungen, und nur mit URL und wörtlichem Zitat. Folge auf diesem Stand: NVO und AAPL zeigen „keine belegte Quelle“, solange kein Zitat die Pflichtfelder aus Abschnitt 6.1 erfüllt. Ob ein Zugang zu IQVIA, Evaluate oder Statista gebaut wird, entscheidet Philip. Der Katalogtext „IQVIA Pharma Market Forecast“ ist keine solche Quelle.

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

`TAM_SHARE_WARN` von 25 (`sector-data.ts:255`) setzt quality auf `weak` (`:438`) und kann damit die gewichtete Karte verändern. Die Anteilshinweise in Abschnitt 6.7 ersetzen diese 25 nicht.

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

Abstand über `TAM_CAGR_CONVENTION_TOLERANCE_PP` (0,5): Quelle verwerfen, nicht speichern. Das ist eine Rundungs- und Konventionstoleranz, kein Markturteil. Sie gilt nur nach der Umrechnung in dieselbe Konvention. Eine veröffentlichte Ganzzahl „18 %“ kann intern 17,6 bis 18,4 sein. `ln(1,184) − ln(1,18)` liegt bei etwa 0,34 pp. 0,5 pp lässt diese Rundung zu und fängt danach noch einen widersprüchlichen Endwert. Der reine Formelunterschied ohne Umrechnung liegt bei 18 % compound schon bei 1,45 pp und würde eine konsistente Quelle löschen (Abschnitt 7). Die Toleranz ändert auf dem heutigen Stand keinen Score.

Fehlen die beiden Niveaus im Zitat, kann `g` nicht geprüft werden. Die Quelle ist dann für die Rate unbelegt und wird nicht gespeichert. Eine nackte „CAGR 18 %“ ohne Basis und Ende reicht nicht.

### 6.4 Auswahl

Gezählt werden gespeicherte Quellen desselben Schlüssels und desselben Fensters, die nicht „veraltet“ sind. Die frühere Regel „bei n = 2 den kleineren Wert“ ist ersetzt. Fest steht weiter: Minimum und Maximum werden gezeigt, und das Maximum wird nicht als eigener Auswahlgrund genommen.

Reihenfolge in einem Satz: erst Veraltung (12-Monats-Regel für dieselbe Definition, 36-Monats-Regel absolut), dann n bestimmen, dann MAE-Auswahl oder Median, dann MAD nur auf das verbleibende n. Veraltete Quellen bleiben sichtbar, zählen aber weder für n noch für den Median.

Quellen gleicher Herkunft werden vor dem Zählen zusammengefasst. Zitieren mehrere Belege denselben Ursprung, zum Beispiel alle IQVIA, ist das eine Quelle. Für n zählt die effektive Zahl unabhängiger Quellen. Die Zusammenfassung liegt vor der MAE-Auswahl und vor der MAD.

Für jede Quelle, wo frühere Prognosen derselben Quelle und derselben Definition später einem Ist gegenüberstehen, wird der mittlere absolute Fehler der log-CAGR gebildet: Mittel von `|g_Prognose − g_realisiert|` über die Paare. Die Anzahl der Paare steht daneben. Ein Paar geht nur in den MAE ein, wenn Preisbasis (Netto oder Liste), Horizont n aus Basisjahr und Endjahr und Geografie übereinstimmen. Fehlt eine dieser drei Gleichheiten, bleibt das Paar außen vor.

Gewählt wird der Kandidat mit dem kleinsten belegten Fehler. Liegt die Paarzahl unter `TAM_TRACK_MIN_PAIRS`, bleibt diese Wahl sichtbar, trägt aber den Zusatz „Rangfolge unsicher“. Ohne jedes Ist-Paar gibt es keinen Track-Record. Dann ist der Median der Rückfall, mit dem Label „ohne Prognose-Track-Record“. Das gilt auch für zwei Quellen: der Median ist dann der Mittelpunkt der Spanne, nicht der kleinere Wert und nicht das Maximum.

| n mit Track-Record | Gewählter Wert |
| --- | --- |
| 0 belegte Quellen | „keine belegte Quelle“, keine Zahl |
| 1 | diese Rate, Kennzeichnung „Einzelquelle“ |
| ≥ 2 und mindestens ein Ist-Paar | kleinster belegter MAE, bei zu wenigen Paaren mit „Rangfolge unsicher“ |
| ≥ 2 und kein Ist-Paar | Median, Label „ohne Prognose-Track-Record“ |

Dieselbe Reihenfolge gilt für das Niveau in USD, aber nur wenn jede Quelle dasselbe Basisjahr hat und der FX-Schritt aus Abschnitt 8 überhaupt laufen darf. Unterschiedliche Basisjahre: Niveaus nebeneinander, kein Median.

### 6.5 Ausreißer

Nur bei n ≥ 3. Darunter gibt es keine Ausreißerprüfung, nur die Spanne.

```
MAD = Median von |g_i − med(g)|
|g_i − med(g)| > TAM_OUTLIER_MAD_C · 1,4826 · MAD
```

`1,4826` ist der übliche Faktor, mit dem die MAD bei einer Normalverteilung zur Standardabweichung wird. `TAM_OUTLIER_MAD_C` ist der benannte Gewichtsfaktor, Startwert 3, also etwa drei robuste Standardabweichungen. Das Flag streicht den Punkt nicht aus n und ändert den Median nicht. Bei drei Punkten hebt ein einzelner ferner Wert die MAD selbst an. Die Reihe 2 %, 3 %, 6 % hat MAD = 1 und eine Schwelle von `3 · 1,4826 = 4,45` pp. Der Abstand 3 pp fällt darunter und wird nicht markiert. Das ist die Grenze der kleinen Stichprobe, kein Grund, wieder eine feste Punktzahl einzuziehen. Die feste Schwelle `max(2 pp, 0,5 · |Median|)` aus dem ersten Nachtrag entfällt. Abschnitt 7 behält die Rechnung, warum eine feste 3-pp-Schwelle die 6 % ebenfalls nicht markiert hat.

Ist die MAD gleich 0, wird der Vergleich nicht angewendet. Es gibt kein Ausreißer-Flag, weil die robuste Skala null ist. Beispiel n = 3 mit den Werten 5, 5 und 9: der Median ist 5, die absoluten Abstände sind 0, 0 und 4, die MAD ist 0. Die 9 wird nicht geflaggt. Sichtbar bleibt der Status „Quellen nicht unabhängig“. Dieser Fall ist nicht der Sonderfall Streuung 0 bei der Historie in Abschnitt 6.7.

### 6.6 Zeitsample

Gespeichert werden Veröffentlichungsdatum, Basisjahr und Endjahr.

- Aktualität ist relativ zum jüngsten Kandidaten derselben Definition. Ein Kandidat ist „veraltet“, wenn sein Veröffentlichungsdatum um mehr als `TAM_STALE_GAP_MONTHS` hinter diesem jüngsten liegt. Er zählt dann nicht ins n und bleibt sichtbar.
- Liegt auch der jüngste Kandidat um mehr als `TAM_STALE_ABSOLUTE_MONTHS` vor dem Analysetag, ist die ganze Gruppe veraltet. Ausgabe ohne gewählte Zahl, die Zitate bleiben mit der Markierung stehen.
- Der Monatsschnitt benutzt Kalendermonate. Die Differenz zweier Stichtage ist `(Jahr · 12 + Monat)` des jüngeren minus dasselbe des älteren. „Mehr als 12“ ist streng größer als 12. Genau 12 Monate zählen noch, der ältere Kandidat bleibt im n. Dieselbe Strenge gilt für 36: genau 36 Monate zählen noch, erst eine größere Differenz ist veraltet. Eine alleinstehende Quelle bleibt bis Monat 36 einschließlich eine Zahl.
- Nicht auf heute hochrechnen. Ein Restfenster ab dem laufenden Jahr nur, wenn der Report die Zwischenwerte selbst nennt. Jede Kürzung eines veröffentlichten Fensters ist eine Extrapolation und wird so beschriftet. Ohne Zwischenwerte bleibt das veröffentlichte Fenster ganz, auch wenn es länger als 7 Jahre ist, mit dem Hinweis „Fenster über 7 Jahre“. Philips Grenze von etwa 5 bis 7 Jahren erzeugt keine neue Zahl.

### 6.7 Plausibilität, nur Anzeige

- Historie derselben Definition, die belegten Jahres-log-Raten. Der Abstand der Prognose wird als z-Score gegen Mittel und Streuung dieser Raten gemessen, nicht gegen feste +2 pp. Über `TAM_HISTORY_Z_MAX` erscheint „Prognose deutlich über Historie“. Kein Abschlag. Bei weniger als drei historischen Jahresraten oder bei Streuung 0 und einer Prognose, die nicht über jedem historischen Punkt liegt, gibt es keinen z-Score und keinen Satz. Streuung 0 und eine Prognose über jedem historischen Punkt: der Satz erscheint, weil keine Streuung den Abstand trägt. z gibt es erst ab drei historischen Jahresraten. Die Stichprobenstreuung teilt durch n − 1, nicht durch n. Liegt das Fenster unter fünf Jahren, trägt der Satz das Label „unsicher“. Der Sonderfall Streuung 0 bekommt den Satz ohne z und wird nicht mit MAD = 0 aus Abschnitt 6.5 vermischt.
- Impliziter Anteil = Segmentumsatz in USD / gewähltes TAM-Niveau in USD, gleiche Definition und gleiche Preisbasis. Wo Peer-Anteile derselben Definition vorliegen, ist der Hinweis das Perzentil des eigenen Anteils in dieser Peer-Reihe. Über `TAM_SHARE_HIGH_PERCENTILE` „Definition zu eng“, unter `TAM_SHARE_LOW_PERCENTILE` „Definition zu weit“. Ohne Peer-Reihe gelten die benannten Rückfälle `TAM_SHARE_NARROW_FALLBACK` und `TAM_SHARE_WIDE_FALLBACK`. Die 25-%-Warnung des Katalogs bleibt daneben, unverändert.
- Segmentumsatz größer als das gewählte TAM derselben Definition: die Definition passt nicht. Zelle ohne Anteil, mit dem Hinweis. Kein stilles Kappen des Umsatzes. Pro Ticker wird jeder TAM nur einem Segment zugeordnet. Überlappen zwei Segmentnamen denselben Markt, hängt der TAM an genau einem von beiden. Die Fixture prüft, dass die Summe der Segmentumsätze, die auf denselben TAM zeigen, nicht über diesem TAM liegt. GLP-1 und Obesity überschneiden sich, weil Wegovy in beiden Beschreibungen vorkommt. Das ist die Begründung der Zuordnungsregel, keine NVO-Konstante.
- Preisbasis: ein Vergleich von Umsatz und TAM nur bei gleicher Basis. NVO weist Netto aus. Ein Listenpreis-TAM bekommt den Hinweis „Listenpreis, kein Vergleich mit Netto-Umsatz“ und keinen Anteil.
- „Other“, „Other / nicht segmentiert“ und „Rare Disease“ bekommen keinen Sammel-TAM. Ein Rest oder ein Korb ohne eine Marktdefinition bleibt „keine belegte Quelle“.
- Nominale BIP-Wachstumsrate bleibt ein Vergleich für reife Märkte mit `measure = value`, kein Floor, der die Rate anhebt. Ob ein Markt reif ist, entscheidet die Marktdefinition, nicht der Ticker.

### 6.7a Benannte Parameter

Schwellen, die nicht aus der jeweiligen Stichprobe kommen, stehen hier mit Namen. `TAM_SHARE_WARN` ist Bestand auf main und wird nicht verändert.

| Name | Wert | Begründung | Prüfweg |
| --- | --- | --- | --- |
| `TAM_OUTLIER_MAD_C` | 3 | Gewicht auf der robusten Streuung `1,4826 · MAD`. 3 entspricht etwa drei Standardabweichungen. Kein fester Punktabstand. | Fixture 2 / 3 / 6: MAD 1, Schwelle 4,45 pp, 6 % nicht geflaggt. n = 2: kein Flag, nur Spanne. |
| `TAM_STALE_GAP_MONTHS` | 12 | Ein Jahreszyklus hinter dem jüngsten Kandidaten derselben Definition. Veröffentlichungen dieser Märkte sind jährlich. | Zwei Kandidaten, 13 Monate Abstand: der ältere ist veraltet und zählt nicht. 11 Monate: beide zählen. |
| `TAM_STALE_ABSOLUTE_MONTHS` | 36 | Obergrenze, auch wenn der Kandidat der jüngste ist. Drei Berichtsjahre, damit ein später 20-F nicht schon nach einem knappen Jahr tot ist und ein vier Jahre alter Report nicht als aktuelle Prognose gilt. | Einziger Kandidat, Veröffentlichung vor 37 Monaten: veraltet, keine Zahl. Vor 35 Monaten: verwendbar. |
| `TAM_HISTORY_Z_MAX` | 2 | Übliche z-Grenze. Der Abstand skaliert mit der Streuung der Jahresraten, nicht mit festen Punkten. | Drei historische Raten, Prognose mit z = 2,1: Hinweis. z = 1,9: kein Hinweis. |
| `TAM_SHARE_HIGH_PERCENTILE` | 95 | Oberes Ende der Peer-Anteile derselben Definition. | Anteil über dem 95. Perzentil der Peer-Anteile: „zu eng“. |
| `TAM_SHARE_LOW_PERCENTILE` | 5 | Unteres Ende derselben Peer-Reihe. | Anteil unter dem 5. Perzentil: „zu weit“. |
| `TAM_SHARE_NARROW_FALLBACK` | 0,60 | Nur ohne Peer-Reihe. Ein Anteil über 60 % spricht für eine zu enge Definition, nicht für einen Score. | Ohne Peers, Anteil 0,61: Hinweis. Mit Peers: dieser Wert wird nicht gelesen. |
| `TAM_SHARE_WIDE_FALLBACK` | 0,01 | Nur ohne Peer-Reihe. Ein Anteil unter 1 % spricht für eine zu weite Definition. | Ohne Peers, Anteil 0,009: Hinweis. |
| `TAM_CAGR_CONVENTION_TOLERANCE_PP` | 0,5 | Rundung einer auf ganze Prozent veröffentlichten Rate plus der Rest nach der log-Umrechnung. | compound 18 % mit passenden Endwerten bleibt. Abstand 0,6 pp nach Umrechnung verwirft. |
| `TAM_TRACK_MIN_PAIRS` | 3 | Ein oder zwei Ist-Paare sind eine Anekdote. Ab drei Paaren trägt der MAE eine Rangfolge ohne den Unsicher-Zusatz. | MAE aus 2 Paaren: Wahl erlaubt, Label „Rangfolge unsicher“. Aus 3 Paaren: ohne diesen Zusatz. |
| `TAM_SHARE_WARN` | 25 | Bestand `server/sector-data.ts:255`. Setzt quality auf `weak`. Nicht Teil der neuen Hinweise. | Unverändert. Kein Test in diesem Entwurf senkt oder hebt die 25. |

Zum Monatsschnitt in den beiden Veraltungszeilen: Differenz der Stichtage als `Jahr · 12 + Monat`. Genau 12 und genau 36 zählen noch. Erst die nächstgrößere Differenz ist „mehr als“. Die Fixture 5 / 5 / 9 hat MAD = 0 und kein Ausreißer-Flag, dafür den Status „Quellen nicht unabhängig“.

### 6.8 UI, nur Inhalt

Layout bleibt eine Design-Frage an Philip über den Stabschef. Inhalt je Segmentzeile, sobald die Quellenwahl gebaut ist:

- gewählter Wert oder „keine belegte Quelle“
- Kennzeichnung Einzelquelle, „ohne Prognose-Track-Record“ oder „Rangfolge unsicher“, dazu der MAE und die Paarzahl, wenn sie existieren
- n, Minimum, Maximum, bei n < 3 die Spanne ohne Ausreißer-Flag
- Publisher, Jahr der Veröffentlichung, Basisjahr–Endjahr
- „veraltet“, „Ausreißer“, „Quellen nicht unabhängig“, „abweichende Definition“, „Extrapolation“, „Volumen, nicht Umsatz“, „Prognose deutlich über Historie“, „unsicher“ am z-Satz unter fünf Jahren, „Definition zu eng“, „Definition zu weit“, „Listenpreis, kein Vergleich mit Netto-Umsatz“
- kein Badge „KI-Schätzung“ für eine Zahl, die das Modell ohne Zitat gesetzt hat, weil eine solche Zahl nicht mehr ankommt

### 6.9 Grenzen

Paywall ohne zitierbaren Ausschnitt und ohne URL: unbelegt. Veraltete Reports: sichtbar, nicht im Aggregat. Doppelzählung überlappender Segmente: jedes Segment behält seine eigene Definition, die Konzernkarte summiert die TAM-Niveaus nicht. n/a statt einer erfundenen Zahl. Der bestehende Katalog darf eine leere Zelle nicht mit „Global Market 5 %“ füllen, wenn die neue Quellenwahl „keine belegte Quelle“ sagt. Die Zeile `Section7.tsx:40` darf dafür nicht weiter auf 5 fallen.

## 7. Rechnung zur festen Schwelle, zur MAD und zur Toleranz

Die feste Schwelle aus dem ersten Nachtrag bleibt hier als Beleg, warum sie nicht gebaut wird. AAPL, drei Quellen 2 %, 3 % und 6 %. Median 3 %.

| δ_abs | ρ | Schwelle | Abstand der 6 % | Flag |
| --- | --- | --- | --- | --- |
| 2 pp | 0,5 | max(2, 1,5) = 2 pp | 3 pp | ja |
| 3 pp | 0,5 | max(3, 1,5) = 3 pp | 3 pp | nein, 3 ist nicht größer als 3 |

Eine Regel „mehr als das Doppelte des Medians“ markiert 6 % gegen den Median 3 % ebenfalls nicht. Dieselbe Verdopplung markiert 24 % gegen 18 % nicht, weil 24 / 18 = 1,33.

Dieselbe Reihe unter der MAD-Regel: Abstände zum Median 1, 0 und 3, MAD = 1. Schwelle `3 · 1,4826 · 1 = 4,4478` pp. Der Abstand 3 liegt darunter, 6 % wird nicht geflaggt. Bei n = 2, also 18 % und 24 %, gibt es keine Ausreißerprüfung. Gezeigt wird die Spanne. Gewählt wird nicht automatisch 18 %: ohne Ist-Paar ist der Median 21 % das Ergebnis und trägt „ohne Prognose-Track-Record“. Mit Ist-Paaren gewinnt der kleinere MAE.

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

Eine TAM-Umrechnung setzt `#474` voraus: ein fehlender FX-Kurs wird null, nicht 1. Solange `#474` nicht auf main liegt, wird kein TAM-Niveau umgerechnet. Ein stiller Faktor 1 würde DKK als USD behandeln.

Den Währungsteil von `#505` baut dieser Entwurf nicht neu. `#505` hatte Segmente zum Spot umgerechnet (`7c2ea1ea`, `convertSegmentRowsToUsd` über `getFxRateToUsd`) und ist durch `#520` aus dem Tree. Ob dieser Teil wiederkommt, entscheidet Philip. Der für eine spätere Umrechnung gemeinte Kurs bleibt der des Basisjahrs der Quelle, nicht der Spot. Gespeichert werden Paar, Kurs, Datum und Herkunft. Eine Zeile, die schon `_fxConverted` nach USD trägt, wird nicht ein zweites Mal multipliziert. Die kuratierte NVO-Umsatzzeile ist bereits ein Anteil der USD-Konzernzahl (`analyze-route.ts:1148-1151`) und darf nicht zusätzlich mit einem DKK-Kurs multipliziert werden.

Liegt der Segmentumsatz zum Spot in USD und ein späteres TAM zum Basisjahr in USD, mischt der Anteil zwei Zeitpunkte. Das wird gekennzeichnet, nicht still verrechnet. `bc-fa8dc840` ändert daran den Zugang nicht: freie Quellen liefern keinen Segment-TAM in USD, den man umrechnen könnte.

## 9. Akzeptanz und Tests

Live, außerhalb der CI, nur NVO und AAPL. Keine `.DE`-Ticker. Der Live-Lauf prüft die sichtbare Segment-Tabelle: entweder belegte Quelle mit URL, Zitat, Jahren und Kennzeichnung, oder der Satz „keine belegte Quelle“ ohne Zahl. Er prüft, dass `qualityScore`, `dcfGrowthRate` und `moatRating` vor und nach der Anzeige gleich bleiben.

CI ohne Netz, Fixtures unter `script/`. Keine festen TAM-Werte für AAPL oder NVO im Produktionscode. Die Fixtures tragen synthetische Quellen:

| Fall | Erwartung |
| --- | --- |
| keine URL oder kein Zitat | nichts gespeichert, Ausgabe „keine belegte Quelle“, keine Zahl |
| n = 1 | „Einzelquelle“, kein Ausreißer-Flag |
| n = 2, Raten 18 und 24, keine Ist-Paare | Spanne 18–24, kein Ausreißer-Flag, Median 21 mit „ohne Prognose-Track-Record“, 24 nicht als Maximum gewählt |
| n = 2 mit MAE 1,0 aus 2 Paaren und MAE 4,0 aus 4 Paaren | gewählt der MAE 1,0, Zusatz „Rangfolge unsicher“ |
| n = 2 mit MAE 1,0 aus 3 Paaren und MAE 4,0 aus 3 Paaren | gewählt der MAE 1,0, ohne den Unsicher-Zusatz |
| zwei Definitionen oder value gegen volume | zwei Blöcke, kein gemeinsames n |
| n = 3, Raten 2, 3 und 6 | MAD-Schwelle 4,45 pp, 6 % nicht geflaggt, ohne Ist-Paare Median 3 mit „ohne Prognose-Track-Record“ |
| n = 3, Raten 5, 5 und 9 | MAD = 0, kein Ausreißer-Flag, Status „Quellen nicht unabhängig“ |
| drei Belege, alle Herkunft IQVIA | vor dem Zählen eine Quelle, n = 1 |
| MAE-Paar mit anderer Preisbasis, anderem Horizont oder anderer Geografie | Paar zählt nicht in den MAE |
| Abstand genau 12 Kalendermonate | älterer Kandidat zählt noch |
| alleinstehende Quelle, genau 36 Kalendermonate | bleibt eine Zahl |
| alleinstehende Quelle, 37 Kalendermonate | „veraltet“, keine Zahl |
| historische Streuung 0, Prognose über jedem Punkt | Satz ohne z, nicht der MAD-0-Status |
| drei historische Jahresraten, Fenster unter fünf Jahren | z mit Label „unsicher“ |
| GLP-1 und Obesity auf denselben TAM | der TAM hängt an genau einem Segment, Summe der zugeordneten Segmentumsätze ≤ TAM |
| Other und Rare Disease | keine Zahl, „keine belegte Quelle“ |
| Listenpreis-TAM gegen Netto-Umsatz | Hinweis, kein Anteil |
| compound 18 % mit passenden Endwerten | Quelle bleibt, log-g = ln(1,18) |
| Abstand 0,6 pp nach der Umrechnung | Quelle verworfen |
| Kandidat 13 Monate hinter dem jüngsten derselben Definition | „veraltet“, zählt nicht |
| einziger Kandidat, 37 Monate alt | „veraltet“, keine Zahl |
| Segmentumsatz schon `_fxConverted` nach USD, Quelle in USD | kein zweiter FX-Faktor |
| FX-Kurs fehlt und `#474` ist nicht vorausgesetzt | keine Umrechnung, keine Zahl aus einem Faktor 1 |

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
- `server/fmp.ts` nur lesen, bis Philip über `#474` und den Währungsteil von `#505` entschieden hat. Kein neuer Spot-Pfad in diesem Entwurf.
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

Zugang:

- IQVIA, Evaluate und Statista sind laut `bc-fa8dc840` nicht zugänglich, und die angebundenen freien Quellen liefern keinen Segment-TAM in USD. Ob ein Zugang gebaut wird, liegt bei Philip. Bis dahin bleiben NVO und AAPL bei „keine belegte Quelle“, sobald die Quellenwahl gilt.

Währung:

- `#474` ist die Voraussetzung für jede TAM-Umrechnung. Den Währungsteil von `#505` baut dieser Entwurf nicht neu. Philip entscheidet, ob er zurückkommt. Der gemeinte Kurs wäre danach der des Basisjahrs, nicht der Spot.

Die benannten Parameter aus Abschnitt 6.7a sind die Startwerte mit Prüfweg. Sie sind keine stillen Magic Numbers. Ein anderer Wert wäre eine Änderung dieser Tabelle, keine Score-Änderung, solange Abschnitt 5 gilt.

Fenster über 7 Jahre bleiben sichtbar und werden nicht abgeschnitten, solange der Report keine Zwischenwerte nennt.

## 12. Lesebefund PR #522

Geprüft am 02.12.2026 gegen `origin/main` `679d069758a7037f236b1aa678b8944f1eb50f6d`. Nichts daraus ist gebaut oder gemergt.

Head von `#522`: `e07cc16932eb30c167688c33433c138b546912cf` (2026-11-25 16:46 UTC, „fix(s9): Ablehnung ohne Großschreibung, TAM-Kachel ohne rohe 5 %“). Branch `cursor/s9-branchen-quelle-7dbe`. Draft, nicht gemergt. Der auf GitHub gespeicherte Base-SHA ist `5b476265ba9d71729a4e69a3f1385157b8e45ecb`. Der Merge-Base mit dem heutigen main ist `65ba08dd5ea9faa00a6f8fdc8cc5277ba95c7e46`.

`Section7.tsx` und `server/routes.ts` haben auf `679d0697` denselben Blob wie auf `65ba08dd` (`9ed42721` und `99804be0`). `git merge-tree --write-tree origin/main origin/cursor/s9-branchen-quelle-7dbe` endet mit Exit 0 und ohne Conflict. Ein Merge auf den heutigen main wäre an diesen Dateien konfliktfrei. Der PR selbst ist nicht auf `679d0697` retargetet.

Die Zeile auf main:

```40:40:client/src/components/sections/Section7.tsx
  const sectorGrowth = data.tamAnalysis?.tamCAGR ?? 5;
```

Der Diff gegen main nimmt genau diese Zeile weg (`@@ -35,9 +35,23`). Auf dem Head steht an ihrer Stelle der Aufruf `resolveSectorGrowthDisplay` (`Section7.tsx:44-51` des Heads). Die Funktion liegt in den Zeilen 933–970. Fehlt `tamCAGR`, wird daraus kein 5. Die Kette ist: vorhandener, nicht abgelehnter `tamCAGR`, sonst Peer-Median ab fünf Raten, sonst Peer-Spanne bei drei oder vier Raten, sonst eine KI-Zahl nur nach Klick, sonst n/a mit Grund. Der Branchenbalken setzt `value={sectorNumber}` (`:345`). `sectorNumber` ist bei Spanne und n/a null, der Balken zeigt n/a.

Das ist nicht nur das Entfernen der 5. Zusätzlich lehnt `sectorGrowthRejection` (`:917-930`) `quality === "unreliable"`, das Label „Global Market“ und die Quelle „IMF / World Bank GDP Growth Estimate“ bei CAGR 5 ab. Die Kachel „Branchen-CAGR“ nutzt dieselbe Ablehnung (`:390`). Für AAPL und NVO ist `quality` im Segmentpfad `unreliable` und `tamCAGR` null. `#522` würde dann nicht bei n/a stehen bleiben, sondern die Peer-Raten prüfen.

`#316` (`2911cfcf`) ist ein Vorfahr des Branches, sein Tree ist es nicht. `#520` hat den Server-Zweig wieder entfernt. `#522` ändert `server/sector-data.ts` nicht. Der else-Zweig „Global Market“, 5 %, 5.000 bleibt auf dem Head und auf main (`sector-data.ts:525-526`). Die Dateien von `#316` (`script/test-section7-sector-bar.ts`, `script/test-tam-no-sector.ts`, der `unclassified`-Zweig) kommen nicht zurück. Die Client-Ablehnung von Global Market und der IMF-Pauschale ist eine neue Anzeigeregel, kein Restore von `#316`. Der PR-Text sagt dasselbe: kein Code aus `#316`.

Neben dem `?? 5` setzt die Kennzahlenzeile auf dem Head `sectorNumber ?? 0` (`Section7.tsx:74`). Die sichtbare Premium-Zelle wird bei fehlender Branche ein Strich (`:318-323`), der Balken wird n/a. Die 5 kommt nicht zurück.

## Offene Option (Entscheidung Philip)

Nicht beschlossen. Die Regeln in Abschnitt 6 bleiben, bis Philip diese Option annimmt.

Der Stochastik-Professor schlägt eine Untergrenze der Historie vor: `n_min = ceil((1,17 / ε)^2)` mit `ε = 0,5`. Das ist `ceil((2,34)^2) = ceil(5,4756) = 6` Jahre. Darunter gilt nicht der z-Score, sondern die Log-Abstandsregel `|ln(x / median)| > τ`. `τ` ist das P95 der paarweisen Log-Abweichungen gleicher Definition.

Hinweis aus der Analyse, ebenfalls nicht beschlossen: `τ` pro Sektor kalibrieren und nur bei zu wenigen Paaren auf den Pool zurückfallen, mit Label. Bei `n_min = 6` greift z in der Praxis selten, weil die drei Raten für einen z-Score und die fünf Jahre für ein Fenster ohne „unsicher“ darunter liegen.

Die τ-Kalibrierung in dieser Option läuft leave-one-out pro Ticker und Segment. Die erwartete Fehlalarmquote `α = 1 − TAU_QUANTILE` wird offen ausgewiesen, in der Form „erwartet ≈ x, beobachtet y“. Bei einem P95 ist `TAU_QUANTILE = 0,95` und `α = 0,05`. Alternativ gibt es einen empirischen p-Wert mit Benjamini-Hochberg und dem benannten Parameter `TAM_OUTLIER_FDR`. Der Wert dieses Parameters ist nicht gesetzt. Nichts davon ersetzt Abschnitt 6.5.

## 13. Soll-Ist zum Nachtrag

Status der Datei bleibt `Offen_`. Sie wird nicht auf `fertig_` gesetzt.

| | |
| --- | --- |
| main | `cf3f12a942643ec7a7982db31c86cb6eedabf07b` (2026-12-02 22:38 +0100, `#532`) |
| vorheriger Head von #537 | `0bd3889324edfa75fb00878a1c8eb49a674690f4` |
| Branch lag hinter main | ein Commit, `#532`. Merge ohne Konflikt. Kein Force-Push. |
| Dateien von `#532` | Podcast und risikoadjustierter Zielkurs. Diese Spec und `Section7.tsx:40` nicht. |
| Ist der Zeile 40 | `const sectorGrowth = data.tamAnalysis?.tamCAGR ?? 5` steht auf dem neuen main weiter. |
| Soll dieses Nachtrags | Reihenfolge Veraltung, dann n, dann MAE oder Median, dann MAD. MAD = 0 ohne Flag, mit Status „Quellen nicht unabhängig“. MAE nur bei gleicher Preisbasis, gleichem Horizont und gleicher Geografie. z ab drei Jahresraten, Teiler n − 1, unter fünf Jahren „unsicher“. Kalendermonate, genau 12 und genau 36 zählen noch. Die Option in „Offene Option“ ist nicht beschlossen. |

## 14. Nachtrag 03.12.2026, 08:39 Europe/Madrid: #543 schließt diese Datei nicht

Status bleibt `Offen_`. Der Dateiname bleibt `docs/proposals/Offen_SEGMENT_TAM_SOURCE_SELECTION.md`. Dieser Abschnitt hängt an. Die Abschnitte 1 bis 13 bleiben stehen.

main ist [`f49386860e9d9b0d5c6e2bdcfd118ee462ed310f`](https://github.com/1719842374/Aktienanalyst/commit/f49386860e9d9b0d5c6e2bdcfd118ee462ed310f) (#543, Parent `fe941832`). Der Squash setzt die Produktliste aus Geschäftsberichten vor die FMP-Produktzeilen (`chooseProductSegments` in `server/curated-product-segments.ts`). Das ist die Umsatzliste für Sektion 2 und den Management-Score. Die TAM-Quellenwahl, das Zeitfenster und die Log-CAGR aus den Abschnitten 1 bis 12 sind damit nicht gebaut.

`client/src/components/sections/Section7.tsx:40` lautet auf diesem SHA weiter `const sectorGrowth = data.tamAnalysis?.tamCAGR ?? 5`. Die Umsetzung dieser Spec nennt der Stabschef nur im Draft [#540](https://github.com/1719842374/Aktienanalyst/pull/540) („fix(tam): Platzhalter Global Market 5 % ist null mit Grund“). #540 ist am 03.12.2026 offen und Draft. Der Soll-Ist der Filing-Produktliste steht am Ende von `WORK_IMPLEMENTIERUNG_OFFEN.md`. Die Ampel dafür ist 🟡, weil der Prod-Smoke auf `f4938686` fehlt.
