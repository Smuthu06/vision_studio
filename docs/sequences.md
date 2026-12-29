# Test sequences (`*.sequence.json`)

A sequence is a list of steps that Vision Studio runs on the running tester: power, connect, measure,
read I2C, watch the frame information, show an image to the operator, snap images. Each result is
checked against limits. Sequences are saved in the sequence folder (`[app] sequence_dir`) and shared through
the CTP Configuration Manager like project and tester files (slot *Test Sequence*, optional).

**Write one:** File › New › Sequence. The editor fills its lists from the tester you choose and shows every
problem while you type; the file format below is what it saves.

**Run one:** Start the tester → **Sequence** (next to Cockpit and Classic) → **Open…** → **Run**.
The file is checked against the running tester first; a file with errors lists them and cannot run.
**Edit** opens it in the editor; **New sequence for this tester** starts from a smoke test for its first channel.

While a sequence runs, the view switch and **Stop** wait for it: **Pause** holds before the next step,
**Abort** stops the current step. The **cleanup** steps always run, also after a failure or Abort.
**Save result** writes `<sequenceId>_<yyyymmdd_hhmmss>_result.json` with every step, its
measurements and limits.

## File

```json
{
  "schemaVersion": 1,
  "sequenceId": "SVC_SMOKE",
  "title": "SVC smoke test",
  "version": "1.0.0",
  "tester": "MSIL_SVC_Bench",
  "onStepFail": "continue",
  "variables": { "cam": "MSIL_SVC", "ch": "CH4" },
  "steps": [
    { "id": "power", "title": "Camera power on", "feature": "HardwareControl",
      "params": { "cameraModel": "${cam}", "channel": "${ch}", "action": "powerOn" } },
    { "id": "settle", "title": "Let the camera start", "feature": "Wait", "params": { "ms": 2000 } },
    { "id": "vi", "title": "Voltage and current", "feature": "HardwareControl", "requirementId": "REQ-PWR-01",
      "params": { "cameraModel": "${cam}", "channel": "${ch}", "action": "measurePower" },
      "expected": { "voltage": { "min": 11.5, "max": 12.5 }, "current": { "max": 1.0 } } },
    { "id": "connect", "title": "Connect", "feature": "HardwareControl", "retries": 1,
      "params": { "cameraModel": "${cam}", "channel": "${ch}", "action": "connect" },
      "expected": { "firstFrameMs": { "max": 500 } } },
    { "id": "stream", "title": "Stream 5 s", "feature": "FrameAnalysis",
      "params": { "cameraModel": "${cam}", "channel": "${ch}", "durationMs": 5000 },
      "expected": { "fps": { "min": 29, "max": 31 }, "drops": 0, "width": 1280, "height": 960 } },
    { "id": "id", "title": "Read sensor ID", "feature": "I2CTransaction",
      "params": { "cameraModel": "${cam}", "channel": "${ch}", "operation": "Read", "slave": "50",
                  "mode": "16 Bit", "data": "AC03", "count": 1 },
      "expected": { "response": "0x37" } },
    { "id": "look", "title": "Image looks right", "feature": "ImageVisualization",
      "params": { "cameraModel": "${cam}", "channel": "${ch}" },
      "uiView": { "prompt": "Is the image sharp, with correct colours?", "timeoutMs": 60000 } },
    { "id": "snap", "title": "Snap image", "feature": "SnapImage",
      "params": { "cameraModel": "${cam}", "channel": "${ch}", "format": "BMP+RAW" } }
  ],
  "cleanup": [
    { "id": "off", "title": "Camera power off", "feature": "HardwareControl",
      "params": { "cameraModel": "${cam}", "channel": "${ch}", "action": "powerOff" } }
  ]
}
```

| Key | | |
| --- | --- | --- |
| `schemaVersion` | 1 | |
| `sequenceId` | required | used in the result file name |
| `title`, `version` | optional | shown in the runner |
| `tester` | optional | a warning when another tester (its Application Name) runs |
| `onStepFail` | `"stop"` (default) or `"continue"` | what a failed step does to the rest; a step can override it with `onFail` |
| `variables` | optional | `"${name}"` anywhere in a step's text parameters or prompt |
| `steps`, `cleanup` | lists of steps | cleanup always runs |

## Step

| Key | | |
| --- | --- | --- |
| `id` | unique | default `step1`, `step2`… |
| `title` | | shown in the list |
| `feature` | required | see below |
| `intent`, `requirementId` | optional | shown with the step and kept in the result |
| `params` | object | per feature |
| `expected` | object | result name → limit `{ "min", "max", "equals" }`; a bare value means `equals` |
| `uiView` | `{ "prompt", "timeoutMs" }` | operator check; no answer within `timeoutMs` = **skipped** (not passed, does not fail the run) |
| `timeoutMs` | optional | the step ends with an error when it takes longer, even if the backend finishes the request later (the message then says so). Leave it out for no own limit; saving an image can take several seconds |
| `retries` | default 0 | a failed step is tried again |
| `onFail` | `"stop"` / `"continue"` | overrides `onStepFail` |
| `disabled` | `true` | listed, not run |

Results without a limit are still shown and saved ("not checked").

## Features

| Feature | Parameters | Checks | Requests |
| --- | --- | --- | --- |
| `HardwareControl` | `cameraModel`, `channel`, `action`: `powerOn`, `powerOff`, `connect`, `measurePower`, `firstFrame` | `voltage` V, `current` A (measurePower); `firstFrameMs` (connect, firstFrame) | `channel.powerEnable` / `powerDisable` / `connect` / `getVoltage` + `getCurrent` / `getFirstFrame` |
| `FrameAnalysis` | `cameraModel`, `channel`, `vc` (number, default first), `durationMs` (default 5000) | `fps` (average), `fpsMin`, `width`, `height`, `bitRate` Gb/s, `drops` (new dropped frames during the step) | listens to `frameInfo.<cameraModel>.<channel>`; the channel must be connected |
| `I2CTransaction` | `cameraModel`, `channel`, `operation` `Read`/`Write`, `slave` (hex), `data` (hex bytes: register, and the data for a Write), `mode` `8 Bit`/`16 Bit` (default 16), `count` (bytes to read, default 1) | `response` (hex bytes, e.g. `"0x37 0x02"`) | `channel.sendI2C` |
| `I2CMonitoring` (*Continuous monitoring*) | `cameraModel`, `action`: `start`, `stop`, `check`; `channel` (for `start` / `stop`: leave it out for all channels). For `start`: `atEnd` `stop` (default) / `keep`. For `check`: `log` `registers` (default) / `errorCount` / `temperature`, `signal` (one register, counter or sensor by its name in the log; default all), `window` `step` (default, waits `durationMs`, default 10000) / `start` (everything since the sequence started monitoring, no waiting) | for `check`, over the rows logged in that time: `failed` (rows with status failed), `rows`, `min`, `max`, and for `errorCount` `increase` (largest rise of one counter) | `channel.i2cCheck`, once per channel; `measurements.query_measurements` |
| `Logging` | `cameraModel` (all its channels), `action`: `start`, `stop`, `pause`, `resume`. For `start`: `atEnd` `stop` (default) / `keep` | – | `logging.startStop`, `logging.pauseResume` |
| `EmbeddedLine` | `cameraModel`, `channel`, `action` `read` (default) / `save`; read: `item` (name as in Embedded Line Info); save: `position`, `lines` | `data` (hex) and `value` of the item, `items`, `bitErrors` (bitwise items with errors) | `image.getELInfo` / `image.saveEL` |
| `FaultInjection` | `cameraModel` (PassthroughMode), `type` `embeddedLine` / `i2c`, `fault` (its name in the project's Passthrough Faults), `action` `enable` / `disable` | – | `faultInjection.setEmbeddedLineFault` / `setI2CFault` |
| `FusaCheck` | `cameraModel`, `channel`, `rule` (fault name of the project's reaction analysis rule) | passes when the backend reports passed; `timeMs`, `data` (hex) | `channel.fusaCheck` |
| `CameraFlashing` | `cameraModel`, `channel`, `action` `all` (default) / `serdes` / `bootLoader` / `erase` / `firmware`; the files it needs, as full paths on the backend PC: `bootLoader` (.txt), `erase` (.txt), `firmware` (.bin) | `bytes` (firmware bytes written), `seconds` (time to write the firmware) | `channel.connect`, `channel.sendI2CFile` (boot loader, erase), `channel.flashFW`; listens to `cameraflash.*` |
| `SnapImage` | `cameraModel`, `channel`, `format` `BMP` / `RAW` / `BMP+RAW` (default), `path` (folder on the backend PC) | – | `channel.frameGrab` (`Image`, `Raw_BigEndian`) |
| `ImageVisualization` | `cameraModel`, `channel`, `vc` (VC name, default first); with `uiView.prompt` the operator answers Pass / Fail on the live image | operator | `show.imageDisplay` |
| `OperatorPrompt` | `message`; optional `cameraModel` + `channel` to show that channel's live image | operator | – |
| `Wait` | `ms` | – | – |

**Faults never stay on:** a fault that the sequence switched on and did not switch off again (also after a failure or
Abort) is switched off after the cleanup steps, shown as an extra cleanup step *Switch off fault …*.

**Camera flashing** runs SerDes, boot loader, erase and firmware in this order and stops at the first one that fails. A
firmware that is being written is never interrupted: Abort and `timeoutMs` wait for its end, and only then the cleanup
steps (e.g. power off) run. Without any progress for 120 s the step ends with an error and is not retried. Leave
`timeoutMs` out: it covers the whole step.

**Start logging first:** each Start logging makes a new run folder, and Review shows a run from its folder, so a
sequence starts with `Logging` `start` (one step per camera model, before any other step). The editor's checks and
Run warn when no step starts logging first, when it starts after other steps, or when a camera model's logging is
started again later (Run anyway is offered). At the end Vision Studio writes the verdict into the folder's run.json
and the steps, checks and operator decisions into `sequence_results.duckdb`.

**Logging and monitoring end with the sequence:** what a `start` step switched on and no step switched off is stopped
after the cleanup steps, monitoring first (shown as extra cleanup steps *Stop …*), also after a failure or Abort. It
stays on with `"atEnd": "keep"`, or when it was on already before the sequence.

`I2CMonitoring` › `check` fails when nothing was logged in its time: monitoring must run (`start`, or Classic). To watch
the bus in the background of a whole test, start monitoring, run the other steps, then check with `"window": "start"`:

```json
{ "id": "log",   "feature": "Logging",       "params": { "cameraModel": "${cam}", "action": "start" } },
{ "id": "watch", "feature": "I2CMonitoring", "params": { "cameraModel": "${cam}", "action": "start" } },
{ "id": "run",   "feature": "FrameAnalysis", "params": { "cameraModel": "${cam}", "channel": "${ch}", "durationMs": 60000 } },
{ "id": "bus",   "feature": "I2CMonitoring", "params": { "cameraModel": "${cam}", "channel": "${ch}", "action": "check", "window": "start" },
  "expected": { "failed": 0 } }
```

A number parameter can be a variable too: `"durationMs": "${time}"`.

The operator answers with the buttons or the keys **P** (Pass) and **F** (Fail).

## Result file

```json
{ "schemaVersion": 1, "kind": "vision-studio.sequence-result", "file": "smoke.sequence.json",
  "sequenceId": "SVC_SMOKE", "title": "…", "version": "1.0.0", "tester": "MSIL_SVC_Bench",
  "startedAt": 1766400000000, "endedAt": 1766400012000, "verdict": "failed",
  "steps": [ { "id": "vi", "title": "Voltage and current", "feature": "HardwareControl", "requirementId": "REQ-PWR-01",
               "cleanup": false, "status": "failed", "message": "voltage 9.73 V not 11.5 … 12.5 V",
               "measurements": [ { "name": "voltage", "value": 9.73, "unit": "V", "limit": "11.5 … 12.5 V", "ok": false } ],
               "attempts": 1, "startedAt": …, "endedAt": …, "files": [] } ] }
```

`verdict`: `passed`, `failed` (a step failed), `error` (a step could not run: no reply, timeout) or
`aborted`. Skipped steps (operator timeout, disabled, not run after a stop) do not fail a run. Times are
milliseconds since 1970 (UTC).
