"use client";

import { useTransition } from "react";
import { toast } from "sonner";
import { Save } from "lucide-react";
import { saveSettings } from "@/app/actions/admin";
import { Card } from "@/components/admin/page-header";
import { Field, Input, Textarea } from "@/components/ui/field";
import { Button } from "@/components/ui/button";
import type { SettingsMap } from "@/lib/settings";

const FIELDS: {
  key: string;
  label: string;
  type?: "text" | "textarea";
  hint?: string;
  ltr?: boolean;
}[] = [
  { key: "clinicName", label: "نام کلینیک" },
  { key: "tagline", label: "شعار", hint: "در هیرو صفحه‌ی اصلی نمایش داده می‌شود" },
  { key: "description", label: "معرفی کوتاه", type: "textarea", hint: "در فوتر و متای SEO استفاده می‌شود" },
  { key: "phone", label: "تلفن ثابت", ltr: true },
  { key: "mobile", label: "موبایل", ltr: true },
  { key: "whatsapp", label: "واتساپ", hint: "با کد کشور و بدون صفر — مثلاً 989123456789", ltr: true },
  { key: "email", label: "ایمیل", ltr: true },
  { key: "address", label: "آدرس", type: "textarea" },
  { key: "instagram", label: "اینستاگرام", ltr: true },
  { key: "telegram", label: "تلگرام", ltr: true },
  { key: "mapLat", label: "عرض جغرافیایی", ltr: true },
  { key: "mapLng", label: "طول جغرافیایی", ltr: true },
  { key: "establishedYear", label: "سال تأسیس", ltr: true },
  { key: "bookingLeadHours", label: "حداقل فاصله تا نوبت (ساعت)", hint: "مثلاً ۳ یعنی نوبت‌های ۳ ساعت آینده قابل رزرو نیستند", ltr: true },
  { key: "bookingHorizonDays", label: "افق رزرو (روز)", hint: "تا چند روز آینده بتوان نوبت گرفت", ltr: true },
  { key: "slotStepMinutes", label: "گام زمانی نوبت‌ها (دقیقه)", hint: "مثلاً ۳۰ یعنی نوبت‌ها هر نیم‌ساعت", ltr: true },
  { key: "depositPercent", label: "درصد بیعانه‌ی آنلاین", hint: "چند درصد از قیمت خدمت هنگام رزرو آنلاین پرداخت شود", ltr: true },
  { key: "followUpAfterDays", label: "فاصله‌ی پیگیری جلسه‌ی بعد (روز)", hint: "اگر مشتری این‌قدر روز نیامده باشد، در فهرست پیگیری منشی می‌آید", ltr: true },
  { key: "bookingSmsOnCreate", label: "پیامک همان لحظه‌ی رزرو", hint: "۰ یعنی پیامک فقط بعد از تأیید منشی برود (وقتی بیعانه را واریز کرد). ۱ یعنی همان لحظه‌ی رزرو هم پیامک برود — فقط اگر درگاه پرداخت وصل باشد منطقی است", ltr: true },
  { key: "maxSameServicePerDay", label: "سقف نوبت از یک خدمت در روز", hint: "هر مشتری در یک روز حداکثر چند نوبت از *همان* خدمت بگیرد. ۰ یعنی بی‌نهایت", ltr: true },
  { key: "maxBookingsPerDay", label: "سقف کل نوبت در روز", hint: "هر مشتری در یک روز روی همه‌ی خدمات حداکثر چند نوبت بگیرد. ۰ یعنی بی‌نهایت", ltr: true },
  { key: "depositCardNumber", label: "شماره کارت برای بیعانه", hint: "بعد از رزرو به مشتری نشان داده می‌شود تا واریز کند. خالی یعنی نشان داده نشود", ltr: true },
  { key: "receiptTelegram", label: "آیدی تلگرام برای فیش", hint: "بدون @ — مثل sharzadclinic. بعد از رزرو به مشتری نشان داده می‌شود", ltr: true },
  { key: "receiptBale", label: "آیدی «بله» برای فیش", hint: "آیدی یا شماره‌ی حساب بله. خالی یعنی دکمه‌اش نیاید", ltr: true },
  { key: "depositCardHolder", label: "نام صاحب کارت", hint: "مشتری باید بداند به اسم چه کسی واریز می‌کند" },
  { key: "smsEnabled", label: "پیامک فعال است؟", hint: "۱ یعنی بله. ۰ یعنی پیامک اصلاً کار نمی‌کند: هیچ پیامکی تلاش نمی‌شود و «ورود با کد پیامکی» مشتری هم بسته می‌شود و به‌جایش پیگیری با کد و شماره‌ی کلینیک نشان داده می‌شود. رزرو آنلاین مثل همیشه کار می‌کند", ltr: true },
  { key: "feedbackAutoSms", label: "پیامک نظرسنجی خودکار", hint: "۱ یعنی پس از «انجام‌شده» شدن هر نوبت، پیامک نظرسنجی برود. ۰ یعنی فقط دستی", ltr: true },
  { key: "managerPhone", label: "موبایل مدیر (گزارش شبانه)", hint: "خلاصه‌ی هر روز به این شماره پیامک می‌شود. خالی یعنی همان موبایل کلینیک", ltr: true },
  { key: "dailyDigestSms", label: "گزارش شبانه‌ی پیامکی", hint: "۱ یعنی فعال، ۰ یعنی خاموش", ltr: true },
  { key: "birthdaySms", label: "پیامک تبریک تولد", hint: "۱ یعنی فعال، ۰ یعنی خاموش. فقط برای مشتریانی که تاریخ تولدشان ثبت شده", ltr: true },
  { key: "birthdayDiscountCode", label: "کد تخفیف تولد", hint: "اگر بگذارید، در پیامک تولد معرفی می‌شود. اول از بخش کد تخفیف بسازیدش", ltr: true },
  { key: "postCareSms", label: "پیامک خودکار پس از درمان", hint: "۱ یعنی فعال. برای خدماتی که در فرم خدمت «پیگیری پس از درمان» برایشان تنظیم شده", ltr: true },
  { key: "winBackAfterMonths", label: "بازگردانی مشتری غایب (ماه)", hint: "بعد از این مدت نیامدن، مشتری در فهرست پیگیری می‌آید", ltr: true },
  { key: "winBackSms", label: "پیامک خودکار بازگردانی", hint: "۱ یعنی فعال، ۰ یعنی فقط در فهرست منشی بماند", ltr: true },
  { key: "winBackDiscountCode", label: "کد تخفیف بازگردانی", hint: "اگر بگذارید، در پیامک بازگردانی معرفی می‌شود", ltr: true },
  { key: "referralEnabled", label: "سیستم کد معرف", hint: "۱ یعنی فعال. تا فعال نشود، کد معرف در رزرو و پنل مشتری دیده نمی‌شود", ltr: true },
  { key: "referrerReward", label: "هدیه‌ی معرف (تومان)", hint: "وقتی معرفی‌شده اولین جلسه‌اش را انجام داد، این مبلغ به شکل کد تخفیف برای معرف پیامک می‌شود", ltr: true },
  { key: "referredReward", label: "هدیه‌ی معرفی‌شده (تومان)", hint: "هدیه‌ی خوش‌آمد کسی که با کد معرف آمده", ltr: true },
  { key: "referralRewardDays", label: "اعتبار هدیه‌ی معرفی (روز)", hint: "کدهای هدیه بعد از این مدت منقضی می‌شوند", ltr: true },
  { key: "noShowWatchAfter", label: "هشدار بدقولی بعد از چند بار", hint: "بعد از این تعداد نیامدنِ پشت‌سرهم، روی پرونده‌ی مشتری هشدار می‌آید", ltr: true },
  { key: "noShowDepositAfter", label: "بیعانه‌ی اجباری بعد از چند بار", hint: "بعد از این تعداد نیامدنِ پشت‌سرهم، رزرو آنلاینش فقط با پرداخت بیعانه قطعی می‌شود", ltr: true },
  { key: "googleAnalyticsId", label: "شناسه‌ی گوگل آنالیتیکس", hint: "مثل G-XXXXXXXXXX — از analytics.google.com بعد از ساخت Property می‌گیرید. خالی یعنی خاموش", ltr: true },
  { key: "googleSiteVerification", label: "کد تأیید گوگل سرچ کنسول", hint: "فقط مقدار content تگ meta که گوگل می‌دهد، نه کل تگ", ltr: true },
];

export function SettingsForm({ settings }: { settings: SettingsMap }) {
  const [pending, startTransition] = useTransition();

  return (
    <Card>
      <h2 className="mb-6 font-bold">اطلاعات کلینیک</h2>
      <form
        action={(formData) =>
          startTransition(async () => {
            const result = await saveSettings(formData);
            if (result.ok) toast.success(result.message);
            else toast.error(result.message);
          })
        }
        className="space-y-5"
      >
        {FIELDS.map((field) => (
          <Field key={field.key} label={field.label} hint={field.hint}>
            {field.type === "textarea" ? (
              <Textarea name={field.key} defaultValue={settings[field.key] ?? ""} rows={3} />
            ) : (
              <Input
                name={field.key}
                defaultValue={settings[field.key] ?? ""}
                dir={field.ltr ? "ltr" : undefined}
                className={field.ltr ? "text-right" : undefined}
              />
            )}
          </Field>
        ))}

        <Button type="submit" disabled={pending} className="w-full">
          <Save className="size-4" />
          {pending ? "در حال ذخیره..." : "ذخیره‌ی تنظیمات"}
        </Button>
      </form>
    </Card>
  );
}
