*** Settings ***
Documentation       Frame information: vision.channel.frameInfo (one channel), vision.frameInfoAll (all channels)
...                 and the live vision.frameInfo.<cameraModel>.<channel> messages.
Resource            ../resources/vision_bench.resource
Suite Setup         Start Tester
Suite Teardown      Stop Tester Quietly
Test Tags           frame-info


*** Test Cases ***
All Configured Channels Are Reported
    [Documentation]    vision.frameInfoAll lists every camera model and channel of the tester.
    @{all} =    Get All Frame Info
    ${names} =    Evaluate    [f"{i['cameraModel']}/{i['channel']}" for i in $all]
    FOR    ${ch}    IN    @{CHANNELS}
        List Should Contain Value    ${names}    ${CAMERA}/${ch}
    END

Channel Not Yet Connected Has No Frames
    [Tags]    before-connect
    ${info} =    Get Channel Frame Info    ${CAMERA}    Rear
    Should Be Equal As Numbers    ${info}[FrameInfo][0][fps]    0

Frame Rate Is Within Limits After Connect
    Connect Channels    ${CAMERA}    @{CHANNELS}
    Sleep    0.5s
    FOR    ${ch}    IN    @{CHANNELS}
        ${info} =    Get Channel Frame Info    ${CAMERA}    ${ch}
        Should Be Equal    ${info}[channel]    ${ch}
        Frame Rate Should Be Within    ${info}    ${FPS_MIN}    ${FPS_MAX}
    END

Image Size Matches The Tester Configuration
    ${info} =    Get Channel Frame Info    ${CAMERA}    ${CHANNEL}
    Image Size Should Be    ${info}    ${IMAGE_WIDTH}    ${IMAGE_HEIGHT}    vc=0

No Frames Are Dropped On Any Channel
    @{all} =    Get All Frame Info
    Frames Should Not Drop    ${all}
    Frame Rate Should Be Within    ${all}    ${FPS_MIN}    ${FPS_MAX}

Frame Counter Keeps Counting
    ${rate} =    Frame Counter Should Increase    ${CAMERA}    ${CHANNEL}    wait=1s
    Value Should Be Within    ${rate}    ${{float($FPS_MIN) - 3}}    ${{float($FPS_MAX) + 3}}    measured frames per second

One Channel From The Full List
    @{all} =    Get All Frame Info
    ${rear} =    Get Frame Info For Channel    ${all}    ${CAMERA}    Rear
    Should Be True    ${rear}[FrameInfo][0][frameCounter] > 0

Live Frame Information Is Published
    [Documentation]    The subscription Vision Studio uses: vision.frameInfo.<cameraModel>.<channel>.
    ${msg} =    Wait For Frame Info Message    ${CAMERA}    ${CHANNEL}    timeout=3s
    Should Be Equal    ${msg}[cameraModel]    ${CAMERA}
    Frame Rate Should Be Within    ${msg}    ${FPS_MIN}    ${FPS_MAX}

Unknown Channel Is Refused
    [Tags]    negative
    Run Keyword And Expect Error    *refused*
    ...    Get Channel Frame Info    ${CAMERA}    NoSuchChannel
