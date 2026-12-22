# A real vsftpd, which leaves names that start with a dot out of LIST and NLST and has no MLSD.
FROM alpine:3.22
RUN apk add --no-cache vsftpd
COPY vsftpd.conf /etc/vsftpd/vsftpd.conf
COPY start.sh /start.sh
CMD ["sh", "/start.sh"]
