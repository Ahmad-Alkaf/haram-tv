"""Raw SSAP client: pairs (saves key.txt), then sends one request. Usage: raw.py [uri] [json]"""
import asyncio, copy, json, ssl, sys, pathlib, aiohttp
from aiowebostv.handshake import REGISTRATION_MESSAGE

HOST = "192.168.50.167"  # TV address
KEY = pathlib.Path(__file__).with_name("key.txt")

async def main(argv):
    ctx = ssl.create_default_context(); ctx.check_hostname = False; ctx.verify_mode = ssl.CERT_NONE
    async with aiohttp.ClientSession() as s:
        async with s.ws_connect(f"wss://{HOST}:3001", ssl=ctx, timeout=aiohttp.ClientWSTimeout(ws_receive=120)) as ws:
            msg = copy.deepcopy(REGISTRATION_MESSAGE)
            if KEY.exists(): msg["payload"]["client-key"] = KEY.read_text().strip()
            await ws.send_json(msg)
            while True:
                r = await ws.receive_json(timeout=120)
                print("<<", r.get("type"), r.get("error", ""))
                if r["type"] == "registered":
                    KEY.write_text(r["payload"]["client-key"]); break
                if r["type"] == "error": return
            if argv:
                await ws.send_json({"id": "q1", "type": "request", "uri": "ssap://" + argv[0],
                                    "payload": json.loads(argv[1]) if len(argv) > 1 else {}})
                r = await ws.receive_json(timeout=30)
                pathlib.Path(__file__).with_name("out.json").write_text(json.dumps(r, indent=1, ensure_ascii=False), encoding="utf-8")
                print(json.dumps(r)[:1500])

asyncio.run(main(sys.argv[1:]))
