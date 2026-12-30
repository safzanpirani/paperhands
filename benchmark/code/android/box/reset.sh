#!/bin/sh
# Ends what any tool left on the phone, so that each trial starts alike, and prepares the arm in $1.
"$HOME/hb/bin/droidhand-main" remove >/dev/null 2>&1
"$HOME/b/node_modules/.bin/agent-device" close >/dev/null 2>&1
for p in $(adb shell 'ps -A -o PID,ARGS' | awk '/uiautomator|droidhand|devicekit|agentdevice|app_process.*mobile/ && !/awk/ {print $1}'); do adb shell kill "$p"; done 2>/dev/null
adb shell am force-stop com.callstack.agentdevice.snapshothelper
if [ "$1" = mobilerun ]; then
  adb shell settings put secure enabled_accessibility_services com.mobilerun.portal/com.mobilerun.portal.service.MobilerunAccessibilityService
  adb shell settings put secure accessibility_enabled 1
else
  adb shell settings delete secure enabled_accessibility_services
  adb shell am force-stop com.mobilerun.portal
fi >/dev/null
adb shell 'ime reset; cmd statusbar collapse; settings put system accelerometer_rotation 0; settings put system user_rotation 0; input keyevent HOME' >/dev/null 2>&1
