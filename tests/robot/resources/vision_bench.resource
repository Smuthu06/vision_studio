*** Settings ***
Documentation       Shared settings and keywords for the vision backend suites.
...
...
...                 The NATS server, timeout and topic (the %s of %s.channel.connect) come from
...                 ${CONFIG_INI}, in the format of the program's INI; point it at the program's own INI
...                 with ``robot -v CONFIG_INI:D:/CTP/CTP_UI.ini tests``. NATS_URL, TOPIC and TIMEOUT,
...                 when given (``-v TOPIC:acme``), win over the file. Every other value below can be
...                 changed the same way, or from a variables file: ``robot -V bench_lab2.py tests``.
Library             ../VisionBackend.py    ini=${CONFIG_INI}
Library             Collections
Library             OperatingSystem


*** Variables ***
# ---- the bench: connection settings from the configuration file; the three below override it when given
${CONFIG_INI}           ${CURDIR}/../vision_backend.ini
${NATS_URL}             ${EMPTY}
${TOPIC}                ${EMPTY}
${TIMEOUT}              ${EMPTY}
# ---- CaptureMode tester: camera model "Front_Camera" with channels Front and Rear
${CAPTURE_TESTER}       ${CURDIR}/../testdata/Sample_CaptureMode_Tester_v1.0.0.json
${CAMERA}               Front_Camera
@{CHANNELS}             Front    Rear
${CHANNEL}              Front
${VC_NAME}              Front_VC0
${IMAGE_WIDTH}          1632
${IMAGE_HEIGHT}         1290
# ---- PassthroughMode tester (fault injection): "Front_Camera" with CH0_In and CH1_In
${PASSTHROUGH_TESTER}   ${CURDIR}/../testdata/Sample_PassthroughMode_Tester_v1.0.0.json
${PT_CHANNEL}           CH0_In
# ---- limits
${FPS_MIN}              29.5
${FPS_MAX}              30.5
${VOLTAGE_MIN}          9.0
${VOLTAGE_MAX}          16.0
${CURRENT_MAX}          1.5
${TEMPERATURE_MAX}      85
${FIRST_FRAME_MAX_MS}   500
# ---- files: paths on the BACKEND PC (the backend opens them)
${FLASH_DIR}            ${CURDIR}/../testdata/flash
${BOOT_LOADER}          ${FLASH_DIR}/boot_loader.txt
${ERASE_SCRIPT}         ${FLASH_DIR}/erase_flash.txt
${FIRMWARE}             ${FLASH_DIR}/firmware_v2.1.bin
${I2C_INIT_FILE}        ${FLASH_DIR}/boot_loader.txt
${SAVE_DIR}             ${TEMPDIR}${/}vision_robot_grabs
# ---- fake backend only: its --mode-file, to make it refuse (09_backend_errors.robot)
${FAKE_MODE_FILE}       ${EMPTY}


*** Keywords ***
Connect To Bench
    [Documentation]    Connects to the NATS server of the bench (${CONFIG_INI}, overridden by NATS_URL / TOPIC / TIMEOUT).
    Connect To Backend    ${NATS_URL}    topic=${TOPIC}    timeout=${TIMEOUT}    ini=${CONFIG_INI}
    ${subject} =    Get Subject    %s.channel.connect
    Log    Subjects are sent as ${subject}

Start Tester
    [Documentation]    Connects, loads the tester (as Start in Vision Studio) and waits until the backend is healthy.
    [Arguments]    ${tester}=${CAPTURE_TESTER}
    Connect To Bench
    ${reply} =    Load Tester Config    ${tester}
    Log    Loaded: ${reply}
    Wait Until Backend Is Healthy    timeout=60s

Start Tester And Connect Channels
    [Documentation]    `Start Tester`, then Connect All for the camera model.
    [Arguments]    ${tester}=${CAPTURE_TESTER}    ${camera_model}=${CAMERA}    @{channel_names}
    Start Tester    ${tester}
    IF    $channel_names
        ${first} =    Connect Channels    ${camera_model}    @{channel_names}
    ELSE
        ${first} =    Connect Channels    ${camera_model}    @{CHANNELS}
    END
    RETURN    ${first}

Stop Tester Quietly
    [Documentation]    Suite teardown: stops the tester (a failure is only logged) and disconnects.
    Run Keyword And Ignore Error    Stop Tester
    Disconnect From Backend

Value Should Be Within
    [Documentation]    Fails unless ${minimum} <= ${value} <= ${maximum}.
    [Arguments]    ${value}    ${minimum}    ${maximum}    ${what}=value
    Should Be True    ${minimum} <= ${value} <= ${maximum}
    ...    ${what} ${value} is outside ${minimum} … ${maximum}
