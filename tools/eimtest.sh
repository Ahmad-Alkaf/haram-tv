#!/bin/sh
echo "== whoami: $(id -un)"
echo "== settings (ref)"; luna-send-pub -n 1 luna://com.webos.settingsservice/getSystemSettings '{"category":"option","keys":["livePlus"]}' </dev/null 2>&1; echo " rc=$?"
echo "== addDevice"; luna-send-pub -n 1 luna://com.webos.service.eim/addDevice '{"appId":"com.haram.live","pigImage":"","mvpdIcon":""}' </dev/null 2>&1; echo " rc=$?"
echo "== getAllInputStatus"; luna-send-pub -n 1 luna://com.webos.service.eim/getAllInputStatus '{}' </dev/null 2>&1 | head -c 1500; echo " rc=$?"
