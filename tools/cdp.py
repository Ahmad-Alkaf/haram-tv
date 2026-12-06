"""Evaluate JS in the TV app through the ares-inspect tunnel. Usage: cdp.py <ws url> '<js expr>'"""
import asyncio, json, sys, aiohttp

async def main(ws_url, expr):
    async with aiohttp.ClientSession() as s:
        async with s.ws_connect(ws_url) as ws:
            await ws.send_json({"id": 1, "method": "Runtime.evaluate",
                                "params": {"expression": expr, "returnByValue": True, "awaitPromise": True}})
            while True:
                r = await ws.receive_json(timeout=30)
                if r.get("id") == 1:
                    print(json.dumps(r.get("result"), ensure_ascii=False, indent=1)); return

asyncio.run(main(sys.argv[1], sys.argv[2]))
