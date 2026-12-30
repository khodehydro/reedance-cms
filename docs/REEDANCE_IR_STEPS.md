# از صفر تا پنل مدیریت روی Supabase

`reedance.ir` (لندینگ) و `dl.reedance.ir` (دانلود فایل) را دست نزن. همهٔ CMS و API اندروید روی `cms.reedance.ir` می‌ماند.

> **هزینه و ملاحظه:** Custom Domains Supabase add-on پولی روی plan پولی است. برای HTML پنل، custom domain فعال لازم است؛ مستندات Supabase استفاده از آن برای frontend apps را توصیه نمی‌کند، بنابراین مالک باید استفاده از آن برای این پنل ادمین کوچک را بپذیرد.

آدرس قطعی پنل:

**https://cms.reedance.ir/functions/v1/cms/admin**

---

## ۱. مخزن روی کامپیوتر مالک

Node ۲۰+ و Supabase CLI فعلی:

```bash
git clone https://github.com/khodehydro/reedance-cms.git
cd reedance-cms
npm install
npm test
```

## ۲. ورود به Supabase (بدون فرستادن توکن به چت)

```bash
supabase login
```

سپس در Dashboard یک پروژهٔ **Paid** بسازید و `project-ref` را یادداشت کنید. Custom Domains add-on را فعال کنید. هیچ secret یا connection string را اینجا paste نکنید.

## ۳. ساخت دامنه و DNS

در DNS مالک:

```text
CNAME  cms.reedance.ir  →  <project-ref>.supabase.co.
TXT    _acme-challenge.cms.reedance.ir  →  مقدار بازگشتی CLI
```

```bash
supabase link <project-ref>
supabase domains create --remote=<project-ref> --custom-hostname cms.reedance.ir
# TXT بازگشتی را در DNS بگذارید
supabase domains reverify --remote=<project-ref>
supabase domains activate --remote=<project-ref>
```

## ۴. migration Postgres

```bash
supabase db push --dry-run --remote=<project-ref>
supabase db push --remote=<project-ref>
```

فایل migration `supabase/migrations/20261230000000_init.sql` است. RLS روی همهٔ جدول‌ها فعال است و policy عمومی ساخته نمی‌شود.

## ۵. کلید کاتالوگ و secretها

روی سیستم امن:

```bash
npm run gen:key
```

فایل `supabase/env.example` را کپی نکنید و مقادیر واقعی را در آن commit نکنید. یک env file خارج از Git بسازید و:

```bash
supabase secrets set --env-file /secure/path/reedance-cms.env --remote=<project-ref>
```

مقادیر لازم در [DEPLOY-SUPABASE.md](DEPLOY-SUPABASE.md#۵-کلید-کاتالوگ-و-secretها) فهرست شده‌اند. `ADMIN_SHARED_SECRET` حداقل ۱۶ حرف تصادفی باشد. `CATALOG_SIGNING_PKCS8` فقط کلید کاتالوگ است؛ کلید بستهٔ `sig-` را ندهید. شناسهٔ `cat-reedance-1` را در `CATALOG_KEY_ID` و Android یکسان نگه دارید.

## ۶. Deploy پنل و API

```bash
supabase functions deploy cms --no-verify-jwt --use-api --remote=<project-ref>
```

یک function `cms` کافی است؛ public و admin هر دو از همین function سرو می‌شوند. `--no-verify-jwt` برای Android public GET لازم است، اما همهٔ مسیرهای admin در کد با auth/CSRF/Origin محافظت می‌شوند.

## ۷. باز کردن پنل

https://cms.reedance.ir/functions/v1/cms/admin

رمز همان `ADMIN_SHARED_SECRET` است. بعد فرم زبان/آهنگ/preview/Publish می‌آید. اگر پاسخ HTML به متن خام تبدیل شد، custom domain و قابلیت HTML آن فعال نشده است.

## ۸. API اندروید

مقدار دقیق `CATALOG_BASE`:

```text
https://cms.reedance.ir/functions/v1/cms
```

تست قبل از اولین publish:

```bash
curl -i https://cms.reedance.ir/functions/v1/cms/v1/languages
#expected: 503
```

بعد از publish، Android envelope را با public key pinشده بررسی و revision را anti-rollback می‌کند. **tr را تا همگام‌سازی Android/Windows publish نکنید.**

جزئیات کامل و backup: [DEPLOY-SUPABASE.md](DEPLOY-SUPABASE.md).
