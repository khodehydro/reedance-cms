# استقرار CMS روی Supabase

این سند مسیر production است. این مخزن خودش پروژه یا secret را نمی‌سازد و deploy از راه دور را انجام نمی‌دهد؛ مالک این دستورها را در ترمینال امن خود اجرا می‌کند. مقدار واقعی secret، connection string، PEM و توکن CLI را در Git یا چت نگذارید.

## ۱. معماری و آدرس‌های قطعی

```text
Admin browser / Android
        │
        ▼
https://cms.reedance.ir/functions/v1/cms
        │
        ▼
Supabase Edge Function: cms (Deno)
        ├─ /admin and /admin/v1/*  → panel, CSRF, auth, preview, publish
        └─ /v1/languages and /v1/languages/{code}/songs → signed public snapshots
        │
        ▼
Supabase Postgres: draft metadata + published signed snapshots only
```

هیچ Worker یا rewrite برای production لازم نیست. به انتخاب انجام‌شده، مسیرهای root مانند `/admin` و `/v1/...` استفاده نمی‌شوند؛ Supabase function را زیر پیشوند خودش سرو می‌کند.

| مصرف | آدرس |
| --- | --- |
| پنل | `https://cms.reedance.ir/functions/v1/cms/admin` |
| اندروید — مقدار `CATALOG_BASE` | `https://cms.reedance.ir/functions/v1/cms` |
| languages | `https://cms.reedance.ir/functions/v1/cms/v1/languages` |
| songs یک زبان | `https://cms.reedance.ir/functions/v1/cms/v1/languages/{code}/songs` |
| فایل‌های owner | `https://dl.reedance.ir/...` (بدون تغییر) |

**مهم:** اگر `CATALOG_BASE` فقط `https://cms.reedance.ir` باشد، اندروید آدرس اشتباه می‌گیرد. مقدار کامل function base **بدون `/` پایانی** باید در Android به‌روزرسانی و تست شود. لندینگ `reedance.ir` و هاست فایل `dl.reedance.ir` دست نمی‌خورند.

CMS فقط metadata و envelopeهای امضاشده را ذخیره/سرو می‌کند. `.rdpack`، `latest.json`، صوت، درس و بایت کاور نه آپلود، نه پروکسی و نه cache می‌شود؛ Android آن‌ها را مستقیم از `dl.reedance.ir` می‌گیرد.

## ۲. پیش‌نیازهای حساب و دامنه

1. Supabase CLI فعلی نصب و با حساب مالک وارد شده باشد:

   ```bash
   supabase login
   ```

   توکن را در ترمینال یا چت paste نکنید؛ CLI آن را در credential storage امن نگه می‌دارد.

2. یک پروژهٔ Supabase **Paid** بسازید و `project-ref` را یادداشت کنید. Custom Domains یک add-on پولی جدا است؛ مسیر «بدون کارت / کاملاً رایگان» دیگر معتبر نیست. برای پاسخ HTML پنل، custom domain فعال لازم است.
3. یک project دیگر یا custom domain دوم برای public API نسازید؛ همه‌چیز روی یک project و `cms.reedance.ir` می‌ماند.

> **ملاحظهٔ استفاده از custom domain:** مستندات Supabase custom domain را بیشتر برای API/Edge Functions توصیه می‌کند و استفاده از آن برای frontend apps را مناسب نمی‌داند. پنل ادمین کوچک Reedance روی همین مسیر قرار دارد؛ قبل از خرید/activation مالک باید این استفاده را بپذیرد. برای HTML پنل، custom domain فعال همچنان لازم است.

## ۳. لینک پروژه و migration Postgres

از ریشهٔ همین مخزن:

```bash
supabase link <project-ref>
supabase db push --dry-run --remote=<project-ref>
supabase db push --remote=<project-ref>
```

Migration canonical: `supabase/migrations/20261230000000_init.sql`. جدول‌ها RLS دارند و هیچ policy عمومی برای `anon`/`authenticated` ساخته نمی‌شود. Edge Function با connection سرور به Postgres کار می‌کند؛ anon key هرگز به‌عنوان connection string استفاده نشود.

به‌صورت پیش‌فرض از `SUPABASE_DB_URL` تزریق‌شدهٔ Supabase استفاده می‌شود. اگر direct/session connection لازم است، مقدار آن را در `CMS_DB_URL` (بدون پیشوند رزرو‌شدهٔ `SUPABASE_`) در فایل امن تنظیم کنید. برای تراکنش‌های explicit (`BEGIN`/`COMMIT` و `SELECT ... FOR UPDATE`) از **direct یا session connection string** استفاده کنید؛ transaction pooler برای برخی سناریوها مناسب نیست و قبل از deploy باید تراکنش publish با owner تست شود.

## ۴. دامنهٔ `cms.reedance.ir`

در DNS zone مالک:

- `CNAME cms.reedance.ir → <project-ref>.supabase.co.`
- TXT record بازگشتی CLI برای `_acme-challenge.cms.reedance.ir` را دقیقاً همان‌طور که CLI می‌دهد اضافه کنید؛ مقدار را حدس نزنید.

سپس:

```bash
supabase domains create --remote=<project-ref> --custom-hostname cms.reedance.ir
# TXT بازگشتی را در DNS بگذارید
supabase domains reverify --remote=<project-ref>
supabase domains activate --remote=<project-ref>
```

بعد از activation، function در `https://cms.reedance.ir/functions/v1/cms` در دسترس است. اگر پاسخ HTML به `text/plain` تبدیل شد، custom domain/HTML exception فعال نشده است؛ قبل از انتشار پنل این مورد را اصلاح کنید.

## ۵. کلید کاتالوگ و secretها

روی یک سیستم امن، نه روی سیستمی با chat log:

```bash
npm run gen:key
```

- `CATALOG_SIGNING_PKCS8` فقط private key کاتالوگ Ed25519 است؛ کلید private بستهٔ `latest.json` (`sig-`) را به Supabase ندهید. `gen:key` شناسهٔ عمومی `cat-reedance-1` را می‌سازد؛ همان مقدار را در `CATALOG_KEY_ID` و config اندروید نگه دارید.
- public raw32 کاتالوگ را از کانال مستقل به Android بدهید و داخل APK pin کنید؛ از CMS دانلود نشود.
- `cat-test-v1` و میزبان‌های `example.invalid` را در production نگذارید.
- تا همگام‌سازی Android/Windows، `tr` را publish نکنید. مقدار انتخاب‌شدهٔ اولیه `SUPPORTED_LANGUAGE_CODES=en,es,ko,ru,de` است.

فایل `supabase/env.example` فقط template است. مقادیر واقعی را در فایلی خارج از Git بسازید، مثلاً `/secure/path/reedance-cms.env`، و سپس:

```bash
supabase secrets set --env-file /secure/path/reedance-cms.env --remote=<project-ref>
```

مقادیر غیرsecret نیز می‌توانند از همان فایل امن تنظیم شوند. برای PEM با newline، امن‌تر است secret را جداگانه از فایل خارج Git بخوانید:

```bash
supabase secrets set CATALOG_SIGNING_PKCS8="$(cat /secure/path/catalog-signing.pem)" --remote=<project-ref>
```

متغیرهای لازم (فقط نام‌هایی که با `SUPABASE_` شروع نمی‌شوند را در این فایل بگذارید):

```text
ENVIRONMENT=production
ADMIN_ORIGIN=https://cms.reedance.ir
ADMIN_BASE_URL=https://cms.reedance.ir/functions/v1/cms
PUBLIC_BASE_URL=https://cms.reedance.ir/functions/v1/cms
CMS_BASE_PATH=/functions/v1/cms
CATALOG_KEY_ID=cat-reedance-1
ALLOWED_MANIFEST_HOSTS=dl.reedance.ir
ALLOWED_COVER_HOSTS=dl.reedance.ir
SUPPORTED_LANGUAGE_CODES=en,es,ko,ru,de
PRETTY_PAYLOAD=false
CATALOG_SIGNING_PKCS8=<PKCS8 private key>
ADMIN_SHARED_SECRET=<random secret at least 16 characters>
```

`ADMIN_ORIGIN` فقط origin است (بدون path)؛ `ADMIN_BASE_URL` path function را هم دارد. برای ورود اولیه پنل از `ADMIN_SHARED_SECRET` استفاده کنید.

Supabase به‌صورت default متغیرهای `SUPABASE_URL`، `SUPABASE_DB_URL` و `SUPABASE_PUBLISHABLE_KEYS` (و legacy کلیدها) را تزریق می‌کند؛ این‌ها secretهای جدیدی نیستند و نباید با `supabase secrets set` ساخته شوند. Supabase Auth اختیاری است: برای فعال کردن اعتبارسنجی user token و allowlist ایمیل، `CMS_AUTH_ALLOWED_EMAILS=<owner email>` را در فایل امن تنظیم کنید. `CMS_AUTH_URL` و `CMS_AUTH_API_KEY` فقط override اختیاری هستند. اگر Auth فعال باشد، Bearer/cookie user token از Auth `/user` اعتبارسنجی می‌شود؛ در غیر این صورت ورود با `ADMIN_SHARED_SECRET` باقی می‌ماند.

## ۶. Deploy یک Edge Function

به دلیل importهای shared از ریشهٔ repo، از CLI فعلی با `--use-api` استفاده کنید تا bundle سرورside ساخته شود:

```bash
supabase functions deploy cms --no-verify-jwt --use-api --remote=<project-ref>
```

`--no-verify-jwt` برای public Android GET ضروری است؛ امنیت admin در خود function و با `requireAdminAccess` + CSRF + Origin enforce می‌شود. هرگز service-role key را در کد کلاینت یا Git نگذارید.

## ۷. Smoke test بعد از deploy

```bash
# قبل از اولین publish باید 503 باشد، نه فهرست خالی
curl -i https://cms.reedance.ir/functions/v1/cms/v1/languages

# صفحهٔ login باید HTML و آدرس assets با همان prefix باشد
curl -i https://cms.reedance.ir/functions/v1/cms/admin

# public API فقط GET؛ POST باید 405 باشد
curl -i -X POST https://cms.reedance.ir/functions/v1/cms/v1/languages
```

بعد از وارد کردن admin secret، language/song بسازید و publish کنید؛ سپس envelope را با public key pinشده در Android و anti-rollback revision بررسی کنید. قبل از اولین publish، `503` مورد انتظار است؛ زبان فعال بدون آهنگ، songs envelope خالی امضاشده می‌دهد.

## ۸. Backup و rollback

- backup Postgres و `published_revision`/ETag را خارج Git نگه دارید؛ private key را جدا و امن backup کنید.
- restore قدیمی نباید revision دیده‌شدهٔ Android را پایین بیاورد.
- برای rollback application، function قبلی را با همان CLI deploy کنید؛ دادهٔ Postgres و snapshotها را پاک نکنید.
- Cloudflare Workers/D1 دیگر مسیر production نیستند. اگر دادهٔ قدیمی D1 وجود دارد، migration داده جدا و با backup انجام شود؛ این repo به‌صورت خودکار D1 را import نمی‌کند.
