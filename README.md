# HanSpace

GitHub Pages serves the existing static workspace. Supabase Auth and row-level policies control access to the teacher and student workspaces. The browser uses the project's publishable key.

## Accounts and materials

Teachers generate one-time invitation codes in **Ученики**. A student creates an account with an email address, confirms it, then enters the code when signing in. The code expires after seven days. The student's schedule and subscriptions are limited to the linked record.

Upload PDF, PPTX, OGG, MP3 or M4A files up to 25 MB under **Библиотека** or **Домашние задания**. Files are private. A teacher can assign a file to a linked student. Existing local lesson drafts remain visible in the teacher's library and can be saved to Supabase from the editor.

In the library, open an authored lesson in **Виртуальный класс**, select a linked student and start the session. The student joins from their **Виртуальный класс**. The teacher controls the shared section. Supabase Realtime sends changes, with HTTP polling as a fallback.

## Telegram

The deployed Edge Function requires three Supabase secrets: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, and `TELEGRAM_CRON_SECRET`. Store them in the project's Edge Function secrets. Register the webhook with BotFather's bot token using Telegram's `setWebhook` method and the corresponding webhook secret. Send scheduled POST requests from Supabase Cron every five minutes to the same function, with the cron secret in the `x-hanspace-cron-secret` header. Keep the header value in Vault. Use a distinct random secret for each purpose.

Students generate a 20-minute code in **Telegram** and send `/start CODE` in a private chat with the bot. `/next` shows the next scheduled lesson and `/stop` disconnects reminders. Lesson times are presented in Moscow time.

The tea photo in the café sample is [Cup of tea image.jpg](https://commons.wikimedia.org/wiki/File:Cup_of_tea_image.jpg) by Darakshanehaluddin, dedicated to the public domain under CC0.
