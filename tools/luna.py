"""Run a luna:// call on the TV through a hidden system alert (onclose hook).
Usage: luna.py <luna uri> '<json params>'"""
import asyncio, copy, json, ssl, sys, pathlib, aiohttp
from aiowebostv.handshake import REGISTRATION_MESSAGE

HOST = "192.168.50.167"
KEY = pathlib.Path(__file__).with_name("key.txt")

async def req(ws, n, uri, payload):
    await ws.send_json({"id": n, "type": "request", "uri": uri, "payload": payload})
    while True:
        r = await ws.receive_json(timeout=30)
        if r.get("id") == n:
            return r

async def main(uri, params):
    ctx = ssl.create_default_context(); ctx.check_hostname = False; ctx.verify_mode = ssl.CERT_NONE
    async with aiohttp.ClientSession() as s:
        async with s.ws_connect(f"wss://{HOST}:3001", ssl=ctx) as ws:
            msg = copy.deepcopy(REGISTRATION_MESSAGE)
            msg["payload"]["client-key"] = KEY.read_text().strip()
            await ws.send_json(msg)
            while (await ws.receive_json(timeout=60))["type"] != "registered":
                pass
            hook = {"uri": uri, "params": params}
            r = await req(ws, "a1", "ssap://system.notifications/createAlert",
                          {"message": " ", "buttons": [{"label": "", "onClick": uri, "params": params}],
                           "onclose": hook, "onfail": hook})
            print("createAlert:", json.dumps(r.get("payload"))[:300], r.get("error", ""))
            aid = (r.get("payload") or {}).get("alertId")
            if aid:
                r = await req(ws, "a2", "ssap://system.notifications/closeAlert", {"alertId": aid})
                print("closeAlert:", json.dumps(r.get("payload"))[:300], r.get("error", ""))

asyncio.run(main(sys.argv[1], json.loads(sys.argv[2]) if len(sys.argv) > 2 else {}))
