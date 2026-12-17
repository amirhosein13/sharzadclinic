import "server-only";
import { prisma } from "./prisma";
import { formatTime } from "./date";
import { toFa } from "./utils";

/**
 * نوبت‌هایی که با این بازه برای همین پرسنل تداخل دارند.
 *
 * عمداً جدا از اکشن نوشته شده: اکشن بدون نشستِ کاربر اجرا نمی‌شود و
 * تست‌پذیر نیست، در حالی که خودِ این منطق هسته‌ی تصمیم است.
 *
 * نوبتی که هنوز «نگه‌داشته» است و مهلتش نگذشته هم حساب می‌شود —
 * وگرنه دو نفر می‌توانند هم‌زمان یک ساعت را بگیرند.
 */
export async function clashingAppointments(options: {
  staffId: string;
  startsAt: Date;
  endsAt: Date;
  /** نوبتی که خودش در حال ویرایش است و نباید با خودش تداخل بدهد */
  excludeId?: string;
}) {
  return prisma.appointment.findMany({
    where: {
      staffId: options.staffId,
      status: { in: ["PENDING", "CONFIRMED"] },
      startsAt: { lt: options.endsAt },
      endsAt: { gt: options.startsAt },
      OR: [{ holdExpiresAt: null }, { holdExpiresAt: { gt: new Date() } }],
      ...(options.excludeId ? { NOT: { id: options.excludeId } } : {}),
    },
    include: { customer: { select: { firstName: true, lastName: true } } },
    orderBy: { startsAt: "asc" },
  });
}

/** متن هشدار: چه کسانی و چه ساعتی، تا منشی آگاهانه تصمیم بگیرد */
export function clashMessage(
  clashes: { startsAt: Date; customer: { firstName: string; lastName: string } }[],
): string {
  const names = clashes
    .map((c) => `${c.customer.firstName} ${c.customer.lastName} (${formatTime(c.startsAt)})`)
    .join("، ");
  return `در این ساعت ${toFa(clashes.length)} نوبت دیگر ثبت شده: ${names}.\n\nباز هم ثبت شود؟`;
}
