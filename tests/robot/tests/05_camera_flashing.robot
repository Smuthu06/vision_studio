*** Settings ***
Documentation       Camera flashing with one keyword: Initialize SERDES, boot loader script, erase script,
...                 firmware (with progress), as in the Camera Flashing window.
Resource            ../resources/vision_bench.resource
Suite Setup         Start Tester
Suite Teardown      Stop Tester Quietly
Test Tags           flashing


*** Test Cases ***
Flash The Front Camera
    &{result} =    Flash Camera    ${CAMERA}    ${CHANNEL}
    ...    boot_loader_script=${BOOT_LOADER}
    ...    erase_script=${ERASE_SCRIPT}
    ...    firmware=${FIRMWARE}
    ...    timeout=5 min
    ${size} =    Get File Size    ${FIRMWARE}
    Should Be Equal As Integers    ${result}[bytes_written]    ${size}
    Should Be Equal As Integers    ${result}[total_bytes]    ${size}
    Log    Flashed in ${result}[seconds] s, boot loader response ${result}[boot_loader]

Flash All Channels
    [Template]    Flash One Channel
    Front
    Rear

Only The Firmware, SERDES Already Initialized
    &{result} =    Flash Camera    ${CAMERA}    ${CHANNEL}    firmware=${FIRMWARE}    connect=${FALSE}
    Dictionary Should Not Contain Key    ${result}    boot_loader

Wrong File Types Are Refused Before Anything Is Sent
    [Tags]    negative
    Run Keyword And Expect Error    Firmware must be a .bin file*
    ...    Flash Camera    ${CAMERA}    ${CHANNEL}    firmware=${BOOT_LOADER}
    Run Keyword And Expect Error    Boot loader script must be a .txt file*
    ...    Flash Camera    ${CAMERA}    ${CHANNEL}    boot_loader_script=${FIRMWARE}

Missing Firmware On The Backend PC Fails
    [Tags]    negative
    Run Keyword And Expect Error    *refused*
    ...    Flash Camera    ${CAMERA}    ${CHANNEL}    firmware=C:/no/such/firmware.bin


*** Keywords ***
Flash One Channel
    [Arguments]    ${ch}
    Flash Camera    ${CAMERA}    ${ch}
    ...    boot_loader_script=${BOOT_LOADER}    erase_script=${ERASE_SCRIPT}    firmware=${FIRMWARE}
