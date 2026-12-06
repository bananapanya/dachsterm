FROM nginx:1.30.6-alpine
RUN apk add --no-cache openssl
COPY http.conf /etc/nginx/nginx.conf
COPY http-entrypoint.sh /http-entrypoint.sh
ENTRYPOINT ["sh", "/http-entrypoint.sh"]
