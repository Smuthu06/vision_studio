---
title: Vision Studio
subtitle: Benutzerhandbuch
edition: Ausgabe 1.0 · Dezember 2026
lang: de
figure: Abbildung
contents: Inhalt
file: Vision_Studio_Benutzerhandbuch_DE.pdf
description: Projekt- und Testerkonfigurationen für die Kamera-Testplattform erstellen und auf dem Prüfstand ausführen.
---

# Über dieses Handbuch

Vision Studio ist der Konfigurationseditor der Kamera-Testplattform. Damit erstellen Sie zwei
Arten von Dateien:

* eine **Projektkonfiguration** (project configuration), die ein Kameraprojekt beschreibt: seine
  Modi, Kameramodelle, Hardware, Frame-Informationen, Fehlerinjektion und I2C-Überwachung;
* eine **Testerkonfiguration** (tester configuration), die den Prüfstand für ein Projekt
  beschreibt: die Modi, Kameramodelle, Kanäle und virtuellen Kanäle, die der Prüfstand nutzt,
  im Format der Camera Test Platform (CTP).

Ist eine Testerkonfiguration vollständig, sendet Vision Studio sie an das Vision-Backend und
wechselt in den **Run-Modus**, in dem Sie den laufenden Prüfstand steuern und beobachten.

Dieses Handbuch richtet sich an Testingenieure, die diese Konfigurationen erstellen und
ausführen. Bezeichnungen von Schaltflächen, Menüs und Feldern stehen in **Fettschrift** genau
so, wie die Software sie anzeigt. Die Software selbst ist englisch, daher sind diese
Bezeichnungen in allen Ausgaben dieses Handbuchs gleich.

# Installation und Start

## Desktop- und Web-Modus

Vision Studio ist ein Programm, das auf zwei Arten läuft:

* **Desktop-Modus:** Der Editor öffnet sich in einem eigenen Fenster.
* **Web-Modus:** Das Programm stellt den Editor einem Webbrowser bereit (standardmäßig
  `http://127.0.0.1:8080/`) und öffnet den Browser. Ein Symbol im Infobereich bietet
  **Open Vision Studio in browser** und **Quit**.

Modus, Ordner und Netzwerkeinstellungen stammen aus der INI-Datei neben dem Programm
(`VisionStudio.ini` unter Windows, `vision-studio.ini` unter Linux). Befehlszeilenoptionen haben
Vorrang: `--mode web|desktop`, `--port N`, `--host H`, `--no-browser` und `--config <path>`.

## Die INI-Datei

| Abschnitt und Schlüssel | Bedeutung |
| --- | --- |
| `[app] mode` | `desktop` oder `web` |
| `[app] ui_config` | Datei mit den Auswahllisten aus **Settings** (darf auf einer Netzwerkfreigabe liegen) |
| `[app] project_dir` | Ordner, in dem Projektkonfigurationen gespeichert werden |
| `[app] tester_dir` | Ordner, in dem Testerkonfigurationen gespeichert werden |
| `[app] bitfile_dir` | FPGA-Bitdateien (`*.lvbitx`), angeboten als **Bit File** |
| `[app] datalogger_dir` | Datalogger-Dateien (`*.json`), angeboten als **Datalogger Configuration** |
| `[app] i2c_dir` | I2C-Befehlsdateien (`*.txt`), angeboten als **I2C Commands File** |
| `[app] manual_dir` | Die PDF-Handbücher für **Help › User manual** (Standard `manual`) |
| `[desktop] width`, `height`, `maximized` | Fenstergröße im Desktop-Modus |
| `[web] host`, `port`, `open_browser` | Adresse im Web-Modus. `host = 0.0.0.0` erlaubt Verbindungen anderer PCs |
| `[nats] url` | NATS-Server des Vision-Backends, z. B. `nats://127.0.0.1:4222` |
| `[nats] timeout_ms` | Wie lange **Start** auf die Antwort des Backends wartet |
| `[nats] monitor_url` | Überwachungsseite des NATS-Servers, die beim Öffnen des Programms abgefragt wird. Ohne Antwort bleibt das Programm auf dem Ladebildschirm und öffnet sich von selbst, sobald der Server läuft. Der Server braucht die Überwachung (`nats-server -m 8222`). Standard `http://<Server>:8222/varz`; leer = keine Prüfung, für einen PC, auf dem nur Konfigurationen bearbeitet werden |
| `[Topic Name] topic` | Erstes Wort jedes NATS-Topics (Vorgabe `vision`): mit `topic = xyz` gehen die Befehle an `xyz.channel.connect`, `xyz.loadTesterConfig`, … |
| `[image] shared_memory` | Shared Memory des Live-Bildes (Vorgabe `Local\SharedImageMemory`) |

Standardmäßig liegen alle Ordner im Programmordner, sodass der portable Ordner überall liegen
kann: Für `C:\AutomationTools\VisionStudio-portable\VisionStudio.exe` liegen die
Konfigurationen in `C:\AutomationTools\VisionStudio-portable\configurations\project_configuration`,
`…\tester_configuration` und `…\i2c_configuration`, die Bitdateien in
`C:\AutomationTools\VisionStudio-portable\configurations\fpga_bitfile` und die Datalogger-Dateien in
`…\datalogger_configuration`.

Pfade sind relativ zum Ordner der INI-Datei. Ist ein Wert ungültig, nennt Vision Studio die
ignorierten Zeilen in einem Dialog und verwendet dafür den Standardwert.

> **Hinweis:** Nur der PC, auf dem Vision Studio läuft, kann Dateien speichern. Kolleginnen und
> Kollegen, die den Editor im Web-Modus über das Netzwerk öffnen, können Konfigurationen
> ansehen; ihr **Save** lädt die Datei herunter.

# Der Startbildschirm

Vision Studio startet ohne geöffnete Datei. Der Startbildschirm bietet:

* **New Project** und **Open Project…** für Projektkonfigurationen;
* **New Tester** und **Open Tester…** für Testerkonfigurationen;
* die zuletzt geänderten Dateien des Projekt- und des Testerordners (ein Klick öffnet sie).

![Der Startbildschirm](images/01_start_screen.png)

**File › Close** führt zurück zum Startbildschirm. **Save**, **Validate** und **Undo** bleiben
deaktiviert, bis eine Konfiguration geöffnet ist.

# Das Hauptfenster

![Das Hauptfenster mit einer Projektkonfiguration](images/02_main_window.png)

Das Fenster hat sechs Bereiche:

1. **Symbolleiste** oben: das Menü **File**, **Save**, **Undo** / **Redo** und
   **Start**. Rechts stehen der Dateiname der geöffneten Konfiguration, die Theme-Umschaltung,
   die Schaltfläche **Details** und die Schaltfläche **Help** (**User manual**: dieses Handbuch in
   fünf Sprachen, geöffnet im Webbrowser; **Info**: Programmversion, Front-end- und Backend-Build und
   die unterstützten Backend-Plattformen; **Support**: das Supportformular Ihres Teams).
2. **Konfigurationsbaum** links. Jeder Teil der Konfiguration ist ein Knoten. Der
   **Build guide** unter dem Baum zeigt, was noch fehlt.
3. **Editor** in der Mitte. Er zeigt die Eingaben des ausgewählten Knotens. Die Pfadleiste
   darüber zeigt, wo der Knoten liegt.
4. **Detailbereich** rechts (**F1**). Er erklärt den ausgewählten Knoten und die aktuelle
   Eingabe: Bedeutung, Typ, zulässige Werte, Beispiel und den Schlüssel in der gespeicherten
   JSON-Datei.
5. **Unterer Bereich** mit den Registerkarten **Problems**, **JSON Preview** und, bei Testern,
   **Backend**.
6. **Statusleiste** unten: Speicherordner, Anzahl der Fehler und Warnungen sowie der
   Laufzustand.

## Tabelle in Projekt umwandeln

**Datei › Convert Sheet to Project…** macht aus dem **Camera Config Sheet** der Architekten ein neues Projekt.

- **Excel file (.xlsx)**: Datei ablegen oder wählen (Google Sheets: Datei › Herunterladen › Microsoft Excel).
- **Google Sheets link**: Link einfügen und **Convert** drücken. Die Tabelle wird mit dem Dienstkonto des
  Config Managers gelesen (Tabelle mit dessen E-Mail als Betrachter teilen); eine als „Jeder mit dem Link
  kann ansehen" geteilte Tabelle geht auch ohne. Dafür ist das Programm nötig (Desktop oder Web-Modus auf dessen PC).

Der Bericht nennt die gelesenen Kameramodelle und Zeilen, **Fehler** (mit Tab und Zelle, z. B. ein
Kameramodell, das im Tab Camera fehlt, ein ungültiger Hex-Wert, eine Embedded-Lines-Zeile ohne passenden
Ausgang in Frame Outputs) und **Warnungen** (z. B. ein Wert außerhalb einer weichen Auswahlliste). Ohne
Fehler öffnet **Open as new project** es ungespeichert im Editor als `<Projekt>_v<Version>.json`; es wird
wie jedes Projekt geprüft.

Abweichungen von der Spezifikation (Schema 1.0.0), damit das Projekt hier unverändert öffnet:
Reaction-Analysis-Regeln landen unter Fault Injection › Reaction Analysis der Kamera, der Frame Analysis
Worker wird als `FM Worker` gespeichert, eine PassthroughMode-Karte unter `passthroughMode`.

## Config Manager (gemeinsamer Konfigurationsspeicher)

**Datei › Config Manager…** hält versionierte Konfigurationen in einem gemeinsamen Speicher auf
Google Drive, damit alle Standorte denselben, kontrollierten Stand nutzen. Der Speicher ist ein Ordner
in einer geteilten Ablage (Shared drive):
`<Project Code> / <Project Name> / <Host Name> / <Version> / <Description>` enthält Projekt-, Tester-,
I2C- und (optional) FPGA-Bitdateien, eine `Readme.txt` und eine `manifest.json`.

| Rolle | Passwort unten | Darf |
| --- | --- | --- |
| User | keins | durchsuchen, Readme lesen, importieren |
| Super user | Super-user-Passwort | + hochladen |
| Admin | Admin-Passwort | + löschen, Passwörter ändern |

- **Import**: den Baum bis zu einer Version öffnen, Readme lesen, **Import** drücken. Die Dateien
  werden in die in der INI eingestellten Ordner kopiert (`[app] project_dir`, `tester_dir`, `i2c_dir`, `bitfile_dir`) – die Dateitabelle zeigt vorher Typ und Zielordner jeder Datei; vorhandene Dateien
  werden aufgelistet und erst nach Bestätigung ersetzt.
- **Upload**: Project Code, Project Name, Host Name, Description und Version (`1.0.0`; **Next**
  schlägt die nächste freie vor) ausfüllen, mindestens je eine Projekt-, Tester- und I2C-Datei wählen
  (**Add file** für weitere; die FPGA-Bitdatei ist optional), Readme schreiben, **Upload** drücken.
  Eine vorhandene Version kann nicht überschrieben werden. Scheitert etwas mittendrin, bleibt nichts zurück.
- **Delete** (Admin) verschiebt das Gewählte in den Drive-Papierkorb (30 Tage wiederherstellbar).
- **Passwords**: beim ersten Mal setzt jeder die Admin- und Super-user-Passwörter; danach nur ein
  Admin. Sie liegen als gesalzene Hashes im Ordner `Users` des Speichers, für alle Standorte gleich.
- Jeder Upload fügt dem Google Sheet **Configuration Index** eine Zeile hinzu (für Looker Studio);
  Löschen entfernt sie.

Einrichtung (einmal je Prüfstands-PC): ein Google-Cloud-Dienstkonto mit aktivierter Drive API, in der
geteilten Ablage als Content manager eingetragen; sein JSON-Schlüssel neben dem Programm; in der INI:

```ini
[config_manager]
credentials    = service-account.json
root_folder_id = <ID aus dem Link des Speicherordners …/folders/<ID>>
```

Die Passwortsperre schützt die Schaltflächen; wer den Speicher überhaupt erreicht, entscheidet der
Besitz der Schlüsseldatei. Der Config Manager arbeitet auf dem PC, auf dem das Programm läuft (auch im Web-Modus).

## Branding: Name und Symbol

`branding.ini` neben dem Programm (oder `--branding <Pfad>`) legt den Namen der Anwendung, die
zweite Zeile der Kopfleiste und das Logo fest. Nach einer Änderung das Programm neu starten.

```ini
[branding]
name     = ACME Camera Lab
subtitle = Bench Setup
icon     = branding/logo.png
```

| Schlüssel | Bedeutung |
| --- | --- |
| `name` | Fenstertitel, Kopfleiste, Startseite, Browser-Tab, Tray-Symbol und Meldungen (Vorgabe *Vision Studio*) |
| `subtitle` | Zweite Zeile der Kopfleiste; leer für keine (Vorgabe *Camera Configuration Editor*) |
| `icon` | Logodatei: `.png`, `.ico`, `.svg`, `.jpg`, `.gif` oder `.webp`, höchstens 2 MB, relativ zu `branding.ini`. Fenster-, Taskleisten- und Tray-Symbol brauchen `.png` oder `.ico`; die anderen Formate erscheinen nur in der Anwendung. Leer: das eingebaute Symbol |

Das Symbol von `VisionStudio.exe` selbst (im Explorer) gehört zum Programm und ändert sich nicht.

## Arbeiten mit dem Baum

Knoten werden nur über das Knotenmenü hinzugefügt, dupliziert und gelöscht. Öffnen Sie es mit
einem **Rechtsklick** auf einen Knoten oder, wenn der Baum den Tastaturfokus hat, mit
**Shift+F10**, der Menütaste oder **Insert**. Das Menü bietet nur an, was an dieser Stelle
erlaubt ist.

![Das Knotenmenü eines Kameramodells](images/03_context_menu.png)

* Mit den Pfeiltasten bewegen Sie sich im Baum, **→** und **←** klappen Knoten auf und zu.
* Ein leerer Knoten zeigt einen einzeiligen Hinweis, was sein Menü hinzufügen kann.
* Bereits vorhandene Einträge erscheinen als *already present* und können nicht zweimal
  hinzugefügt werden.

## Rückgängig, Themes und JSON-Vorschau

* **Undo** (**Ctrl+Z**) und **Redo** (**Ctrl+Y**) gelten für jede Änderung. Eingaben in einem
  Feld zählen als ein Schritt.
* Die Sonnen- und Mond-Schaltflächen wechseln zwischen hellem und dunklem Theme.
* **JSON Preview** im unteren Bereich zeigt das JSON des ausgewählten Knotens oder der ganzen
  Datei, genau so, wie **Save** es schreibt.

# Eine Projektkonfiguration erstellen

Wählen Sie **New Project** auf dem Startbildschirm oder **File › New › Project**. Ein neues
Projekt enthält nur die Projektinformationen.

1. **Projektinformationen.** Füllen Sie **Project Name**, **Version** (Form `V.x.y.z`, z. B.
   `V.1.0.0`), **Author**, **Email Address** und **Date** aus.
2. **Projektmodi.** Rechtsklick auf das Projekt, **Add Project Modes** wählen. Dann Rechtsklick
   auf **Project Modes** und **CaptureMode** und/oder **PassthroughMode** hinzufügen. Jeder Modus
   hat eine Liste von **Features**, z. B. *DataLogger*, *FaultInjection* oder *EMCfeature*.
3. **Kameramodelle.** Rechtsklick auf das Projekt, **Add Camera Models** wählen, dann
   **Add Camera Model**. Füllen Sie die Parameter aus: Modell, Bildsensor, Paketformat,
   Serializer-IC und Betriebsspannung.
4. **Hardware und Frame-Informationen.** Jedes neue Kameramodell enthält bereits die Knoten
   **Hardware** und **Frame Information**.
5. **Optional:** Fügen Sie dem Kameramodell **Fault Injection** und **I2C Monitoring** hinzu.
6. Drücken Sie **F5** zum Prüfen und **Ctrl+S** zum Speichern.

![Ein Modus und seine Features](images/04_mode_features.png)

## EMC-Parameter

Die fünf EMC-Parameter eines Kameramodells (**Imager I2C Address**, **EEPROM Length**,
**EEPROM Address(es)**, **Hash Register Address** und **Hash Length (bytes)**) werden nur
verwendet, wenn ein Projektmodus **EMCfeature** aktiviert. Ohne dieses Feature ist der Abschnitt
ausgegraut; die Werte bleiben in der Datei, werden aber nicht geprüft.

## Hardware

Rechtsklick auf **Hardware**, um für jeden Modus eine Karte hinzuzufügen:

* **Capture Hardware** (CaptureMode) hat einen Hersteller, ein Kartenmodell und einen
  **Deserializer**-IC.
* **Passthrough Hardware** (PassthroughMode) braucht einen **Deserializer** und einen
  **Serializer**-IC. Die Tabelle **GPIO Routing** verbindet GPIO-Leitungen zwischen beiden;
  **Auto 1:1** füllt sie für Sie aus.

![Passthrough-Hardware mit GPIO-Routing](images/05_passthrough_hardware.png)

Der Hersteller schränkt die Liste der Modelle ein, das Modell die Liste der ICs.

## Frame-Informationen

**Frame Information** enthält die virtuellen Kanäle der Kamera. Rechtsklick darauf und
**Add Virtual Channel** wählen. Geben Sie für jeden virtuellen Kanal Kanalnummer, Namen und
Bildratengrenzen ein und füllen Sie die Tabellen aus:

* **Frame Outputs:** eine Zeile pro Ausgang mit **Data ID**, **Format**, **Width** und
  **Height**.
* **Embedded Lines:** optionale Metadatenzeilen, z. B. ein Header.
* **Line 0 Fields:** die Felder in Zeile 0 mit Offset und Länge.

![Ein virtueller Kanal mit Frame-Ausgängen und Embedded Lines](images/06_virtual_channel.png)

## Fehlerinjektion

**Fault Injection** hat einen Unterknoten pro Projektmodus.

**Reaction Analysis** (CaptureMode) enthält Regeln. Mit einem Rechtsklick fügen Sie eine Regel
hinzu. Eine Regel hat einen Namen, eine Beschreibung, einen **Trigger** und eine
**Expectation**:

* **Trigger:** der Quell-Worker (**I2C Worker**, **FM Worker** oder **GPIO Worker**), der
  Parametername, ein Operator (**Equal to**, **Less than**, **Greater than**), ein
  Vergleichswert und die Trigger-Daten, eine I2C-Transaktion pro Zeile.
* **Expectation:** der Quell-Worker, der Parametername, der Operator, der Vergleichswert und
  ein Timeout in Millisekunden.

![Eine Reaction-Analysis-Regel](images/07_reaction_rule.png)

I2C-Werte werden als Slave-Adresse, Registeradresse und Daten geschrieben, z. B.
`0x90,0x2E,0x0E` für ein 8-Bit-Register oder `0x6C,0x4D,0x25,0x0A` für ein 16-Bit-Register.
Andere Formen ergeben eine Warnung.

**Passthrough Faults** (PassthroughMode) enthält die Fehler **Embedded Line Injection** und
**I2C Injection**. Wählen Sie eine Zeile aus, um ihre weiteren Einstellungen im Seitenbereich
neben der Tabelle zu bearbeiten.

![Passthrough-Fehler](images/08_passthrough_faults.png)

Ein Kameramodell ohne Fehler wird mit einem leeren `"faultInjection": {}` gespeichert.

## I2C-Überwachung

**I2C Monitoring** beschreibt, welche Register der Prüfstand während eines Tests liest und
prüft. Die Tabellen sind **Register Monitor**, **Error Counters** und **Temperature Monitor**.
Jeder Register-Monitor hat Slave-Adresse, Register, Maske, Erwartungswert, **Link**
(**Link A**, **Link B** oder **None**) und Bit-Modus.

![I2C-Überwachung](images/09_i2c_monitoring.png)

## Duplizieren

**Duplicate** (**Ctrl+D**) kopiert ein Kameramodell oder einen virtuellen Kanal mit allen
untergeordneten Knoten.

# Prüfung und das Problems-Fenster

Jede Änderung wird sofort geprüft, aber Vision Studio meldet sich erst, wenn eine Meldung
nützlich ist:

* Ein Feld zeigt seinen Fehler, nachdem Sie es bearbeitet oder verlassen haben.
* **Validate** (**F5**), **Save** und das Öffnen einer Datei zeigen alle verbleibenden
  Probleme.
* Die Statusleiste zeigt immer die tatsächliche Anzahl der Fehler und Warnungen.

![Ein Fehler am Feld und im Problems-Fenster](images/10_validation_problems.png)

Probleme erscheinen neben der Eingabe, rot im Baum und im Fenster **Problems**. Ein Klick auf
ein Problem springt zum genauen Feld oder zur Tabellenzelle. Der Bereich **Details** erklärt
das erwartete Format und schlägt eine Korrektur vor.

**Fehler** (rot) müssen behoben werden. **Warnungen** (gelb) weisen auf erlaubte, aber
ungewöhnliche Werte hin, z. B. einen Wert, der nicht in der Settings-Liste steht.

# Speichern und Öffnen

**Save** (**Ctrl+S**) fragt nie nach einem Dateinamen. Es schreibt
`<Project Name>_v<version>.json` in den Projektordner. Ein Projekt `sample` mit Version
`V.1.0.0` wird als `sample_v1.0.0.json` gespeichert.

* Erneutes Speichern ersetzt die geöffnete Datei ohne Rückfrage.
* Ändern Sie Namen oder Version, schreibt das nächste Speichern eine **neue** Datei und
  behält die alte. Bis dahin zeigt der Dateiname in der Symbolleiste `alt → neu`.
* Enthält der Ordner bereits eine andere Datei mit demselben Namen, fragt Vision Studio vor
  dem Ersetzen nach.
* **File › Open** listet die Konfigurationen im Ordner, neueste zuerst, mit einem Filter.
  **Browse…** öffnet eine Datei von einem beliebigen anderen Ort.
* Sie können eine `.json`-Datei auch auf das Fenster ziehen, um sie zu öffnen.
* Nicht gespeicherte Arbeit wird als Wiederherstellungsentwurf aufbewahrt. Beim nächsten
  Start bietet Vision Studio an, ihn wiederherzustellen.

# Einstellungen

**File › Settings…** (**Ctrl+,**) verwaltet die Listen hinter den Auswahllisten des Editors:

| Abschnitt | Verwendet von |
| --- | --- |
| Mode features | Project Modes › Features |
| Imagers | Camera Model › Imager |
| Camera serializers | Camera Model › Serializer IC |
| Hardware | Capture und Passthrough Hardware: Hersteller, Modell, Serializer- und Deserializer-ICs |
| Image formats | Camera Model › Packet Format und Frame Outputs › Format |
| Data types | Frame Outputs › Data ID |
| Device modes | Tester-Kameramodell › Device Mode |
| FPGA board defaults | Tester-Kameramodell › FPGA Board Defaults |
| Debayer configurations | Virtueller Tester-Kanal › Debayer Configuration |

Änderungen wirken, sobald Sie **Apply** drücken. Jede Auswahlliste endet mit
**Edit list in Settings…**, das den passenden Abschnitt öffnet. Benennen Sie einen Wert um, den
die geöffnete Konfiguration verwendet, bietet Vision Studio an, alle Verwendungen in einem
Schritt anzupassen.

## FPGA-Board-Standardwerte

Ein Eintrag pro Board: **Board Name**, SI- und SO-Referenztaktfrequenz (Hz), Anzahl der Frames
im DMA, Frame-Sync-Fenster, Frame-Sync-Toleranz (µs), LLP-FIFO-Tiefe und die
**Routing Signals** (Quelle → Ziel, z. B. `PXI_Trig1 → Start_Trig`).

![Einstellungen: FPGA-Board-Standardwerte](images/11_settings_fpga.png)

## Debayer-Konfigurationen

Jede Konfiguration hat einen Namen, Bildbreite und -höhe, ein **Input Format** und ein
**Output Format** (Bildformat, Formatparameter, Datengröße, Bittiefe pro Kanal, Big Endian),
einen Konvertierungsparameter, das bevorzugte und das alternative Gerät (GPU oder CPU) sowie
den Bildtyp.

![Einstellungen: Debayer-Konfigurationen](images/12_settings_debayer.png)

Die Listen werden in `ui_config.json` gespeichert. **Export** und **Import** übertragen sie
zwischen Installationen, **Reset to defaults** stellt die ausgelieferten Listen wieder her. Im
Web-Modus kann nur der PC, auf dem Vision Studio läuft, sie ändern; andere PCs sehen sie nur
lesend.

# Eine Testerkonfiguration erstellen

1. Wählen Sie **New Tester** auf dem Startbildschirm oder **File › New › Tester**. Vision Studio
   fragt zuerst nach der **Projektkonfiguration**, für die der Tester bestimmt ist. Wählen Sie
   sie in der Liste und drücken Sie **Create tester**.

   ![Das Projekt eines neuen Testers wählen](images/13_new_tester_pick_project.png)

2. Füllen Sie den Tester-Knoten aus: **Application Name**, **Version**, **Author**,
   **Email Address** und **Date**.
3. Rechtsklick auf den Tester, **Add Mode** wählen. Die Liste bietet die Modi des Projekts an.
   Jeder Modus kann einmal hinzugefügt werden. **Multiple Display** erscheint nur, wenn das Projekt
   die EMC-Funktion aktiviert, und nur im CaptureMode; gespeichert wird es als `multiple_display`
   (false, solange nicht eingeschaltet). Ist es eingeschaltet, zeigt das Backend die Bilder in eigenen
   Fenstern: Im Run-Modus sendet die Auswahl eines virtuellen Kanals weder Show Image noch Refresh
   Image, und Image Display zeigt kein Livebild.
4. Rechtsklick auf den Modus, **Add Camera Model** wählen. Wählen Sie das Kameramodell des
   Projekts und geben Sie die Prüfstandsdaten ein: **Device Manufacturer**, **Device Model**,
   **Device Resource** (z. B. `PXI1Slot2`), **Bit File**, **Datalogger Configuration** und
   **FPGA Board Defaults**. Der **Device Mode** ergibt sich aus dem Namen der Bitdatei.

   ![Ein Tester-Kameramodell](images/14_tester_camera.png)

5. Rechtsklick auf das Kameramodell, **Add Channel** wählen. Im PassthroughMode heißt der
   Eintrag **Add Channel Pair**: ein Eingangskanal (SI) und der Ausgangskanal (SO), an den er
   weitergeleitet wird. Jeder Kanal bringt einen **I2C Worker** mit.

   ![Ein Kanalpaar im PassthroughMode](images/15_tester_channel_pair.png)

6. Rechtsklick auf den Kanal, **Add Virtual Channel** wählen. Jeder virtuelle Kanal bringt
   einen **Frame Analysis Worker** mit.
7. Drücken Sie **F5** zum Prüfen und **Ctrl+S** zum Speichern. Die Datei heißt
   `<Application Name>_v<version>.json` und wird in den Testerordner geschrieben.

## Kanäle duplizieren

**Duplicate** (**Ctrl+D**) auf einem Kanal erstellt eine Kopie mit denselben Werten, demselben
I2C-Worker und denselben virtuellen Kanälen. Die Kopie erhält den nächsten freien Kanal
(SI0 → SI1 → SI2 …) und einen nummerierten Namen (CH0 → CH0 (1) → CH0 (2) …). Im
PassthroughMode erhält auch der Ausgang den nächsten freien SO-Kanal. Sind alle Kanäle belegt,
lehnt Vision Studio mit einer Meldung ab.

![Einen Kanal duplizieren](images/16_channel_menu_duplicate.png)

## Der I2C-Worker

Der **I2C Worker Mode** ist **Monitoring** oder **Monitoring & Checking**. Bei
**Monitoring & Checking** zeigt der Editor die **I2C Checking Config**: die **Register Monitor**,
**Error Counters** und **Temperature Monitor**, die der Worker prüft. Sie beginnen als Kopie des
I2C Monitoring des Kameramodells im Projekt und lassen sich hier für diesen Tester bearbeiten: Die
erste Änderung legt die eigene Kopie des Testers an, die in der Testerdatei gespeichert wird. Das
Projekt wird nie geändert. **Reset to project** kehrt zum I2C Monitoring des Projekts zurück.

![Der I2C-Worker mit Monitoring & Checking](images/17_i2c_worker_checking.png)

## Virtuelle Kanäle

Ein virtueller Tester-Kanal wählt einen virtuellen Kanal des Projekt-Kameramodells und eine
**Debayer Configuration** aus den Einstellungen.

![Ein virtueller Tester-Kanal](images/18_tester_vc.png)

## Was beim Speichern ergänzt wird

Eine Testerdatei ist in sich vollständig. Beim Speichern schreibt Vision Studio auch die Werte,
die bereits an anderer Stelle stehen: Hardware, Bildsensor und Frame-Informationen aus dem
Projekt; FPGA-Board-Standardwerte und Debayer-Konfigurationen aus den Einstellungen; und die
vollständigen Pfade von Bitdatei, Datalogger- und I2C-Dateien. Schlüssel einer geöffneten
Datei, die Vision Studio nicht bearbeitet, werden unverändert zurückgeschrieben.

# Einen Testlauf starten

**Start** steht in der Symbolleiste und ist nur aktiv, solange eine Testerkonfiguration geöffnet ist.
**Validate** (**F5**) und **Camera Flashing…** befinden sich im Menü **File**.

Wenn Sie **Start** drücken, wird Vision Studio:

1. warten, bis das Projekt und die Prüfstandsordner des Testers geladen sind;
2. den Start verweigern, wenn das Projekt nicht lesbar ist oder die Konfiguration Fehler hat
   (dann wird nichts gesendet);
3. die vollständige Testerkonfiguration als NATS-Anfrage auf dem Subject
   `vision.loadTesterConfig` an das Backend senden. Die Nutzlast ist genau das JSON, das Save
   schreibt.

Die Antwort erscheint auf der Registerkarte **Backend** im unteren Bereich, mit Uhrzeit,
Subject und Antwortzeit, sowie als kurze Benachrichtigung.

![Die Antwort des Backends nach Start](images/19_started_backend_tab.png)

* Eine JSON-Antwort mit `"status": "error"`, `"failed"` oder `"nok"` oder mit `"ok": false` bzw.
  `"success": false` bedeutet, dass das Backend abgelehnt hat. Ihre `message` wird angezeigt,
  und der Editor bleibt im Bearbeitungsmodus.
* Jede andere Antwort bedeutet, dass der Lauf gestartet ist. **Start** wird zu **Stop**, und
  die Statusleiste zeigt **Running**.
* Antwortet kein Backend (kein Empfänger, Zeitüberschreitung oder Server nicht erreichbar),
  meldet Vision Studio dies, und **Start** bleibt verfügbar.

**Stop** sendet `vision.stop` mit leerem Inhalt `{}` an das Backend (Antwort
`{"status":200,"data":{"status":"stopped"}}`) und beendet den Lauf. Bestätigt das Backend nicht,
endet der Lauf in Vision Studio trotzdem, und der Backend-Tab meldet es. Auch das Öffnen einer
anderen Konfiguration beendet den Lauf (ohne Nachricht an das Backend).

**Beim Schließen von Vision Studio** (Fenster oder **Quit** im Infobereich im Webmodus) wird
`vision.close` `{}` gesendet, das auch das Backend schließt. Vision Studio wartet höchstens
3 Sekunden auf die Antwort.

**Zustand des Backends.** Die Statusleiste zeigt den Zustand des Backends. Vision Studio fragt
über `vision.healthCheck` (Inhalt `{}`) beim Start, 20 Sekunden nach dem Senden von **Start** und alle 5 Minuten; ein Klick auf den Eintrag
fragt sofort. Die Antwort `{"application_active":…,"timestamp":…,"healthy":…}` erscheint so:

| Statusleiste | Bedeutung |
| --- | --- |
| Backend healthy (grün) | `application_active` und `healthy` sind true: Das Backend läuft, seine Worker sind aktiv (FPGA-Board initialisiert) |
| Backend running · workers not active (gelb) | Das Backend läuft, `healthy` ist false |
| Backend: not running (rot) | `application_active` ist false |
| Backend: no reply (rot) | keine Antwort vom NATS-Server oder vom Backend |

Der Tooltip zeigt beide Werte und den Zeitstempel des Backends. Der Backend-Tab listet manuelle
Abfragen und jede Zustandsänderung, nicht jede 5-Minuten-Abfrage.

# Run-Modus

Während ein Lauf aktiv ist, ist die Konfiguration gesperrt:

* Der Tester, der Modus und alle anderen Knoten werden ausgegraut angezeigt. Nichts kann
  hinzugefügt, dupliziert, gelöscht, rückgängig gemacht oder bearbeitet werden. Das
  Knotenmenü zeigt *Locked while running*.

![Der gesperrte Tester-Knoten im Run-Modus](images/20_run_locked_root.png)

Kameramodelle und Kanäle erhalten zusätzliche Seiten. Ihre Befehle gehen als NATS-Anfragen an
das Vision-Backend. Die Registerkarte **Backend** listet jeden Befehl mit Anfrage und Antwort des
Backends. Lehnt das Backend ab oder antwortet es nicht, nennt eine Benachrichtigung den Grund,
und der Zustand bleibt unverändert.

> **Hinweis:** **Camera Model Name** und **Channel Name** werden als `cameraModel` und
> `channel` gesendet und sind Teil der NATS-Subjects. Der Camera Model Name darf keine
> Leerzeichen, Punkte, `*` oder `>` enthalten.

## Kameramodell: Status

* **Connect All** verbindet alle Kanäle des Kameramodells (`vision.channel.connect`). Die
  Antwort enthält auch die Zeit des ersten Frames jedes Kanals.
* **Start Logging** / **Stop Logging** (`vision.logging.startStop`) und, während der
  Aufzeichnung, **Pause Logging** / **Resume Logging** (`vision.logging.pauseResume`).
* **Start Continuous Monitoring** / **Stop Continuous Monitoring** schalten die I2C-Prüfung
  jedes Kanals ein oder aus (`vision.channel.i2cCheck`, eine Anfrage pro Kanal).
* Statusanzeigen zeigen Verbindung, Aufzeichnung und Überwachung.
* **Streaming status** zeigt eine Kachel pro Kanal, unter seinem Board. Jeder virtuelle Kanal ist
  eine Zeile mit Bildrate (groß, mit dem Verlauf der letzten Minute), Frames, Größe, Bitrate und
  verlorenen Frames. Darüber zählt eine Übersicht die Kanäle nach Zustand; Farbe und Beschriftung
  der Kachel zeigen ihren Zustand:
  * **Streaming** (grün): In den letzten zwei Sekunden kamen Frame-Informationen.
  * **Dropping frames** (gelb, ▲): Der Zähler verlorener Frames ist in den letzten 10 Sekunden
    gestiegen. **Frame errors** auf der Kachel öffnet die Seite Frame Analysis Worker des
    Kameramodells.
  * **No data** (grau): seit mehr als zwei Sekunden keine Frame-Informationen; die letzten Werte
    bleiben ausgegraut stehen. **Connect** auf der Kachel verbindet den Kanal erneut.
  * **Not connected**: seit Start keine Frame-Informationen.

  Die Kanäle im Baum zeigen denselben Zustand als kleinen Punkt. **Show image** öffnet den ersten
  virtuellen Kanal des Kanals, **Channel status** seine Status-Seite. **Table** schaltet auf die
  bisherige Baumansicht (Board › Kanal › VC › Werte) um; die Wahl wird gespeichert. Vision Studio
  hört auf `vision.frameInfo.<Camera Model Name>.*` und aktualisiert die Werte bis zu zehnmal pro
  Sekunde; **Live** neben dem Titel zeigt, dass es empfängt.

![Die Status-Seite eines Kameramodells mit Live-Frame-Informationen](images/21_run_camera_status.png)

## Kameramodell: Pulse

Die Seite **Pulse** (nur Kameramodelle im CaptureMode) stellt die Pulserzeugung eines Kanals des Kameramodells ein:

* **Channel**, **Pulse Mode**, **T High** und **T Low** in Einheiten von 0,1 µs (10000 = 1 ms;
  der Wert in µs steht neben dem Feld), **SerDes ID**, **GPIO** und die zwölf
  **Output Enable**-Felder 0–11.
* **Update** sendet die Konfiguration (`vision.set.pulse.configuration`). Die Anzeige zeigt, ob
  das Backend sie als gültig angenommen hat.
* **Start** und **Stop** starten und stoppen den Puls (`vision.start.pulse`,
  `vision.stop.pulse`).

![Die Pulse-Seite eines Kameramodells](images/23_run_camera_pulse.png)

## Kameramodell: Reaction FuSa

Hat das Kameramodell des Projekts Reaction-Analysis-Regeln (**Fault Injection › Reaction
Analysis**, CaptureMode), erhält das Kameramodell des Testers einen Knoten **Reaction FuSa**, und die
Regeln werden in der Testerdatei als `reactionAnalysis` gespeichert. Im Tester sind die Regeln
schreibgeschützt: Bearbeiten Sie sie im Projekt. Ohne Projektdatei werden die im Tester gespeicherten
Regeln verwendet.

Im Run-Modus wählen Sie auf der Seite **Reaction FuSa** des Knotens eine Regel (**Reaction Rules
(FuSa)**) und einen **Channel**; die Seite zeigt die Regel (Name, Beschreibung, Trigger und
Erwartung) und prüft sie mit **Check FuSa**: `vision.channel.fusaCheck`
`{"reaction_analyzer_config":<Regel>,"channelName":"CH0","cameraModel":"Renault"}`. Die Antwort
`{"fusa_time":22,"status":"passed","data":"DEBA","code":200}` füllt **Time taken for Reaction
(FuSa Time ms)**, **Status** (mit den Daten als Bytes, z. B. `0xDE, 0xBA`) und die Leuchte **Pass_Fail** (grün bestanden, rot nicht bestanden).
Jede Prüfung erscheint im Backend-Tab.

## Kameramodell: Fault Injection (PassthroughMode)

Hat das Kameramodell des Projekts PassthroughMode-Fehler (**Fault Injection › Passthrough
Faults**), erhält ein PassthroughMode-Kameramodell des Testers einen Knoten **Fault Injection** mit
**Embedded Line Injection** und **I2C Injection**. Die Fehler sind im Tester schreibgeschützt (im
Projekt bearbeiten) und werden nicht in der Tester-Datei gespeichert. Zahlen erscheinen wie am
Prüfstand: Adressen, Data Identifier, Position und CRC-Position hexadezimal; virtueller Kanal
`0xFF` bedeutet alle virtuellen Kanäle.

Im Run-Modus:

- **Embedded Line Injection**: einen Fehler wählen und **Enable Fault** drücken:
  `vision.faultInjection.setEmbeddedLineFault`
  `{"cameraModel":"SVS","fault":{<Fehler>},"enableFault":true}`. Die Antwort `{}` markiert ihn als aktiv.
- **I2C Injection**: einen oder mehrere Fehler ankreuzen (**Select all** kreuzt alle an); die
  angekreuzten Fehler werden darunter gezeigt, **Enable** sendet sie als eine Liste:
  `vision.faultInjection.setI2CFault` `{"cameraModel":"SVS","fault":[<Fehler>, …],"enableFault":true}`.
- **Disable** sendet die aktiven Fehler erneut mit `"enableFault":false`.

Jede Anfrage und Antwort steht im Tab Backend; eine abgelehnte Anfrage lässt den Zustand unverändert
und zeigt die Meldung des Backends.

## Kameramodell: Frame Analysis Worker

Der Tab **Frame Analysis Worker** zeigt die Frame-Fehler, die der Frame-Analysis-Worker des
Backends gefunden hat. **Fetch** fragt für jeden Kanal des Kameramodells an
(`vision.errorInfo.frameErrorMonitoring` `{"cameraModel":"sample","channel":"front","option":"500"}`,
eine Anfrage pro Kanal). **Enable Auto Fetch?** wiederholt die Abfrage alle **Interval (Sec)**
Sekunden (Standard 20), solange der Tab angezeigt wird; **Clear** leert die Seite. Manuelle Abfragen
erscheinen im Backend-Tab.

Die Fehler erscheinen als **Kacheln**, eine pro Kanal:

* Die Plakette oben: **No errors** (grün), **N errors** (rot, ▲), **Failed** (die Anfrage für diesen
  Kanal ist fehlgeschlagen; die Meldung des Backends wird angezeigt) oder **Not fetched**. Über den
  Kacheln zählt eine Zusammenfassung die Kanäle mit und ohne Fehler.
* **Fehler nach Typ** (der Text vor dem Doppelpunkt, z. B. *CRC Error*), die häufigsten zuerst, mit
  Anzahl und Zeitpunkt des letzten Auftretens (Zeit dieses PCs).
* **Latest**: die fünf neuesten Einträge (Zeit und *Error: Message*); **Show all N** zeigt alle.

**Table** (oben rechts) wechselt zur Liste aller Kanäle zusammen, die neuesten zuerst: **Timestamp**
(Zeit dieses PCs), **Error** (Fehler und Meldung, z. B. *CRC Error: 26 ocurrencies in the last
second*) und **Channel**. **Tiles** wechselt zurück; die Wahl wird gespeichert.

Der Knoten **Frame Analysis Worker** eines virtuellen Kanals hat dieselbe Seite (neben seiner
Konfiguration), nur für seinen eigenen Kanal: eine Kachel.

## Kanal: Status

* **Streaming status** (oben): die Kachel dieses Kanals, wie auf der Status-Seite des
  Kameramodells. **Connect** verbindet diesen Kanal.
* **First valid frame:** die **First Frame time (ms)** des Kanals, eingetragen durch
  **Connect** und **Connect All**.
* **Camera power:** **State** (Enable oder Disable), **Execute** und die **Response** des
  Backends.
* **Send file:** Wählen Sie eine I2C-Textdatei aus dem I2C-Ordner (der vollständige Pfad wird
  angezeigt) und drücken Sie **Execute**. **Completed?** leuchtet, wenn die Datei gesendet ist; **Response**
  zeigt die Antwortbytes des Backends hexadezimal und dezimal, z. B. `0x2C (44)`.
* **Power measurements:** **Get Voltage** und **Get Current**.

![Die Status-Seite eines Kanals](images/22_run_channel_status.png)

## Kanal: I2C Transaction

Ein I2C-Lese- oder -Schreibzugriff auf dem Kanal: **Slave Address** (hex), **Mode** (8 Bit oder
16 Bit Registeradresse), **Operation** (Read oder Write), **Number of Bytes to Read**,
**Input Data** (Hex-Bytes) und **Execute**. Die Antwort des Backends erscheint unter
**Response**.

![Die Seite I2C Transaction eines Kanals](images/24_run_channel_i2c.png)

> **Hinweis:** Die Kanalbefehle verwenden diese NATS-Topics: `vision.channel.getFirstFrame`,
> `vision.channel.powerEnable` / `vision.channel.powerDisable` (je nach **State**),
> `vision.channel.sendI2CFile` (mit dem vollständigen Pfad der Datei), `vision.channel.getVoltage`,
> `vision.channel.getCurrent` und `vision.channel.sendI2C`. Die I2C-Antwort erscheint hexadezimal
> und dezimal, z. B. `0x37 (55)`.

## I2C-Worker: Messprotokoll

Im Run-Modus hat der **I2C Worker** eines Kanals die Seiten **Configuration**,
**I2C Transactions**, **Register Monitoring**, **Error Count** und **Temperature**. Sie zeigen,
was das Backend für diesen Kanal in seiner Messdatenbank protokolliert:

* **Fetch Options** (**Latest 500**, **Latest 5000**, **Latest 10000** oder **All**), **Enable Auto Fetch?** mit
  **Interval (Sec)** und **Fetch**. Jede Seite sendet eine Abfrage auf
  `vision.measurements.query_measurements` nach den Zeilen dieses Kanals (**Channel Name**) und
  zeigt sie, die neuesten zuerst. Das automatische Abrufen läuft, solange die Seite angezeigt wird.
* **I2C Transactions:** Zeitstempel, Befehl (Slave-Adresse und Register), Operation und
  Slave-Ausgabe.
* **Register Monitoring:** Zeitstempel, Befehl, Slave-Ausgabe, Fehlertext und Status.
  Fehlgeschlagene Zeilen erscheinen rot, die Zeile über der Tabelle zählt sie.
* **Error Count:** dieselben Spalten und dazu der Zählerwert.
* **Temperature:** ein Diagramm jedes Sensors über die Zeit, mit Minimal- und Maximalgrenze als
  gestrichelte Linien (Werte beim Darüberfahren), und eine Tabelle mit tatsächlicher, minimaler
  und maximaler Temperatur, Fehler und Status. Die Grenzen stammen aus der protokollierten Zeile,
  sonst aus der Zeile des **Temperature Monitor**, deren **Description** zum Sensor passt.

![Die Seite Temperature eines I2C-Workers](images/25_run_worker_temperature.png)

## Virtueller Kanal: Image Display

Im Run-Modus hat ein **virtueller Kanal** die Seiten **Configuration**, **Image Display**,
**Embedded Line Info** und **Frame Analysis**.

* **Save Image** speichert das aktuelle Bild als Bitmap, **Save Raw** als Rohdaten (Big Endian,
  `.bin`). Beides speichert das Backend im Ordner **Save to**, einem Ordner auf dem Backend-PC
  (Vorgabe `C:\log`; Vision Studio merkt sich den letzten).
* Wenn Sie im Run-Modus einen virtuellen Kanal auswählen, schaltet Vision Studio die Bildanzeige
  des Backends auf ihn um. **Show Image** tut das erneut von Hand. Ist der **Streaming Mode** des
  Kanals **Single**, folgt sofort ein **Refresh Image**, damit das Bild des neuen Kanals erscheint.
* Mit **Live** zeigt der Betrachter das Live-Bild des Backends, alle 33 ms neu gezeichnet aus
  seinem Shared Memory auf diesem PC. Breite und Höhe stammen vom virtuellen Kanal in der
  Tester-Konfiguration. Ohne **Live** sehen Sie stattdessen das zuletzt gespeicherte Bild.
* **Refresh Image** zeigt das neueste Bild, ohne es zu speichern. Es ist nur verfügbar, wenn der
  **Streaming Mode** des Kanals **Single** ist; bei **Continuous** ist es deaktiviert.
* **Save Multiple** speichert **# of Images** Bilder nacheinander im **Format** BMP, RAW oder
  BMP + RAW. Beim ersten Fehler hört es auf.
* Die gespeicherten Dateien stehen unter den Schaltflächen. Das letzte Bild erscheint im
  Betrachter, wenn Vision Studio die Datei lesen kann (auf demselben PC oder über einen
  freigegebenen Ordner).
* Werkzeuge links: **Zoom** (Klick oder Mausrad; Umschalt-Klick verkleinert), **Zeiger**
  (Pixelposition und RGB-Wert in der Zeile unter dem Bild), **Verschieben**, **Fadenkreuz**,
  **Einpassen** und **1:1**.

![Die Seite Image Display eines virtuellen Kanals](images/26_run_vc_image.png)

**Bild auslagern.** Im Run-Modus Rechtsklick auf einen virtuellen Kanal und **Pop out image**
wählen: Sein Livebild erscheint in einem eigenen Fenster (mit denselben Werkzeugen Zoom, Zeiger,
Verschieben und Fadenkreuz). Im Streaming-Modus Single hat das Fenster **Refresh Image**, im Modus
Continuous nicht. Die Anfrage läuft über das Hauptfenster und erscheint im Backend-Tab. Wird im
Hauptfenster ein anderer Kanal oder virtueller Kanal gewählt, schließt sich das Fenster; das
Kameramodell oder der eigene Kanal lassen es offen. Stop schließt es ebenfalls.

## Virtueller Kanal: Embedded Line Info

* **Get EL Info** liest die Embedded Line des aktuellen Bildes. **Response** zeigt, wie viele
  Einträge kamen. Die Tabelle hat zwei Seiten: **EL Information** (Name, Daten hexadezimal,
  berechneter Wert) und **Bitwise Monitoring** (Name, hexadezimal, binär, Fehler). Zeilen mit
  Fehlern erscheinen rot. Die Rohwerte stehen unter **EL Raw** unter der Tabelle.
* **Save to CSV** speichert die angezeigte Seite als CSV-Datei.
* **Save Lines** lässt das Backend **# of Lines** Embedded Lines ab **Position** speichern und
  zeigt seine Antwort in der Tabelle.

![Die Tabelle Bitwise Monitoring eines virtuellen Kanals](images/27_run_vc_el.png)

## Virtueller Kanal: Frame Analysis

**Frame Analysis** zeigt **FPS**, **Frame Counter**, **Width** und **Height** dieses virtuellen
Kanals aus dem Messprotokoll des Backends: jeweils die letzten 500 Werte, abgerufen alle
30 Sekunden, solange die Seite angezeigt wird (**Every 30 s**), und mit **Refresh**. Jedes Signal
hat ein eigenes Diagramm auf einer gemeinsamen Zeitachse. Beim Darüberfahren sehen Sie alle vier
Werte zu diesem Zeitpunkt. Ohne Häkchen wird das Diagramm eines Signals ausgeblendet.

![Die Seite Frame Analysis eines virtuellen Kanals](images/28_run_vc_frames.png)

> **Hinweis:** Die Befehle des virtuellen Kanals verwenden diese NATS-Topics:
> `vision.channel.frameGrab` (Save Image, Save Raw, Save Multiple), `vision.show.imageDisplay`, `vision.image.refresh`,
> `vision.image.getELInfo` und `vision.image.saveEL`. Frame Analysis fragt
> `vision.measurements.query_measurements` nach dem Record `Frame_Measurement` ab.

# Open bench

Nach **Start** wechselt die Symbolleiste zwischen drei Ansichten des laufenden Prüfplatzes:

* **Cockpit**: eine Kamerawand mit den gewählten Kanälen und eine Seitenleiste für den gewählten Kanal.
* **Classic**: der Baum und die Run-Seiten, wie unter *Run mode* beschrieben.
* **Sequence**: der Ablauf von Testsequenzen (siehe *Testsequenzen*).

**Start** öffnet immer **Classic**.

## Kanäle wählen

Beim ersten Wechsel zu **Cockpit** nach **Start** öffnet sich *Which cameras do you want to watch?*. Bis zu 4 Kanäle aus
beliebigen Kameramodellen wählen. Die Vorschau zeigt die Aufteilung: 1 Kanal füllt den Bildschirm,
2 stehen nebeneinander, 3 oder 4 nutzen ein 2 × 2-Raster. **Show channels** sendet
`vision.channel.selection` `{"cameraModel":"…","channels":[…]}` für jedes Kameramodell; die
Anfragen stehen vor dem Senden im Fenster. **Cancel** lässt die Ansicht, wie sie war, und teilt
dem Backend nichts mit. **Remember for this tester** wählt beim nächsten Mal dieselben Kanäle vor.
**Show channels** im Cockpit öffnet das Fenster jederzeit wieder.

![Kanäle für das Cockpit wählen](images/29_open_bench_picker.png)

> **Hinweis:** Derzeit schreibt das Backend ein Livebild. Der erste Kanal wird live gezeigt; die
> anderen Kacheln zeigen ihre Frame-Informationen und die Schaltfläche **Show live here**, die das
> Livebild auf diesen Kanal umschaltet (`vision.show.imageDisplay`).

## Cockpit: die Kamerawand

Jede Kachel zeigt das Bild des Kanals und darunter seine Frame-Informationen (Zustand, Größe,
Bitrate, verlorene Frames), oben die fps. Ein Klick wählt die Kachel; die Seitenleiste steuert dann
diesen Kanal:

* **Connect**, **Open viewer** und **All controls** (wechselt zu Classic, auf die Status-Seite des Kanals);
* **Camera power** ein/aus, mit Spannung und Strom, bei gesetztem Haken alle 10 Sekunden neu gemessen;
* **First valid frame** mit **Measure**;
* **I2C**: Read oder Write mit Slave-Adresse, Registermodus, Byteanzahl und Daten
  (`vision.channel.sendI2C`), die Antwort darunter.

![Die Kamerawand mit der Seitenleiste](images/30_open_bench_cockpit.png)

## Der Bildbetrachter

Ein Doppelklick auf eine Kachel (oder **Open viewer**) zeigt den Kanal in voller Größe. Die
Werkzeuge links zoomen, verschieben, passen ein und zeigen das Pixel unter dem Mauszeiger;
**Thirds grid**, **Clipping** und **Focus peaking** legen Hilfen über das Bild. Rechts: das
Histogramm, *Live quality* (Belichtung, Kontrast, übersteuerte und abgesoffene Pixel, Schärfe,
Standbild-Prüfung) sowie **Save image** / **Save RAW** (`vision.channel.frameGrab`, in den Ordner
der Image-Display-Seite des Kanals). **Camera wall** führt zurück zur Wand.

![Der Bildbetrachter](images/31_open_bench_viewer.png)

# Testsequenzen

Eine Testsequenz ist eine Liste von Schritten, die Vision Studio selbst auf dem laufenden Tester
ausführt: Strom, Verbinden, Messen, Streamen, I2C, Embedded Line, Fehlerinjektion, FuSa-Prüfungen,
Kamera-Flashing, Bildaufnahmen und Bedienerprüfungen. Jedes Ergebnis wird gegen Grenzwerte geprüft;
am Ende stehen ein Urteil und eine Ergebnisdatei. Sequenzen sind Dateien
`<sequenceId>_v<version>.sequence.json` im Sequenzordner (`[app] sequence_dir`); der Config Manager
teilt sie wie Projekte und Tester.

## Eine Sequenz schreiben

**New Sequence** auf dem Startbildschirm (oder **File › New › Sequence**) fragt nach dem Tester,
für den die Sequenz ist, und beginnt mit einem Smoke-Test für seinen ersten Kanal: Strom ein,
warten, Spannung und Strom, verbinden, 5 s streamen, Sensor-ID lesen, Bildprüfung, Bild aufnehmen
und als Aufräumschritt Strom aus. **Open Sequence…** und die Dateien auf dem Startbildschirm öffnen
eine vorhandene.

![Der Sequenzeditor](images/32_sequence_editor.png)

* **Steps** links laufen der Reihe nach; die Schritte unter **Cleanup – always runs** laufen am
  Ende, auch nach einem Fehler oder **Abort**. Einen Schritt ziehen oder mit den Pfeilen
  (**Alt+↑/↓**) verschieben. Die Schaltflächen über dem Schritt duplizieren, löschen oder
  schalten ihn ab (**On**).
* **Add** fügt hinter dem gewählten Schritt einen neuen ein. Seinen Typ wählen:

![Einen Schritt hinzufügen](images/33_sequence_add_step.png)

| Schritttyp | Was er tut |
| --- | --- |
| Hardware control | Strom ein/aus, verbinden, Spannung und Strom messen, erster gültiger Frame |
| Frame analysis | hört eine Zeit lang auf die Frame-Informationen: fps, Größe, Bitrate, verlorene Frames |
| I2C transaction | ein I2C-Lesen oder -Schreiben; prüft die gelesenen Bytes |
| Continuous monitoring | startet oder stoppt die I2C-Überwachung eines oder aller Kanäle oder prüft, was sie geloggt hat: während des Schritts oder alles seit ihrem Start |
| Logging | startet, stoppt, pausiert oder setzt das Logging eines Kameramodells fort |
| Embedded line | liest einen Eintrag der Embedded Line oder speichert Zeilen |
| Fault injection | schaltet einen Passthrough-Fehler ein oder aus |
| FuSa check | führt eine Reaktionsanalyse-Regel des Projekts aus |
| Camera flashing | SerDes, Bootloader, Löschen und Firmware, in dieser Reihenfolge |
| Snap image / Show image | speichert BMP / RAW oder zeigt einen virtuellen Kanal live |
| Operator check | eine Frage, die der Bediener mit Pass oder Fail beantwortet |
| Wait | wartet eine Anzahl Millisekunden |

Logging und Überwachung, die eine Sequenz gestartet hat, werden an ihrem Ende gestoppt, auch nach
einem Fehler oder **Abort**. Sollen sie weiterlaufen, im Startschritt **When the sequence ends** auf
**Leave it on** stellen.

* **What it does** enthält die Parameter des Schritts. Kameramodelle, Kanäle, Fehler und Regeln
  werden aus dem Tester gewählt (**Check against tester** oben).
* **Expected results**: je Ergebnis eine Bedingung (**between**, **at least**, **at most**,
  **equals**) und ihre Werte. Ein Ergebnis ohne Bedingung wird trotzdem gemessen, angezeigt und gespeichert.
* **If it fails, and details**: **On failure** (Sequenz fortsetzen oder anhalten), **Retries**,
  **Timeout (ms)**, **Requirement ID** und **Step ID**.
* **Settings**: Sequenz-ID, Titel, Version (sie bilden auch den Dateinamen), der Tester und was ein
  fehlgeschlagener Schritt standardmäßig bewirkt. **Variables**: Namen wie `cam` und `ch`, in den
  Schritten als `${cam}` verwendet.

Das Kennzeichen oben zeigt **Ready to run** oder die Anzahl der Probleme; die Probleme stehen unter
den Schritten und führen zu ihrem Schritt. **Strg+Z** / **Strg+Y** machen rückgängig und wieder
her, **Strg+S** speichert in den Sequenzordner.

## Eine Sequenz ausführen

Den Tester öffnen, **Start** drücken und **Sequence** wählen. **Open…** listet den Sequenzordner
(**Browse…** für eine andere Datei). Die Datei wird zuerst gegen den laufenden Tester geprüft: Eine
Datei mit Problemen listet sie auf und kann nicht laufen. **Edit** öffnet die Sequenz im Editor,
geprüft gegen den laufenden Tester; nach dem Speichern wird die neue Fassung geladen.
**New sequence for this tester** beginnt mit dem Smoke-Test.

**Run** startet sie. Jeder Schritt zeigt seine Dauer und wird grün (bestanden), rot
(fehlgeschlagen) oder grau (übersprungen). Während eine Sequenz läuft, warten die
Ansichtsumschaltung und **Stop**: **Pause** hält vor dem nächsten Schritt, **Abort** bricht den
aktuellen ab (die Aufräumschritte laufen trotzdem). Eine Bedienerprüfung zeigt ihre Frage mit dem
Livebild des Kanals; mit **Pass** oder **Fail** antworten, oder mit den Tasten **P** und **F**.
Ohne Antwort in der Zeit wird der Schritt übersprungen.

![Eine Bedienerprüfung während eines Laufs](images/34_sequence_prompt.png)

## Ergebnisse

Am Ende zeigt die Leiste das Urteil (**Passed**, **Failed**, **Error**, wenn ein Schritt nicht
laufen konnte, oder **Aborted**) und die Zahlen. Ein Klick auf einen Schritt zeigt seine Meldung und
jeden Messwert mit Grenzwert und **OK** / **NOK**. **Save result** schreibt
`<sequenceId>_<yyyymmdd_hhmmss>_result.json` mit jedem Schritt, seinen Messwerten, Grenzwerten und
Zeiten. **Run again** wiederholt sie.

![Ein beendeter Lauf: der fehlgeschlagene Schritt erklärt sich](images/35_sequence_result.png)

> **Hinweis:** Ein Fehler, den die Sequenz eingeschaltet und nicht wieder ausgeschaltet hat, wird
> nach den Aufräumschritten ausgeschaltet, als zusätzlicher Aufräumschritt *Switch off fault …*.
> Eine Firmware, die gerade geschrieben wird, wird nie unterbrochen: Abort wartet auf ihr Ende. Das
> vollständige Dateiformat steht in `docs/sequences.md`.

# Camera Flashing

**File › Camera Flashing…** öffnet das Flash-Fenster. Es ist nur während eines Testlaufs verfügbar
(nach **Start**) und solange keine Sequenz läuft; auch eine Sequenz kann flashen (Schritttyp *Camera flashing*). Das Fenster ist
modal: Der Editor dahinter kann erst nach dem Schließen (**×** oder **Esc**) bedient werden.

1. **SERDES Initialization.** *Select Camera Model (Board Name)* listet die Kameramodelle des
   geöffneten Testers, *Select Input Channel* danach die Kanäle dieses Modells. **Initialize
   SERDES** sendet `vision.channel.connect` `{"cameraModels":"<Modell>","channelNames":["<Kanal>"]}`.
2. **Boot Loader Configurations.** Wählen Sie das Boot-Loader-Skript (**…**, nur `.txt`) und
   drücken Sie **Flash Boot Loader**: `vision.channel.sendI2CFile`
   `{"cameraModel","channelName","filepath":"<vollständiger Pfad>"}`, Antwort `{"completed":true,"Response":[44]}`.
3. **Erase Flash memory.** Dasselbe mit dem Lösch-Skript (`.txt`) und **Erase Flash**.
4. **Flash Firmware.** Wählen Sie die Firmware (`.bin`) und drücken Sie **Flash Firmware**:
   `vision.channel.flashFW` `{"cameraModel","channelName","filepath"}`. Antwortet das Backend
   *flashing started*, folgt der Balken **Progress** den Werten `number_of_bytes_written` /
   `total_byte` aus `vision.cameraflash.progress`; `vision.cameraflash.complete`
   (`"completed?":true`) beendet ihn. Ein `error_status` mit `"status":true` markiert den
   Vorgang als fehlgeschlagen.

Die runde Leuchte neben jeder Schaltfläche zeigt das Ergebnis: schwarz = nicht ausgeführt,
gelb = läuft, grün = erledigt, rot = fehlgeschlagen oder keine Antwort. Der Meldungsbereich unten
listet jeden Schritt und jede Antwort; der Backend-Tab enthält die vollständigen Anfragen und
Antworten.

> **Hinweis:** Die Pfade werden an das Backend gesendet, das die Dateien öffnet; es müssen also
> Pfade auf dem Backend-PC sein. Im Webmodus kann ein Browser keinen Dateipfad liefern: Geben
> Sie den vollständigen Pfad ein. Die Pfade werden für das nächste Mal gespeichert. Das
> Schließen des Fensters während eines Firmware-Flashs fragt nach; das Backend flasht weiter.

# Tastenkürzel

Unter macOS verwenden Sie **Cmd** statt **Ctrl**.

| Tasten | Aktion |
| --- | --- |
| Ctrl+N (im Browser: Alt+Ctrl+N) | Neues Projekt |
| Ctrl+O | Projekt oder Tester öffnen |
| Ctrl+S | Speichern |
| Ctrl+Z / Ctrl+Y | Rückgängig / Wiederholen |
| F5 oder Ctrl+Enter | Prüfen |
| Rechtsklick, Shift+F10 oder Insert | Knotenmenü: hinzufügen, duplizieren, löschen |
| Ctrl+D | Kameramodell, virtuellen Kanal oder Kanal duplizieren |
| Del (Baum hat den Fokus) | Knoten löschen |
| ↑ ↓ ← → | Im Baum bewegen |
| F1 | Detailbereich ein- oder ausblenden |
| Ctrl+, | Einstellungen |

# Fehlerbehebung

| Symptom | Abhilfe |
| --- | --- |
| **Save** lädt die Datei herunter, statt sie zu schreiben | Sie nutzen den Web-Modus von einem anderen PC. Speichern Sie auf dem PC, auf dem Vision Studio läuft. |
| Die Statusleiste zeigt *No folder access* | Hinter der Seite läuft kein Vision-Studio-Programm. Starten Sie das Programm und öffnen Sie seine Adresse. |
| **Start** ist deaktiviert | Öffnen Sie eine Testerkonfiguration. Für Projekte ist Start nicht verfügbar. |
| Warnung *… the values saved in this file are used* (Projekt, FPGA-Board-Vorgaben, Debayer-Konfiguration) | Eine Tester-Datei enthält die Werte des Projekts, die FPGA-Board-Vorgaben und die Debayer-Konfigurationen. Fehlt auf diesem PC die Projektdatei oder der genannte Settings-Eintrag, warnt Vision Studio und verwendet die gespeicherten Werte; **Start** funktioniert trotzdem. Fügen Sie das Projekt oder den Settings-Eintrag hinzu, um diese Werte wieder zu bearbeiten. |
| *Nothing is listening* oder Zeitüberschreitung nach **Start** | Das Vision-Backend läuft nicht, oder `[nats] url` zeigt auf den falschen Server. Prüfen Sie die INI-Datei. |
| Eine Bitdatei erzeugt eine Warnung | Die Bitdatei ist für eine andere Capture-Karte oder IO-Dichte gebaut. Wählen Sie die passende Datei. |
| Ein Wert einer Auswahlliste wird als Warnung angezeigt | Der Wert steht nicht in der Settings-Liste. Fügen Sie ihn in **Settings** hinzu oder wählen Sie einen anderen Wert. |
| Der Web-Port ist beim Start belegt | Ändern Sie `[web] port` in der INI-Datei oder beenden Sie das Programm, das den Port verwendet. |
| **Streaming status** bleibt leer | Drücken Sie zuerst **Connect All**. Fehlt **Live**, prüfen Sie `[nats] url` und dass der Camera Model Name keine Leerzeichen oder Punkte enthält. |
