# Vision Studio – Camera Configuration Editor

A step-by-step builder for automotive camera test-bench project configurations, available
as a **web app** and a **native desktop app** from one codebase.

A new window contains only the **project information**. You build the rest of the
configuration by right-clicking nodes in the tree. Adding, duplicating and deleting nodes
happen only in that right-click menu; keyboard users open the same menu with
**Shift+F10**, the Menu key or **Insert**. The menu offers only the children allowed at that
point. On a leaf node it also offers its parent's additions, for example *Add Virtual
Channel* on `VC0`. Every edit
is validated live. **Save** writes JSON that follows the camera project schema.

**User manual:** in English, Simplified Chinese, German, Brazilian Portuguese and Mexican
Spanish, in [`docs/user manual`](docs/user%20manual/README.md) (HTML, with PDFs). In the app, the
**Help** button (next to Details) › **User manual** › language opens one in the default web browser,
with this program's name, logo, exe/INI name and NATS topic filled in:
* **Desktop mode:** a loopback-only server, started on first use on a random port, serves the manual,
  and the default browser opens it.
* **Web mode and `npm run dev`:** a new tab on `/api/manual/<language>`.

The manuals are read from `[app] manual_dir` (default `manual` next to the INI). The build scripts and
the installer copy them there; the dev server falls back to `docs/user manual/html`. **Help ›
Getting started video** opens `manual\video\getting_started.html` (see below). *Info* and *Support*
in the Help menu are placeholders for now.

**Manuals and getting-started video made from your program.** After building (with your
`branding.ini`), run

```bat
tools\make_docs.bat                          :: the newest exe in release\
tools\make_docs.bat --exe D:\CTP\CTP_UI.exe   :: or a given one
```

(Linux/macOS: `pip install -r tools/docs/requirements.txt`, `python -m playwright install chromium`,
`python3 tools/docs/make_docs.py`.) It starts your exe in web mode against the fake backend
(`e2e/fake_nats.py`, on the NATS topic from the exe's INI) on a sample bench, and then:

* takes every screenshot of the manual from your program, so they show your name and logo;
* builds the manuals (HTML + PDF, 5 languages) with your name, exe name and topic in the text;
* records the **getting-started video**: create a project (modes, camera model, hardware, virtual
  channel), save it, create a tester for it (camera model, channel, virtual channel), save, Start,
  Connect, run, the live image, Stop. One MP4 with **5 subtitle tracks** (English is the default;
  pick another in the player's CC menu or in VLC), SRT/VTT files, and `getting_started.html`, a
  player page with a language menu and chapters;
* writes it all to the exe's `manual\` folder (`--out` for another). `manual\GENERATED.txt` marks
  it, and a rebuild with `build-windows.bat` / `build-linux.sh` keeps it instead of copying the
  generic manuals. Options: `--langs en de`, `--skip-video`, `--skip-manual`, `--skip-pdf`, `--keep`.

**Voice:** the videos speak their subtitles with natural voices, on your PC (no cloud service): Kokoro for English,
Chinese, Portuguese and Spanish (Apache 2.0), Thorsten for German (CC0). They are downloaded once from GitHub (450 MB,
checksum verified) into `%LOCALAPPDATA%\vision-studio-voices`; `python tools\docs\voice.py samples` does that and
writes a sample of each. Each language is an audio track, and the player page switches voice and subtitles together.
`--voice male` for a male voice, `--voice windows` for the voices installed in Windows (no download, more robotic),
`--no-voice` for subtitles only. How abbreviations are said: `SPOKEN_IN` in `tools/docs/voice.py`.

It takes about 5 minutes. Needs Python 3.10+, Node.js (`npm install` once, for the fonts) and an
internet connection the first time (Python packages). Nothing is sent to a real backend.

**Browser:** the screenshots, PDFs and video are made in your installed **Chrome**, else **Edge**
(every Windows PC has it); Playwright's own Chromium is downloaded only when neither is installed.
So a company proxy that blocks that download (`SELF_SIGNED_CERT_IN_CHAIN`) doesn't matter. To pick
one: `set VS_BROWSER=msedge` (or `chrome`, `chromium`, or the full path of a `chrome.exe`) before
running `tools\make_docs.bat`.

## Why this stack

| Choice | Reason |
| --- | --- |
| **TypeScript + React** | One UI that runs in any browser and inside the desktop shell. The type system catches schema mistakes. |
| **Tauri 2** (Rust) for desktop | Uses the OS webview, so installers are about 5–10 MB instead of Electron's ~150 MB. Gives native open/save dialogs and real file writes, and has a strict permission model. Builds for Windows, macOS and Linux. |
| **Vite** | Fast dev server, and builds a static site or one self-contained `index.html`. |
| **immer** | Immutable document updates, which makes undo/redo cheap and reliable. |

The domain logic in `src/core` is plain TypeScript with no UI imports. It covers the schema,
node tree, validation, JSON round-trip and build guide, and is unit-tested on its own.

## Run it

```bash
npm install
npm run dev            # web app at http://localhost:1420 – saves into the configuration folders
npm test               # core unit tests (vitest)
npm run build          # static web app in dist/  (host on any static server / intranet)
npm run build:single   # one self-contained dist-single/index.html (open from disk or share)
```

`npm run dev` and `npm run preview` serve the same web API as the native app
(`dev/bench-api.ts`), so Save writes into the configuration folders and the tester
dropdowns list the bit file, datalogger and I2C folders. At start-up the terminal prints the
folders it uses. They come from the INI, resolved against its folder:

* `VS_INI=/path/to/vision-studio.ini npm run dev` uses that INI.
* Otherwise `release/VisionStudio/vision-studio.ini` is used if `build-linux.sh` created it.
* Otherwise `config/vision-studio.ini` is used, treated as if it were in
  `release/VisionStudio/`.

So by default the dev server and the built app both use
`release/VisionStudio/configurations/…`. These folders are in
`.gitignore`. Only the PC running the server can save (`localhost` / `127.0.0.1`). The status
bar shows the folder Save writes to, or *No folder access* when the page has no backend (a
static `dist`, a file, or the online demo).

### Linux (Ubuntu)

```bash
./build-linux.sh --deps      # first time: installs the Tauri packages with apt, then builds
./build-linux.sh             # later builds
./release/VisionStudio/vision-studio             # mode from release/VisionStudio/vision-studio.ini
./release/VisionStudio/vision-studio --mode web  # browser UI on http://127.0.0.1:8080/
```

Run the binary from `release/VisionStudio/`, not from `src-tauri/target/release/`. The INI
paths are relative to the binary's folder, so from `target/release` the folders would end up
under `src-tauri/`.

If a terminal of a snap application (for example the VS Code snap) leaks its GTK settings
(`GTK_PATH`, `GIO_MODULE_DIR`, …), older builds fail with `symbol lookup error: /snap/core20/…/libpthread.so.0`.
Vision Studio now drops these settings and restarts itself once. For older builds, start
the binary from a normal terminal instead.

The script mirrors `build-windows.bat`. It produces `release/VisionStudio/` with the binary,
`vision-studio.ini` and `ui_config.json`, and keeps an existing INI and `ui_config.json` on
rebuilds.

### Desktop

You need the Rust toolchain and the
[Tauri prerequisites](https://tauri.app/start/prerequisites/). On Windows that is WebView2,
which is preinstalled on Windows 10 and 11.

```bash
npm run desktop:dev    # native window with hot reload
npm run desktop:build  # installers in src-tauri/target/release/bundle/
```

Pushing a tag such as `v1.0.0` runs `.github/workflows/release.yml`. That workflow builds
Windows (`.msi`/`.exe`), macOS (`.dmg`, universal) and Linux (`.deb`/`.AppImage`)
installers into a draft GitHub release, and also builds the web app.

### Windows: build the exe with `build-windows.bat`

On a Windows PC with Node.js 18+, Rust 1.90+ (`rustup`, MSVC toolchain) and Visual Studio
Build Tools ("Desktop development with C++"), double-click `build-windows.bat` or run:

```bat
build-windows.bat              :: VisionStudio.exe + VisionStudio.ini (portable folder)
build-windows.bat installer    :: also the NSIS setup.exe and MSI installers
build-windows.bat skiptests    :: skip the unit tests
build-windows.bat clean        :: full rebuild
```

The script checks the prerequisites, installs packages, runs the tests and builds. It
writes:

```
release\VisionStudio\VisionStudio.exe
release\VisionStudio\VisionStudio.ini      <- settings, edit with Notepad
release\VisionStudio\README.txt
release\VisionStudio-portable.zip
release\installers\...                     (with "installer")
```

**Program name and icon (set before building).** `config\branding.ini` holds them:

```ini
[branding]
name     = ACME Camera Lab      ; product name: exe properties, installer, window title, header
icon     = branding/logo.png    ; logo inside the app (keep logo files in config\branding\)
[build]
exe_name = ACMEStudio           ; -> release\ACMEStudio\ACMEStudio.exe + ACMEStudio.ini
exe_icon = branding/logo.png    ; icon built into the exe (square PNG 512x512+, SVG or ICO);
                                ; empty = the [branding] icon when it is a PNG / SVG / ICO
```

`build-windows.bat` (and `build-linux.sh`) runs `scripts/build-branding.mjs`, which generates the
icon set with `tauri icon` and passes the name and icons to `tauri build --config`. The output
folder, zip and INI follow `exe_name`. `config\branding.ini` and `config\branding\` are copied
next to the program (a different older `branding.ini` there is kept as `branding.ini.bak`), so the
name and logo inside the app match the exe. A bad name or icon stops the build with a message.

Rebuilding keeps an existing `VisionStudio.ini` and `ui_config.json`, so your settings survive. The
`windows-portable` GitHub workflow runs this same script on a Windows runner, smoke-tests
web mode, and offers the portable folder as a download.

**Build fails with `SSL connect error … CRYPT_E_NO_REVOCATION_CHECK` while "Updating crates.io
index"?** The first build downloads the Rust packages, and some company networks block the
certificate revocation check Windows does for every HTTPS connection. Tell Cargo to skip that
check (the connection stays encrypted and the certificate is still verified), then build again:

```powershell
$env:CARGO_HTTP_CHECK_REVOKE = "false"     # this window only
# or for good: add these two lines to %USERPROFILE%\.cargo\config.toml
#   [http]
#   check-revoke = false
```

### One exe, two modes: `VisionStudio.ini`

The exe reads `VisionStudio.ini` from its own folder (template: `config/vision-studio.ini`).
Folder paths are relative to the INI's folder, and by default everything lives inside it, so the
portable folder works wherever it is placed:

```
C:\AutomationTools\VisionStudio-portable\VisionStudio.exe
C:\AutomationTools\VisionStudio-portable\VisionStudio.ini
C:\AutomationTools\VisionStudio-portable\configurations\project_configuration\   (Save, projects)
C:\AutomationTools\VisionStudio-portable\configurations\tester_configuration\    (Save, testers)
C:\AutomationTools\VisionStudio-portable\configurations\sequence_configuration\  (Save, test sequences)
C:\AutomationTools\VisionStudio-portable\configurations\i2c_configuration\       (read only)
C:\AutomationTools\VisionStudio-portable\configurations\fpga_bitfile\             (read only)
C:\AutomationTools\VisionStudio-portable\configurations\datalogger_configuration\ (read only)
```

Absolute and network paths work too. An INI from before December 2026 still holds the old
`../../configurations/…` defaults (configurations two folders above the exe): change those
lines, or replace the INI with the new template.

```ini
[app]
mode = desktop        ; desktop = own window, web = serve the editor to a browser
ui_config = ui_config.json   ; dropdown lists (File › Settings), may be a network path
project_dir = configurations/project_configuration   ; where Save writes project configurations
tester_dir = configurations/tester_configuration     ; where Save writes tester configurations
sequence_dir = configurations/sequence_configuration ; where the sequence editor saves test sequences
bitfile_dir = configurations/fpga_bitfile           ; *.lvbitx offered as Bit File (read only)
datalogger_dir = configurations/datalogger_configuration ; *.json offered as Datalogger Configuration (read only)
i2c_dir = configurations/i2c_configuration           ; *.txt offered as I2C Initialisation File (read only)
manual_dir = manual                                        ; user manuals (+ video/) for the Help menu

[desktop]
width = 1440
height = 900
maximized = false

[web]
host = 127.0.0.1      ; 0.0.0.0 lets other PCs on the network connect
port = 8080
open_browser = true
exit_when_closed = true
```

* **desktop**: the editor opens in a native window.
* **web**: the exe serves the UI embedded in it over HTTP (no extra files) and opens the
  browser. A tray icon offers *Open Vision Studio in browser* and *Quit*. Closing the last
  browser tab closes the program too, 10 s later so a reload doesn't (`exit_when_closed =
  false` keeps it running until *Quit*, e.g. when colleagues use it). Every tab keeps
  `/api/presence` open; the pop-out image window doesn't count. With
  `host = 0.0.0.0`, colleagues can open `http://<your-pc>:8080/`; allow the port in
  Windows Defender Firewall.
* **Command-line overrides:** `--mode web|desktop`, `--port N`, `--host H`,
  `--no-browser`, `--keep-running` (web mode: don't exit when the last tab closes; for
  scripts that open and close browsers), `--config <path>`.
* **Lookup order:** `--config`, then `<exe name>.ini` next to the exe, then
  `vision-studio.ini` next to the exe, then the user config folder, then the installed
  copy. Without any INI the defaults above apply.
* **Invalid values** are reported in a dialog that names the ignored lines, and the
  default is used for each one. If the web port is busy, the error says which setting to
  change.
* The installer (`installer` option) installs per user and puts `vision-studio.ini` next
  to the program, so it can be edited without admin rights.

### Tester configuration

A second kind of configuration describes the test bench used for a project. It's saved in the
Camera Test Platform format: the `cameraTester` root of `tester_configuration.schema.json`
(`src/assets/`, also in `tools/` with the validate script). **File › New** and **File › Open**
each have a *Project* and a *Tester* entry.

1. **File › New › Tester** asks for the project configuration first: a dropdown lists the JSON
   files in the project folder. *Cancel* ends the request and leaves the open document as it is.
2. Fill in the tester node: Application Name, Version, Author, Email Address and Date. The
   project you chose is shown as *Project Configuration* and can be changed later.
3. **Right-click the tester › Add Mode.** The *Mode* dropdown lists the modes of the selected
   project (the schema allows CaptureMode and PassthroughMode). Each mode can be added once.
   *Multiple Display* appears only for CaptureMode and when the project enables EMCfeature;
   `multiple_display` is always saved (false unless switched on with EMC). When on, the backend
   shows the images in its own pop-up windows: in Run mode Vision Studio sends no Show Image /
   Refresh Image on selecting a virtual channel, shows no live image and offers no Pop out image.
   PassthroughMode camera models have no Pulse page.
4. **Right-click a mode › Add Camera Model.**
5. **Right-click a camera model › Add Channel.** In PassthroughMode the entry is *Add Channel
   Pair*: an input (SI) and the output (SO) it's passed to. Each channel comes with an **I2C
   Worker**.
6. **Right-click a channel › Add Virtual Channel.** Each virtual channel comes with a **Frame
   Analysis Worker**. Neither worker can be deleted on its own.
7. **Right-click a channel › Duplicate** (or Ctrl+D). The copy has the same values, I2C worker
   and virtual channels. It gets the next free channel (SI0 → SI1 → SI2 …) and a numbered name
   (CH0 → CH0 (1) → CH0 (2) …). In PassthroughMode the output gets the next free SO channel and
   a numbered name too. When every SI (or SO) channel is in use, duplicating is refused with a
   message.

| Node | Inputs (→ key in the file) |
| --- | --- |
| Tester | Application Name (`applicationName`, also written as `serviceName`), Version, Author, Email Address, Date, Project Configuration (→ `project { name, version }`) |
| Mode | Mode, Multiple Display (`multiple_display`) |
| Camera Model | Camera Model, Camera Model Name (`name`), Device Manufacturer (`manufacturer`), Device Model, Device Mode (8in / 4in/4out / 4in; set from the bit file name), Device Resource (e.g. `PXI1Slot2`), Bit File (`fpgaBitFile`, `*.lvbitx` in `bitfile_dir`), Datalogger Configuration (`dataloggerCommands`, `*.json` in `datalogger_dir`), FPGA Board Defaults (`fpgaBoardName`) |
| Channel | Channel, Channel Name, PoC Mode (Internal / Auxiliary / None), Streaming Mode (Single / Continuous), I2C Commands File (`i2cCommands`, `*.txt` in `i2c_dir`); PassthroughMode adds the Output card (channel, name, PoC mode, I2C commands, SO CSI data lanes and data rate); Cybersecurity (enable, LV Class) |
| I2C Worker | I2C Worker Mode (Monitoring / Monitoring & Checking), Pause Time (ms); with Monitoring & Checking the panel shows the I2C Checking Config (Register Monitor, Error Counters, Temperature Monitor), editable for this tester: the first edit copies the project's I2C Monitoring into the worker, *Reset to project* drops the copy. The project is never changed |
| Virtual Channel | Virtual Channel (from the camera model's Frame Information; written as `VC<n>`), Name, Debayer Configuration (`cameraDebayer`) |
| Frame Analysis Worker | Frame Verification |

**What Save fills in.** The file is self-contained. Values that already exist elsewhere are
written when saving:

| Written | Taken from |
| --- | --- |
| `features` (EMCfeature → `EMCFeatures`), `hardwareInfo` | the project mode / the camera model's hardware for that mode (CaptureMode: manufacture, model, deserializer; PassthroughMode: also serializer and gpioRouting) |
| `operatingVoltage`, `imager`, `packetFromat`, `serializer` | the project camera model |
| `eeprom`, `imagerAddress`, `eepromHashRegAddress`, `lenghtHash` | the project camera model, when EMCfeature is enabled |
| `gpioRouting` | the camera model's Passthrough Hardware (PassthroughMode) |
| `frameInfo` | the project virtual channel |
| `i2cWorker.i2cCheckingConfig` | with Monitoring & Checking: the worker's own copy (edited in the tester, kept when the file is opened again), else the project's I2C Monitoring of the camera model; `null` with Monitoring |
| `fpgaDefaults` | Settings › FPGA board defaults: `SI_Ref_Clk_Freq_(Hz)`, `SO_Ref_Clk_Freq_(Hz)`, `Frames_on_DMA_Buffer`, `Frame_Sync_Window_(# of Frames)`, `Frame_Sync_Tolerance_(us)`, `LLP_FIFO_Depth`, and `Routing_signals` (`[{Source, Destination}]`), as in the CTP's own files |
| `debayerConfiguration` | Settings › Debayer configurations, as in the CTP's own files: `imageSize`; `inputFormat` / `outputFormat` with `dataSize`, `bitDepthPerChannel`, `useBigEndian`, `ImageFormat` and `"Image Format Settings": {Format_Parameter_1}`; `conversionParams.Conv_Param_1`; `deviceList {preferred, alternative}` |
| `channelInfo` | the channels |
| full paths of `fpgaBitFile`, `dataloggerCommands`, `i2cCommands` | the folders in the INI |

**Opening existing files.** Vision Studio opens `cameraTester` files and keeps every key it
doesn't edit, such as `fifoCommands`, `reactionAnalysis`, `monitoringCmd` and `checkingCmd`. It
writes them back unchanged. If the project or a Settings entry isn't available, the values from
the file are kept.

**Checks.**
* The file Save would write is checked against the schema all the time. Problems appear in the
  Problems panel on the node they come from, e.g. "Tester schema: testModes[0].mode must be
  one of …".
* Values must exist in the project and the folders, e.g. "Bit File '…' is not found in the
  fpga_bitfile folder".
* A bit file built for another capture card (`…_NI1486_…`) or IO density (`FPGA_8IN_…`) gives a
  warning.
* Monitoring & Checking on a camera model without I2C Monitoring (or with no monitors) in the
  project gives a warning on the I2C Worker.
* These are errors: duplicate channels, outputs or virtual channels, a non-SI input in
  PassthroughMode, and cybersecurity enabled without an LV Class.

The schema check uses a validator precompiled from `src/assets/tester_configuration.schema.json`
(the app's security policy doesn't allow compiling it at runtime). After changing the schema, run
`npm run gen:validator`; CI fails if the generated file is out of date.

To check files the way the CTP does:
`python tools/validate_tester_configuration.py <file.json> --schema tools/tester_configuration.schema.json`.

**FPGA board defaults and debayer configurations** are defined in **File › Settings** and stored
in `ui_config.json`. The tester stores the board and debayer *names*, and Save also writes their
values (`fpgaDefaults`, `debayerConfiguration`).

* **FPGA board defaults** (one entry per board): Board Name, SI/SO Reference Clock Frequency
  (Hz), # of Frames On DMA, Frame Sync Window (# of Frames), Frame Sync Tolerance (us), LLP FIFO
  Depth, and the Routing Signals (source → destination, e.g. `PXI_Trig1 → Start_Trig`).
* **Debayer configurations**:
  * Name, Image Width and Image Height.
  * An Input and an Output format, each with Image Format (`IMAGE_FORMAT_RAW/RGB/YUV`), Image
    Format Parameter, Data Size (1/2/4 bytes), Bit Depth Per Channel and Use Big Endian. The
    parameter is the Bayer mask for RAW, the channel order for RGB or the YUV layout.
  * Conversion Parameter (BT601/BT709 full/reduced range), Device Preferred / Alternative
    (`DEVICE_TYPE_GPU/CPU`) and Image Type (IMAQ).
* **Device modes**: the IO density list (8in, 4in/4out, 4in).

**Save** writes `<Application Name>_v<version>.json` into `tester_dir`, following the same rules
as projects.

### Start / Stop: sending the tester to the vision backend (NATS)

Every NATS request, reply and subscription is summarised in [`docs/nats-endpoints.md`](docs/nats-endpoints.md).

**Start** sits next to Validate. It's enabled only when a tester configuration is open; with a
project open, or nothing open, it's disabled.

Start sends the complete tester configuration as a NATS request on **`vision.loadTesterConfig`**
(`vision` is the INI's `[Topic Name] topic`, see below).
The payload is exactly the JSON that Save writes: full paths, project values and Settings. The
request goes to the NATS server in the INI:

```ini
[nats]
url = nats://127.0.0.1:4222      ; several: nats://a:4222,nats://b:4222
timeout_ms = 5000                ; how long to wait for the reply
monitor_url = http://localhost:8222/varz   ; asked before the program opens; empty = no check

[Topic Name]
topic = vision                   ; first word of every NATS topic

[image]
shared_memory = Local\SharedImageMemory   ; live image of Run mode › virtual channel › Image Display
                                          ; camera wall: the same memory for now; later one per channel, <name>_<cameraModel>_<channel>
```

* **No NATS server, no program:** the loading screen asks the server's monitoring page (`GET /varz`, server started
  with `nats-server -m 8222`) and opens the editor only after a 200 answer; until then it says that the server is not
  running and asks again every 2 s. Without `monitor_url` it is port 8222 of the server in `url`; empty = no check, for
  a PC that only edits configurations. Code: `src-tauri/src/nats_alive.rs`, `src/splash.ts`, `src/splash.css`.
* **Topic prefix:** every subject in this README is written with `vision` as its first word. The
  program replaces that word with `[Topic Name] topic`: with `topic = xyz`, Start sends on
  `xyz.loadTesterConfig`, Connect on `xyz.channel.connect`, and the frame information is read
  from `xyz.frameInfo.<camera model>.<channel>`. One word of letters, digits, `-` or `_`; an
  invalid value is reported at start-up and `vision` is used. The Backend tab and the Status pages
  show the subjects as sent.
* **Before sending:** Start waits until the tester's project and bench folders are loaded, and
  refuses (nothing is sent) while the configuration has errors.
* **Self-contained testers:** an opened tester file carries the project's values (modes, camera
  models, hardware, frame information, I2C monitoring), the FPGA board defaults (`fpgaDefaults`)
  and the debayer configurations (`debayerConfiguration`). The project file and the Settings
  entries are references: when one is missing on this PC, the field shows a warning
  ("… the values saved in this file are used") and Save and Start write the saved values
  unchanged. Without saved values (a new tester), a missing reference stays an error.
* **The reply** appears in the **Backend** tab of the bottom panel (time, subject, round-trip,
  reply pretty-printed when JSON) and in a toast. A JSON reply with `"status": "error"` /
  `"failed"` / `"nok"`, or with `"ok": false` / `"success": false`, counts as a refusal; its
  `message` (or `error`) is shown. Any other reply, including plain text, means started: the
  button becomes **Stop** and the status bar shows *Running*.
* **No reply:** "nothing is listening" (no responder), a timeout, or an unreachable server is
  reported in the same way, and Start stays available.
* **Stop** sends `vision.stop` `{}` (reply `{"status":200,"data":{"status":"stopped"}}`) and ends
  the run in the editor, also when the backend doesn't confirm. Opening another configuration
  ends it too (no message to the backend).
* **Closing Vision Studio** (window; in web mode tray *Quit* or closing the last tab) sends `vision.close` `{}`, which
  closes the backend; at most 3 s are spent waiting for the reply.
* **Backend health:** `vision.healthCheck` `{}` at start-up, every 5 minutes and when the status
  bar item is clicked, and once 20 s after Start is sent. Reply `{"application_active":…,"timestamp":…,"healthy":…}`:
  *Backend healthy* (both true; workers active = FPGA board initialized), *Backend running ·
  workers not active*, *not running* (`application_active` false) or *no reply*. The Backend tab
  lists manual checks and changes only. (Web mode answers a failed NATS request with HTTP 200
  and `{kind, message}`, so the browser console stays clean while no backend runs.)
* **Camera Flashing** (*File* menu, next to **Validate**; F5 still validates): a modal window,
  enabled only while running (after Start).

  | Control | Subject | Payload |
  | --- | --- | --- |
  | Initialize SERDES | `vision.channel.connect` | `{"cameraModels":"sample","channelNames":["front"]}` |
  | Flash Boot Loader (.txt) | `vision.channel.sendI2CFile` | `{"cameraModel","channelName","filepath"}` → `{"completed":true,"Response":[44]}` |
  | Erase Flash (.txt) | `vision.channel.sendI2CFile` | same |
  | Flash Firmware (.bin) | `vision.channel.flashFW` | `{"cameraModel","channelName","filepath"}` → `{…,"status":"flashing started"}` |

  Camera models and channels come from the open tester. Progress: subscription
  `vision.cameraflash.*`; `.progress` `{"number_of_bytes _written":23,"error_status":{"status":false,…},"total_byte":230,…}`
  drives the bar (written / total; `error_status.status` true = failed), `.complete`
  `{"completed?":true,"bytes_written":230}` ends it. A light per step (black / amber / green /
  red) and a message area; paths are remembered. Web mode: paths are typed (a browser can't give
  a file's path).

**Run mode.** After a successful Start, the editor switches to Run mode until Stop:

* **Tester, mode and the other nodes:** the configuration is shown but locked (greyed). Nothing
  can be added, duplicated, deleted, undone or edited: right-click shows *Locked while running*.

Every command is a NATS request to the vision backend. The **Backend** tab logs the request and
the reply; a refusal (`status`/`code` other than 2xx, `"error"`, `"Valid Config": false`, …) or no
reply leaves the state unchanged and is shown as a notification. `cameraModel` is the tester camera
model's **Camera Model Name**, `channel` / `channelName` the channel's **Channel Name**.

| Page | Control | Subject | Payload |
| --- | --- | --- | --- |
| Camera model › Status | Connect All | `vision.channel.connect` | `{"cameraModels":"sample","channelNames":["front","rear"]}` |
| | Start / Stop Logging | `vision.logging.startStop` | `{"cameraModel":"sample","Action":"start"}` / `"stop"` |
| | Pause / Resume Logging | `vision.logging.pauseResume` | `{"cameraModel":"sample","Action":"pause"}` / `"resume"` |
| | Start / Stop Continuous Monitoring | `vision.channel.i2cCheck`, one per channel | `{"cameraModel":"sample","channel":"front","state":true}` |
| Camera model › Pulse | Update | `vision.set.pulse.configuration` | `{"Pulse Configuration Cluster":{"T_High_0.1us":…,"T_Low_0.1us":…,"GPIO_Settings":{"SERDES_ID":…,"GPIO":…,"Output_Enable":[12 × bool]},"Pulse_Mode":…},"Cluster":{"cameraModel":…,"channelName":…}}` |
| | Start / Stop | `vision.start.pulse` / `vision.stop.pulse` | `{"cameraModel":"sample","channelName":"front"}` |
| Camera model › Reaction FuSa node (project rules from Fault Injection › Reaction Analysis, saved as `reactionAnalysis`; CaptureMode) | Check FuSa (rule + channel) | `vision.channel.fusaCheck` | `{"reaction_analyzer_config":<rule>,"channelName":"CH0","cameraModel":"Renault"}` → `{"fusa_time":22,"status":"passed","data":"DEBA","code":200}`: FuSa Time ms, Status (data as bytes: `DEBA` → `0xDE, 0xBA`), Pass_Fail light |
| Camera model › Frame Analysis Worker (also the Frame Analysis Worker node, its channel only) | Fetch (one request per channel; auto every *Interval (Sec)*, default 20) | `vision.errorInfo.frameErrorMonitoring` | `{"cameraModel":"sample","channel":"front","option":"500"}` → `{"Reply Data":[{"timeStamp","Error","Message"}],"channel","cameraModel"}`, shown as Timestamp · Error: Message · Channel, newest first |
| Channel › Status | Connect | `vision.channel.connect` | `{"cameraModels":"sample","channelNames":["front"]}` |
| | First valid frame › Execute | `vision.channel.getFirstFrame` | `{"cameraModel":"sample","channelName":"front"}` → `data["first frame"]` (ms) |
| | Get Voltage / Get Current | `vision.channel.getVoltage` / `vision.channel.getCurrent` | same → `data.voltage` (V) / `data.current` (A) |
| | Send file › Execute | `vision.channel.sendI2CFile` | `{"cameraModel":…,"channelName":…,"filepath":"<full path of the .txt>"}` → `{"completed":true,"Response":[44]}`; success lights *Completed?*, Response shows `0x2C (44)` (hex and decimal) |
| | Camera power › Execute | `vision.channel.powerEnable` / `vision.channel.powerDisable` (by State) | `{"cameraModel":"sample","channelName":"front"}` → `data.response` shown in Response |
| Channel › I2C Transaction | Execute | `vision.channel.sendI2C` | `{"i2c":[{"operation":"Read","slave":"0x5E","bit":"","data":"AC03","number_of_bits_to_read":1,"mode":"8 Bit","mask":"","expectation":"","name":""}],"cameraModel":…,"channelName":…}` → `{"response":[{…,"response":[55]}]}`, shown as `0x37 (55)` |
| Virtual channel › Image Display | Save Image / Save Raw | `vision.channel.frameGrab` | `{"cameraModels":"sample","channelName":"front","type":"Image"` or `"Raw_BigEndian","path":"c:\\log"}` → `{"status":200,"data":{"cameraModel":…,"data":[{"channel":…,"":"c:\\log\\SVS-CH0_In (10).bmp"}]}}`; the saved file is listed and the image shown |
| | Save Multiple | `vision.channel.frameGrab` × # of Images | Format BMP / RAW / BMP + RAW; one request after the other, stops at the first failure |
| | Show Image | `vision.show.imageDisplay` | `{"cameraModel":"MSIL_SVC","channelName":"CH1","virtualChannel":"Image"}` (as the CTP's own UI: key `cameraModel`, the VC's **Name**): switches the backend's image display (shared memory) to this virtual channel. Sent automatically when a virtual channel is selected in Run mode; in Single streaming mode a Refresh follows right away, so the new channel's frame is written |
| | Refresh Image | `vision.image.refresh` | `{"cameraModel":…,"channelName":…}` (key `cameraModel`, as the CTP's own UI); an image path or base64 image anywhere in the reply is shown. Enabled only when the channel's Streaming Mode is Single (disabled for Continuous) |
| Virtual channel › Embedded Line Info | Get EL Info | `vision.image.getELInfo` | `{"cameraModels":…,"channelName":…}` → `{"code":200,"response":{"EL_Response":[{"Name","EL Data","Calculated Value"}],"EL Raw":[[…]],"Bitwise Monitoring":[{"Name","Hex Value","Binary Value","Errors"}]}}` |
| | Save Lines | `vision.image.saveEL` | `{"cameraModel":…,"channelName":…,"line_position":1,"number_of _frame":1}` (keys as specified) → fills the EL table |

* **Replies** are read leniently. The specification's malformed connect reply
  `{"code":200,{"data":{…}}}`, and a reply without its opening brace, are both understood. The
  connect reply's `"first frame":[…]` fills the **First Frame time** of each channel.
* **Live frame information:** while running, Vision Studio subscribes to
  `vision.frameInfo.<Camera Model Name>.*`. Messages look like
  `{"cameraModel","channel","FrameInfo":[{vc,fps,frameCounter,imageWidth,imageHeight,FrameDropCounter,BitRate}]}`.
  * The program keeps the latest message per subject and hands it over at most every 100 ms, so
    the UI redraws ≤ 10 times a second however fast the cameras run.
  * The **Streaming status** trees show board › channel › VC_n › values. A channel without frames
    for 2 s is greyed out.
  * The desktop window gets the frames as Tauri events (`nats_subscribe`). The browser in web mode
    gets them as server-sent events from `GET /api/nats/subscribe?subject=…`, local PC only.
* **Pages:**
  * Camera model: **Configuration** (locked), **Status**, **Pulse**.
  * Channel: **Configuration**, **Status** (First valid frame, Camera power, Send file, Power
    measurements, Connect, Streaming status) and **I2C Transaction**.
  * Virtual channel: **Configuration**, **Image Display**, **Embedded Line Info** and **Frame Analysis**.
* **Live image (shared memory):** with *Live* on (default), Image Display redraws the backend's
  live image every 33 ms while the tab is shown. The backend writes it to a named shared memory
  on this PC, `[image] shared_memory` in the INI (default `Local\SharedImageMemory`; use
  `Global\…` when the backend runs as a service and lets users read it). Layout: 32-bit pixels
  `0xAARRGGBB` (bytes B, G, R, A), row after row, no header. Width and height come from the
  virtual channel in the tester configuration: `debayerConfiguration.imageSize`, else the "Image"
  frame output (`xSize` × `ySize`); the one whose size matches the shared memory is used.
  **Pop out image** (Run mode, right-click a virtual channel): the live image in a window of its own
  (desktop: a second app window; web mode: a browser pop-up). Refresh Image there only in Single
  streaming mode; it is sent by the main window (Backend tab). Selecting another channel or virtual
  channel closes it; its camera model or own channel keeps it open; Stop closes it.
  The status shows *Live* and **"image changed hh:mm:ss"**, the last time the picture
  in the memory changed: in Single streaming mode it should change after each Refresh Image (the
  backend writes one frame), in Continuous mode about 30 times a second.
  Vision Studio opens the memory read-only for each frame and closes it again, so it never keeps
  an old mapping alive when the backend re-creates it for another size. The desktop app reads it
  through the `shm_read` command, web mode through `GET /api/shm?sizes=WxH,…` (this PC only).
  Frames are sent uncompressed so the pointer's RGB value is exact: a 1632 × 1290 frame is
  8.4 MB, so the rate on slow PCs can be below 30 fps (the status shows the measured rate).
* **Image Display:** *Save to* is a folder on the backend PC (default `C:\log`, remembered). The
  saved image is shown when Vision Studio can read the file (same PC or a shared path): BMP, PNG,
  JPEG, GIF, WebP. The desktop app reads it with the fs plugin; web mode uses
  `GET /api/image?path=…` (local PC only, ≤ 128 MB). The viewer has zoom (wheel/click,
  Shift- or Alt-click out), pointer (pixel position and RGB), pan, crosshair, Fit and 1:1.
* **Embedded Line Info:** subtabs *EL Information* and *Bitwise Monitoring* (rows with errors in
  red), EL Raw collapsed below. *Save to CSV* saves the subtab shown.
* **Frame Analysis:** FPS, Frame Counter, Width and Height from the measurement log, one query
  per signal (sent together), selected by `units`:
  `SELECT * FROM measurement_data WHERE device = '<Channel Name>' AND record = 'Frame_Measurement' AND units = 'Width' ORDER BY timestamp DESC LIMIT 500;`
  with `units` = `FrameRate` (FPS), `FPGACounter` (Frame Counter), `Width`, `Height`. Rows are
  filtered by `metadata.VC` when the metadata has it. Fetched every 30 s while the tab is shown,
  and by *Refresh*. Four aligned charts with a shared time axis and a synced cursor, each signal
  can be hidden.
* **I2C worker log tabs** (Run mode): **I2C Transactions**, **Register Monitoring**,
  **Error Count** and **Temperature** (table + chart) show the backend's measurement log
  (CTP DuckDB log format, table `measurement_data`). Each tab has *Fetch Options* (Latest 500 (default) /
  Latest 5000 / Latest 10000 / All), *Enable Auto Fetch?* with *Interval (Sec)* (runs while the tab is shown) and
  *Fetch*, which sends `vision.measurements.query_measurements`
  `{"query":"SELECT * FROM measurement_data WHERE device = '<Channel Name>' AND record = '<record>' ORDER BY timestamp DESC LIMIT 500;","return_data":true}`
  with record `I2C_Transaction`, `I2C_RegisterMonitor`, `I2C_Error_Count` or `I2C_Temperature`.
  * The reply is the list of rows. `metadata` may be JSON or JSON text holding JSON (double-encoded).
  * *Fetch* (and *Refresh* in Frame Analysis) lists the query in the Backend tab: the SQL sent,
    the number of rows and the start of the reply. Auto fetch only lists failures. An empty reply
    counts as no rows.
  * The tables are virtualized, so 10 000 rows stay fast.
  * Temperature limits come from the row's `metadata.config` (`Min Limit` / `Max Limit`), else from
    the tester's Temperature Monitor row whose *Description* matches the sensor name
    (`measurement_type` without the `<device>_` prefix).
  * NATS limits a message to 1 MB by default (`max_payload`). With *All* on a long run, the backend's
    reply can exceed it.
* **I2C Transaction input:** Input Data takes hex bytes in any usual notation (`AC03`,
  `0xAC 0x03`, `AC,03`) and is sent as one hex string. Number of Bytes to Read is sent as
  `number_of_bits_to_read` (the key of the specification) for reads, 0 for writes.
* **Allowed subjects:** the program sends requests only to these subjects (`ALLOWED_SUBJECTS` in
  `src-tauri/src/nats.rs`, `TOPIC` in `src/core/vision.ts`) and subscribes only to
  `vision.frameInfo.<cameraModel>.<channel|*>`.

The request is made by the Vision Studio program (desktop window, or the local web mode; only
from the PC running it). The browser never talks to NATS directly, so the NATS server needs no
WebSocket port. `npm run dev` does the same with the `nats` npm client.

### Help › Info and Support

* **Info:** banner, application version (`src-tauri/Cargo.toml`), front-end build (date and time of the build, plus the
  commit when built from a git clone), backend build (`version` in the reply to `vision.healthCheck`) and the backend's
  hardware platforms. **Copy** puts it on the clipboard.
* **Support:** opens your form in the web browser. In the program's INI:

```ini
[help]
support_url = https://docs.google.com/forms/d/e/<form id>/viewform
backend_platforms = National Instruments, Solectrix
```

The banner picture is `banner =` in `branding.ini` (`[branding]`), e.g. `banner = branding/banner.png`, 1120 × 320 pixels.

### Open bench: Classic and the camera wall

Start opens the bench in **Classic** and asks nothing; **Cockpit** and **Sequence** are one click away in the toolbar. The configuration cannot change while running, so there is
no Configure tab: Stop returns to editing.

* **Channel picker:** the first time in a run that you choose **Cockpit**, it asks which channels to watch – at most 4, from any camera models. A preview
  shows the screen: 1 channel fills it, 2 sit side by side, 3 or 4 use a 2 × 2 grid (with 3, the fourth tile
  says *No channel chosen*). Confirming sends `vision.channel.selection`, one request per camera model
  (`{"cameraModel": "sample", "channels": ["front", "rear"]}`; `[]` for a camera model that dropped out).
  *Remember for this tester* keeps the choice on this PC. **Show channels** opens it again; **Cancel** leaves the view as it was.
* **Cockpit:** the chosen channels, each tile with its frame info: fps on top; state, width × height, bit rate,
  dropped frames and an fps sparkline in the strip under the image (always in sight, whatever the image size). **Live image:** the backend
  still writes one shared memory, `[image] shared_memory` (default `Local\SharedImageMemory`), so one tile is
  live: the first chosen channel, or the one picked with **Show live here** on another tile or opened in the
  viewer (Open bench switches the backend to it with `vision.show.imageDisplay`). Choose one channel for the
  full-screen live view. The per-channel name
  `<[image] shared_memory>_<cameraModel>_<channel>` is agreed and the readers support it; it is switched off in
  `src/ui/Cockpit.tsx` until the backend writes it. Click a tile for its side panel:
  * **Camera power** switch – only for a channel with *PoC Mode* **Internal** (otherwise the bench does not
    switch the camera power; in Classic the switch is disabled with the reason). Voltage and current, every 10 s.
  * First valid frame, Connect.
  * **I2C** Read or Write (`vision.channel.sendI2C`): slave address, 8/16-bit register, data, bytes to read.
  * **Open viewer** (or double-click the tile) and **All controls** (that channel in Classic).
* **Viewer:** one channel full size with zoom, pan, pixel readout and 1:1; overlays **Thirds grid**, **Clipping**
  (red = clipped, blue = crushed) and **Focus peaking**; an RGB histogram and live quality (exposure, contrast,
  clipped and crushed pixels, sharpness, frozen-frame check), measured on the 8-bit image shown; **Save Image**
  and **Save RAW**. **Camera wall** goes back.
* **Classic:** the tree and the Run pages of every node, as before. Cockpit and Classic are one click apart
  in the toolbar; Start always begins in Classic.
* On Start the build guide and the Details pane are hidden; Stop brings them back as they were.
* Run pages open on their first working page; **Configuration** (locked) is the last tab.
* **Camera power** is a switch (on = `powerEnable`, off = `powerDisable`). **Every 10 s** reads voltage and
  current automatically; those reads are written to the Backend tab only when they fail.

### Open bench › Sequence: test sequences

**Sequence** (next to Cockpit and Classic) runs a `*.sequence.json` on the running tester: camera power,
connect, voltage and current, frame analysis over a time, I2C read/write and monitoring, embedded line, fault
injection, FuSa checks, camera flashing, snap images, operator checks on the live image (Pass / Fail, keys P / F; no answer in time = skipped), with limits per result, retries, timeouts
and cleanup steps that always run. The file is checked against the running tester before it can run.
While it runs, the view switch and Stop wait (Pause, Abort). **Save result** writes a JSON file of every step.
A fault that the sequence leaves on is switched off when it ends; logging and monitoring that it started stop too. Format and features:
[docs/sequences.md](docs/sequences.md). The engine is `src/core/sequenceEngine.ts` (no UI, unit-tested); the page
is `src/ui/SequencePage.tsx`.

### Review: finished test runs

**Review** in the toolbar shows the test runs, with or without Start, and changes nothing on the bench. One run =
one folder: the vision backend makes it at each **Start logging** (`C:\log\test\%d_%m_%y_%H_%M_%S\`, the INI's
`[logging] root`) and names it in the reply (`data.logFolder`). In it, the backend writes its measurement log as
several DuckDB files split by size (`<name>_%d_%m_%y_%H_%M_%S.duckdb`, tables `measurement_data` and `errors`, all
channels in each file), and Vision Studio adds:

* `run.json`: manual session or sequence, tester and project as sent, operator, versions (Vision Studio and the
  backend's), sequence version and git commit; `in_progress` at Start logging, replaced at Stop logging (or Stop)
  with the end, the list of log files and the verdict, always through a temporary file and a rename;
* `sequence_results.duckdb` (sequence runs): steps, checks and the operator's decisions.

A run still being written shows as *In progress* (DuckDB lets only the writer open the file) and opens once logging
ends; one whose run.json never got its Stop shows as *Incomplete* and opens with what was written. Each run has
Overview (channels, fps, frame drops from FPGA / EL counter gaps, I2C and temperature totals), Frames, I2C, Failures,
Sequence and Files (each file's size and state; a damaged or missing file is flagged,
the rest still opens). The Rust core (`src-tauri/src/runs.rs`) attaches every file read-only to one in-memory
DuckDB, orders them by the time in their names, parses `metadata` once in a view (also when it is double-encoded),
and answers aggregates only; it also writes run.json, so a headless command line can write the same file. A sequence
should start with Start logging: the editor and Run warn when it doesn't, or when logging starts twice.

* **Camera models and channels.** One run can hold several camera models, and two of them can have a channel with the
  same name. `measurement_type` is `<CameraModel>_<Channel>_<Measurement>` (`SVC1_Front_Height`) while `device` is the
  channel only, so every row belongs to a camera model *and* a channel. The buttons above the tabs (All, a camera
  model, one of its channels) apply to every tab; several virtual channels of a channel are kept apart. Camera models
  logging into the same folder share its `run.json` (`cameras`).
* **Failed** means every status except Passed, Pass, Skipped, OK and empty; `Timeout` or `Passed;Failed` is a failure.
  The live tabs and the sequence's Continuous monitoring checks use the same rule.
* **Frames** draws one signal for all channels, stacked or in one chart, with every failed sample marked, also when a
  long run is drawn as min / max. Drag to zoom; click a point for its time, value, status, metadata and file.
* **Failures** lists the failed samples; the one picked shows the frames around it, the I2C values before, at and
  after it, and the sequence step running then. Below: dropped frames and the messages of the backend's logger.
* The result at the top (*Sequence passed*) is that of the sequence's own checks, not of the samples in the log.

The page is `src/ui/ReviewPage.tsx` with its tabs in `src/ui/ReviewTabs.tsx`; the fake backend's log writer is `e2e/fake_duckdb_log.py`.

### Sequence editor

**File › New / Open › Sequence**, the *Test sequence* card of the start screen, or **Edit** on the Sequence view.
It needs no running tester: choose a tester file, and its camera models, channels, faults and FuSa rules fill the
lists and every change is checked against it. Steps and Cleanup are reordered by dragging, the arrows or
`Alt+↑/↓`; undo / redo, duplicate (`Ctrl+D`) and `Ctrl+S` work as in the configuration editor. **Save** writes
`<Sequence ID>_v<version>.sequence.json` into `sequence_dir`. The Config Manager uploads and imports sequences
with the other files of a version (optional slot *Test Sequence*). The forms are built from the feature catalog in
`src/core/sequence.ts`; the page is `src/ui/SequenceEditor.tsx`, its document `src/core/sequenceDoc.ts`.

### Saving and opening: the project folder

**Save** never asks for a file name. It writes `<Project Name>_v<version>.json` into the
project folder, `[app] project_dir` of the INI (default
`configurations/project_configuration`, resolved against the INI's folder and created
on the first save).

* **The name:** project `sample` with version `V.1.0.0` gives `sample_v1.0.0.json`.
  Characters Windows doesn't allow in file names become `_`.
* **Saving again** replaces the file that is open, without asking.
* **Another version:** if you change the project name or version, the next Save writes a
  new file and keeps the old one. The file chip in the toolbar shows `old → new` until then.
* **Replacing a different file:** if the folder already has a file with that name and it
  isn't the one you opened, Vision Studio asks before replacing it.
* **File › Open** lists the configurations in the folder, newest first, with a filter.
  *Browse…* opens a file from anywhere else; saving it then writes into the project folder.

| | Desktop | Web mode, on the PC running Vision Studio | Web mode, another PC / plain browser |
| --- | --- | --- | --- |
| Save | Writes to the project folder | Writes to the project folder | Downloads `<project>_v<version>.json` |
| Open | Folder list + *Browse…* | Folder list + *Browse…* (browser file picker) | Folder list (web mode) / file picker |
| Close with unsaved changes | Confirmation dialog | Browser "leave page" prompt | Browser prompt |

The folder is only reachable by plain file names (no paths), files are written atomically,
and the web API refuses saves from other PCs, the same rule as for `ui_config.json`. Code:
`src-tauri/src/projects.rs`, `src/core/filename.ts`.

In both versions you can drag a `.json` file onto the window to open it. Unsaved work is
autosaved as a recovery draft, and you're offered a restore the next time you open the app.

## Using it

Vision Studio starts with nothing open. The **start screen** offers **New / Open Project** and
**New / Open Tester**, lists the most recent files of the project and tester folders (click one to
open it), and can open the sample project. **File › Close** returns to it. Save, Validate and Undo
are disabled until a configuration is open.

1. **Project information.** Fill in name, version (`V.x.y.z`), author, email and date. Fields
   show inline errors as you type.
2. Right-click the project and choose **Add Project Modes**. Then right-click *Project Modes*
   and add `CaptureMode` and/or `PassthroughMode`, and toggle their features.
3. Right-click the project and choose **Add Camera Models**. Then **Add Camera Model** and
   fill in its parameters.
4. A new camera model comes with **Hardware** and **Frame Information**:
   * **Hardware:** add the boards. Capture Hardware has a deserializer only. Passthrough Hardware
     needs a deserializer and a serializer, and *Auto 1:1* adds GPIO routing.
   * **Frame Information:** add the virtual channels, frame outputs and embedded lines.
   * Optionally add **Fault Injection** and **I2C Monitoring** (Link: Link A, Link B or None).

   Fault Injection has one sub-node per project mode:
   * **Reaction Analysis** (CaptureMode) holds the rules; right-click it to add one. Each rule has
     a name, a description, a **Trigger** and an **Expectation**:
     * **Trigger:** source worker (I2C, Frame Analysis = `FM Worker`, GPIO), parameter name,
       operator (Equal to / Less than / Greater than), comparison value, and trigger data with one
       I2C transaction per line.
     * **Expectation:** source worker, parameter name, operator, comparison value, and timeout (ms).
   * **Passthrough Faults** (PassthroughMode) holds the embedded-line and I2C faults.

   It is saved as `"faultInjection": { "reaction_analysis": [ { "faultName", "description",
   "trigger": {…}, "expectation": {…} } ], "embeddedLine": […], "i2c": […] }`, and a camera model
   without faults gets `"faultInjection": {}`. I2C values are slave address, register address and
   data, for example `0x90,0x2E,0x0E` (8-bit register) or `0x6C,0x4D,0x25,0x0A` (16-bit register).
   Other formats get a warning.
5. Press **F5** to validate and **Ctrl+S** to save to `<project>_v<version>.json` in the
   project folder. New, Open and Open sample project are in the **File** menu.

The **Build guide** in the sidebar tracks these steps with a progress bar. Clicking a step
selects the node that needs work and opens its right-click menu, or jumps to the node
that needs fixing. The guide folds away once everything is done. Empty nodes show a
one-line hint listing what their right-click menu can add.

**Validation stays quiet until it's useful.** A new project doesn't open in red:
* A field shows an error once you've edited it or moved past it.
* Every remaining issue appears when you press **F5** (Validate) or **Save**, and whenever
  you open an existing file.
* The status bar always shows the true totals.
* Field and cell problems are marked next to the input. The banner at the top of an editor
  is reserved for findings that belong to no single input, such as a missing hardware board
  for an enabled mode.

**EMCfeature.** A built-in mode feature. Its five EMC parameters are editable and
validated only while **any** project mode enables EMCfeature:
* Imager I2C Address
* EEPROM Length
* EEPROM Address(es)
* Hash Register Address
* Hash Length (bytes)

They sit in a separate *EMC parameters* section of the Camera Model editor.

When the feature is off:
* The section is greyed out and explains how to enable it (*Enable it in Project
  Modes*).
* The values are kept in the JSON, because the schema requires those keys, but they aren't
  checked.

In Settings › Mode features, EMCfeature is locked (it can't be renamed or removed), and it's
added automatically to older `ui_config.json` files. Gating works per field through
`FieldSpec.requiresFeature`, so further feature-dependent inputs only need that one
property.

**Settings (File › Settings…, Ctrl+,).** Manages the lists behind the editor's dropdowns:

| Section | Feeds |
| --- | --- |
| Mode features | Project Modes › Features |
| Imagers | Camera Model › Imager |
| Camera serializers | Camera Model › Serializer IC |
| Hardware: Manufacturer → Model → Serializer / Deserializer ICs | Capture / Passthrough Hardware (cascading: the manufacturer narrows the models, the model narrows the ICs) |
| Image formats | Camera Model › Packet Format, Frame Outputs › Format |
| Data types | Frame Outputs › Data ID (shown as `0x2A – RAW8`) |

* Changes apply to the dropdowns and to validation as soon as you press **Apply**. Every
  dropdown ends with *Edit list in Settings…*, which opens the matching section.
* If you rename a value the open configuration uses, Vision Studio offers to update those
  uses in one undoable step. Each row shows how often its value is used.
* A value outside the list is an **error** for features and image formats, which were
  always fixed lists. For the other lists it's a **warning**, so older files still open.
* **Where the lists live:** `ui_config.json`, next to the exe. The INI line
  `[app] ui_config = ui_config.json` sets the path; it's resolved against the INI's folder
  and can be a shared network file. The template is `config/ui_config.json`, and a unit
  test keeps it equal to the built-in defaults. A missing file is created from the current
  lists on the first start.
  * **Desktop mode** reads and writes the file through the native app.
  * **Web mode** serves it as `GET /api/ui-config`. `PUT` is accepted only from the PC
    running the exe (loopback address and a loopback `Host` header). Other PCs see the
    lists read-only.
  * **Without the exe** (dev server, static hosting) the lists are kept in the browser.
* **Safe saving:**
  * Saves are atomic.
  * Invalid JSON is reported with its line and column, and the file isn't overwritten
    unless you Apply.
  * If someone else saved the file while you were editing, you choose between
    *Replace with mine* and *Load their version*.
* **Export** and **Import** copy lists between installations, and **Reset to defaults**
  restores the shipped lists. The core logic is in `src/core/catalog.ts` and
  `src-tauri/src/ui_config.rs`.

**Details pane (right side, F1).** It documents the selected node and every one of its inputs:
* For each node: what it represents, where it sits in the saved JSON (for example
  `project.cameraModels[0].hw[1].passthroughMode`), which child nodes it can contain, and its
  validation status.
* For each field and table column: a full description, its type, whether it's required, its
  range or allowed values, format, default, unit, an example and practical tips. It also
  shows the input's current value, any validation messages and its exact JSON key.
* Click into any field or table cell and the pane shows that input's documentation at the
  top. The full list of inputs is one click away under *All inputs on this node*. There, a
  filter box searches all inputs, and double-clicking an entry (or *Go to input*) jumps to
  it. Drag the pane's left edge to resize it.
* While the pane is open, the form drops its grey helper lines so the descriptions aren't
  shown twice.

The texts live in `src/core/docs.ts`. Type, range and allowed values are generated from the
same specs the validator uses, so they always match. A unit test fails if any field or
column is left undocumented.

Other features:
* Undo/redo; consecutive keystrokes in one field merge into a single undo step.
* Duplicate camera models and virtual channels.
* Wide tables (fault injection, I2C monitoring) show their key columns in the grid. The
  remaining settings of the selected row appear in a drawer beside the grid, or below it
  when the editor is narrow.
* A Problems panel; clicking a problem jumps to the exact field or table cell.
* A JSON preview of the selected node or the whole file.
* Dark and light themes.
* Keyboard-only use: arrow keys move through the tree, Shift+F10 opens the context menu,
  Insert opens the add menu.

### Assistant (F2): how-to answers, no AI

The panel has two tabs: **UI Assistant**, described here, and **I2C Assistant** (next section).

**Help › Assistant**, the speech-bubble button in the toolbar, or **F2** opens a panel on the
right. Type a question ("how do I read a register", "1st frame time", "flash firmware") and press
Enter. The answer has numbered steps; **Show me** selects the node in the tree, opens the Run page
or window, and highlights the control. With an empty question it suggests answers for what is
selected and lists all topics.

It works offline and has no AI: questions are matched against a local knowledge base with
weighted keywords, synonyms ("1st" = "first", "reg" = "register", "fps" = "frame rate"), simple
word endings and typo tolerance ("frist frame" finds "first frame"). Nothing leaves the PC.

* **Built-in answers:** `src/core/assistantKb.json` (44 answers: editing, Run mode, I2C, images,
  pulse, faults, FuSa, flashing, troubleshooting). Unit tests check that every node, page and
  highlighted control exists and that typical questions find the right answer.
* **Your team's answers:** `[app] assistant_kb` in the INI (default `assistant_kb.json` next to
  it; a shared network path gives every PC the same answers). The build scripts ship an empty one
  and never overwrite an existing one. An entry with a new id is added, an entry with the id of a
  built-in one replaces it, and `{"id": "pulse", "hidden": true}` removes one. Restart the program
  after editing. Bad entries are skipped and counted in the panel's footer (hover for the reason).

```json
{
  "entries": [
    {
      "id": "bench-a-init",
      "title": "Initialize the cameras on bench A",
      "category": "Our bench",
      "summary": "Bench A needs the init script after every power cycle.",
      "questions": ["bench a camera does not start"],
      "keywords": ["bench a", "init"],
      "when": "run", "doc": "tester",
      "steps": [
        { "text": "Select the channel and open its **Status** page.", "go": { "node": "testerChannel", "page": "status" } },
        { "text": "In **Send file**, choose `bench_a_init.txt` and press **Execute**.", "go": { "node": "testerChannel", "page": "status", "highlight": "Send file" } },
        "Wait for **Completed?** to turn green, then press **Connect**."
      ],
      "tips": ["Ask the bench owner if the script fails."],
      "related": ["send-i2c-file"]
    }
  ],
  "synonyms": [["fw", "firmware"]]
}
```

`go` fields: `node` is a node type (`testerCamera`, `testerChannel`, `i2cWorker`, `testerVc`,
`testerFusa`, `testerElFault`, `testerI2cFault`, `frameAnalysisWorker`, `project`, `tester`, …),
`page` is a Run page of that node (`status`, `pulse`, `i2c`, `image`, `el`, `frames`,
`frameErrors`, `registers`, `errorCount`, `temperature`, `transactions`, `fusa`, `elFault`,
`i2cFault`, `config`), `open` is a window (`flash`, `settings`, `configManager`, `sheetImport`,
`manual`, `video`, `shortcuts`, `problems`, `backend`, `json`, `fileMenu`, `sample`, `details`),
and `highlight` is the text or label of the control to flash. In texts, `**bold**` and `` `code` ``
work, `%s.channel.connect` shows the subject with this installation's topic, and `{app}` is the
program's name.

### I2C Assistant (F2, second tab): chip registers, no AI

Ask what a register does instead of searching the PDFs: "what is the 0x30 register in the serializer",
"link lock status", "GPIO_FWD_CDLY", "set link A to 3Gbps". The answer shows the bits with their reset
value, what each value means, and the PDF page.

* **Chips:** serializer, deserializer and imager are filled in from the open tester or project, per camera
  model. The serializer is the camera's own; the serializer of a PassthroughMode board sends on to the ECU
  and is another chip. Without a tester, or to look at another chip, use the dropdowns. Your choice is kept
  on this PC only and never changes the tester.
* **Similar names:** when the tester says MAX96717 and the database has MAX96717F, that one is shown with a
  note to check the variant.
* **Decode a value:** add it to the question, e.g. `0x13 = 0x18 in the serializer`.
* **Read live value** (after Start) reads one byte over `vision.channel.sendI2C` and decodes it. Enter the
  slave address yourself: chips have several, and nothing is guessed. The panel never writes to a chip.
* **Database:** `[app] register_db` in the INI (default `i2c_registers.sqlite` next to it; a shared network
  path gives every PC the same chips). Make and update it from datasheet PDFs with
  [tools/i2c_db](tools/i2c_db/README.md):

```
python tools/i2c_db/i2c_db.py <PDF or folder> --db <folder of the INI>/i2c_registers.sqlite
```

## Project layout

```
src/core/        schema.ts (field specs, parsing, value checks)
                 model.ts  (node types, allowed children, JSON round-trip, validation)
                 guide.ts  (step-by-step build checklist)
                 docs.ts   (input documentation for the Details pane)
                 catalog.ts (Settings lists: defaults, cascades, validation, renames)
src/state/       store.ts  (document state, undo/redo)
tools/i2c_db/    datasheet PDFs → the I2C Assistant's register database (Python)
src/ui/          Tree, Editor (+ section registry), Settings, DetailsPane, fields/DataTable, Panels, overlays, icons
src/platform.ts  web ⇄ desktop file I/O abstraction
src-tauri/       native shell (Rust): INI config (config.rs), web-mode server (web.rs),
                 mode switch + tray (lib.rs), dialog/fs plugins, permissions, icons
config/          vision-studio.ini template + README for the portable folder
build-windows.bat  Windows build: exe + ini (+ installers)
e2e/run_all.py   full regression on Windows and Linux (see "Testing and performance" below)
e2e/*.py         Playwright tests: flow, settings, project_folder, bench_settings, tester, large_tree, backend
e2e/fake_nats.py small NATS server + vision backend for the Start / Stop tests
e2e/fixtures/    bench folder used by the tests (project files, bit files, datalogger, I2C files)
perf/            benchmarks: perf.ts (core work per edit), ui_perf.py (browser), profile_validate.ts
```

### Robot Framework keywords for the backend

[`tests/robot`](tests/robot/README.md) has a Robot Framework library, `VisionBackend.py`, with one
keyword for every NATS request in this README. *Load Tester Config* takes the path of a tester JSON
file, and *Flash Camera* runs the whole flashing sequence (SERDES, boot loader, erase, firmware with
progress). It also covers `vision.channel.frameInfo`, `vision.frameInfoAll` and
`vision.i2cMonitorAll`. Sample suites and `run_against_fake.py` run without a bench.

### Testing and performance

`python e2e/run_all.py` runs the whole regression on **Windows and Linux** (`e2e/run_all.sh` is the
same on Linux). It runs these steps:
* type check, schema validator check, unit tests, Rust tests and clippy (warnings fail)
* a fresh build
* every Playwright suite against the real binary in web mode, each in its own bench folder laid out
  like the test bench (`<bench>/tools/vision_studio/<exe + ini>`, `<bench>/configurations/…`)
* the Robot Framework suites of [`tests/robot`](tests/robot/README.md) against the fake backend

Options:
* `--no-build`: use the last build.
* `--bin release\VisionStudio\VisionStudio.exe`: test a built portable exe.
* `--only tester,large_tree`: only these browser suites.

One-time setup:
```
npm ci
python -m pip install playwright jsonschema
python -m playwright install chromium
```
You also need the Rust toolchain with clippy (`rustup component add clippy`). On Linux without a
display you need `xvfb-run`.

CI runs it on every Windows build (windows-portable, against `VisionStudio.exe`) and on Ubuntu
(linux workflow). When the Windows run fails, its screenshots are uploaded as
`regression-screenshots-windows`.

Benchmarks:
* `npx vite-node perf/perf.ts`: cost of load, validation, build guide and export for a small
  and a large project and tester (≈1300 nodes).
* `npx vite-node perf/perf.ts --write <bench>` writes the large files into a bench folder, then
  `python perf/ui_perf.py <url>` measures in Chromium: open time, cost per keystroke, JS heap,
  DOM nodes and idle CPU.

What keeps large documents fast:
* **Tree:** above 200 visible rows, only the rows in view are rendered. Rows are memoized on their
  node, and immer keeps unchanged nodes identical, so an edit re-renders only the changed path.
* **Validation:** dropdown option lists are computed once per validation pass. The schema check
  reuses the written JSON of camera models that did not change.
* **Schema check:** the validator is precompiled, because the app's CSP doesn't allow `eval`.

**Adding a node type.** Add an entry to `DEFS` in `src/core/model.ts` with its fields,
tables, child types and checks, and serialise it in `nodeToJson` / `documentFromJson`. The
generic editor renders forms and tables from those specs. Only special widgets need an
entry in `SECTION_REGISTRY` (`src/ui/Editor.tsx`).

**Schema notes.**
* Files are written byte-for-byte compatible with the schema, including its spellings
  (`Lenght`, `lenghtHash`, `slaveAdress`, `registerAdress`, `"Little Indian"`) and the
  lower-case `passthroughMode` hardware key.
* Unknown keys are preserved.
* Email Address: any domain, in the form `abc.yu@xyz.com` (`RE_EMAIL` in `src/core/schema.ts`).
  Author: a short name (`smuthusa`) or a full name with single spaces (`Muthu Samy`), up to 64
  characters (`RE_AUTHOR`).
