---
title: Vision Studio
subtitle: User Manual
edition: Edition 1.0 · December 2026
lang: en
figure: Figure
contents: Contents
file: Vision_Studio_User_Manual_EN.pdf
description: Building project and tester configurations for the camera test platform, and running them on the test bench.
---

# About this manual

Vision Studio is the configuration editor of the camera test platform. With it you build two
kinds of files:

* a **project configuration**, which describes a camera project: its modes, camera models,
  hardware, frame information, fault injection and I2C monitoring;
* a **tester configuration**, which describes the test bench for one project: the modes,
  camera models, channels and virtual channels that the bench uses, in the format of the
  Camera Test Platform (CTP).

When a tester configuration is complete, Vision Studio sends it to the vision backend and
switches to **Run mode**, where you control and watch the running bench.

This manual is for test engineers who build and run these configurations. Labels of buttons,
menus and fields are written in **bold** exactly as the software shows them. The software
itself is in English, so the labels are the same in every edition of this manual.

# Installation and start

## Desktop and web mode

Vision Studio is one program that runs in two ways:

* **Desktop mode:** the editor opens in its own window.
* **Web mode:** the program serves the editor to a web browser
  (by default `http://127.0.0.1:8080/`) and opens the browser. A tray icon offers
  **Open Vision Studio in browser** and **Quit**.

The mode, the folders and the network settings come from the INI file next to the program
(`VisionStudio.ini` on Windows, `vision-studio.ini` on Linux). Command-line options override it:
`--mode web|desktop`, `--port N`, `--host H`, `--no-browser` and `--config <path>`.

## The INI file

| Section and key | Meaning |
| --- | --- |
| `[app] mode` | `desktop` or `web` |
| `[app] ui_config` | File with the dropdown lists of **Settings** (may be on a network share) |
| `[app] project_dir` | Folder where project configurations are saved |
| `[app] tester_dir` | Folder where tester configurations are saved |
| `[app] bitfile_dir` | FPGA bit files (`*.lvbitx`) offered as **Bit File** |
| `[app] datalogger_dir` | Datalogger files (`*.json`) offered as **Datalogger Configuration** |
| `[app] i2c_dir` | I2C command files (`*.txt`) offered as **I2C Commands File** |
| `[app] manual_dir` | The user manual PDFs for **Help › User manual** (default `manual`) |
| `[desktop] width`, `height`, `maximized` | Window size in desktop mode |
| `[web] host`, `port`, `open_browser` | Web mode address. `host = 0.0.0.0` lets other PCs connect |
| `[nats] url` | NATS server of the vision backend, e.g. `nats://127.0.0.1:4222` |
| `[nats] timeout_ms` | How long **Start** waits for the backend's reply |
| `[nats] monitor_url` | The NATS server's monitoring page, asked when the program opens. Without an answer the program stays on the loading screen; it opens by itself once the server runs. The server needs monitoring on (`nats-server -m 8222`). Default `http://<server>:8222/varz`; empty = no check, for a PC that only edits configurations |
| `[Topic Name] topic` | First word of every NATS topic (default `vision`): with `topic = xyz` the commands go to `xyz.channel.connect`, `xyz.loadTesterConfig`, … |
| `[image] shared_memory` | Shared memory of the live image (default `Local\SharedImageMemory`) |

By default all folders are inside the program's folder, so the portable folder can be placed
anywhere: for `C:\AutomationTools\VisionStudio-portable\VisionStudio.exe` the configurations are
in `C:\AutomationTools\VisionStudio-portable\configurations\project_configuration`,
`…\tester_configuration` and `…\i2c_configuration`, the bit files in
`C:\AutomationTools\VisionStudio-portable\configurations\fpga_bitfile` and the datalogger files in
`…\datalogger_configuration`.

Paths are relative to the folder of the INI file. If a value is invalid, Vision Studio names the
ignored lines in a dialog and uses the default value for them.

> **Note:** Only the PC that runs Vision Studio can save files. Colleagues who open the editor
> over the network in web mode can view configurations, and their **Save** downloads the file.

# The start screen

Vision Studio starts with nothing open. The start screen offers:

* **New Project** and **Open Project…** for project configurations;
* **New Tester** and **Open Tester…** for tester configurations;
* the most recent files of the project folder and the tester folder (click one to open it).

![The start screen](images/01_start_screen.png)

**File › Close** returns to the start screen. **Save**, **Validate** and **Undo** stay disabled
until a configuration is open.

# The main window

![The main window with a project configuration](images/02_main_window.png)

The window has six areas:

1. **Toolbar** at the top: the **File** menu, **Save**, **Undo** / **Redo** and
   **Start**. On the right are the file name of the open configuration, the theme switch, the
   **Details** button and the **Help** button (**User manual**: this manual in five languages,
   opened in your web browser; **Info**: the application version, the front-end and backend builds
   and the supported backend platforms; **Support**: your team's support form).
2. **Configuration tree** on the left. Every part of the configuration is a node. The
   **Build guide** below the tree shows what is still missing.
3. **Editor** in the middle. It shows the inputs of the selected node. The breadcrumb above it
   shows where the node sits.
4. **Details pane** on the right (**F1**). It explains the selected node and the input you are
   in: meaning, type, allowed values, example and the key in the saved JSON file.
5. **Bottom panel** with the tabs **Problems**, **JSON Preview** and, for testers, **Backend**.
6. **Status bar** at the bottom: the save folder, the number of errors and warnings, and the
   run state.

## Convert Sheet to Project

**File › Convert Sheet to Project…** turns the architects' **Camera Config Sheet** into a new project.

- **Excel file (.xlsx)**: drop the file or choose it (Google Sheets: File › Download › Microsoft Excel).
- **Google Sheets link**: paste the link and press **Convert**. The sheet is read with the Config
  Manager's service account (share the sheet with its e-mail as Viewer); a sheet shared as "Anyone with
  the link can view" works without it. This needs the program (desktop, or web mode on its PC).

The report lists the camera models and rows read, **errors** (by tab and cell, e.g. a camera model
used in a tab but missing in the Camera tab, a bad hex value, an Embedded Lines row whose output is not
in Frame Outputs) and **warnings** (e.g. a value outside a soft drop-down). With no errors, **Open as
new project** opens it in the editor, unsaved, named `<project>_v<version>.json`; it is validated like
any project, so values the editor does not know are flagged there.

The sheet follows the Google Sheet to JSON specification (schema 1.0.0), with three differences so
the project opens unchanged here: Reaction Analysis rules go to the camera's Fault Injection ›
Reaction Analysis, the Frame Analysis Worker is saved as `FM Worker`, and a PassthroughMode board is
saved under `passthroughMode`.

## Config Manager (shared configuration store)

**File › Config Manager…** keeps versioned configurations in one shared store on Google Drive, so
every site uses the same, controlled setup. The store is a folder in a Shared drive:
`<Project Code> / <Project Name> / <Host Name> / <Version> / <Description>` holds the project,
tester, I2C and (optional) FPGA bit files, a `Readme.txt` and a `manifest.json`.

| Role | Password at the bottom | Can |
| --- | --- | --- |
| User | none | browse, read the Readme, import |
| Super user | Super user password | + upload |
| Admin | Admin password | + delete, change the passwords |

- **Import**: open the tree down to a version, read its Readme, press **Import**. The files are
  copied into the folders set in the INI (`[app] project_dir`, `tester_dir`, `i2c_dir`, `bitfile_dir`) – the Files table shows each file's type and target folder before you import; files that already exist are
  listed and replaced only after you confirm.
- **Upload**: fill in Project Code, Project Name, Host Name, Description and Version (`1.0.0`;
  **Next** proposes the next free one), choose at least one project, tester and I2C file (**Add file**
  for more; the FPGA bit file is optional), write the Readme and press **Upload**. An existing version
  cannot be overwritten. If something fails half way, nothing is kept.
- **Delete** (Admin) moves the selected item to the Drive trash (restorable for 30 days).
- **Passwords**: the first time, anyone sets the Admin and Super user passwords; later only an Admin
  can change them. They are stored as salted hashes in the store's `Users` folder, so all sites share them.
- Each upload adds a row to the **Configuration Index** Google Sheet in the store (for Looker Studio);
  deleting removes it.

Setup (once per bench PC): a Google Cloud service account with the Drive API enabled, added to the
Shared drive as Content manager; its JSON key next to the program; in the INI:

```ini
[config_manager]
credentials    = service-account.json
root_folder_id = <ID from the store folder's link …/folders/<ID>>
```

The password lock guards the buttons; who can reach the store at all is decided by who has the key file.
The Config Manager works on the PC running the program (also in web mode).

## Branding: name and icon

`branding.ini` next to the program (or `--branding <path>`) sets the application's name, the
second line of the header and the logo. Restart the program after changing it.

```ini
[branding]
name     = ACME Camera Lab
subtitle = Bench Setup
icon     = branding/logo.png
```

| Key | Meaning |
| --- | --- |
| `name` | Window title, header, start screen, browser tab, tray icon and messages (default *Vision Studio*) |
| `subtitle` | Second line of the header; empty for none (default *Camera Configuration Editor*) |
| `icon` | Logo file: `.png`, `.ico`, `.svg`, `.jpg`, `.gif` or `.webp`, at most 2 MB, relative to `branding.ini`. The window, taskbar and tray icon need `.png` or `.ico`; the other formats show in the app only. Empty: the built-in icon |

The icon of `VisionStudio.exe` itself (shown by Explorer) is part of the program and does not change.

## Working with the tree

Nodes are added, duplicated and deleted only through the node menu. Open it with a
**right-click** on a node, or with **Shift+F10**, the Menu key or **Insert** when the tree has the
keyboard focus. The menu offers only what is allowed at that point.

![The node menu of a camera model](images/03_context_menu.png)

* Use the arrow keys to move through the tree, **→** and **←** to open and close nodes.
* An empty node shows a one-line hint that lists what its menu can add.
* Entries that already exist are shown as *already present* and cannot be added twice.

## Undo, themes and JSON preview

* **Undo** (**Ctrl+Z**) and **Redo** (**Ctrl+Y**) cover every change. Typing in one field counts
  as a single step.
* The sun and moon buttons switch between the light and the dark theme.
* **JSON Preview** in the bottom panel shows the JSON of the selected node or of the whole file,
  exactly as **Save** will write it.

# Building a project configuration

Choose **New Project** on the start screen or **File › New › Project**. A new project contains
only the project information.

1. **Project information.** Fill in **Project Name**, **Version** (form `V.x.y.z`, for example
   `V.1.0.0`), **Author**, **Email Address** and **Date**.
2. **Project modes.** Right-click the project and choose **Add Project Modes**. Then right-click
   **Project Modes** and add **CaptureMode** and/or **PassthroughMode**. Each mode has a list of
   **Features**, for example *DataLogger*, *FaultInjection* or *EMCfeature*.
3. **Camera models.** Right-click the project and choose **Add Camera Models**, then
   **Add Camera Model**. Fill in its parameters: model, imager, packet format, serializer IC and
   operating voltage.
4. **Hardware and frame information.** Every new camera model already contains the nodes
   **Hardware** and **Frame Information**.
5. **Optional:** add **Fault Injection** and **I2C Monitoring** to the camera model.
6. Press **F5** to validate and **Ctrl+S** to save.

![A mode and its features](images/04_mode_features.png)

## EMC parameters

The five EMC parameters of a camera model (**Imager I2C Address**, **EEPROM Length**,
**EEPROM Address(es)**, **Hash Register Address** and **Hash Length (bytes)**) are used only when
a project mode enables **EMCfeature**. Without it the section is greyed out and its values are
kept in the file but not checked.

## Hardware

Right-click **Hardware** to add a board for each mode:

* **Capture Hardware** (CaptureMode) has a manufacturer, a board model and a **deserializer** IC.
* **Passthrough Hardware** (PassthroughMode) needs a **deserializer** and a **serializer** IC. Its
  **GPIO Routing** table connects GPIO lines between them; **Auto 1:1** fills it in for you.

![Passthrough hardware with GPIO routing](images/05_passthrough_hardware.png)

The manufacturer narrows the list of models, and the model narrows the list of ICs.

## Frame information

**Frame Information** holds the virtual channels of the camera. Right-click it and choose
**Add Virtual Channel**. For each virtual channel enter the channel number, a name and the
frame rate limits, and fill in its tables:

* **Frame Outputs:** one row per output, with **Data ID**, **Format**, **Width** and **Height**.
* **Embedded Lines:** optional metadata lines, for example a header.
* **Line 0 Fields:** the fields inside line 0, with offset and length.

![A virtual channel with frame outputs and embedded lines](images/06_virtual_channel.png)

## Fault injection

**Fault Injection** has one sub-node for each project mode.

**Reaction Analysis** (CaptureMode) holds rules. Right-click it to add a rule. A rule has a name,
a description, a **Trigger** and an **Expectation**:

* **Trigger:** the source worker (**I2C Worker**, **FM Worker** or **GPIO Worker**), the parameter
  name, an operator (**Equal to**, **Less than**, **Greater than**), a comparison value and the
  trigger data, one I2C transaction per line.
* **Expectation:** the source worker, the parameter name, the operator, the comparison value and a
  timeout in milliseconds.

![A reaction analysis rule](images/07_reaction_rule.png)

I2C values are written as slave address, register address and data, for example `0x90,0x2E,0x0E`
for an 8-bit register or `0x6C,0x4D,0x25,0x0A` for a 16-bit register. Other forms give a warning.

**Passthrough Faults** (PassthroughMode) holds the **Embedded Line Injection** and the
**I2C Injection** faults. Select a row to edit its remaining settings in the drawer beside the
table.

![Passthrough faults](images/08_passthrough_faults.png)

A camera model without faults is saved with an empty `"faultInjection": {}`.

## I2C monitoring

**I2C Monitoring** describes which registers the bench reads and checks during a test. Its tables
are **Register Monitor**, **Error Counters** and **Temperature Monitor**. Each register monitor has
a slave address, register(s), mask, expected value, **Link** (**Link A**, **Link B** or **None**)
and bit mode.

![I2C monitoring](images/09_i2c_monitoring.png)

## Duplicating

**Duplicate** (**Ctrl+D**) copies a camera model or a virtual channel with all its children.

# Validation and the Problems panel

Every change is checked at once, but Vision Studio stays quiet until a message is useful:

* A field shows its error after you have edited it or moved past it.
* **Validate** (**F5**), **Save** and opening a file show every remaining issue.
* The status bar always shows the true number of errors and warnings.

![An error at the field and in the Problems panel](images/10_validation_problems.png)

Problems appear next to the input, in red in the tree and in the **Problems** panel. Click a
problem to jump to the exact field or table cell. The **Details** pane explains the expected
format and gives a suggested correction.

**Errors** (red) must be fixed. **Warnings** (amber) point to values that are allowed but
unusual, for example a value that is not in the Settings list.

# Saving and opening

**Save** (**Ctrl+S**) never asks for a file name. It writes
`<Project Name>_v<version>.json` into the project folder. A project `sample` with version
`V.1.0.0` is saved as `sample_v1.0.0.json`.

* Saving again replaces the open file without asking.
* If you change the name or the version, the next Save writes a **new** file and keeps the old
  one. The file name in the toolbar shows `old → new` until then.
* If the folder already contains another file with the same name, Vision Studio asks before it
  replaces it.
* **File › Open** lists the configurations in the folder, newest first, with a filter.
  **Browse…** opens a file from any other place.
* You can also drag a `.json` file onto the window to open it.
* Unsaved work is kept as a recovery draft. The next time you start, Vision Studio offers to
  restore it.

# Settings

**File › Settings…** (**Ctrl+,**) manages the lists behind the dropdowns of the editor:

| Section | Used by |
| --- | --- |
| Mode features | Project Modes › Features |
| Imagers | Camera Model › Imager |
| Camera serializers | Camera Model › Serializer IC |
| Hardware | Capture and Passthrough Hardware: manufacturer, model, serializer and deserializer ICs |
| Image formats | Camera Model › Packet Format and Frame Outputs › Format |
| Data types | Frame Outputs › Data ID |
| Device modes | Tester camera model › Device Mode |
| FPGA board defaults | Tester camera model › FPGA Board Defaults |
| Debayer configurations | Tester virtual channel › Debayer Configuration |

Changes take effect when you press **Apply**. Every dropdown ends with
**Edit list in Settings…**, which opens the matching section. If you rename a value that the open
configuration uses, Vision Studio offers to update all uses in one step.

## FPGA board defaults

One entry per board: **Board Name**, SI and SO reference clock frequency (Hz), number of frames
on DMA, frame sync window, frame sync tolerance (µs), LLP FIFO depth, and the **Routing Signals**
(source → destination, for example `PXI_Trig1 → Start_Trig`).

![Settings: FPGA board defaults](images/11_settings_fpga.png)

## Debayer configurations

Each configuration has a name, the image width and height, an **Input Format** and an
**Output Format** (image format, format parameter, data size, bit depth per channel, big endian),
a conversion parameter, the preferred and alternative device (GPU or CPU) and the image type.

![Settings: debayer configurations](images/12_settings_debayer.png)

The lists are stored in `ui_config.json`. **Export** and **Import** copy them between
installations, and **Reset to defaults** restores the shipped lists. In web mode only the PC that
runs Vision Studio can change them; other PCs see them read-only.

# Building a tester configuration

1. Choose **New Tester** on the start screen or **File › New › Tester**. Vision Studio first asks
   for the **project configuration** the tester is for. Pick it from the list and press
   **Create tester**.

   ![Choosing the project of a new tester](images/13_new_tester_pick_project.png)

2. Fill in the tester node: **Application Name**, **Version**, **Author**, **Email Address** and
   **Date**.
3. Right-click the tester and choose **Add Mode**. The list offers the modes of the project. Each
   mode can be added once. **Multiple Display** appears only when the project enables the EMC
   feature, and only for CaptureMode; it is saved as `multiple_display` (false unless switched on).
   When it is on, the backend shows the images in its own pop-up windows: in Run mode, selecting a
   virtual channel sends no Show Image / Refresh Image, and Image Display has no live image.
4. Right-click the mode and choose **Add Camera Model**. Select the project camera model and fill
   in the bench details: **Device Manufacturer**, **Device Model**, **Device Resource**
   (for example `PXI1Slot2`), **Bit File**, **Datalogger Configuration** and
   **FPGA Board Defaults**. The **Device Mode** follows from the bit file name.

   ![A tester camera model](images/14_tester_camera.png)

5. Right-click the camera model and choose **Add Channel**. In PassthroughMode the entry is
   **Add Channel Pair**: an input channel (SI) and the output channel (SO) it is passed to. Each
   channel comes with an **I2C Worker**.

   ![A channel pair in PassthroughMode](images/15_tester_channel_pair.png)

6. Right-click the channel and choose **Add Virtual Channel**. Each virtual channel comes with a
   **Frame Analysis Worker**.
7. Press **F5** to validate and **Ctrl+S** to save. The file is named
   `<Application Name>_v<version>.json` and written to the tester folder.

## Duplicating channels

**Duplicate** (**Ctrl+D**) on a channel creates a copy with the same values, I2C worker and virtual
channels. The copy gets the next free channel (SI0 → SI1 → SI2 …) and a numbered name
(CH0 → CH0 (1) → CH0 (2) …). In PassthroughMode the output gets the next free SO channel too.
When all channels are in use, Vision Studio refuses with a message.

![Duplicating a channel](images/16_channel_menu_duplicate.png)

## The I2C worker

The **I2C Worker Mode** is **Monitoring** or **Monitoring & Checking**. With
**Monitoring & Checking** the editor shows the **I2C Checking Config**: the **Register Monitor**,
**Error Counters** and **Temperature Monitor** the worker checks. They start as a copy of the I2C
Monitoring of the project camera model, and you can edit them here for this tester: the first edit
makes the tester's own copy, saved in the tester file. The project is never changed.
**Reset to project** goes back to the project's I2C Monitoring.

![The I2C worker with Monitoring & Checking](images/17_i2c_worker_checking.png)

## Virtual channels

A tester virtual channel selects a virtual channel of the project camera model and a
**Debayer Configuration** from Settings.

![A tester virtual channel](images/18_tester_vc.png)

## What Save adds

A tester file is self-contained. When saving, Vision Studio also writes the values that already
exist elsewhere: the hardware, imager and frame information from the project; the FPGA board
defaults and debayer configurations from Settings; and the full paths of the bit file, datalogger
and I2C files. Keys of an opened file that Vision Studio does not edit are written back unchanged.

# Starting a test run

**Start** is in the toolbar; it is enabled only while a tester configuration is open. **Validate** (**F5**) and **Camera Flashing…** are in the **File** menu.

When you press **Start**, Vision Studio:

1. waits until the project and the bench folders of the tester are loaded;
2. refuses to start if the project cannot be read or the configuration has errors (nothing is
   sent in that case);
3. sends the complete tester configuration to the backend as a NATS request on the subject
   `vision.loadTesterConfig`. The payload is exactly the JSON that Save writes.

The reply appears in the **Backend** tab of the bottom panel, with time, subject and round-trip
time, and as a short notification.

![The backend's reply after Start](images/19_started_backend_tab.png)

* A JSON reply with `"status": "error"`, `"failed"` or `"nok"`, or with `"ok": false` or
  `"success": false`, means the backend refused. Its `message` is shown and the editor stays in
  edit mode.
* Any other reply means the run has started. **Start** becomes **Stop** and the status bar
  shows **Running**.
* If no backend answers (no responder, timeout or unreachable server), Vision Studio says so and
  **Start** stays available.

**Stop** sends `vision.stop` with an empty payload `{}` to the backend (reply
`{"status":200,"data":{"status":"stopped"}}`) and ends the run. If the backend does not confirm,
the run ends in Vision Studio anyway and the Backend tab says so. Opening another configuration
also ends the run (without a message to the backend).

**Closing Vision Studio** (the window, or **Quit** in the tray in web mode) sends `vision.close`
`{}`, which closes the backend too. Vision Studio waits at most 3 seconds for the reply.

**Backend health.** The status bar shows the backend's state. Vision Studio asks on
`vision.healthCheck` (payload `{}`) at start-up, 20 seconds after **Start** is sent and every 5 minutes; click the item to ask now.
The reply `{"application_active":…,"timestamp":…,"healthy":…}` is shown as:

| Status bar | Meaning |
| --- | --- |
| Backend healthy (green) | `application_active` and `healthy` are true: the backend runs and its workers are active (FPGA board initialized) |
| Backend running · workers not active (amber) | the backend runs, `healthy` is false |
| Backend: not running (red) | `application_active` is false |
| Backend: no reply (red) | no answer from the NATS server or the backend |

The tooltip shows both values and the backend's timestamp. The Backend tab lists manual checks
and every change of state, not each 5-minute check.

# Run mode

While a run is active, the configuration is locked:

* The tester, the mode and all other nodes are shown greyed out. Nothing can be added,
  duplicated, deleted, undone or edited. The node menu shows *Locked while running*.

![The locked tester node in Run mode](images/20_run_locked_root.png)

Camera models and channels get extra pages. Their commands go to the vision backend as NATS
requests. The **Backend** tab lists each command with its request and the backend's reply. If
the backend refuses or doesn't answer, a notification says why and the state stays as it was.

> **Note:** The **Camera Model Name** and the **Channel Name** are sent as `cameraModel` and
> `channel` and are part of the NATS subjects. The Camera Model Name must not contain spaces,
> dots, `*` or `>`.

## Camera model: Status

* **Connect All** connects all channels of the camera model (`vision.channel.connect`). The
  reply also gives the 1st frame time of every channel.
* **Start Logging** / **Stop Logging** (`vision.logging.startStop`), and **Pause Logging** /
  **Resume Logging** while logging (`vision.logging.pauseResume`).
* **Start Continuous Monitoring** / **Stop Continuous Monitoring** switch the I2C check of every
  channel on or off (`vision.channel.i2cCheck`, one request per channel).
* Badges show the connection, logging and monitoring state.
* **Streaming status** shows one tile per channel, under its board. Each virtual channel is a row
  with its frame rate (large, with a trend line of the last minute), frames, size, bit rate and
  dropped frames. A summary above counts the channels by state, and the tile's colour and label
  give its state:
  * **Streaming** (green): frame information arrived in the last two seconds.
  * **Dropping frames** (amber, ▲): the dropped-frame counter went up in the last 10 seconds.
    **Frame errors** on the tile opens the camera model's Frame Analysis Worker page.
  * **No data** (grey): no frame information for more than two seconds; the last values stay,
    greyed. **Connect** on the tile connects that channel again.
  * **Not connected**: no frame information since Start.

  The channels in the tree show the same state as a small dot. **Show image** opens the channel's
  first virtual channel, **Channel status** its Status page. **Table** switches to the previous
  tree view (board › channel › VC › values); the choice is remembered. Vision Studio listens on
  `vision.frameInfo.<Camera Model Name>.*` and updates the values up to ten times a second;
  **Live** next to the title shows that it is listening.

![The Status page of a camera model with live frame information](images/21_run_camera_status.png)

## Camera model: Pulse

The **Pulse** page (CaptureMode camera models only) sets up the pulse generation of one channel of the camera model:

* **Channel**, **Pulse Mode**, **T High** and **T Low** in units of 0.1 µs (10000 = 1 ms; the
  value in µs is shown next to the field), **SerDes ID**, **GPIO** and the twelve
  **Output Enable** boxes 0–11.
* **Update** sends the configuration (`vision.set.pulse.configuration`). The badge shows
  whether the backend accepted it as valid.
* **Start** and **Stop** start and stop the pulse (`vision.start.pulse`, `vision.stop.pulse`).

![The Pulse page of a camera model](images/23_run_camera_pulse.png)

## Camera model: Reaction FuSa

When the project's camera model has reaction analysis rules (**Fault Injection › Reaction
Analysis**, CaptureMode), the tester camera model gets a **Reaction FuSa** node and the rules are
saved in the tester file as `reactionAnalysis`. The rules are read-only in the tester: edit them in
the project. Without the project file, the rules saved in the tester are used.

In Run mode the node's **Reaction FuSa** page lets you choose a rule (**Reaction Rules (FuSa)**) and
a **Channel**, shows the rule (name, description, trigger and expectation) and checks it with
**Check FuSa**: `vision.channel.fusaCheck`
`{"reaction_analyzer_config":<rule>,"channelName":"CH0","cameraModel":"Renault"}`. The reply
`{"fusa_time":22,"status":"passed","data":"DEBA","code":200}` fills **Time taken for Reaction
(FuSa Time ms)**, **Status** (with the data as bytes, e.g. `0xDE, 0xBA`) and the **Pass_Fail** light (green passed, red failed). Each check is
listed in the Backend tab.

## Camera model: Fault Injection (PassthroughMode)

When the project's camera model has PassthroughMode faults (**Fault Injection › Passthrough
Faults**), a PassthroughMode tester camera model gets a **Fault Injection** node with **Embedded Line
Injection** and **I2C Injection**. The faults are read-only in the tester (edit them in the project)
and are not saved in the tester file. Numbers are shown as the bench shows them: addresses, data
identifier, position and CRC position in hex; virtual channel `0xFF` means all virtual channels.

In Run mode:

- **Embedded Line Injection**: choose one fault and press **Enable Fault**:
  `vision.faultInjection.setEmbeddedLineFault`
  `{"cameraModel":"SVS","fault":{<fault>},"enableFault":true}`. The reply `{}` marks it enabled.
- **I2C Injection**: tick one or more faults (**Select all** ticks every one); the ticked faults are
  shown below, and **Enable** sends them as one list: `vision.faultInjection.setI2CFault`
  `{"cameraModel":"SVS","fault":[<fault>, …],"enableFault":true}`.
- **Disable** sends the enabled fault(s) again with `"enableFault":false`.

Each request and its reply are listed in the Backend tab; a refused request leaves the state as it
was and shows the backend's message.

## Camera model: Frame Analysis Worker

The **Frame Analysis Worker** tab shows the frame errors the backend's frame analysis worker
found. **Fetch** asks for every channel of the camera model (`vision.errorInfo.frameErrorMonitoring`
`{"cameraModel":"sample","channel":"front","option":"500"}`, one request per channel).
**Enable Auto Fetch?** repeats the fetch every **Interval (Sec)** seconds (default 20) while the tab
is shown; **Clear** empties the page. Manual fetches are listed in the Backend tab.

The errors are shown as **tiles**, one per channel:

* The pill at the top: **No errors** (green), **N errors** (red, ▲), **Failed** (the request for that
  channel failed; the backend's message is shown) or **Not fetched**. Above the tiles, a summary counts
  the channels with and without errors.
* **Errors by type** (the text before the colon, e.g. *CRC Error*), the most frequent first, with how
  often it occurred and when it last occurred (this PC's time).
* **Latest**: the five newest entries (time and *Error: Message*); **Show all N** lists all of them.

**Table** (top right) switches to the list of all channels together, newest first: **Timestamp**
(this PC's time), **Error** (error and message, e.g. *CRC Error: 26 ocurrencies in the last second*)
and **Channel**. **Tiles** switches back; the choice is remembered.

The **Frame Analysis Worker** node of a virtual channel has the same page (next to its
Configuration) for its own channel only: one tile.

## Channel: Status

* **Streaming status** (at the top): this channel's tile, as on the camera model's Status page.
  **Connect** connects this channel.
* **First valid frame:** the **First Frame time (ms)** of the channel, filled in by
  **Connect** and **Connect All**.
* **Camera power:** **State** (Enable or Disable), **Execute** and the backend's **Response**.
* **Send file:** choose an I2C text file from the I2C folder (the full path is shown) and press
  **Execute**. **Completed?** lights up when the file has been sent; **Response**
  shows the backend's response bytes as hex and decimal, e.g. `0x2C (44)`.
* **Power measurements:** **Get Voltage** and **Get Current**.

![The Status page of a channel](images/22_run_channel_status.png)

## Channel: I2C Transaction

One I2C read or write on the channel: **Slave Address** (hex), **Mode** (8 Bit or 16 Bit register
address), **Operation** (Read or Write), **Number of Bytes to Read**, **Input Data** (hex bytes)
and **Execute**. The backend's answer appears in **Response**.

![The I2C Transaction page of a channel](images/24_run_channel_i2c.png)

> **Note:** The channel commands use these NATS topics: `vision.channel.getFirstFrame`,
> `vision.channel.powerEnable` / `vision.channel.powerDisable` (by **State**),
> `vision.channel.sendI2CFile` (with the full path of the file), `vision.channel.getVoltage`,
> `vision.channel.getCurrent` and `vision.channel.sendI2C`. The I2C response is shown in hex and
> decimal, for example `0x37 (55)`.

## I2C worker: measurement log

In Run mode the **I2C Worker** of a channel has the pages **Configuration**,
**I2C Transactions**, **Register Monitoring**, **Error Count** and **Temperature**. They show what
the backend logs for this channel in its measurement database:

* **Fetch Options** (**Latest 500**, **Latest 5000**, **Latest 10000** or **All**), **Enable Auto Fetch?** with
  **Interval (Sec)**, and **Fetch**. Each page sends a query on
  `vision.measurements.query_measurements` for the rows of this channel (the **Channel Name**) and
  shows them newest first. Auto fetch runs while the page is shown.
* **I2C Transactions:** timestamp, command (slave address and registers), operation and slave
  output.
* **Register Monitoring:** timestamp, command, slave output, error string and status. Failed rows
  are shown in red, and the line above the table counts them.
* **Error Count:** the same columns plus the counter value.
* **Temperature:** a chart of every sensor over time, with the minimum and maximum limits as
  dashed lines (hover for the values), and a table with the actual, minimum and maximum
  temperature, error and status. The limits come from the logged row, or else from the
  **Temperature Monitor** row whose **Description** matches the sensor.

![The Temperature page of an I2C worker](images/25_run_worker_temperature.png)

## Virtual channel: Image Display

In Run mode a **virtual channel** has the pages **Configuration**, **Image Display**,
**Embedded Line Info** and **Frame Analysis**.

* **Save Image** saves the current frame as a bitmap, **Save Raw** as raw data (big endian, `.bin`).
  Both are saved by the backend in the folder of **Save to**, a folder on the backend PC
  (default `C:\log`; Vision Studio remembers the last one).
* When you select a virtual channel in Run mode, Vision Studio switches the backend's image
  display to it. **Show Image** does this again by hand. When the channel's **Streaming Mode** is
  **Single**, a **Refresh Image** follows right away, so the new channel's frame is shown.
* With **Live** on, the viewer shows the backend's live image, redrawn every 33 ms from its shared
  memory on this PC. The width and height come from the virtual channel in the tester
  configuration. Turn **Live** off to see the last saved image instead.
* **Refresh Image** shows the latest frame without saving it. It is available only when the
  channel's **Streaming Mode** is **Single**; for **Continuous** it is disabled.
* **Save Multiple** saves **# of Images** frames one after the other, in the **Format** BMP, RAW
  or BMP + RAW. It stops at the first error.
* The saved files are listed under the buttons. The last image is shown in the viewer when
  Vision Studio can read the file (on the same PC, or through a shared folder).
* Viewer tools on the left: **Zoom** (click or mouse wheel; Shift-click zooms out), **Pointer**
  (pixel position and RGB value in the line below the image), **Pan**, **Crosshair**, **Fit** and
  **1:1**.

![The Image Display page of a virtual channel](images/26_run_vc_image.png)

**Pop out image.** In Run mode, right-click a virtual channel and choose **Pop out image** to show
its live image in a window of its own (the same zoom, pointer, pan and crosshair tools). In Single
streaming mode the window has **Refresh Image**; in Continuous mode it has none. Its request goes
through the main window and is listed in the Backend tab. Selecting another channel or virtual
channel in the main window closes the pop-out; selecting its camera model or its own channel keeps
it open. Stop also closes it.

## Virtual channel: Embedded Line Info

* **Get EL Info** reads the embedded line of the current frame. **Response** shows how many items
  arrived. The table has two pages: **EL Information** (item name, data in hex, calculated value)
  and **Bitwise Monitoring** (item name, hex, binary, errors). Rows with errors are shown in red.
  The raw values are listed under **EL Raw** below the table.
* **Save to CSV** saves the page shown as a CSV file.
* **Save Lines** has the backend save **# of Lines** embedded lines starting at **Position**, and
  shows its answer in the table.

![The Bitwise Monitoring table of a virtual channel](images/27_run_vc_el.png)

## Virtual channel: Frame Analysis

**Frame Analysis** draws **FPS**, **Frame Counter**, **Width** and **Height** of this virtual
channel from the backend's measurement log: the last 500 values of each, fetched every 30 seconds
while the page is shown (**Every 30 s**) and on **Refresh**. Each signal has its own chart on a
common time axis. Hover over a chart to read all four values at that moment. Clear a signal's
check box to hide its chart.

![The Frame Analysis page of a virtual channel](images/28_run_vc_frames.png)

> **Note:** The virtual channel commands use these NATS topics: `vision.channel.frameGrab`
> (Save Image, Save Raw, Save Multiple), `vision.show.imageDisplay`, `vision.image.refresh`, `vision.image.getELInfo` and
> `vision.image.saveEL`. Frame Analysis queries `vision.measurements.query_measurements` for the
> record `Frame_Measurement`.

# Open bench

After **Start**, the toolbar switches between three views of the running bench:

* **Cockpit**: a camera wall with the channels you chose, and a side panel for the selected channel.
* **Classic**: the tree and the Run pages described in *Run mode*.
* **Sequence**: the test sequence runner (see *Test sequences*).

**Start** always opens **Classic**.

## Choosing the channels

The first time you choose **Cockpit** after **Start**, *Which cameras do you want to watch?* opens. Pick up to 4 channels, from any
camera model. The preview shows the layout: 1 channel fills the screen, 2 are side by side, and 3
or 4 use a 2 × 2 grid. **Show channels** sends `vision.channel.selection`
`{"cameraModel":"…","channels":[…]}` for each camera model; the requests are listed in the window
before they are sent. **Cancel** leaves the view as it was and tells the backend nothing.
**Remember for this tester** pre-selects the same channels next time. **Show channels** in
the Cockpit opens the window again at any time.

![Choosing the channels for the Cockpit](images/29_open_bench_picker.png)

> **Note:** For now the backend writes one live image. The first channel is shown live; the
> other tiles show their frame information and a **Show live here** button that switches the
> live image to that channel (`vision.show.imageDisplay`).

## Cockpit: the camera wall

Each tile shows the channel's image and, below it, its frame information (state, size, bit rate,
dropped frames) with the fps on top. Click a tile to select it: the side panel then controls that
channel:

* **Connect**, **Open viewer** and **All controls** (switches to Classic, on the channel's Status page);
* **Camera power** on/off, with the voltage and current, measured again every 10 seconds when ticked;
* **First valid frame** with **Measure**;
* **I2C**: Read or Write with slave address, register mode, number of bytes and data
  (`vision.channel.sendI2C`), with the reply below.

![The camera wall with the side panel](images/30_open_bench_cockpit.png)

## The image viewer

Double-click a tile (or **Open viewer**) to see the channel full size. The tools on the left zoom,
pan, fit and show the pixel under the cursor; **Thirds grid**, **Clipping** and **Focus peaking**
lay helpers over the image. On the right: the histogram, *Live quality* (exposure, contrast,
clipped and crushed pixels, sharpness, a frozen-frame check), and **Save image** / **Save RAW**
(`vision.channel.frameGrab`, into the folder set on the channel's Image Display page).
**Camera wall** returns to the wall.

![The image viewer](images/31_open_bench_viewer.png)

# Test sequences

A test sequence is a list of steps that Vision Studio runs on the running tester by itself: power,
connect, measure, stream, I2C, embedded line, fault injection, FuSa checks, camera flashing, image
snaps and operator checks. Each result is checked against limits, and the run ends with a verdict
and a result file. Sequences are files `<sequenceId>_v<version>.sequence.json` in the sequence
folder (`[app] sequence_dir`); the Config Manager shares them like projects and testers.

## Writing a sequence

**New Sequence** on the start screen (or **File › New › Sequence**) asks for the tester the
sequence is for, and starts from a smoke test for its first channel: power on, wait, voltage and
current, connect, stream 5 s, read the sensor ID, an image check, snap an image, and power off as
cleanup. **Open Sequence…** and the files listed on the start screen open an existing one.

![The sequence editor](images/32_sequence_editor.png)

* **Steps** on the left are run in order; **Cleanup – always runs** steps run at the end, also
  after a failure or **Abort**. Drag a step to move it, or use the arrows (**Alt+↑/↓**).
  The buttons above the step duplicate, delete or switch it off (**On**).
* **Add** puts a new step after the selected one. Choose its type:

![Adding a step](images/33_sequence_add_step.png)

| Step type | What it does |
| --- | --- |
| Hardware control | power on/off, connect, measure voltage and current, first valid frame |
| Frame analysis | listens to the frame information for a while: fps, size, bit rate, dropped frames |
| I2C transaction | an I2C read or write; checks the bytes read |
| Continuous monitoring | starts or stops the I2C monitoring of one or all channels, or checks what it logged: during the step, or everything since it was started |
| Logging | starts, stops, pauses or resumes the logging of a camera model |
| Embedded line | reads an item of the embedded line, or saves lines |
| Fault injection | switches a Passthrough fault on or off |
| FuSa check | runs a reaction analysis rule of the project |
| Camera flashing | SerDes, boot loader, erase and firmware, in this order |
| Snap image / Show image | saves BMP / RAW, or shows a virtual channel live |
| Operator check | a question the operator answers with Pass or Fail |
| Wait | waits a number of milliseconds |

Logging and monitoring that a sequence started are stopped when it ends, also after a failure or
**Abort**. To leave them on, set **When the sequence ends** of the start step to **Leave it on**.

* **What it does** holds the step's parameters. Camera models, channels, faults and rules are
  chosen from the tester (**Check against tester** at the top).
* **Expected results**: for each result a condition (**between**, **at least**, **at most**,
  **equals**) and its values. A result without a condition is still measured, shown and saved.
* **If it fails, and details**: **On failure** (continue or stop the sequence), **Retries**,
  **Timeout (ms)**, **Requirement ID** and **Step ID**.
* **Settings**: sequence ID, title, version (they also make the file name), the tester, and what a
  failed step does by default. **Variables**: names like `cam` and `ch` used as `${cam}` in the steps.

The badge at the top shows **Ready to run** or the number of problems; the problems are listed
under the steps and lead to their step. **Ctrl+Z** / **Ctrl+Y** undo and redo, **Ctrl+S** saves into
the sequence folder.

## Running a sequence

Open the tester, press **Start** and choose **Sequence**. **Open…** lists the sequence folder
(**Browse…** for another file). The file is checked against the running tester first: a file with
problems lists them and cannot run. **Edit** opens the sequence in the editor, checked against the
running tester; saving it loads the new version. **New sequence for this tester** starts from the
smoke test.

**Run** starts it. Each step shows its time and turns green (passed), red (failed) or grey
(skipped). While a sequence runs, the view switch and **Stop** wait for it: **Pause** holds before
the next step, **Abort** stops the current one (the cleanup steps still run). An operator check
shows its question with the channel's live image; answer with **Pass** or **Fail**, or the keys **P**
and **F**. No answer in time skips the step.

![An operator check during a run](images/34_sequence_prompt.png)

## Results

At the end the bar shows the verdict (**Passed**, **Failed**, **Error** when a step could not run,
or **Aborted**) and the counts. Click a step to see its message and each measurement with its
limit and **OK** / **NOK**. **Save result** writes `<sequenceId>_<yyyymmdd_hhmmss>_result.json` with
every step, its measurements, limits and times. **Run again** repeats it.

![A finished run: the failed step explains itself](images/35_sequence_result.png)

> **Note:** A fault that the sequence switched on and did not switch off again is switched off
> after the cleanup steps, shown as an extra cleanup step *Switch off fault …*. A firmware that is
> being written is never interrupted: Abort waits for its end. The full file format is in
> `docs/sequences.md`.

# Camera Flashing

**File › Camera Flashing…** opens the flashing window. It is available only while a test run is
active (after **Start**) and no sequence is running; a sequence can flash too (step type *Camera flashing*). The window is modal: the editor behind it can't
be used until you close it (**×** or **Esc**).

1. **SERDES Initialization.** *Select Camera Model (Board Name)* lists the camera models of the
   open tester; *Select Input Channel* then lists that camera model's channels. **Initialize
   SERDES** sends `vision.channel.connect` `{"cameraModels":"<model>","channelNames":["<channel>"]}`.
2. **Boot Loader Configurations.** Choose the boot loader script (**…**, `.txt` files only) and
   press **Flash Boot Loader**: `vision.channel.sendI2CFile`
   `{"cameraModel","channelName","filepath":"<full path>"}`, reply `{"completed":true,"Response":[44]}`.
3. **Erase Flash memory.** The same with the erase script (`.txt`) and **Erase Flash**.
4. **Flash Firmware.** Choose the firmware (`.bin`) and press **Flash Firmware**:
   `vision.channel.flashFW` `{"cameraModel","channelName","filepath"}`. When the backend replies
   *flashing started*, the **Progress** bar follows `number_of_bytes_written` / `total_byte` from
   `vision.cameraflash.progress`; `vision.cameraflash.complete` (`"completed?":true`) ends it.
   An `error_status` with `"status":true` marks the flash as failed.

The round light next to each button shows the result: black = not run, amber = running,
green = done, red = failed or no reply. The message area at the bottom lists each step and reply;
the Backend tab has the full requests and replies.

> **Note:** The paths are sent to the backend, which opens the files, so they must be paths on
> the backend PC. In web mode a browser can't give a file's path: type the full path. The paths
> are remembered for the next time. Closing the window during a firmware flash asks first; the
> backend keeps flashing.

# Keyboard shortcuts

On macOS use **Cmd** instead of **Ctrl**.

| Keys | Action |
| --- | --- |
| Ctrl+N (in a browser: Alt+Ctrl+N) | New project |
| Ctrl+O | Open a project or tester |
| Ctrl+S | Save |
| Ctrl+Z / Ctrl+Y | Undo / Redo |
| F5 or Ctrl+Enter | Validate |
| Right-click, Shift+F10 or Insert | Node menu: add, duplicate, delete |
| Ctrl+D | Duplicate camera model, virtual channel or channel |
| Del (tree focused) | Delete node |
| ↑ ↓ ← → | Move through the tree |
| F1 | Show or hide the Details pane |
| Ctrl+, | Settings |

# Troubleshooting

| Symptom | What to do |
| --- | --- |
| **Save** downloads the file instead of writing it | You use web mode from another PC. Save on the PC that runs Vision Studio. |
| The status bar shows *No folder access* | The page has no Vision Studio program behind it. Start the program and open its address. |
| **Start** is disabled | Open a tester configuration. Start is not available for projects. |
| Warning *… the values saved in this file are used* (project, FPGA board defaults, debayer configuration) | A tester file carries the project's values, the FPGA board defaults and the debayer configurations. When the project file or the Settings entry it names is missing on this PC, Vision Studio warns and uses the saved values; **Start** still works. Add the project or the Settings entry to edit those values again. |
| *Nothing is listening* or a timeout after **Start** | The vision backend is not running or `[nats] url` points to the wrong server. Check the INI file. |
| A bit file gives a warning | The bit file is built for another capture card or IO density. Choose the matching file. |
| A dropdown value is shown as a warning | The value is not in the Settings list. Add it in **Settings** or choose another value. |
| The web port is busy at start-up | Change `[web] port` in the INI file or close the program that uses the port. |
| **Streaming status** stays empty | Press **Connect All** first. If **Live** isn't shown, check `[nats] url` and that the Camera Model Name has no spaces or dots. |
