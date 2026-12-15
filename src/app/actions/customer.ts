"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import {
  claimChosenCustomer, createCustomerSession, destroyCustomerSession, getCustomerSession,
  issueOtp, registerVerifiedCustomer, verifyOtp, type CustomerChoice,
} from "@/lib/customer-auth";
import { notifyBookingCancelled, notifyOtp } from "@/lib/notifications";
import { isValidIranMobile, normalizePhone, toEn } from "@/lib/utils";
import { DEFAULT_SETTINGS, getSettings } from "@/lib/settings";

export type OtpState =
  | { step: "phone"; message?: string }
  | { step: "code"; phone: string; message?: string; devCode?: string }
  /** چند پرونده روی این شماره هست و باید یکی انتخاب شود */
  | { step: "choose"; phone: string; choices: CustomerChoice[]; ticket: string; message?: string }
  /** شماره تأیید شد ولی تازه است — فقط نامش را می‌خواهیم */
  | { step: "signup"; phone: string; ticket: string; message?: string };

/** مرحله‌ی اول: دریافت شماره و ارسال کد */
export async function requestOtp(_prev: OtpState, formData: FormData): Promise<OtpState> {
  const raw = String(formData.get("phone") ?? "");
  if (!isValidIranMobile(raw)) {
    return { step: "phone", message: "شماره موبایل معتبر نیست (مثال: ۰۹۱۲۳۴۵۶۷۸۹)" };
  }

  const phone = normalizePhone(raw);

  // وجود مشتری را افشا نمی‌کنیم؛ پیام یکسان است تا شماره‌ها قابل شمارش نباشند
  const result = await issueOtp(phone);
  if (!result.ok) return { step: "phone", message: result.message };

  // کد برای *هر* شماره‌ای فرستاده می‌شود، نه فقط مشتریِ موجود. قبلاً
  // فقط مشتری‌های ثبت‌شده کد می‌گرفتند و بقیه به صفحه‌ی «کد را وارد
  // کن» می‌رفتند و تا ابد منتظر کدی می‌ماندند که صادر نشده بود.
  //
  // این به حریم خصوصی هم لطمه نمی‌زند: چون رفتار برای شماره‌ی آشنا و
  // ناآشنا یکسان است، باز هم نمی‌شود فهمید چه کسی مشتری کلینیک است.
  // و پرونده همین‌جا ساخته نمی‌شود — فقط بعد از تأیید کد و گرفتن نام.
  let delivered = true;
  if (result.code) {
    const sent = await notifyOtp(phone, result.code).catch(() => ({ ok: false, simulated: false }));
    delivered = sent.ok && !sent.simulated;
  }

  // در پروداکشن اگر پیامک واقعاً ارسال نشود، کد را روی صفحه نشان نمی‌دهیم —
  // این یعنی هر کسی می‌توانست با هر شماره‌ای وارد شود. به‌جایش صریح خطا می‌دهیم.
  //
  // «ارسال نشد» هم مثل «شبیه‌سازی شد» باید اینجا بایستد. قبلاً فقط
  // حالت شبیه‌سازی گرفته می‌شد و شکستِ واقعیِ ارسال کاربر را می‌برد به
  // صفحه‌ی «کد را وارد کن» — جایی که تا ابد منتظر کدی می‌ماند که
  // هیچ‌وقت نمی‌آید.
  if (!delivered && process.env.NODE_ENV === "production") {
    const settings = await getSettings();
    const clinicPhone = settings.mobile || settings.phone || DEFAULT_SETTINGS.phone;
    return {
      step: "phone",
      message:
        `ورود با کد پیامکی فعلاً در دسترس نیست. برای دیدن یا تغییر نوبتتان با کلینیک تماس بگیرید: ${clinicPhone}`,
    };
  }

  return {
    step: "code",
    phone,
    // فقط در حالت توسعه، تا بدون پنل پیامک هم قابل تست باشد
    devCode: process.env.NODE_ENV !== "production" ? result.code : undefined,
  };
}

/** مرحله‌ی دوم: بررسی کد و ساخت نشست */
export async function confirmOtp(_prev: OtpState, formData: FormData): Promise<OtpState> {
  const phone = String(formData.get("phone") ?? "");
  const code = toEn(String(formData.get("code") ?? "")).trim();

  if (!/^\d{6}$/.test(code)) {
    return { step: "code", phone, message: "کد باید ۶ رقم باشد." };
  }

  const result = await verifyOtp(phone, code);
  if (!result.ok) return { step: "code", phone, message: result.message };

  if ("choices" in result) {
    return { step: "choose", phone, choices: result.choices, ticket: result.ticket };
  }

  if ("signup" in result) {
    return { step: "signup", phone, ticket: result.ticket };
  }

  await createCustomerSession(result.customer);
  redirect("/account");
}

/** مرحله‌ی سوم (فقط برای شماره‌های مشترک): پرونده‌ی انتخاب‌شده */
export async function chooseCustomerFile(
  prev: OtpState,
  formData: FormData,
): Promise<OtpState> {
  if (prev.step !== "choose") return { step: "phone" };

  const customerId = String(formData.get("customerId") ?? "");
  const result = await claimChosenCustomer(prev.ticket, customerId);
  if (!result.ok || !("customer" in result)) {
    return { ...prev, message: result.ok ? "پرونده انتخاب نشد." : result.message };
  }

  await createCustomerSession(result.customer);
  redirect("/account");
}

/**
 * مرحله‌ی سوم برای شماره‌ی تازه: نام می‌گیریم و پرونده می‌سازیم.
 *
 * نام از همان کسی پرسیده می‌شود که همین الان کد را درست زده، پس
 * شماره تأییدشده است و بلیت هم همین را گواهی می‌کند.
 */
export async function completeSignup(prev: OtpState, formData: FormData): Promise<OtpState> {
  if (prev.step !== "signup") return { step: "phone" };

  const firstName = String(formData.get("firstName") ?? "").trim();
  const lastName = String(formData.get("lastName") ?? "").trim();

  if (firstName.length < 2 || lastName.length < 2) {
    return { ...prev, message: "نام و نام خانوادگی را کامل وارد کنید." };
  }
  if (firstName.length > 50 || lastName.length > 50) {
    return { ...prev, message: "نام واردشده خیلی بلند است." };
  }

  const result = await registerVerifiedCustomer(prev.ticket, firstName, lastName);
  if (!result.ok || !("customer" in result)) {
    return { ...prev, message: result.ok ? "ثبت‌نام کامل نشد." : result.message };
  }

  await createCustomerSession(result.customer);
  redirect("/account");
}

export async function customerLogout() {
  await destroyCustomerSession();
  redirect("/");
}

export type CustomerActionResult = { ok: boolean; message: string };

/** لغو نوبت توسط خود مشتری */
export async function cancelMyAppointment(id: string): Promise<CustomerActionResult> {
  const session = await getCustomerSession();
  if (!session) return { ok: false, message: "برای این کار باید وارد حساب شوید." };

  const appointment = await prisma.appointment.findFirst({
    where: { id, customerId: session.id },
    include: { customer: true },
  });
  if (!appointment) return { ok: false, message: "این نوبت پیدا نشد." };

  if (appointment.status === "CANCELLED") {
    return { ok: false, message: "این نوبت قبلاً لغو شده است." };
  }
  if (appointment.status === "DONE") {
    return { ok: false, message: "نوبت انجام‌شده قابل لغو نیست." };
  }

  // قانون کلینیک: لغو تا ۶ ساعت قبل
  const hoursLeft = (appointment.startsAt.getTime() - Date.now()) / 3_600_000;
  if (hoursLeft < 6) {
    return {
      ok: false,
      message: "لغو آنلاین تا ۶ ساعت قبل از نوبت ممکن است. لطفاً تلفنی هماهنگ کنید.",
    };
  }

  await prisma.appointment.update({ where: { id }, data: { status: "CANCELLED" } });

  await notifyBookingCancelled({
    phone: appointment.customer.phone,
    customerName: `${appointment.customer.firstName} ${appointment.customer.lastName}`,
    startsAt: appointment.startsAt,
  }).catch(() => undefined);

  revalidatePath("/account");
  revalidatePath("/admin/appointments");
  return { ok: true, message: "نوبت شما لغو شد." };
}

/** ویرایش اطلاعات شخصی توسط مشتری */
export async function updateMyProfile(formData: FormData): Promise<CustomerActionResult> {
  const session = await getCustomerSession();
  if (!session) return { ok: false, message: "برای این کار باید وارد حساب شوید." };

  const firstName = String(formData.get("firstName") ?? "").trim();
  const lastName = String(formData.get("lastName") ?? "").trim();
  const email = String(formData.get("email") ?? "").trim();

  if (firstName.length < 2 || lastName.length < 2) {
    return { ok: false, message: "نام و نام خانوادگی را کامل وارد کنید." };
  }
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return { ok: false, message: "ایمیل معتبر نیست." };
  }

  await prisma.customer.update({
    where: { id: session.id },
    data: { firstName, lastName, email: email || null },
  });

  // نام داخل نشست هم به‌روز شود
  await createCustomerSession({ ...session, name: `${firstName} ${lastName}` });

  revalidatePath("/account");
  return { ok: true, message: "اطلاعات شما ذخیره شد." };
}
