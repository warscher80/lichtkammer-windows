# Modelle

## RAW und Objektive

- RAW-Entwicklung: flashraw, Lizenz MIT oder Apache-2.0. Kamera-Weißabgleich, Demosaik, Lichter-Wiederherstellung.
- Objektivprofile: lensfun-Datenbank, Creative Commons Attribution-ShareAlike 3.0. Quelle: https://github.com/lensfun/lensfun
- Lizenztext der Datenbank: `CC-BY-SA-3.0-lensfun.txt`
- Die Korrektur selbst ist eigener Code. Die LGPL-Bibliothek lensfun wird nicht mitgeliefert und nicht gelinkt.
- Test-RAW-Dateien: CC0 von raw.pixls.us, gespiegelt unter https://github.com/tellodaniel/revelraw-sample-raw-files. Sie liegen nicht im Installer.



## Windows: Entrauschen

- Datei: `nafnet-sidd-w32-fp16.onnx`
- Netz: NAFNet, „Simple Baselines for Image Restoration“ (Chen, Chu, Zhang, Sun, ECCV 2022)
- Quelle: https://github.com/megvii-research/NAFNet
- Gewichte: offizielle `NAFNet-SIDD-width32.pth`, unverändert nach ONNX umgesetzt
- ONNX-Kopie: https://huggingface.co/tomfl/obscura-models (`nafnet-sidd-w32-fp16.onnx`)
- SHA-256: `74bb136d6e78ebab8490c7db29b5bda37c270bd382a03990c66d9cc17271f581`
- Lizenz: MIT, Copyright (c) 2022 megvii-model (kommerzielle Nutzung und Weitergabe erlaubt, Copyright-Hinweis behalten)
- Lizenztext: `MIT-NAFNet.txt`
- Eingabe: RGB 0–1, Höhe und Breite Vielfache von 16. Die App kachelt das Foto.

Das Modell wird beim ersten Entrauschen einmal geladen, per SHA-256 geprüft und danach lokal gespeichert.

# Masken-Modelle

Alle hier genannten Modelle laufen auf dem Gerät. Fotos werden nicht hochgeladen.

## Windows: Motiv / Person / Hintergrund

- Datei: `u2netp.onnx`
- Netz: U²-Net small von Xuebin Qin, Zichen Zhang, Chenyang Huang, Masood Dehghan, Osmar R. Zaiane und Martin Jagersand
- Quelle der Gewichte: https://github.com/xuebinqin/U-2-Net
- ONNX-Datei: unveränderte Kopie von https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx
- SHA-256: `309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8`
- Lizenz der Gewichte: Apache License 2.0 (kommerzielle Nutzung und Weitergabe erlaubt, Lizenztext und Hinweis behalten)
- Lizenztext: `Apache-2.0-U2-Net.txt`
- Laufzeit: ONNX Runtime (`onnxruntime-node`, MIT)

Hintergrund ist die Umkehrung der Motivmaske.

## Windows: Himmel

- Datei: `skyseg_fp16.onnx`
- Netz: Himmel-Segmentierung von xiongzhu666, trainiert mit U²-Net
- Quelle: https://github.com/xiongzhu666/Sky-Segmentation-and-Post-processing
- ONNX-Kopie: https://huggingface.co/voyagerfromeast/skyseg (`skyseg_fp16.onnx`)
- SHA-256: `74d87f4a69378a610a6be662f859c38cfbdfdd75ff74bbfc54842965ed6fc9f7`
- Lizenz: MIT, Copyright (c) 2021 xiongzhu666 (kommerzielle Nutzung und Weitergabe erlaubt, Copyright-Hinweis behalten)
- Lizenztext: `MIT-SkySeg.txt`

Die Modelle werden beim ersten Gebrauch einmal geladen, per SHA-256 geprüft und danach lokal gespeichert. Ohne Netz bleibt der Himmel-Detektor aus Farbe, Lage und Struktur aktiv. Das Motiv-Modell braucht den einmaligen Download.

Nicht verwendet: BRIA RMBG und andere nicht-kommerzielle Freisteller.

## iPhone: Person / Motiv

Apple Vision auf dem Gerät:

- `VNGenerateForegroundInstanceMaskRequest` ab iOS 17
- Rückfall: `VNGeneratePersonSegmentationRequest`

Keine zusätzlichen Modell-Dateien.

## iPhone: Himmel

- Datei: `SkySegSmall.mlpackage`
- Dieselben MIT-Gewichte wie oben, Core-ML-Umsetzung von twistlabs/fotometis-sky
- Quelle: https://huggingface.co/twistlabs/fotometis-sky
- Lizenz: MIT (Gewichte xiongzhu666, Umsetzung laut Modellkarte ebenfalls MIT)
- Größe: etwa 2,5 MB, fest im App-Bundle

Schlägt das Modell fehl, greift derselbe Farb-, Lage- und Struktur-Detektor wie bisher.
