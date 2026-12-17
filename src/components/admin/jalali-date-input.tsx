"use client";

import { useEffect, useRef, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { WEEKDAYS_SHORT_FA, jalaliMonthGrid, parseJalaliInput, toJalaliInput, ymdKey } from "@/lib/date";
import { cn, toFa } from "@/lib/utils";

/**
 * انتخاب تاریخ شمسی.
 *
 * تقویم فقط با دکمه‌ی کنارش باز می‌شود، نه با فوکوسِ ورودی. اولش با
 * فوکوس باز می‌شد و نتیجه این بود که کاربر تاریخ را تایپ می‌کرد،
 * تقویم باز می‌ماند و روی دکمه‌ی ثبتِ فرم می‌افتاد — یعنی دیگر
 * نمی‌شد فرم را فرستاد.
 *
 * چرا ساخته شد: چند فرم پنل از <input type="date"> استفاده می‌کردند،
 * یعنی تقویم *میلادیِ* مرورگر. منشی تاریخ را شمسی می‌داند و باید
 * هر بار در ذهنش تبدیل می‌کرد — جایی که اشتباه‌کردن آسان است و
 * نتیجه‌اش نوبتِ یک روز جابه‌جا.
 *
 * دو مقدار نگه داشته می‌شود:
 *   - آنچه کاربر می‌بیند و می‌تواند تایپ کند: «۱۴۰۵/۰۹/۲۶»
 *   - آنچه با فرم ارسال می‌شود: «2026-12-17» (همان قالبی که
 *     سرور از قبل انتظار دارد، پس هیچ اکشنی لازم نیست عوض شود)
 */
export function JalaliDateInput({
  name,
  defaultValue,
  required = false,
  id,
}: {
  name: string;
  /** تاریخ میلادی به شکل YYYY-MM-DD، همان چیزی که سرور می‌خواهد */
  defaultValue?: string;
  required?: boolean;
  id?: string;
}) {
  const initial = defaultValue ? new Date(`${defaultValue}T12:00:00`) : null;
  const valid = initial && !Number.isNaN(initial.getTime()) ? initial : null;

  const [text, setText] = useState(valid ? toJalaliInput(valid) : "");
  const [open, setOpen] = useState(false);
  const [offset, setOffset] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);

  // تاریخی که واقعاً ارسال می‌شود؛ اگر متن ناقص باشد خالی می‌ماند
  const parsed = text.trim() ? parseJalaliInput(text) : null;
  const submitted = parsed ? ymdKey(parsed) : "";

  // تقویم باید همان ماهی را نشان دهد که کاربر نوشته، نه همیشه ماه جاری
  const grid = jalaliMonthGrid(offset, parsed ?? new Date());

  useEffect(() => {
    if (!open) return;
    function onDown(event: MouseEvent) {
      if (!boxRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  function pick(date: Date) {
    setText(toJalaliInput(date));
    setOffset(0);
    setOpen(false);
  }

  return (
    <div className="relative" ref={boxRef}>
      {/* مقدار واقعی برای سرور — قالبش دست‌نخورده می‌ماند */}
      <input type="hidden" name={name} value={submitted} />

      <div className="flex items-center gap-2">
        <input
          id={id}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setOpen(false);
          }}
          placeholder="۱۴۰۵/۰۹/۲۶"
          dir="ltr"
          inputMode="numeric"
          autoComplete="off"
          aria-invalid={required && !submitted ? true : undefined}
          className="h-12 w-full rounded-2xl border border-[color:var(--line)] bg-[color:var(--bg)] px-4 text-right text-sm outline-none transition-colors focus:border-rose-400"
        />
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-label="انتخاب از تقویم"
          className="grid size-12 shrink-0 place-items-center rounded-2xl border border-[color:var(--line)] transition-colors hover:bg-[color:var(--bg-sunken)]"
        >
          <CalendarDays className="size-4" />
        </button>
      </div>

      {/* تایپِ نصفه نباید بی‌صدا بماند: اگر متنی هست ولی تاریخ درنیامد،
          فرم خالی ارسال می‌شود و کاربر دلیلش را نمی‌فهمد */}
      {text.trim() && !parsed && (
        <p className="mt-1.5 text-xs text-red-600 dark:text-red-300">
          تاریخ را مثل ۱۴۰۵/۰۹/۲۶ بنویسید یا از تقویم انتخاب کنید.
        </p>
      )}

      {open && (
        <div className="absolute z-30 mt-2 w-[19rem] rounded-2xl border border-[color:var(--line)] bg-[color:var(--bg-elevated)] p-3 shadow-lift">
          <div className="mb-2 flex items-center justify-between">
            <button
              type="button"
              onClick={() => setOffset((v) => v - 1)}
              aria-label="ماه قبل"
              className="grid size-8 place-items-center rounded-lg transition-colors hover:bg-[color:var(--bg-sunken)]"
            >
              <ChevronRight className="size-4" />
            </button>
            <span className="text-sm font-bold">{grid.monthLabel}</span>
            <button
              type="button"
              onClick={() => setOffset((v) => v + 1)}
              aria-label="ماه بعد"
              className="grid size-8 place-items-center rounded-lg transition-colors hover:bg-[color:var(--bg-sunken)]"
            >
              <ChevronLeft className="size-4" />
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center text-[11px] text-[color:var(--fg-muted)]">
            {WEEKDAYS_SHORT_FA.map((d) => (
              <span key={d} className="py-1">
                {d}
              </span>
            ))}
          </div>

          <div className="mt-1 grid grid-cols-7 gap-1">
            {grid.cells.map((cell) => {
              const selected = !!parsed && cell.key === ymdKey(parsed);
              return (
                <button
                  key={cell.key}
                  type="button"
                  onClick={() => pick(cell.date)}
                  className={cn(
                    "h-9 rounded-lg text-sm transition-colors",
                    !cell.inCurrentMonth && "text-[color:var(--fg-subtle)]",
                    selected
                      ? "bg-rose-500 font-bold text-white"
                      : cell.isToday
                        ? "border border-rose-300 font-medium"
                        : "hover:bg-[color:var(--bg-sunken)]",
                  )}
                >
                  {toFa(cell.jDay)}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => pick(new Date())}
            className="mt-2 w-full rounded-xl bg-[color:var(--bg-sunken)] py-2 text-xs font-medium transition-colors hover:bg-[color:var(--line)]"
          >
            امروز
          </button>
        </div>
      )}
    </div>
  );
}
