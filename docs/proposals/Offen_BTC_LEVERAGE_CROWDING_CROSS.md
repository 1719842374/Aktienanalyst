# Offen — BTC: Hysterese, Hebel-Formeln, First-Passage

Stand: 2026-12-02. Ist-SHA `origin/main` `981c9d0ad0c3475e868ba4c68e88b0c6b5bf6b0a`. Seit `679d0697` liegen #532, #537, #541 und #542 auf main. Die BTC-4/4-Zeilen sind davon nicht berührt.

Diese Datei ist die einzige bindende Spec.

Nur Vorschlag. Kein Trading-System, keine Score-, Rating-, Entry- oder Kursziel-Änderung, kein Push nach `main`. 15 % und 30 % sind keine Schwellen in diesem Vorschlag. Den Zyklusvergleich 2022/2026 rechnet diese Spec, weil Philip ihn hier verlangt. Die Quellenprüfung (Hashrate, STH/LTH, Hyperliquid, OTC, Liquidationskarte) bleibt bei Infra.

## Soll-Ist

| Soll | Ist auf `679d069` |
|---|---|
| Hysterese mit benanntem MAD-Sigma, Default aus `c441f5c7` | Modul `client/src/lib/taCrossConfirmation.ts` ist auf `origin/main` nicht vorhanden (`git cat-file -e` schlägt fehl). Der Commit bleibt Ancestor. `WORK_IMPLEMENTIERUNG_OFFEN.md:13` und `:38`: #506 `c441f5c7` ist mit Revert #520 aus dem Baum. |
| First-Passage-Wahrscheinlichkeit, nur Anzeige, kurze Historie | Keine Passage-Funktion, kein Kaplan–Meier, kein Episoden-Bootstrap im Baum. |
| Bestehende BTC-SMA weiterverwenden | `client/src/lib/btcTaWindow.ts:96–105` `smaAt`: Mittel der letzten `period` Schlüsse inklusive Index, `null` bei Lücke oder zu kurzer Reihe. Kalendertage, nicht 252 Börsentage (`btcTaWindow.ts:4–6`). |
| Roh-Cross der Chart-Marken unangetastet | `shared/btc-signals.ts:34–40` markiert den rohen Vorzeichenwechsel MA50/MA200. Dieser Vorschlag ändert die Funktion nicht. Die Anzeige-Hysterese ist eine zweite, eingefrorene Schicht. |

## Hysterese-Default

Quelle, nicht der heutige Baum: Commit `c441f5c76919c3b27566ad841033d187d9ea6af3` (#506), Datei `client/src/lib/taCrossConfirmation.ts`.

| Konstante | Wert | Zeile |
|---|---|---|
| `HYSTERESIS_BARS` | 3 | 7 |
| `VOL_THRESHOLD_K` | 0 | 8 |
| `SIGMA_WINDOW` | 250 | 9 |
| `SIGMA_LAG` | 20 | 10 |
| `MAD_SCALE` | 1.4826 | 11 |
| `CONFIRM_WINDOW_BARS` | 10 | im selben Modul; Summe mit den 3 Bars ist `CROSS_POSITIVE_LAG_BARS` = 13, Zeile 26 |

Der angewendete Schwellwert ist 0. `k = 0` aus `c441f5c7` ist der bindende Default. `MAD_SCALE` skaliert die Streuung nur, wenn `k` später ungleich 0 gesetzt wird. Der Test im selben Commit sperrt das: `script/test-technical-confirmation.ts:151` „Live-k ist 0“. Kommentar im Modul: die Vola-Schwelle bleibt aus, bis Philip eine Zahl nennt. Dieser Vorschlag erfindet kein `k`.

Nur für den Fall, dass Philip später `k ≠ 0` freigibt, ist ein Boden notiert, nicht aktiv:

\[
\hat\sigma_t = \max\left(\sigma^{\mathrm{MAD}}_t,\ q_{0{,}10}\right)
\]

\(q_{0{,}10}\) ist das prior-only 10. Perzentil der eigenen \(\sigma^{\mathrm{MAD}}\)-Reihe, Rang \(\lceil 0{,}10 \cdot n \rceil\) der Werte strikt vor \(t\), fest vorab und nicht an eine Trefferquote angepasst. Solange `k = 0` gilt, bleibt \(\theta_t = 0\). Der Boden ändert den Schwellwert nicht. Ob `k ≠ 0` (ein 1σ-Band) jemals gilt, ist eine offene Frage an Philip. Bis zu seiner Antwort gilt `k = 0`.

Spread und Sigma, wortgleich zur Implementierung (`:125–130`, `:142–157`, `:290–292`):

\[
s_t = \ln(\mathrm{SMA50}_t / \mathrm{SMA200}_t)
\]

\[
\Delta_u = s_u - s_{u-20}
\]

\[
\sigma^{\mathrm{MAD}}_t = 1{,}4826 \cdot \mathrm{median}_u |\Delta_u - \mathrm{median}(\Delta)|
\]

für \(u = t-249,\ldots,t\). Fehlende Spreads werden ausgelassen. Kein Delta → \(\sigma^{\mathrm{MAD}} = \mathrm{null}\), nicht 0.

\[
\theta_t = \begin{cases} 0 & \text{wenn } k = 0 \\ k \cdot \sigma^{\mathrm{MAD}}_t & \text{wenn } k \neq 0 \text{ und } \sigma^{\mathrm{MAD}}_t \text{ endlich} \end{cases}
\]

Bei \(k \neq 0\) und fehlendem Sigma wird der Tag übersprungen (`:290`). Ein fehlendes Sigma ist nicht „unter der Schwelle“. Die Gleichung gilt mit \(\sigma^{\mathrm{MAD}}\), solange der Boden nicht freigegeben ist. Tritt Philip `k ≠ 0` frei, ersetzt \(\hat\sigma_t\) das \(\sigma^{\mathrm{MAD}}_t\) in der zweiten Zeile.

Golden-Commit an Tag \(t\): die drei Spreads \(s_t, s_{t-1}, s_{t-2}\) sind je strikt größer als \(\theta\), und das zuletzt committete Regime ist nicht schon Golden. Death ist die Spiegelung (strikt kleiner als \(-\theta\)). `detectedIndex` ist \(t\), der dritte Bar. `index` ist \(t-2\), der erste der drei Bars (`:288`).

Für BTC sind die drei Bars drei aufeinanderfolgende UTC-Tageskerzen. Der Commit spricht von Handelstagen, weil er für Aktien geschrieben ist. BTC handelt kalendertäglich (`btcTaWindow.ts:4–6`). Eine Lücke setzt den Spread auf null und bricht die Dreierfolge. SMA kommt aus `smaAt`, nicht aus einem zweiten Mittel.

Die Größe \((SMA50 - SMA200) / (\sigma_{20} P)\) wird daneben als Skala ausgewiesen. Sie ist nicht das Band. Das Band bleibt \(\theta_t\) aus dem Commit, damit nicht zwei Sigmas (Rendite-σ20 und MAD der Spread-Änderung) gleichzeitig eine Schwelle definieren. Die Fixture benutzt \(s_t = \ln(\mathrm{SMA50}/\mathrm{SMA200})\), nicht einen Abstand relativ zum Preis.

Preisbasis jeder Schicht: Tagesschluss. Für die bestehende BTC-Reihe ist der Schluss der Tagespunkt der Spot-Pipeline. Kein Intraday-Cross.

### Status

Nur die Geometrie (3 Bars, Freeze nach 10 Bars, Gegenregime) kommt aus dem Commit. Die dortigen vier Preiskriterien (Kursseite, MACD, Relative Stärke, Volumen, 3 von 4) gelten für diese BTC-Schicht nicht. Bestätigung ist die nicht preisbasierte Familie unten. Score, Fazit und die rohe Bedingung MA50 > MA200 bleiben, wie der Commit-Text es für die Aktien-Ampel schon festgehalten hat.

Auswertung der Bestätigung am Freeze-Index \(\min(\mathrm{asOf},\ \mathrm{index}+10)\), mit `CONFIRM_WINDOW_BARS` = 10. Die Farbe friert dort ein. Das ist der Lookahead-Schutz des Freezes und die Korrektur des #506-Fehlers, bei dem ein späterer Gegen-Cross bestätigte Kreuze grau gefärbt hat.

| Status | Bedingung am Freeze bzw. davor |
|---|---|
| `UNAVAILABLE` | SMA50, SMA200 oder Spread null. Kein Ersatz durch false. |
| `PARTIAL` | Spread hat die Null (bei \(k=0\)) passiert, die drei Bars sind noch nicht voll. |
| `UNCONFIRMED` | Dreierfolge steht, die nicht preisbasierte Familie ist null oder widerspricht nicht aktiv, Freeze noch nicht bestätigt. |
| `LEVERAGE_CONFIRMED` | Am Freeze: OI-Zustand in Regime-Richtung und Crowding nicht über dem expandierenden Q90. Beide vorhanden. Das ist ein neuer, hebel-spezifischer Status, nicht der Code-Status `confirmed` aus `c441f5c7`. |
| `CONFLICTED` | Am Freeze mindestens ein nicht-nulles Gegensignal: Crowding über Q90, OI-Zustand gegen das Regime, oder Fragilitäts-Divergenz. |
| `false_signal` | Gegen-Cross vor dem Freeze, also `detectedIndex` des Gegners ≤ `index + 10`. Anzeige grau. |
| `SUPERSEDED` | Gegen-Cross nach dem Freeze, also `detectedIndex` des Gegners > `index + 10`. Die Episode ist nicht mehr das aktive Regime. Die Farbe bleibt Grün bei Golden und Rot bei Death. Es gibt keine Umfärbung. `SUPERSEDED` färbt ein Cross nie grau. |

Angezeigt werden nur Episoden, deren Status nicht `LEVERAGE_CONFIRMED` ist. `LEVERAGE_CONFIRMED` wird berechnet, damit die Anzeige es ausfiltern kann. Dieser Satz filtert nur `LEVERAGE_CONFIRMED`. Die Cross-Ampel fällt nicht darunter.

Die Ampel ist eine eigene Anzeige. Grün heißt 4/4 bestätigt und Golden Cross. Rot heißt 4/4 bestätigt und Death Cross. Gelb heißt nicht bestätigt. Aus heißt `UNAVAILABLE`. Ob die Ampel im Banner oder auf der Karte steht, bleibt offen.

| Status | Ampel | Festlegung |
|---|---|---|
| `LEVERAGE_CONFIRMED` | keine Ampelfarbe, der Filter oben gilt nur hier | Philip-Entscheidung offen |
| 4/4 Golden | Grün | Philip-Entscheidung offen |
| 4/4 Death | Rot | Philip-Entscheidung offen |
| Fenster läuft, 4/4 noch nicht | Gelb | Philip-Entscheidung offen |
| `UNAVAILABLE` | aus | Philip-Entscheidung offen |
| `SUPERSEDED` | Das Freeze-Feld behält die Farbe vor dem Gegen-Cross. Die aktive Ampel folgt dem neuen Cross. | Philip-Entscheidung offen |
| `PARTIAL`, später bestätigt | Gelb, bis 4/4 Grün oder Rot setzt | Vorschlag, offen für Philip |
| `PARTIAL` abgebrochen | Gelb | Vorschlag, offen für Philip |
| `false_signal` | Gelb, nicht Grau | Vorschlag, offen für Philip |
| Fenster abgelaufen ohne 4/4 | Gelb mit dem Hinweis „nicht bestätigt“, nicht `false_signal` | Vorschlag, offen für Philip |

`false_signal` erscheint in der Hysterese-Schicht weiter grau, solange Philip die Ampel-Zeile nicht annimmt. Ein nach dem Freeze als `SUPERSEDED` markiertes Cross behält die eingefrorene Farbe im Freeze-Feld.

HOLD: Philips Antwort steht aus (wo bestätigte Kreuze grün erscheinen).

Ist auf `origin/main` `679d069758a7037f236b1aa678b8944f1eb50f6d`: `client/src/components/sections/CrossStatusBanner.tsx` und `client/src/lib/taCrossConfirmation.ts` fehlen (`git cat-file -e` schlägt fehl). Das grüne bzw. rote Element ohne Bestätigungslogik ist das rohe MA-Banner `client/src/pages/BTCDashboard.tsx:1514–1530` (Golden emerald ab `:1521`, Death rot). `c441f5c7` (#506, Commit `c441f5c76919c3b27566ad841033d187d9ea6af3`) ist Ancestor von main, die Datei ist nicht im Baum: Revert #520, Squash `65ba08dd5ea9faa00a6f8fdc8cc5277ba95c7e46`. Das ist eine Abhängigkeit und eine mögliche Regression. Nichts davon wird hier wiederhergestellt. Karte 11b und eine Verlinkung von einer Karte zu einem Banner sind offene Designfragen und nicht entschieden.

Gegen das Regime, Golden: OI-Zustand `SHORT_BUILD` oder `LONG_LIQUIDATION`, Crowding über Q90, oder Retail-z positiv bei institutionellem z negativ (Spanne der robusten z größer als 1). Death ist die Vorzeichen-Spiegelung derselben Regel, eine Funktion von `side ∈ {+1,−1}`, kein zweites handgeschriebenes Regelwerk.

## Hebel-Formeln

Alles auf dem Tagesabschluss, fehlende Eingabe = null.

Perp und CME bleiben getrennte Familien. Summen über beide heißen `TOTAL` und gehen nicht in den Crowding-Index.

\[
L^{\mathrm{mcap}}_t = \mathrm{OI}^{\mathrm{perp}}_{\mathrm{USD},t} / (P_t \cdot \mathrm{Supply}_t)
\]

\[
L^{\mathrm{cme}}_t = \mathrm{OI}^{\mathrm{cme}}_{\mathrm{USD},t} / (P_t \cdot \mathrm{Supply}_t)
\]

Ist USD-OI nur das Produkt aus Coin-OI und Preis, bewegt ein reiner Preisanstieg \(L^{\mathrm{mcap}}\) nicht die Coin-Menge. Die Zustände unten benutzen ausschließlich \(\Delta \mathrm{OI}_{\mathrm{coin}}\).

Funding, einfach annualisiert, letztes 8h-Print des UTC-Tages, oder null wenn an dem Tag kein Print liegt:

\[
f^{\mathrm{ann}}_t = f_{8h,t} \cdot 3 \cdot 365
\]

CME-Basis, Front-Future gegen denselben Tagesschluss, annualisiert mit der bekannten Restlaufzeit. Perp hat keine Basis.

Vier OI-Zustände aus dem Vorzeichenpaar \((\Delta P,\ \Delta \mathrm{OI}_{\mathrm{coin}})\), Perp und CME je eigene Serie:

| \(\Delta P\) | \(\Delta \mathrm{OI}_{\mathrm{coin}}\) | Zustand |
|---|---|---|
| > 0 | > 0 | `LONG_BUILD` |
| > 0 | < 0 | `SHORT_COVER` |
| < 0 | > 0 | `SHORT_BUILD` |
| < 0 | < 0 | `LONG_LIQUIDATION` |
| 0 oder einer der beiden Deltas null | | `UNCHANGED` bzw. `UNAVAILABLE` |

Bei \(k = 0\) gibt es keine zusätzliche Totzone. Ein exaktes Delta von 0 ist `UNCHANGED`.

Retail-z: Mittel der beiden prior-only robusten z von \(f^{\mathrm{ann}}\) und vom Long/Short-Account-Ratio. Eines von beiden null → Retail-z null.

Institutionell-z: Mittel aus robuster z der CME-Basis, der Coin-OI-Impuls der CME und der ETF-Flow-Reihe, mindestens zwei der drei vorhanden, sonst null. Ein Preis-Momentum als Flow-Ersatz ist in dieser Schicht verboten.

Crowding-Index, nur Perp: Mittel der vorhandenen robusten z von Coin-OI-Impuls (OI gegen den Median der vorigen 30 Tage), \(f^{\mathrm{ann}}\) und Long/Short-Account-Ratio. Mindestens zwei vorhanden, sonst null. \(L^{\mathrm{mcap}}\) steht daneben und ist nicht Bestandteil des Index, weil es mechanisch mit dem Preis skaliert, wenn USD-OI mark-to-market ist.

Robustes z, Skala strikt vor \(t\), Konstante dieselbe wie `MAD_SCALE`:

\[
z_t = \frac{x_t - \mathrm{median}(x_{1:t-1})}{1{,}4826 \cdot \mathrm{MAD}(x_{1:t-1})}
\]

MAD = 0 oder weniger als `SIGMA_WINDOW` = 250 vorige Punkte → z = null, nicht unendlich und nicht 0.

Q90 des Crowding-Index: expandierend, nur Werte strikt vor \(t\), Rang \(\lceil 0{,}90 \cdot n \rceil\) der sortierten Stichprobe (1-basiert, keine Interpolation). \(n < 250\) → Q90 = null. `CrowdingHigh` ist dann null, nicht false.

## First-Passage

Zielgröße, keine Eingabe und kein Gate. Tag 0 einer Episode ist `detectedIndex` (der Schluss, an dem die drei Bars feststehen). Die zwei Bars davor gehören zur Signalkonstruktion und zählen nicht als Verlauf danach.

Laufendes Hoch der Tagesschlüsse und Drawdown:

\[
M_k = \max\{P_{\tau}, P_{\tau+1}, \ldots, P_{\tau+k}\}, \qquad D_k = P_{\tau+k}/M_k - 1
\]

First-Passage an die Barriere \(b < 0\):

\[
h = \min\{k \ge 1 : D_k \le b\}
\]

\(h = \infty\), wenn der Pfad die Barriere im beobachteten Stück nicht trifft. Die Wahrscheinlichkeit innerhalb des Horizonts \(H\) ist

\[
p(b,H) = \mathrm{P}(h \le H \mid \text{Episode})
\]

\(b\) und \(H\) sind Argumente der Studie. Sie werden nicht aus einer Trefferquote gewählt und nicht in eine Ampel oder einen Score geschrieben. Philips geschätzte 15 % und >30 % bleiben beim Infra-Fallvergleich; dieser Schätzer sucht sie nicht.

Zensierung nur administrativ: \(L_i\) ist die Zahl der Tagesschlüsse nach Tag 0 bis zum letzten vorhandenen Schluss. Ein Gegen-Cross zensiert nicht. Wer am Gegen-Cross abbricht, schneidet genau die Pfade ab, die die Barriere oft schon berührt haben, und drückt \(p\) nach unten. Das wäre Lookahead über ein späteres Ereignis in die Zensurregel.

Kaplan–Meier auf den Episoden. \(c_i = h_i\), wenn der Treffer vor dem Probenende liegt, sonst \(c_i = L_i\). \(\delta_i = 1\) nur beim Treffer.

\[
\hat S(H) = \prod_{k \le H}\left(1 - \frac{d_k}{n_k}\right), \qquad \hat p(b,H) = 1 - \hat S(H)
\]

\(n_k\): Episoden mit \(c_i \ge k\). \(d_k\): Treffer genau bei \(k\). Eine Episode, die vor \(H\) endet, ohne getroffen zu haben, ist zensiert. Sie ist kein Nicht-Treffer.

Anzeige: \(\hat p\) und das Band nur, wenn die Risikomenge \(n_H \ge 8\). Darunter steht im Feld der Text `n_H = x < 8, keine Schätzung`, mit `x` gleich der gezählten Risikomenge. Das Feld bleibt nicht leer, und es wird keine Zahl als Schätzung eingesetzt. Acht ist `DISPLAY_MIN_RISK_SET` im Studien-Skript, keine Kursschwelle. Bei acht Episoden verschiebt ein einzelner Treffer \(\hat p\) um 0,125; das Band ist die Aussage, der Punkt nicht. Release 1 benennt das offen als Anzeige ohne Schätzung, solange die Zahl unter 8 bleibt.

Bedingte Passage: dieselbe KM-Rechnung getrennt für Episoden mit `CrowdingHigh` = true am `detectedIndex` und für Episoden mit `CrowdingHigh` = false. Null im Crowding fällt aus beiden Mengen. Keine Renormierung auf „nicht hoch“.

Episoden überlappen nicht. Die nächste Episode derselben Seite beginnt erst nach \(H\) Tagen. Zwei Commits innerhalb von \(H\) sind eine Episode, es zählt der erste `detectedIndex`.

Volatilitätsnormierte Tiefe, nur als begleitende Beschreibung des realisierten Pfads, nicht als zweite Barriere:

\[
D^\star_k = D_k / (\sigma_t \sqrt{k})
\]

Eine Definition. \(\sigma_t\) ist die Stichproben-Standardabweichung (Teiler \(n-1\)) der täglichen Log-Renditen über `SIGMA_NORM_WINDOW`, Default 365. Das Fenster endet bei \(t-1\). Die Rendite des Tages \(t\) liegt nicht darin. `SIGMA_NORM_WINDOW` ist der benannte Parameter, 365 ist der Default, keine zweite Schwelle. \(\sigma_{30}\) und \(\sigma_{90}\) sind die Sensitivität daneben, dieselbe Definition, anderes Fenster.

Die alte Stelle hier meinte \(\sigma_{30,\tau}\) aus 30 Log-Renditen, die an Tag 0 enden, also inklusive der Rendite des Hochs. Das Chart zeigt dieselbe Schätzerfamilie: `client/src/lib/btcAnalysis.ts:346–359` (`calcHistoricalVol`, Teiler \(n-1\)) und die drei Fenster in `client/src/pages/BTCDashboard.tsx:599–601`. Aufgerufen in `btcAnalysis.ts:820–822`. Abweichung, festgehalten: das Chart nimmt die letzten \(N+1\) Schlüsse der Reihe und damit die Rendite des letzten Tages mit. Die Norm hier lässt den Tag \(t\) aus. Der Monte-Carlo-Primärwert des Charts ist 90 Tage (`btcAnalysis.ts:824`), nicht 365. „365 Tage vor dem Hoch“ ist dieser Default mit \(t\) gleich dem Hochdatum.

### Kurze Historie

Tagesdaten ab etwa 2020 liefern viele Tage und wenige nicht überlappende Cross-Episoden. \(n_{\mathrm{Tage}}\) ist nicht \(n_H\). Ein expandierendes Perzentil behält die frühen Episoden in der Skala. Ein rollierendes 250-Tage-Fenster ist die Sensitivität S1 und wird nicht benutzt, um \(b\) oder \(H\) zu wählen. Die primäre Skala von z und Q90 bleibt expandierend mit Mindestlänge 250.

Konfidenzband: Perzentil-Bootstrap der Episoden, \(B = 2000\), Seed `20261202`, Quantile 0,025 und 0,975 von \(\hat p^\star\). Ziehen mit Zurücklegen aus den Episoden, die einen Tag 0 haben, dann KM neu. Blocklänge 2 Episoden (zirkulär) ist Sensitivität S2 für benachbarte Regime, nicht die Anzeige. Liegt \(n_H\) unter 8, wird kein Band gezeichnet.

Multiple Testing: eine primäre Zelle (eine Seite, ein Paar \((b,H)\), eine Crowding-Bedingung gegen ihr Komplement). Die Kurve über ein Gitter von \(b\) und \(H\) ist Beschreibung. \(K\), die Zahl der im Skript ausgeführten Sensitivitäten, steht als Konstante im Skriptkopf. Eine spätere bestätigende Lesart aller \(K\) Zellen benutzt Holm auf dieser festen \(K\). Der erste Release liest \(\hat p\) nicht in einen Score.

Jede Regel hat die gespiegelte Death-Fassung über `side`. Ein Test, der nur Golden prüft, ist unvollständig.

## Testplan

Rein synthetisch, `npx tsx script/…`, Hilfsfunktion `check` wie in `script/test-btc-chart-signals.ts`. Kein Netz, keine festen Kurse aus 2022 oder 2026, keine 0,15 und keine 0,30 im Produktionspfad. Die Fixture-Barriere im Passage-Test ist ein Testargument.

`script/test-btc-hysteresis-default.ts`, `script/test-btc-first-passage.ts` und `script/test-btc-crowding-scale.ts` sind noch nicht geliefert (offen). Der CI-Pflichtaufruf ist `.github/workflows/btc-hysteresis-k-comparison.yml`: `python3 script/btc-hysteresis-k-comparison.py --fixtures-only`, offline. Die Ausgabe muss `FIXTURES ok` und `PINNED ok` enthalten. `PINNED` prüft dort eine synthetische Reihe, ohne Archiv. Der volle Lauf mit Binance, USD-M, blockchain.info und Funding ist nightly oder `workflow_dispatch`, nicht der Pflicht-Check. Geprüft wird im Pflichtteil: MAD = 0 ergibt `None`, die Anzeige ist `kein Wert`, und der Tag mit \(k \ne 0\) committet nicht. Gegen-Cross bei Freeze+1 und bei Freeze+40 wird `SUPERSEDED`, die Freeze-Farbe bleibt Grün. Gegen-Cross vor dem Freeze wird `false_signal` und Grau. 4/4 an Bar 89 ist bestätigt, an Bar 90 und 91 nicht (Gelb). \(\sigma\) an \(t\) ändert sich nicht, wenn der Schluss an \(t\) geändert wird. Die Anzeigeregel `n_H < 8` ergibt den Text `n_H = x < 8, keine Schätzung`. Die Zählung von \(n_H\) auf der BTC-Reihe ist Test offen. Die alten Festwerte 1.41, 1.373 und 0.90 werden nicht als Assert geprüft.

`script/test-btc-hysteresis-default.ts`

- `MAD_SCALE === 1.4826`, `VOL_THRESHOLD_K === 0`, `HYSTERESIS_BARS === 3`, `SIGMA_WINDOW === 250`, `SIGMA_LAG === 20`.
- Handgerechnetes \(\sigma^{\mathrm{MAD}}\) auf einer kurzen Spread-Reihe, inklusive ausgelassener nulls.
- Bei \(k = 0\) committet eine Dreierfolge mit Spread knapp über 0, eine Folge mit einem Rücksetzer unter 0 committet nicht.
- Bei einem Test-\(k > 0\) liegt die Schwelle auf \(k \cdot \sigma^{\mathrm{MAD}}\). MAD = 0 ergibt `None`. Die Anzeige dazu ist `kein Wert`. Der Tag wird übersprungen.
- Lookahead: Ändern des Bars \(t+1\) lässt Event, Sigma und die eingefrorene Farbe an \(t\) unverändert. Der Kriterienschnappschuss am `index+10` bleibt, wenn spätere Bars sich ändern.
- Gegen-Cross mit `detectedIndex` ≤ `index+10` ergibt `false_signal` und die Farbmarke grau.
- Gegen-Cross mit `detectedIndex` > `index+10` ergibt `SUPERSEDED`. Die Farbmarke bleibt die Freeze-Farbe und wird nicht grau.
- Eine Lücke in den UTC-Daten macht den Spread null und verhindert den Commit.
- Death auf der negierten Spread-Reihe ist das Spiegelbild von Golden.
- Die Fixture setzt \(s_t = \ln(\mathrm{SMA50}/\mathrm{SMA200})\). Sie setzt nicht \((SMA50-SMA200)/P\) und nicht \((SMA50-SMA200)/(\sigma P)\).

`script/test-btc-first-passage.ts`

- Pfad, der die Fixture-Barriere an einem bekannten \(k\) trifft: \(h\) ist dieser Tag, \(\hat p(b,H) = 1\) für \(H \ge h\) bei einer Episode mit \(L \ge H\).
- Pfad, der die Barriere nie trifft und \(L \ge H\) hat: Beitrag 0, nicht null.
- Pfad mit \(L < H\) ohne Treffer: zensiert, kein Nicht-Treffer. KM auf einer Mischung aus Treffer, Überleben und Zensur stimmt mit der Handrechnung überein.
- Zwei Commits im Abstand \(H/2\) sind eine Episode.
- Zuerst die nicht überlappenden Episoden je Seite auf der eingecheckten Tagesreihe zählen, ohne Live-Abruf. \(n_H < 8\): der Feldtext ist genau `n_H = x < 8, keine Schätzung`. \(n_H = 8\): Punkt und Band vorhanden.
- Bootstrap mit festem Seed und \(B = 200\) auf einer festen Episode-Liste ist bytegleich bei zweimaligem Lauf.
- \(\sigma_{30}\) am Tag 0 ändert sich nicht, wenn Schlüsse nach Tag 0 geändert werden. \(D^\star\) benutzt dieses \(\sigma\).
- Ein Gegen-Cross mitten im Fenster zensiert \(h\) nicht.

`script/test-btc-crowding-scale.ts`

- z an \(t\) benutzt nur \(x_1,\ldots,x_{t-1}\). Anhängen eines Extrems lässt alle früheren z gleich.
- Weniger als 250 Vorwerte oder MAD 0 → null.
- Q90-Rang \(\lceil 0{,}90 n \rceil\). Der aktuelle Punkt liegt nicht in seiner eigenen Schwelle.
- Perp- und CME-OI werden nicht addiert. Ein USD-OI, das nur wegen des Preises steigt, ändert den Coin-OI-Zustand nicht.
- Fehlende Funding-, OI- oder Crowding-Felder bleiben null und werden nicht zu false oder 0.
- Invertieren von Funding-Vorzeichen, Long/Short (Kehrwert) und der Preisänderungen spiegelt `LEVERAGE_CONFIRMED` und `CONFLICTED`.

Akzeptanz, bevor irgendetwas davon eine Anzeige verlässt: die drei Skripte exit 0, und kein Aufruf schreibt ein Score-Feld, ein Gate oder `bullConditions`.

Seitwärts-Fixture, damit Philip die Kosten von `k = 0` sieht, bevor er über `k` entscheidet. \(s_t = +0{,}001\), wenn \(t \bmod 6 < 3\), sonst \(s_t = -0{,}001\). Das liegt in \([-0{,}2\,\%,\ +0{,}2\,\%]\). `HYSTERESIS_BARS` = 3, Freeze nach 10 Bars. Die nicht preisbasierte Familie ist null, deshalb wird nichts `LEVERAGE_CONFIRMED`. Gezählt wird jeder Eintritt in `PARTIAL`, `LEVERAGE_CONFIRMED`, `false_signal` oder `SUPERSEDED`. `PARTIAL` beginnt erst nach dem ersten Commit, einmal je unvollständiger Gegenseite. Die festen Zahlen:

| Bars | k | PARTIAL | LEVERAGE_CONFIRMED | false_signal | SUPERSEDED | Summe |
|---|---:|---:|---:|---:|---:|---:|
| 90 | 0 | 29 | 0 | 29 | 0 | 58 |
| 365 | 0 | 121 | 0 | 120 | 0 | 241 |
| 90 | 1 | 0 | 0 | 0 | 0 | 0 |
| 365 | 1 | 0 | 0 | 0 | 0 | 0 |

`k = 1` benutzt den \(\hat\sigma\)-Boden (prior-only 10. Perzentil) und ist nur der Vergleich. Er ist nicht der Default. Auf dieser Reihe liegt \(|s_t|\) unter dem Band, sobald \(\sigma^{\mathrm{MAD}}\) positiv ist. MAD = 0 überspringt den Tag.

Episodenzahl der First-Passage: der Test zählt zuerst die nicht überlappenden Episoden je Seite in der eingecheckten BTC-Tagesreihe. Liegt \(n_H\) unter 8, zeigt das Feld `n_H = x < 8, keine Schätzung`. Release 1 ist damit eine Anzeige ohne Schätzung, solange die Zahl unter 8 bleibt.

**Offene Designfrage an Philip (Frage 5), nicht entschieden.** Vorschlag des Teams: keine 90-Tage-Zusatzzeile. Die optionale Zeile `Status-Wechsel in den letzten 90 Tagen: n` bleibt offen bis zu Philips Antwort und wird ohne sein OK nicht gebaut.

Abnahme durch den Bau-Agenten. Kein Live-Abruf in CI. \(D^\star\) an einem festen Tief braucht nur die Daten bis zu diesem Tag (\(\sigma_{30}\) und \(T\) am Tief). \(D^\star\) am Hoch ist definitionsgemäß 0 und wird dort nicht geprüft.

Die Festwerte sind auf blockchain.info `market-price` gerechnet, ein Punkt je Datum um 00:00 UTC. Dieselbe Chart-Adresse steht in `shared/btc-spot.ts:13–15`. Bestätigt durch Infrastruktur-Engineer, Agent `bc-228b1f71-1118-5fe9-9b05-5bbe33928af2`.

| Episode | Hoch | Tief | T | Drawdown | \(\|D^\star\|\) |
|---|---|---|---:|---:|---:|
| 2026 | 07.10.2025, 124777 USD | 01.07.2026, 58534 USD | 267 Tage | −53,1 % | 1.41 |
| 2022 | 09.11.2021, 67562 USD | 22.11.2022, 15760 USD | 378 Tage | −76,7 % | 0.90 |

Die Fixture pinnt diese Quelle und diese Zielwerte. Alternativ Binance-Klines: dann wird \(|D^\star|\) auf diesem Snapshot neu gerechnet und vor der Übernahme als Ziel ausgewiesen (Argmin-Datum, Schluss, \(\sigma_{30}\)). Ein anderer Tief-Tag oder eine Abweichung jenseits von ±0.05, die nur vom Quellenwechsel kommt, ist ein Quellenunterschied und kein Fehlschlag. Die Zielwerte der blockchain.info-Zeile werden dabei nicht ersetzt. Kommt später eine Schwelle auf \(|D^\star|\) dazu, muss sie mehr als 0.05 von den neu gerechneten Werten unter `SIGMA_NORM_WINDOW` entfernt liegen, sonst entscheidet die Datenquelle den Status. Die alten Pins 1.41, 1.373 und 0.90 werden nicht als Zahl übernommen.

Neurechnung, Stichproben-σ der Log-Renditen, Fenster endet bei \(t-1\), \(t\) ist das Hochdatum. blockchain.info `market-price`, `sampled=false`, 6543 Punkte, 2009-01-03 bis 2026-12-02. Binance USD-M wie im Skript.

| Episode | Quelle | Hoch → Tief | T | \(\|D^\star\|\) σ365 | σ90 | σ30 |
|---|---|---|---:|---:|---:|---:|
| 2026 | blockchain.info | 2025-10-07 124776.68 → 2026-07-01 58534.28 | 267 | 1.421 | 2.071 | 2.252 |
| 2026 | Binance USD-M | 2025-10-07 121286.5 → 2026-06-30 58605.4 | 266 | 1.394 | 2.014 | 2.204 |
| 2022 | blockchain.info | 2021-11-09 67562.17 → 2022-11-22 15759.61 | 378 | 0.926 | 1.125 | 1.378 |

Rangfolge unter allen drei Fenstern: 2026 blockchain.info, dann 2026 Binance, dann 2022. Die Rangfolge ändert sich nicht. Abstand 2026-blockchain minus 2026-Binance: σ365 = 0.027, σ30 = 0.048, beide nicht über 0.05, die Quelle entscheidet. σ90 = 0.057, dort liegt der Abstand über 0.05. Das ist die Abweichung der Sensitivität, nicht des Defaults. Abstand zu 2022 bleibt unter jedem Fenster über 0.05.

- Hochs 09.11.2021 und 07.10.2025: OI-Perzentil, Toleranz ±1 Prozentpunkt gegen die Archiv-Referenz.
- Festwert 2022 und Festwert 2026 gegen die alten Zielzahlen 0.90 und 1.41: Test offen. Die Neurechnung unter `SIGMA_NORM_WINDOW` steht in der Tabelle darunter und ersetzt diese Zielzahlen nicht durch einen Assert.
- Laufendes Minimum, eigener Test, ohne festen Zielwert. Eine schnelle Fixture setzt den nächsten Schluss unter das bisherige Tief, eine langsame hält das Tief über mehrere Bars und unterschreitet es erst danach. Beide prüfen nur, dass das Tiefdatum wandert und \(|D^\star|\) am neuen Tief neu gerechnet wird.

## Entscheidungsstütze k = 0 gegen k = 1

`k = 0` bleibt bindend. Voraussetzung der k-Frage, Bezug head `163580d8` und `c441f5c7:13` sowie `:319`, nicht der Baum von `main`: welches k auch gewählt wird, wird nichts grün, bevor #506 per Revert-PR zurück ist. Die Tabelle ist nur eine Entscheidungsstütze für Philips offene 1σ-Frage. Philip entscheidet hier nichts durch diese Zahlen. Die Konstanten stammen aus `c441f5c7` (`HYSTERESIS_BARS` = 3, `SIGMA_WINDOW` = 250, `SIGMA_LAG` = 20, `MAD_SCALE` = 1.4826, `MIN_EVENT_INDEX` = 199, `CONFIRM_WINDOW_BARS` = 10) und liegen auf `origin/main` `679d069` nicht im Baum. `k = 1` benutzt den \(\hat\sigma\)-Boden. Ein Hysterese-Commit ist der dritte Bar jenseits von \(\theta\) (`detectedIndex`). Das ist nicht `LEVERAGE_CONFIRMED`.

Quelle der Kurse: Binance-Spot BTCUSDT 1d über `data.binance.vision`, 2017-08-17 bis zur letzten geschlossenen Kerze 2026-12-01. Rechnung: `script/btc-hysteresis-k-comparison.py`. Spread \(s_t = \ln(\mathrm{SMA50}/\mathrm{SMA200})\).

Statuswechsel je Jahr nach der Korrektur: eingefrorene Episoden bleiben für `SUPERSEDED` offen. Die Farbe steht in einem eigenen Feld und ändert sich bei `SUPERSEDED` nicht. Summe aus `PARTIAL`, `false_signal`, `SUPERSEDED` und `HYSTERESIS_CONFIRMED`. `false_signal` bleibt 0, weil kein Gegen-Cross innerhalb von 10 Bars liegt.

| Fenster | k = 0 | k = 0.5 | k = 1 |
|---|---:|---:|---:|
| 2018 | 5 | 5 | 5 |
| 2019 | 8 | 8 | 8 |
| 2019 Q3/Q4 | 4 | 4 | 4 |
| 2020 | 12 | 12 | 5 |
| 2021 | 8 | 8 | 8 |
| 2022 | 4 | 4 | 4 |
| 2023 | 12 | 11 | 4 |
| 2023 Q2/Q3 | 4 | 3 | 0 |
| 2024 | 8 | 8 | 8 |
| 2025 | 12 | 12 | 4 |
| 2026 bis 2026-12-01 | 4 | 4 | 4 |
| 2018-01-01 bis 2026-12-01 | 73 | 72 | 50 |

Roh-Cross seit 2018, Bestätigungsbar = `detectedIndex`. Verzögerung in Bars. Median bei k = 0: 2 (18 von 18). Median bei k = 1: 20 (12 von 18; die sechs ohne Commit zählen nicht in den Median).

| Roh-Cross | Art | Bar | Commit k = 0 | Verzug k = 0 | Commit k = 1 | Verzug k = 1 |
|---|---|---:|---|---:|---|---:|
| 2018-03-31 | Death | 226 | 2018-04-02 | 2 | 2018-04-06 | 6 |
| 2019-04-24 | Golden | 615 | 2019-04-26 | 2 | 2019-05-05 | 11 |
| 2019-10-26 | Death | 800 | 2019-10-28 | 2 | 2019-12-17 | 52 |
| 2020-02-18 | Golden | 915 | 2020-02-20 | 2 | keiner | |
| 2020-03-25 | Death | 951 | 2020-03-27 | 2 | keiner | |
| 2020-05-21 | Golden | 1008 | 2020-05-23 | 2 | 2020-06-13 | 23 |
| 2021-06-19 | Death | 1402 | 2021-06-21 | 2 | 2021-07-01 | 12 |
| 2021-09-15 | Golden | 1490 | 2021-09-17 | 2 | 2021-10-30 | 45 |
| 2022-01-14 | Death | 1611 | 2022-01-16 | 2 | 2022-02-17 | 34 |
| 2023-02-07 | Golden | 2000 | 2023-02-09 | 2 | 2023-02-20 | 13 |
| 2023-09-12 | Death | 2217 | 2023-09-14 | 2 | keiner | |
| 2023-10-30 | Golden | 2265 | 2023-11-01 | 2 | keiner | |
| 2024-08-10 | Death | 2550 | 2024-08-12 | 2 | 2024-09-11 | 32 |
| 2024-10-28 | Golden | 2629 | 2024-10-30 | 2 | 2024-11-14 | 17 |
| 2025-04-07 | Death | 2790 | 2025-04-09 | 2 | keiner | |
| 2025-05-22 | Golden | 2835 | 2025-05-24 | 2 | keiner | |
| 2025-11-16 | Death | 3013 | 2025-11-18 | 2 | 2025-11-28 | 12 |
| 2026-09-08 | Golden | 3309 | 2026-09-10 | 2 | 2026-10-01 | 23 |

Von k = 1 nie committet: 2020-02-18 Golden, 2020-03-25 Death, 2023-09-12 Death, 2023-10-30 Golden, 2025-04-07 Death, 2025-05-22 Golden. Der Death Cross 2022-01-14 wird bei k = 1 committet, mit 34 Bars Verzug. Der Golden Cross 2020-05-21 ebenfalls, mit 23 Bars Verzug. k = 0.5 committet alle 18 Roh-Crosses, Median-Verzug 10 Bars, keine verschluckte Marke.

## Gegen-Cross und Freeze

Dieselbe Spot-Reihe und dieselben Konstanten aus `c441f5c7:13` (`CONFIRM_WINDOW_BARS` = 10) und `:319` (`freeze = event.index + CONFIRM_WINDOW_BARS`). Bezug der Spec-Zeilen: head `163580d8`, nicht der Baum von `main`. `LEVERAGE_CONFIRMED` kommt hier nicht vor. Der Hysterese-Halt im Skript heißt `HYSTERESIS_CONFIRMED`.

Die sechs von k = 1 nicht committeten Roh-Crosses sind drei Paare. Gemessener Abstand der Roh-Bars, ohne Anpassung: 2020-02-18 → 2020-03-25 = 36, 2023-09-12 → 2023-10-30 = 48, 2025-04-07 → 2025-05-22 = 45. Keine Abweichung. Alle drei liegen nach dem 10-Bar-Freeze. `false_signal = 0` ist damit kein fehlender Gegen-Cross. In dieser Ergebnistabelle setzt k = 0 die drei Paare auf `SUPERSEDED`. Ein Assert auf die echten Kurse gibt es nicht. Der Status wird an der synthetischen Fixture geprüft. `SUPERSEDED`-Datum in der Tabelle ist der Commit des Gegners: 2020-03-27, 2023-11-01, 2025-05-24. Bei k = 0 sind 18 Episoden `SUPERSEDED` und eine `held` (2026-09-08). Bei k = 1 sind es 12 und eine.

`#506` in der Form von `c441f5c7:324–329` setzt bei einem späteren Gegen-Cross den Zustand wieder auf `false_signal`, auch nach dem Freeze (`flipped ? "false_signal" : "confirmed"`). Ein Restore von #506 ist nur zusammen mit der Regel zulässig, dass eingefrorene Episoden für `SUPERSEDED` offen bleiben. Die Farbe wird dabei nicht grau.

PARTIAL zählt jeden Bar mit \(0 < \mathrm{streak} < 3\), also den ersten und den zweiten Gegen-Bar. Bei k = 0 sind das 36 PARTIAL, alle 36 gehören zu einer Strähne, die später committet, 0 abgebrochen, plus 19 `HYSTERESIS_CONFIRMED` und 18 `SUPERSEDED`. Die 36 sind zwei Bars je vollendeter Strähne, kein zweites Whipsaw. Bei k = 1 sind 25 PARTIAL, davon 24 später committet und 1 abgebrochen, plus 13 `HYSTERESIS_CONFIRMED` und 12 `SUPERSEDED`. Das eine abgebrochene PARTIAL ist das Hin-und-Her.

Die Baseline „roh“ ist das heutige MA-Banner auf `main`, `client/src/pages/BTCDashboard.tsx:1521–1530`: Grün oder Rot sofort am Roh-Cross, ohne Hysterese. Ob das so bleibt, ist eine offene Frage an Philip. `SUPERSEDED` ist dort der nächste Roh-Cross, derselbe Bar-Abstand und dieselbe Spalte ≤60. Die folgenden Renditen sind in Signalrichtung (Death mit umgekehrtem Vorzeichen der Kursrendite). Für Golden, 30 Bars, n = 9: Mittel 0.077, Median 0.042, Treffer 0.667. Für 90 Bars, n = 8: Mittel 0.247, Median 0.205, Treffer 0.875. Für Death, 30 Bars, n = 9: Mittel −0.023, Median 0.023, Treffer 0.556.

Abstand = nächster Roh-Cross minus dieser Roh-Bar. Paar = dieser Abstand liegt im punktgenauen Median-Freeze aus den Abständen, die strikt vor diesem Cross bekannt sind, und erst ab 5 solchen Abständen. Vorher gilt Freeze 10, und Paar ist dort no. Innerhalb von 60 Bars ist eine eigene Spalte, kein Freeze.

| Roh-Cross | Art | Bars | ≤60 | Paar | Status Freeze 10, k = 0 | Status Freeze 10, k = 1 |
|---|---|---:|---|---|---|---|
| 2018-03-31 | Death | 389 | no | no | SUPERSEDED | SUPERSEDED |
| 2019-04-24 | Golden | 185 | no | no | SUPERSEDED | SUPERSEDED |
| 2019-10-26 | Death | 115 | no | no | SUPERSEDED | SUPERSEDED |
| 2020-02-18 | Golden | 36 | yes | no | SUPERSEDED | kein Commit |
| 2020-03-25 | Death | 57 | yes | no | SUPERSEDED | kein Commit |
| 2020-05-21 | Golden | 394 | no | no | SUPERSEDED | SUPERSEDED |
| 2021-06-19 | Death | 88 | no | yes | SUPERSEDED | SUPERSEDED |
| 2021-09-15 | Golden | 121 | no | yes | SUPERSEDED | SUPERSEDED |
| 2022-01-14 | Death | 389 | no | no | SUPERSEDED | SUPERSEDED |
| 2023-02-07 | Golden | 217 | no | no | SUPERSEDED | SUPERSEDED |
| 2023-09-12 | Death | 48 | yes | yes | SUPERSEDED | kein Commit |
| 2023-10-30 | Golden | 285 | no | no | SUPERSEDED | kein Commit |
| 2024-08-10 | Death | 79 | no | yes | SUPERSEDED | SUPERSEDED |
| 2024-10-28 | Golden | 161 | no | no | SUPERSEDED | SUPERSEDED |
| 2025-04-07 | Death | 45 | yes | yes | SUPERSEDED | kein Commit |
| 2025-05-22 | Golden | 178 | no | no | SUPERSEDED | kein Commit |
| 2025-11-16 | Death | 296 | no | no | SUPERSEDED | SUPERSEDED |
| 2026-09-08 | Golden | keiner | no | no | held | held |

Signalrendite, MAE und MFE. Roh ab dem Cross-Tag, Bestätigung ab dem k = 0-Commit (zwei Bars später). 90 fehlt beim letzten Cross.

| Cross | Art | S30 roh | MAE30 roh | MFE30 roh | S30 Best. | MAE30 Best. | MFE30 Best. | S90 roh | MAE90 roh | MFE90 roh | S90 Best. | MAE90 Best. | MFE90 Best. |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 2018-03-31 | DC | −0.335 | −0.389 | 0.047 | −0.311 | −0.363 | 0.064 | 0.105 | −0.425 | 0.155 | 0.099 | −0.398 | 0.170 |
| 2019-04-24 | GC | 0.471 | −0.036 | 0.509 | 0.621 | −0.014 | 0.621 | 0.822 | −0.036 | 1.418 | 0.859 | −0.014 | 1.464 |
| 2019-10-26 | DC | 0.230 | −0.033 | 0.252 | 0.184 | −0.022 | 0.250 | 0.086 | −0.033 | 0.282 | 0.064 | −0.022 | 0.280 |
| 2020-02-18 | GC | −0.394 | −0.528 | −0.023 | −0.355 | −0.500 | 0.035 | −0.042 | −0.528 | −0.018 | −0.009 | −0.500 | 0.041 |
| 2020-03-25 | DC | −0.124 | −0.124 | 0.119 | −0.210 | −0.210 | 0.075 | −0.441 | −0.528 | 0.119 | −0.455 | −0.604 | 0.075 |
| 2020-05-21 | GC | 0.032 | −0.038 | 0.125 | 0.055 | −0.050 | 0.111 | 0.296 | −0.038 | 0.354 | 0.256 | −0.050 | 0.338 |
| 2021-06-19 | DC | 0.131 | −0.012 | 0.131 | −0.017 | −0.136 | 0.058 | −0.333 | −0.484 | 0.161 | −0.495 | −0.666 | 0.058 |
| 2021-09-15 | GC | 0.282 | −0.154 | 0.282 | 0.301 | −0.139 | 0.304 | 0.005 | −0.154 | 0.403 | 0.007 | −0.139 | 0.428 |
| 2022-01-14 | DC | 0.023 | −0.031 | 0.186 | −0.034 | −0.034 | 0.186 | 0.072 | −0.102 | 0.186 | 0.063 | −0.101 | 0.186 |
| 2023-02-07 | GC | −0.124 | −0.124 | 0.069 | −0.062 | −0.076 | 0.140 | 0.191 | −0.133 | 0.311 | 0.266 | −0.076 | 0.398 |
| 2023-09-12 | DC | −0.036 | −0.083 | −0.015 | −0.012 | −0.055 | 0.011 | −0.597 | −0.709 | −0.015 | −0.616 | −0.665 | 0.011 |
| 2023-10-30 | GC | 0.098 | 0.005 | 0.098 | 0.092 | −0.020 | 0.092 | 0.219 | 0.005 | 0.362 | 0.212 | −0.020 | 0.326 |
| 2024-08-10 | DC | 0.064 | −0.054 | 0.114 | 0.034 | −0.082 | 0.091 | −0.256 | −0.256 | 0.114 | −0.354 | −0.354 | 0.091 |
| 2024-10-28 | GC | 0.370 | −0.030 | 0.414 | 0.347 | −0.062 | 0.367 | 0.467 | −0.030 | 0.517 | 0.401 | −0.062 | 0.467 |
| 2025-04-07 | DC | −0.226 | −0.226 | 0.036 | −0.246 | −0.250 | 0.036 | −0.380 | −0.411 | 0.036 | −0.318 | −0.352 | 0.036 |
| 2025-05-22 | GC | −0.086 | −0.091 | −0.013 | −0.023 | −0.063 | 0.023 | 0.023 | −0.096 | 0.104 | 0.085 | −0.063 | 0.144 |
| 2025-11-16 | DC | 0.068 | 0.009 | 0.101 | 0.080 | −0.005 | 0.088 | 0.259 | −0.029 | 0.333 | 0.259 | −0.043 | 0.323 |
| 2026-09-08 | GC | 0.042 | −0.036 | 0.104 | 0.084 | −0.012 | 0.131 | | | | | | |

Rendite in Signalrichtung nach dem Commit-Bar. Golden behält das Vorzeichen der Kursrendite. Death dreht es. Treffer heißt positive Signalrendite. Fehlendes Fenster zählt nicht.

| k | Art | Horizont | n | Signal-Mittel | Signal-Median | Treffer |
|---|---|---:|---:|---:|---:|---:|
| 0 | Golden | 30 | 9 | 0.118 | 0.084 | 0.667 |
| 0 | Golden | 90 | 8 | 0.260 | 0.234 | 0.875 |
| 0 | Death | 30 | 9 | −0.059 | −0.017 | 0.333 |
| 0 | Death | 90 | 9 | −0.195 | −0.318 | 0.444 |
| 1 | Golden | 30 | 6 | 0.069 | 0.036 | 0.500 |
| 1 | Golden | 90 | 5 | 0.155 | 0.097 | 0.800 |
| 1 | Death | 30 | 6 | −0.186 | −0.164 | 0.167 |
| 1 | Death | 90 | 6 | −0.021 | 0.126 | 0.667 |

Feste Freezes 10, 20 und 40 sind nur eine Sensitivität, keine Empfehlung. 40 Bars wäre nachträglich an die drei bekannten Paare angepasst. Das sind etwa 9 Paare aus 17 Abständen, also Overfitting. 40 fängt in dieser Reihe nur den Abstand 36. 45 und 48 bleiben `SUPERSEDED`.

| Freeze | false_signal | SUPERSEDED | held |
|---:|---:|---:|---:|
| 10 | 0 | 17 | 1 |
| 20 | 0 | 17 | 1 |
| 40 | 1 | 16 | 1 |

Der adaptive Freeze gilt erst ab 5 früheren Abständen. Davor bleibt Freeze 10. Erster Tag: 2021-06-19 (Death), Median der fünf früheren Abstände 115, P25 = 57. Danach liegt der punktgenaue Median zwischen 115 und 161. 17 Abstände, die Ordnungstatistik ist unsicher. Bootstrap des Medians, Seed `20261202`, B = 2000: 161, Band 79 bis 285.

Kalibriert an 2018–2022, bewertet an 2023–2026, nur k = 0, Commit-Bar unverändert (Median-Verzug bleibt 2). In-sample markiert der Median zwei Crosses als `false_signal`, P25 keines. Out-of-sample gegen Freeze 10: Median hebt die 90-Bar-Trefferquote der Überlebenden von 0.625 (n = 8) auf 1.000 (n = 5). Die folgenden zwei Mediane sind Kursrenditen, nicht signalgerichtet: 0.292 und 0.212. P25: Trefferquote 0.833 (n = 6), Kursrendite-Median 0.239. Das ist out-of-sample nicht klar besser als Freeze 10. Die ehrliche Option, ohne dass diese Datei sie entscheidet, ist k = 0 mit festem Freeze plus der Hinweis „Gegen-Cross innerhalb von N Bars“. Philip entscheidet.

## Tief nach dem Hoch 07.10.2025

Die Tiefprüfung in diesem Lauf lief auf Binance USD-M BTCUSDT 1d (`data.binance.vision` `futures/um`, letzte geschlossene Kerze 2026-12-01), nicht auf blockchain.info. Beides steht nebeneinander. Die blockchain.info-Ziele bleiben. Der Unterschied ist ein Quellenunterschied, kein Fehlschlag.

| | blockchain.info `market-price`, 00:00 UTC | Binance USD-M 1d-Schluss |
|---|---|---|
| Hoch 07.10.2025 | 124777 USD | 121286.5 USD |
| Tief danach | 01.07.2026, 58534 USD | Argmin 30.06.2026, 58605.4 USD |
| T | 267 Tage | 266 Bars ab 2025-10-07 |
| Drawdown | −53,1 % | −51,7 % |
| \(\sigma_{30}\) am Tief | in 1.41 enthalten | 0.023080 |
| \(\|D^\star\|\) | 1.41 | 1.373 |

Differenz \(|D^\star|\): 1.373 − 1.41 = −0.037. Der Tief-Tag liegt auf Binance einen Tag früher. Beides bleibt unter der Quellenregel und verschiebt 1.41 nicht. Der Schluss am 01.07.2026 auf Binance USD-M ist 59999.6 und ist dort nicht das Minimum.

## Data source and failure mode

Der Server liest nur `data.binance.vision`, Pfad `futures/um/daily/metrics/BTCUSDT`: `sum_open_interest`, `sum_open_interest_value`, `count_long_short_ratio`, Top-Trader-Ratio, Taker-Ratio. `fapi.binance.com` wird nicht aufgerufen. Prod und Previews laufen in Render Oregon; von dort liefert `fapi` vermutlich 451. Das ist die Begründung, es nicht zu nutzen, kein in diesem Lauf gemessener Oregon-Code.

Das Metrics-Archiv beginnt am 2020-09-01 (HTTP 200, Zeile mit allen genannten Feldern). 2020-01-01 und 2020-08-31 liefern 404. Vom 2020-09-01 bis 2021-11-09 fehlen keine Tagesdateien (435 von 435). Ein robustes z braucht mindestens 250 Werte strikt davor. Der erste Tag mit 250 Vorgängern ist der 2021-05-09. Das Hoch 2021-11-09 hat 434 Vorgänger und damit genug.

Der Bau-Agent legt einen JSON-Seed im Repo an, mit Quelle und Datendatum. Der HTTP-Status des täglichen Zugs geht ins Server-Log, ohne Keys, und ist im Preview-Build ein Pflichtbeleg. Bei 405 auf `https://api.hyperliquid.xyz/info` (GET, dieser Lauf) und bei jedem anderen Hyperliquid-Zug gilt dasselbe: der Statuscode wird dokumentiert, kein Key, kein erfundener Kurs.

Bei 451 oder jedem anderen Fehler zeigt die Karte den Seed als `Stand <Datum>` und den Live-Wert als n/a mit Grund. Kein Abbruch, keine erfundenen Werte.

Live ist höchstens T−1, weil die Archivdatei nach Tagesende erscheint. Die Karte zeigt das Datum des letzten Datenpunkts, nicht das Abrufdatum. Lücken (fehlende Tage, leere Spalten) werden gezählt und ausgewiesen und nicht aufgefüllt.

## Ampel 4/4

`client/src/lib/taCrossConfirmation.ts` liegt nicht auf `main` `cf3f12a942643ec7a7982db31c86cb6eedabf07b` und nicht in diesem PR. Gegen `679d0697` ist auf main nur #532 dazugekommen. Die vier Zeilen `btcAnalysis.ts:1022–1029` sind dieselben. Die vier historischen Kriterien, SHA `c441f5c7`, Historie: Preis auf der Regime-Seite des MA200, mindestens 3 von 5 (`:166`), MACD-Histogramm 3 Bars in Regime-Richtung (`:182`), relative Stärke 20 Bars (`:204`, ohne Benchmark `null` ab `:210`), Volumen V5/V20 an Up-Tagen (`:240`). `CONFIRM_MIN_HITS` ist dort 3 (`:15`). `CONFIRM_WINDOW_BARS` ist dort 10 (`:13`) und ist der Hysterese-Freeze, nicht dieses Fenster.

`btcAnalysis.ts:593–601` auf diesem `main` ist keine 4/4. Die Zeilen hängen den Tageskurs an die Historie. Die laufende BTC-4/4 steht in `client/src/lib/btcAnalysis.ts:1022–1029`: `priceAboveMA200`, `ma50AboveMA200`, `macdAboveZero`, `macdAboveSignal`. `isBull` (`:1029`) verbindet diese vier. `macdRising` wird berechnet und gehört nicht zu `isBull`. Die Aktien-Ampel in `shared/ta-phase.ts:4–7` und `:86` sowie `server/analyze-route.ts:384–394` nimmt als viertes `macdRising`, nicht `macdAboveSignal`.

| Stelle | 1 | 2 | 3 | 4 | Schwelle |
|---|---|---|---|---|---|
| Historie `c441f5c7` | Kursseite MA200, 3 von 5 | Histogramm, 3 Bars | Relative Stärke, oft null | Volumen V5/V20 | 3 von 4 |
| BTC `main` `btcAnalysis.ts:1022–1029` | Kurs > MA200 | MA50 > MA200 | MACD > 0 | MACD > Signal | 4 von 4 in `isBull` |
| Aktie `main` `ta-phase.ts:86` | Kurs > MA200 | MA50 > MA200 | MACD > 0 | MACD steigend | 4 von 4 |

Welches Quartett ein gemeinsames Modul kodiert, entscheidet Philip. `isBull` (`btcAnalysis.ts:1022–1029`, viertes Kriterium `macdAboveSignal`) ist in der BTC-UI nicht sichtbar. Die sichtbare 4/4 in Sektion 11 (`BTCDashboard.tsx:1263`, `:1426–1476`, `:2640`), im Konflikt über `shared/asset-conflict-matrix.ts:60–70` und `technicalSignal` (`shared/conflict-matrix.ts:77–79`) sowie in `shared/ta-phase.ts:86` nutzt `macdRising`. Die Definition steht in `btcAnalysis.ts:1018–1020` und `ta-phase.ts:123`: `macd_t > macd_{t-1}`, ein Bar, strikt größer. Fehlt der Vortag, ist das Kriterium false. Die UI zeigt nur eines der beiden Quartette. Zwei parallele Status sind nur der Übergang, bis Philip entschieden hat. Jede Umstellung der angezeigten 4/4 ist anzeigerelevant und braucht sein Vorher/Nachher.

Vorschlag, kein Code: `shared/btc-ta-status.ts` mit `btcUiStatus` (`macdRising`) und `btcIsBullStatus` (`macdAboveSignal`). Das rohe Cross-Banner bleibt außerhalb. Die Aktien-Ampel bleibt getrennt. Ob das heutige Banner (`BTCDashboard.tsx:1521–1530`, Grün oder Rot sofort am Cross-Tag) so bleibt, ist eine offene Frage.

Death in dieser Nachrechnung ist dieselbe vier Vergleiche mit umgekehrtem Vorzeichen, auch bei `macdRising` (`macd_t < macd_{t-1}`). Der Code hat dafür keine zweite Funktion. Die historische 4/4 ist auf BTC nicht erreichbar, solange die relative Stärke `null` bleibt. Es wird kein Benchmark erfunden. Die Gegenüberstellung von A (`macdAboveSignal`) und B (`macdRising`) ist die Grundlage. Eine Färberegel, nach der nur 4/4 färbt, baut erst darauf auf. Keine Variante ist festgelegt.

`CONFIRM_WINDOW_BARS` = 90, BTC-Tagesbars. Das Fenster sind die Offsets 0 bis 89 ab dem Roh-Cross. Bar 89 ist bestätigt, Bar 90 und Bar 91 sind Gelb. Seit 2018, 18 Roh-Crosses: 15 innerhalb von 90, 0 später, 3 nie. Wartezeit der 15 Treffer: Median 2, P75 = 11, P90 = 19, Maximum 20. Golden (8): Median 10, Maximum 19. Death (7): Median 0, Maximum 20. 90 liegt über dem Maximum der Treffer und deckt 15 von 15 Treffern. Es ist kein aus der Stichprobe geschätztes Quantil. Wilson 95 % für 15/18: 0.61 bis 0.94.

| Regel | Farbe | Gegen-Cross davor | danach | offen | Verzug Median | falsch | 30 Bars Kursrendite / advers | 90 Bars Kursrendite / advers |
|---|---:|---:|---:|---:|---:|---|---|---|
| roh | 18 | 0 | 17 | 1 | 0 | 17/18 | 0.050 / −0.005 | 0.204 / 0.116 |
| k = 0, Freeze 10 | 18 | 0 | 17 | 1 | 10 | 17/18 | 0.116 / 0.043 | 0.220 / 0.153 |
| k = 1 | 12 | 6 | 11 | 1 | 20 | 11/18 | 0.128 / 0.077 | 0.082 / 0.180 |
| 4/4 in 90 | 15 | 3 | 14 | 1 | 2 | 14/18 | 0.094 / 0.039 | 0.200 / 0.129 |
| 4/4 plus Hysterese | 15 | 3 | 14 | 1 | 2 | 14/18 | 0.097 / 0.040 | 0.202 / 0.130 |

„Falsch“ heißt: die Ampel war Grün oder Rot und ein Gegen-Cross kam danach. Bei roh und bei Freeze 10 ist das 17 von 18, weil jeder Cross außer dem letzten irgendwann abgelöst wird. Wilson 95 % für 17/18: 0.74 bis 0.99. Für k = 1: 0.39 bis 0.80. Für 4/4: 0.55 bis 0.91. Die Bänder überlappen.

Die Spalte „advers“ ist nicht die signalgerichtete Rendite. Beim Golden Cross ist sie der tiefste Schluss im Fenster, \(\min(P/P_0 - 1)\). Beim Death Cross ist sie der höchste Schluss, \(\max(P/P_0 - 1)\). Ein negativer Golden-Wert und ein positiver Death-Wert sind beide gegen das Signal. MAE und MFE drehen das Death-Vorzeichen: die signalgerichtete Rendite ist beim Golden Cross \(P_h/P_0 - 1\) und beim Death Cross \(-(P_h/P_0 - 1)\). MAE ist das Minimum dieses Pfads, MFE das Maximum. Positiv heißt in Signalrichtung.

Die Schwelle heißt `SIGNAL_MOVE_K`, Default 1. Die Skala ist die Stichproben-Standardabweichung (Teiler \(n-1\)) der 90-Bar-Renditen, deren Fenster am Tag vor dem Cross endet. Weniger als `PRIOR_HORIZON_MIN` = 20 solche Renditen: keine Einordnung. Liegt die signalgerichtete 90-Bar-Rendite über \(k \cdot \sigma\), heißt das „echte Bewegung verpasst“. Liegt sie darunter mit umgekehrtem Vorzeichen, heißt das „Fehlsignal korrekt geschluckt“. Dazwischen: „unter der Schwelle“. \(n = 3\) ist Beschreibung, keine Inferenz.

| Cross | Art | Bars | σ90 davor | Signal 30 | MAE 30 | MFE 30 | Signal 90 | MAE 90 | MFE 90 | Einordnung |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 2020-02-18 | GC | 36 | 0.764 | −0.394 | −0.528 | −0.023 | −0.042 | −0.528 | −0.018 | unter der Schwelle |
| 2020-03-25 | DC | 57 | 0.750 | −0.124 | −0.124 | 0.119 | −0.441 | −0.528 | 0.119 | unter der Schwelle |
| 2023-09-12 | DC | 48 | 0.643 | −0.036 | −0.083 | −0.015 | −0.597 | −0.709 | −0.015 | unter der Schwelle |

Keiner der drei liegt außerhalb einer historischen 90-Bar-Standardabweichung. Der 12.09.2023 kommt am nächsten: −0.597 gegen 0.643. Alle drei signalgerichteten 90-Bar-Renditen sind negativ, also gegen das Signal, aber kleiner als die Schwelle. Das ist keine Aussage, dass das Schlucken richtig war.

Dieselben Kennzahlen für die 15 bestätigten Crosses, gemessen am Roh-Tag. Der letzte Cross hat kein 90-Bar-Fenster und keinen Gegen-Cross, deshalb stehen dort 14 Werte.

| Kennzahl | n | Median | P25 | P75 |
|---|---:|---:|---:|---:|
| Abstand | 14 | 182 | 115 | 296 |
| Signal 30 | 15 | 0.064 | −0.086 | 0.230 |
| MAE 30 | 15 | −0.036 | −0.124 | −0.030 |
| MFE 30 | 15 | 0.114 | 0.069 | 0.252 |
| Signal 90 | 14 | 0.095 | 0.005 | 0.259 |
| MAE 90 | 14 | −0.099 | −0.256 | −0.033 |
| MFE 90 | 14 | 0.297 | 0.155 | 0.362 |

Drei Beispiel-Crosses, nicht die Dreiergruppe ohne 4/4. Spalten sind Signalrendite und MAE (30 / 90). Death ist bereits gedreht. 4/4 in Variante A bleibt bei den ersten beiden Gelb.

| Cross | Abstand | 4/4 A | Signal roh 30 / 90 | MAE roh 30 / 90 | Signal ab Freeze 30 / 90 | MAE ab Freeze 30 / 90 |
|---|---:|---|---|---|---|---|
| GC 2020-02-18 | 36 | nie | −0.394 / −0.042 | −0.528 / −0.528 | −0.323 / 0.102 | −0.448 / −0.448 |
| DC 2023-09-12 | 48 | nie | −0.036 / −0.597 | −0.083 / −0.709 | −0.128 / −0.650 | −0.128 / −0.662 |
| DC 2025-04-07 | 45 | Bar 0 | −0.226 / −0.380 | −0.226 / −0.411 | −0.214 / −0.397 | −0.234 / −0.411 |

Variante A färbt von diesen drei Beispielen eines (2025-04-07). Die Dreiergruppe ohne 4/4 unter A ist eine andere Menge: 2020-02-18, 2020-03-25 und 2023-09-12. k = 1 färbt keines der drei Beispiele.

Die Färberegel steht hinter der Wahl von A oder B. Sie ist nicht entschieden. Für Variante A, in-sample, \(n = 3\): keines der Kreuze 2020-02-18, 2020-03-25 und 2023-09-12 hätte eine Färbung verdient; der Filter kostet an diesen drei nichts. Das ist keine Aussage, dass der Filter einen Nutzen bringt, und keine Wahl von A gegen B.

## Variante A und Variante B

A ist `macdAboveSignal`. B ist `macdRising`, Lookback ein Bar. Rückfall zählt jeden Schritt von 4/4 auf 3/4 oder tiefer innerhalb der 90 Bars ab dem Roh-Cross, auch nach einem Gegen-Cross. Falsch heißt: 4/4 vor dem Gegen-Cross und danach ein Gegen-Cross. Verzögerung ist die Signalrendite vom Roh-Tag bis zum 4/4-Bar. Die Gegenprobe zu A trifft die Angaben des Inverters: 7 Bestätigungen am Kreuztag, 8 schon im Plus, Median +0.023, Mittel +0.049, Max +0.154 am DC 2022-01-14. Die ungerundeten Werte sind Median 0.0229, Mittel 0.0487, Max 0.1536. Keine inhaltliche Abweichung.

| | A | B |
|---|---:|---:|
| 4/4 innerhalb 90 | 15 | 17 |
| nie | 3 | 1 |
| Falschsignale | 14 | 16 |
| Rückfälle Median / Max | 2 / 5 | 5.5 / 11 |
| Warte-Median / Mittel / P75 / Max | 0.023 / 0.049 / 0.104 / 0.154 | 0 / 0.025 / 0.047 / 0.119 |
| Bar 0 / schon im Plus | 7 / 8 | 8 / 8 |

Zwischen A und B wechseln 2 von 18 den Status: DC 2020-03-25 und DC 2023-09-12. Unter A bleiben sie ohne 4/4, unter B erreichen sie 4/4. GC 2020-02-18 bleibt unter beiden ohne 4/4, höchstens 3 von 4, am Kreuztag.

Unter A liegen die drei ohne 4/4 signalgerichtet unter einer historischen 90-Bar-Standardabweichung. 2020-02-18: Signal 30/90 −0.394/−0.042, MAE −0.528/−0.528, MFE −0.023/−0.018, σ90 0.764. 2020-03-25: −0.124/−0.441, MAE −0.124/−0.528, MFE 0.119/0.119, σ90 0.750. 2023-09-12: −0.036/−0.597, MAE −0.083/−0.709, MFE −0.015/−0.015, σ90 0.643. Einordnung jeweils „unter der Schwelle“. \(n = 3\), in-sample, keine Inferenz.

## Entscheidungstabelle

Keine Variante ist festgelegt. B bestätigt zwei Death Crosses, deren 90-Bar-Signalrendite negativ ist: 2020-03-25 und 2023-09-12. Rückfälle von 4/4 auf 3/4 oder tiefer: Median 2 bei A, 5,5 bei B. Der laufende Fall und der Crowding-Index stehen darunter. Philip entscheidet.

| | A | B | laufender Fall 2026-12-01 |
|---|---|---|---|
| 4/4 in 90 | 15 | 17 | GC 2026-09-08, 54 Bars, beide 1/4, gelb |
| nie | 3 | 1 | |
| Rückfall-Median | 2 | 5,5 | |
| gegen das Signal bestätigt | | DC 2020-03-25, DC 2023-09-12 | Signalrendite seit dem Kreuz −0.239 |

## Laufender Fall 2026

Letztes offenes Kreuz auf Binance-Spot BTCUSDT 1d: Golden Cross 2026-09-08. Letzte geschlossene Kerze 2026-12-01, Schluss 59696.32, 54 Bars seit dem Kreuz. Keine Prognose.

| Quartett | Kriterien am 2026-12-01 | Ampel |
|---|---|---|
| A `macdAboveSignal` | 1 von 4, nur MA50 > MA200 | gelb |
| B `macdRising` | 1 von 4, nur MA50 > MA200 | gelb |

Grün oder Rot gäbe es nur bei 4/4. Signalrendite seit dem Kreuz −0.239, MAE −0.239, MFE 0.104. σ90 vor dem Kreuz 0.549, Vielfaches −0.44.

Das genannte Zyklus-Hoch ist der Schluss am 07.10.2025 auf derselben Spot-Reihe: 121332.95. Drawdown bis 2026-12-01: −50.8 %, 390 Bars nach dem Hoch. Der parallele Punkt 2022 ist 390 Bars nach dem Schluss am 09.11.2021 (66947.66), also 2022-12-04, Schluss 17105.70, Drawdown −74.4 %. Philips grobe 31 % und 15 % sind nicht diese Zahlen.

Die Tabelle bei `:286` ist ein anderer Punkt: blockchain.info, Hoch 07.10.2025 124777 USD, Tief 01.07.2026 58534 USD, Drawdown −53,1 %. Das ist das Tief dieser Quelle, nicht die letzte Kerze. Auf Binance-Spot liegt der Schluss am 01.07.2026 bei 60024, Drawdown vom Spot-Schluss des 07.10.2025 −50.5 %. Heute, 2026-12-01, ist auf dieser Reihe 59696.32, also nahe diesem Julipunkt und nicht eine Erholung darüber. Quelle und Stichtag erklären den Abstand zu −53,1 %.

Einordnung der Rendite seit dem Kreuz, gleicher Horizont soweit die Reihe reicht, empirisches Perzentil (Anteil der Vergleichswerte ≤ −0.239). Gegen die übrigen 14 bestätigten Kreuze: 0.14 (n = 14). Gegen die 3 unbestätigten: 1.0 (n = 3). In-sample, keine Prognose.

## Hebel, Vorschlag

Der Crowding-Index ist oben bei `:152` und `:162` definiert. Auf `origin/main` `981c9d0a` findet `git grep` nach Open Interest, Funding und Long/Short in `*.ts`, `*.tsx` und `*.md` keine Treffer. Eine laufende OI-Quelle im App-Code gibt es nicht. Im Skript liest `script/btc-hysteresis-k-comparison.py` Funding nur als HEAD-Probe der Monatsarchive, keine OI- und keine Long/Short-Spalte. Offene PRs mit BTC-Bezug: #498 ist eine Doku-Spec, #536 ist dieser Vorschlag. Keine von beiden bringt eine OI-Serie in `client/` oder `server/`.

Archiv, in diesem Lauf geprüft, ohne Key. `data.binance.vision` Tagesdatei `futures/um/daily/metrics/BTCUSDT`: 2020-08-31 HTTP 404, 2020-09-01 HTTP 200, 2026-12-01 HTTP 200. Die Kopfzeile vom 2020-09-01 enthält `sum_open_interest`, `sum_open_interest_value`, `count_long_short_ratio`, Top-Trader-Ratio und Taker-Ratio, 5-Minuten-Zeilen. Monats-ZIPs derselben Metrics-Familie für 2020-08 und 2020-09: HTTP 404. Funding bleibt wie oben, 2020-01 bis 2026-11, 8h.

Rechnung im vollen Archiv-Lauf, nicht in `--fixtures-only`. `load_metrics` und `load_funding_daily` in `script/btc-hysteresis-k-comparison.py`. Quelle `data.binance.vision`, ohne Key. Metrics-Tage mit verwertbarer letzter Zeile: 2264, vom 2020-09-01 bis 2026-12-01. Funding-Tage mit Mittel: 2526, Monatsarchive 2020-01 bis 2026-11. CME fehlt, kein zweiter Index.

Der Impuls folgt `:152`: letzter 5-Minuten-Druck von `sum_open_interest` (Coin) geteilt durch den Median der 30 Vortage, minus 1. `sum_open_interest_value` liegt in derselben Datei und geht nicht in den Index, weil USD-OI mit dem Preis skaliert. Funding ist das Tagesmittel von \(f_{8h}\cdot 3\cdot 365\). Long/Short ist das Tagesmittel von `count_long_short_ratio`. Robustes z braucht 250 Punkte strikt davor, sonst null. Der Index ist das Mittel von mindestens zwei z, sonst null. Perzentil und Q90 nur aus Indexwerten strikt vor t und nur bei \(n \ge 250\). Sonst `kein Wert`. `CrowdingHigh` ist Index > Q90, sonst null, nicht false.

| Kreuz | Index | Perzentil | CrowdingHigh | z OI | z Funding | z L/S |
|---|---:|---:|---|---:|---:|---:|
| 2018-03-31 DC | kein Wert | kein Wert | kein Wert | | | |
| 2019-04-24 GC | kein Wert | kein Wert | kein Wert | | | |
| 2019-10-26 DC | kein Wert | kein Wert | kein Wert | | | |
| 2020-02-18 GC | kein Wert | kein Wert | kein Wert | | | |
| 2020-03-25 DC | kein Wert | kein Wert | kein Wert | | | |
| 2020-05-21 GC | kein Wert | kein Wert | kein Wert | | | |
| 2021-06-19 DC | 0.258 | kein Wert | kein Wert | 1.740 | −0.857 | −0.110 |
| 2021-09-15 GC | −0.550 | kein Wert | kein Wert | −0.841 | 0.000 | −0.809 |
| 2022-01-14 DC | kein Wert | kein Wert | kein Wert | | | |
| 2023-02-07 GC | −0.059 | 0.627 | nein | 0.097 | 0.000 | −0.275 |
| 2023-09-12 DC | −0.288 | 0.452 | nein | −0.017 | −1.241 | 0.395 |
| 2023-10-30 GC | −0.481 | 0.297 | nein | −0.680 | 0.264 | −1.027 |
| 2024-08-10 DC | −1.317 | 0.006 | nein | −1.726 | −1.955 | −0.269 |
| 2024-10-28 GC | −0.316 | 0.424 | nein | 0.241 | 0.053 | −1.243 |
| 2025-04-07 DC | −0.023 | 0.665 | nein | −0.267 | −0.592 | 0.790 |
| 2025-05-22 GC | −0.149 | 0.589 | nein | 0.919 | 0.230 | −1.596 |
| 2025-11-16 DC | 1.830 | 0.991 | ja | 2.792 | 0.038 | 2.660 |
| 2026-09-08 GC | −0.180 | 0.568 | nein | −0.246 | 0.064 | −0.359 |
| letzte Kerze 2026-12-01 | 1.125 | 0.962 | ja | 0.664 | kein Wert | 1.587 |

Kreuze vor dem 2020-09-01 haben kein Metrics-Archiv. 2021-06-19 und 2021-09-15 haben einen Index, aber noch keine 250 Indexwerte davor, deshalb kein Perzentil. 2022-01-14 hat in der zusammengesetzten Reihe keinen Index. Funding am 2026-12-01 fehlt, weil das Monatsarchiv nur bis 2026-11 geprüft ist. Zwei Komponenten reichen an dem Tag.

Trennung, in-sample, keine Inferenz. `CrowdingHigh` ist nur vergleichbar, wo Q90 nicht null ist. Variante A: bestätigt 1 hoch und 7 nicht hoch, 7 ohne Wert. Unbestätigt: 0 hoch, 1 nicht hoch (2023-09-12), 2 ohne Wert. Variante B: die einzige unbestätigte Marke, 2020-02-18, hat keinen Wert. Bestätigt dort 1 hoch und 8 nicht hoch. Hohes Crowding markiert die unbestätigten Kreuze nicht. n der unbestätigten Seite mit einem vergleichbaren Wert ist 1 bei A und 0 bei B.

Vorschlag, nicht eingebunden. Schwellen kommen aus der eigenen Verteilung, prior-only, nicht als feste Zahl. Robustes z über ein benanntes Fenster: Median und MAD der Werte strikt vor t, Skala 1.4826. OI-Änderung und Kursänderung bleiben das Vorzeichenpaar aus dem Formelteil. Funding-Perzentil und Long/Short-Perzentil sind Ränge gegen die eigene Vorgeschichte. CrowdingHigh ist das robuste z über dem eigenen Q90. Fehlt ein Feld oder sind weniger als 250 Vorgänger da, ist der Wert null, Anzeige `kein Wert`, nicht false. Retail gegen institutionell, etwa RSL aus `shared/valuation-signal.ts:788`, ist eine spätere Erweiterung und keine BTC-Hebelquelle auf main. Ob das in Score oder Ampel kommt, entscheidet Philip.

## Funding

`data.binance.vision/data/futures/um/monthly/fundingRate/BTCUSDT/BTCUSDT-fundingRate-{YYYY-MM}.zip`, HEAD, ohne Key. 2019-09 bis 2019-12: HTTP 404. Erstes Archiv 2020-01, letztes geprüftes 2026-11, 83 Monate mit 200, keine Lücke dazwischen, kein 451. Januar 2020: 93 Zeilen, Spalten `calc_time,funding_interval_hours,last_funding_rate`, Abstand der Zeitstempel im Median 28 800 000 ms, also 8h.

Dieselben Fehlerfälle wie bei den Metrics. Eine 404-Lücke bleibt null und wird gezählt. 451 zeigt den Seed als `Stand <Datum>` und live n/a. Ein Stand älter als T−1 zeigt das Datum des letzten Prints. Weniger als 250 Funding-Prints vor dem Tag: das robuste z ist null, nicht false.

## Fallzuordnung (Akzeptanzkriterien für den Build-Agenten)

Dieselben Regeln wie im Abschnitt „Data source and failure mode“. Nichts davon wird ersetzt.

| Fall | erwartete Anzeige/Status | Felder | Test/Fixture |
|---|---|---|---|
| Feld leer | Karte bleibt, Wert n/a | null, nicht false und nicht 0 | fehlende Spalte im Metrics-Tag |
| einzelne 404-Lücke | Lücke wird gezählt, Karte bleibt sichtbar | der Tag null | ein fehlender Tages-ZIP |
| 451 mit Seed | `Stand <Datum>` und live n/a mit Grund | kein erfundener Kurs | Seed-JSON plus Status 451 |
| Stand älter als T−1 | Datum des letzten Datenpunkts, nicht das Abrufdatum | älterer Punkt bleibt, kein Auffüllen | Seed-Datum vor dem letzten geschlossenen Tag |
| unter 250 Vorwerten | z, Q90 und CrowdingHigh n/a | null, nicht false | Reihe kürzer als 250 Vorgänger |
| CME teilweise | OI sichtbar, Basis n/a | Basis null, OI Zahl | OI gesetzt, Basis fehlt |

Wird S2-A später umbenannt, müssen `client/src/lib/btcFallbackData.ts:48` und `:73`, `script/btc-liquidity-history.ts:224–226`, `script/fixtures/btc-liquidity/history-table.md:10` und `README.md:452` mitgezogen werden. Das ist nur diese Notiz, kein Code-Edit.
