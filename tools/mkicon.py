# Draw a simple Kaaba icon (black cube with gold band on green) as PNG, no libraries.
import struct, zlib, sys
def png(path, n):
    G=(14,77,52); K=(20,20,20); Y=(222,180,90); rows=[]
    for y in range(n):
        r=bytearray([0])
        for x in range(n):
            u,v=x/n,y/n; c=G
            if 0.24<u<0.76 and 0.28<v<0.80: c=K
            if 0.24<u<0.76 and 0.38<v<0.45: c=Y
            if 0.44<u<0.56 and 0.62<v<0.80: c=Y
            r+=bytes(c)
        rows.append(bytes(r))
    raw=b''.join(rows)
    def ch(t,d): return struct.pack('>I',len(d))+t+d+struct.pack('>I',zlib.crc32(t+d)&0xffffffff)
    open(path,'wb').write(b'\x89PNG\r\n\x1a\n'+ch(b'IHDR',struct.pack('>IIBBBBB',n,n,8,2,0,0,0))+ch(b'IDAT',zlib.compress(raw,9))+ch(b'IEND',b''))
png(sys.argv[1]+'/icon.png',80); png(sys.argv[1]+'/largeIcon.png',130)
