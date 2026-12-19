FROM debian:trixie-slim
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    openssh-server openssl samba python3-pyftpdlib python3-openssl ffmpeg \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --home-dir /media --shell /bin/sh viewer \
    && mkdir -p /run/sshd /run/samba /media/library/films \
    && ffmpeg -loglevel error -f lavfi -i testsrc2=size=128x96:rate=5 -t 3 -c:v libx264 -movflags +faststart '/media/library/films/Test Film 2026.mp4'
COPY start.sh ftp.py /
RUN sed -i 's/\r$//' /start.sh
ENTRYPOINT ["/bin/sh", "/start.sh"]
