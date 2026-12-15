/**
 * ───────────────────────────────────────────────────────────────
 *  تست اتصال به سرویس پیامک
 * ───────────────────────────────────────────────────────────────
 *
 *  اجرا:
 *    npm run sms:test                       فقط تنظیمات را نشان می‌دهد
 *    npm run sms:test -- --to=09123456789   یک پیامک واقعی می‌فرستد
 *    npm run sms:test -- --to=... --otp     کد ورود را هم تست می‌کند
 *    npm run sms:test -- --status=2480262047   وضعیت تحویل یک پیام
 *
 *  بدون --to هیچ پیامکی ارسال نمی‌شود؛ فقط می‌گوید چه چیزی تنظیم شده
 *  و چه چیزی جا افتاده. با --to واقعاً پیام می‌رود و هزینه دارد.
 *
 *  چرا لازم است: خطای سرویس پیامک در جریان عادی سایت جایی دیده نمی‌شود
 *  و فقط «کد نرسید» به گوش می‌رسد. این اسکریپت پاسخ خودِ سرویس را
 *  عیناً چاپ می‌کند، پس می‌فهمی مشکل رمز است یا خط فرستنده یا الگو.
 */
// باید اولین import باشد: متغیرهای .env را قبل از هر چیز دیگری بار می‌کند
import { envLoad } from "./load-env";
import "../src/lib/timezone";
import {
  getSmsDriver,
  meliAccountInfo,
  meliDeliveryStatus,
  smsIrAccountInfo,
  smsIrMessageStatus,
  smsRecipient,
  withSuffix,
} from "../src/lib/notifications/sms";

const args = process.argv.slice(2);
const to = args.find((a) => a.startsWith("--to="))?.split("=")[1] ?? "";
const withOtp = args.includes("--otp");
/** متن دلخواه — برای جدا کردن «مشکل متن» از «مشکل گیرنده یا خط» */
const customText = args.find((a) => a.startsWith("--text="))?.slice("--text=".length) ?? "";
/** همه‌ی حالت‌های ممکنِ درخواست را امتحان می‌کند و پاسخ خام را چاپ می‌کند */
const probe = args.includes("--probe");
/**
 * کد پیام‌هایی که در پنل ثبت شده‌اند — وضعیت واقعی تحویلشان را می‌پرسد.
 * این تنها راهِ تفکیک «پذیرفته شد» از «رسید» است.
 */
const statusIds = (args.find((a) => a.startsWith("--status=")) ?? "")
  .slice("--status=".length)
  .split(",")
  .map((v) => v.trim())
  .filter(Boolean);

/** رمز و کلید هیچ‌وقت کامل چاپ نمی‌شوند — این خروجی ممکن است جایی کپی شود */
function mask(value: string | undefined) {
  if (!value) return "❌ خالی";
  if (value.length <= 8) return `✅ تنظیم شده (${value.length} کاراکتر)`;
  return `✅ ${value.slice(0, 4)}…${value.slice(-4)}`;
}

function show(label: string, value: string | undefined, secret = false) {
  const shown = secret ? mask(value) : value ? `✅ ${value}` : "❌ خالی";
  console.log(`  ${label.padEnd(28)} ${shown}`);
}

/**
 * کاوش: وقتی سرویس «نه» می‌گوید و نمی‌دانیم چرا، حدس‌زدن یکی‌یکی گران
 * است — هر حدس یک رفت‌وبرگشت با کاربر. این تابع همه‌ی حالت‌های محتملِ
 * قالب درخواست را یک‌جا امتحان می‌کند و *پاسخ خام* سرویس را چاپ
 * می‌کند، نه تفسیر ما را.
 *
 * ⚠️ هر حالتِ موفق یک پیامک واقعی می‌فرستد و هزینه دارد.
 */
async function probeVariants(recipient: string, body: string) {
  const username = process.env.MELIPAYAMAK_USERNAME ?? "";
  const password = process.env.MELIPAYAMAK_PASSWORD ?? "";
  const sender = process.env.MELIPAYAMAK_SENDER ?? "";

  // شماره بدون صفر اول — نمونه‌های رسمی خودشان این‌طور نشان می‌دهند
  const noZero = recipient.replace(/^0/, "");

  const variants: { label: string; params: Record<string, string> }[] = [
    { label: "همان چیزی که الان می‌فرستیم (09…)", params: { to: recipient, from: sender, text: body, isflash: "false" } },
    { label: "گیرنده بدون صفر اول (9…)", params: { to: noZero, from: sender, text: body, isflash: "false" } },
    { label: "گیرنده با کد کشور (98…)", params: { to: `98${noZero}`, from: sender, text: body, isflash: "false" } },
    { label: "بدون پارامتر isflash", params: { to: recipient, from: sender, text: body } },
    { label: "متن انگلیسی ساده", params: { to: recipient, from: sender, text: "test", isflash: "false" } },
  ];

  console.log("\n🔬 کاوش قالب درخواست — پاسخ خامِ ملی پیامک\n");
  for (const v of variants) {
    const form = new URLSearchParams({ username, password, ...v.params });
    let raw: string;
    try {
      const res = await fetch("https://rest.payamak-panel.com/api/SendSMS/SendSMS", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: form.toString(),
        cache: "no-store",
      });
      raw = `HTTP ${res.status} — ${(await res.text()).slice(0, 200)}`;
    } catch (error) {
      raw = `ارتباط برقرار نشد: ${error instanceof Error ? error.message : "خطای ناشناخته"}`;
    }
    const ok = /"Value"\s*:\s*"?\d{6,}/.test(raw);
    console.log(`  ${ok ? "✅" : "❌"} ${v.label}`);
    console.log(`     to=${v.params.to}  →  ${raw}`);
  }
  console.log(
    "\n   اگر همه ❌ شدند، قالب درخواست مشکل ندارد و مسئله در تنظیمات\n" +
      "   حساب یا خط است — باید از پشتیبانی ملی پیامک بپرسی.\n",
  );
}

async function main() {
  const provider = (process.env.SMS_PROVIDER ?? "console").toLowerCase();

  console.log("\n📋 تنظیمات پیامک\n");
  show("SMS_PROVIDER", provider);

  // تله‌ی رایج: تنظیمات تازه ته .env اضافه می‌شود در حالی که همان کلید
  // بالاتر هم هست. مقدارِ اولی برنده است و هیچ خطایی داده نمی‌شود.
  const clashing = envLoad.duplicates.filter(
    (k) => k.startsWith("SMS_") || k.startsWith("MELIPAYAMAK_") || k.startsWith("KAVENEGAR_"),
  );
  if (clashing.length) {
    console.log(
      `\n⚠️  این کلیدها بیش از یک بار در .env آمده‌اند: ${clashing.join("، ")}\n` +
        "   مقدارِ *اولین* بار برنده است، نه آخرین. اگر تنظیمات تازه را ته\n" +
        "   فایل اضافه کرده‌ای، خط قدیمی بالاتر را پاک کن.",
    );
  }

  if (provider === "smsir" || provider === "sms.ir") {
    show("SMSIR_API_KEY", process.env.SMSIR_API_KEY, true);
    show("SMSIR_LINE_NUMBER", process.env.SMSIR_LINE_NUMBER);
    show("SMSIR_OTP_TEMPLATE_ID", process.env.SMSIR_OTP_TEMPLATE_ID);
    show("SMSIR_OTP_PARAM_NAME", process.env.SMSIR_OTP_PARAM_NAME || "CODE");
  } else if (provider === "melipayamak" || provider === "meli") {
    show("MELIPAYAMAK_USERNAME", process.env.MELIPAYAMAK_USERNAME);
    show("MELIPAYAMAK_PASSWORD", process.env.MELIPAYAMAK_PASSWORD, true);
    show("MELIPAYAMAK_SENDER", process.env.MELIPAYAMAK_SENDER);
    show("MELIPAYAMAK_OTP_BODY_ID", process.env.MELIPAYAMAK_OTP_BODY_ID);
  } else if (provider === "kavenegar") {
    show("KAVENEGAR_API_KEY", process.env.KAVENEGAR_API_KEY, true);
    show("KAVENEGAR_SENDER", process.env.KAVENEGAR_SENDER);
    show("KAVENEGAR_OTP_TEMPLATE", process.env.KAVENEGAR_OTP_TEMPLATE);
  }

  const driver = getSmsDriver();
  console.log(`\n  درایور فعال:               ${driver.name}`);
  console.log(
    `  مسیر کد ورود:              ${
      driver.otpReady
        ? "سرویس اختصاصی الگو"
        : "پیامک معمولی از خط اختصاصی (سرویس الگو در دسترس نیست)"
    }`,
  );

  // اگر تنظیمات ناقص باشد، getSmsDriver بی‌صدا به حالت کنسول برمی‌گردد.
  // این سکوت خطرناک است: سایت بالا می‌آید، هیچ خطایی نمی‌دهد، و هیچ
  // پیامکی هم نمی‌رود. پس بلند می‌گوییمش.
  if (driver.name === "console" && provider !== "console") {
    console.log(
      `\n⚠️  SMS_PROVIDER روی «${provider}» است، ولی درایور به حالت کنسول برگشته.\n` +
        "   یعنی تنظیمات ناقص است و هیچ پیامکی ارسال نمی‌شود — سایت هم\n" +
        "   هیچ خطایی نشان نمی‌دهد. خط‌های ❌ بالا را پر کن.",
    );
  }

  if (driver.name === "smsir") {
    console.log("\n💳 وضعیت حساب sms.ir");
    const info = await smsIrAccountInfo();
    if (info.error) {
      console.log(`  ❌ خوانده نشد: ${info.error}`);
    } else {
      console.log(`  اعتبار:                    ${info.credit ?? "نامشخص"}`);
      if (info.lines?.length) {
        console.log(`  خطوط این حساب:             ${info.lines.join("، ")}`);
        const line = process.env.SMSIR_LINE_NUMBER ?? "";
        // شماره‌ی خطی که در .env است باید واقعاً مال این حساب باشد،
        // وگرنه ارسال رد می‌شود و علتش از متن خطا معلوم نیست
        if (line && !info.lines.includes(line)) {
          console.log(
            `\n  ⚠️  «${line}» که در SMSIR_LINE_NUMBER گذاشته‌ای جزو خطوط\n` +
              "     این حساب نیست. یکی از شماره‌های بالا را بگذار.",
          );
        }
      } else {
        console.log("  خطوط این حساب:             هیچ خطی برگردانده نشد");
      }
    }
  }

  // وضعیت حساب: اعتبار و خطوطی که واقعاً مال این حساب‌اند. وقتی ارسال
  // با کد ۱۱ رد می‌شود، جواب معمولاً همین‌جاست.
  if (driver.name === "melipayamak") {
    console.log("\n💳 وضعیت حساب ملی پیامک");
    const info = await meliAccountInfo();
    if (info.error) {
      console.log(`  ❌ خوانده نشد: ${info.error}`);
    } else {
      console.log(`  موجودی (تعداد پیامک):     ${info.credit ?? "نامشخص"}`);
      console.log(`  موجودی ریالی:              ${info.rials ?? "نامشخص"}`);
      if (info.numbers?.length) {
        console.log(`  خطوط این حساب:             ${info.numbers.join("، ")}`);
        const sender = process.env.MELIPAYAMAK_SENDER ?? "";
        if (sender && !info.numbers.includes(sender)) {
          console.log(
            `\n  ⚠️  «${sender}» که در MELIPAYAMAK_SENDER گذاشته‌ای جزو خطوط\n` +
              "     این حساب نیست. یکی از شماره‌های بالا را بگذار.",
          );
        }
      } else {
        console.log("  خطوط این حساب:             هیچ خطی برگردانده نشد");
      }
    }
  }

  if (statusIds.length && driver.name === "smsir") {
    console.log(`\n📬 وضعیت تحویل ${statusIds.length.toLocaleString("fa-IR")} پیام\n`);
    const status = await smsIrMessageStatus(statusIds);
    if (status.error) console.log(`  ❌ ${status.error}`);
    for (const row of status.rows ?? []) {
      // سه حالت جداست و قاطی‌کردنشان گمراه می‌کند: رسید / در صف است /
      // اصلاً نتوانستیم بپرسیم
      const mark = row.failed ? "❌" : row.deliveredAt ? "✅" : "⏳";
      const what = row.failed
        ? "پرس‌وجو نشد"
        : row.deliveredAt
          ? `رسیده: ${row.deliveredAt}`
          : "هنوز تحویل نشده";
      console.log(
        `  ${mark} ${row.messageId}` +
          (row.mobile ? `  →  ${row.mobile}` : "") +
          `  ${what}` +
          (row.state ? `  (${row.state})` : ""),
      );
    }
    if (status.raw) console.log(`\n  پاسخ خام:\n  ${status.raw.replace(/\n/g, "\n  ")}`);
    console.log(
      "\n   «رسیده» یعنی کار تمام است. «هنوز تحویل نشده» یعنی پیام در صف\n" +
        "   است — مثلاً خارج از ساعت مجاز ارسال تبلیغاتی. فردا صبح دوباره\n" +
        "   همین را بزن؛ اگر باز هم تحویل نشده بود، سراغ پشتیبانی برو.\n",
    );
    return;
  }

  if (statusIds.length) {
    console.log(`\n📬 وضعیت تحویل ${statusIds.length.toLocaleString("fa-IR")} پیام\n`);
    const status = await meliDeliveryStatus(statusIds);
    if (status.error) console.log(`  ❌ ${status.error}`);
    for (const row of status.rows ?? []) {
      console.log(`  ${row.recId.padEnd(14)} ${row.label}`);
    }
    if (status.raw) console.log(`\n  پاسخ خام: ${status.raw.slice(0, 300)}`);
    console.log(
      "\n   «رسیده به گوشی» یعنی کار تمام است و مشکل جای دیگری است.\n" +
        "   «رسیده به مخابرات» یا «نرسیده» یعنی ما درست فرستاده‌ایم و\n" +
        "   اپراتور تحویل نداده — آن وقت با همین کدها سراغ پشتیبانی برو.\n",
    );
    return;
  }

  if (!to) {
    // --probe و --status فقط برای ملی پیامک معنی دارند؛ نشان‌دادنشان
    // وقتی سرویس دیگری فعال است فقط گمراه می‌کند
    const meliOnly =
      driver.name === "melipayamak"
        ? "\n   کاوش قالب:         --probe   (همه‌ی حالت‌ها را امتحان می‌کند)" +
          "\n   وضعیت تحویل:       --status=2480262047   (کد پیام از پنل)"
        : "";
    console.log(
      "\n   برای ارسال واقعی:  npm run sms:test -- --to=09123456789" +
        "\n   تست کد ورود:       --otp" +
        "\n   متن دلخواه:        --text=\"سلام\"" +
        (driver.name === "smsir"
          ? "\n   وضعیت تحویل:       --status=<شناسه‌ی پیام>   (شناسه را موقع ارسال می‌دهد)"
          : "") +
        meliOnly +
        "\n",
    );
    return;
  }

  const recipient = smsRecipient(to);
  if (!/^09\d{9}$/.test(recipient)) {
    console.error(`\n❌ شماره‌ی «${to}» معتبر نیست. قالب درست: 09123456789\n`);
    process.exit(1);
  }

  // متن پیش‌فرض عمداً ساده است: بدون لینک، بدون عدد چسبیده، بدون
  // کلمه‌ای که فیلتر شود. اگر همین هم رد شود، مشکل از متن نیست.
  //
  // و عمداً *کوتاه*: پیامک فارسی ۷۰ کاراکتر است و متن قبلی با «لغو۱۱»
  // به ۹۲ کاراکتر می‌رسید، یعنی هر تست دو واحد اعتبار می‌سوزاند. وقتی
  // اعتبار حساب کم است، همین تفاوت تعداد تست‌های ممکن را نصف می‌کند.
  const stamp = new Date().toLocaleTimeString("fa-IR");
  const body = customText || `تست کلینیک شهرزاد — ${stamp}`;

  if (probe) {
    await probeVariants(recipient, customText || "تست سامانه کلینیک شهرزاد");
    return;
  }

  console.log(`\n📤 ارسال پیامک آزمایشی به ${recipient} ...`);
  // درایور sms.ir «لغو۱۱» را خودش ته متن می‌گذارد. اگر اینجا متنِ
  // قبل از آن را نشان بدهیم، طول اشتباه حساب می‌شود — و طول مهم
  // است: پیامک فارسی ۷۰ کاراکتر است و چند کاراکتر اضافه یعنی دو
  // پیامک و دو برابر هزینه.
  const tail = (() => {
    if (driver.name !== "smsir") return "";
    const raw = process.env.SMSIR_MESSAGE_SUFFIX;
    const v = raw === undefined || raw === "" ? "لغو۱۱" : raw;
    return v === "-" ? "" : v;
  })();
  const finalBody = tail ? withSuffix(body, tail) : body;
  console.log(`   متن (${finalBody.length} کاراکتر): ${finalBody}`);
  if (tail) {
    const parts = Math.ceil(finalBody.length / 70);
    console.log(
      `   «${tail}» را خودِ برنامه اضافه می‌کند • حدود ${parts} پیامک` +
        (parts > 1 ? "  ⚠️ بیش از یکی یعنی چند برابر هزینه" : ""),
    );
  }
  const plain = await driver.send(recipient, body);

  if (plain.ok) {
    console.log(`✅ پذیرفته شد${plain.providerId ? ` — شناسه: ${plain.providerId}` : ""}`);
    if (plain.simulated) console.log("   (فقط شبیه‌سازی شد؛ واقعاً ارسال نشده)");
  } else {
    console.log(`❌ ارسال نشد: ${plain.error}`);
  }

  let otpOk = true;
  if (withOtp) {
    console.log(`\n🔑 ارسال کد ورود آزمایشی به ${recipient} ...`);

    // همان تصمیمی که sendSms در جریان واقعی می‌گیرد: اگر سرویس الگو
    // در دسترس نباشد، کد به‌شکل پیامک معمولی می‌رود. اگر اینجا مستقیم
    // sendOtp صدا زده می‌شد، تست چیزی را می‌سنجید که در عمل اتفاق
    // نمی‌افتد.
    const otp = driver.otpReady
      ? await driver.sendOtp(recipient, "12345")
      : await driver.send(recipient, "کد ورود شما به کلینیک شهرزاد: 12345");

    otpOk = otp.ok;
    if (otp.ok) {
      console.log(`✅ پذیرفته شد${otp.providerId ? ` — شناسه: ${otp.providerId}` : ""}`);
      if (otp.simulated) console.log("   (فقط شبیه‌سازی شد)");
      if (!driver.otpReady) console.log("   (به‌شکل پیامک معمولی رفت، نه از مسیر الگو)");
    } else {
      console.log(`❌ ارسال نشد: ${otp.error}`);
    }
  }

  const allSent = plain.ok && otpOk;
  console.log(
    allSent
      ? "\n   اگر پیام روی گوشی رسید، کار تمام است. اگر «پذیرفته شد» دیدی\n" +
          "   ولی پیام نرسید، مشکل سمت اپراتور یا خط فرستنده است — با\n" +
          "   پشتیبانی سرویس پیامکت و همان شناسه‌ی بالا تماس بگیر.\n"
      : "\n   متن خطا را با تنظیمات بالا مقایسه کن.\n",
  );

  // اسکریپتی که شکست را گزارش می‌کند ولی کد خروج صفر می‌دهد، هر
  // اتوماسیونی را گمراه می‌کند: بیرون از این ترمینال «موفق» دیده
  // می‌شود. خروجیِ انسانی و خروجیِ ماشینی باید یک چیز بگویند.
  if (!allSent) process.exitCode = 1;
}

main().catch((error) => {
  console.error("❌ متوقف شد:", error);
  process.exit(1);
});
