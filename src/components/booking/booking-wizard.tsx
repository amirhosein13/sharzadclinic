"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  ArrowLeft, ArrowRight, Calendar, Check, CircleCheck, Clock, Copy, CreditCard,
  Loader2, Sparkles, User,
  FileSignature,
} from "lucide-react";
import { toast } from "sonner";
import { createBooking } from "@/app/actions/booking";
import { JalaliCalendar } from "./jalali-calendar";
import { WaitlistPrompt } from "./waitlist-prompt";
import { Button, ButtonLink } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { REFERRAL_SOURCES } from "@/lib/referral-sources";
import { EVENTS } from "@/lib/events";
import { Badge } from "@/components/ui/badge";
import { cn, formatDuration, formatPriceRange, formatToman, toFa } from "@/lib/utils";

export type WizardService = {
  id: string;
  slug: string;
  title: string;
  image: string | null;
  priceFrom: number | null;
  priceTo: number | null;
  durationMinutes: number;
  categoryTitle: string;
  /** اگر بیشتر از صفر باشد، نوبت فقط پس از پرداخت این مبلغ قطعی می‌شود */
  depositAmount: number;
  /**
   * رضایت‌نامه‌هایی که این خدمت لازم دارد.
   *
   * تیکی که مشتری اینجا می‌زند به‌عنوان امضا ثبت می‌شود، با پرچم
   * signedOnline تا از امضای حضوری قابل تفکیک بماند.
   */
  consents?: { id: string; title: string; body: string }[];
};

/** اطلاعات واریز و راه‌های فرستادن فیش — همه از تنظیمات پنل می‌آیند */
export type PaymentInfo = {
  cardNumber: string;
  cardHolder: string;
  phone: string;
  whatsapp: string;
  telegram: string;
  bale: string;
};

export type WizardCustomer = {
  firstName: string;
  lastName: string;
  phone: string;
};

export type WizardStaff = {
  id: string;
  name: string;
  title: string;
  avatar: string | null;
  serviceIds: string[];
};

type Slot = { time: string; label: string; staffId: string; staffName: string };

const STEPS = ["خدمت", "متخصص", "زمان", "اطلاعات"] as const;

/** ثبت بی‌صدای یک مرحله‌ی رزرو — هیچ‌وقت جلوی کار کاربر را نمی‌گیرد */
function track(kind: string, slug?: string) {
  const payload = JSON.stringify({ kind, slug });
  try {
    if (navigator.sendBeacon) {
      navigator.sendBeacon("/api/track", new Blob([payload], { type: "application/json" }));
      return;
    }
  } catch {
    // می‌افتیم روی fetch
  }
  fetch("/api/track", {
    method: "POST",
    body: payload,
    headers: { "Content-Type": "application/json" },
    keepalive: true,
  }).catch(() => undefined);
}

export function BookingWizard({
  services,
  staff,
  initialServiceSlug,
  customer,
  referralEnabled = false,
  closedNote,
  closures = [],
  payment,
}: {
  services: WizardService[];
  staff: WizardStaff[];
  initialServiceSlug?: string;
  /** اگر مشتری وارد حساب شده باشد، مرحله‌ی اطلاعات تماس رد می‌شود */
  customer?: WizardCustomer | null;
  /** «کد معرف» فقط وقتی نشان داده می‌شود که در تنظیمات روشن باشد */
  referralEnabled?: boolean;
  /** «جمعه‌ها تعطیل است» — از روی ساعات کاری واقعی */
  closedNote?: string | null;
  /** تعطیلی‌های پیش‌رو، تا مشتری بداند چرا وقت خالی نیست */
  closures?: { message: string }[];
  /**
   * اطلاعات واریز بیعانه. وقتی درگاه پرداخت وصل نیست، این تنها راهی
   * است که مشتری می‌فهمد بعد از رزرو باید چه کند.
   */
  payment?: PaymentInfo | null;
}) {
  const initial = services.find((s) => s.slug === initialServiceSlug) ?? null;

  const [step, setStep] = useState(initial ? 1 : 0);
  const [service, setService] = useState<WizardService | null>(initial);
  const [staffId, setStaffId] = useState<string | null>(null);
  const [dateKey, setDateKey] = useState<string | null>(null);
  const [time, setTime] = useState<string | null>(null);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [done, setDone] = useState<{ code: string; summary: string; loggedIn: boolean } | null>(null);
  const [pending, startTransition] = useTransition();

  const eligibleStaff = service ? staff.filter((s) => s.serviceIds.includes(service.id)) : [];

  // «چند نفر اصلاً وارد صفحه‌ی رزرو شدند» — مبنای قیف رزرو
  const started = useRef(false);
  // فقط اولین انتخاب ساعت شمرده می‌شود، نه هر بار عوض‌کردنش
  const pickedTime = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    track(EVENTS.bookingStart);
  }, []);

  // با تغییر خدمت/متخصص/تاریخ، نوبت‌های خالی را دوباره می‌گیریم
  useEffect(() => {
    if (!service || !dateKey) {
      setSlots([]);
      return;
    }
    let cancelled = false;
    setLoadingSlots(true);
    setTime(null);

    const params = new URLSearchParams({ serviceId: service.id, date: dateKey });
    if (staffId) params.set("staffId", staffId);

    fetch(`/api/slots?${params}`)
      .then((r) => r.json())
      .then((data) => {
        if (!cancelled) setSlots(data.slots ?? []);
      })
      .catch(() => {
        if (!cancelled) setSlots([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingSlots(false);
      });

    return () => {
      cancelled = true;
    };
  }, [service, dateKey, staffId]);

  function submit(formData: FormData) {
    if (!service || !dateKey || !time) return;
    formData.set("serviceId", service.id);
    formData.set("dateKey", dateKey);
    formData.set("time", time);
    const chosen = slots.find((s) => s.time === time);
    if (chosen) formData.set("staffId", chosen.staffId);

    startTransition(async () => {
      const result = await createBooking(formData);
      if (result.ok) {
        if ("redirectTo" in result) {
          // نوبت رزرو شد و تا پایان مهلت پرداخت برای کسی دیگر باز نمی‌شود
          toast.success("در حال انتقال به درگاه پرداخت...");
          window.location.href = result.redirectTo;
          return;
        }
        setDone({ code: result.code, summary: result.summary, loggedIn: result.loggedIn });
        setErrors({});
        track(EVENTS.bookingDone, service?.slug);
      } else {
        setErrors(result.errors ?? {});
        if (result.message) toast.error(result.message);
      }
    });
  }

  if (done) {
    return (
      <SuccessCard code={done.code} summary={done.summary} loggedIn={done.loggedIn} payment={payment} />
    );
  }

  return (
    <div className="mx-auto max-w-4xl">
      <Stepper current={step} />

      <div className="mt-10 rounded-[2rem] border border-[color:var(--line)] bg-[color:var(--bg-elevated)] p-6 shadow-soft sm:p-9">
        {/* گام ۱ — انتخاب خدمت */}
        {step === 0 && (
          <StepShell title="کدام خدمت را می‌خواهید؟" hint="می‌توانید بعداً در کلینیک تغییرش دهید.">
            <div className="grid max-h-[28rem] gap-3 overflow-y-auto pl-1 sm:grid-cols-2">
              {services.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    setService(s);
                    setStaffId(null);
                    setDateKey(null);
                    setStep(1);
                    track(EVENTS.bookingService, s.slug);
                  }}
                  className={cn(
                    "flex items-center gap-4 rounded-3xl border p-4 text-right transition-all",
                    service?.id === s.id
                      ? "border-rose-500 bg-rose-50/60 dark:bg-rose-500/10"
                      : "border-[color:var(--line)] hover:border-rose-300 hover:bg-[color:var(--bg-sunken)]"
                  )}
                >
                  <span className="relative size-14 shrink-0 overflow-hidden rounded-2xl bg-[color:var(--bg-sunken)]">
                    {s.image && <Image src={s.image} alt="" fill sizes="56px" className="object-cover" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{s.title}</span>
                    <span className="mt-0.5 block text-xs text-[color:var(--fg-muted)]">
                      {formatDuration(s.durationMinutes)} • {formatPriceRange(s.priceFrom, s.priceTo)}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </StepShell>
        )}

        {/* گام ۲ — انتخاب متخصص */}
        {step === 1 && service && (
          <StepShell
            title="متخصص را انتخاب کنید"
            hint={
              eligibleStaff.length > 0
                ? "اگر ترجیحی ندارید، «فرقی نمی‌کند» را بزنید تا اولین وقت خالی به شما پیشنهاد شود."
                : undefined
            }
          >
            <div className="grid gap-3 sm:grid-cols-2">
              {eligibleStaff.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setStaffId(null);
                  setStep(2);
                }}
                className={cn(
                  "flex items-center gap-4 rounded-3xl border p-4 text-right transition-all",
                  staffId === null
                    ? "border-rose-500 bg-rose-50/60 dark:bg-rose-500/10"
                    : "border-[color:var(--line)] hover:border-rose-300"
                )}
              >
                <span className="grid size-14 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-rose-400 to-rose-600 text-white">
                  <Sparkles className="size-6" />
                </span>
                <span>
                  <span className="block text-sm font-semibold">فرقی نمی‌کند</span>
                  <span className="mt-0.5 block text-xs text-[color:var(--fg-muted)]">
                    زودترین وقت خالی
                  </span>
                </span>
              </button>
              )}

              {eligibleStaff.map((member) => (
                <button
                  key={member.id}
                  type="button"
                  onClick={() => {
                    setStaffId(member.id);
                    setStep(2);
                  }}
                  className={cn(
                    "flex items-center gap-4 rounded-3xl border p-4 text-right transition-all",
                    staffId === member.id
                      ? "border-rose-500 bg-rose-50/60 dark:bg-rose-500/10"
                      : "border-[color:var(--line)] hover:border-rose-300"
                  )}
                >
                  <span className="relative size-14 shrink-0 overflow-hidden rounded-2xl bg-[color:var(--bg-sunken)]">
                    {member.avatar && (
                      <Image src={member.avatar} alt="" fill sizes="56px" className="object-cover" />
                    )}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold">{member.name}</span>
                    <span className="mt-0.5 block truncate text-xs text-[color:var(--fg-muted)]">
                      {member.title}
                    </span>
                  </span>
                </button>
              ))}
            </div>

            {eligibleStaff.length === 0 && (
              <p className="rounded-2xl bg-amber-50 p-4 text-sm leading-7 text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
                برای «{service.title}» هنوز متخصصی در سامانه‌ی رزرو آنلاین ثبت نشده است،
                برای همین وقت خالی نشان داده نمی‌شود. لطفاً تلفنی هماهنگ کنید.
              </p>
            )}
          </StepShell>
        )}

        {/* گام ۳ — تاریخ و ساعت */}
        {step === 2 && service && (
          <StepShell title="چه روز و ساعتی؟" hint="ابتدا روز را انتخاب کنید تا ساعت‌های خالی نمایش داده شود.">
            <div className="grid gap-6 lg:grid-cols-2">
              {closures.length > 0 && (
                <div className="mb-5 rounded-2xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-400/30 dark:bg-amber-500/10">
                  <p className="text-sm font-bold text-amber-900 dark:text-amber-200">
                    تعطیلی کلینیک
                  </p>
                  <ul className="mt-2 space-y-1">
                    {closures.map((c) => (
                      <li key={c.message} className="text-xs leading-6 text-amber-900 dark:text-amber-200">
                        {c.message}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-2 text-xs leading-6 text-[color:var(--fg-muted)]">
                    در این روزها وقت خالی نشان داده نمی‌شود؛ لطفاً روز دیگری انتخاب کنید.
                  </p>
                </div>
              )}

              <JalaliCalendar value={dateKey} onChange={setDateKey} closedNote={closedNote} />

              <div className="rounded-4xl border border-[color:var(--line)] p-5 sm:p-6">
                <h3 className="mb-4 flex items-center gap-2 text-sm font-bold">
                  <Clock className="size-4 text-rose-500" />
                  ساعت‌های خالی
                </h3>

                {!dateKey && (
                  <EmptyHint icon={Calendar} text="ابتدا یک روز را از تقویم انتخاب کنید." />
                )}

                {dateKey && loadingSlots && (
                  <div className="grid grid-cols-3 gap-2">
                    {Array.from({ length: 9 }).map((_, i) => (
                      <div key={i} className="skeleton h-11 rounded-2xl" />
                    ))}
                  </div>
                )}

                {dateKey && !loadingSlots && slots.length === 0 && eligibleStaff.length === 0 && (
                  <EmptyHint
                    icon={Clock}
                    text={`برای «${service.title}» هنوز متخصصی در رزرو آنلاین ثبت نشده. لطفاً تلفنی هماهنگ کنید.`}
                  />
                )}

                {dateKey && !loadingSlots && slots.length === 0 && eligibleStaff.length > 0 && (
                  <>
                    <EmptyHint icon={Clock} text="متأسفانه این روز وقت خالی ندارد. روز دیگری را امتحان کنید." />
                    <WaitlistPrompt
                      serviceId={service.id}
                      serviceTitle={service.title}
                      dateKey={dateKey}
                      customer={customer}
                    />
                  </>
                )}

                {dateKey && !loadingSlots && slots.length > 0 && (
                  <>
                    <div className="grid max-h-72 grid-cols-3 gap-2 overflow-y-auto pl-1">
                      {slots.map((slot) => (
                        <button
                          key={slot.time}
                          type="button"
                          onClick={() => {
                            setTime(slot.time);
                            if (!pickedTime.current) {
                              pickedTime.current = true;
                              track(EVENTS.bookingTime, service?.slug);
                            }
                          }}
                          className={cn(
                            "h-11 rounded-2xl border text-sm font-medium tabular-nums transition-all",
                            time === slot.time
                              ? "border-rose-500 bg-rose-500 text-white"
                              : "border-[color:var(--line)] hover:border-rose-300 hover:text-rose-600"
                          )}
                        >
                          {slot.label}
                        </button>
                      ))}
                    </div>
                    {time && (
                      <p className="mt-4 rounded-2xl bg-[color:var(--bg-sunken)] p-3 text-center text-xs text-[color:var(--fg-muted)]">
                        متخصص: {slots.find((s) => s.time === time)?.staffName}
                      </p>
                    )}
                  </>
                )}
              </div>
            </div>
          </StepShell>
        )}

        {/* گام ۴ — اطلاعات تماس */}
        {step === 3 && service && dateKey && time && (
          <StepShell
            title={customer ? "تأیید نهایی" : "اطلاعات تماس شما"}
            hint={
              customer
                ? "اطلاعات شما از حسابتان خوانده شد. فقط تأیید کنید."
                : "برای تأیید نهایی با همین شماره تماس می‌گیریم."
            }
          >
            <Summary
              service={service}
              time={time}
              staffName={slots.find((s) => s.time === time)?.staffName}
            />

            <form action={submit} className="mt-7 space-y-5">
              {customer ? (
                <div className="flex items-center gap-4 rounded-3xl border border-[color:var(--line)] bg-[color:var(--bg-sunken)] p-5">
                  <span className="grid size-11 shrink-0 place-items-center rounded-full bg-gradient-to-br from-rose-200 to-cream-200 font-bold text-plum-600 dark:from-rose-500/25 dark:to-plum-700 dark:text-rose-100">
                    {customer.firstName.charAt(0)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">
                      {customer.firstName} {customer.lastName}
                    </p>
                    <p className="mt-0.5 text-xs text-[color:var(--fg-muted)]" dir="ltr">
                      <span className="block text-right">{toFa(customer.phone)}</span>
                    </p>
                  </div>
                  <Link
                    href="/account"
                    className="shrink-0 text-xs text-rose-600 hover:underline dark:text-rose-300"
                  >
                    ویرایش
                  </Link>
                </div>
              ) : (
                <>
                  <div className="grid gap-5 sm:grid-cols-2">
                    <Field label="نام" required error={errors.firstName}>
                      <Input name="firstName" placeholder="مریم" autoComplete="given-name" />
                    </Field>
                    <Field label="نام خانوادگی" required error={errors.lastName}>
                      <Input name="lastName" placeholder="رضایی" autoComplete="family-name" />
                    </Field>
                  </div>

                  <Field
                    label="شماره موبایل"
                    required
                    error={errors.phone}
                    hint="کد پیگیری به همین شماره پیامک می‌شود"
                  >
                    <Input
                      name="phone"
                      placeholder="۰۹۱۲۳۴۵۶۷۸۹"
                      inputMode="tel"
                      autoComplete="tel"
                      dir="ltr"
                      className="text-right"
                    />
                  </Field>

                  {referralEnabled && (
                    <Field
                      label="کد معرف"
                      hint="اگر دوستی شما را معرفی کرده، کدش را این‌جا بزنید تا هر دو هدیه بگیرید"
                    >
                      <Input
                        name="referralCode"
                        placeholder="مثلاً SH4K7M2"
                        dir="ltr"
                        className="text-right uppercase"
                      />
                    </Field>
                  )}

                  {/* فقط از مراجع تازه پرسیده می‌شود و اختیاری است */}
                  <Field label="از کجا با ما آشنا شدید؟" hint="اختیاری — کمک می‌کند بهتر خدمت کنیم">
                    <Select name="referralSource" defaultValue="">
                      <option value="">ترجیح می‌دهم نگویم</option>
                      {REFERRAL_SOURCES.map((src) => (
                        <option key={src.key} value={src.key}>
                          {src.label}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </>
              )}

              <Field label="توضیحات" error={errors.note} hint="اختیاری — هر نکته‌ای که لازم است بدانیم">
                <Textarea name="note" rows={3} placeholder="مثلاً سابقه‌ی حساسیت، دارو یا سؤال خاص..." />
              </Field>

              {service.depositAmount > 0 && (
                <div className="rounded-3xl border border-gold-500/30 bg-gold-500/8 p-5">
                  <p className="flex items-center gap-2 text-sm font-semibold">
                    <CreditCard className="size-4 text-gold-600" />
                    برای قطعی‌شدن این نوبت، مبلغ {formatToman(service.depositAmount)} بیعانه پرداخت می‌شود
                  </p>
                  <p className="mt-2 text-xs leading-6 text-[color:var(--fg-muted)]">
                    پس از تأیید، به درگاه بانکی منتقل می‌شوید. این ساعت تا ۱۵ دقیقه برای شما
                    نگه داشته می‌شود و در این مدت کسی دیگر نمی‌تواند آن را رزرو کند.
                    مبلغ بیعانه از هزینه‌ی نهایی کسر می‌شود.
                  </p>
                </div>
              )}

              {(service.consents?.length ?? 0) > 0 && (
                <div className="rounded-3xl border border-[color:var(--line)] bg-[color:var(--bg-sunken)] p-5">
                  <p className="flex items-center gap-2 text-sm font-semibold">
                    <FileSignature className="size-4 text-rose-500" />
                    رضایت‌نامه‌ی این خدمت
                  </p>
                  {service.consents!.map((c) => (
                    <details key={c.id} className="mt-3 rounded-2xl bg-[color:var(--bg-elevated)] p-4">
                      <summary className="cursor-pointer text-sm font-medium">{c.title}</summary>
                      <p className="mt-3 whitespace-pre-line text-xs leading-7 text-[color:var(--fg-muted)]">
                        {c.body}
                      </p>
                    </details>
                  ))}
                  <label className="mt-4 flex cursor-pointer items-start gap-2.5 text-xs leading-6">
                    <input
                      type="checkbox"
                      name="consentAccepted"
                      value="1"
                      required
                      className="mt-0.5 size-4 shrink-0 accent-rose-500"
                    />
                    <span>
                      <b>رضایت‌نامه را خواندم و تأیید می‌کنم.</b> این تأیید به‌عنوان امضای
                      من ثبت می‌شود.
                    </span>
                  </label>
                </div>
              )}

              <Button type="submit" size="lg" disabled={pending} className="w-full">
                {pending ? (
                  <Loader2 className="size-5 animate-spin" />
                ) : service.depositAmount > 0 ? (
                  <CreditCard className="size-5" />
                ) : (
                  <Check className="size-5" />
                )}
                {pending
                  ? "در حال ثبت..."
                  : service.depositAmount > 0
                    ? "پرداخت بیعانه و قطعی‌کردن نوبت"
                    : "ثبت نهایی نوبت"}
              </Button>

              <p className="text-center text-xs leading-6 text-[color:var(--fg-muted)]">
                {service.depositAmount > 0
                  ? "در صورت انصراف تا ۲۴ ساعت قبل، بیعانه بازگردانده می‌شود."
                  : "با ثبت نوبت، با تماس همکاران ما برای تأیید موافقت می‌کنید."}
                <br />
                لغو یا جابه‌جایی تا ۶ ساعت قبل امکان‌پذیر است.
              </p>
            </form>
          </StepShell>
        )}

        {/* ناوبری */}
        <div className="mt-9 flex items-center justify-between border-t border-[color:var(--line)] pt-6">
          <Button
            type="button"
            variant="ghost"
            onClick={() => setStep((s) => Math.max(0, s - 1))}
            disabled={step === 0}
          >
            <ArrowRight className="size-4" />
            مرحله قبل
          </Button>

          {step < 3 && (
            <Button
              type="button"
              onClick={() => setStep((s) => s + 1)}
              disabled={
                (step === 0 && !service) ||
                (step === 1 && eligibleStaff.length === 0) ||
                (step === 2 && (!dateKey || !time))
              }
            >
              مرحله بعد
              <ArrowLeft className="size-4" />
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function Stepper({ current }: { current: number }) {
  return (
    <ol className="flex items-center justify-between gap-1 sm:gap-2">
      {STEPS.map((label, i) => {
        const state = i < current ? "done" : i === current ? "active" : "todo";
        return (
          <li key={label} className="flex flex-1 items-center gap-1 sm:gap-2">
            <div className="flex flex-col items-center gap-2">
              <span
                className={cn(
                  "grid size-9 shrink-0 place-items-center rounded-full text-xs font-bold transition-all sm:size-11 sm:text-sm",
                  state === "done" && "bg-rose-500 text-white",
                  state === "active" &&
                    "bg-rose-500 text-white shadow-[0_0_0_5px_rgba(183,110,121,0.18)]",
                  state === "todo" && "border border-[color:var(--line)] text-[color:var(--fg-muted)]"
                )}
              >
                {state === "done" ? <Check className="size-4" /> : toFa(i + 1)}
              </span>
              <span
                className={cn(
                  "text-[11px] font-medium sm:text-xs",
                  state === "todo" ? "text-[color:var(--fg-muted)]" : "text-[color:var(--fg)]"
                )}
              >
                {label}
              </span>
            </div>
            {i < STEPS.length - 1 && (
              <span
                className={cn(
                  "mb-6 h-0.5 flex-1 rounded-full transition-colors",
                  i < current ? "bg-rose-500" : "bg-[color:var(--line)]"
                )}
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}

function StepShell({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <h2 className="text-xl font-bold sm:text-2xl">{title}</h2>
      {hint && <p className="mt-2 text-sm leading-7 text-[color:var(--fg-muted)]">{hint}</p>}
      <div className="mt-7">{children}</div>
    </div>
  );
}

function EmptyHint({
  icon: Icon,
  text,
}: {
  icon: React.ComponentType<{ className?: string }>;
  text: string;
}) {
  return (
    <div className="rounded-3xl border border-dashed border-[color:var(--line)] p-8 text-center">
      <Icon className="mx-auto size-8 text-rose-300" />
      <p className="mt-3 text-sm leading-7 text-[color:var(--fg-muted)]">{text}</p>
    </div>
  );
}

function Summary({
  service,
  time,
  staffName,
}: {
  service: WizardService;
  time: string;
  staffName?: string;
}) {
  return (
    <div className="grid gap-3 rounded-3xl bg-[color:var(--bg-sunken)] p-5 sm:grid-cols-3">
      <SummaryRow icon={Sparkles} label="خدمت" value={service.title} />
      <SummaryRow icon={Clock} label="ساعت" value={toFa(time)} />
      <SummaryRow icon={User} label="متخصص" value={staffName ?? "تعیین‌نشده"} />
    </div>
  );
}

function SummaryRow({
  icon: Icon,
  label,
  value,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-center gap-3">
      <Icon className="size-4 shrink-0 text-rose-500" />
      <div className="min-w-0">
        <p className="text-[11px] text-[color:var(--fg-muted)]">{label}</p>
        <p className="truncate text-sm font-semibold">{value}</p>
      </div>
    </div>
  );
}

function SuccessCard({
  code,
  summary,
  loggedIn,
  payment,
}: {
  code: string;
  summary: string;
  loggedIn: boolean;
  payment?: PaymentInfo | null;
}) {
  const needsTransfer = !!payment?.cardNumber;
  // متن آماده برای واتساپ؛ تلگرام و بله لینکِ متنِ از پیش‌نوشته ندارند
  const receiptText = encodeURIComponent(`سلام، فیش بیعانه‌ی نوبت با کد ${code} را می‌فرستم.`);
  return (
    <div className="mx-auto max-w-xl rounded-[2rem] border border-[color:var(--line)] bg-[color:var(--bg-elevated)] p-10 text-center shadow-lift">
      <div className="mx-auto grid size-20 place-items-center rounded-full bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-300">
        <CircleCheck className="size-11" />
      </div>

      <h2 className="mt-7 text-2xl font-extrabold">
        {needsTransfer ? "وقت شما نگه داشته شد" : "نوبت شما ثبت شد 🎉"}
      </h2>
      <p className="mt-3 text-sm leading-8 text-[color:var(--fg-muted)]">
        {summary}
        <br />
        {needsTransfer
          ? "این وقت هنوز قطعی نیست. بعد از واریز بیعانه و تأیید ما، پیامک تأیید برایتان می‌آید."
          : "همکاران ما به‌زودی برای تأیید نهایی با شما تماس می‌گیرند."}
      </p>

      <div className="mt-8 rounded-3xl border border-dashed border-rose-300 bg-rose-50/50 p-6 dark:border-rose-300/25 dark:bg-rose-500/5">
        <p className="text-xs text-[color:var(--fg-muted)]">کد پیگیری شما</p>
        <p className="mt-2 select-all text-2xl font-extrabold tracking-widest text-rose-600 dark:text-rose-300">
          {code}
        </p>
        <button
          type="button"
          onClick={() => {
            navigator.clipboard?.writeText(code).then(
              () => toast.success("کد پیگیری کپی شد"),
              () => toast.error("کپی نشد — دستی یادداشت کنید")
            );
          }}
          className="mx-auto mt-4 flex items-center gap-1.5 text-xs font-medium text-rose-600 hover:underline dark:text-rose-300"
        >
          <Copy className="size-3.5" />
          کپی کد
        </button>
      </div>

      <Badge tone="amber" className="mt-6">
        این کد را یادداشت کنید — برای پیگیری لازم است
      </Badge>

      {needsTransfer && (
        <div className="mt-8 rounded-3xl border border-amber-300/70 bg-amber-50/60 p-6 text-right dark:border-amber-400/25 dark:bg-amber-500/5">
          <p className="text-sm font-bold">برای قطعی‌شدن نوبت</p>
          <ol className="mt-3 space-y-2.5 text-sm leading-7 text-[color:var(--fg-muted)]">
            <li>۱. مبلغ بیعانه را به کارت زیر واریز کنید.</li>
            <li>۲. تصویر رسید را همراه کد پیگیری برای ما بفرستید.</li>
            <li>۳. بعد از تأیید، پیامک «نوبت شما تأیید شد» برایتان می‌آید.</li>
          </ol>

          <div className="mt-4 rounded-2xl bg-[color:var(--bg-elevated)] p-4">
            <p className="select-all text-lg font-extrabold tracking-widest" dir="ltr">
              {payment!.cardNumber}
            </p>
            {payment!.cardHolder && (
              <p className="mt-1 text-xs text-[color:var(--fg-muted)]">
                به نام {payment!.cardHolder}
              </p>
            )}
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(payment!.cardNumber).then(
                  () => toast.success("شماره کارت کپی شد"),
                  () => toast.error("کپی نشد — دستی یادداشت کنید"),
                );
              }}
              className="mx-auto mt-3 flex items-center gap-1.5 text-xs font-medium text-rose-600 hover:underline dark:text-rose-300"
            >
              <Copy className="size-3.5" />
              کپی شماره کارت
            </button>
          </div>

          <p className="mt-5 text-xs font-medium">فیش را از یکی از این راه‌ها بفرستید:</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-3">
            {payment!.whatsapp && (
              <a
                href={`https://wa.me/${payment!.whatsapp}?text=${receiptText}`}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-2xl bg-emerald-500 px-4 py-3 text-sm font-medium text-white transition-colors hover:bg-emerald-600"
              >
                واتساپ
              </a>
            )}
            {payment!.telegram && (
              <a
                href={`https://t.me/${payment!.telegram}`}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-2xl bg-sky-500 px-4 py-3 text-sm font-medium text-white transition-colors hover:bg-sky-600"
              >
                تلگرام
              </a>
            )}
            {payment!.bale && (
              <a
                href={`https://ble.ir/${payment!.bale}`}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-2xl bg-violet-500 px-4 py-3 text-sm font-medium text-white transition-colors hover:bg-violet-600"
              >
                بله
              </a>
            )}
          </div>

          {payment!.phone && (
            <a
              href={`tel:${payment!.phone}`}
              dir="ltr"
              className="mt-2 block rounded-2xl border border-[color:var(--line)] px-4 py-3 text-center text-sm font-medium transition-colors hover:bg-[color:var(--bg-sunken)]"
            >
              {payment!.phone}
            </a>
          )}

          <p className="mt-3 text-[11px] leading-6 text-[color:var(--fg-subtle)]">
            کد پیگیری <b>{code}</b> را همراه فیش بفرستید تا سریع‌تر پیدایش کنیم.
          </p>
        </div>
      )}

      {loggedIn && (
        <p className="mt-6 rounded-2xl bg-[color:var(--bg-sunken)] p-4 text-xs leading-7 text-[color:var(--fg-muted)]">
          حساب کاربری شما با همین شماره ساخته شد. از این به بعد می‌توانید همه‌ی نوبت‌ها و
          سوابقتان را در «حساب من» ببینید.
        </p>
      )}

      <div className="mt-9 flex flex-col gap-3 sm:flex-row">
        <ButtonLink href={loggedIn ? "/account" : "/track"} variant="outline" className="flex-1">
          {loggedIn ? "حساب من" : "پیگیری نوبت"}
        </ButtonLink>
        <ButtonLink href="/" className="flex-1">
          بازگشت به صفحه‌ی اصلی
        </ButtonLink>
      </div>

      <p className="mt-6 text-xs text-[color:var(--fg-muted)]">
        نیاز به تغییر دارید؟{" "}
        <Link href="/contact" className="text-rose-600 hover:underline dark:text-rose-300">
          با ما تماس بگیرید
        </Link>
      </p>
    </div>
  );
}
