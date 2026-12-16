-- نام کاربری، برای پرسنلی که ایمیل ندارند — و بیشترشان ندارند.
--
-- ایمیل هم اختیاری می‌شود: هیچ ایمیلی به کاربر پنل فرستاده نمی‌شود و
-- فقط شناسه‌ی ورود بوده. حساب‌های موجود دست‌نخورده می‌مانند و با
-- همان ایمیلشان وارد می‌شوند.
ALTER TABLE "users" ADD COLUMN "username" TEXT;
ALTER TABLE "users" ALTER COLUMN "email" DROP NOT NULL;

CREATE UNIQUE INDEX "users_username_key" ON "users"("username");
