import socket, concurrent.futures as cf
def chk(i):
    ip=f"192.168.50.{i}"; out=[]
    for p in (3000,3001):
        s=socket.socket(); s.settimeout(0.6)
        try:
            if s.connect_ex((ip,p))==0: out.append(p)
        finally: s.close()
    return ip,out
with cf.ThreadPoolExecutor(128) as ex:
    for ip,out in ex.map(chk, range(1,255)):
        if out: print(ip,out)
print("scan done")
