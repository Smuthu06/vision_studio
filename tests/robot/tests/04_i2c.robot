*** Settings ***
Documentation       I2C: continuous monitoring (vision.i2cMonitorAll), transactions, scripts and the measurement log.
Resource            ../resources/vision_bench.resource
Suite Setup         Start Tester And Connect Channels
Suite Teardown      Stop Tester Quietly
Test Tags           i2c


*** Test Cases ***
Start Continuous Monitoring On All Channels
    @{replies} =    Set Continuous Monitoring    ${CAMERA}    ${TRUE}    @{CHANNELS}
    Length Should Be    ${replies}    ${{len($CHANNELS)}}

All I2C Checks Pass
    @{results} =    Get All I2C Monitor Results
    Should Not Be Empty    ${results}
    I2C Monitoring Should Pass    ${results}

Sensor Temperature Is Within Limits On Each Channel
    @{results} =    Get All I2C Monitor Results
    FOR    ${ch}    IN    @{CHANNELS}
        ${temp} =    Get I2C Measurement    ${results}    ${CAMERA}    ${ch}    Sensor Temperature
        Value Should Be Within    ${temp}    -40    ${TEMPERATURE_MAX}    ${ch} sensor temperature (°C)
    END

Read A Register
    @{bytes} =    I2C Read    ${CAMERA}    ${CHANNEL}    0x5E    AC03    count=1
    Length Should Be    ${bytes}    1
    Should Be True    0 <= ${bytes}[0] <= 255

Write A Register
    I2C Write    ${CAMERA}    ${CHANNEL}    0x5E    0xAC 0x03 0x01

Several Transactions In One Request
    @{resp} =    Send I2C Transactions    ${CAMERA}    ${CHANNEL}
    ...    {"operation":"Read","slave":"0x5E","data":"AC03","number_of_bits_to_read":1,"name":"chip id"}
    ...    {"operation":"Write","slave":"0x5E","data":"AC0301","number_of_bits_to_read":0,"name":"enable"}
    Length Should Be    ${resp}    2

Send An I2C Script
    @{response} =    Send I2C File    ${CAMERA}    ${CHANNEL}    ${I2C_INIT_FILE}
    Should Not Be Empty    ${response}

Temperature Is In The Measurement Log
    @{rows} =    Query Measurements
    ...    SELECT * FROM measurement_data WHERE device = '${CHANNEL}' AND record = 'I2C_Temperature' ORDER BY timestamp DESC LIMIT 20;
    Should Not Be Empty    ${rows}
    FOR    ${row}    IN    @{rows}
        Should Be Equal    ${row}[status]    Passed
    END

Stop Continuous Monitoring
    Set Continuous Monitoring    ${CAMERA}    ${FALSE}    @{CHANNELS}

Missing I2C Script Is Refused
    [Tags]    negative
    Run Keyword And Expect Error    *not completed*
    ...    Send I2C File    ${CAMERA}    ${CHANNEL}    C:/no/such/script.txt
