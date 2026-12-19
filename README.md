# Stromkreis-Labor

Ein sehr einfacher Gleichstrom-Simulator für den Physikunterricht (Klasse 7–10).
**Reines HTML/CSS/JavaScript – kein Backend, kein Server, keine Installation.**

## Starten

Einfach `index.html` in einem Browser öffnen (Doppelklick). Beim Start ist bereits
ein Beispielstromkreis geladen: Flachbatterie – Schalter – Glühlampe (mit zwei
Steckbrücken für die kurzen Verbindungen), mit einem Multimeter parallel zur
Lampe (Spannungsmessung). Ein kleiner, einklappbarer Schnellstart-Hinweis oben
aufs Brett erklärt die ersten Schritte und lässt sich dauerhaft ausblenden.

## Steckbrett

- Über den Umschalter in der Kopfzeile (☒ Kreuz / ▦ 3 × 3-Raster) lässt sich das
  Brett zwischen Vorder- und Rückseite wechseln.
- Bauteile und Steckbrücken werden in den **Zwischenraum zwischen zwei benachbarten
  Kreuzen** gesteckt: z. B. vom rechten Loch eines Kreuzes zum linken Loch des
  nächsten Kreuzes rechts – entsprechend nach links, oben und unten. Auf der
  Vorderseite gibt es je Lücke nur die mittlere Bahn (Randloch zu Randloch). Auf
  der Rückseite können Bauteile auch in den beiden **Eck-Bahnen** stecken, also
  z. B. oben von der oberen rechten Ecke (`TR`) des linken Kreuzes zur oberen
  linken Ecke (`TL`) des rechten Kreuzes (waagerecht) bzw. entsprechend
  senkrecht von `BL` nach `TL` oder von `BR` nach `TR`. Jedes Loch nimmt
  höchstens **ein Steckbauteil** auf: Waagerechte und senkrechte Eck-Bauteile
  dürfen sich keine Ecke teilen. Beim Wechsel auf die
  Vorderseite rückt je Lücke ein Bauteil aus einer Eck-Bahn in die mittlere
  Bahn nach, sofern diese frei ist. Weitere Eck-Bauteile bleiben ohne Kontakt
  als halbtransparente, gestrichelt umrandete **Geister** an ihrer Eck-Position
  liegen: Sie werden nicht simuliert, können aber ausgewählt, gelöscht und auf
  einen freien mittleren Platz der Vorderseite gezogen werden (dort sind sie
  wieder aktiv). In der Bauteilliste steht bei ihnen **„inaktiv, nur
  Rückseite“**. Auf der Rückseite sind alle Bauteile wieder aktiv. Die Löcher
  bilden daher **kein Quadratgitter**.
- Kabel stecken in **Löchern des Bretts**, auch mehrere Kabel im selben Loch.
  Sie werden **nicht mit Steckbauteilen** geteilt: In ein Loch, in dem ein
  Bauteil steckt, lässt sich kein Kabel stecken, und ein Bauteil lässt sich
  nicht auf ein Loch mit Kabel setzen oder ziehen. Soll ein Bauteil angeschlossen
  werden, nimmt man ein anderes (freies) Loch derselben Kreuzgruppe. Auf der Rückseite dürfen Kabel auch in Mittel- und Ecklöchern
  stecken. Beim Wechsel auf die Vorderseite werden solche Kabel am nächsten
  freien Randloch derselben Kreuzgruppe dargestellt und bleiben elektrisch
  verbunden.
- Die **Flachbatterie** und die **Multimeter** sind dagegen frei platzierbare
  Geräte. Sie haben eigene Buchsen (goldfarben), an die die Kabel gesteckt
  werden – genau wie an die Löcher des Bretts.

## Bedienung

1. **Geräte setzen:** Links „Flachbatterie" oder „Multimeter" anklicken und
   frei auf dem Brett ablegen (oder direkt dorthin ziehen). Die Geräte lassen
   sich mit der Maus an jede Position verschieben. Rechts lässt sich die
   Batteriespannung einstellen und mit ↺ / ↻ die Anschlussseite drehen
   (oben / rechts / unten / links). Beim Multimeter stellt der Drehschalter
   (auch direkt anklickbar) den Bereich **V / 200 mA / 10 A / Ω** ein; die
   Buchsen heißen **COM**, **V/Ω/mA** und **10 A** (im 10-A-Bereich wird die
   10-A-Buchse benutzt, sonst COM und V/Ω/mA). Das LCD zeigt den Messwert.
   Fließen im mA-Bereich mehr als **200 mA**, aber noch nicht mehr als **400 mA**,
   zeigt das Display den Überlauf **„1   .“** an; ab mehr als **400 mA** brennt
   die Sicherung durch: Der
   mA-Bereich ist dann dauerhaft außer Betrieb und zeigt 0 mA, das Gerät trägt
   einen roten Fehlerhinweis (auch in der Bauteilliste und bei der Auswahl).
   V-, 10-A- und Ω-Bereich funktionieren weiter; ein neu platziertes Multimeter
   hat wieder eine intakte Sicherung. Kabel werden über den Geräten gezeichnet.
   Bei V-, mA- und A-Messungen zeigt das Display ein **Minuszeichen**, wenn das
   Potenzial an COM höher ist als an der Messbuchse. Im Ω-Bereich wird die
   Messung an einem **unter Spannung stehenden Bauteil** gesperrt und mit einem
   Fehlerhinweis gemeldet.
2. **Bauteil setzen:** Links Widerstand, Glühlampe, Schalter oder Steckbrücke
   anklicken und in eine Lücke zwischen zwei Kreuze klicken – oder das Bauteil
   direkt dorthin ziehen. Es gibt keine Ausrichtungs-Buttons mehr: Das Bauteil
   nimmt automatisch die Ausrichtung der nächstgelegenen Lücke an (waagerecht
   oder senkrecht), auch beim Ziehen und Verschieben. Die Vorschau ist schon in
   der endgültigen Größe und Ausrichtung sichtbar. Beim Verschieben folgt das
   Bauteil dem Cursor und **rastet erst in der Nähe eines Steckplatzes ein**
   (ca. 44 px). Ein erneuter Klick auf das gewählte Palette-Werkzeug schaltet
   es wieder ab; ein Klick auf ein bereits vorhandenes Objekt beendet das aktive
   Werkzeug ebenfalls. Solange ein Werkzeug gewählt ist, lassen sich direkt
   mehrere Exemplare setzen. Widerstände werden schmaler und mit ihrem echten
   4-Band-Farbcode gezeichnet (zwei signifikante Ziffern, Multiplikator,
   goldener Toleranzring; 0 schwarz, 1 braun, 2 rot, 3 orange, 4 gelb, 5 grün,
   6 blau, 7 violett, 8 grau, 9 weiß). Krumme Werte werden für den Farbcode auf
   zwei signifikante Stellen gerundet; der genaue Wert steht weiterhin unter
   dem Bauteil. Der Schalter ist als Schaltsymbol gezeichnet: die
   Endstücke bleiben fest, nur die mittleren 50 % öffnen und schließen. Mit dem
   Umschalter in der Kopfzeile wechselt man zwischen den beiden Brettseiten.
   Auf der Vorderseite nicht
   verwendbare Eck-Bauteile erscheinen als inaktive Geister (siehe oben) und
   können auf freie mittlere Plätze gezogen werden.
3. **Kabel ziehen:** Links „Kabel" wählen, dann ein Loch bzw. eine Buchse und
   danach das zweite Ziel anklicken – oder vom ersten Ziel zum zweiten ziehen.
   Belegte Löcher (mit Steckbauteilen) werden abgelehnt; ebenso können Bauteile
   nicht in Löcher gesetzt werden, in denen schon Kabel stecken. Mehrere Kabel
   dürfen im selben Loch oder derselben Buchse stecken. Ein Klick auf ein Gerät – etwa
   auf den Drehschalter des Multimeters – beendet das Kabelwerkzeug wieder.
   **Kabel umstecken:** Das Kabel links in der Nähe eines Endes greifen und
   dieses Ende auf eine andere Buchse bzw. ein anderes Loch ziehen; die neue
   Verbindung wird beim Loslassen übernommen.
4. **Schalten:** Den Schalter anklicken (oder rechts auf „Öffnen/Schließen").
   Sobald der Kreis geschlossen ist, fließt Strom.
5. **Beobachten:** Bewegte gelbe Punkte zeigen die Stromrichtung (standardmäßig die
   Elektronenbewegung − → +, in den Einstellungen auf technische Stromrichtung
   + → − umschaltbar); ihre **Geschwindigkeit ist proportional zur Stromstärke**
   und ihr **Abstand ist überall gleich** (ca. 26 px). Die Punkte laufen auch
   durch die **Steckbrücken** und durch die **vier Arme der Kreuze auf dem
   Brett**: In jedem Arm wird die dort tatsächlich fließende Stromstärke
   dargestellt, und Arme ohne Strom bleiben leer. In einer Reihenschaltung ist
   die Geschwindigkeit daher überall gleich – in parallelen Zweigen entsprechend
   kleiner. Auf der Rückseite laufen die Punkte entlang der horizontalen und
   vertikalen Verbindungen im 3 × 3-Lochfeld. Die Glühlampe glüht bei
   Nennspannung hell gelb und bei zu niedriger
   Spannung schwach orange-rötlich. Übersteigt die Spannung mehr als 150 % der
   Nennspannung, brennt die Lampe durch (dunkle, gesprungene Lampe mit
   sichtbarer Bruchstelle). Sie muss dann entfernt und durch eine neue ersetzt werden.
   Das Multimeter misst je nach Bereich
   Spannung, Strom oder Widerstand (im Ω-Bereich mit interner Batterie; offene
   Buchsen zeigen „OL“).
6. **Anpassen & Einstellungen:** Bauteil oder Gerät anklicken – rechts lassen sich
   Batteriespannung, Widerstand, Nennspannung der Glühlampe, Messbereich und
   Ausrichtung verändern. Über
   **⚙** in der Kopfzeile lassen sich Standardwerte für Glühlampen (Nennspannung
   4 V, Widerstand 50 Ω) und Widerstände (100 Ω), der Innenwiderstand der
   Batterie (1 Ω), die Stromrichtung sowie die Anzeige von Stromstärken und
   Beschriftungen konfigurieren (werden im Browser gespeichert). Eingefügte
   Widerstände zeigen ihren Wert immer direkt an; die linke Leiste zeigt beim
   Widerstand den eingestellten bzw. zuletzt verwendeten Wert.
7. **Speichern / Laden:** Über die Pfeil-Buttons in der Kopfzeile lässt sich die
   aktuelle Schaltung als Textdatei (`schaltung.txt`) speichern und wieder laden. Bauteile in einer Eck-Bahn werden dabei mit `bahn=-1` bzw. `bahn=1`
   gespeichert; ältere Dateien ohne dieses Feld landen in der mittleren Bahn.
8. **Schaltskizze:** Über **Schaltskizze** in der Kopfzeile öffnet sich ein Overlay
   mit einer automatisch aus der aktuellen Schaltung erzeugten Skizze. Die
   Steckbauteile behalten ihre Anordnung auf dem Brett; Batterien und Multimeter
   werden so platziert, dass alle Leitungen waagerecht oder senkrecht verlaufen.
   Widerstände erscheinen als Rechteck, Glühlampen als Kreis mit X, Batterien als
   langer/dünner Plus- und kurzer/dicker Minusstrich mit halbiertem Polabstand,
   Schalter immer offen, Steckbrücken als durchgehende Leitung und Messgeräte als
   Kreis in Lampengröße mit **V**, **A** oder **Ω** (ca. 25 % größer). Steckbauteile
   tragen Kennungen mit tiefgestellter Zahl (L₁, L₂, R₁, S₁, B₁), von links oben
   nach rechts unten nummeriert; beim Widerstand steht der Ohmwert darunter, bei
   der Batterie die Spannung. Lampen und Messgeräte haben keine weiteren
   Beschriftungen. Kreuzen sich zwei Leitungen, erhält die später gezeichnete
   einen kleinen Halbkreis (Durchmesser = halbe schmale Breite des
   Widerstandskörpers). Der Knopf **Übersichtlich anzeigen** ordnet die Bauteile neu an: Die Anordnung entspricht dann nicht mehr dem Brett, aber jedes Bauteil behält seine Verbindungen. Elektrische Netze werden als senkrechte Schienen, Bauteile in getrennten, konfliktfreien Zeilen dargestellt; alle Anschlussleitungen sind waagerecht und knickfrei. Überflüssige Leitungen (doppelte Kabel, Steckbrücken und Ketten durch leere Kreuze) entfallen. Der Wechsel dauert etwa 0,4 s und ist animiert – Bauteile und Leitungen wandern sichtbar in ihre neue Position. Mit **Wie auf dem Brett anzeigen** kehrt man zur aufbau-getreuen Ansicht zurück. Gespeichert wird die gerade gezeigte Ansicht als **SVG** oder **PNG**.
   Inaktive Geister-Bauteile auf der Vorderseite erscheinen nicht in der Skizze.
9. **Löschen & Rückgängig:** Bauteil, Gerät, Steckbrücke oder Kabel mit der **rechten
   Maustaste** anklicken oder auswählen und `Entf` drücken. Auf einem
   Touchscreen genügt ein **langes Drücken** (ca. ½ s) auf das Objekt. `Esc`
   hebt die Auswahl auf. Mit **Strg+Z** (bzw. **Strg+Y** oder **Strg+Umschalt+Z**)
   oder den Pfeil-Buttons in der Kopfzeile lassen sich Änderungen rückgängig
   machen und wiederholen. Beim Entfernen eines Geräts werden auch die an seinen
   Buchsen steckenden Kabel entfernt; bei Steckbauteilen bleiben die Kabel in
   ihren Löchern stecken (wie in der Realität) und können einzeln gelöscht
   werden.

## Fenstergröße / Touch

Das Steckbrett wird automatisch skaliert: Immer sind mindestens **6 Kreuze
nebeneinander und 4 übereinander** sichtbar (im Hochformat **4 × 6**). Die
Schrift, Bauteile und Geräte skalieren mit. Über die Knöpfe **◧ / ◨** in der
Kopfzeile lassen sich die linke Palette und die rechte Seitenleiste
ein- und ausblenden. Bei schmalen Fenstern zeigt die Palette nur noch kleine
Schaltsymbole ohne Beschriftung (Tooltips beim Hover). Kabel und Bauteile
lassen sich auf Touchscreens durch langes Drücken löschen.

## Kurzschluss

Wird die Batterie direkt – also nur über Kabel, Steckbrücken oder einen
geschlossenen Schalter – überbrückt, erkennt die Simulation einen Kurzschluss:
Kabel glühen rot, die Batterie raucht mit Warnzeichen, alle Bauteile zeigen
„⚠ Kurzschluss" und die Messwerte werden rot.

## Technik

- `circuit.js` – Gleichstrom-Solver per **Modified Nodal Analysis** (Gauß-Elimination
  mit Pivotisierung). Auf der Vorderseite sind die vier Löcher eines Kreuzes ein
  gemeinsamer Knoten, auf der Rückseite die neun Löcher des 3 × 3-Feldes (über
  die horizontalen und vertikalen Nachbarverbindungen); die Buchsen der Geräte
  sind eigene Knoten. Kabel, Steckbrücken und geschlossene
  Schalter haben 0,01 Ω, die Flachbatterie ist eine Spannungsquelle. Das
  Multimeter wird je nach Bereich als 1 MΩ (V), 1 Ω (200 mA), 0,01 Ω (10 A)
  oder als Ohmmeter mit 1,5-V-Quelle und 1-kΩ-Vorwiderstand modelliert. Ab 2 A
  gilt ein Batteriestrom als Kurzschluss. Die Lampenfarbe wird aus dem Verhältnis
  von Ist- zu Nennspannung berechnet. Die Armströme der Kreuze ergeben sich aus
  der Summe der an den vier Löchern zu- bzw. abfließenden Ströme (Kirchhoff) –
  die Summe je Kreuz ist Null.
- `app.js` – Canvas-Zeichnung der Vorder- und Rückseite (Kreuze mit 4 Löchern
  bzw. 3 × 3-Lochfelder mit Nachbarverbindungen), Bauteilplätzen zwischen den
  Kreuzen sowie der frei platzierbaren Geräte (Flachbatterie, Multimeter mit
  Drehschalter und Buchsen), Ziehen mit korrekt großem Geist-Bild, Kabel zwischen
  Löchern und Gerätebuchsen, Interaktion (inkl. Rechtsklick-Löschen), Animation
  und Messwerte.
- `schematic.js` – erzeugt die Schaltskizze als SVG: Steckbauteile auf dem
  Kreuzraster, Geräteplatzierung außerhalb des Bretts, rechtwinkliges A*-Kabel-
  routing, Bauteilkennungen und Tunnelbögen an Kreuzungen.
- `styles.css` / `index.html` – Oberfläche.

Die Dateien können beliebig kopiert werden; es gibt keine Abhängigkeiten.
