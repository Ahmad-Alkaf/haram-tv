# TV helper tools

Scripts used to control the Dansat webOS TV (192.168.50.167) from this PC.

| File | Use |
|---|---|
| raw.py | Paired SSAP connection (port 3001). `python raw.py <ssap uri> '<json>'`. Reply saved in out.json. |
| luna.py | Runs a luna:// call through a system alert hook (only some calls are allowed). |
| cdp.py | Runs JavaScript in the running app. Needs `ares-inspect -d dansat -a com.haram.live` first (gives the ws:// address). |
| tvssh.sh | SSH to the TV in Developer Mode (user prisoner, port 9922, key ~/.ssh/tv_webos_open). |
| key.txt | SSAP pairing key of this PC. Delete it to pair again (the TV asks once). |
| mkicon.py | Makes the app icons. |
| scan.py / ssdp.py | Find the TV on the network. |

Set up again (if the temporary folders are gone):

    python -m venv venv
    venv\Scripts\python -m pip install aiowebostv
    npm install @webos-tools/cli
    npx ares-setup-device -a dansat -i "host=192.168.50.167" -i "port=9922" -i "username=prisoner" -i "privatekey=tv_webos"

The scripts expect key.txt in the same folder as raw.py / luna.py.
