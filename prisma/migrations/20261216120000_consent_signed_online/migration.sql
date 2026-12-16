-- تأیید آنلاین رضایت‌نامه هنگام رزرو، در برابر امضای حضوری.
-- هر دو «امضا» حساب می‌شوند ولی سندشان یکی نیست، پس باید در گزارش‌ها
-- و در صورت اختلاف قابل تفکیک باشند.
ALTER TABLE "consent_signatures" ADD COLUMN "signedOnline" BOOLEAN NOT NULL DEFAULT false;
