set -eu
cd /opt/meetbrief
docker run --rm -p 80:80 -v "$PWD/certs:/etc/letsencrypt" certbot/certbot:v5.12.1 renew --cert-name meetbrief --quiet
docker compose exec -T frontend nginx -s reload
