# Reedance CMS — کاتالوگ فراداده روی Supabase

Supabase Postgres + یک Edge Function برای **زبان‌ها و فهرست آهنگ**. فایل درس/صوت/کاور/`.rdpack`/`latest.json` اینجا ذخیره، آپلود، پروکسی یا cache نمی‌شود؛ Android آن‌ها را مستقیم از هاست مالک `dl.reedance.ir` می‌گیرد.

قرارداد: [`contracts/catalog/v1`](contracts/catalog/v1/) مطابق CATALOG_V1. فرمت بستهٔ Windows (`contracts/v1`) دست نخورده است.

**این مخزن سرویس production را روشن نمی‌کند.** پروژهٔ Supabase، دامنه، کلید واقعی و secretها فقط توسط مالک از حساب خودش ساخته می‌شوند و بیرون Git/چت نگه داشته می‌شوند.

## معماری

```text
Admin browser / Android
          │
          ▼
https://cms.reedance.ir/functions/v1/cms
          │
          ▼
Supabase Edge Function `cms`
  ├─ /admin and /admin/v1/*       panel + auth + CSRF + preview + publish
  └─ /v1/languages                signed languages snapshot
     /v1/languages/{code}/songs   signed songs snapshot for one language
          │
          ▼
Supabase Postgres (draft metadata + published snapshots)

Android ───────────────────────→ dl.reedance.ir: latest.json → .rdpack
```

به انتخاب انجام‌شده، هیچ Cloudflare Worker/D1 برای production استفاده نمی‌شود و rewrite وجود ندارد. Supabase مسیر function را با پیشوند `/functions/v1/cms` سرو می‌کند؛ بنابراین آدرس‌های root `/admin` و `/v1/...` معتبر نیستند.

| مصرف | آدرس |
| --- | --- |
| پنل | `https://cms.reedance.ir/functions/v1/cms/admin` |
| `CATALOG_BASE` اندروید | `https://cms.reedance.ir/functions/v1/cms` |
| API عمومی | `{CATALOG_BASE}/v1/languages` و `{CATALOG_BASE}/v1/languages/{code}/songs` |

## توسعه و آزمون

```bash
npm install
npm test
# تنها آزمون‌های Postgres embedded:
npm run test:pg
```

Node ≥ ۲۰ است. `@electric-sql/pglite` فقط برای آزمون migration و store در Node استفاده می‌شود؛ در Edge Function از `jsr:@db/postgres` و connection مستقیم Supabase استفاده می‌شود. آزمون محلی existence سرویس production را اثبات نمی‌کند.

## استقرار

۱. [docs/DEPLOY-SUPABASE.md](docs/DEPLOY-SUPABASE.md) — پروژه Paid، custom domain پولی، migration، secret، deploy و smoke test
۲. [docs/REEDANCE_IR_STEPS.md](docs/REEDANCE_IR_STEPS.md) — چک‌لیست دامنهٔ `reedance.ir`
۳. [docs/OWNER_PUBLISH.md](docs/OWNER_PUBLISH.md) — ترتیب pack → latest → ردیف CMS → publish
۴. [docs/ANDROID_HANDOFF.md](docs/ANDROID_HANDOFF.md) — متن آماده برای ایجنت Android
۵. [docs/QUOTA.md](docs/QUOTA.md) — محدودیت‌ها و ملاحظات quota

کلید تست `cat-test-v1` و میزبان `example.invalid` در production رد می‌شوند. مقدار اولیهٔ زبان‌ها `en,es,ko,ru,de` است؛ تا همگام‌سازی قرارداد Android/Windows، زبان `tr` را publish نکنید.
