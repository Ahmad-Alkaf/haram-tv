#!/bin/sh
# Run a command on the TV over the Developer Mode SSH connection.
exec ssh -i ~/.ssh/tv_webos_open -p 9922 -o PubkeyAcceptedAlgorithms=+ssh-rsa -o HostKeyAlgorithms=+ssh-rsa -o ConnectTimeout=15 -o LogLevel=ERROR prisoner@192.168.50.167 "$@"
