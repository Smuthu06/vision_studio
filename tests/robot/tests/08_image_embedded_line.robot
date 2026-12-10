*** Settings ***
Documentation       Virtual channel: live image, saving frames, embedded lines and frame measurements.
Resource            ../resources/vision_bench.resource
Suite Setup         Start Tester And Connect Channels
Suite Teardown      Stop Tester Quietly
Test Tags           image


*** Variables ***
@{EL_CRITICAL}      # names of Bitwise Monitoring fields that must have no errors, e.g. Temperature    Frame Counter


*** Test Cases ***
Show A Virtual Channel In The Live Image
    Show Image Display    ${CAMERA}    ${CHANNEL}    ${VC_NAME}
    Refresh Image    ${CAMERA}    ${CHANNEL}

Save An Image And A Raw Frame
    ${image} =    Save Image    ${CAMERA}    ${CHANNEL}    ${SAVE_DIR}
    ${raw} =    Save Raw Frame    ${CAMERA}    ${CHANNEL}    ${SAVE_DIR}
    Should End With    ${image}    .bmp
    Should End With    ${raw}    .bin
    # the backend runs on this PC here; on a remote backend the files are on its PC
    File Should Exist    ${image}

Save A Series Of Images
    FOR    ${i}    IN RANGE    3
        ${path} =    Save Image    ${CAMERA}    ${CHANNEL}    ${SAVE_DIR}
        Log    ${path}
    END

Read The Embedded Line
    &{el} =    Get Embedded Line Info    ${CAMERA}    ${CHANNEL}
    Dictionary Should Contain Key    ${el}    EL_Response
    Should Not Be Empty    ${el}[EL_Response]
    # bitwise monitoring: errors are reported as warnings; fields in ${EL_CRITICAL} fail the test
    FOR    ${row}    IN    @{el}[Bitwise Monitoring]
        IF    $row["Errors"]    Log    ${row}[Name]: ${row}[Errors] (${row}[Hex Value])    WARN
        IF    $row["Name"] in $EL_CRITICAL
            Should Be Empty    ${row}[Errors]    ${row}[Name] has errors: ${row}[Errors]
        END
    END

Save Embedded Lines
    &{el} =    Save Embedded Lines    ${CAMERA}    ${CHANNEL}    line_position=1    number_of_lines=1
    Should Not Be Empty    ${el}[EL_Response]

Frame Rate History Is Within Limits
    @{fps} =    Get Frame Measurements    ${CHANNEL}    units=FrameRate    limit=100
    Should Not Be Empty    ${fps}
    ${low} =    Evaluate    min($fps)
    ${high} =    Evaluate    max($fps)
    Value Should Be Within    ${low}    ${FPS_MIN}    ${FPS_MAX}    lowest FPS
    Value Should Be Within    ${high}    ${FPS_MIN}    ${FPS_MAX}    highest FPS
