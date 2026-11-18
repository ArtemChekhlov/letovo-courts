function sendLetovoReminders() {
  const moscowTime = Number(Utilities.formatDate(new Date(), 'Europe/Moscow', 'HHmm'));
  if (moscowTime < 830 || moscowTime >= 2100) return;

  const secret = PropertiesService.getScriptProperties().getProperty('REMINDER_TRIGGER_SECRET');
  if (!secret) throw new Error('Добавь REMINDER_TRIGGER_SECRET в свойства скрипта.');

  const response = UrlFetchApp.fetch('https://letovo-courts.zakirovs.chatgpt.site/api/reminders', {
    method: 'post',
    headers: { Authorization: 'Bearer ' + secret },
    followRedirects: false,
    muteHttpExceptions: true,
  });
  const status = response.getResponseCode();
  if (status !== 200) throw new Error('Сервер Летово ответил HTTP ' + status + '.');
  console.log(response.getContentText());
}
