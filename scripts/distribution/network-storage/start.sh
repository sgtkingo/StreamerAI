#!/bin/sh
set -eu
# Isolated test network, no published ports or real accounts.
echo "viewer:$TEST_PASSWORD" | chpasswd
printf '%s\n%s\n' "$TEST_PASSWORD" "$TEST_PASSWORD" | smbpasswd -s -a viewer
ssh-keygen -q -t ed25519 -N '' -f /tmp/hostkey
cut -d' ' -f1,2 /tmp/hostkey.pub > /public/host.pub
/usr/sbin/sshd -h /tmp/hostkey -o 'ForceCommand internal-sftp -R' -o 'DisableForwarding yes' -o 'ChrootDirectory /media'
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=storage' -addext 'subjectAltName=DNS:storage' -keyout /tmp/ftp.key -out /public/ftp.crt 2>/dev/null
cat >/tmp/smb.conf <<EOF
[global]
server role = standalone server
smb ports = 445
server min protocol = SMB2
[films]
path = /media
read only = yes
valid users = viewer
EOF
smbd --configfile=/tmp/smb.conf
exec python3 /ftp.py
