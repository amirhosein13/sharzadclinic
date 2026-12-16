"use server";

import { prisma } from "@/lib/prisma";
import type { AppointmentStatus } from "@prisma/client";
import { bookingSchema, fieldErrors, trackSchema } from "@/lib/validators";
import { normalizeSource } from "@/lib/referral-sources";
import { attachReferral } from "@/lib/referrals";
import { noShowProfile } from "@/lib/no-shows";
import { getAvailableSlots, releaseExpiredHolds } from "@/lib/availability";
import { atTime, formatJalaliDateTime, parseYmdKey } from "@/lib/date";
import { generateBookingCode, normalizeName, toFa } from "@/lib/utils";
import { notifyBookingCreated, notifyBookingEmail } from "@/lib/notifications";
import { createCustomerSession, getCustomerSession } from "@/lib/customer-auth";
import { DEFAULT_SETTINGS, getSettings } from "@/lib/settings";
import { isZarinpalConfigured, requestPayment } from "@/lib/zarinpal";

/** مهلت پرداخت بیعانه؛ در این مدت نوبت برای کس دیگری قابل رزرو نیست */
const HOLD_MINUTES = 15;

export type BookingResult =
  | { ok: true; code: string; summary: string; loggedIn: boolean }
  /** نوبت رزرو شد و کاربر باید به درگاه برود */
  | { ok: true; redirectTo: string }
  | { ok: false; message?: string; errors?: Record<string, string> };

export async function createBooking(formData: FormData): Promise<BookingResult> {
  await releaseExpiredHolds().catch(() => 0);

  const session = await getCustomerSession();

  // کاربر واردشده نام و شماره‌اش را دوباره وارد نمی‌کند
  const existingCustomer = session
    ? await prisma.customer.findUnique({ where: { id: session.id } })
    : null;

  const parsed = bookingSchema.safeParse({
    serviceId: formData.get("serviceId"),
    staffId: formData.get("staffId") || null,
    dateKey: formData.get("dateKey"),
    time: formData.get("time"),
    firstName: existingCustomer?.firstName ?? formData.get("firstName"),
    lastName: existingCustomer?.lastName ?? formData.get("lastName"),
    phone: existingCustomer?.phone ?? formData.get("phone"),
    note: formData.get("note") ?? "",
    referralSource: formData.get("referralSource") ?? "",
    referralCode: formData.get("referralCode") ?? "",
  });

  if (!parsed.success) return { ok: false, errors: fieldErrors(parsed.error) };
  const input = parsed.data;

  const service = await prisma.service.findUnique({ where: { id: input.serviceId } });
  if (!service || !service.isActive || !service.isBookable) {
    return { ok: false, message: "این خدمت در حال حاضر قابل رزرو نیست." };
  }

  // اعتبارسنجی مجدد سمت سرور — جلوی رزرو هم‌زمانِ یک اسلات را می‌گیرد
  const slots = await getAvailableSlots({
    serviceId: input.serviceId,
    dateKey: input.dateKey,
    staffId: input.staffId,
  });
  const slot = slots.find((s) => s.time === input.time);
  if (!slot) {
    return {
      ok: false,
      message: "متأسفانه این ساعت همین الان رزرو شد. لطفاً ساعت دیگری انتخاب کنید.",
    };
  }

  const startsAt = atTime(parseYmdKey(input.dateKey), input.time);
  const endsAt = new Date(startsAt.getTime() + service.durationMinutes * 60_000);

  try {
    // یک شماره می‌تواند چند پرونده داشته باشد، پس فقط با شماره نمی‌شود گفت
    // این کیست. با شماره و نام با هم پیدا می‌کنیم؛ اگر دختری با شماره‌ی مادرش
    // رزرو کند، پرونده‌ی خودش ساخته می‌شود نه اینکه نام مادر عوض شود.
    const onThisPhone = await prisma.customer.findMany({
      where: { phone: input.phone },
      select: {
        id: true, firstName: true, lastName: true, isBlocked: true,
        _count: { select: { appointments: true } },
      },
    });

    const wanted = normalizeName(`${input.firstName} ${input.lastName}`);
    const before = onThisPhone.find(
      (c) => normalizeName(`${c.firstName} ${c.lastName}`) === wanted,
    );

    // محدودیت روی شماره است، نه روی یک پرونده: اگر کلینیک شماره‌ای را بسته،
    // با عوض کردن نام نباید بشود دورش زد
    if (onThisPhone.some((c) => c.isBlocked)) {
      return { ok: false, message: "امکان ثبت نوبت آنلاین برای این شماره وجود ندارد. لطفاً تماس بگیرید." };
    }

    // «از کجا آشنا شدید» فقط یک بار، هنگام ساخت پرونده، ثبت می‌شود؛ جواب
    // اولین بار درست‌ترین جواب است و رزروهای بعدی نباید بازنویسی‌اش کنند
    const referralSource = normalizeSource(input.referralSource);
    const customer = before
      ? await prisma.customer.update({
          where: { id: before.id },
          data: { firstName: input.firstName, lastName: input.lastName },
        })
      : await prisma.customer.create({
          data: {
            firstName: input.firstName,
            lastName: input.lastName,
            phone: input.phone,
            referralSource,
          },
        });

    // کد معرف: خطایش نباید جلوی ثبت نوبت را بگیرد — نوبت مهم‌تر از هدیه است
    if (input.referralCode && !before) {
      await attachReferral({ referredId: customer.id, code: input.referralCode }).catch(
        () => undefined,
      );
    }

    // ── تأیید رضایت‌نامه، همان لحظه‌ی رزرو ──────────────────
    //
    // تیکی که مشتری در فرم زد، اینجا به‌عنوان امضا ثبت می‌شود.
    // signedOnline نگه داشته می‌شود چون سندِ تیکِ آنلاین با امضای
    // حضوری یکی نیست و در صورت اختلاف باید قابل تفکیک باشد.
    //
    // متنِ همان لحظه ذخیره می‌شود (bodySnapshot)، تا ویرایش بعدیِ
    // قالب، سندِ امضاشده را عوض نکند.
    const consentTemplates = await prisma.consentTemplate.findMany({
      where: { isActive: true, services: { some: { serviceId: service.id } } },
      select: { id: true, body: true },
    });

    // تیکِ مرورگر تنها کافی نیست: هر کسی می‌تواند فرم را بدون آن
    // بفرستد. و چون این تیک را به‌عنوان *امضا* ثبت می‌کنیم، ثبتِ
    // امضا بدون اینکه کسی چیزی تأیید کرده باشد بدتر از نبودنش است.
    if (consentTemplates.length > 0 && formData.get("consentAccepted") !== "1") {
      return {
        ok: false,
        message: "برای این خدمت باید رضایت‌نامه را بخوانید و تأیید کنید.",
      };
    }
    if (consentTemplates.length > 0) {
      const already = await prisma.consentSignature.findMany({
        where: { customerId: customer.id, templateId: { in: consentTemplates.map((t) => t.id) } },
        select: { templateId: true },
      });
      const signed = new Set(already.map((a) => a.templateId));
      const fresh = consentTemplates.filter((t) => !signed.has(t.id));
      if (fresh.length > 0) {
        // خطایش نباید جلوی ثبت نوبت را بگیرد
        await prisma.consentSignature
          .createMany({
            data: fresh.map((t) => ({
              templateId: t.id,
              customerId: customer.id,
              fullName: `${customer.firstName} ${customer.lastName}`,
              bodySnapshot: t.body,
              signedOnline: true,
            })),
          })
          .catch(() => undefined);
      }
    }

    // ── سقف نوبت در یک روز ──────────────────────────────────
    //
    // بدون این، یک نفر می‌تواند تقویم یک روز را پر کند و وقت‌ها را از
    // بقیه بگیرد. شمارش روی *پرونده‌ی مشتری* است نه شماره‌ی تلفن:
    // در خانواده‌های ایرانی یک شماره بین چند نفر مشترک است (مادر و
    // دختر)، و شمردن بر اساس شماره رزروِ درستِ خانواده را رد می‌کرد.
    const dayStart = new Date(startsAt);
    dayStart.setHours(0, 0, 0, 0);
    const dayEnd = new Date(dayStart);
    dayEnd.setDate(dayEnd.getDate() + 1);

    const live: AppointmentStatus[] = ["PENDING", "CONFIRMED"];
    const [sameServiceToday, allToday] = await Promise.all([
      prisma.appointment.count({
        where: {
          customerId: customer.id,
          serviceId: service.id,
          startsAt: { gte: dayStart, lt: dayEnd },
          status: { in: live },
        },
      }),
      prisma.appointment.count({
        where: {
          customerId: customer.id,
          startsAt: { gte: dayStart, lt: dayEnd },
          status: { in: live },
        },
      }),
    ]);

    const limits = await getSettings();
    const maxSame =
      Number(limits.maxSameServicePerDay ?? DEFAULT_SETTINGS.maxSameServicePerDay) || 0;
    const maxAll = Number(limits.maxBookingsPerDay ?? DEFAULT_SETTINGS.maxBookingsPerDay) || 0;

    if (maxSame > 0 && sameServiceToday >= maxSame) {
      return {
        ok: false,
        message: `برای «${service.title}» در یک روز حداکثر ${toFa(maxSame)} نوبت می‌شود گرفت. برای نوبت بیشتر با کلینیک تماس بگیرید.`,
      };
    }
    if (maxAll > 0 && allToday >= maxAll) {
      return {
        ok: false,
        message: `در یک روز حداکثر ${toFa(maxAll)} نوبت می‌شود گرفت. برای نوبت بیشتر با کلینیک تماس بگیرید.`,
      };
    }

    // اگر همین مشتری برای همین ساعت نوبت دارد، تکراری نسازیم
    const duplicate = await prisma.appointment.findFirst({
      where: { customerId: customer.id, startsAt, status: { in: ["PENDING", "CONFIRMED"] } },
    });
    if (duplicate) {
      return {
        ok: true,
        code: duplicate.code,
        summary: `${service.title} — ${formatJalaliDateTime(startsAt)}`,
        loggedIn: !!session,
      };
    }

    // آیا این خدمت برای قطعی‌شدن نیاز به پرداخت بیعانه دارد؟
    const deposit = await depositFor(service.id);

    // کسی که چند بار پشت‌سرهم نیامده، رزرو رایگانش برای کلینیک هزینه دارد.
    // اگر خدمت بیعانه ندارد، درصد عمومی را مبنا می‌گیریم.
    const noShow = await noShowProfile(customer.id);
    const enforced = noShow.requiresDeposit ? Math.max(deposit, await fallbackDeposit(service)) : 0;
    const dueNow = Math.max(deposit, enforced);
    const needsPayment = dueNow > 0 && isZarinpalConfigured();

    // اگر باید بیعانه بگیریم ولی درگاه وصل نیست، نوبت آنلاین را قطعی
    // نمی‌کنیم؛ به‌جایش می‌گوییم تلفنی هماهنگ کند.
    if (noShow.requiresDeposit && !isZarinpalConfigured()) {
      return {
        ok: false,
        message:
          "برای رزرو آنلاین این نوبت لازم است ابتدا با کلینیک تماس بگیرید. لطفاً با ما تماس بگیرید تا هماهنگ کنیم.",
      };
    }

    let appointment = null;
    for (let attempt = 0; attempt < 5 && !appointment; attempt++) {
      try {
        appointment = await prisma.appointment.create({
          data: {
            code: generateBookingCode(),
            customerId: customer.id,
            serviceId: service.id,
            staffId: slot.staffId,
            startsAt,
            endsAt,
            note: input.note || null,
            status: "PENDING",
            source: session ? "website-account" : "website",
            // نوبت تا پایان مهلت پرداخت برای این مشتری قفل می‌شود
            holdExpiresAt: needsPayment ? new Date(Date.now() + HOLD_MINUTES * 60_000) : null,
          },
        });
      } catch {
        // برخورد کد پیگیری — دوباره تلاش می‌کنیم
      }
    }

    if (!appointment) {
      return { ok: false, message: "ثبت نوبت با خطا مواجه شد. لطفاً دوباره تلاش کنید." };
    }

    // ورود خودکار فقط برای مشتری تازه‌وارد. اگر شماره سابقه داشته باشد،
    // ورود بدون تأیید پیامکی یعنی هرکسی می‌توانست پرونده‌ی دیگری را ببیند.
    // معیار، کلِ شماره است نه فقط این پرونده: روی شماره‌ای که پرونده‌ی
    // فعالی دارد، یک نام تازه هم نباید کلید ورود بشود.
    const isNewCustomer = onThisPhone.every((c) => c._count.appointments === 0);
    if (!session && isNewCustomer) {
      await createCustomerSession({
        id: customer.id,
        phone: customer.phone,
        name: `${customer.firstName} ${customer.lastName}`,
      }).catch(() => undefined);
    }

    if (needsPayment) {
      const settings = await getSettings();
      const base = process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000";
      const payment = await requestPayment({
        amountToman: dueNow,
        description: `رزرو ${service.title} — ${settings.clinicName}`,
        callbackUrl: `${base}/payment/callback`,
        mobile: customer.phone,
        email: customer.email ?? undefined,
      });

      if (!payment.ok) {
        // نوبت را آزاد می‌کنیم تا اسلات بلوکه نماند
        await prisma.appointment.delete({ where: { id: appointment.id } }).catch(() => undefined);
        return { ok: false, message: `اتصال به درگاه پرداخت ممکن نشد: ${payment.message}` };
      }

      await prisma.payment.create({
        data: {
          customerId: customer.id,
          appointmentId: appointment.id,
          amount: dueNow,
          method: "ONLINE",
          status: "PENDING",
          gateway: "zarinpal",
          authority: payment.authority,
          note: "بیعانه‌ی رزرو نوبت",
        },
      });

      return { ok: true, redirectTo: payment.redirectUrl };
    }

    const customerName = `${customer.firstName} ${customer.lastName}`;

    // وقتی درگاه پرداخت وصل نیست، رزرو آنلاین هنوز قطعی نیست: مشتری
    // باید بیعانه را واریز کند و منشی تأیید کند. پیامکِ «ثبت شد» در
    // آن لحظه این توهم را می‌سازد که کار تمام است — و بعد مشتری سر
    // وقت می‌آید بی‌آنکه واریزی کرده باشد.
    const settingsNow = await getSettings();
    const smsOnCreate =
      (settingsNow.bookingSmsOnCreate ?? DEFAULT_SETTINGS.bookingSmsOnCreate) === "1";
    if (smsOnCreate) {
      await notifyBookingCreated({
        phone: customer.phone,
        customerName,
        serviceTitle: service.title,
        startsAt,
        code: appointment.code,
      }).catch(() => undefined);
    }

    if (customer.email) {
      await notifyBookingEmail({
        email: customer.email,
        customerName,
        serviceTitle: service.title,
        startsAt,
        code: appointment.code,
      }).catch(() => undefined);
    }

    return {
      ok: true,
      code: appointment.code,
      summary: `${service.title} — ${formatJalaliDateTime(startsAt)}`,
      loggedIn: !!session || isNewCustomer,
    };
  } catch {
    return { ok: false, message: "ثبت نوبت با خطا مواجه شد. لطفاً دوباره تلاش کنید." };
  }
}

/**
 * وقتی خدمتی بیعانه ندارد ولی به‌خاطر بدقولیِ مکرر باید بگیریم.
 * از درصد عمومی استفاده می‌کنیم؛ اگر قیمتی هم نبود، یک مبلغ حداقلی.
 */
async function fallbackDeposit(service: { priceFrom: number | null }): Promise<number> {
  const settings = await getSettings();
  const percent = Number(settings.depositPercent) || 0;
  if (percent > 0 && service.priceFrom) {
    return Math.round((service.priceFrom * percent) / 100);
  }
  return 100_000;
}

/** مبلغ بیعانه‌ی یک خدمت: مقدار اختصاصی، وگرنه درصد عمومی از قیمت پایه */
export async function depositFor(serviceId: string): Promise<number> {
  const service = await prisma.service.findUnique({
    where: { id: serviceId },
    select: { depositAmount: true, priceFrom: true },
  });
  if (!service) return 0;
  if (service.depositAmount !== null) return service.depositAmount;

  const settings = await getSettings();
  const percent = Number(settings.depositPercent) || 0;
  if (!percent || !service.priceFrom) return 0;
  return Math.round((service.priceFrom * percent) / 100);
}

export type TrackResult =
  | {
      ok: true;
      appointment: {
        code: string;
        status: string;
        serviceTitle: string;
        staffName: string | null;
        when: string;
        customerName: string;
      };
    }
  | { ok: false; message: string };

export async function trackAppointment(_prev: unknown, formData: FormData): Promise<TrackResult> {
  const parsed = trackSchema.safeParse({
    code: formData.get("code"),
    phone: formData.get("phone"),
  });
  if (!parsed.success) {
    return { ok: false, message: Object.values(fieldErrors(parsed.error))[0] };
  }

  const appointment = await prisma.appointment.findFirst({
    where: { code: parsed.data.code, customer: { phone: parsed.data.phone } },
    include: { service: true, staff: true, customer: true },
  });

  if (!appointment) {
    return { ok: false, message: "نوبتی با این کد پیگیری و شماره موبایل پیدا نشد." };
  }

  return {
    ok: true,
    appointment: {
      code: appointment.code,
      status: appointment.status,
      serviceTitle: appointment.service.title,
      staffName: appointment.staff?.name ?? null,
      when: formatJalaliDateTime(appointment.startsAt),
      customerName: `${appointment.customer.firstName} ${appointment.customer.lastName}`,
    },
  };
}
