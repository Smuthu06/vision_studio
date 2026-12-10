*** Settings ***
Documentation       Fault injection (PassthroughMode), reaction FuSa checks (CaptureMode) and frame error monitoring.
Resource            ../resources/vision_bench.resource
Suite Teardown      Stop Tester Quietly


*** Test Cases ***
Enable And Disable An Embedded Line Fault
    [Tags]    fault-injection
    [Setup]    Start Tester    ${PASSTHROUGH_TESTER}
    Connect Channels    ${CAMERA}    ${PT_CHANNEL}
    Set Embedded Line Fault    ${CAMERA}    ${CURDIR}/../testdata/el_fault.json    enable=${TRUE}
    Sleep    1s
    Set Embedded Line Fault    ${CAMERA}    ${CURDIR}/../testdata/el_fault.json    enable=${FALSE}

Enable And Disable I2C Faults
    [Tags]    fault-injection
    Set I2C Faults    ${CAMERA}    ${CURDIR}/../testdata/i2c_faults.json    enable=${TRUE}
    Set I2C Faults    ${CAMERA}    ${CURDIR}/../testdata/i2c_faults.json    enable=${FALSE}

Fault Built In The Test
    [Tags]    fault-injection
    &{fault} =    Load JSON From File    ${CURDIR}/../testdata/el_fault.json
    Set To Dictionary    ${fault}    faultValues=90    frameQuantity=${10}
    Set Embedded Line Fault    ${CAMERA}    ${fault}
    Set Embedded Line Fault    ${CAMERA}    ${fault}    enable=${FALSE}

Reaction FuSa Check Passes In Time
    [Tags]    fusa
    [Setup]    Start Tester And Connect Channels
    ${r} =    Check FuSa    ${CAMERA}    ${CHANNEL}    ${CURDIR}/../testdata/fusa_rule.json
    Should Be True    ${r}[fusa_time] < 100    reaction took ${r}[fusa_time] ms
    Log    Reaction data: ${r}[data]

Reaction FuSa Check Detects A Failure
    [Tags]    fusa    negative
    ${r} =    Check FuSa    ${CAMERA}    ${CHANNEL}    ${CURDIR}/../testdata/fusa_rule_failing.json    expected_status=failed
    Should Be Equal    ${r}[status]    failed

A Failing FuSa Check Fails The Test
    [Tags]    fusa    negative
    Run Keyword And Expect Error    FuSa status 'failed', expected 'passed'*
    ...    Check FuSa    ${CAMERA}    ${CHANNEL}    ${CURDIR}/../testdata/fusa_rule_failing.json

Frame Errors Are Reported Per Channel
    [Tags]    frame-errors
    FOR    ${ch}    IN    @{CHANNELS}
        @{rows} =    Get Frame Errors    ${CAMERA}    ${ch}
        Log Many    @{rows}
        FOR    ${row}    IN    @{rows}
            Dictionary Should Contain Key    ${row}    Error
        END
    END


*** Keywords ***
Load JSON From File
    [Arguments]    ${path}
    ${text} =    Get File    ${path}
    ${data} =    Evaluate    json.loads($text)    modules=json
    RETURN    ${data}
