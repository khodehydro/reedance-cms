# سقف و هزینهٔ Supabase — نه بی‌نهایت

این CMS روی Supabase Postgres + Edge Function است؛ سقف‌های Cloudflare Workers/D1 دیگر معیار production نیستند.

| منبع | نکتهٔ عملی |
| --- | --- |
| Custom Domains | add-on پولی روی plan پولی؛ بدون آن `cms.reedance.ir` و HTML پنل در دسترس production نیست |
| Postgres | فضای DB/egress و connection limit حسب plan؛ backup و پایش لازم است |
| Edge Functions | invocation، CPU و wall-clock و اندازهٔ bundle حسب plan؛ function واحد `cms` برای admin + public استفاده می‌شود |
| Auth | validation user token از Auth انجام می‌شود؛ secret/connection string در client یا Git نیست |

مقادیر تقریبی مستندات Supabase در زمان آماده‌سازی: Free حدود ۵۰۰MB DB و ۵GB egress و ۵۰۰k invocation؛ Pro/Team حدود ۸GB DB و ۲۵۰GB egress و ۲M invocation. Custom Domain جداگانه شارژ می‌شود. قبل از purchase/current billing، اعداد را در [billing](https://supabase.com/docs/guides/platform/billing-on-supabase) و [function limits](https://supabase.com/docs/guides/functions/limits) چک کنید.

هاست فایل مالک `dl.reedance.ir` سقف/هزینهٔ جدا دارد. وقتی خطای DB/edge رخ دهد، CMS نباید draft یا دادهٔ امضانشده سرو کند؛ Android cache معتبر و بسته‌های نصب‌شده را نگه می‌دارد. Scale بیشتر تصمیم مالک برای هزینه/معماری است، نه ارتقای خاموش خودکار.
