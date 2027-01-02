# Lichtkammer für Windows

Fotos sichten, mit einem Klick verschönern und sichern – die Windows-Version der Lichtkammer-App.

**Download:** [Lichtkammer-Setup.exe (neueste Version)](https://github.com/warscher80/lichtkammer-windows/releases/latest/download/Lichtkammer-Setup.exe)

Windows 10 und 11, 64 Bit. Keine weiteren Programme nötig.

## Installieren

1. `Lichtkammer-Setup.exe` herunterladen und doppelklicken.
2. Windows SmartScreen zeigt beim ersten Mal „Der Computer wurde durch Windows geschützt“, weil der Installer nicht signiert ist:
   **„Weitere Informationen“** anklicken, dann **„Trotzdem ausführen“**.
3. Lichtkammer installiert sich ohne weitere Fragen und startet. Eine Verknüpfung liegt auf dem Desktop und im Startmenü.

## So geht’s

1. **Ordner öffnen** oder **Fotos auswählen** (oder einfach einen Ordner ins Fenster ziehen).
2. **Doppelklick** auf ein Foto öffnet „Bearbeiten“.
3. Unten einen **Look** antippen (Automatik, Natürlich, Lebendig, Schwarzweiß, Film, Porträt, Landschaft, Nacht, Kühl, Warm, Dramatisch, Vintage) und mit **Stärke** dosieren.
4. Feinschliff rechts: Belichtung, Kontrast, Lichter, Tiefen, Weiß, Schwarz, Temperatur, Tönung (mit Auto-Weißabgleich), Dynamik, Sättigung, Farben einzeln (8 Farbbereiche), Klarheit, Schärfen, Rauschen, Himmel verbessern.
5. **Masken**: Himmel, Person, Hintergrund oder Pinsel antippen und den Bereich getrennt bearbeiten.
6. **Entrauschen**: ein Tipp entfernt Korn. **Schärfen** hat Radius, Detail und Maskierung, damit Himmel und Schnee glatt bleiben.
7. **RAW**: Kamera-RAW wird entwickelt. **Objektivkorrektur** richtet Verzeichnung, Vignette und Farbsäume.
8. **Beste auswählen**: Serien prüfen, Favorit behalten. **Schnee weiß** macht Schnee hell und neutral.
9. **Bibliothek**: Sterne mit 0–5, Farben mit 6–9 und L, P behalten, X aussortieren. Filter und Alben links, Tastenhilfe in der Seitenleiste.
10. **Mein Stil**: Nach etwa 20 eigenen Bearbeitungen merkt sich Lichtkammer deinen Look. Ein Tipp auf „Mein Stil“ wendet ihn an. „Warum?“ erklärt die Wahl, „Stil zurücksetzen“ fängt neu an.
11. **KI-Suche**: Die Bibliothek versteht Fotos auf diesem PC. Suche nach Inhalt („Hund“, „Berge“), nach einer benannten Person oder nach Text im Bild, auch Startnummern. Eine Startliste als CSV ist optional.
6. **Zuschneiden & Drehen**: Seitenverhältnis, Drehen um 90°, Begradigen.
7. **Alle sichern** schreibt alle behaltenen Fotos als JPEG in einen Ordner.

Zoom mit dem Mausrad, Doppelklick für 100 %, Bild mit der Maus verschieben. „Vorher/Nachher“ zeigt den Vergleich, die Taste **V** gedrückt halten zeigt das Original.

Originale werden nie verändert. Alle Einstellungen werden pro Foto gespeichert.

**Schneller Import:** Fotos erscheinen, sobald sie analysiert sind, und die App bleibt bedienbar (Fortschritt mit Restzeit oben). Die Analyse läuft auf allen Prozessorkernen; bereits bekannte Fotos (gleicher Pfad, Größe und Änderungszeit) werden aus einem Zwischenspeicher übernommen und sind sofort da.

**Updates:** Lichtkammer sucht beim Start nach einer neuen Version, lädt sie im Hintergrund und zeigt oben „Neue Version verfügbar – Jetzt neu starten und aktualisieren“. Unten rechts steht „Nach Updates suchen“, ebenso im Menü „Hilfe“.
Unscharfe Bilder und Duplikate landen automatisch unter „Aussortiert“ und lassen sich wiederherstellen.

## Entwickeln

```bash
npm install
npm run dev        # App starten
npm run test       # Unit-Tests der Bildpipeline
npm run verify     # Prüfung mit den Beispielbildern
npm run bench -- <Ordner> --workers=7   # Import-Geschwindigkeit messen (Testfotos: npm run bench:make -- <Ordner> 600)
npm run dist:win   # Installer bauen (unter Windows)
```

Der Installer wird bei jedem Push auf `main` von GitHub Actions gebaut, getestet (Rauchtest der installierten App) und als Release veröffentlicht.

Technik: Electron, React, sharp (libvips) und eine eigene Farb-Pipeline in TypeScript. RAW-Dateien werden mit flashraw aus den Sensordaten entwickelt. Herkunft der Beispielbilder: `beispiele/QUELLEN.md`.
