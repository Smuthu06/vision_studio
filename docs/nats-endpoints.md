# Vision Studio ↔ vision backend: NATS endpoints

Every request, reply and subscription between Vision Studio and the vision backend, as of December 14, 2026 (main).
All payloads are JSON.

## Conventions

- **Topic prefix.** Subjects are written `%s.<name>`. `%s` is `[Topic Name] topic` from the program's INI (default `vision`), so with `topic = vision` Connect goes to `vision.channel.connect`.
- **Names.** `cameraModel` / `cameraModels` is the tester camera model's **Camera Model Name**. `channel` / `channelName` is the channel's **Channel Name**. Some payloads use the plural `cameraModels`: keep the keys exactly as written below.
- **Is the server there?** Before the editor opens, the program asks the NATS server's monitoring page, `GET http://<server>:8222/varz` (`[nats] monitor_url`); start the server with `-m 8222`. This is HTTP, not a NATS request.
- **Timeout.** Requests wait for one reply, up to `[nats] timeout_ms` (default 10 s). `%s.close` waits at most 3 s.
- **Success rules.** Vision Studio treats a reply as a **failure** when any of these hold:
  - a numeric `code` / `status` outside 200–299;
  - `status` is `error`, `failed`, `nok`, `rejected` or `invalid`;
  - `ok: false`, `success: false` or `"Valid Config": false`;
  - `completed: false` or `"completed?": false`;
  - an `error` text (fault injection).

  Anything else, plain text included, is a success. The message shown comes from `message` / `error` / `data.message` / `data.response` / `data.status` / `status`.

## Overview

| # | Subject | Sent by (UI control) | Payload keys |
|---|---|---|---|
| 1 | `%s.loadTesterConfig` | Toolbar **Start** | the whole tester JSON |
| 2 | `%s.stop` | Toolbar **Stop** | `{}` |
| 3 | `%s.close` | Closing the program (window, tray Quit, last web tab) | `{}` |
| 4 | `%s.healthCheck` | Start-up, 20 s after Start, every 5 min, status-bar click | `{}` |
| 5 | `%s.channel.connect` | Connect All / Connect / Initialize SERDES | `cameraModels`, `channelNames[]` |
| 6 | `%s.logging.startStop` | Start / Stop Logging | `cameraModel`, `Action` |
| 7 | `%s.logging.pauseResume` | Pause / Resume Logging | `cameraModel`, `Action` |
| 8 | `%s.channel.i2cCheck` | Start / Stop Continuous Monitoring | `cameraModel`, `channel`, `state` |
| 9 | `%s.set.pulse.configuration` | Pulse › Update | `Pulse Configuration Cluster`, `Cluster` |
| 10 | `%s.start.pulse` | Pulse › Start | `cameraModel`, `channelName` |
| 11 | `%s.stop.pulse` | Pulse › Stop | `cameraModel`, `channelName` |
| 12 | `%s.errorInfo.frameErrorMonitoring` | Frame Analysis Worker › Fetch | `cameraModel`, `channel`, `option` |
| 13 | `%s.channel.fusaCheck` | Reaction FuSa › Check FuSa | `reaction_analyzer_config`, `channelName`, `cameraModel` |
| 14 | `%s.faultInjection.setEmbeddedLineFault` | Embedded Line Injection › Enable / Disable | `cameraModel`, `fault`, `enableFault` |
| 15 | `%s.faultInjection.setI2CFault` | I2C Injection › Enable / Disable | `cameraModel`, `fault[]`, `enableFault` |
| 16 | `%s.channel.getFirstFrame` | First valid frame › Execute | `cameraModel`, `channelName` |
| 17 | `%s.channel.powerEnable` | Camera power switch › on | `cameraModel`, `channelName` |
| 18 | `%s.channel.powerDisable` | Camera power switch › off | `cameraModel`, `channelName` |
| 19 | `%s.channel.getVoltage` | Get Voltage; every 10 s with *Every 10 s* on | `cameraModel`, `channelName` |
| 20 | `%s.channel.getCurrent` | Get Current; every 10 s with *Every 10 s* on | `cameraModel`, `channelName` |
| 21 | `%s.channel.sendI2CFile` | Send file / Flash Boot Loader / Erase Flash | `cameraModel`, `channelName`, `filepath` |
| 22 | `%s.channel.sendI2C` | I2C Transaction › Execute | `i2c[]`, `cameraModel`, `channelName` |
| 23 | `%s.channel.flashFW` | File › Camera Flashing › Flash Firmware | `cameraModel`, `channelName`, `filepath` |
| 24 | `%s.channel.frameGrab` | Save Image / Save Raw / Save Multiple | `cameraModels`, `channelName`, `type`, `path` |
| 25 | `%s.show.imageDisplay` | Selecting a virtual channel / Show Image | `cameraModel`, `channelName`, `virtualChannel` |
| 26 | `%s.image.refresh` | Refresh Image (Single streaming mode) | `cameraModel`, `channelName` |
| 27 | `%s.image.getELInfo` | Get EL Info | `cameraModels`, `channelName` |
| 28 | `%s.image.saveEL` | Save Lines | `cameraModel`, `channelName`, `line_position`, `number_of _frame` |
| 29 | `%s.measurements.query_measurements` | Frame Analysis charts, I2C worker tabs | `query`, `return_data` |
| 30 | `%s.channel.frameInfo` | *(testing: Robot keywords)* | `cameraModel`, `channelName` |
| 31 | `%s.frameInfoAll` | *(testing: Robot keywords)* | `{}` |
| 32 | `%s.i2cMonitorAll` | *(testing: Robot keywords)* | `{}` |
| 33 | `%s.channel.selection` | Open bench › channel picker (Cockpit, Show channels) | `cameraModel`, `channels[]` |

**Subscriptions** (the backend publishes, Vision Studio listens):

| Subject | When | Message |
|---|---|---|
| `%s.frameInfo.<cameraModel>.<channel>` | every frame while streaming | frame info per VC |
| `%s.cameraflash.progress` / `%s.cameraflash.complete` | while a firmware flash runs | progress, then completion |

---

## 0. Open bench › camera wall

### `%s.channel.selection` — channel picker (first time in Cockpit, and Show channels)
Choosing Cockpit for the first time in a run asks which channels to watch: at most 4, from any camera models.
Start itself stays in Classic and sends nothing. Confirming sends
one request per camera model, with its chosen channels in the order they were ticked:
```json
{ "cameraModel": "sample", "channels": ["front", "rear"] }
```
A camera model that had channels on the wall and has none now is sent with `"channels": []`, so the backend
can stop writing its images. The reply follows the generic success rules; a refusal keeps the picker open and
shows the message.

**For now** (December 2026) the backend writes one shared memory, the existing `[image] shared_memory`: after
the selection Vision Studio sends `%s.show.imageDisplay` for the first chosen channel and shows that memory in its
tile. **Show live here** on another tile, or opening a channel in the viewer, sends `%s.show.imageDisplay` for
that channel. **Planned:** the backend writes each chosen channel to a shared memory of its own, named
`<[image] shared_memory>_<cameraModel>_<channel>` (default `Local\SharedImageMemory_sample_front`), in the same
layout as the Image Display memory: 32-bit `0xAARRGGBB` pixels, no header. Width and height come from the tester
configuration of the channel's first virtual channel, as for Image Display.

## 1. Start, stop, close, health

### `%s.loadTesterConfig` — Start
Payload: the complete tester configuration JSON, exactly as Save writes it.
```json
{ "cameraTester": { "testerName": "…", "testModes": [ … ] } }
```
Reply:
```json
{ "status": "ok" }
```
Refused when `status` is `error` / `failed` / `nok`, or `ok: false` / `success: false`. Run mode starts only on success.

### `%s.stop` — Stop
```json
{}
```
```json
{ "status": 200, "data": { "status": "stopped" } }
```
Vision Studio returns to editing even without a confirmation (logged in the Backend tab).

### `%s.close` — the program closes
Sent when the window closes, on tray **Quit**, or in web mode when the last browser tab has been closed for 10 s. Waits at most 3 s.
```json
{}
```
```json
{ "status": 200, "data": { "status": "closed" } }
```

### `%s.healthCheck`
Sent at start-up, 20 s after Start, every 5 minutes, and when the status-bar item is clicked.
```json
{}
```
```json
{ "application_active": true, "timestamp": "04-12-2026 06:14:30", "healthy": true, "version": "2.4.0 (build 118)" }
```
`version` (optional) is the backend's own build version, shown in Help › Info; without it Info says *Not reported by the backend*.
`application_active` means the backend runs; `healthy` means its workers are active (FPGA board initialized). The status bar shows:

| Status bar | Condition |
|---|---|
| Backend healthy (green) | both true |
| Backend running · workers not active (amber) | `application_active` true, `healthy` false |
| Backend: not running (red) | `application_active` false |
| Backend: no reply (red) | no reply within the timeout |

---

## 2. Camera model › Status

### `%s.channel.connect` — Connect All / Connect / Initialize SERDES
```json
{ "cameraModels": "sample", "channelNames": ["front", "rear"] }
```
Reply as specified (malformed JSON; Vision Studio repairs and reads it):
```text
{"code":200,{"data":{"cameraModels":"sample","channelNames":["front","rear"],"status":"connected","first frame":[123.94,124.03]}}}
```
`first frame` holds the first-frame time in ms, one value per channel in `channelNames` order. Connect on a channel page sends a single channel.

### `%s.logging.startStop` — Start / Stop Logging
```json
{ "cameraModel": "sample", "Action": "start" }
```
`Action`: `"start"` or `"stop"`.
```json
{ "status": 200, "data": { "cameraModel": "sample", "status": "Done" } }
```

### `%s.logging.pauseResume` — Pause / Resume Logging
```json
{ "cameraModel": "sample", "Action": "pause" }
```
`Action`: `"pause"` or `"resume"`. The reply is the same as for logging.

### `%s.channel.i2cCheck` — Start / Stop Continuous Monitoring
One request per configured channel of the camera model.
```json
{ "cameraModel": "sample", "channel": "front", "state": true }
```
```json
{ "status": "ok" }
```

---

## 3. Camera model › Pulse (CaptureMode only)

### `%s.set.pulse.configuration` — Update
```json
{
  "Pulse Configuration Cluster": {
    "T_High_0.1us": 10000,
    "T_Low_0.1us": 32330,
    "GPIO_Settings": {
      "SERDES_ID": "None",
      "GPIO": 0,
      "Output_Enable": [true, false, false, true, false, false, false, false, false, false, false, false]
    },
    "Pulse_Mode": "Continuous"
  },
  "Cluster": { "cameraModel": "sample", "channelName": "front" }
}
```
```json
{ "Valid Config": true }
```
- `T_High_0.1us` / `T_Low_0.1us` are in units of 0.1 µs (10000 = 1 ms).
- `Pulse_Mode` is `Continuous` or `Forward_PXI_Trig`.
- `Output_Enable` holds 12 booleans.
- `SERDES_ID`: only `None` is confirmed (`Serializer` / `Deserializer` are placeholders).
- `"Valid Config": false` means the configuration was refused.

### `%s.start.pulse` / `%s.stop.pulse` — Start / Stop
```json
{ "cameraModel": "sample", "channelName": "front" }
```
The reply is not specified; the generic success rules apply.

---

## 4. Frame Analysis Worker

### `%s.errorInfo.frameErrorMonitoring` — Fetch
On the camera model page, one request per channel, sent together. On a Frame Analysis Worker node, only its channel. Auto Fetch repeats it every *Interval (Sec)* (default 20).
```json
{ "cameraModel": "sample", "channel": "front", "option": "500" }
```
`option` is a string.
```json
{
  "Reply Data": [
    { "timeStamp": "2026-07-30T11:34:33.465Z", "Error": "CRC Error:", "Message": "26 ocurrencies in the last second" }
  ],
  "channel": "front",
  "cameraModel": "sample"
}
```
Shown as Timestamp (local time) · Error (`Error` + `Message`) · Channel, newest first.

---

## 5. Reaction FuSa (CaptureMode, rules from the project)

### `%s.channel.fusaCheck` — Check FuSa
`reaction_analyzer_config` is the chosen rule exactly as saved.
```json
{
  "reaction_analyzer_config": {
    "faultName": "Decoder Test",
    "description": "Test",
    "trigger": {
      "source_worker": "I2C Worker",
      "parameter_name": "Write _Payload",
      "operator": "Equal to",
      "value": "0x38,0x36,0xC6,[0x1F,0xF8]",
      "trigger_data": "0x38,0x3A,0xBE,[0x00,0x00]\n0x38,0x36,0xC6,[0x1F,0xF8]"
    },
    "expectation": {
      "source_worker": "FM Worker",
      "parameter_name": "EML",
      "operator": "Equal to",
      "value": "14,1,[0x11]",
      "timeout_ms": 30
    }
  },
  "channelName": "CH0",
  "cameraModel": "Renault"
}
```
```json
{ "fusa_time": 22, "status": "passed", "data": "DEBA", "code": 200 }
```
- `fusa_time` is shown as *Time taken for Reaction (ms)*.
- `data` is shown as hex bytes ("DEBA" → `0xDE, 0xBA`).
- `status` `passed` lights green; `failed` or a non-2xx `code` lights red.

---

## 6. Fault injection (PassthroughMode, faults from the project)

### `%s.faultInjection.setEmbeddedLineFault` — Embedded Line Injection › Enable / Disable
One fault at a time. Disable sends the same fault with `"enableFault": false`.
```json
{
  "cameraModel": "SVS",
  "fault": {
    "faultName": "OverTemp_AllCams", "description": "…",
    "virtualChannel": 255, "mode": 0, "faultValues": "80",
    "dataIdentifier": 19, "position": 26, "length": 1, "lineNumber": 0,
    "crcAlgorithm": 3, "crcPosition": 950, "enableMipiCrcFault": false,
    "operation": 1, "frameQuantity": 0
  },
  "enableFault": true
}
```
```json
{}
```
An object with `error`, a failed `status` or a non-2xx `code` is a refusal; the message is shown and the state doesn't change.

### `%s.faultInjection.setI2CFault` — I2C Injection › Enable / Disable
The ticked faults, as one list.
```json
{
  "cameraModel": "SVS",
  "fault": [
    { "faultName": "CRC-Corruption_SerDesInit_1", "description": "…", "slaveAdress": 17, "i2cMode": 1,
      "registerAdress": "3180", "commandType": 0, "interceptAttempt": 255, "faultValues": "CC", "setAckNack": 0 },
    { "faultName": "CRC-Corruption_SerDesInit_2", "description": "…", "slaveAdress": 17, "i2cMode": 1,
      "registerAdress": "3181", "commandType": 0, "interceptAttempt": 255, "faultValues": "BC", "setAckNack": 0 }
  ],
  "enableFault": true
}
```
```json
{}
```
The spellings `slaveAdress` and `registerAdress` are as specified. `commandType` 0 = Read, 1 = Write.

---

## 7. Channel › Status

All of these except Send file use the same payload:
```json
{ "cameraModel": "sample", "channelName": "front" }
```

| Subject | Control | Reply (as specified) | Shown |
|---|---|---|---|
| `%s.channel.getFirstFrame` | First valid frame › Execute | `{"code":200,"data":{…,"first frame":123.9}}` | First Frame time (ms) |
| `%s.channel.powerEnable` | Camera power › Execute (Enable) | `{"code":200,"data":{"response":"power enabled sucessfully"}}` | Response |
| `%s.channel.powerDisable` | Camera power › Execute (Disable) | `{"code":200,"data":{"response":"power disabled sucessfully"}}` | Response |
| `%s.channel.getVoltage` | Get Voltage | `{"code":200,"data":{…,"voltage":9.73}}` | Voltage (V) |
| `%s.channel.getCurrent` | Get Current | `{"code":200,"data":{…,"current":0.73}}` | Current (A) |

### `%s.channel.sendI2CFile` — Send file (also Flash Boot Loader and Erase Flash)
`filepath` is the full path of the `.txt` script on the **backend PC**.
```json
{ "cameraModel": "sample", "channelName": "front", "filepath": "c:\\path\\to\\file.txt" }
```
```json
{ "completed": true, "Response": [44] }
```
`completed: false` means it failed. `Response` bytes are shown as hex and decimal: `0x2C (44)`.

---

## 8. Channel › I2C Transaction

### `%s.channel.sendI2C` — Execute
```json
{
  "i2c": [
    { "operation": "Read", "slave": "0x5E", "bit": "", "data": "AC03", "number_of_bits_to_read": 1,
      "mode": "8 Bit", "mask": "", "expectation": "", "name": "" }
  ],
  "cameraModel": "sample",
  "channelName": "front"
}
```
```json
{ "response": [ { "mode": "read", "mask": "", "expectation": "", "response": [55], "name": "" } ] }
```
- `operation` is `Read` or `Write`; `mode` is `8 Bit` or `16 Bit`.
- `slave` is `0x` + upper-case hex.
- `data` is the register address (plus the data for writes) as one upper-case hex string; Input Data can be typed as `AC03`, `0xAC 0x03` or `AC,03`.
- `number_of_bits_to_read` carries the number of **bytes** to read (1–256); it is 0 for writes.
- Response values are shown as hex and decimal: `0x37 (55)`.

---

## 9. Camera Flashing (File menu, Run mode only)

The steps run in this order; each one lights up when done:

| Step | Subject | Payload |
|---|---|---|
| Initialize SERDES | `%s.channel.connect` | `{"cameraModels":"sample","channelNames":["front"]}` |
| Flash Boot Loader (`.txt`) | `%s.channel.sendI2CFile` | `{"cameraModel":"sample","channelName":"front","filepath":"c:\\flash\\boot.txt"}` |
| Erase Flash (`.txt`) | `%s.channel.sendI2CFile` | same, with the erase script |
| Flash Firmware (`.bin`) | `%s.channel.flashFW` | `{"cameraModel":"sample","channelName":"front","filepath":"c:\\path\\to\\fw.bin"}` |

### `%s.channel.flashFW` reply
```json
{ "Camera Info": { "cameraModel": "SVS01", "channelName": "SVC1" }, "Path": "c:\\flash\\test.bin", "status": "flashing started" }
```

### Progress (subscription `%s.cameraflash.*`)
`%s.cameraflash.progress`:
```json
{ "number_of_bytes _written": 23, "error_status": { "status": false, "code": 0, "source": "" }, "total_byte": 230, "read_response": [45, 78] }
```
- Bar = written / total. The key is read with or without the space.
- `error_status.status: true` means the flash failed.

`%s.cameraflash.complete` ends it:
```json
{ "completed?": true, "bytes_written": 230 }
```

---

## 10. Virtual channel › Image Display

### `%s.channel.frameGrab` — Save Image / Save Raw / Save Multiple
`path` is a folder on the **backend PC** (default `C:\log`).
```json
{ "cameraModels": "sample", "channelName": "front", "type": "Image", "path": "c:\\log" }
```
`type`: `Image` (.bmp) or `Raw_BigEndian` (.bin). Save Multiple sends one request after the other and stops at the first failure.
```json
{ "status": 200, "data": { "cameraModel": "SVS", "data": [ { "channel": "CH0_In", "": "c:\\log\\SVS-CH0_In (10).bmp" } ] } }
```
The file path is under an empty key, as specified.

### `%s.show.imageDisplay` — selecting a virtual channel / Show Image
Switches the live image (shared memory) to this virtual channel. It is sent automatically when a VC is selected in Run mode, except when the mode has `multiple_display: true`.
```json
{ "cameraModel": "MSIL_SVC", "channelName": "CH1", "virtualChannel": "Image" }
```
`virtualChannel` is the VC's **Name**. The reply is not specified (generic success rules).

### `%s.image.refresh` — Refresh Image (Single streaming mode only)
Also sent right after Show Image in Single streaming mode.
```json
{ "cameraModel": "MSIL_SVC", "channelName": "CH1" }
```
The reply is not specified. If it holds an image path or a base64 image, Vision Studio shows it.

**Live image:** not NATS. The backend writes 32-bit `0xAARRGGBB` pixels, with no header, to the Windows shared memory named in `[image] shared_memory` (default `Local\SharedImageMemory`).

---

## 11. Virtual channel › Embedded Line Info

### `%s.image.getELInfo` — Get EL Info
```json
{ "cameraModels": "sample", "channelName": "front" }
```
```json
{
  "code": 200,
  "response": {
    "channelName": "front", "cameraModel": "sample",
    "EL_Response": [ { "Name": "Temp", "EL Data": "0A0D", "Calculated Value": "…" } ],
    "EL Raw": [[2, 0]],
    "Bitwise Monitoring": [ { "Name": "…", "Hex Value": "…", "Binary Value": "…", "Errors": ["fr"] } ]
  }
}
```

### `%s.image.saveEL` — Save Lines
```json
{ "cameraModel": "sample", "channelName": "front", "line_position": 1, "number_of _frame": 1 }
```
`number_of _frame` contains a space, as specified.
```json
{ "code": 200, "response": { "EL_Response": [ { "Name": "Temp", "EL Data": "0A0D" } ], "EL Raw": [[0, 4]] } }
```
**Save to CSV** is local; nothing is sent.

---

## 12. Measurement log (DuckDB on the backend)

### `%s.measurements.query_measurements`
Used by the virtual channel's Frame Analysis charts (one request per signal) and the I2C worker tabs (I2C Transactions, Register Monitoring, Error Count, Temperature).
```json
{ "query": "SELECT * FROM measurement_data WHERE device = 'CH0' AND record = 'Frame_Measurement' AND units = 'Width' ORDER BY timestamp DESC LIMIT 500;", "return_data": true }
```
Reply: a JSON array of `measurement_data` rows (an array inside `data` / `rows` / `result` is accepted too). An object without rows is an error.
```json
[ { "timestamp": "2026-12-02 10:15:01.123456", "measurement_type": "SVC1_CH0_Width", "measurement_value": 1920,
    "status": "Passed", "units": "Width", "device": "CH0", "record": "Frame_Measurement", "metadata": "{\"VC\":0}" } ]
```
- `device` is the channel's Channel Name, with `'` doubled. `measurement_type` is `<CameraModel>_<Channel>_<Measurement>`, for frame and I2C rows alike.
- When two camera models of the tester have a channel with the same name, the query also names the camera model: `WHERE device = 'Front' AND starts_with(measurement_type, 'SVC1_Front_') AND record = ...`. `<CameraModel>` must therefore be the Camera Model Name of the tester.
- Every `status` except `Passed`, `Pass`, `Skipped`, `OK` and empty counts as failed.
- `LIMIT` is 500 for the Frame Analysis charts; on the I2C worker tabs it follows Fetch Options (Latest 500, the default, / 5000 / 10000 / none for All).

| `record` | Used by | `units` / notes |
|---|---|---|
| `Frame_Measurement` | Frame Analysis charts | `FrameRate`, `FPGACounter`, `Width`, `Height` |
| `I2C_Transaction` | I2C Transactions | metadata: `slave address`, `registers`, `read data`, `mode` |
| `I2C_RegisterMonitor` | Register Monitoring | metadata: `command`, `response`, `config["Error String"]` |
| `I2C_Error_Count` | Error Count | metadata: `command`, `response`, `config["Error String"/"Error Description"]` |
| `I2C_Temperature` | Temperature | metadata: `config["Min Limit"/"Max Limit"/"Description"]` |

---

## 13. Live frame information (subscription)

### `%s.frameInfo.<cameraModel>.<channel>`
Vision Studio subscribes to `%s.frameInfo.<cameraModel>.*`. The backend publishes every frame; the UI redraws at most 10 times a second and greys out a channel that has been silent for 2 s.
```json
{ "cameraModel": "sample", "channel": "front",
  "FrameInfo": [ { "vc": 0, "fps": 30.2, "frameCounter": 1233, "imageWidth": 1280, "imageHeight": 960, "FrameDropCounter": 0, "BitRate": 0.56 } ] }
```
`BitRate` is shown in Gbps.

---

## 14. Testing endpoints (Robot Framework keywords; not used by the UI)

Specified on December 10, 2026; implemented in `tests/robot/VisionBackend.py` and the fake backend.

### `%s.channel.frameInfo` — frame info of one channel (on request)
```json
{ "cameraModel": "sample", "channelName": "front" }
```
```json
{ "cameraModel": "sample", "channel": "front",
  "FrameInfo": [ { "vc": 0, "fps": 30.09, "frameCounter": 234, "imageWidth": 1280, "imageHeight": 964, "FrameDropCounter": 0, "BitRate": 0.58 } ] }
```

### `%s.frameInfoAll` — every configured camera model and channel
```json
{}
```
```json
[ { "cameraModel": "sample", "channel": "front", "FrameInfo": [ { "vc": 0, "fps": 30.09, "frameCounter": 234, "imageWidth": 1280, "imageHeight": 964, "FrameDropCounter": 0, "BitRate": 0.58 } ] } ]
```

### `%s.i2cMonitorAll` — I2C monitoring results of every channel
```json
{}
```
```json
[ { "i2c_cm": { "I2C Checking": [ { "measurement_type": "CH0_Sensor Temperature", "measurement_value": 35.6, "status": "Passed", "metadata": "{}" } ],
                "timestamp": "11-12-2026:16:59" },
    "cameraModel": "sample", "channelName": "front" } ]
```

To confirm with the backend team:
- the reply for an unknown camera model or channel (the fake backend answers `{"code": 404, …}`);
- the values before a channel is connected (the fake backend sends zeros);
- whether `i2cMonitorAll` lists only channels with continuous monitoring on (the fake backend lists all channels).

---

## Appendix: proposed interface of the new capture backend (`vs_capture.exe`, design only)

The backend design discussion (December 14, 2026) proposes a different interface for the planned C++ capture service. **It is not implemented**, and Vision Studio does not use it. Subjects start with `vs.<node>` (for example `vs.pxi-01`):

| Subject | Kind | Payload → reply |
|---|---|---|
| KV `VS_CONFIG` / `node.<node>` | KV watch | full config document |
| `vs.<node>.config.apply` | request/reply | config document → `{ok, errors[], plan[]}` |
| `vs.<node>.config.get` | request/reply | → active config + `config_id` |
| `vs.<node>.cmd` | request/reply | `{action, target?, args?}` → `{ok, error?}`; actions `start`, `stop`, `record.start`, `record.stop`, `channel.reinit`, `board.reset`, `i2c.write`, `i2c.read`, `preview.set`, `shutdown` |
| `vs.<node>.hello` | publish | version, node, boards detected, start time |
| `vs.<node>.status` | publish (on change + 1 s) | service, board and channel states, `config_id`, `session_id` |
| `vs.<node>.telemetry.<b>.<ch>` | publish (1 s) | fps, MB/s, frames, drops by cause, queue depth, DMA fill % |
| `vs.<node>.frame.<b>.<ch>.info` | publish (every frame) | `{frame_id, hw_ts_ns, host_ts, w, h, dt, vc, bytes, crc, flags}` |
| `vs.<node>.frame.<b>.<ch>.preview` | publish (≤ max_fps) | JPEG bytes; headers `Frame-Id`, `Hw-Ts`, `Width`, `Height`, `Src-Width`, `Src-Height` |
| `vs.<node>.event` | publish | `{level, code, target, msg, ts}` |
| `vs.<node>.log` | publish | warn-level-and-above log lines |

If this backend is built, Vision Studio needs an adapter or a mapping from the `%s.*` requests above.
