import { z } from "zod";
import { isValidIranMobile, normalizePhone, toEn } from "./utils";

const phoneSchema = z
  .string()
  .trim()
  .min(1, "شماره موبایل را وارد کنید")
  .transform(normalizePhone)
  .refine(isValidIranMobile, "شماره موبایل معتبر نیست (مثال: ۰۹۱۲۳۴۵۶۷۸۹)");

export const contactSchema = z.object({
  name: z.string().trim().min(2, "نام را وارد کنید").max(80),
  phone: phoneSchema,
  email: z.union([z.literal(""), z.string().trim().email("ایمیل معتبر نیست")]).optional(),
  subject: z.string().trim().max(120).optional(),
  body: z.string().trim().min(10, "متن پیام حداقل ۱۰ کاراکتر باشد").max(2000),
});
export type ContactInput = z.infer<typeof contactSchema>;

export const bookingSchema = z.object({
  serviceId: z.string().min(1, "خدمت را انتخاب کنید"),
  staffId: z.string().optional().nullable(),
  dateKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "تاریخ را انتخاب کنید"),
  time: z.string().regex(/^\d{2}:\d{2}$/, "ساعت را انتخاب کنید"),
  firstName: z.string().trim().min(2, "نام را وارد کنید").max(50),
  lastName: z.string().trim().min(2, "نام خانوادگی را وارد کنید").max(50),
  phone: phoneSchema,
  note: z.string().trim().max(500).optional(),
  /// «از کجا با ما آشنا شدید؟» — فقط برای مراجع تازه پرسیده می‌شود
  referralSource: z.string().trim().max(30).optional(),
  /// کد معرفِ دوستی که این مشتری را فرستاده
  referralCode: z.string().trim().max(20).optional(),
});
export type BookingInput = z.infer<typeof bookingSchema>;

export const trackSchema = z.object({
  code: z.string().trim().min(3, "کد پیگیری را وارد کنید").transform((v) => toEn(v).toUpperCase()),
  phone: phoneSchema,
});

export const loginSchema = z.object({
  // نام کاربری یا ایمیل — قالبش را اینجا سخت‌گیری نمی‌کنیم، چون
  // «شناسه‌ی نامعتبر» و «شناسه‌ی اشتباه» برای کاربر یکی است و تفکیکش
  // فقط کمک می‌کند بفهمد چه شناسه‌هایی وجود دارند.
  email: z.string().trim().min(1, "نام کاربری را وارد کنید").max(120),
  password: z.string().min(6, "رمز عبور حداقل ۶ کاراکتر است"),
});

export const testimonialSchema = z.object({
  authorName: z.string().trim().min(2, "نام را وارد کنید").max(60),
  serviceName: z.string().trim().max(80).optional(),
  rating: z.coerce.number().int().min(1).max(5),
  body: z.string().trim().min(15, "نظر شما حداقل ۱۵ کاراکتر باشد").max(1000),
});

/** خطاهای zod را به شکل { field: message } درمی‌آورد */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".") || "form";
    if (!out[key]) out[key] = issue.message;
  }
  return out;
}

// ─── فرم‌های پنل مدیریت ────────────────────────────────────────

/** عدد اختیاری که ورودی خالی را به null تبدیل می‌کند و ارقام فارسی را می‌پذیرد */
const optionalInt = z
  .union([z.literal(""), z.string(), z.number()])
  .optional()
  .transform((v) => {
    if (v === "" || v === undefined || v === null) return null;
    const n = Number(toEn(String(v)));
    return Number.isFinite(n) ? Math.round(n) : null;
  });

/** تاریخ شمسی اختیاری — خالی یعنی بدون محدودیت */
const optionalJalaliDate = z
  .union([z.literal(""), z.string()])
  .optional()
  .transform((v) => (v ? toEn(String(v)).trim() : ""))
  .refine(
    (v) => v === "" || /^\d{4}\/\d{1,2}\/\d{1,2}$/.test(v),
    "تاریخ را به شکل ۱۴۰۵/۰۶/۱۵ وارد کنید",
  );

const requiredInt = (min: number, max: number, message: string) =>
  z
    .union([z.string(), z.number()])
    .transform((v) => Number(toEn(String(v))))
    .refine((n) => Number.isFinite(n) && n >= min && n <= max, message);

export const serviceSchema = z.object({
  title: z.string().trim().min(2, "عنوان خدمت را وارد کنید").max(120),
  slug: z.string().trim().max(120).optional(),
  categoryId: z.string().min(1, "دسته‌بندی را انتخاب کنید"),
  shortDescription: z.string().trim().max(300).optional(),
  description: z.string().trim().max(20000).optional(),
  image: z.string().trim().max(500).optional(),
  priceFrom: optionalInt,
  priceTo: optionalInt,
  durationMinutes: requiredInt(5, 600, "مدت جلسه باید بین ۵ تا ۶۰۰ دقیقه باشد"),
  bufferMinutes: requiredInt(0, 120, "بافر باید بین ۰ تا ۱۲۰ دقیقه باشد"),
  slotStepMinutes: optionalInt,
  depositAmount: optionalInt,
  followUpDays: optionalInt,
  sessionsNeeded: z.string().trim().max(120).optional(),
  preparation: z.string().trim().max(2000).optional(),
  aftercare: z.string().trim().max(2000).optional(),
  isFeatured: z.coerce.boolean().optional(),
  isBookable: z.coerce.boolean().optional(),
  isActive: z.coerce.boolean().optional(),
  order: optionalInt,
}).refine(
  (v) => v.priceFrom === null || v.priceTo === null || v.priceFrom <= v.priceTo,
  { message: "حداقل قیمت نمی‌تواند از حداکثر بیشتر باشد", path: ["priceFrom"] }
);

export const categorySchema = z.object({
  title: z.string().trim().min(2, "عنوان دسته‌بندی را وارد کنید").max(100),
  slug: z.string().trim().max(100).optional(),
  description: z.string().trim().max(500).optional(),
  icon: z.string().trim().max(60).optional(),
  order: optionalInt,
  isActive: z.coerce.boolean().optional(),
});

export const staffSchema = z.object({
  name: z.string().trim().min(2, "نام پرسنل را وارد کنید").max(100),
  slug: z.string().trim().max(100).optional(),
  title: z.string().trim().min(2, "سمت را وارد کنید").max(120),
  bio: z.string().trim().max(2000).optional(),
  avatar: z.string().trim().max(500).optional(),
  licenseNo: z.string().trim().max(60).optional(),
  instagram: z.string().trim().max(200).optional(),
  baseSalary: optionalInt,
  commissionPercent: requiredInt(0, 100, "درصد پورسانت باید بین ۰ تا ۱۰۰ باشد"),
  order: optionalInt,
  isActive: z.coerce.boolean().optional(),
  acceptsBookings: z.coerce.boolean().optional(),
});

export const galleryItemSchema = z.object({
  title: z.string().trim().min(2, "عنوان نمونه‌کار را وارد کنید").max(150),
  description: z.string().trim().max(500).optional(),
  beforeImage: z.string().trim().min(1, "تصویر «قبل» الزامی است").max(500),
  afterImage: z.string().trim().max(500).optional(),
  serviceSlug: z.string().trim().max(120).optional(),
  order: optionalInt,
  isPublished: z.coerce.boolean().optional(),
});

export const postSchema = z.object({
  title: z.string().trim().min(3, "عنوان مقاله را وارد کنید").max(200),
  slug: z.string().trim().max(200).optional(),
  excerpt: z.string().trim().max(400).optional(),
  content: z.string().trim().min(20, "متن مقاله حداقل ۲۰ کاراکتر باشد").max(60000),
  coverImage: z.string().trim().max(500).optional(),
  categoryId: z.string().trim().optional(),
  isPublished: z.coerce.boolean().optional(),
  metaTitle: z.string().trim().max(200).optional(),
  metaDescription: z.string().trim().max(400).optional(),
});

export const staffScheduleSchema = z.object({
  staffId: z.string().min(1),
  weekday: requiredInt(0, 6, "روز هفته نامعتبر است"),
  startTime: z.string().regex(/^\d{2}:\d{2}$/, "ساعت شروع نامعتبر است"),
  endTime: z.string().regex(/^\d{2}:\d{2}$/, "ساعت پایان نامعتبر است"),
}).refine((v) => v.startTime < v.endTime, {
  message: "ساعت پایان باید بعد از ساعت شروع باشد",
  path: ["endTime"],
});

export const paymentSchema = z.object({
  appointmentId: z.string().min(1),
  amount: requiredInt(0, 1_000_000_000, "مبلغ نامعتبر است"),
  method: z.enum(["CASH", "CARD", "ONLINE", "OTHER"]),
  reference: z.string().trim().max(120).optional(),
  note: z.string().trim().max(500).optional(),
});

export const userSchema = z.object({
  name: z.string().trim().min(2, "نام را وارد کنید").max(80),
  /**
   * شناسه‌ی ورود. بیشتر پرسنل کلینیک ایمیل ندارند، پس اجبارِ ایمیل
   * یعنی ساختن ایمیل الکی که کسی یادش نمی‌ماند.
   *
   * فقط حروف و عدد انگلیسی و . _ - تا در صفحه‌ی ورود روی هر
   * صفحه‌کلیدی بی‌دردسر تایپ شود.
   */
  username: z
    .union([
      z.literal(""),
      z
        .string()
        .trim()
        .toLowerCase()
        .min(3, "نام کاربری حداقل ۳ حرف باشد")
        .max(32, "نام کاربری خیلی بلند است")
        .regex(/^[a-z0-9._-]+$/, "فقط حروف و عدد انگلیسی و . _ -"),
    ])
    .optional(),
  email: z.union([z.literal(""), z.string().trim().toLowerCase().email("ایمیل معتبر نیست")]).optional(),
  // برای بازیابی رمز عبور — اختیاری، ولی بدونش این حساب راه برگشتی ندارد
  phone: z.union([z.literal(""), phoneSchema]).optional(),
  role: z.enum(["ADMIN", "MANAGER", "RECEPTION", "OPERATOR"]),
  staffId: z.string().trim().optional(),
  password: z.union([z.literal(""), z.string().min(8, "رمز عبور حداقل ۸ کاراکتر باشد")]).optional(),
  isActive: z.coerce.boolean().optional(),
})
  .refine((v) => !!v.username || !!v.email, {
    message: "نام کاربری را وارد کنید",
    path: ["username"],
  })
  .refine((v) => v.role !== "OPERATOR" || !!v.staffId, {
    message: "برای نقش اپراتور باید یکی از پرسنل انتخاب شود",
    path: ["staffId"],
  });

/** تاریخ شمسی به شکل ۱۴۰۵/۰۶/۱۵ یا خالی */
const jalaliDate = z
  .union([z.literal(""), z.string()])
  .optional()
  .transform((v) => (v && v.trim() !== "" ? toEn(v.trim()) : null));

export const customerSchema = z.object({
  firstName: z.string().trim().min(2, "نام را وارد کنید").max(50),
  lastName: z.string().trim().min(2, "نام خانوادگی را وارد کنید").max(50),
  phone: phoneSchema,
  email: z.union([z.literal(""), z.string().trim().email("ایمیل معتبر نیست")]).optional(),
  nationalCode: z.string().trim().max(12).optional(),
  gender: z.enum(["FEMALE", "MALE", "OTHER"]).optional(),
  birthDate: jalaliDate,
  address: z.string().trim().max(500).optional(),
  notes: z.string().trim().max(3000).optional(),
  allergies: z.string().trim().max(1000).optional(),
  referralSource: z.string().trim().max(30).optional(),
  referralNote: z.string().trim().max(200).optional(),
});

export const treatmentSchema = z.object({
  customerId: z.string().min(1),
  serviceId: z.string().trim().optional(),
  packageId: z.string().trim().optional(),
  staffId: z.string().trim().optional(),
  // ارقام فارسی را هم می‌پذیریم؛ \d در جاوااسکریپت فقط لاتین را می‌گیرد
  performedAt: z
    .string()
    .trim()
    .transform(toEn)
    .refine((v) => /^\d{4}\/\d{1,2}\/\d{1,2}$/.test(v), "تاریخ را به شکل ۱۴۰۵/۰۶/۱۵ وارد کنید"),
  sessionNo: z
    .union([z.literal(""), z.string(), z.number()])
    .optional()
    .transform((v) => {
      if (v === "" || v === undefined || v === null) return null;
      const n = Number(toEn(String(v)));
      return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
    }),
  description: z.string().trim().max(2000).optional(),
  beforePhoto: z.string().trim().max(500).optional(),
  afterPhoto: z.string().trim().max(500).optional(),
});

export const walkInSchema = z.object({
  customerId: z.string().min(1, "مشتری را انتخاب کنید"),
  serviceId: z.string().min(1, "خدمت را انتخاب کنید"),
  staffId: z.string().trim().optional(),
  dateKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "تاریخ را انتخاب کنید"),
  time: z.string().regex(/^\d{2}:\d{2}$/, "ساعت را وارد کنید"),
  status: z.enum(["PENDING", "CONFIRMED", "DONE"]).optional(),
  adminNote: z.string().trim().max(1000).optional(),
  /**
   * منشی هشدارِ «این ساعت پر است» را دیده و باز هم می‌خواهد ثبت کند.
   *
   * گاهی عمدی است: یک دکتر، یک ساعت، چند نفر برای کاری که هم‌زمان
   * انجام می‌شود. پس تداخل را «ممنوع» نمی‌کنیم، فقط مطمئن می‌شویم
   * که آگاهانه است.
   */
  allowOverlap: z.coerce.boolean().optional(),
});

export const timeOffSchema = z.object({
  staffId: z.string().trim().optional(),
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "تاریخ شروع را انتخاب کنید"),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "تاریخ پایان را انتخاب کنید"),
  fromTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  toTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  reason: z.string().trim().max(200).optional(),
});

export const consentTemplateSchema = z.object({
  title: z.string().trim().min(3, "عنوان رضایت‌نامه را بنویسید").max(150),
  slug: z.string().trim().max(80).optional(),
  body: z.string().trim().min(30, "متن رضایت‌نامه خیلی کوتاه است").max(20000),
  order: z
    .union([z.literal(""), z.string(), z.number()])
    .optional()
    .transform((v) => {
      const n = Number(toEn(String(v ?? "")));
      return Number.isFinite(n) ? Math.round(n) : 0;
    }),
  isActive: z.boolean().optional(),
});

export const consentSignatureSchema = z.object({
  /// اجازه‌ی انتشار عکس — جدا از خود رضایت‌نامه و کاملاً اختیاری
  allowPhotoPublish: z.coerce.boolean().optional(),
  customerId: z.string().min(1),
  templateId: z.string().min(1, "رضایت‌نامه را انتخاب کنید"),
  fullName: z.string().trim().min(3, "نام و نام خانوادگی را کامل بنویسید").max(120),
  nationalCode: z
    .string()
    .trim()
    .transform(toEn)
    .refine((v) => v === "" || /^\d{10}$/.test(v), "کد ملی باید ۱۰ رقم باشد")
    .optional(),
  // تصویر امضا به شکل data URL؛ حدود ۲۰۰ کیلوبایت کافی است
  signatureData: z
    .string()
    .trim()
    .max(400_000, "امضا خیلی سنگین است")
    .refine((v) => v === "" || v.startsWith("data:image/png;base64,"), "امضا معتبر نیست")
    .optional(),
  agreed: z.literal(true, { message: "بدون تأیید متن، رضایت‌نامه ثبت نمی‌شود" }),
});

export const discountSchema = z.object({
  code: z
    .string()
    .trim()
    .transform((v) => toEn(v).toUpperCase().replaceAll(/\s+/g, ""))
    .refine((v) => /^[A-Z0-9_-]{3,24}$/.test(v), "کد باید ۳ تا ۲۴ حرف یا عدد انگلیسی باشد"),
  kind: z.enum(["PERCENT", "FIXED"]),
  value: z
    .union([z.string(), z.number()])
    .transform((v) => Math.round(Number(toEn(String(v))) || 0))
    .refine((v) => v > 0, "مقدار تخفیف را وارد کنید"),
  minAmount: optionalInt,
  maxDiscount: optionalInt,
  maxUses: z
    .union([z.literal(""), z.string(), z.number()])
    .optional()
    .transform((v) => {
      if (v === "" || v === undefined || v === null) return null;
      const n = Math.round(Number(toEn(String(v))));
      return Number.isFinite(n) && n > 0 ? n : null;
    }),
  startsAt: optionalJalaliDate,
  expiresAt: optionalJalaliDate,
  isActive: z.boolean().optional(),
  note: z.string().trim().max(300).optional(),
});

export const waitlistSchema = z.object({
  customerId: z.string().min(1, "مشتری را انتخاب کنید"),
  serviceId: z.string().min(1, "خدمت را انتخاب کنید"),
  fromDate: z
    .string()
    .trim()
    .transform(toEn)
    .refine((v) => /^\d{4}\/\d{1,2}\/\d{1,2}$/.test(v), "تاریخ شروع را به شکل ۱۴۰۵/۰۶/۱۵ وارد کنید"),
  toDate: z
    .string()
    .trim()
    .transform(toEn)
    .refine((v) => /^\d{4}\/\d{1,2}\/\d{1,2}$/.test(v), "تاریخ پایان را به شکل ۱۴۰۵/۰۶/۱۵ وارد کنید"),
  note: z.string().trim().max(300).optional(),
});

/** ثبت‌نام لیست انتظار از سمت مشتری — بدون انتخاب مشتری */
export const publicWaitlistSchema = z.object({
  serviceId: z.string().min(1, "خدمت را انتخاب کنید"),
  firstName: z.string().trim().min(2, "نام را وارد کنید").max(50),
  lastName: z.string().trim().min(2, "نام خانوادگی را وارد کنید").max(50),
  phone: phoneSchema,
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "تاریخ شروع را انتخاب کنید"),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "تاریخ پایان را انتخاب کنید"),
  note: z.string().trim().max(300).optional(),
});

export const feedbackSchema = z.object({
  token: z.string().trim().min(10),
  rating: z
    .union([z.string(), z.number()])
    .transform((v) => Math.round(Number(toEn(String(v)))))
    .refine((v) => v >= 1 && v <= 5, "امتیاز را از ۱ تا ۵ انتخاب کنید"),
  goodTags: z.array(z.string()).max(20).optional(),
  badTags: z.array(z.string()).max(20).optional(),
  comment: z.string().trim().max(2000).optional(),
  wouldRecommend: z.enum(["yes", "no", ""]).optional(),
  canPublish: z.boolean().optional(),
});

export const expenseSchema = z.object({
  categoryId: z.string().min(1, "دسته را انتخاب کنید"),
  staffId: z.string().trim().optional(),
  title: z.string().trim().min(2, "عنوان هزینه را بنویسید").max(150),
  amount: z
    .union([z.string(), z.number()])
    .transform((v) => Math.round(Number(toEn(String(v))) || 0))
    .refine((v) => v > 0, "مبلغ را وارد کنید"),
  spentAt: z
    .string()
    .trim()
    .transform(toEn)
    .refine((v) => /^\d{4}\/\d{1,2}\/\d{1,2}$/.test(v), "تاریخ را به شکل ۱۴۰۵/۰۶/۱۵ وارد کنید"),
  note: z.string().trim().max(500).optional(),
  /// پولش از کشوی نقد برداشته شده — در بستن صندوق کم می‌شود
  paidFromCash: z.coerce.boolean().optional(),
});

const quantityField = z
  .union([z.string(), z.number()])
  .transform((v) => Number(toEn(String(v)).replace("٫", ".")))
  .refine((v) => Number.isFinite(v) && v >= 0, "مقدار نامعتبر است");

export const inventoryItemSchema = z.object({
  name: z.string().trim().min(2, "نام قلم را بنویسید").max(120),
  unit: z.string().trim().min(1, "واحد را انتخاب کنید").max(20),
  minStock: quantityField.optional(),
  unitCost: optionalInt,
  supplier: z.string().trim().max(120).optional(),
  note: z.string().trim().max(500).optional(),
  isActive: z.boolean().optional(),
});

export const stockMovementSchema = z.object({
  itemId: z.string().min(1),
  kind: z.enum(["IN", "OUT", "ADJUST", "WASTE"]),
  quantity: quantityField.refine((v) => v > 0, "مقدار باید بیشتر از صفر باشد"),
  unitCost: optionalInt,
  note: z.string().trim().max(300).optional(),
});

export const serviceMaterialSchema = z.object({
  serviceId: z.string().min(1),
  itemId: z.string().min(1, "قلم انبار را انتخاب کنید"),
  quantity: quantityField.refine((v) => v > 0, "مقدار مصرف را وارد کنید"),
});

export const ticketSchema = z.object({
  subject: z.string().trim().min(3, "موضوع را بنویسید").max(150),
  category: z.string().trim().min(1),
  body: z.string().trim().min(5, "متن پیام را بنویسید").max(4000),
});

export const ticketReplySchema = z.object({
  ticketId: z.string().min(1),
  body: z.string().trim().min(1, "متن پاسخ را بنویسید").max(4000),
});

// ─── مسئولیت‌ها و کارهای پرسنل ─────────────────────────────────

export const dutySchema = z
  .object({
    title: z.string().trim().min(3, "عنوان کار را بنویسید").max(120),
    note: z.string().trim().max(500).optional(),
    assigneeId: z.string().min(1, "این مسئولیت را به چه کسی می‌دهید؟"),
    repeat: z.enum(["DAILY", "WEEKLY", "MONTHLY"]),
    // چک‌باکس‌های روز هفته؛ یک‌دانه هم به‌شکل رشته می‌آید
    weekdays: z
      .union([z.string(), z.array(z.string())])
      .optional()
      .transform((v) => {
        const list = v === undefined ? [] : Array.isArray(v) ? v : [v];
        return list.map((d) => Number(toEn(d))).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
      }),
    monthDay: optionalInt,
    timeHint: z.string().trim().max(60).optional(),
    isActive: z.coerce.boolean().optional(),
  })
  .refine((v) => v.repeat !== "WEEKLY" || v.weekdays.length > 0, {
    message: "حداقل یک روز هفته را انتخاب کنید",
    path: ["weekdays"],
  })
  .refine((v) => v.repeat !== "MONTHLY" || (!!v.monthDay && v.monthDay >= 1 && v.monthDay <= 31), {
    message: "روز ماه را بین ۱ تا ۳۱ وارد کنید",
    path: ["monthDay"],
  });

export const taskSchema = z.object({
  title: z.string().trim().min(3, "عنوان کار را بنویسید").max(120),
  note: z.string().trim().max(500).optional(),
  assigneeId: z.string().min(1, "این کار را به چه کسی می‌سپارید؟"),
  dueOn: jalaliDate,
});
