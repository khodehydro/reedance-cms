# Cloudflare/D1 — فقط rollback legacy

این سند برای launch جدید نیست. معماری انتخاب‌شدهٔ production **Supabase Postgres + Edge Function** روی `cms.reedance.ir` است و دستورهای دقیق در [DEPLOY-SUPABASE.md](DEPLOY-SUPABASE.md) آمده‌اند.

`wrangler.admin.toml` و `wrangler.public.toml` فقط برای rollback یا migration دادهٔ قدیمی نگه داشته شده‌اند و **هیچ route فعالی ندارند**. آنها را به‌عنوان مسیر deploy production اجرا نکنید. کد `src/workers` و `src/lib/store-d1.js` نیز فقط برای compatibility legacy باقی مانده‌اند.

هیچ داده، فایل یا secret را بدون backup و برنامهٔ migration از D1 به Supabase منتقل نکنید. CMS جدید D1 را به‌صورت خودکار import نمی‌کند.
