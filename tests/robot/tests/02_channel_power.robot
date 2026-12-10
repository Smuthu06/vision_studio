*** Settings ***
Documentation       Channel status: camera power, supply voltage and current, first valid frame.
...                 Data-driven: every test runs for each channel of the camera model.
Resource            ../resources/vision_bench.resource
Suite Setup         Start Tester And Connect Channels
Suite Teardown      Stop Tester Quietly
Test Tags           power    channel


*** Test Cases ***
Power Cycle Front Channel    Power Cycle Should Work    Front
Power Cycle Rear Channel     Power Cycle Should Work    Rear

Supply Voltage Front         Supply Should Be Within Limits    Front
Supply Voltage Rear          Supply Should Be Within Limits    Rear

First Valid Frame Front      First Frame Should Arrive In Time    Front
First Valid Frame Rear       First Frame Should Arrive In Time    Rear

Connect Reports A First Frame Time Per Channel
    &{first} =    Connect Channels    ${CAMERA}    @{CHANNELS}
    FOR    ${ch}    IN    @{CHANNELS}
        Dictionary Should Contain Key    ${first}    ${ch}
        Value Should Be Within    ${first}[${ch}]    0    ${FIRST_FRAME_MAX_MS}    first frame of ${ch} (ms)
    END


*** Keywords ***
Power Cycle Should Work
    [Arguments]    ${ch}
    ${off} =    Disable Camera Power    ${CAMERA}    ${ch}
    Should Contain    ${off}    disabled
    ${on} =    Enable Camera Power    ${CAMERA}    ${ch}
    Should Contain    ${on}    enabled

Supply Should Be Within Limits
    [Arguments]    ${ch}
    ${volts} =    Get Voltage    ${CAMERA}    ${ch}
    ${amps} =    Get Current    ${CAMERA}    ${ch}
    Value Should Be Within    ${volts}    ${VOLTAGE_MIN}    ${VOLTAGE_MAX}    voltage (V)
    Value Should Be Within    ${amps}    0    ${CURRENT_MAX}    current (A)
    Log    ${ch}: ${volts} V, ${amps} A, ${{round(${volts} * ${amps}, 2)}} W

First Frame Should Arrive In Time
    [Arguments]    ${ch}
    ${ms} =    Get First Frame Time    ${CAMERA}    ${ch}
    Value Should Be Within    ${ms}    0    ${FIRST_FRAME_MAX_MS}    first frame (ms)
