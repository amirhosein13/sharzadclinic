import "server-only";
import { normalizePhone } from "../utils";

export type SmsResult = {
  ok: boolean;
  providerId?: string;
  error?: string;
  /** در حالت console پیام واقعاً ارسال نشده و فقط چاپ شده است */
  simulated?: boolean;
};

export interface SmsDriver {
  readonly name: string;
  /**
   * آیا سرویسِ اختصاصیِ کد یکبارمصرف در دسترس است؟
   *
   * در ملی پیامک این سرویس («خدمات پایه») روی پنل رایگان نیست. اگر
   * نباشد، کد را به‌شکل پیامک معمولی از خط اختصاصی می‌فرستیم — خودِ
   * کد را که ما می‌سازیم، «خدمات پایه» فقط یکی از راه‌های فرستادنش
   * است. این پرچم می‌گوید کدام راه باز است.
   */
  readonly otpReady: boolean;
  send(to: string, message: string): Promise<SmsResult>;
  /** ارسال کد یکبارمصرف — در ایران باید از سرویس اختصاصی OTP استفاده شود */
  sendOtp(to: string, code: string): Promise<SmsResult>;
}

// ─── درایور توسعه: فقط در کنسول چاپ می‌کند ─────────────────────

const consoleDriver: SmsDriver = {
  name: "console",
  otpReady: true,
  async send(to, message) {
    console.log(`\n📱 [پیامک شبیه‌سازی‌شده] به ${to}\n${message}\n`);
    return { ok: true, simulated: true, providerId: `console-${Date.now()}` };
  },
  async sendOtp(to, code) {
    console.log(`\n🔑 [کد ورود شبیه‌سازی‌شده] برای ${to} → ${code}\n`);
    return { ok: true, simulated: true, providerId: `console-${Date.now()}` };
  },
};

// ─── کاوه‌نگار ─────────────────────────────────────────────────

function kavenegarDriver(apiKey: string, sender: string, otpTemplate: string): SmsDriver {
  const base = `https://api.kavenegar.com/v1/${apiKey}`;

  async function call(url: string): Promise<SmsResult> {
    try {
      const res = await fetch(url, { cache: "no-store" });
      const data = (await res.json()) as {
        return?: { status: number; message: string };
        entries?: { messageid: number }[] | null;
      };

      if (data.return?.status !== 200) {
        return { ok: false, error: data.return?.message ?? `خطای ${res.status} از کاوه‌نگار` };
      }
      return { ok: true, providerId: data.entries?.[0]?.messageid?.toString() };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "ارتباط با کاوه‌نگار برقرار نشد" };
    }
  }

  return {
    name: "kavenegar",
    otpReady: !!otpTemplate,
    async send(to, message) {
      const params = new URLSearchParams({ receptor: to, sender, message });
      return call(`${base}/sms/send.json?${params}`);
    },
    async sendOtp(to, code) {
      if (!otpTemplate) {
        return { ok: false, error: "الگوی OTP کاوه‌نگار (KAVENEGAR_OTP_TEMPLATE) تنظیم نشده است." };
      }
      const params = new URLSearchParams({ receptor: to, token: code, template: otpTemplate });
      return call(`${base}/verify/lookup.json?${params}`);
    },
  };
}

// ─── ملی پیامک ─────────────────────────────────────────────────

/**
 * REST API ملی پیامک (rest.payamak-panel.com) — همان چیزی که SDK رسمی
 * خودشان استفاده می‌کند. با نام کاربری و رمز پنل کار می‌کند، نه توکن.
 *
 * پاسخ به شکل { Value, RetStatus, StrRetStatus } برمی‌گردد؛ در موفقیت
 * RetStatus برابر ۱ و Value شناسه‌ی پیام است. اگر روزی قالب پاسخ عوض شد،
 * شناسه‌ی عددیِ بلند در Value هم به‌عنوان موفقیت پذیرفته می‌شود.
 */
/**
 * کدهای خطای ملی پیامک، از سند رسمی «راهنمای وب سرویس ارسال Rest».
 *
 * بدون این جدول، خطا به‌شکل «ملی پیامک کد ۱۴ برگرداند» در لاگ می‌نشیند
 * و هیچ‌کس نمی‌فهمد باید چه کند. هر پیام عمداً می‌گوید «چه کن»، نه فقط
 * «چه شد».
 */
const MELI_ERRORS: Record<string, string> = {
  "-111": "IP سرور از نظر ملی پیامک نامعتبر است. در پنل → تنظیمات وبسرویس، IP سرور را در فهرست مجاز اضافه کن.",
  "-110": "ملی پیامک اجازه نمی‌دهد رمز پنل بفرستی. به‌جای رمز، APIKey را در MELIPAYAMAK_PASSWORD بگذار.",
  "-109": "ملی پیامک الزام کرده IP مجاز تنظیم شود. در پنل → تنظیمات وبسرویس، IP سرور را اضافه کن.",
  "-108": "IP سرور به‌دلیل تلاش‌های ناموفق مسدود شده. با پشتیبانی ملی پیامک تماس بگیر.",
  "0": "نام کاربری یا رمز اشتباه است. MELIPAYAMAK_USERNAME و APIKey را چک کن.",
  "2": "اعتبار پیامک تمام شده. پنل ملی پیامک را شارژ کن.",
  "3": "به محدودیت ارسال روزانه خورده‌ای.",
  "4": "به محدودیت حجم ارسال خورده‌ای.",
  "5": "شماره فرستنده معتبر نیست. MELIPAYAMAK_SENDER را با شماره‌ی خط اختصاصی‌ات مقایسه کن.",
  "6": "سامانه‌ی ملی پیامک در حال بروزرسانی است. بعداً دوباره تلاش کن.",
  "7": "متن پیامک کلمه‌ی فیلترشده دارد.",
  "9": "از خطوط عمومی نمی‌شود با وب‌سرویس ارسال کرد؛ خط اختصاصی لازم است.",
  "10": "حساب کاربری در ملی پیامک فعال نیست.",
  "11": "ملی پیامک پیام را نپذیرفت (کد ۱۱ — «ارسال نشده»). معمولاً یعنی خط فرستنده برای این حساب مجاز نیست، اعتبار صفر است، یا خط هنوز تأیید نشده. اعتبار و فهرست خطوط را با npm run sms:test ببین.",
  "12": "مدارک حساب در ملی پیامک کامل نیست.",
  "14": "متن پیامک لینک دارد و ملی پیامک لینک را رد می‌کند. برای ارسال لینک باید از پنل ملی پیامک مجوز بگیری.",
  "15": "ملی پیامک «لغو۱۱» در انتهای متن می‌خواهد (مخصوص پیامک تبلیغاتی).",
  "16": "شماره گیرنده پیدا نشد.",
  "17": "متن پیامک خالی است.",
  "18": "شماره موبایل گیرنده معتبر نیست.",
};

/** پیام خطای خوانا برای کدی که ملی پیامک برگردانده */
export function meliErrorMessage(code: string, fallback?: string): string {
  const known = MELI_ERRORS[code.trim()];
  if (known) return known;
  return fallback?.trim() || `ملی پیامک کد ${code} برگرداند (در سند رسمی‌اش معنی‌اش را ببین).`;
}

function meliPayamakDriver(
  username: string,
  password: string,
  sender: string,
  otpBodyId: string,
): SmsDriver {
  const base = "https://rest.payamak-panel.com/api/SendSMS";

  type MeliResponse = { Value?: string | number; RetStatus?: number; StrRetStatus?: string };

  async function call(path: string, body: Record<string, string>): Promise<SmsResult> {
    try {
      // نمونه‌های رسمی ملی پیامک (همه‌شان، از SendSMS تا BaseServiceNumber)
      // از x-www-form-urlencoded استفاده می‌کنند، نه JSON. ما JSON
      // می‌فرستادیم و ارسال با کد ۱۱ («ارسال نشده») رد می‌شد، در حالی که
      // متدهای خواندنی مثل GetCredit با همان JSON جواب می‌دادند — که
      // گمراه‌کننده بود و باعث شد دنبال اعتبار و خط فرستنده بگردیم.
      const res = await fetch(`${base}/${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ username, password, ...body }).toString(),
        cache: "no-store",
      });

      if (!res.ok) return { ok: false, error: `خطای ${res.status} از ملی پیامک` };

      const data = (await res.json()) as MeliResponse;
      const value = String(data.Value ?? "").trim();

      // نکته‌ی حیاتی: RetStatus=1 یعنی «درخواست پردازش شد»، نه «پیامک
      // رفت». وضعیتِ واقعی ارسال در Value است — طبق سند رسمی، در
      // موفقیت RecID (یک عدد بلند، یا چند تا با کاما) و در شکست کدِ
      // خطا. قبلاً به RetStatus اعتماد می‌کردیم و «Value: 11» یعنی
      // «ارسال نشده» را موفق گزارش می‌کردیم.
      const parts = value.split(",").map((v) => v.trim()).filter(Boolean);
      const looksLikeRecId = parts.length > 0 && parts.every((v) => /^\d{6,}$/.test(v));

      if (looksLikeRecId) return { ok: true, providerId: value };

      // Value خالی با RetStatus=1: اطلاعات بهتری نداریم، موفق می‌گیریم
      if (!value && data.RetStatus === 1) return { ok: true };

      const code = value || String(data.RetStatus ?? "");
      return { ok: false, error: meliErrorMessage(code, data.StrRetStatus) };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "ارتباط با ملی پیامک برقرار نشد",
      };
    }
  }

  return {
    name: "melipayamak",
    otpReady: !!otpBodyId,
    async send(to, message) {
      if (!sender) {
        return { ok: false, error: "شماره‌ی فرستنده (MELIPAYAMAK_SENDER) تنظیم نشده است." };
      }
      return call("SendSMS", { to, from: sender, text: message, isflash: "false" });
    },
    async sendOtp(to, code) {
      if (!otpBodyId) {
        return {
          ok: false,
          error: "شناسه‌ی الگوی خدمات پایه (MELIPAYAMAK_OTP_BODY_ID) تنظیم نشده است.",
        };
      }
      // در «خدمات پایه»، text همان مقداری است که جای متغیر الگو می‌نشیند
      return call("BaseServiceNumber", { to, text: code, bodyId: otpBodyId });
    },
  };
}

/**
 * وضعیت حساب ملی پیامک: اعتبار و فهرست خطوط اختصاصی.
 *
 * وقتی ارسال با کد ۱۱ («ارسال نشده») رد می‌شود، خودِ کد نمی‌گوید چرا.
 * این دو متد — که در همان سند رسمی هستند — معمولاً جواب را می‌دهند:
 * یا اعتبار صفر است، یا شماره‌ای که در MELIPAYAMAK_SENDER گذاشته‌ایم
 * اصلاً جزو خطوط این حساب نیست.
 */
export async function meliAccountInfo(): Promise<{
  /** موجودی به تعداد پیامک (GetCredit) */
  credit?: string;
  /** موجودی ریالی (GetCredit2) — برای تفکیک «۱۳۶ پیامک» از «۱۳۶ ریال» */
  rials?: string;
  numbers?: string[];
  error?: string;
}> {
  const username = process.env.MELIPAYAMAK_USERNAME;
  const password = process.env.MELIPAYAMAK_PASSWORD;
  if (!username || !password) return { error: "نام کاربری یا کلید تنظیم نشده" };

  // بدنه یک بار ساخته می‌شود؛ داخل کلوزر، باریک‌سازی تایپ حفظ نمی‌شود
  const credentials = new URLSearchParams({ username, password }).toString();

  async function post(path: string) {
    const res = await fetch(`https://rest.payamak-panel.com/api/SendSMS/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: credentials,
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`خطای ${res.status}`);
    return res.json();
  }

  try {
    const [creditRes, rialRes, numbersRes] = await Promise.all([
      post("GetCredit").catch(() => null),
      post("GetCredit2").catch(() => null),
      post("GetUserNumbers").catch(() => null),
    ]);

    const credit = creditRes?.Value != null ? String(creditRes.Value) : undefined;
    const rials = rialRes?.Value != null ? String(rialRes.Value) : undefined;

    // GetUserNumbers پاسخ تودرتو دارد: { MyBase: {...}, Data: [{Number}] }
    const rows: unknown = numbersRes?.Data;
    const numbers = Array.isArray(rows)
      ? rows
          .map((r) => (r && typeof r === "object" ? String((r as { Number?: string }).Number ?? "") : ""))
          .filter(Boolean)
      : undefined;

    return { credit, rials, numbers };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "ارتباط برقرار نشد" };
  }
}

/**
 * وضعیت واقعی تحویل یک پیام، با «کد پیام»ی که در پنل کنار هر ردیف است.
 *
 * چرا لازم شد: خودِ ارسال دیگر رد نمی‌شود — درخواست‌ها در پنل ثبت
 * می‌شوند و کد پیام می‌گیرند — ولی پیام به گوشی نمی‌رسد. «پذیرفته شد»
 * و «رسید» دو چیزند و تا امروز ما فقط اولی را می‌دیدیم. این متد تنها
 * جایی است که فرقشان معلوم می‌شود: اگر بگوید «رسیده به مخابرات» ولی
 * «رسیده به گوشی» نه، مشکل سمت اپراتور است نه سمت ما.
 */
export async function meliDeliveryStatus(recIds: string[]): Promise<{
  rows?: { recId: string; code: string; label: string }[];
  /** پاسخ خام — چون جدولِ کدها ممکن است کامل نباشد */
  raw?: string;
  error?: string;
}> {
  const username = process.env.MELIPAYAMAK_USERNAME;
  const password = process.env.MELIPAYAMAK_PASSWORD;
  if (!username || !password) return { error: "نام کاربری یا کلید تنظیم نشده" };

  try {
    const res = await fetch("https://rest.payamak-panel.com/api/SendSMS/GetDeliveries2", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      // هر دو املای recId/recID فرستاده می‌شود؛ ارزان‌تر از یک رفت‌وبرگشت
      // دیگر با کاربر است اگر املای سند با پیاده‌سازی یکی نباشد
      body: new URLSearchParams({
        username,
        password,
        recId: recIds.join(","),
        recID: recIds.join(","),
      }).toString(),
      cache: "no-store",
    });

    if (!res.ok) return { error: `خطای ${res.status} از ملی پیامک` };

    const raw = await res.text();
    let value = "";
    try {
      value = String((JSON.parse(raw) as { Value?: unknown }).Value ?? "").trim();
    } catch {
      return { raw, error: "پاسخ ملی پیامک قابل خواندن نبود" };
    }

    // قالب پاسخ: "recId:وضعیت,recId:وضعیت" — و اگر شناسه پیدا نشود،
    // ممکن است فقط یک کد خطا برگردد
    const rows = value
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean)
      .map((pair) => {
        const [recId, code = ""] = pair.split(":").map((s) => s.trim());
        return { recId, code, label: deliveryLabel(code) };
      });

    return { rows: rows.length ? rows : undefined, raw };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "ارتباط برقرار نشد" };
  }
}

/**
 * کدهای وضعیت تحویل ملی پیامک.
 *
 * عمداً فقط کدهایی نام‌گذاری شده‌اند که مطمئنم؛ بقیه با همان عدد چاپ
 * می‌شوند و پاسخ خام هم همیشه نشان داده می‌شود، تا اگر برچسبی اشتباه
 * بود خودت بتوانی با سند رسمی بسنجی — نه اینکه برچسبِ غلط گمراهت کند.
 */
function deliveryLabel(code: string): string {
  switch (code) {
    case "0":
      return "ارسال شده به مخابرات — هنوز تحویل نشده";
    case "1":
      return "✅ رسیده به گوشی";
    case "2":
      return "❌ نرسیده به گوشی (اپراتور تحویل نداده)";
    case "8":
      return "رسیده به مخابرات — منتظر تحویل به گوشی";
    case "16":
      return "❌ نرسیده — اپراتور رد کرده";
    default:
      return `کد ${code || "خالی"} — معنی‌اش را در سند رسمی ملی پیامک ببین`;
  }
}

// ─── sms.ir ────────────────────────────────────────────────────

/**
 * REST API نسخه‌ی ۱ سرویس sms.ir.
 *
 * مشخصاتش از دو مرجع رسمی گرفته شده، نه از حافظه: فایل Swagger خودِ
 * سرویس (api.sms.ir/swagger/v1/swagger.json) و سورس SDK رسمی‌شان.
 *
 *   POST /v1/send/bulk    { lineNumber, messageText, mobiles[] }
 *   POST /v1/send/verify  { mobile, templateId, parameters[{name,value}] }
 *   GET  /v1/credit
 *   GET  /v1/line
 *
 * قالب پاسخ همیشه { status, message, data } است و — برخلاف ملی پیامک
 * که فقط عدد برمی‌گرداند — خطا را به فارسی خوانا می‌دهد. پس جدول
 * دستیِ کدهای خطا لازم نیست و همان پیام خودِ سرویس را نشان می‌دهیم:
 * هر کد تازه‌ای هم که اضافه شود، بدون تغییر کد ما درست توضیح داده
 * می‌شود.
 */
/**
 * «لغو۱۱» را ته متن می‌گذارد.
 *
 * خط‌های تبلیغاتی (سرشماره‌های ۵۰۰۰) طبق الزام رگولاتوری باید راه
 * لغو را ته پیام داشته باشند. ملی پیامک این را خودش اضافه می‌کرد؛
 * sms.ir نمی‌کند، پس کار ماست.
 *
 * اگر متن از قبل همان را داشته باشد دوباره اضافه نمی‌شود — دو تا
 * «لغو۱۱» هم زشت است، هم یک پیامکِ ۷۰ کاراکتری را به دو پیامک
 * می‌برد و دو برابر هزینه می‌گیرد.
 */
export function withSuffix(message: string, suffix: string): string {
  const trimmed = message.trimEnd();
  if (!suffix) return trimmed;
  // مقایسه بدون فاصله‌ها، تا «لغو ۱۱» و «لغو۱۱» یکی حساب شوند
  const bare = (v: string) => v.replace(/[\s\u200c]/g, "");
  if (bare(trimmed).endsWith(bare(suffix))) return trimmed;
  return `${trimmed}\n${suffix}`;
}

function smsIrDriver(
  apiKey: string,
  lineNumber: string,
  otpTemplateId: string,
  suffix: string,
): SmsDriver {
  const base = "https://api.sms.ir/v1";

  type SmsIrResponse = {
    status?: number;
    message?: string;
    data?: { packId?: string; messageIds?: number[]; messageId?: number; cost?: number } | null;
  };

  async function call(path: string, body: unknown): Promise<SmsResult> {
    try {
      const res = await fetch(`${base}${path}`, {
        method: "POST",
        headers: {
          "x-api-key": apiKey,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(body),
        cache: "no-store",
      });

      const data = (await res.json().catch(() => null)) as SmsIrResponse | null;

      if (!data) return { ok: false, error: `پاسخ نامفهوم از sms.ir (خطای ${res.status})` };

      // status === 1 یعنی پذیرفته شد. هر چیز دیگری خطاست و پیام
      // فارسی خودش را داریم؛ کد را هم می‌آوریم تا در تیکت پشتیبانی
      // قابل ارجاع باشد.
      if (res.ok && data.status === 1) {
        const id = data.data?.messageId ?? data.data?.messageIds?.[0] ?? data.data?.packId;
        return { ok: true, providerId: id != null ? String(id) : undefined };
      }

      const reason = data.message?.trim() || `خطای ${res.status}`;
      return { ok: false, error: `sms.ir: ${reason} (کد ${data.status ?? res.status})` };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "ارتباط با sms.ir برقرار نشد",
      };
    }
  }

  return {
    name: "smsir",
    otpReady: !!otpTemplateId,
    async send(to, message) {
      if (!lineNumber) {
        return { ok: false, error: "شماره‌ی خط (SMSIR_LINE_NUMBER) تنظیم نشده است." };
      }
      return call("/send/bulk", {
        lineNumber: Number(lineNumber),
        messageText: withSuffix(message, suffix),
        mobiles: [to],
      });
    },
    async sendOtp(to, code) {
      if (!otpTemplateId) {
        return { ok: false, error: "شناسه‌ی الگوی کد ورود (SMSIR_OTP_TEMPLATE_ID) تنظیم نشده است." };
      }
      // نام پارامتر باید دقیقاً همان چیزی باشد که در الگوی پنل
      // تعریف شده. قابل تنظیم است چون هر حساب می‌تواند فرق کند.
      const name = process.env.SMSIR_OTP_PARAM_NAME || "CODE";
      return call("/send/verify", {
        mobile: to,
        templateId: Number(otpTemplateId),
        parameters: [{ name, value: code }],
      });
    },
  };
}

/**
 * وضعیت حساب sms.ir: اعتبار و خطوط. برای اسکریپت تست، تا وقتی ارسال
 * رد می‌شود بشود فهمید اعتبار تمام شده یا خط اشتباه است.
 */
export async function smsIrAccountInfo(): Promise<{
  credit?: string;
  lines?: string[];
  error?: string;
}> {
  const apiKey = process.env.SMSIR_API_KEY;
  if (!apiKey) return { error: "SMSIR_API_KEY تنظیم نشده" };

  async function get(path: string) {
    const res = await fetch(`https://api.sms.ir/v1${path}`, {
      headers: { "x-api-key": apiKey!, Accept: "application/json" },
      cache: "no-store",
    });
    const body = (await res.json().catch(() => null)) as
      | { status?: number; message?: string; data?: unknown }
      | null;
    if (!body) throw new Error(`پاسخ نامفهوم (خطای ${res.status})`);
    if (body.status !== 1) throw new Error(body.message?.trim() || `خطای ${res.status}`);
    return body.data;
  }

  try {
    const [credit, lines] = await Promise.all([
      get("/credit").catch((e) => `خوانده نشد: ${e.message}`),
      get("/line").catch(() => null),
    ]);

    return {
      credit: credit != null ? String(credit) : undefined,
      lines: Array.isArray(lines) ? lines.map(String) : undefined,
    };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "ارتباط برقرار نشد" };
  }
}

/**
 * فقط برای تست: مسیر موفقیت را بدون کلید واقعی نمی‌شود آزمود، و
 * همان مسیر بود که در ملی پیامک اشتباه خواندیمش.
 */
export const __smsIrDriverForTests = smsIrDriver;

/**
 * وضعیت واقعی یک پیام sms.ir، با شناسه‌ای که موقع ارسال برگشته.
 *
 * «پذیرفته شد» و «رسید» دو چیزند — درسی که از ملی پیامک گرفتیم. این
 * تنها راه فهمیدن فرقشان است.
 *
 * ⚠️ معنیِ عددِ deliveryState در مشخصات رسمی sms.ir نیامده، پس از
 * خودمان معنی‌اش نمی‌کنیم: عدد خام نشان داده می‌شود و تنها چیزی که
 * تفسیر می‌شود، پر یا خالی بودنِ *تاریخ تحویل* است که جای تردید
 * ندارد.
 */
export async function smsIrMessageStatus(messageIds: string[]): Promise<{
  rows?: {
    messageId: string;
    mobile?: string;
    deliveredAt?: string;
    state?: string;
    cost?: string;
    /** پرس‌وجو شکست خورد — با «در صف است» یکی نیست */
    failed?: boolean;
  }[];
  raw?: string;
  error?: string;
}> {
  const apiKey = process.env.SMSIR_API_KEY;
  if (!apiKey) return { error: "SMSIR_API_KEY تنظیم نشده" };

  const stamp = (v: unknown) => {
    const n = Number(v);
    // ثانیه‌ی یونیکس است؛ هر چیز کوچک‌تر یعنی قالبش را نمی‌شناسیم
    if (!Number.isFinite(n) || n < 1_000_000_000) return undefined;
    return new Date(n * 1000).toLocaleString("fa-IR");
  };

  const rows: NonNullable<Awaited<ReturnType<typeof smsIrMessageStatus>>["rows"]> = [];
  const raws: string[] = [];

  for (const id of messageIds) {
    try {
      const res = await fetch(`https://api.sms.ir/v1/send/${encodeURIComponent(id)}`, {
        headers: { "x-api-key": apiKey, Accept: "application/json" },
        cache: "no-store",
      });
      const text = await res.text();
      raws.push(`${id}: ${text.slice(0, 200)}`);

      const body = JSON.parse(text) as {
        status?: number;
        message?: string;
        data?: Record<string, unknown> | null;
      };
      if (body.status !== 1 || !body.data) {
        rows.push({
          messageId: id,
          failed: true,
          state: body.message?.trim() || `خطای ${res.status}`,
        });
        continue;
      }

      const d = body.data;
      rows.push({
        messageId: id,
        mobile: d.mobile != null ? String(d.mobile) : undefined,
        deliveredAt: stamp(d.deliveryDateTime),
        state: d.deliveryState != null ? `کد ${d.deliveryState}` : undefined,
        cost: d.cost != null ? String(d.cost) : undefined,
      });
    } catch (error) {
      rows.push({
        messageId: id,
        failed: true,
        state: error instanceof Error ? error.message : "ارتباط برقرار نشد",
      });
    }
  }

  return { rows, raw: raws.join("\n") };
}

export type SmsProviderStatus = {
  /** مقدار خام SMS_PROVIDER */
  provider: string;
  /** نام خوانا برای نمایش */
  label: string;
  /** حالت کنسول: هیچ پیامکی واقعاً ارسال نمی‌شود */
  isConsole: boolean;
  /** سرویس انتخاب شده و کلیدهایش هم کامل است */
  ready: boolean;
  /** کلیدهایی که جا افتاده‌اند */
  missing: string[];
};

/**
 * «پیامک وصل است یا نه» — یک جا، برای همه.
 *
 * این منطق قبلاً در چهار فایل تکرار شده بود و با اضافه‌شدن sms.ir سه
 * تایشان عقب ماندند: پنل می‌گفت «روی شبیه‌سازی است، SMS_PROVIDER را
 * روی kavenegar بگذار» در حالی که پیامک واقعاً کار می‌کرد. هر سرویس
 * تازه‌ای همین را دوباره می‌ساخت، پس یک‌جا شد.
 *
 * عمداً فقط *تنظیمات* را نگاه می‌کند. حالت قبلی از روی شمارشِ تاریخیِ
 * لاگ تصمیم می‌گرفت، یعنی چند رکوردِ شبیه‌سازیِ ماه‌ها پیش هشدار را
 * برای همیشه روشن نگه می‌داشت.
 */
export function smsProviderStatus(): SmsProviderStatus {
  const provider = (process.env.SMS_PROVIDER ?? "console").toLowerCase();
  const need = (vars: Record<string, string | undefined>) =>
    Object.entries(vars)
      .filter(([, v]) => !v)
      .map(([k]) => k);

  if (provider === "smsir" || provider === "sms.ir") {
    const missing = need({
      SMSIR_API_KEY: process.env.SMSIR_API_KEY,
      SMSIR_LINE_NUMBER: process.env.SMSIR_LINE_NUMBER,
    });
    return { provider, label: "sms.ir", isConsole: false, ready: missing.length === 0, missing };
  }

  if (provider === "melipayamak" || provider === "meli") {
    const missing = need({
      MELIPAYAMAK_USERNAME: process.env.MELIPAYAMAK_USERNAME,
      MELIPAYAMAK_PASSWORD: process.env.MELIPAYAMAK_PASSWORD,
    });
    return { provider, label: "ملی پیامک", isConsole: false, ready: missing.length === 0, missing };
  }

  if (provider === "kavenegar") {
    const missing = need({ KAVENEGAR_API_KEY: process.env.KAVENEGAR_API_KEY });
    return { provider, label: "کاوه‌نگار", isConsole: false, ready: missing.length === 0, missing };
  }

  return {
    provider,
    label: "شبیه‌سازی (کنسول)",
    isConsole: true,
    ready: false,
    missing: ["SMS_PROVIDER"],
  };
}

// ─── انتخاب درایور بر اساس تنظیمات ─────────────────────────────

let cached: SmsDriver | null = null;

export function getSmsDriver(): SmsDriver {
  if (cached) return cached;

  const provider = (process.env.SMS_PROVIDER ?? "console").toLowerCase();

  if (provider === "smsir" || provider === "sms.ir") {
    const apiKey = process.env.SMSIR_API_KEY;
    if (!apiKey) {
      console.warn(
        "⚠️ SMS_PROVIDER=smsir است اما SMSIR_API_KEY تنظیم نشده — به حالت کنسول برمی‌گردیم.",
      );
      cached = consoleDriver;
      return cached;
    }
    // خط‌های ۵۰۰۰ تبلیغاتی‌اند و «لغو۱۱» ته پیام الزامی است، پس
    // پیش‌فرض روشن است. روی خط خدماتی لازم نیست: مقدار "-" خاموشش
    // می‌کند.
    const rawSuffix = process.env.SMSIR_MESSAGE_SUFFIX;
    const suffix = rawSuffix === undefined || rawSuffix === "" ? "لغو۱۱" : rawSuffix;
    cached = smsIrDriver(
      apiKey,
      process.env.SMSIR_LINE_NUMBER ?? "",
      process.env.SMSIR_OTP_TEMPLATE_ID ?? "",
      suffix === "-" ? "" : suffix,
    );
    return cached;
  }

  if (provider === "melipayamak" || provider === "meli") {
    const username = process.env.MELIPAYAMAK_USERNAME;
    const password = process.env.MELIPAYAMAK_PASSWORD;
    if (!username || !password) {
      console.warn(
        "⚠️ SMS_PROVIDER=melipayamak است اما MELIPAYAMAK_USERNAME/PASSWORD تنظیم نشده — به حالت کنسول برمی‌گردیم.",
      );
      cached = consoleDriver;
      return cached;
    }
    cached = meliPayamakDriver(
      username,
      password,
      process.env.MELIPAYAMAK_SENDER ?? "",
      process.env.MELIPAYAMAK_OTP_BODY_ID ?? "",
    );
    return cached;
  }

  if (provider === "kavenegar") {
    const apiKey = process.env.KAVENEGAR_API_KEY;
    const sender = process.env.KAVENEGAR_SENDER ?? "";
    if (!apiKey) {
      console.warn("⚠️ SMS_PROVIDER=kavenegar است اما KAVENEGAR_API_KEY تنظیم نشده — به حالت کنسول برمی‌گردیم.");
      cached = consoleDriver;
      return cached;
    }
    cached = kavenegarDriver(apiKey, sender, process.env.KAVENEGAR_OTP_TEMPLATE ?? "");
    return cached;
  }

  cached = consoleDriver;
  return cached;
}

/** شماره را به قالبی که سرویس‌های ایرانی می‌پذیرند تبدیل می‌کند */
export function smsRecipient(raw: string): string {
  return normalizePhone(raw);
}
