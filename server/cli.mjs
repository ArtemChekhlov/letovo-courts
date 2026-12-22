import { resolve } from 'node:path';
import { settings, start } from './runtime.mjs';
import { telegramTransport, telegramStatus } from './telegram.mjs';
import { backupDatabase, checkDatabase, databasePath, importDatabase, initializeDatabase, migrateDatabase } from './sqlite.mjs';

process.umask(0o077);
const [command, argument] = process.argv.slice(2);
async function main() {
  const path = databasePath(process.env);
  switch (command) {
    case 'db:init':
      initializeDatabase(path);
      break;
    case 'db:import':
      if (!argument) throw new Error('Укажи путь к копии SQLite после --');
      await importDatabase(resolve(argument), path);
      break;
    case 'db:migrate': {
      const copy = await migrateDatabase(path);
      if (copy) console.log('Резервная копия', copy);
      break;
    }
    case 'db:backup': {
      const copy = argument ? resolve(argument) : path + '.' + Date.now() + '.backup.sqlite';
      await backupDatabase(path, copy);
      console.log('Копия создана и проверена', copy);
      return;
    }
    case 'db:check': break;
    case 'telegram:check': {
      const config = settings(process.env);
      const transport = telegramTransport(config.proxy);
      try {
        const report = await telegramStatus({ ...config.env, TELEGRAM_FETCH: transport.fetch }, config.origin)
          .catch(() => ({ status: 'unreachable' }));
        console.log({ mode: config.env.TELEGRAM_MODE, proxy: Boolean(config.proxy), ...report });
        if (report.status !== 'ready') process.exitCode = 1;
      } finally { await transport.close(); }
      return;
    }
    case 'start': {
      const service = await start(settings(process.env));
      console.log(`Letovo.Fit http://127.0.0.1:${service.port} · Telegram ${service.mode}`);
      let stopping = false;
      const shutdown = () => {
        if (stopping) return;
        stopping = true;
        service.close().catch(() => { process.exitCode = 1; });
      };
      process.once('SIGTERM', shutdown);
      process.once('SIGINT', shutdown);
      return;
    }
    default: throw new Error('Неизвестная команда');
  }
  console.log('База проверена', checkDatabase(path));
}
main().catch(error => {
  if (error.code === 'ENOENT') console.error('База не найдена. Проверь COURTS_DB или выполни npm run db:init для новой базы');
  else if (error.code === 'EEXIST') console.error('Файл уже существует. Выбери новое имя, существующие данные сохранены');
  else console.error('Ошибка запуска', error.code ?? error.message);
  process.exitCode = 1;
});
