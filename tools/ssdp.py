import socket, time
msg = ("M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\nMX: 2\r\n"
       "ST: urn:lge-com:service:webos-second-screen:1\r\n\r\n").encode()
s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
s.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_IF, socket.inet_aton("192.168.50.87"))
s.bind(("192.168.50.87", 0))
s.settimeout(1)
for _ in range(3): s.sendto(msg, ("239.255.255.250", 1900))
end = time.time() + 5
seen = set()
while time.time() < end:
    try:
        data, addr = s.recvfrom(4096)
        if addr[0] not in seen:
            seen.add(addr[0]); print(addr[0]); print(data.decode(errors="ignore"))
    except socket.timeout: pass
print("done", seen)
