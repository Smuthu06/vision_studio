*** Settings ***
Documentation       Smoke test: the backend answers, loads a tester configuration from a JSON file, and stops.
Resource            ../resources/vision_bench.resource
Suite Setup         Connect To Bench
Suite Teardown      Stop Tester Quietly
Test Tags           smoke


*** Test Cases ***
Backend Application Is Running
    ${health} =    Get Backend Health
    Should Be True    ${health}[application_active]    The backend application is not running: ${health}
    Should Not Be Empty    ${health}[timestamp]

Load Tester Configuration From A JSON File
    ${reply} =    Load Tester Config    ${CAPTURE_TESTER}
    Reply Should Be Successful    ${reply}
    Log    ${reply}

Backend Is Healthy After Loading
    Wait Until Backend Is Healthy    timeout=60s
    Backend Should Be Healthy

Load Tester Configuration Again Replaces The First
    Load Tester Config    ${PASSTHROUGH_TESTER}
    Load Tester Config    ${CAPTURE_TESTER}
    Backend Should Be Healthy

Stop The Tester
    ${reply} =    Stop Tester
    Should Be Equal    ${reply}[data][status]    stopped
