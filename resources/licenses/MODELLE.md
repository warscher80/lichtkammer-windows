# Modelle

## KI-Suche

Alle Modelle der Suche laufen auf dem PC. Fotos und Suchanfragen werden nicht hochgeladen. Beim ersten Durchlauf lädt Lichtkammer die Dateien einmal, prüft sie per SHA-256 und speichert sie lokal.

- Bildsuche: CLIP ViT-B/32, int8, 85 MB, Xenova/clip-vit-base-patch32, Lizenz MIT (OpenAI CLIP). SHA-256 `0ab0c1b3ace708e539633af1744d5a95247fe4e14d3e08ff197ef82a6cb9bd93`
- Wortsuche: sentence-transformers/clip-ViT-B-32-multilingual-v1, int8, 130 MB, Lizenz Apache-2.0. SHA-256 `fbc8fbeaa5237d96bd1bf430057c70d34de8334a463e933a5faa305f6caeed9c`
- Projektion 768 auf 512: `clip-proj.bin`, 1,5 MB, aus demselben Apache-2.0-Modell, liegt in der App.
- Wortliste: `vocab.txt` von taitolabs/usva-clip-text, Apache-2.0, 1 MB. SHA-256 `fe0fda7c425b48c516fc8f160d594c8022a0808447475c1a7c6d6479763f310c`
- Gesichter: UltraFace RFB-320, MIT, Linzaer / ONNX Model Zoo. SHA-256 `34cd7e60aeff28744c657de7a3dc64e872d506741de66987f3426f2b79f88017`
- Text im Bild: PP-OCRv4 Erkennung und Lesen, Apache-2.0, PaddleOCR über RapidOCR. SHA-256 `d2a7720d45a54257208b1e13e36a8479894cb74155a5efe29462512d42f49da9` und `48fc40f24f6d2a207a2b1091d3437eb3cc3eb6b676dc3ef9c37384005483683b`
- Schriftzeichen: `ppocr_keys_v1.txt`, Apache-2.0. SHA-256 `28b2362ad4ab2dc38769aa72feb535e3a9ddb3fd2a7585a05920e6393b1dc7f7`
- Laufzeit: ONNX Runtime, MIT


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
