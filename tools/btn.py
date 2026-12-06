"""Press remote buttons through the SSAP pointer input socket. Usage: btn.py NAME [NAME ...]
Names: UP DOWN LEFT RIGHT ENTER BACK HOME 0-9 ... A name 'wait' waits 1 s."""
import asyncio, copy, ssl, sys, pathlib, aiohttp
from aiowebostv.handshake import REGISTRATION_MESSAGE

HOST = "192.168.50.167"  # TV address
KEY = pathlib.Path(__file__).with_name("key.txt")

async def main(names):
    ctx = ssl.create_default_context(); ctx.check_hostname = False; ctx.verify_mode = ssl.CERT_NONE
    async with aiohttp.ClientSession() as s:
        async with s.ws_connect(f"wss://{HOST}:3001", ssl=ctx) as ws:
            msg = copy.deepcopy(REGISTRATION_MESSAGE)
            msg["payload"]["client-key"] = KEY.read_text().strip()
            await ws.send_json(msg)
            while (await ws.receive_json(timeout=60))["type"] != "registered":
                pass
            await ws.send_json({"id": "p", "type": "request",
                                "uri": "ssap://com.webos.service.networkinput/getPointerInputSocket"})
            r = await ws.receive_json(timeout=30)
            async with s.ws_connect(r["payload"]["socketPath"], ssl=ctx) as pws:
                for n in names:
                    if n == "wait":
                        await asyncio.sleep(1); continue
                    await pws.send_str(f"type:button\nname:{n}\n\n")
                    await asyncio.sleep(0.6)
                    print("pressed", n)

asyncio.run(main(sys.argv[1:]))
