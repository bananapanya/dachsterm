# The password comes from the environment, so it is in no image layer.
set -eu
adduser -D -h /srv/fixture fixture 2>/dev/null
echo "fixture:$FTP_PASSWORD" | chpasswd 2>/dev/null
unset FTP_PASSWORD
exec vsftpd /etc/vsftpd/vsftpd.conf "-opasv_min_port=$PASSIVE_FIRST" "-opasv_max_port=$PASSIVE_LAST"
