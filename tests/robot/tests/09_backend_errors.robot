*** Settings ***
Documentation       How refusals and missing replies are reported. Runs against the fake backend only
...                 (``-v FAKE_MODE_FILE:<its --mode-file>``): the test switches it to refuse or to stay silent.
...                 Also checks the local checks of Load Tester Config.
Resource            ../resources/vision_bench.resource
Suite Setup         Connect To Bench
Suite Teardown      Restore Fake Backend
Test Tags           negative


*** Test Cases ***
Tester File Must Exist
    Run Keyword And Expect Error    Tester configuration not found:*
    ...    Load Tester Config    ${CURDIR}/../testdata/no_such_tester.json

Tester File Must Be JSON
    Run Keyword And Expect Error    not_json.json is not valid JSON*
    ...    Load Tester Config    ${CURDIR}/../testdata/not_json.json

Tester File Must Be A Tester Configuration
    Run Keyword And Expect Error    el_fault.json is not a tester configuration*
    ...    Load Tester Config    ${CURDIR}/../testdata/el_fault.json

Refused Requests Fail The Keyword
    [Setup]    Fake Backend Mode    error
    Run Keyword And Expect Error    *refused: code 500*    Get Voltage    ${CAMERA}    ${CHANNEL}
    Run Keyword And Expect Error    *refused*    Load Tester Config    ${CAPTURE_TESTER}
    Run Keyword And Expect Error    *refused*    Get All Frame Info

A Refusal Can Be Checked Instead
    [Setup]    Fake Backend Mode    error
    ${reply} =    Send Backend Request    %s.channel.getVoltage
    ...    {"cameraModel":"${CAMERA}","channelName":"${CHANNEL}"}    expect_success=${FALSE}
    Reply Should Fail    ${reply}    no power supply

Subjects Use The Topic Of The Configuration File
    [Documentation]    %s is replaced with [Topic Name] topic (or -v TOPIC); vision.… gets its first word replaced.
    ${topic} =    Get Subject    %s
    IF    $TOPIC    Should Be Equal    ${topic}    ${TOPIC}
    ${sent} =    Get Subject    %s.channel.connect
    Should Be Equal    ${sent}    ${topic}.channel.connect
    ${same} =    Get Subject    vision.channel.connect
    Should Be Equal    ${same}    ${sent}
    ${frame_info} =    Get Subject    %s.frameInfo.${CAMERA}.${CHANNEL}
    Should Be Equal    ${frame_info}    ${topic}.frameInfo.${CAMERA}.${CHANNEL}

Unhealthy Backend Is Detected
    [Setup]    Fake Backend Mode    error
    Run Keyword And Expect Error    Backend not healthy*    Backend Should Be Healthy

No Reply Times Out
    [Setup]    Fake Backend Mode    silent
    Connect To Backend    timeout=1s
    Run Keyword And Expect Error    No reply on *within 1 s    Get Backend Health
    [Teardown]    Connect To Bench


*** Keywords ***
Fake Backend Mode
    [Arguments]    ${mode}
    Skip If    not $FAKE_MODE_FILE    Needs the fake backend: -v FAKE_MODE_FILE:<its --mode-file>
    Create File    ${FAKE_MODE_FILE}    ${mode}

Restore Fake Backend
    IF    $FAKE_MODE_FILE    Create File    ${FAKE_MODE_FILE}    ok
    Disconnect From Backend
