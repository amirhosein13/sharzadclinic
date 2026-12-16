import "server-only";
import { prisma } from "../prisma";
import { getSmsDriver, smsRecipient } from "./sms";
import { emailTemplate, sendEmail } from "./email";
import { formatJalaliDateTime } from "../date";
import { formatToman, toFa } from "../utils";
import { DEFAULT_SETTINGS, getSettings } from "../settings";

export type NotifyResult = { ok: boolean; simulated?: boolean; error?: string };

/** ارسال پیامک + ثبت در لاگ. هرگز خطا پرتاب نمی‌کند تا جریان اصلی نیفتد. */
async function sendSms(options: {
  to: string;
  template: string;
  message: string;
  otpCode?: string;
}): Promise<NotifyResult> {
  // وقتی مدیر گفته پیامک کار نمی‌کند، اصلاً تلاش نمی‌کنیم: نه وقتِ
  // هر درخواست صرف یک رفت‌وبرگشتِ شکست‌خورده می‌شود، نه لاگ پر از
  // خطایی می‌شود که هیچ‌کس قرار نیست درستش کند.
  const settings = await getSettings();
  if ((settings.smsEnabled ?? DEFAULT_SETTINGS.smsEnabled) === "0") {
    return { ok: false, error: "پیامک فعلاً در تنظیمات خاموش است." };
  }

  const driver = getSmsDriver();
  const recipient = smsRecipient(options.to);

  // مسیر اختصاصی کد یکبارمصرف فقط وقتی استفاده می‌شود که واقعاً در
  // دسترس باشد. اگر نباشد (مثلاً «خدمات پایه»ی ملی پیامک خریداری
  // نشده) همان کد به‌شکل پیامک معمولی می‌رود — چون متنش از قبل در
  // options.message آماده است و کد را هم خودمان ساخته‌ایم.
  const viaOtpService = !!options.otpCode && driver.otpReady;

  let result;
  try {
    result = viaOtpService
      ? await driver.sendOtp(recipient, options.otpCode!)
      : await driver.send(recipient, options.message);
  } catch (error) {
    result = { ok: false, error: error instanceof Error ? error.message : "خطای ناشناخته" };
  }

  await prisma.notificationLog
    .create({
      data: {
        channel: "SMS",
        recipient,
        template: options.template,
        // کد یکبارمصرف هرگز در لاگ ذخیره نمی‌شود — چه از مسیر الگو
        // برود چه به‌شکل پیامک معمولی
        body: options.otpCode ? "[کد یکبارمصرف]" : options.message,
        status: result.ok ? (result.simulated ? "skipped" : "sent") : "failed",
        error: result.error ?? null,
        providerId: result.providerId ?? null,
      },
    })
    .catch(() => undefined);

  return { ok: result.ok, simulated: result.simulated, error: result.error };
}

async function sendMail(options: {
  to: string;
  template: string;
  subject: string;
  title: string;
  body: string;
}): Promise<NotifyResult> {
  const settings = await getSettings();
  const html = emailTemplate({
    clinicName: settings.clinicName ?? DEFAULT_SETTINGS.clinicName,
    title: options.title,
    body: options.body,
  });

  const result = await sendEmail({ to: options.to, subject: options.subject, html });

  await prisma.notificationLog
    .create({
      data: {
        channel: "EMAIL",
        recipient: options.to,
        template: options.template,
        body: options.subject,
        status: result.ok ? (result.simulated ? "skipped" : "sent") : "failed",
        error: result.error ?? null,
        providerId: result.providerId ?? null,
      },
    })
    .catch(() => undefined);

  return { ok: result.ok, simulated: result.simulated, error: result.error };
}

// ─── پیام‌های آماده ────────────────────────────────────────────

/**
 * کد ورود مشتری.
 *
 * نام کلینیک عمداً در متن هست: اگر کد به‌شکل پیامک معمولی برود (وقتی
 * سرویس الگو در دسترس نیست)، گیرنده باید بفهمد این پیام از کجاست،
 * وگرنه به چشمش اسپم می‌آید. متن هنوز کوتاه‌تر از یک پیامک فارسی است.
 */
export async function notifyOtp(phone: string, code: string): Promise<NotifyResult> {
  const settings = await getSettings();
  return sendSms({
    to: phone,
    template: "otp",
    message: `کد ورود شما به ${settings.clinicName}: ${code}`,
    otpCode: code,
  });
}

/** کد بازیابی رمز عبور پنل */
export async function notifyPasswordReset(phone: string, code: string): Promise<NotifyResult> {
  return sendSms({
    to: phone,
    template: "password-reset",
    message: `کد بازیابی رمز پنل: ${code}`,
    otpCode: code,
  });
}

/** هدیه‌ی کد معرف — هم برای معرف، هم برای معرفی‌شده */
export async function notifyReferralReward(options: {
  phone: string;
  name: string;
  code: string;
  amount: number;
  days: number;
  asReferrer: boolean;
}): Promise<NotifyResult> {
  const settings = await getSettings();
  const intro = options.asReferrer
    ? `${options.name} عزیز، دوستی که معرفی کردید به ما سر زد. هدیه‌ی شما:`
    : `${options.name} عزیز، به خاطر معرفی دوستتان، هدیه‌ی خوش‌آمد شما:`;

  return sendSms({
    to: options.phone,
    template: "referral-reward",
    message: [
      intro,
      `${formatToman(options.amount)} تخفیف`,
      `کد: ${options.code}`,
      `تا ${toFa(options.days)} روز آینده معتبر است.`,
      settings.clinicName,
    ].join("\n"),
  });
}

/** پیامک هنگام ثبت نوبت */
export async function notifyBookingCreated(options: {
  phone: string;
  customerName: string;
  serviceTitle: string;
  startsAt: Date;
  code: string;
}): Promise<NotifyResult> {
  const settings = await getSettings();
  const clinicPhone = settings.mobile || settings.phone || "";

  // این پیامک عمداً *نمی‌گوید* «ثبت شد» و تمام. تا وقتی درگاه پرداخت
  // وصل نیست، نوبت فقط بعد از واریز بیعانه و تأیید منشی قطعی می‌شود؛
  // جمله‌ی مبهم یعنی مشتری سر وقت می‌آید بی‌آنکه واریزی کرده باشد.
  //
  // خط آخر هم برای حالتی است که واریز کرده ولی تأیید نیامده — بدون
  // آن، تنها کارِ ممکن برای مشتری انتظار است.
  const message =
    `${options.customerName} عزیز، درخواست نوبت شما ثبت شد و «در انتظار تأیید» است.\n` +
    `${options.serviceTitle}\n` +
    `${formatJalaliDateTime(options.startsAt)}\n` +
    `کد پیگیری: ${options.code}\n` +
    `⚠️ این نوبت هنوز قطعی نیست. پس از واریز بیعانه و تأیید ما، پیامک تأیید برایتان می‌آید.\n` +
    (clinicPhone ? `اگر واریز کرده‌اید و تأیید نیامد: ${clinicPhone}\n` : "") +
    `${settings.clinicName}`;

  return sendSms({ to: options.phone, template: "booking_created", message });
}

/** پیامک هنگام تأیید نوبت توسط پذیرش */
export async function notifyBookingConfirmed(options: {
  phone: string;
  customerName: string;
  serviceTitle: string;
  startsAt: Date;
  /** کد پیگیری — وقتی پیامکِ «ثبت شد» نمی‌رود، تنها جای رسیدنش همین است */
  code?: string;
}): Promise<NotifyResult> {
  const settings = await getSettings();
  const message =
    `${options.customerName} عزیز، نوبت شما تأیید شد.\n` +
    `${options.serviceTitle}\n` +
    `${formatJalaliDateTime(options.startsAt)}\n` +
    (options.code ? `کد پیگیری: ${options.code}\n` : "") +
    `${settings.clinicName}`;

  return sendSms({ to: options.phone, template: "booking_confirmed", message });
}

/** پیامک لغو نوبت */
export async function notifyBookingCancelled(options: {
  phone: string;
  customerName: string;
  startsAt: Date;
}): Promise<NotifyResult> {
  const settings = await getSettings();
  const message =
    `${options.customerName} عزیز، نوبت شما در ${formatJalaliDateTime(options.startsAt)} لغو شد.\n` +
    `برای رزرو مجدد با ما تماس بگیرید: ${settings.phone}\n${settings.clinicName}`;

  return sendSms({ to: options.phone, template: "booking_cancelled", message });
}

/** یادآوری یک روز قبل از نوبت */
export async function notifyBookingReminder(options: {
  phone: string;
  customerName: string;
  serviceTitle: string;
  startsAt: Date;
}): Promise<NotifyResult> {
  const settings = await getSettings();
  const message =
    `${options.customerName} عزیز، یادآوری نوبت فردا:\n` +
    `${options.serviceTitle}\n` +
    `ساعت ${toFa(String(options.startsAt.getHours()).padStart(2, "0"))}:` +
    `${toFa(String(options.startsAt.getMinutes()).padStart(2, "0"))}\n` +
    `${settings.address}\n${settings.clinicName}`;

  return sendSms({ to: options.phone, template: "booking_reminder", message });
}

/** خبر دادن به مشتری که به تیکتش پاسخ داده شده */
export async function notifyTicketReply(options: {
  phone: string;
  customerName: string;
  subject: string;
}): Promise<NotifyResult> {
  const settings = await getSettings();
  const message =
    `${options.customerName} عزیز، به پیام شما («${options.subject}») پاسخ داده شد.\n` +
    `برای دیدنش وارد حساب کاربری‌تان شوید.\n${settings.clinicName}`;

  return sendSms({ to: options.phone, template: "ticket_reply", message });
}

/** پیگیری خودکار پس از درمان */
export async function notifyPostCare(options: {
  phone: string;
  customerName: string;
  serviceTitle: string;
}): Promise<NotifyResult> {
  const settings = await getSettings();
  const message =
    `${options.customerName} عزیز، چند روز از ${options.serviceTitle} شما می‌گذرد.\n` +
    `حالتان چطور است؟ اگر سؤالی دارید همین‌جا جواب دهید یا تماس بگیرید: ${settings.phone}\n` +
    settings.clinicName;

  return sendSms({ to: options.phone, template: "post_care", message });
}

/** دعوت مشتری غایب برای برگشتن */
export async function notifyWinBack(options: {
  phone: string;
  customerName: string;
  monthsAway: number;
}): Promise<NotifyResult> {
  const settings = await getSettings();
  const code = (settings.winBackDiscountCode || "").trim();
  const lines = [
    `${options.customerName} عزیز، مدتی است شما را ندیده‌ایم.`,
    code ? `کد تخفیف «${code}» برای بازگشت شما فعال است.` : "",
    `برای رزرو نوبت: ${settings.phone}`,
    settings.clinicName,
  ].filter(Boolean);

  return sendSms({ to: options.phone, template: "win_back", message: lines.join("\n") });
}

/** تبریک تولد مشتری */
export async function notifyBirthday(phone: string, message: string): Promise<NotifyResult> {
  return sendSms({ to: phone, template: "birthday", message });
}

/** گزارش شبانه‌ی خلاصه‌ی روز برای مدیر */
export async function notifyDailyDigest(phone: string, message: string): Promise<NotifyResult> {
  return sendSms({ to: phone, template: "daily_digest", message });
}

/** دعوت به نظرسنجی پس از مراجعه */
export async function notifyFeedbackRequest(options: {
  phone: string;
  customerName: string;
  serviceTitle: string;
  url: string;
}): Promise<NotifyResult> {
  const settings = await getSettings();
  const message =
    `${options.customerName} عزیز، از مراجعه‌تان ممنونیم.\n` +
    `نظرتان درباره‌ی ${options.serviceTitle} برای ما مهم است؛ یک دقیقه وقت می‌گیرد:\n` +
    `${options.url}\n${settings.clinicName}`;

  return sendSms({ to: options.phone, template: "feedback_request", message });
}

/** خبر دادن به کسی که در لیست انتظار است و حالا وقت خالی شده */
export async function notifyWaitlistOpening(options: {
  phone: string;
  customerName: string;
  serviceTitle: string;
  startsAt?: Date | null;
}): Promise<NotifyResult> {
  const settings = await getSettings();
  const when = options.startsAt
    ? `وقت خالی: ${formatJalaliDateTime(options.startsAt)}\n`
    : "";
  const message =
    `${options.customerName} عزیز، برای ${options.serviceTitle} وقت خالی شد.\n` +
    when +
    `برای رزرو تماس بگیرید: ${settings.phone}\n${settings.clinicName}`;

  return sendSms({ to: options.phone, template: "waitlist_opening", message });
}

/** اطلاع‌رسانی پیام تماس جدید به مدیر کلینیک */
export async function notifyContactMessage(options: {
  name: string;
  phone: string;
  body: string;
}): Promise<NotifyResult> {
  const settings = await getSettings();
  if (!settings.email) return { ok: false, error: "ایمیل کلینیک تنظیم نشده است." };

  return sendMail({
    to: settings.email,
    template: "contact_received",
    subject: `پیام جدید از ${options.name}`,
    title: "پیام جدید از فرم تماس سایت",
    body:
      `<p><strong>نام:</strong> ${escapeHtml(options.name)}</p>` +
      `<p><strong>موبایل:</strong> ${escapeHtml(options.phone)}</p>` +
      `<p><strong>پیام:</strong><br>${escapeHtml(options.body).replace(/\n/g, "<br>")}</p>`,
  });
}

/** ایمیل تأیید نوبت برای مشتری‌هایی که ایمیل داده‌اند */
export async function notifyBookingEmail(options: {
  email: string;
  customerName: string;
  serviceTitle: string;
  startsAt: Date;
  code: string;
}): Promise<NotifyResult> {
  return sendMail({
    to: options.email,
    template: "booking_created_email",
    subject: "تأیید ثبت نوبت",
    title: `${options.customerName} عزیز، نوبت شما ثبت شد`,
    body:
      `<p><strong>خدمت:</strong> ${escapeHtml(options.serviceTitle)}</p>` +
      `<p><strong>زمان:</strong> ${formatJalaliDateTime(options.startsAt)}</p>` +
      `<p><strong>کد پیگیری:</strong> ${escapeHtml(options.code)}</p>` +
      `<p>همکاران ما به‌زودی برای تأیید نهایی با شما تماس می‌گیرند.</p>`,
  });
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c
  );
}

export { sendSms, sendMail };
