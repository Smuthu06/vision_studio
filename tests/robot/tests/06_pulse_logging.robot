*** Settings ***
Documentation       Pulse (CaptureMode) and data logging of a camera model.
Resource            ../resources/vision_bench.resource
Suite Setup         Start Tester And Connect Channels
Suite Teardown      Stop Tester Quietly


*** Test Cases ***
Configure And Run A Continuous Pulse
    [Tags]    pulse
    ${reply} =    Set Pulse Configuration    ${CAMERA}    ${CHANNEL}
    ...    t_high=10000    t_low=32330    pulse_mode=Continuous    output_enable=0,3
    Should Be True    ${reply}[Valid Config]
    Start Pulse    ${CAMERA}    ${CHANNEL}
    Sleep    1s
    Stop Pulse    ${CAMERA}    ${CHANNEL}

Pulse Timing Variants
    [Tags]    pulse
    [Template]    Pulse Configuration Should Be Valid
    # t_high    t_low     mode
    10000       32330     Continuous
    5000        5000      Continuous
    10000       32330     Forward_PXI_Trig

Invalid Pulse Settings Are Refused Before Sending
    [Tags]    pulse    negative
    Run Keyword And Expect Error    *Continuous or Forward_PXI_Trig*
    ...    Set Pulse Configuration    ${CAMERA}    ${CHANNEL}    pulse_mode=Burst
    Run Keyword And Expect Error    *bit 12 is not 0–11*
    ...    Set Pulse Configuration    ${CAMERA}    ${CHANNEL}    output_enable=12

Log Data With A Pause
    [Tags]    logging
    Start Logging    ${CAMERA}
    Sleep    1s
    Pause Logging    ${CAMERA}
    Resume Logging    ${CAMERA}
    ${reply} =    Stop Logging    ${CAMERA}
    Should Be Equal    ${reply}[data][status]    Done


*** Keywords ***
Pulse Configuration Should Be Valid
    [Arguments]    ${t_high}    ${t_low}    ${mode}
    ${reply} =    Set Pulse Configuration    ${CAMERA}    ${CHANNEL}    t_high=${t_high}    t_low=${t_low}    pulse_mode=${mode}
    Should Be True    ${reply}[Valid Config]
