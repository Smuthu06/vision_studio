# Robot Framework keywords for the vision backend

`VisionBackend.py` is a Robot Framework library with one keyword for each NATS request that Vision
Studio sends to the backend, plus the frame information and I2C monitoring requests used for
testing. Every keyword sends exactly the payload of the specification
(`claude/run-mode-nats-interface.md` in the project) and fails when the backend refuses, by the same
rules as Vision Studio. The keyword documentation is in [`VisionBackend.html`](VisionBackend.html).

```
tests/robot/
  VisionBackend.py            the library
  VisionBackend.html          its keyword documentation (python -m robot.libdoc VisionBackend.py VisionBackend.html)
  resources/vision_bench.resource   bench variables (URL, topic, camera model, channels, limits, files) + setup keywords
  tests/01_smoke.robot … 09_backend_errors.robot   sample suites
  testdata/                   sample testers, FuSa rules, faults, flash scripts
  run_against_fake.py         runs the suites against the fake backend (no bench needed)
  test_vision_backend.py      unit tests of the library
```

## Install

```bat
python -m pip install -r tests\robot\requirements.txt      :: robotframework, nats-py
```

## Run

Against the fake backend (`e2e/fake_nats.py`), to try the library:

```bat
python tests\robot\run_against_fake.py                         :: all suites, report in tests\robot\results\
python tests\robot\run_against_fake.py --include flashing      :: only the tests tagged flashing
python tests\robot\run_against_fake.py --topic acme            :: another topic, as [Topic Name] topic
```

Against the bench: give the NATS server, the topic and your names on the command line (or change
`resources/vision_bench.resource`). File paths for flashing and I2C scripts are paths **on the
backend PC**.

```bat
robot -v NATS_URL:nats://10.0.0.5:4222 -v TOPIC:vision ^
      -v CAPTURE_TESTER:D:\CTP\configurations\tester_configuration\MyTester_v1.0.0.json ^
      -v CAMERA:Front_Camera -v FIRMWARE:C:\flash\fw_2.1.bin ^
      --outputdir results tests\robot\tests
```

In your own suites, take the URL, timeout and topic from the program's INI:

```robotframework
*** Settings ***
Library    VisionBackend.py    ini=D:/CTP/CTP_UI.ini      # [nats] url, [nats] timeout_ms, [Topic Name] topic

*** Test Cases ***
Front Camera Streams At 30 fps
    Load Tester Config    D:/CTP/configurations/tester_configuration/MyTester_v1.0.0.json
    Wait Until Backend Is Healthy
    Connect Channels    Front_Camera    Front    Rear
    ${info} =    Get Channel Frame Info    Front_Camera    Front
    Frame Rate Should Be Within    ${info}    29.5    30.5
    Frames Should Not Drop    ${info}
    [Teardown]    Stop Tester
```

## Keywords and NATS subjects

Subjects are written with `vision` as the first word; the library replaces it with the topic, as
Vision Studio does. `camera_model` is the tester camera model's *Camera Model Name*; `channel` is
the channel's *Channel Name*.

| Keyword | Subject | Payload |
| --- | --- | --- |
| **Load Tester Config** `json_path` | `vision.loadTesterConfig` | the content of the tester JSON file, as saved |
| Stop Tester | `vision.stop` | `{}` |
| Close Backend | `vision.close` | `{}` |
| Get Backend Health · Backend Should Be Healthy · Wait Until Backend Is Healthy | `vision.healthCheck` | `{}` |
| Connect Channels `camera_model` `*channels` | `vision.channel.connect` | `{"cameraModels","channelNames":[…]}` |
| Start / Stop Logging | `vision.logging.startStop` | `{"cameraModel","Action":"start"/"stop"}` |
| Pause / Resume Logging | `vision.logging.pauseResume` | `{"cameraModel","Action":"pause"/"resume"}` |
| Set Continuous Monitoring `camera_model` `state` `*channels` | `vision.channel.i2cCheck` (per channel) | `{"cameraModel","channel","state"}` |
| Set Pulse Configuration | `vision.set.pulse.configuration` | `{"Pulse Configuration Cluster":{…},"Cluster":{…}}` |
| Start Pulse / Stop Pulse | `vision.start.pulse` / `vision.stop.pulse` | `{"cameraModel","channelName"}` |
| Get Frame Errors | `vision.errorInfo.frameErrorMonitoring` | `{"cameraModel","channel","option":"500"}` |
| Check FuSa `rule` | `vision.channel.fusaCheck` | `{"reaction_analyzer_config":rule,"channelName","cameraModel"}` |
| Set Embedded Line Fault `fault` `enable` | `vision.faultInjection.setEmbeddedLineFault` | `{"cameraModel","fault","enableFault"}` |
| Set I2C Faults `faults` `enable` | `vision.faultInjection.setI2CFault` | `{"cameraModel","fault":[…],"enableFault"}` |
| Get First Frame Time | `vision.channel.getFirstFrame` | `{"cameraModel","channelName"}` |
| Enable / Disable Camera Power | `vision.channel.powerEnable` / `powerDisable` | same |
| Get Voltage / Get Current | `vision.channel.getVoltage` / `getCurrent` | same |
| Send I2C File `filepath` | `vision.channel.sendI2CFile` | `{"cameraModel","channelName","filepath"}` |
| Send I2C Transactions · I2C Read · I2C Write | `vision.channel.sendI2C` | `{"i2c":[…],"cameraModel","channelName"}` |
| Save Image / Save Raw Frame `folder` | `vision.channel.frameGrab` | `{"cameraModels","channelName","type":"Image"/"Raw_BigEndian","path"}` |
| Show Image Display `virtual_channel` | `vision.show.imageDisplay` | `{"cameraModel","channelName","virtualChannel"}` |
| Refresh Image | `vision.image.refresh` | `{"cameraModel","channelName"}` |
| Get Embedded Line Info | `vision.image.getELInfo` | `{"cameraModels","channelName"}` |
| Save Embedded Lines | `vision.image.saveEL` | `{"cameraModel","channelName","line_position","number_of _frame"}` |
| Query Measurements `query` · Get Frame Measurements | `vision.measurements.query_measurements` | `{"query","return_data":true}` |
| **Get Channel Frame Info** | `vision.channel.frameInfo` | `{"cameraModel","channelName"}` |
| **Get All Frame Info** | `vision.frameInfoAll` | `{}` |
| **Get All I2C Monitor Results** | `vision.i2cMonitorAll` | `{}` |
| Wait For Frame Info Message | subscription `vision.frameInfo.<cameraModel>.<channel>` | |
| Flash Firmware File | `vision.channel.flashFW` | `{"cameraModel","channelName","filepath"}` |
| **Flash Camera** | the whole flashing sequence, below | |
| Send Backend Request `subject` `payload` | any subject | any JSON |

Checks: Reply Should Be Successful · Reply Should Fail · Frame Rate Should Be Within ·
Image Size Should Be · Frames Should Not Drop · Frame Counter Should Increase ·
Get Frame Info For Channel · I2C Monitoring Should Pass · Get I2C Measurement.

### Flash Camera

One keyword for the Camera Flashing window's sequence. It stops at the first step that fails:

1. Initialize SERDES: `vision.channel.connect` (skip with `connect=${FALSE}`).
2. Flash Boot Loader: `vision.channel.sendI2CFile` with the boot loader script (`.txt`). It must reply `completed: true`.
3. Erase Flash: `vision.channel.sendI2CFile` with the erase script (`.txt`).
4. Flash Firmware: `vision.channel.flashFW` with the firmware (`.bin`). The keyword subscribes to
   `vision.cameraflash.*` first, logs the progress every 10 %, fails on `error_status.status: true`
   and finishes on `vision.cameraflash.complete` (`completed?` must not be false).

```robotframework
&{result} =    Flash Camera    Front_Camera    Front
...    boot_loader_script=C:/flash/boot.txt    erase_script=C:/flash/erase.txt
...    firmware=C:/flash/fw_2.1.bin    timeout=10 min
Should Be Equal As Integers    ${result}[bytes_written]    ${result}[total_bytes]
```

A script left empty skips its step. The result has `first_frame`, `boot_loader` and `erase` (the
`Response` bytes), `bytes_written`, `total_bytes` and `seconds`.

## The sample suites

| Suite | What it shows |
| --- | --- |
| `01_smoke` | health check, loading testers from JSON files, stop |
| `02_channel_power` | data-driven tests (one line per channel): power cycle, voltage/current limits, first frame |
| `03_frame_info` | `frameInfo` / `frameInfoAll`, FPS and image size limits, no dropped frames, counter increases, the live subscription, unknown channel refused |
| `04_i2c` | continuous monitoring, `i2cMonitorAll` all passed, temperature limits, register read/write, scripts, the measurement log |
| `05_camera_flashing` | Flash Camera on one channel and on all channels (template), firmware only, wrong file types, missing firmware |
| `06_pulse_logging` | pulse configuration (template with timing variants), start/stop, invalid settings, logging with pause |
| `07_fault_injection_fusa` | EL and I2C faults on the PassthroughMode tester, a fault built in the test, FuSa passed / failed, frame errors |
| `08_image_embedded_line` | live image, saving images and raw frames, embedded line, frame rate history |
| `09_backend_errors` | local checks of Load Tester Config; with the fake backend: refusals, checking a refusal, unhealthy backend, timeout |

Tags (`smoke`, `power`, `frame-info`, `i2c`, `flashing`, `pulse`, `logging`, `fault-injection`,
`fusa`, `image`, `negative`) select tests: `--include smoke`, `--exclude negative`.

The fake backend answers like the specification and keeps no hardware state: it returns fixed
values (9.73 V, 30 fps, 35.6 °C…), "flashes" any file that exists and fails FuSa rules whose name
contains "fail". The limits in the resource file suit it; set the real limits for your bench.
