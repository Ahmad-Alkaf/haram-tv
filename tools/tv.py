"""Small CLI to control the webOS TV. Usage: tv.py pair|info|apps|launch ID [json]|button NAME|req URI [json]"""
import asyncio, json, sys, pathlib
from aiowebostv import WebOsClient

HOST = "192.168.50.167"
KEY = pathlib.Path(__file__).with_name("key.txt")

async def main(argv):
    key = KEY.read_text().strip() if KEY.exists() else None
    c = WebOsClient(HOST, client_key=key, connect_timeout=90)
    await c.connect()
    if c.client_key and c.client_key != key:
        KEY.write_text(c.client_key)
        print("paired, key saved")
    cmd = argv[0] if argv else "info"
    try:
        if cmd == "pair":
            pass
        elif cmd == "info":
            print(json.dumps({"software": await c.get_software_info(),
                              "system": await c.get_system_info(),
                              "current_app": await c.get_current_app()}, indent=1))
        elif cmd == "apps":
            apps = await c.get_apps_all()
            for a in sorted(apps, key=lambda a: a.get("id", "")):
                print(a.get("id"), "|", a.get("title"), "| visible" if a.get("visible") else "| hidden")
        elif cmd == "launch":
            params = json.loads(argv[2]) if len(argv) > 2 else None
            r = await (c.launch_app_with_params(argv[1], params) if params else c.launch_app(argv[1]))
            print(r)
        elif cmd == "button":
            for name in argv[1:]:
                await c.button(name); await asyncio.sleep(0.4)
        elif cmd == "req":
            print(json.dumps(await c.request(argv[1], json.loads(argv[2]) if len(argv) > 2 else None), indent=1))
    finally:
        await c.disconnect()

asyncio.run(main(sys.argv[1:]))
