# Стенд MeetBrief

На VPS используйте отдельную папку `/opt/meetbrief` с правами 700. Разместите в ней файлы из этой директории. Секреты и сертификаты остаются на сервере. Параметры из [.env.example](.env.example) можно переопределить в серверном `.env`. Порог расходов задан в центах США. Счётчики хранятся в PostgreSQL независимо от истории встреч.

## Подготовка

В Bash на VPS создайте файлы только для новой установки. Не перезаписывайте пароль существующей базы.

```bash
cd /opt/meetbrief
umask 077
mkdir -p secrets certs
for name in admin demo; do
  test -s "secrets/$name" || openssl rand -hex 20 > "secrets/$name"
done
read -rsp 'OpenAI API key ' key
printf '%s' "$key" > secrets/openai
unset key
chgrp 19876 secrets/openai
chmod 440 secrets/openai
chmod 755 nginx.envsh
```

Используйте свободную группу 19876 для доступа Worker. Секрет доступен ему только для чтения. После замены файла пересоздайте Worker. В админке можно приостановить обработку. Уже отправленные запросы при этом могут завершиться.

Подставьте публичный IP. Для проверки владения IP освободите TCP 80, для приложения TCP 443. Для автоматического продления используется системный таймер.

```bash
docker run --rm -p 80:80 -v "$PWD/certs:/etc/letsencrypt" certbot/certbot:v5.12.1 certonly --standalone --ip-address "$PUBLIC_IP" --preferred-profile shortlived --cert-name meetbrief
install -m 644 meetbrief-renew.{service,timer} /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now meetbrief-renew.timer
```

## Сборка и обновление

В корне локального проекта с подготовленным локальным `.env` выполните команды в PowerShell 7.4 или новее. Переменные `$server` и `$identity` содержат адрес SSH с именем пользователя и путь к ключу. Образы предназначены для Linux amd64.

```powershell
docker compose build api worker frontend
docker save meetbrief-api:local meetbrief-worker:latest meetbrief-frontend:latest | ssh -C -i $identity $server 'docker load'
scp -i $identity deploy/compose.yaml deploy/nginx.envsh deploy/renew.sh ${server}:/opt/meetbrief/
ssh -i $identity $server 'cd /opt/meetbrief && chmod 755 nginx.envsh && docker compose up -d --no-build'
```

## Управление на VPS

```bash
cd /opt/meetbrief
docker compose ps -a
docker compose logs --tail 50 api worker frontend
docker compose stop
docker compose start
```

Для удаления только стенда сначала отключите таймер. Команда с `--volumes` безвозвратно удаляет данные стенда, включая пользователей, чаты и лимиты. Файлы ключей и сертификатов в каталоге установки остаются на диске.

```bash
cd /opt/meetbrief || exit 1
systemctl disable --now meetbrief-renew.timer
systemctl stop meetbrief-renew.service
rm -f /etc/systemd/system/meetbrief-renew.timer /etc/systemd/system/meetbrief-renew.service
systemctl daemon-reload
docker compose -p meetbrief-demo down --volumes
```
