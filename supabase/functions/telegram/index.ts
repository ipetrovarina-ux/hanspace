const format = new Intl.DateTimeFormat('ru-RU', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Moscow',
});
const required = (name: string) => Deno.env.get(name) ?? '';
const ok = () => new Response('ok');

async function rpc<T>(name: string, data: Record<string, string> = {}): Promise<T> {
  const key = required('SUPABASE_SERVICE_ROLE_KEY');
  const response = await fetch(required('SUPABASE_URL') + '/rest/v1/rpc/' + name, {
    method:'POST', headers:{apikey:key,Authorization:'Bearer ' + key,'Content-Type':'application/json'},
    body:JSON.stringify(data),
  });
  if (!response.ok) throw Error('Database request failed');
  if (response.status === 204) return undefined as T;
  return await response.json() as T;
}

async function send(chat_id: string, text: string) {
  const response = await fetch('https://api.telegram.org/bot' + required('TELEGRAM_BOT_TOKEN') + '/sendMessage', {
    method:'POST', headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id,text}),
  });
  if (!response.ok) throw Error('Telegram request failed');
}

Deno.serve(async request => {
  if (request.method !== 'POST') return new Response(null,{status:405});
  const token = required('TELEGRAM_BOT_TOKEN');
  const scheduledSecret = required('TELEGRAM_CRON_SECRET');
  const webhookSecret = required('TELEGRAM_WEBHOOK_SECRET');
  const fromScheduler = Boolean(token && scheduledSecret && request.headers.get('x-hanspace-cron-secret') === scheduledSecret);
  const fromTelegram = Boolean(token && webhookSecret && request.headers.get('x-telegram-bot-api-secret-token') === webhookSecret);
  if (!fromScheduler && !fromTelegram) return new Response(null,{status:401});
  try {
    if (fromScheduler) {
      const due = await rpc<Array<{lesson_id:string; starts_at:string; chat_id:string}>>('telegram_due');
      const results = await Promise.allSettled(due.map(async lesson => {
        await send(lesson.chat_id,'Напоминание HanSpace. Урок начнётся ' + format.format(new Date(lesson.starts_at)) + ' по Москве.');
        await rpc('telegram_mark_sent',{lesson:lesson.lesson_id});
      }));
      return Response.json({sent:results.filter(result => result.status==='fulfilled').length});
    }
    const {message} = await request.json();
    if (message?.chat?.type !== 'private' || !Number.isSafeInteger(message.chat.id) || typeof message.text !== 'string') return ok();
    const chat = String(message.chat.id);
    const [command, code] = message.text.trim().split(/\s+/);
    if (command === '/start') {
      const valid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(code || '');
      const linked = valid && await rpc<boolean>('telegram_claim', {code_value:code, chat_value:chat});
      await send(chat,linked ? 'HanSpace подключён. /next — ближайший урок, /stop — отключить уведомления.' :
        'Открой Telegram в кабинете ученика HanSpace и пришли /start с полученным кодом.');
    } else if (command === '/next') {
      const lesson = await rpc<string|null>('telegram_next',{chat_value:chat});
      await send(chat,lesson ? 'Ближайший урок — ' + format.format(new Date(lesson)) + ' по Москве.' : 'Ближайших уроков нет или аккаунт ещё не подключён.');
    } else if (command === '/stop') {
      await rpc('telegram_stop',{chat_value:chat});
      await send(chat,'Напоминания отключены.');
    }
    return ok();
  } catch {
    return new Response(null,{status:502});
  }
});
