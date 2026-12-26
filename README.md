# Свой VPN за 4 шага с VPN Builder

**Свой VPN за 4 простых шага.** Без кода, аренды сервера и платной подписки на VPN. Скачайте бесплатное приложение с открытым кодом (MIT) для Windows, macOS или Linux. Чтобы подключить телефон, отсканируйте личный QR-код в совместимом клиенте.

**До настройки** проверьте, разрешён ли ваш сценарий. Нужны аккаунты Cloudflare и Gcore. [Пункт 2.2.1(j) условий Cloudflare](https://www.cloudflare.com/terms/) запрещает предоставлять VPN и аналогичные прокси-сервисы без прямого письменного разрешения. Развёртывайте сервис только при наличии права на это. Бесплатное использование зависит от условий, тарифов и квот обоих провайдеров. [Тарифы Gcore](https://gcore.com/pricing/edge-network).

**[Скачать для Windows, macOS или Linux](https://nikitea.github.io/vpn-builder/)** · [Актуальный релиз](https://github.com/NikiTea/vpn-builder/releases/latest) · [Четыре шага со снимками экрана](https://nikitea.github.io/vpn-builder/#setup)

По умолчанию используется системный прокси. Отдельные приложения могут подключаться напрямую. В режиме TUN охват зависит от настроек маршрутизации. [Программа и документация](https://github.com/NikiTea/vpn-builder) находятся в отдельном репозитории.

## Ручная настройка для разрешённых сценариев

Здесь находится шаблон BPB Worker Panel v5.1.1 для Cloudflare Pages и Gcore CDN.

Репозиторий содержит **только чистый шаблон**: `package.json`, `deploy.mjs`,
`.gitignore` и этот `README.md`. Все секреты, домены и идентификаторы генерируются
локально при первом запуске и в git не попадают.

---

## Зачем нужна эта связка

1. **BPB Worker Panel** разворачивается на Cloudflare Pages (Advanced Mode, `_worker.js`)
   + Cloudflare KV на бесплатном тарифе. Панель управляет конфигами и выдаёт
   base64-подписки для клиентов (Hiddify, Happ, v2rayN/v2rayNG и др.).
2. **Почему упоминают 16 КБ?** В некоторых сетях соединение может обрываться
   после передачи примерно 16 КБ. [Cloudflare описывает это поведение сети](https://blog.cloudflare.com/russian-internet-users-are-unable-to-access-the-open-internet/).
   В [лимитах Workers](https://developers.cloudflare.com/workers/platform/limits/) для тела ответа такой границы нет.
3. **Роль Gcore.** CDN служит промежуточным узлом. До создания ресурса проверьте
   [условия бесплатного тарифа и стоимость превышения лимита](https://gcore.com/cdn/free-content-delivery-network).

   ```
   клиент → Gcore CDN (<ваш-ресурс>.gcorecdn.com) → ваш домен (Cloudflare) → BPB-worker
   ```

   Доступность такой схемы зависит от сети, региона и правил обоих провайдеров.
4. Скрипт `deploy.mjs` делает всё автоматически: создаёт KV-namespace и Pages-проект,
   генерирует секреты (UUID, пароль, `securePath`) в локальный `bpb-state.json`,
   собирает `dist/_worker.js` с обёрткой-эндпоинтом `/<securePath>/gcore`
   (чистая base64-подписка на 5 публичных Gcore IPv4-узлов) и деплоит проект.

## Требования

- **Node.js** 18+ (проверено на v24). Зависимостей npm нет — `wrangler` запускается
  через `npx --yes`.
- **Отдельный (второй) аккаунт Cloudflare** — чтобы не смешивать с основным.
  Скрипт намеренно изолирует сессию wrangler в папке `.cf-auth/` проекта.
- **Бесплатный домен** — например, сервис DigitalPlat FreeDomain (бесплатные зоны
  второго уровня; точный суффикс зоны выдаётся в личном кабинете при регистрации).
  Домен добавляется в Cloudflare как zone.
- **Аккаунт Gcore** с бесплатным CDN (Free CDN, ~1 ТБ/мес). Если регистрация
  ограничена по региону — регистрируйтесь через зарубежный IP / в инкогнито-режиме
  с прокси другой страны.
- **Клиент:** Hiddify или Happ (Android/Windows), v2rayN (Windows) / v2rayNG (Android).
- **Windows PowerShell** — скрипт `npm run login` написан под PowerShell
  (`XDG_CONFIG_HOME`). На Linux/macOS задавайте `XDG_CONFIG_HOME=$PWD/.cf-auth`
  вручную.
- **Файл `raw-worker.js`** — официальный бандл `worker.js` релиза BPB Worker Panel
  v5.1.1 (см. шаг 0).

---

## Шаг 0. Скачайте бандл BPB

Скачайте релиз **BPB Worker Panel v5.1.1** (файл `worker.js` с GitHub-страницы
релизов проекта) и сохраните его в корень проекта под именем **`raw-worker.js`**.
Файл находится в `.gitignore` — это сторонний бандл, в репозиторий он не кладётся.
Без него `deploy.mjs` остановится с ошибкой `Missing ...raw-worker.js`.

## Шаг 1. Клонирование и установка

```powershell
git clone <url-вашего-репозитория> weather-notes-cf
cd weather-notes-cf
```

Установка зависимостей не требуется (в `package.json` их нет).

## Шаг 2. Авторизация в Cloudflare

```powershell
npm run login
```

Скрипт запускает `wrangler login --device --browser=false` с изолированным
хранилищем сессии: `XDG_CONFIG_HOME = .\.cf-auth` (папка `.cf-auth/` в .gitignore).
Это **не затрагивает** конфиг основного аккаунта Cloudflare в `%APPDATA%`.

- Откройте выданную ссылку, введите код устройства и войдите **во втором
  аккаунте Cloudflare**.
- Device-flow даёт ~5 минут на подтверждение — не затягивайте.
- Токен сессии сохранится в `.cf-auth\.wrangler\config\default.toml`.

## Шаг 3. Привязка своего домена в Cloudflare

1. В панели Cloudflare: **Add a domain** → добавьте ваш домен (zone).
2. Cloudflare выдаст два NS-сервера — замените ими NS-серверы у регистратора
   домена (для бесплатных зон DigitalPlat NS-записи указываются в личном кабинете
   сервиса). Дождитесь статуса *Active*.
3. Имя Pages-проекта генерируется при первом запуске деплоя в формате
   `weather-notes-<6 символов>` (см. поле `projectName` в `bpb-state.json` или
   вывод `npm run deploy`). Имя должно оставаться нейтральным — без слов
   `vpn`, `proxy`, `vless`.
4. В разделе **Workers & Pages → ваш проект → Custom domains** добавьте ваш домен.
   Cloudflare создаст proxied CNAME-запись `@ → <project>.pages.dev`
   (Status: Proxied, оранжевое облачко). При необходимости проверьте/создайте её
   вручную в **DNS** зоны: тип `CNAME`, имя `@`, значение `<project>.pages.dev`,
   Proxy status — Proxied.

## Шаг 4. Создание CDN-ресурса в Gcore

В панели Gcore (CDN → создать ресурс/property):

- **Origin** — ваш домен (например, `your-domain.example`);
- **Протокол к источнику** — `HTTPS`;
- **Host header** — ваш домен (то же значение, что Origin);
- **WebSockets** — `ON` (обязательно: VLESS работает поверх WebSocket);
- **SSL** — общий сертификат Gcore (shared SSL).

После создания скопируйте адрес ресурса вида `<ваш-ресурс>.gcorecdn.com` —
он понадобится на шаге 5.

## Шаг 5. Деплой, панель и подписка

Деплой (PowerShell):

```powershell
$env:GCORE_DOMAIN = "<ваш-ресурс>.gcorecdn.com"
npm run deploy
```

Домен можно задать и альтернативно: добавьте в `bpb-state.json` (создаётся при
первом запуске) поле `"gcoreDomain": "<ваш-ресурс>.gcorecdn.com"` — оно имеет
приоритет над переменной окружения. Если домен не задан, в подписку попадёт
плейсхолдер `your-resource.gcorecdn.com` — не забудьте его заменить.

При первом запуске `deploy.mjs`:

- сгенерирует `bpb-state.json` с полями `projectName`, `vlUUID`, `trPass`,
  `securePath`, `kvNamespaceId`, `mainDomain` (все секреты — только локально);
- создаст KV-namespace и Pages-проект с `compatibility_flags: ["nodejs_compat"]`;
- соберёт `dist/_worker.js` и задеплоит его в Cloudflare Pages.

**Первый вход в панель:**

- Адрес: `https://<ваш-домен>/<securePath>/panel`
  (или через Gcore: `https://<ваш-ресурс>.gcorecdn.com/<securePath>/panel`).
  `<securePath>` — значение поля `securePath` из `bpb-state.json`.
- При первом открытии запрашивается установка пароля: в поле **Username** обязательно
  введите **email вашего аккаунта Cloudflare в нижнем регистре**, затем задайте пароль.

**Подписка для клиентов:**

- Чистая base64-подписка (5 Gcore IPv4-узлов):
  `https://<ваш-ресурс>.gcorecdn.com/<securePath>/gcore`
- Полная подписка BPB: тот же путь, но `.../sub/normal?app=sing-box` (Hiddify)
  или `.../sub/normal?app=xray` (v2rayN/v2rayNG).

## Шаг 6. Поиск рабочих Gcore IPv4 и подключение клиентов

Дефолтный IPv4-адрес вашего `gcorecdn.com`-ресурса (anyCast) может **не отвечать**
у конкретного провайдера (проверка: `ping` / запрос по HTTPS возвращает таймаут или
`000`). В этом случае:

1. Список публичных Gcore IPv4-узлов захардкожен в массиве `nodes` обёртки внутри
   `deploy.mjs` (блок `__gcoreSubWrapper`). Подписки `/<securePath>/gcore` строятся
   именно по нему.
2. Проверьте узлы на достижимость и скорость из своей сети (самый простой способ —
   добавить подписку в клиент и посмотреть, какие ноды отвечают; либо скачать тестовый
   файл через каждый узел в xray/sing-box).
3. Если часть узлов мёртвая — отредактируйте массив `nodes` в `deploy.mjs`
   (адрес + понятное имя) и повторно запустите `npm run deploy`.
4. IPv6-узлы Gcore на больших файлах могут быть крайне медленными — для стабильной
   скорости предпочитайте IPv4.

**Подключение клиентов:**

- **Hiddify / Happ (Android, Windows):** «Добавить профиль → Из буфера обмена /
  из URL» → вставьте ссылку на подписку `https://<ваш-ресурс>.gcorecdn.com/<securePath>/gcore`.
- **v2rayN (Windows):** «Серверы → Импортировать подписки из URL / из буфера
  обмена». Если после импорта «не работает» — включите системный прокси
  (в v2rayN: режим авто-прокси / `ProxyEnable=1` в конфигурации); частая причина
  «не работает на ПК» — выключенный системный прокси.
- **v2rayNG (Android):** импорт подписки по URL, затем подключитесь к самой
  быстрой ноде.

---

## Безопасность и состав репозитория

**В git попадают только:** `package.json`, `deploy.mjs`, `.gitignore`, `README.md`.

**Генерируется локально и игнорируется git** (никогда не коммитьте):

| Файл/папка | Что содержит |
|---|---|
| `bpb-state.json` | секреты: `vlUUID`, `trPass`, `securePath`, `kvNamespaceId`, `projectName`, `mainDomain`, `gcoreDomain` |
| `.cf-auth/` | OAuth-токен сессии wrangler (второго аккаунта) |
| `wrangler.jsonc` | имя проекта + KV id (генерируется `deploy.mjs`) |
| `dist/` | собранный `_worker.js` со **всех** вшитыми настройками |
| `raw-worker.js` | сторонний бандл BPB |
| `MEMORY.md` | любые личные заметки |

Деплой-домен задаётся только через `bpb-state.json` (`gcoreDomain`) или
переменную окружения `GCORE_DOMAIN` — в коде домена нет.
